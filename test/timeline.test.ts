import { describe, expect, it, vi } from 'vitest';

import { Timeline, Player } from '../src/core/timeline';
import type { Performance } from '../src/core/types';

// A two-second take: the title slides right and fades in, the badge
// only exists for the middle second.
function take(): Performance {
  return {
    name: 'title intro',
    duration: 2,
    fps: 30,
    layers: [
      {
        id: 'title',
        name: 'Title',
        kind: 'type',
        tracks: [
          {
            id: 'title.x',
            property: 'x',
            keyframes: [
              { time: 0, value: 0 },
              { time: 2, value: 100 },
            ],
          },
          {
            id: 'title.opacity',
            property: 'opacity',
            keyframes: [
              { time: 0, value: 0, easing: 'ease-in' },
              { time: 1, value: 1 },
              { time: 2, value: 1 },
            ],
          },
          { id: 'title.empty', property: 'weight', keyframes: [] },
        ],
      },
      {
        id: 'badge',
        name: 'Badge',
        kind: 'shape',
        tracks: [
          {
            id: 'badge.scale',
            property: 'scale',
            keyframes: [
              { time: 0.5, value: 1 },
              { time: 1.5, value: 2 },
            ],
          },
        ],
      },
    ],
  };
}

describe('Timeline sampling', () => {
  it('interpolates linearly between keyframes', () => {
    const timeline = new Timeline(take());
    expect(timeline.sample(0).get('title.x')).toBeCloseTo(0, 6);
    expect(timeline.sample(0.5).get('title.x')).toBeCloseTo(25, 6);
    expect(timeline.sample(1).get('title.x')).toBeCloseTo(50, 6);
    expect(timeline.sample(2).get('title.x')).toBeCloseTo(100, 6);
  });

  it('keys sampled values by layer and property, skipping empty tracks', () => {
    const values = new Timeline(take()).sample(1);
    expect([...values.keys()].sort()).toEqual([
      'badge.scale',
      'title.opacity',
      'title.x',
    ]);
    expect(values.get('badge.scale')).toBeCloseTo(1.5, 6);
  });

  it('holds the nearest value outside a track’s keyframed span', () => {
    const timeline = new Timeline(take());
    // The badge starts at 0.5s and ends at 1.5s; outside that it sits
    // at its first/last pose rather than vanishing.
    expect(timeline.valueAt('badge', 'scale', 0)).toBeCloseTo(1, 6);
    expect(timeline.valueAt('badge', 'scale', 2)).toBeCloseTo(2, 6);
  });

  it('clamps sample time into the performance', () => {
    const timeline = new Timeline(take());
    expect(timeline.sample(-3).get('title.x')).toBeCloseTo(0, 6);
    expect(timeline.sample(99).get('title.x')).toBeCloseTo(100, 6);
  });

  it('applies the easing of the segment that is starting', () => {
    const timeline = new Timeline(take());
    // ease-in over 0..1s: halfway in time is well under halfway in value.
    const midway = timeline.valueAt('title', 'opacity', 0.5) ?? NaN;
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(0.5);
    expect(timeline.valueAt('title', 'opacity', 1)).toBeCloseTo(1, 6);
  });

  it('ease-out arrives early and a custom bezier is honoured', () => {
    const perf = take();
    const x = perf.layers[0]?.tracks[0];
    if (!x) throw new Error('fixture drifted');
    x.keyframes = [
      { time: 0, value: 0, easing: 'ease-out' },
      { time: 1, value: 100, easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
      { time: 2, value: 200 },
    ];
    const timeline = new Timeline(perf);
    expect(timeline.valueAt('title', 'x', 0.5)).toBeGreaterThan(50);
    // Symmetric bezier: halfway through the second segment is halfway.
    expect(timeline.valueAt('title', 'x', 1.5)).toBeCloseTo(150, 3);
  });

  it('spring easing overshoots its target before landing', () => {
    const perf = take();
    const x = perf.layers[0]?.tracks[0];
    if (!x) throw new Error('fixture drifted');
    x.keyframes = [
      { time: 0, value: 0, easing: 'spring' },
      { time: 2, value: 100 },
    ];
    const timeline = new Timeline(perf);
    let peak = -Infinity;
    for (let i = 0; i <= 200; i += 1) {
      peak = Math.max(peak, timeline.valueAt('title', 'x', (i / 200) * 2) ?? NaN);
    }
    expect(peak).toBeGreaterThan(100);
    expect(timeline.valueAt('title', 'x', 2)).toBeCloseTo(100, 6);
  });

  it('sorts keyframes handed in out of order', () => {
    const perf = take();
    const x = perf.layers[0]?.tracks[0];
    if (!x) throw new Error('fixture drifted');
    x.keyframes.reverse();
    const timeline = new Timeline(perf);
    expect(timeline.valueAt('title', 'x', 1)).toBeCloseTo(50, 6);
  });

  it('returns undefined for a property or layer that does not exist', () => {
    const timeline = new Timeline(take());
    expect(timeline.valueAt('title', 'rotation', 1)).toBeUndefined();
    expect(timeline.valueAt('nope', 'x', 1)).toBeUndefined();
  });

  it('rejects a performance with a broken duration, fps, or keyframe', () => {
    expect(() => new Timeline({ ...take(), duration: -1 })).toThrow();
    expect(() => new Timeline({ ...take(), fps: 0 })).toThrow();
    const perf = take();
    perf.layers[0]?.tracks[0]?.keyframes.push({ time: NaN, value: 0 });
    expect(() => new Timeline(perf)).toThrow();
  });
});

describe('Timeline editing', () => {
  it('addKeyframe creates a track and sampling picks it up', () => {
    const timeline = new Timeline(take());
    timeline.addKeyframe('title', 'rotation', { time: 0, value: 0 });
    timeline.addKeyframe('title', 'rotation', { time: 2, value: 90 });
    expect(timeline.valueAt('title', 'rotation', 1)).toBeCloseTo(45, 6);
  });

  it('addKeyframe on an existing instant replaces that pose', () => {
    const timeline = new Timeline(take());
    timeline.addKeyframe('title', 'x', { time: 2, value: 40 });
    expect(timeline.track('title', 'x')?.keyframes).toHaveLength(2);
    expect(timeline.valueAt('title', 'x', 2)).toBeCloseTo(40, 6);
    expect(timeline.valueAt('title', 'x', 1)).toBeCloseTo(20, 6);
  });

  it('addKeyframe inserts in time order and refuses unknown layers', () => {
    const timeline = new Timeline(take());
    timeline.addKeyframe('title', 'x', { time: 1, value: 80 });
    const times = timeline.track('title', 'x')?.keyframes.map((k) => k.time);
    expect(times).toEqual([0, 1, 2]);
    expect(timeline.valueAt('title', 'x', 0.5)).toBeCloseTo(40, 6);
    expect(() => timeline.addKeyframe('ghost', 'x', { time: 0, value: 0 })).toThrow();
  });

  it('removeKeyframe and removeLayer report whether anything went', () => {
    const timeline = new Timeline(take());
    expect(timeline.removeKeyframe('title', 'x', 2)).toBe(true);
    expect(timeline.removeKeyframe('title', 'x', 2)).toBe(false);
    expect(timeline.valueAt('title', 'x', 2)).toBeCloseTo(0, 6);
    expect(timeline.removeLayer('badge')).toBe(true);
    expect(timeline.removeLayer('badge')).toBe(false);
    expect(timeline.sample(1).has('badge.scale')).toBe(false);
  });

  it('a clone can be edited without touching the original take', () => {
    const timeline = new Timeline(take());
    const copy = timeline.clone();
    copy.addKeyframe('title', 'x', { time: 1, value: 999 });
    expect(copy.valueAt('title', 'x', 1)).toBeCloseTo(999, 6);
    expect(timeline.valueAt('title', 'x', 1)).toBeCloseTo(50, 6);
  });
});

// A hand-cranked frame clock: frames only happen when the test pumps.
function rig(options: { loop?: boolean; rate?: number; onEnded?: () => void } = {}) {
  const pending = new Map<number, (timestamp: number) => void>();
  let nextId = 1;
  const frames: { time: number; x: number | undefined }[] = [];
  const player = new Player(
    take(),
    (values, time) => frames.push({ time, x: values.get('title.x') }),
    {
      ...options,
      requestFrame: (callback) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, callback);
        return id;
      },
      cancelFrame: (id) => {
        pending.delete(id);
      },
    },
  );
  const pump = (timestamp: number) => {
    const callbacks = [...pending.values()];
    pending.clear();
    for (const callback of callbacks) callback(timestamp);
  };
  return { player, frames, pump, pending };
}

describe('Player', () => {
  it('seek renders the sampled stage immediately, clamped', () => {
    const { player, frames } = rig();
    player.seek(1);
    expect(player.time).toBeCloseTo(1, 6);
    expect(frames.at(-1)).toEqual({ time: 1, x: 50 });
    player.seek(99);
    expect(player.time).toBeCloseTo(2, 6);
    expect(frames.at(-1)?.x).toBeCloseTo(100, 6);
  });

  it('play advances the playhead by frame timestamps', () => {
    const { player, frames, pump } = rig();
    player.play();
    pump(1000); // first frame only sets the baseline
    expect(player.time).toBeCloseTo(0, 6);
    pump(1500);
    expect(player.time).toBeCloseTo(0.5, 6);
    expect(frames.at(-1)?.x).toBeCloseTo(25, 6);
    pump(2000);
    expect(player.time).toBeCloseTo(1, 6);
    expect(player.playing).toBe(true);
  });

  it('pause freezes the playhead and cancels the pending frame', () => {
    const { player, pump, pending } = rig();
    player.play();
    pump(0);
    pump(500);
    player.pause();
    expect(player.playing).toBe(false);
    expect(pending.size).toBe(0);
    pump(5000); // nothing scheduled, nothing moves
    expect(player.time).toBeCloseTo(0.5, 6);
  });

  it('ends at the duration, emits the final pose, and calls onEnded', () => {
    const onEnded = vi.fn();
    const { player, frames, pump } = rig({ onEnded });
    player.play();
    pump(0);
    pump(2500); // past the 2s duration
    expect(player.time).toBeCloseTo(2, 6);
    expect(player.playing).toBe(false);
    expect(frames.at(-1)?.x).toBeCloseTo(100, 6);
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('pressing play at the end starts again from the top', () => {
    const { player, pump } = rig();
    player.seek(2);
    player.play();
    pump(0);
    pump(500);
    expect(player.time).toBeCloseTo(0.5, 6);
  });

  it('looping wraps and keeps the overshoot', () => {
    const { player, pump } = rig({ loop: true });
    player.seek(1.9);
    player.play();
    pump(0);
    pump(300); // 1.9 + 0.3 wraps to 0.2, not 0
    expect(player.time).toBeCloseTo(0.2, 6);
    expect(player.playing).toBe(true);
  });

  it('rate scales how fast the playhead travels', () => {
    const { player, pump } = rig({ rate: 2 });
    player.play();
    pump(0);
    pump(250);
    expect(player.time).toBeCloseTo(0.5, 6);
    expect(() => {
      player.rate = 0;
    }).toThrow();
  });

  it('stop rewinds and renders the first pose', () => {
    const { player, frames, pump } = rig();
    player.play();
    pump(0);
    pump(1000);
    player.stop();
    expect(player.time).toBe(0);
    expect(player.playing).toBe(false);
    expect(frames.at(-1)).toEqual({ time: 0, x: 0 });
  });
});
