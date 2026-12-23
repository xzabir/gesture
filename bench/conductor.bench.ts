import { bench, describe } from 'vitest';

import { Conductor, conductTypography, type LetterHome } from '../src/core/conductor';
import { Timeline } from '../src/core/timeline';
import type { Performance } from '../src/core/types';

// Run with: npx vitest bench bench/conductor.bench.ts
//
// The numbers that matter here are per-frame costs. Conducting has to
// leave most of a 16ms frame for actually drawing the type, and
// sampling a recorded take has to stay cheap enough to do for every
// layer on every frame.

// A long headline: sixty letters across the stage.
const LETTERS: LetterHome[] = Array.from({ length: 60 }, (_, i) => ({
  x: 0.05 + (i / 59) * 0.9,
  y: 0.5,
}));

// Four seconds of a hand sweeping back and forth, velocities included,
// so the bench measures conducting and not a settled, sleeping line.
const PATH = Array.from({ length: 240 }, (_, i) => {
  const t = i / 60;
  return {
    x: 0.5 + Math.sin(t * 1.7) * 0.38,
    y: 0.5 + Math.sin(t * 2.3 + 1) * 0.3,
    vx: Math.cos(t * 1.7) * 0.65,
    vy: Math.cos(t * 2.3 + 1) * 0.69,
  };
});

describe('conductor', () => {
  const conductor = new Conductor(LETTERS);
  let frame = 0;
  let sink = 0;

  bench('update 60 letters (springs, one frame)', () => {
    const pointer = PATH[frame % PATH.length] as (typeof PATH)[number];
    const poses = conductor.update(pointer, 1 / 60);
    frame += 1;
    sink += poses[30]?.weight ?? 0;
  });

  bench('conductTypography 60 letters (stateless pose)', () => {
    const pointer = PATH[frame % PATH.length] as (typeof PATH)[number];
    const poses = conductTypography(pointer, LETTERS);
    frame += 1;
    sink += poses[30]?.weight ?? 0;
  });

  // Keep the accumulator observable so the work above cannot be
  // optimised into a no-op by an over-eager JIT.
  bench('sink (should be ~free)', () => {
    if (!Number.isFinite(sink)) throw new Error('conductor produced NaN');
  });
});

// A dense recorded take: four properties keyframed at 60fps for 4s.
function denseTake(): Performance {
  const track = (property: string, shape: (t: number) => number) => ({
    id: `title.${property}`,
    property,
    keyframes: Array.from({ length: 241 }, (_, i) => ({
      time: i / 60,
      value: shape(i / 60),
    })),
  });
  return {
    duration: 4,
    fps: 60,
    layers: [
      {
        id: 'title',
        name: 'Title',
        kind: 'type',
        tracks: [
          track('x', (t) => 0.5 + Math.sin(t * 1.7) * 0.38),
          track('y', (t) => 0.5 + Math.sin(t * 2.3 + 1) * 0.3),
          track('scale', (t) => 1 + Math.sin(t * 2) * 0.2),
          track('rotation', (t) => Math.sin(t * 1.3) * 0.2),
        ],
      },
    ],
  };
}

describe('timeline', () => {
  const timeline = new Timeline(denseTake());
  let frame = 0;
  let sink = 0;

  bench('sample 4 dense tracks at a moving playhead', () => {
    const values = timeline.sample((frame % 240) / 60);
    frame += 1;
    sink += values.get('title.x') ?? 0;
  });

  bench('valueAt one dense track', () => {
    sink += timeline.valueAt('title', 'x', (frame % 240) / 60) ?? 0;
    frame += 1;
  });

  bench('sink (should be ~free)', () => {
    if (!Number.isFinite(sink)) throw new Error('timeline produced NaN');
  });
});
