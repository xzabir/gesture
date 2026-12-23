import {
  sampleKey,
  type CubicBezier,
  type EasingName,
  type Keyframe,
  type Layer,
  type Performance,
  type SampleMap,
  type Track,
} from './types.js';

/**
 * Playback side of the engine: easing, sampling a performance at an
 * instant, and a player that walks a timeline with
 * requestAnimationFrame. No DOM in here beyond the frame clock, and
 * even that can be injected — which is how the tests drive it.
 */

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number, got ${value}`);
  }
}

/**
 * A CSS cubic-bezier easing as a function of progress. The curve is
 * parametric, so finding y for a given x means solving for the
 * parameter first: Newton steps, with bisection as the safety net
 * for the flat spots Newton hates. x control points are clamped to
 * 0–1 (as CSS requires); y may overshoot for anticipation curves.
 */
export function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (t: number) => number {
  const cx1 = clamp01(x1);
  const cx2 = clamp01(x2);

  // Polynomial coefficients for the two axes, Horner-ready.
  const ax = 3 * cx1 - 3 * cx2 + 1;
  const bx = 3 * cx2 - 6 * cx1;
  const cx = 3 * cx1;
  const ay = 3 * y1 - 3 * y2 + 1;
  const by = 3 * y2 - 6 * y1;
  const cy = 3 * y1;

  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  return (x: number): number => {
    const target = clamp01(x);
    if (target === 0 || target === 1) return target;

    let t = target;
    for (let i = 0; i < 8; i += 1) {
      const error = sampleX(t) - target;
      if (Math.abs(error) < 1e-6) return sampleY(t);
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }

    let lo = 0;
    let hi = 1;
    t = target;
    for (let i = 0; i < 32; i += 1) {
      const error = sampleX(t) - target;
      if (Math.abs(error) < 1e-6) break;
      if (error > 0) hi = t;
      else lo = t;
      t = (lo + hi) / 2;
    }
    return sampleY(t);
  };
}

// The named easings are the CSS ones, so what plays here is what a
// CSS export does in the browser. Spring is the odd one out: a
// damped oscillator arriving at its target, overshoot and all,
// normalized so it still lands exactly on 1.
const CSS_EASINGS: Record<string, CubicBezier> = {
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

const SPRING_DECAY = 5.5;
const SPRING_FREQUENCY = 9;

function springRaw(t: number): number {
  return (
    1 -
    Math.exp(-SPRING_DECAY * t) *
      (Math.cos(SPRING_FREQUENCY * t) +
        (SPRING_DECAY / SPRING_FREQUENCY) * Math.sin(SPRING_FREQUENCY * t))
  );
}

const SPRING_END = springRaw(1);

export function applyEasing(
  easing: EasingName | undefined,
  t: number,
  bezier?: CubicBezier,
): number {
  const progress = clamp01(t);
  if (progress === 0 || progress === 1) return progress;

  switch (easing) {
    case undefined:
    case 'linear':
      return progress;
    case 'spring':
      return springRaw(progress) / SPRING_END;
    case 'bezier': {
      // A bezier easing without control points has nothing to curve
      // with; fall back to the CSS default rather than guessing.
      const [x1, y1, x2, y2] = bezier ?? [0.25, 0.1, 0.25, 1];
      return cubicBezier(x1, y1, x2, y2)(progress);
    }
    default: {
      const points = CSS_EASINGS[easing];
      if (!points) return progress;
      return cubicBezier(points[0], points[1], points[2], points[3])(progress);
    }
  }
}

/**
 * The value of one track at one instant. Before the first keyframe
 * and after the last, the nearest value holds — a layer that starts
 * late sits at its first pose instead of vanishing. Returns
 * undefined only for a track with no keyframes at all.
 */
export function sampleTrack(track: Track, time: number): number | undefined {
  const { keyframes } = track;
  if (keyframes.length === 0) return undefined;

  const first = keyframes[0] as Keyframe;
  const last = keyframes[keyframes.length - 1] as Keyframe;
  if (time <= first.time) return first.value;
  if (time >= last.time) return last.value;

  // Binary search for the segment containing `time`. Recorded tracks
  // run to hundreds of keyframes; a scan per property per frame adds
  // up across a stage full of layers.
  let lo = 0;
  let hi = keyframes.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((keyframes[mid] as Keyframe).time <= time) lo = mid;
    else hi = mid;
  }

  const from = keyframes[lo] as Keyframe;
  const to = keyframes[hi] as Keyframe;
  const span = to.time - from.time;
  if (span <= 0) return to.value;
  const progress = applyEasing(from.easing, (time - from.time) / span, from.bezier);
  return lerp(from.value, to.value, progress);
}

function sortTrack(track: Track): void {
  track.keyframes.sort((a, b) => a.time - b.time);
}

function validatePerformance(performance: Performance): void {
  assertFinite(performance.duration, 'performance.duration');
  assertFinite(performance.fps, 'performance.fps');
  if (performance.duration < 0) {
    throw new RangeError(
      `performance.duration must be >= 0, got ${performance.duration}`,
    );
  }
  if (performance.fps <= 0) {
    throw new RangeError(`performance.fps must be > 0, got ${performance.fps}`);
  }
  for (const layer of performance.layers) {
    for (const track of layer.tracks) {
      for (const keyframe of track.keyframes) {
        assertFinite(keyframe.time, `keyframe time on ${layer.id}.${track.property}`);
        assertFinite(keyframe.value, `keyframe value on ${layer.id}.${track.property}`);
      }
    }
  }
}

/**
 * A performance you can interrogate: sample every property at an
 * instant, drop keyframes in, pull them out. The timeline takes
 * ownership of the performance passed in — it sorts each track's
 * keyframes in place, and edits made through the timeline are edits
 * to that object, ready to hand straight to an exporter.
 */
export class Timeline {
  readonly performance: Performance;

  constructor(performance: Performance) {
    validatePerformance(performance);
    this.performance = performance;
    for (const layer of performance.layers) {
      for (const track of layer.tracks) sortTrack(track);
    }
  }

  get duration(): number {
    return this.performance.duration;
  }

  get fps(): number {
    return this.performance.fps;
  }

  get layers(): Layer[] {
    return this.performance.layers;
  }

  layer(layerId: string): Layer | undefined {
    return this.performance.layers.find((layer) => layer.id === layerId);
  }

  track(layerId: string, property: string): Track | undefined {
    return this.layer(layerId)?.tracks.find((track) => track.property === property);
  }

  /**
   * Every property of every layer at `time` seconds, keyed by
   * `${layerId}.${property}`. Time is clamped into the performance;
   * tracks with no keyframes contribute nothing.
   */
  sample(time: number): SampleMap {
    assertFinite(time, 'sample time');
    const at = clamp(time, 0, this.duration);
    const values: SampleMap = new Map();
    for (const layer of this.performance.layers) {
      for (const track of layer.tracks) {
        const value = sampleTrack(track, at);
        if (value !== undefined) {
          values.set(sampleKey(layer.id, track.property), value);
        }
      }
    }
    return values;
  }

  /** One property at one instant, or undefined if it has no track. */
  valueAt(layerId: string, property: string, time: number): number | undefined {
    const track = this.track(layerId, property);
    if (!track) return undefined;
    return sampleTrack(track, clamp(time, 0, this.duration));
  }

  addLayer(layer: Layer): this {
    if (this.layer(layer.id)) {
      throw new Error(`a layer with id "${layer.id}" already exists`);
    }
    for (const track of layer.tracks) sortTrack(track);
    this.performance.layers.push(layer);
    return this;
  }

  removeLayer(layerId: string): boolean {
    const index = this.performance.layers.findIndex((layer) => layer.id === layerId);
    if (index === -1) return false;
    this.performance.layers.splice(index, 1);
    return true;
  }

  /**
   * Insert a keyframe, creating the track if the layer does not have
   * one for that property yet. A keyframe landing exactly on an
   * existing instant replaces it — one pose per moment.
   */
  addKeyframe(layerId: string, property: string, keyframe: Keyframe): Keyframe {
    assertFinite(keyframe.time, 'keyframe.time');
    assertFinite(keyframe.value, 'keyframe.value');
    const layer = this.layer(layerId);
    if (!layer) throw new Error(`unknown layer "${layerId}"`);

    let track = layer.tracks.find((candidate) => candidate.property === property);
    if (!track) {
      track = { id: sampleKey(layerId, property), property, keyframes: [] };
      layer.tracks.push(track);
    }

    const existing = track.keyframes.findIndex(
      (candidate) => candidate.time === keyframe.time,
    );
    if (existing !== -1) {
      track.keyframes[existing] = keyframe;
    } else {
      track.keyframes.push(keyframe);
      sortTrack(track);
    }
    return keyframe;
  }

  removeKeyframe(layerId: string, property: string, time: number): boolean {
    const track = this.track(layerId, property);
    if (!track) return false;
    const index = track.keyframes.findIndex((keyframe) => keyframe.time === time);
    if (index === -1) return false;
    track.keyframes.splice(index, 1);
    return true;
  }

  /** A deep copy, for keeping one take while editing another. */
  clone(): Timeline {
    const copy: Performance = {
      duration: this.duration,
      fps: this.fps,
      layers: this.performance.layers.map((layer) => ({
        ...layer,
        tracks: layer.tracks.map((track) => ({
          ...track,
          keyframes: track.keyframes.map((keyframe) => ({
            ...keyframe,
            ...(keyframe.bezier ? { bezier: [...keyframe.bezier] as CubicBezier } : {}),
          })),
        })),
      })),
    };
    if (this.performance.name !== undefined) copy.name = this.performance.name;
    return new Timeline(copy);
  }

  toJSON(): Performance {
    return this.performance;
  }
}

/** Called once per frame with the sampled stage and the playhead. */
export type FrameCallback = (values: SampleMap, time: number) => void;

export interface PlayerOptions {
  loop?: boolean;
  /** Playback speed; 1 is the take as performed, negative rewinds. */
  rate?: number;
  onEnded?: () => void;
  /** Clock in milliseconds. Injectable for tests. */
  now?: () => number;
  requestFrame?: (callback: (timestamp: number) => void) => number;
  cancelFrame?: (handle: number) => void;
}

function defaultRequestFrame(callback: (timestamp: number) => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(callback);
  }
  // Headless (node, a worker): a 60fps timer keeps the same contract.
  return setTimeout(() => callback(performance.now()), 16) as unknown as number;
}

function defaultCancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle);
  } else {
    clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
  }
}

/**
 * Plays a timeline. The player owns the playhead and the frame
 * clock; rendering is whatever the callback does with the sampled
 * values. Seeking renders immediately, even while paused, so a
 * scrubbed stage is never a frame behind the hand scrubbing it.
 */
export class Player {
  loop: boolean;
  onEnded: (() => void) | undefined;

  #timeline: Timeline;
  #onFrame: FrameCallback;
  #now: () => number;
  #requestFrame: (callback: (timestamp: number) => void) => number;
  #cancelFrame: (handle: number) => void;

  #time = 0;
  #rate: number;
  #playing = false;
  #frameHandle: number | undefined;
  #lastTimestamp: number | undefined;

  constructor(
    source: Timeline | Performance,
    onFrame: FrameCallback,
    options: PlayerOptions = {},
  ) {
    this.#timeline = source instanceof Timeline ? source : new Timeline(source);
    this.#onFrame = onFrame;
    this.loop = options.loop ?? false;
    this.onEnded = options.onEnded;
    this.#rate = 1;
    if (options.rate !== undefined) this.rate = options.rate;
    this.#now = options.now ?? (() => performance.now());
    this.#requestFrame = options.requestFrame ?? defaultRequestFrame;
    this.#cancelFrame = options.cancelFrame ?? defaultCancelFrame;
  }

  get timeline(): Timeline {
    return this.#timeline;
  }

  get duration(): number {
    return this.#timeline.duration;
  }

  /** Playhead position in seconds. */
  get time(): number {
    return this.#time;
  }

  get currentTime(): number {
    return this.#time;
  }

  set currentTime(time: number) {
    this.seek(time);
  }

  get playing(): boolean {
    return this.#playing;
  }

  get rate(): number {
    return this.#rate;
  }

  set rate(rate: number) {
    assertFinite(rate, 'player rate');
    if (rate === 0) throw new RangeError('player rate must not be 0');
    this.#rate = rate;
  }

  /** Swap in another take and rewind. */
  load(source: Timeline | Performance): this {
    this.pause();
    this.#timeline = source instanceof Timeline ? source : new Timeline(source);
    this.#time = 0;
    this.#emit();
    return this;
  }

  play(): this {
    if (this.#playing) return this;
    // Pressing play at the end means "again", not "stay ended".
    if (this.#rate > 0 && this.#time >= this.duration) this.#time = 0;
    if (this.#rate < 0 && this.#time <= 0) this.#time = this.duration;
    this.#playing = true;
    this.#lastTimestamp = undefined;
    this.#schedule();
    return this;
  }

  pause(): this {
    this.#playing = false;
    this.#lastTimestamp = undefined;
    if (this.#frameHandle !== undefined) {
      this.#cancelFrame(this.#frameHandle);
      this.#frameHandle = undefined;
    }
    return this;
  }

  /** Pause and rewind to the top. */
  stop(): this {
    this.pause();
    this.#time = 0;
    this.#emit();
    return this;
  }

  seek(time: number): this {
    assertFinite(time, 'seek time');
    this.#time = clamp(time, 0, this.duration);
    // The next frame measures from here, not from before the jump.
    this.#lastTimestamp = undefined;
    this.#emit();
    return this;
  }

  setLoop(loop: boolean): this {
    this.loop = loop;
    return this;
  }

  /** Stop the clock for good; the player can still seek and replay. */
  destroy(): void {
    this.pause();
  }

  #schedule(): void {
    this.#frameHandle = this.#requestFrame((timestamp) => this.#tick(timestamp));
  }

  #emit(): void {
    this.#onFrame(this.#timeline.sample(this.#time), this.#time);
  }

  #tick(timestamp: number): void {
    if (!this.#playing) return;
    const now = Number.isFinite(timestamp) ? timestamp : this.#now();

    if (this.#lastTimestamp === undefined) {
      // First frame after play/seek only sets the baseline; the
      // playhead does not lurch by however long the tab was asleep.
      this.#lastTimestamp = now;
      this.#schedule();
      this.#emit();
      return;
    }

    const elapsed = ((now - this.#lastTimestamp) / 1000) * this.#rate;
    this.#lastTimestamp = now;
    this.#time += elapsed;

    const duration = this.duration;
    const pastEnd = this.#rate > 0 && this.#time >= duration;
    const pastStart = this.#rate < 0 && this.#time <= 0;

    if ((pastEnd || pastStart) && duration > 0 && this.loop) {
      // Keep the overshoot: looping on the frame boundary instead of
      // the true instant makes a take drift a little every lap.
      this.#time = ((this.#time % duration) + duration) % duration;
      this.#schedule();
      this.#emit();
      return;
    }

    if (pastEnd || pastStart || duration === 0) {
      this.#time = clamp(this.#time, 0, duration);
      this.#playing = false;
      this.#frameHandle = undefined;
      this.#lastTimestamp = undefined;
      this.#emit();
      this.onEnded?.();
      return;
    }

    // Schedule before emitting, so a callback that pauses cancels a
    // real pending frame instead of racing one not yet requested.
    this.#schedule();
    this.#emit();
  }
}
