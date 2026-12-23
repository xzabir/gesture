import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  smooth,
  createRecorder,
  toKeyframes,
  keyframesToJSON,
} from '../src/gesture.js';

// Samples are { t, x, y } with t in milliseconds and x/y normalized
// 0-1 (unless width/height are passed to toKeyframes). Keyframes add
// scale/rotation and use t in seconds, starting at 0.

const close = (actual, expected, eps = 1e-4) =>
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `expected ${actual} to be within ${eps} of ${expected}`,
  );

// --- smooth ----------------------------------------------------------

test('smooth interpolates between prev and next by alpha', () => {
  close(smooth(0, 1, 0.5), 0.5);
  close(smooth(0.2, 0.8, 0.25), 0.35);
  close(smooth(1, 0, 0.5), 0.5);
});

test('smooth with alpha 0 holds, alpha 1 snaps', () => {
  close(smooth(0.3, 0.9, 0), 0.3);
  close(smooth(0.3, 0.9, 1), 0.9);
});

test('smooth clamps alpha outside 0-1', () => {
  assert.equal(smooth(0, 1, 2), 1);
  assert.equal(smooth(0, 1, -1), 0);
});

test('repeated smoothing eases toward the target without overshoot', () => {
  let value = 0;
  let previous = 0;
  for (let i = 0; i < 50; i += 1) {
    value = smooth(value, 1, 0.2);
    assert.ok(value >= previous && value <= 1);
    previous = value;
  }
  close(value, 1, 0.001);
});

// --- createRecorder --------------------------------------------------

test('recorder stores samples relative to start', () => {
  const recorder = createRecorder();
  recorder.start(1000);
  recorder.add({ t: 1000, x: 0.1, y: 0.9 });
  recorder.add({ t: 1016, x: 0.2, y: 0.8 });
  recorder.add({ t: 1032, x: 0.3, y: 0.7 });
  const samples = recorder.stop();

  assert.deepEqual(samples, [
    { t: 0, x: 0.1, y: 0.9 },
    { t: 16, x: 0.2, y: 0.8 },
    { t: 32, x: 0.3, y: 0.7 },
  ]);
});

test('recorder ignores samples added while not recording', () => {
  const recorder = createRecorder();
  recorder.add({ t: 0, x: 0.5, y: 0.5 }); // before start
  recorder.start(100);
  assert.equal(recorder.recording, true);
  recorder.add({ t: 100, x: 0.1, y: 0.1 });
  const samples = recorder.stop();
  assert.equal(recorder.recording, false);
  recorder.add({ t: 200, x: 0.9, y: 0.9 }); // after stop

  assert.deepEqual(samples, [{ t: 0, x: 0.1, y: 0.1 }]);
});

test('starting a new take clears the previous one', () => {
  const recorder = createRecorder();
  recorder.start(0);
  recorder.add({ t: 0, x: 0, y: 0 });
  recorder.stop();

  recorder.start(5000);
  recorder.add({ t: 5000, x: 1, y: 1 });
  assert.deepEqual(recorder.stop(), [{ t: 0, x: 1, y: 1 }]);
});

test('recorder keeps extra channels like scale and rotation', () => {
  const recorder = createRecorder();
  recorder.start(0);
  recorder.add({ t: 10, x: 0.5, y: 0.5, scale: 1.4, rotation: 0.2 });
  assert.deepEqual(recorder.stop(), [
    { t: 10, x: 0.5, y: 0.5, scale: 1.4, rotation: 0.2 },
  ]);
});

test('stop on an empty take returns an empty array', () => {
  const recorder = createRecorder();
  recorder.start(0);
  assert.deepEqual(recorder.stop(), []);
});

// --- toKeyframes -----------------------------------------------------

test('toKeyframes resamples onto a fixed frame rate', () => {
  // One second of straight-line movement, sampled only at the ends.
  const samples = [
    { t: 0, x: 0, y: 1 },
    { t: 1000, x: 1, y: 0 },
  ];
  const keyframes = toKeyframes(samples, { fps: 10 });

  assert.equal(keyframes.length, 11); // 0.0s .. 1.0s inclusive
  keyframes.forEach((kf, i) => {
    close(kf.t, i / 10);
    close(kf.x, i / 10); // linear interpolation between the ends
    close(kf.y, 1 - i / 10);
  });
});

test('toKeyframes normalizes time to start at 0 seconds', () => {
  const samples = [
    { t: 5000, x: 0.2, y: 0.2 },
    { t: 6000, x: 0.8, y: 0.8 },
  ];
  const keyframes = toKeyframes(samples, { fps: 30 });
  close(keyframes[0].t, 0);
  close(keyframes.at(-1).t, 1);
  close(keyframes[0].x, 0.2);
  close(keyframes.at(-1).x, 0.8);
});

test('toKeyframes normalizes pixel positions when given stage size', () => {
  const samples = [
    { t: 0, x: 0, y: 0 },
    { t: 1000, x: 800, y: 600 },
  ];
  const keyframes = toKeyframes(samples, { fps: 1, width: 800, height: 600 });
  close(keyframes[0].x, 0);
  close(keyframes[0].y, 0);
  close(keyframes.at(-1).x, 1);
  close(keyframes.at(-1).y, 1);
});

test('toKeyframes clamps positions to the 0-1 stage', () => {
  const samples = [
    { t: 0, x: -0.5, y: 1.4 },
    { t: 1000, x: 1.2, y: -0.2 },
  ];
  for (const kf of toKeyframes(samples, { fps: 10 })) {
    assert.ok(kf.x >= 0 && kf.x <= 1, `x out of range: ${kf.x}`);
    assert.ok(kf.y >= 0 && kf.y <= 1, `y out of range: ${kf.y}`);
  }
});

test('toKeyframes carries scale and rotation, defaulting them', () => {
  const withChannels = toKeyframes(
    [
      { t: 0, x: 0.5, y: 0.5, scale: 1, rotation: 0 },
      { t: 1000, x: 0.5, y: 0.5, scale: 2, rotation: 1 },
    ],
    { fps: 2 },
  );
  close(withChannels[1].scale, 1.5);
  close(withChannels[1].rotation, 0.5);

  const plain = toKeyframes([{ t: 0, x: 0.4, y: 0.6 }], { fps: 30 });
  assert.equal(plain.length, 1);
  close(plain[0].t, 0);
  close(plain[0].scale, 1);
  close(plain[0].rotation, 0);
});

test('toKeyframes handles empty input and unsorted samples', () => {
  assert.deepEqual(toKeyframes([], { fps: 30 }), []);

  const keyframes = toKeyframes(
    [
      { t: 1000, x: 1, y: 1 },
      { t: 0, x: 0, y: 0 },
    ],
    { fps: 10 },
  );
  close(keyframes[0].x, 0);
  close(keyframes.at(-1).x, 1);
});

// --- keyframesToJSON -------------------------------------------------

test('keyframesToJSON round-trips through JSON.parse', () => {
  const keyframes = toKeyframes(
    [
      { t: 0, x: 0.1, y: 0.9 },
      { t: 500, x: 0.5, y: 0.5 },
      { t: 1000, x: 0.9, y: 0.1 },
    ],
    { fps: 30 },
  );

  const parsed = JSON.parse(keyframesToJSON(keyframes));
  assert.deepEqual(parsed, keyframes);
  close(parsed.at(-1).t, 1); // duration is the last keyframe's t
});

test('keyframesToJSON of an empty take is still valid JSON', () => {
  assert.deepEqual(JSON.parse(keyframesToJSON([])), []);
});
