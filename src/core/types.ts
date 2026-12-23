/**
 * The data model. Everything in Gesture — recording, playback, every
 * exporter — speaks in these five shapes and nothing else.
 *
 * Conventions that hold across the whole engine:
 *
 * - Time is always seconds, starting at 0. Never milliseconds, never
 *   frames. `fps` only says how finely a take was captured or should
 *   be resampled on export.
 * - A keyframe's `easing` describes the segment that *starts* at that
 *   keyframe, i.e. how the value travels toward the next keyframe.
 *   The last keyframe's easing is inert. No easing means linear —
 *   which is what a recorded performance is, frame by frame.
 * - Values are plain numbers in whatever unit the property uses:
 *   `x`/`y` normalized 0–1 against the stage, `scale` around 1,
 *   `rotation` in radians, `opacity` 0–1, `weight` a font weight.
 *   The engine interpolates numbers; meaning is the caller's.
 */

/** A point, usually normalized 0–1 against the stage. */
export interface Vec2 {
  x: number;
  y: number;
}

/**
 * How a value travels between two keyframes. `bezier` reads its curve
 * from the keyframe's `bezier` control points; `spring` overshoots
 * and settles, like a hand arriving slightly too fast.
 */
export type EasingName =
  'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'spring' | 'bezier';

/** Cubic-bezier control points: [x1, y1, x2, y2], as in CSS. */
export type CubicBezier = [number, number, number, number];

export interface Keyframe {
  /** Seconds from the start of the performance. */
  time: number;
  value: number;
  /** Easing for the segment starting here. Defaults to linear. */
  easing?: EasingName;
  /** Control points, used when `easing` is `'bezier'`. */
  bezier?: CubicBezier;
}

/**
 * One animated property of one layer: `x`, `rotation`, `weight`, …
 * Keyframes are kept sorted by time; at most one per instant.
 */
export interface Track {
  id: string;
  property: string;
  keyframes: Keyframe[];
}

export type LayerKind = 'type' | 'shape' | 'image';

export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  tracks: Track[];
}

/**
 * A whole take: the thing you record, play back, and export.
 * Plain JSON all the way down — a performance can be saved, diffed,
 * hand-edited, and loaded back without losing anything.
 */
export interface Performance {
  /** Optional title for the take, e.g. "logo intro, third try". */
  name?: string;
  /** Length in seconds. Keyframes may sit past it; they just never play. */
  duration: number;
  /** Capture / resample rate the take was performed at. */
  fps: number;
  layers: Layer[];
}

/** One raw captured value, before it becomes a keyframe. */
export interface RecordedSample {
  layerId: string;
  property: string;
  value: number;
  /** Seconds from the start of the take. */
  time: number;
}

/** Sampled values for one instant, keyed by `${layerId}.${property}`. */
export type SampleMap = Map<string, number>;

/**
 * The properties the demo and exporters know how to render. Tracks
 * may carry any other property name — the engine does not care — but
 * these are the ones with agreed units.
 */
export const KNOWN_PROPERTIES = [
  'x',
  'y',
  'scale',
  'rotation',
  'opacity',
  'weight',
  'tracking',
] as const;

export type KnownProperty = (typeof KNOWN_PROPERTIES)[number];

/** The map key under which a layer property is sampled. */
export function sampleKey(layerId: string, property: string): string {
  return `${layerId}.${property}`;
}

/** An empty take of the given length, ready to record into. */
export function emptyPerformance(duration = 0, fps = 30): Performance {
  return { duration, fps, layers: [] };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isKeyframe(value: unknown): value is Keyframe {
  if (typeof value !== 'object' || value === null) return false;
  const kf = value as Record<string, unknown>;
  if (!isFiniteNumber(kf.time) || !isFiniteNumber(kf.value)) return false;
  if (
    kf.bezier !== undefined &&
    (!Array.isArray(kf.bezier) ||
      kf.bezier.length !== 4 ||
      !kf.bezier.every(isFiniteNumber))
  ) {
    return false;
  }
  return true;
}

function isTrack(value: unknown): value is Track {
  if (typeof value !== 'object' || value === null) return false;
  const track = value as Record<string, unknown>;
  return (
    typeof track.id === 'string' &&
    typeof track.property === 'string' &&
    Array.isArray(track.keyframes) &&
    track.keyframes.every(isKeyframe)
  );
}

function isLayer(value: unknown): value is Layer {
  if (typeof value !== 'object' || value === null) return false;
  const layer = value as Record<string, unknown>;
  return (
    typeof layer.id === 'string' &&
    typeof layer.name === 'string' &&
    (layer.kind === 'type' || layer.kind === 'shape' || layer.kind === 'image') &&
    Array.isArray(layer.tracks) &&
    layer.tracks.every(isTrack)
  );
}

/**
 * Structural check for a performance loaded from JSON or handed in by
 * another tool. Checks shape, not taste: an empty take passes.
 */
export function isPerformance(value: unknown): value is Performance {
  if (typeof value !== 'object' || value === null) return false;
  const perf = value as Record<string, unknown>;
  return (
    isFiniteNumber(perf.duration) &&
    perf.duration >= 0 &&
    isFiniteNumber(perf.fps) &&
    perf.fps > 0 &&
    Array.isArray(perf.layers) &&
    perf.layers.every(isLayer)
  );
}
