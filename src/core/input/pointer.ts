// Mouse, finger, pen — one stream. Positions are normalized to the
// element (0–1 across the stage, so a take survives a resize) and
// velocity is in those same units per second, smoothed a little:
// raw pointer velocity is mostly the browser's sampling rhythm, and
// conducting with it unsmoothed reads as nerves.
//
// The element needs `touch-action: none` in CSS or the browser will
// steal touch drags for scrolling.

export type PointerPhase = 'down' | 'move' | 'up' | 'cancel';

export interface PointerSample {
  x: number;
  y: number;
  /** Normalized units per second, smoothed. */
  vx: number;
  vy: number;
  /** Milliseconds, the event's own timestamp. */
  t: number;
  phase: PointerPhase;
  pointerId: number;
  pointerType: string;
  pressure: number;
  buttons: number;
  isDown: boolean;
}

// Structural, so this file doesn't need the DOM lib to typecheck and
// tests can hand it a fake element.
export interface PointerEventLike {
  clientX: number;
  clientY: number;
  timeStamp: number;
  pointerId?: number;
  pointerType?: string;
  pressure?: number;
  buttons?: number;
  preventDefault?: () => void;
}

export interface PointerTarget {
  addEventListener(
    type: string,
    listener: (event: PointerEventLike) => void,
    options?: { passive?: boolean },
  ): void;
  removeEventListener(type: string, listener: (event: PointerEventLike) => void): void;
  getBoundingClientRect(): {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  setPointerCapture?(pointerId: number): void;
  releasePointerCapture?(pointerId: number): void;
}

export interface PointerInputOptions {
  /** Velocity smoothing, 0–1. Higher trusts the latest sample more. */
  smoothing?: number;
  /** Keep x/y inside 0–1 even when the pointer leaves the stage. */
  clamp?: boolean;
  /** Capture the pointer on press so drags outside still report. */
  capture?: boolean;
}

export type PointerCallback = (sample: PointerSample) => void;

const PHASES: Record<string, PointerPhase> = {
  pointerdown: 'down',
  pointermove: 'move',
  pointerup: 'up',
  pointercancel: 'cancel',
};

export class PointerInput {
  private readonly smoothing: number;
  private readonly clampToStage: boolean;
  private readonly capture: boolean;

  private element: PointerTarget | null = null;
  private callback: PointerCallback | null = null;
  private handlers = new Map<string, (event: PointerEventLike) => void>();
  private last: PointerSample | null = null;
  private activeId: number | null = null;

  constructor(options: PointerInputOptions = {}) {
    this.smoothing = Math.min(1, Math.max(0, options.smoothing ?? 0.45));
    this.clampToStage = options.clamp ?? false;
    this.capture = options.capture ?? true;
  }

  get attached(): boolean {
    return this.element !== null;
  }

  /** The most recent sample, or null before the pointer shows up. */
  get sample(): PointerSample | null {
    return this.last;
  }

  // Returns a detach function, for callers who prefer holding that
  // to holding this. Attaching again replaces the old element.
  attach(element: PointerTarget, callback: PointerCallback): () => void {
    this.detach();
    this.element = element;
    this.callback = callback;
    for (const [type, phase] of Object.entries(PHASES)) {
      const handler = (event: PointerEventLike): void => this.handle(event, phase);
      this.handlers.set(type, handler);
      element.addEventListener(type, handler, { passive: true });
    }
    return () => this.detach();
  }

  detach(): void {
    if (this.element) {
      for (const [type, handler] of this.handlers) {
        this.element.removeEventListener(type, handler);
      }
    }
    this.handlers.clear();
    this.element = null;
    this.callback = null;
    this.activeId = null;
    this.last = null;
  }

  private handle(event: PointerEventLike, phase: PointerPhase): void {
    if (!this.element || !this.callback) return;
    const pointerId = event.pointerId ?? 0;

    // One baton at a time. A second finger landing mid-phrase
    // shouldn't yank the line across the stage.
    if (phase === 'down') {
      if (this.activeId !== null && this.activeId !== pointerId) return;
      this.activeId = pointerId;
      if (this.capture) {
        try {
          this.element.setPointerCapture?.(pointerId);
        } catch {
          // Capture is a nicety; some elements refuse. Carry on.
        }
      }
    } else if (this.activeId !== null && pointerId !== this.activeId) {
      return;
    }

    const rect = this.element.getBoundingClientRect();
    let x = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5;
    let y = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    if (this.clampToStage) {
      x = Math.min(1, Math.max(0, x));
      y = Math.min(1, Math.max(0, y));
    }

    const t = event.timeStamp;
    let vx = 0;
    let vy = 0;
    const prev = this.last;
    // Velocity across a pause or a fresh press is fiction; the hand
    // stopped, or just arrived. Start from rest in both cases.
    if (prev && phase === 'move' && prev.pointerId === pointerId) {
      const dt = (t - prev.t) / 1000;
      if (dt > 0 && dt <= 0.25) {
        const a = this.smoothing;
        vx = prev.vx + ((x - prev.x) / dt - prev.vx) * a;
        vy = prev.vy + ((y - prev.y) / dt - prev.vy) * a;
      }
    }

    const sample: PointerSample = {
      x,
      y,
      vx,
      vy,
      t,
      phase,
      pointerId,
      pointerType: event.pointerType ?? 'mouse',
      pressure: event.pressure ?? (phase === 'down' ? 0.5 : 0),
      buttons: event.buttons ?? 0,
      isDown:
        phase === 'down' ||
        (phase === 'move' && (this.activeId === pointerId || (event.buttons ?? 0) > 0)),
    };
    this.last = sample;
    this.callback(sample);

    if (phase === 'up' || phase === 'cancel') {
      if (this.capture) {
        try {
          this.element.releasePointerCapture?.(pointerId);
        } catch {
          // Already released. Fine.
        }
      }
      if (this.activeId === pointerId) this.activeId = null;
    }
  }
}
