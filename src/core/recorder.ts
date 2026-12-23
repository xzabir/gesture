import { Timeline } from './timeline.js';
import {
  sampleKey,
  type Keyframe,
  type Layer,
  type LayerKind,
  type Performance,
  type RecordedSample,
  type Track,
  type Vec2,
} from './types.js';

/**
 * The capture side of the engine. A recorder takes raw values as a
 * hand produces them — unevenly spaced, too many of them, with the
 * hesitation left in — and turns them into a performance of editable
 * keyframes when the take is done.
 *
 * Times handed to `start`, `record`, and `stop` are seconds. They
 * may be read off a clock (`performance.now() / 1000`) or already
 * relative to the take; anything earlier than the moment `start`
 * was given is taken as relative, anything later is measured from
 * that moment. Omit the time and the recorder reads the clock.
 */

export interface RecorderLayer {
  id: string;
  name?: string;
  kind?: LayerKind;
}

export interface RecorderOptions {
  /** Layers known up front, in stage order. Others join as recorded. */
  layers?: RecorderLayer[];
  /** Kind given to layers first seen through `record`. Default shape. */
  defaultKind?: LayerKind;
  /** Clock in seconds. Injectable for tests. */
  now?: () => number;
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number, got ${value}`);
  }
}

/**
 * Thin a run of samples down to the ones that carry the movement.
 * Recursive subdivision: keep the sample that strays furthest from
 * the straight line between its neighbours, then ask the same of
 * each half, until every dropped sample lies within `tolerance`
 * (in value units) of the line that replaces it. Endpoints always
 * survive, so the take still starts and ends where the hand did.
 */
export function simplifySamples(
  samples: readonly RecordedSample[],
  tolerance: number,
): RecordedSample[] {
  assertFinite(tolerance, 'tolerance');
  if (tolerance < 0) {
    throw new RangeError(`tolerance must be >= 0, got ${tolerance}`);
  }
  if (samples.length <= 2) return [...samples];

  const keep = new Array<boolean>(samples.length).fill(false);
  keep[0] = true;
  keep[samples.length - 1] = true;

  const subdivide = (from: number, to: number): void => {
    const a = samples[from] as RecordedSample;
    const b = samples[to] as RecordedSample;
    const span = b.time - a.time;

    let worstIndex = -1;
    let worstError = tolerance;
    for (let i = from + 1; i < to; i += 1) {
      const sample = samples[i] as RecordedSample;
      const expected =
        span <= 0
          ? b.value
          : a.value + ((b.value - a.value) * (sample.time - a.time)) / span;
      const error = Math.abs(sample.value - expected);
      if (error > worstError) {
        worstError = error;
        worstIndex = i;
      }
    }

    if (worstIndex === -1) return;
    keep[worstIndex] = true;
    subdivide(from, worstIndex);
    subdivide(worstIndex, to);
  };

  subdivide(0, samples.length - 1);
  return samples.filter((_, index) => keep[index]);
}

export class Recorder {
  #layers = new Map<string, Required<RecorderLayer>>();
  #samples: RecordedSample[] = [];
  #defaultKind: LayerKind;
  #now: () => number;

  #recording = false;
  #startedAt: number | undefined;
  #stoppedAt: number | undefined;

  constructor(options: RecorderOptions = {}) {
    this.#defaultKind = options.defaultKind ?? 'shape';
    this.#now = options.now ?? (() => performance.now() / 1000);
    for (const layer of options.layers ?? []) {
      this.registerLayer(layer.id, layer.name, layer.kind);
    }
  }

  get recording(): boolean {
    return this.#recording;
  }

  get isRecording(): boolean {
    return this.#recording;
  }

  get sampleCount(): number {
    return this.#samples.length;
  }

  /** The raw take so far, oldest first. A copy — edit freely. */
  get samples(): RecordedSample[] {
    return [...this.#samples];
  }

  /**
   * Declare a layer before recording it, so it keeps its name, its
   * kind, and its place in the stage order. Layers that are only
   * ever recorded join in first-seen order, named by their id.
   */
  registerLayer(id: string, name?: string, kind?: LayerKind): this {
    const existing = this.#layers.get(id);
    this.#layers.set(id, {
      id,
      name: name ?? existing?.name ?? id,
      kind: kind ?? existing?.kind ?? this.#defaultKind,
    });
    return this;
  }

  /** Begin a take. Any previous take is cleared. */
  start(at?: number): this {
    if (at !== undefined) assertFinite(at, 'start time');
    this.#samples = [];
    this.#startedAt = at ?? this.#now();
    this.#stoppedAt = undefined;
    this.#recording = true;
    return this;
  }

  /** End the take. Samples recorded after this are ignored. */
  stop(at?: number): this {
    if (at !== undefined) assertFinite(at, 'stop time');
    if (this.#recording) {
      this.#stoppedAt = this.#relative(at ?? this.#now());
      this.#recording = false;
    }
    return this;
  }

  /** Throw the take away and rewind to idle. */
  clear(): this {
    this.#samples = [];
    this.#recording = false;
    this.#startedAt = undefined;
    this.#stoppedAt = undefined;
    return this;
  }

  /**
   * Capture one value. Returns false when the recorder is stopped
   * and the sample was dropped. Recording without calling `start`
   * first begins a take implicitly, with times read as relative.
   */
  record(layerId: string, property: string, value: number, time?: number): boolean {
    assertFinite(value, `value for ${sampleKey(layerId, property)}`);
    if (time !== undefined) assertFinite(time, 'record time');

    if (!this.#recording) {
      if (this.#startedAt !== undefined) return false; // stopped take
      this.#startedAt = 0;
      this.#recording = true;
    }

    if (!this.#layers.has(layerId)) this.registerLayer(layerId);
    this.#samples.push({
      layerId,
      property,
      value,
      time: this.#relative(time ?? this.#now()),
    });
    return true;
  }

  /** Capture a point as its `x` and `y` properties in one call. */
  recordPoint(layerId: string, point: Vec2, time?: number): boolean {
    const x = this.record(layerId, 'x', point.x, time);
    const y = this.record(layerId, 'y', point.y, time);
    return x && y;
  }

  /**
   * Drop samples the movement does not need, per property, keeping
   * every dropped point within `tolerance` of the line that
   * replaces it. A shaky hand at 120Hz becomes a handful of
   * keyframes a person can actually edit. Applies to the current
   * take; call it before `toPerformance`.
   */
  simplify(tolerance: number): this {
    const groups = new Map<string, RecordedSample[]>();
    for (const sample of this.#samples) {
      // NUL separator: layer ids may contain dots, properties may too.
      const key = `${sample.layerId}\0${sample.property}`;
      const group = groups.get(key);
      if (group) group.push(sample);
      else groups.set(key, [sample]);
    }

    const kept: RecordedSample[] = [];
    for (const group of groups.values()) {
      group.sort((a, b) => a.time - b.time);
      kept.push(...simplifySamples(dedupe(group), tolerance));
    }
    kept.sort((a, b) => a.time - b.time);
    this.#samples = kept;
    return this;
  }

  /**
   * The take as a performance: layers in stage order, one track per
   * recorded property, keyframes sorted with one pose per instant
   * (the last value recorded at an instant wins). Duration defaults
   * to when the take stopped, or its last sample; fps to 30.
   */
  toPerformance(duration?: number, fps = 30): Performance {
    if (duration !== undefined) {
      assertFinite(duration, 'duration');
      if (duration < 0) {
        throw new RangeError(`duration must be >= 0, got ${duration}`);
      }
    }
    assertFinite(fps, 'fps');
    if (fps <= 0) throw new RangeError(`fps must be > 0, got ${fps}`);

    const tracksByLayer = new Map<string, Map<string, Track>>();
    let lastSampleAt = 0;

    const ordered = [...this.#samples].sort((a, b) => a.time - b.time);
    for (const sample of ordered) {
      lastSampleAt = Math.max(lastSampleAt, sample.time);
      let tracks = tracksByLayer.get(sample.layerId);
      if (!tracks) {
        tracks = new Map();
        tracksByLayer.set(sample.layerId, tracks);
      }
      let track = tracks.get(sample.property);
      if (!track) {
        track = {
          id: sampleKey(sample.layerId, sample.property),
          property: sample.property,
          keyframes: [],
        };
        tracks.set(sample.property, track);
      }
      const keyframe: Keyframe = { time: sample.time, value: sample.value };
      const previous = track.keyframes[track.keyframes.length - 1];
      if (previous && previous.time === sample.time) {
        track.keyframes[track.keyframes.length - 1] = keyframe;
      } else {
        track.keyframes.push(keyframe);
      }
    }

    const layers: Layer[] = [...this.#layers.values()].map((meta) => ({
      id: meta.id,
      name: meta.name,
      kind: meta.kind,
      tracks: [...(tracksByLayer.get(meta.id)?.values() ?? [])],
    }));

    return {
      duration: duration ?? Math.max(this.#stoppedAt ?? 0, lastSampleAt),
      fps,
      layers,
    };
  }

  /** The take as a timeline, ready to play or keep editing. */
  toTimeline(duration?: number, fps = 30): Timeline {
    return new Timeline(this.toPerformance(duration, fps));
  }

  /**
   * Clock time to take time. A reading earlier than the start
   * moment can only be an already-relative time, so it passes
   * through; anything later is measured from the start.
   */
  #relative(time: number): number {
    const startedAt = this.#startedAt ?? 0;
    return Math.max(0, time >= startedAt ? time - startedAt : time);
  }
}

/** One pose per instant, last value wins; input must be time-sorted. */
function dedupe(samples: RecordedSample[]): RecordedSample[] {
  const result: RecordedSample[] = [];
  for (const sample of samples) {
    const previous = result[result.length - 1];
    if (previous && previous.time === sample.time) {
      result[result.length - 1] = sample;
    } else {
      result.push(sample);
    }
  }
  return result;
}
