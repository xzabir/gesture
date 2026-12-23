// Curve editor: one property of one layer, keyframes you can grab.
// Canvas, no dependencies. The owner keeps the data; this draws it,
// drags it, and reports every change back through onChange.

export interface CurvePoint {
  t: number; // seconds
  value: number;
}

export interface CurveRange {
  min: number;
  max: number;
  format: (value: number) => string;
}

export interface CurveEditorOptions {
  onChange: (points: CurvePoint[]) => void;
  onSelect?: (index: number, point: CurvePoint | null) => void;
  /** Current playhead, seconds. Drawn as a vertical line. */
  playhead?: () => number;
}

const INK = '#f2f0ea';
const DIM = '#8a877f';
const FAINT = '#3a3a36';
const ACCENT = '#d9ff4b';
const PAD = { left: 46, right: 16, top: 14, bottom: 24 };
const HIT = 14; // px, generous — points are small, fingers aren't

export class CurveEditor {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private opts: CurveEditorOptions;
  private points: CurvePoint[] = [];
  private duration = 4;
  private range: CurveRange = { min: 0, max: 1, format: (v) => v.toFixed(2) };
  private dragIndex = -1;
  selected = -1;

  constructor(canvas: HTMLCanvasElement, opts: CurveEditorOptions) {
    this.canvas = canvas;
    this.opts = opts;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('curve editor: no 2d context');
    this.ctx = ctx;

    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('dblclick', this.onDoubleClick);
    canvas.addEventListener('keydown', this.onKey);
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  setData(points: CurvePoint[], duration: number, range: CurveRange): void {
    this.points = points.map((p) => ({ ...p })).sort((a, b) => a.t - b.t);
    this.duration = Math.max(0.1, duration);
    this.range = range;
    if (this.selected >= this.points.length) this.selected = this.points.length - 1;
    this.draw();
  }

  get data(): CurvePoint[] {
    return this.points.map((p) => ({ ...p }));
  }

  select(index: number): void {
    this.selected = index;
    this.opts.onSelect?.(index, this.points[index] ?? null);
    this.draw();
  }

  /** Add a point (or move the one already at that time). Returns its index. */
  addPoint(t: number, value: number): number {
    const clamped = {
      t: clamp(t, 0, this.duration),
      value: clamp(value, this.range.min, this.range.max),
    };
    const near = this.points.findIndex((p) => Math.abs(p.t - clamped.t) < 1e-4);
    if (near >= 0) this.points[near] = clamped;
    else this.points.push(clamped);
    this.points.sort((a, b) => a.t - b.t);
    const index = this.points.indexOf(
      this.points.find((p) => p.t === clamped.t) as CurvePoint,
    );
    this.emit();
    this.select(index);
    return index;
  }

  deleteSelected(): boolean {
    if (this.selected < 0 || this.points.length <= 2) return false;
    this.points.splice(this.selected, 1);
    this.selected = Math.min(this.selected, this.points.length - 1);
    this.emit();
    this.opts.onSelect?.(this.selected, this.points[this.selected] ?? null);
    this.draw();
    return true;
  }

  draw(): void {
    const { canvas, ctx } = this;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const plotW = w - PAD.left - PAD.right;
    const plotH = h - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + (t / this.duration) * plotW;
    const y = (v: number) =>
      PAD.top + (1 - (v - this.range.min) / (this.range.max - this.range.min)) * plotH;

    // Grid: value lines with labels, time lines every second.
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const v = this.range.min + ((this.range.max - this.range.min) * i) / 4;
      const yy = y(v);
      ctx.strokeStyle = i === 0 || i === 4 ? FAINT : 'rgba(242,240,234,0.06)';
      ctx.beginPath();
      ctx.moveTo(PAD.left, yy);
      ctx.lineTo(w - PAD.right, yy);
      ctx.stroke();
      ctx.fillStyle = DIM;
      ctx.textAlign = 'right';
      ctx.fillText(this.range.format(v), PAD.left - 8, yy);
    }
    ctx.textAlign = 'center';
    const step = this.duration > 8 ? 2 : 1;
    for (let t = 0; t <= this.duration + 1e-6; t += step) {
      const xx = x(Math.min(t, this.duration));
      ctx.strokeStyle = 'rgba(242,240,234,0.06)';
      ctx.beginPath();
      ctx.moveTo(xx, PAD.top);
      ctx.lineTo(xx, PAD.top + plotH);
      ctx.stroke();
      ctx.fillStyle = DIM;
      ctx.fillText(`${t}s`, xx, h - PAD.bottom / 2 - 1);
    }

    // Zero line, when the range crosses it.
    if (this.range.min < 0 && this.range.max > 0) {
      ctx.strokeStyle = 'rgba(242,240,234,0.22)';
      ctx.beginPath();
      ctx.moveTo(PAD.left, y(0));
      ctx.lineTo(w - PAD.right, y(0));
      ctx.stroke();
    }

    if (this.points.length === 0) {
      ctx.fillStyle = DIM;
      ctx.textAlign = 'center';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText(
        'NO KEYFRAMES YET — RECORD A TAKE',
        PAD.left + plotW / 2,
        PAD.top + plotH / 2,
      );
      return;
    }

    // The curve itself: smooth through the points, flat past the ends.
    ctx.beginPath();
    const first = this.points[0] as CurvePoint;
    ctx.moveTo(PAD.left, y(first.value));
    ctx.lineTo(x(first.t), y(first.value));
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i] as CurvePoint;
      const b = this.points[i + 1] as CurvePoint;
      const midX = (x(a.t) + x(b.t)) / 2;
      ctx.bezierCurveTo(midX, y(a.value), midX, y(b.value), x(b.t), y(b.value));
    }
    const last = this.points[this.points.length - 1] as CurvePoint;
    ctx.lineTo(w - PAD.right, y(last.value));
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineWidth = 1;

    // Playhead.
    const head = this.opts.playhead?.();
    if (head !== undefined && head >= 0 && head <= this.duration) {
      ctx.strokeStyle = 'rgba(217,255,75,0.55)';
      ctx.beginPath();
      ctx.moveTo(x(head), PAD.top - 4);
      ctx.lineTo(x(head), PAD.top + plotH + 4);
      ctx.stroke();
    }

    // Points. Dense takes (a recorded frame per key) shrink to ticks;
    // only sparse, hand-edited sets get big grabbable dots.
    const dense = this.points.length > 90;
    this.points.forEach((p, i) => {
      const px = x(p.t);
      const py = y(p.value);
      if (i === this.selected) {
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.strokeStyle = ACCENT;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fillStyle = ACCENT;
        ctx.fill();
      } else if (dense) {
        ctx.fillStyle = 'rgba(242,240,234,0.5)';
        ctx.fillRect(px - 1, py - 1, 2, 2);
      } else {
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#0d0d0c';
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.stroke();
      }
    });
  }

  // ---- interaction ----

  private toData(event: PointerEvent | MouseEvent): CurvePoint {
    const rect = this.canvas.getBoundingClientRect();
    const plotW = rect.width - PAD.left - PAD.right;
    const plotH = rect.height - PAD.top - PAD.bottom;
    const t = ((event.clientX - rect.left - PAD.left) / plotW) * this.duration;
    const v =
      this.range.min +
      (1 - (event.clientY - rect.top - PAD.top) / plotH) *
        (this.range.max - this.range.min);
    return {
      t: clamp(t, 0, this.duration),
      value: clamp(v, this.range.min, this.range.max),
    };
  }

  private nearest(event: PointerEvent): number {
    const rect = this.canvas.getBoundingClientRect();
    const plotW = rect.width - PAD.left - PAD.right;
    const plotH = rect.height - PAD.top - PAD.bottom;
    let best = -1;
    let bestDist = HIT;
    this.points.forEach((p, i) => {
      const px = PAD.left + (p.t / this.duration) * plotW;
      const py =
        PAD.top +
        (1 - (p.value - this.range.min) / (this.range.max - this.range.min)) * plotH;
      const d = Math.hypot(
        event.clientX - rect.left - px,
        event.clientY - rect.top - py,
      );
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    return best;
  }

  private onDown = (event: PointerEvent): void => {
    const index = this.nearest(event);
    if (index < 0) return;
    this.dragIndex = index;
    this.canvas.setPointerCapture(event.pointerId);
    this.select(index);
    event.preventDefault();
  };

  private onMove = (event: PointerEvent): void => {
    if (this.dragIndex < 0) return;
    const next = this.toData(event);
    const point = this.points[this.dragIndex] as CurvePoint;
    // A keyframe may slide between its neighbours, never past them.
    const before = this.points[this.dragIndex - 1];
    const after = this.points[this.dragIndex + 1];
    point.t = clamp(
      next.t,
      before ? before.t + 0.001 : 0,
      after ? after.t - 0.001 : this.duration,
    );
    point.value = next.value;
    this.selected = this.dragIndex;
    this.emit();
    this.opts.onSelect?.(this.selected, point);
    this.draw();
  };

  private onUp = (): void => {
    this.dragIndex = -1;
  };

  private onDoubleClick = (event: MouseEvent): void => {
    const at = this.toData(event);
    this.addPoint(at.t, at.value);
  };

  private onKey = (event: KeyboardEvent): void => {
    if (this.selected < 0) return;
    const point = this.points[this.selected];
    if (!point) return;
    const span = this.range.max - this.range.min;
    const big = event.shiftKey ? 10 : 1;
    let handled = true;
    switch (event.key) {
      case 'ArrowUp':
        point.value = clamp(
          point.value + span * 0.01 * big,
          this.range.min,
          this.range.max,
        );
        break;
      case 'ArrowDown':
        point.value = clamp(
          point.value - span * 0.01 * big,
          this.range.min,
          this.range.max,
        );
        break;
      case 'ArrowLeft':
        point.t = clamp(point.t - 0.01 * big, 0, this.duration);
        break;
      case 'ArrowRight':
        point.t = clamp(point.t + 0.01 * big, 0, this.duration);
        break;
      case 'Delete':
      case 'Backspace':
        this.deleteSelected();
        return;
      case 'Tab':
        handled = false;
        break;
      default:
        handled = false;
    }
    if (!handled) return;
    event.preventDefault();
    this.points.sort((a, b) => a.t - b.t);
    this.selected = this.points.indexOf(point);
    this.emit();
    this.opts.onSelect?.(this.selected, point);
    this.draw();
  };

  private emit(): void {
    this.opts.onChange(this.data);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
