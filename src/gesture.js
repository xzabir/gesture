// Gesture core: record a performance, turn it into editable keyframes.
// Pure functions only — no DOM in here, so this file runs in node too.

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// One step of exponential smoothing. alpha 0 holds, 1 snaps.
export function smooth(prev, next, alpha) {
  return prev + (next - prev) * clamp(alpha, 0, 1);
}

// A recorder is just a list of samples with a start time.
// Sample times are milliseconds (performance.now() in the browser);
// stored samples are relative to start().
export function createRecorder() {
  let startedAt = null;
  let recording = false;
  const samples = [];

  return {
    samples,

    start(t = Date.now()) {
      startedAt = t;
      recording = true;
      samples.length = 0;
    },

    add(sample) {
      if (!recording || !sample) return;
      const t = sample.t ?? Date.now();
      samples.push({
        ...sample,
        t: startedAt === null ? t : t - startedAt,
      });
    },

    stop() {
      recording = false;
      return samples;
    },

    get recording() {
      return recording;
    },
  };
}

const round = (n) => Math.round(n * 10000) / 10000;

function frameAt(sorted, timeMs) {
  if (timeMs <= sorted[0].t) return sorted[0];
  const last = sorted[sorted.length - 1];
  if (timeMs >= last.t) return last;

  // Linear scan is fine: a performance is seconds, not hours.
  let i = 1;
  while (sorted[i].t < timeMs) i += 1;
  const a = sorted[i - 1];
  const b = sorted[i];
  const span = b.t - a.t;
  const k = span === 0 ? 0 : (timeMs - a.t) / span;
  const mix = (key, fallback) =>
    smooth(a[key] ?? fallback, b[key] ?? fallback, k);

  return {
    x: mix('x', 0.5),
    y: mix('y', 0.5),
    scale: mix('scale', 1),
    rotation: mix('rotation', 0),
  };
}

// Resample a recording onto a regular frame grid.
// Input: samples with t in ms, x/y normalized to 0..1 (pass width/height
// if they are in pixels), scale around 1, rotation in radians.
// Output: [{ t, x, y, scale, rotation }] with t in seconds from 0.
export function toKeyframes(samples, { fps = 30, width, height } = {}) {
  if (!samples || samples.length === 0) return [];

  const sorted = [...samples]
    .map((s) => ({
      t: s.t ?? 0,
      x: width ? (s.x ?? 0) / width : (s.x ?? 0.5),
      y: height ? (s.y ?? 0) / height : (s.y ?? 0.5),
      scale: s.scale ?? 1,
      rotation: s.rotation ?? 0,
    }))
    .sort((a, b) => a.t - b.t);

  const start = sorted[0].t;
  for (const s of sorted) s.t -= start;
  const duration = sorted[sorted.length - 1].t;
  const step = 1000 / Math.max(1, fps);

  const times = [];
  for (let t = 0; t < duration; t += step) times.push(t);
  times.push(duration);

  return times.map((t) => {
    const f = frameAt(sorted, t);
    return {
      t: round(t / 1000),
      x: round(clamp(f.x, 0, 1)),
      y: round(clamp(f.y, 0, 1)),
      scale: round(f.scale),
      rotation: round(f.rotation),
    };
  });
}

export function keyframesToJSON(keyframes) {
  return JSON.stringify(keyframes, null, 2);
}
