import { describe, expect, it } from 'vitest';

import { Recorder, simplifySamples } from '../src/core/recorder';
import type { RecordedSample } from '../src/core/types';

const sample = (time: number, value: number): RecordedSample => ({
  layerId: 'title',
  property: 'x',
  time,
  value,
});

// A hand sweeping out and back: peak at 0.5s, trough at 1.5s.
const sweep = (count = 41): RecordedSample[] =>
  Array.from({ length: count }, (_, i) => {
    const time = (i / (count - 1)) * 2;
    return sample(time, 100 * Math.sin(Math.PI * time));
  });

describe('Recorder', () => {
  it('stores samples relative to the moment the take started', () => {
    const recorder = new Recorder();
    recorder.start(100);
    expect(recorder.recording).toBe(true);
    recorder.record('title', 'x', 0, 100);
    recorder.record('title', 'x', 60, 100.5);
    recorder.record('title', 'x', 120, 101);
    recorder.stop(101.25);
    expect(recorder.recording).toBe(false);
    expect(recorder.samples.map((s) => [s.time, s.value])).toEqual([
      [0, 0],
      [0.5, 60],
      [1, 120],
    ]);
    // Duration runs to when the hand stopped, not the last sample.
    expect(recorder.toPerformance().duration).toBeCloseTo(1.25, 6);
  });

  it('accepts times that are already relative to the take', () => {
    const recorder = new Recorder();
    recorder.start(100);
    recorder.record('title', 'x', 10, 0.25);
    expect(recorder.samples[0]?.time).toBeCloseTo(0.25, 6);
  });

  it('recording without start begins a take implicitly', () => {
    const recorder = new Recorder();
    expect(recorder.record('title', 'x', 5, 0)).toBe(true);
    expect(recorder.recording).toBe(true);
    expect(recorder.sampleCount).toBe(1);
  });

  it('ignores samples after stop, and start clears the old take', () => {
    const recorder = new Recorder();
    recorder.start(0);
    recorder.record('title', 'x', 1, 0);
    recorder.stop(1);
    expect(recorder.record('title', 'x', 2, 0.5)).toBe(false);
    expect(recorder.sampleCount).toBe(1);

    recorder.start(10);
    expect(recorder.sampleCount).toBe(0);
    recorder.record('title', 'x', 9, 10);
    expect(recorder.samples.map((s) => s.value)).toEqual([9]);
  });

  it('recordPoint captures x and y as separate tracks', () => {
    const recorder = new Recorder();
    recorder.start(0);
    recorder.recordPoint('cursor', { x: 0.25, y: 0.75 }, 0);
    recorder.recordPoint('cursor', { x: 0.5, y: 0.5 }, 1);
    const perf = recorder.toPerformance();
    const layer = perf.layers.find((l) => l.id === 'cursor');
    expect(layer?.tracks.map((t) => t.property).sort()).toEqual(['x', 'y']);
    const y = layer?.tracks.find((t) => t.property === 'y');
    expect(y?.keyframes).toEqual([
      { time: 0, value: 0.75 },
      { time: 1, value: 0.5 },
    ]);
  });

  it('keeps registered layer names, kinds, and stage order', () => {
    const recorder = new Recorder({
      layers: [
        { id: 'title', name: 'Title', kind: 'type' },
        { id: 'badge', name: 'Badge', kind: 'shape' },
      ],
    });
    recorder.start(0);
    // Recorded badge-first; the stage order still wins.
    recorder.record('badge', 'scale', 1, 0);
    recorder.record('title', 'x', 0, 0);
    const perf = recorder.toPerformance();
    expect(perf.layers.map((l) => [l.id, l.name, l.kind])).toEqual([
      ['title', 'Title', 'type'],
      ['badge', 'Badge', 'shape'],
    ]);
  });

  it('the last value recorded at an instant wins', () => {
    const recorder = new Recorder();
    recorder.start(0);
    recorder.record('title', 'x', 10, 0.5);
    recorder.record('title', 'x', 20, 0.5);
    const perf = recorder.toPerformance();
    expect(perf.layers[0]?.tracks[0]?.keyframes).toEqual([{ time: 0.5, value: 20 }]);
  });

  it('a recorded take plays back through a timeline', () => {
    const recorder = new Recorder();
    recorder.start(0);
    recorder.record('title', 'x', 0, 0);
    recorder.record('title', 'x', 100, 2);
    recorder.stop(2);
    const timeline = recorder.toTimeline();
    expect(timeline.duration).toBeCloseTo(2, 6);
    expect(timeline.valueAt('title', 'x', 1)).toBeCloseTo(50, 6);
  });

  it('rejects non-finite values instead of recording them', () => {
    const recorder = new Recorder();
    recorder.start(0);
    expect(() => recorder.record('title', 'x', NaN, 0)).toThrow();
    expect(recorder.sampleCount).toBe(0);
  });
});

describe('simplifySamples', () => {
  it('collapses a straight line to its endpoints', () => {
    const line = Array.from({ length: 21 }, (_, i) => sample(i / 10, i * 5));
    const kept = simplifySamples(line, 0.01);
    expect(kept).toEqual([line[0], line.at(-1)]);
  });

  it('thins a sweep while preserving its extrema and endpoints', () => {
    const original = sweep();
    const kept = simplifySamples(original, 1);
    expect(kept.length).toBeLessThan(original.length);
    expect(kept.length).toBeGreaterThan(2);
    expect(kept[0]).toEqual(original[0]);
    expect(kept.at(-1)).toEqual(original.at(-1));
    expect(Math.max(...kept.map((s) => s.value))).toBeCloseTo(100, 6);
    expect(Math.min(...kept.map((s) => s.value))).toBeCloseTo(-100, 6);
    // The peak and trough survive at the moments the hand hit them.
    expect(kept.find((s) => s.value > 99)?.time).toBeCloseTo(0.5, 6);
    expect(kept.find((s) => s.value < -99)?.time).toBeCloseTo(1.5, 6);
  });

  it('every dropped sample lies within tolerance of the kept line', () => {
    const original = sweep(81);
    const tolerance = 2;
    const kept = simplifySamples(original, tolerance);
    const valueAt = (time: number): number => {
      const after = kept.findIndex((s) => s.time >= time);
      if (after <= 0) return kept[0]?.value ?? NaN;
      const a = kept[after - 1] as RecordedSample;
      const b = kept[after] as RecordedSample;
      return a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time);
    };
    for (const point of original) {
      expect(Math.abs(point.value - valueAt(point.time))).toBeLessThanOrEqual(
        tolerance + 1e-9,
      );
    }
  });

  it('a larger tolerance never keeps more points', () => {
    const original = sweep(81);
    const counts = [0.1, 1, 5, 20].map((t) => simplifySamples(original, t).length);
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]).toBeLessThanOrEqual(counts[i - 1] ?? Infinity);
    }
    expect(counts[0]).toBeGreaterThan(counts.at(-1) ?? 0);
  });

  it('keeps a spike that a straight line would erase', () => {
    const points = [
      sample(0, 0),
      sample(0.25, 0),
      sample(0.5, 50),
      sample(0.75, 0),
      sample(1, 0),
    ];
    const kept = simplifySamples(points, 1);
    expect(kept.map((s) => s.value)).toContain(50);
  });

  it('leaves two or fewer samples alone and rejects bad tolerance', () => {
    expect(simplifySamples([], 1)).toEqual([]);
    expect(simplifySamples([sample(0, 3)], 1)).toEqual([sample(0, 3)]);
    expect(() => simplifySamples(sweep(), -1)).toThrow();
  });
});

describe('Recorder.simplify', () => {
  it('thins each property on its own terms', () => {
    const recorder = new Recorder();
    recorder.start(0);
    // x travels in a straight line; y sweeps out and back.
    for (let i = 0; i <= 40; i += 1) {
      const time = i / 20;
      recorder.record('title', 'x', time * 50, time);
      recorder.record('title', 'y', 100 * Math.sin(Math.PI * time), time);
    }
    recorder.stop(2);
    const before = recorder.sampleCount;
    recorder.simplify(1);
    expect(recorder.sampleCount).toBeLessThan(before);

    const perf = recorder.toPerformance();
    const x = perf.layers[0]?.tracks.find((t) => t.property === 'x');
    const y = perf.layers[0]?.tracks.find((t) => t.property === 'y');
    // The straight line is just its ends now…
    expect(x?.keyframes).toEqual([
      { time: 0, value: 0 },
      { time: 2, value: 100 },
    ]);
    // …while the sweep keeps its shape and its extrema.
    expect(y?.keyframes.length).toBeGreaterThan(2);
    expect(Math.max(...(y?.keyframes.map((k) => k.value) ?? []))).toBeCloseTo(100, 6);
    expect(Math.min(...(y?.keyframes.map((k) => k.value) ?? []))).toBeCloseTo(-100, 6);
  });
});
