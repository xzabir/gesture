// After Effects export: an ExtendScript (.jsx) file. Run it in AE via
// File > Scripts > Run Script File... and it builds a comp with one
// null layer per gesture layer, keyframed on the transform.
//
// Mapping (core units: x/y normalized 0-1 against the stage, rotation
// in radians, scale around 1, opacity 0-1):
//   x + y -> Position, scaled into the 1920x1080 comp (a missing axis
//            stays at comp center)
//   scale / scaleX + scaleY    -> Scale (percent)
//   rotation                   -> Rotation (converted to degrees)
//   opacity                    -> Opacity (percent; values > 1 are
//                                 taken as percent already)
// Anything else has no transform equivalent and is listed in a comment
// at the top of the script instead of being dropped silently.
//
// Easing: linear stays linear, hold/step becomes HOLD, everything else
// becomes BEZIER with temporal ease influence (in for ease-out style
// curves, out for ease-in). It is a first pass to edit, not a replica.

import type { Performance } from '../core/types';

interface Frame {
  time: number;
  value: number | number[];
  easing: string;
}

interface Track {
  property: string;
  keyframes: Frame[];
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 1e6) / 1e6;
  return String(rounded === 0 ? 0 : rounded);
}

function easingName(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim() !== '') return raw.trim();
  if (
    Array.isArray(raw) &&
    raw.length === 4 &&
    raw.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  ) {
    return 'cubic-bezier';
  }
  if (raw !== null && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    for (const key of ['name', 'type', 'kind', 'css']) {
      if (typeof record[key] === 'string') return (record[key] as string).trim();
    }
  }
  return 'linear';
}

function normalizeTracks(layer: Performance['layers'][number]): Track[] {
  return (layer.tracks ?? [])
    .map((track) => ({
      property: String(track.property ?? 'value'),
      keyframes: [...(track.keyframes ?? [])]
        .flatMap((keyframe): Frame[] => {
          const raw = keyframe.value as unknown;
          const time =
            typeof keyframe.time === 'number' && Number.isFinite(keyframe.time)
              ? Math.max(0, keyframe.time)
              : 0;
          const easing = easingName(keyframe.easing as unknown);
          if (typeof raw === 'number' && Number.isFinite(raw)) {
            return [{ time, value: raw, easing }];
          }
          if (
            Array.isArray(raw) &&
            raw.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
          ) {
            return [{ time, value: raw as number[], easing }];
          }
          return []; // strings have no AE transform meaning
        })
        .sort((a, b) => a.time - b.time),
    }))
    .filter((track) => track.keyframes.length > 0);
}

function keyOf(property: string): string {
  return property.toLowerCase().replace(/[^a-z]/g, '');
}

function sampleAt(track: Track, time: number, component = 0): number {
  const frames = track.keyframes;
  const read = (frame: Frame): number =>
    Array.isArray(frame.value) ? (frame.value[component] ?? 0) : frame.value;
  const first = frames[0] as Frame;
  const last = frames[frames.length - 1] as Frame;
  if (time <= first.time) return read(first);
  if (time >= last.time) return read(last);
  let i = 1;
  while (i < frames.length && (frames[i] as Frame).time < time) i += 1;
  const a = frames[i - 1] as Frame;
  const b = frames[i] as Frame;
  if (b.time === a.time) return read(b);
  const k = (time - a.time) / (b.time - a.time);
  return read(a) + (read(b) - read(a)) * k;
}

type Interpolation = 'linear' | 'hold' | 'bezier-in' | 'bezier-out' | 'bezier';

function interpolationOf(easing: string): Interpolation {
  const key = easing.toLowerCase().replace(/[\s_-]+/g, '');
  if (key === 'linear' || key === '') return 'linear';
  if (key === 'step' || key === 'hold' || key === 'constant') return 'hold';
  // Spring/bezier curves become plain bezier keys; the overshoot and
  // exact control points don't survive, the shape roughly does.
  if (key === 'spring' || key === 'bezier' || key === 'cubicbezier') {
    return 'bezier';
  }
  if (key.includes('inout')) return 'bezier';
  if (key.includes('out')) return 'bezier-in';
  if (key.includes('in')) return 'bezier-out';
  return 'bezier';
}

/**
 * Lines that set keyframes on one AE property. `samples` is a list of
 * [time, valueLiteral, easing] already formatted for ExtendScript.
 */
function keyframeLines(
  variable: string,
  matchName: string,
  samples: [number, string, string][],
): string[] {
  if (samples.length === 0) return [];
  const lines = [`  var ${variable} = transform.property("${matchName}");`];
  for (const [time, value, easing] of samples) {
    lines.push(`  ${variable}.setValueAtTime(${fmt(time)}, ${value});`);
    const kind = interpolationOf(easing);
    if (kind === 'linear') continue;
    lines.push(`  var keyIndex = ${variable}.nearestKeyIndex(${fmt(time)});`);
    if (kind === 'hold') {
      lines.push(
        `  ${variable}.setInterpolationTypeAtKey(keyIndex, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);`,
      );
    } else {
      const inInfluence = kind === 'bezier-out' ? 0.1 : 66;
      const outInfluence = kind === 'bezier-in' ? 0.1 : 66;
      lines.push(
        `  ${variable}.setInterpolationTypeAtKey(keyIndex, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);`,
        `  ${variable}.setTemporalEaseAtKey(keyIndex, [new KeyframeEase(0, ${inInfluence})], [new KeyframeEase(0, ${outInfluence})]);`,
      );
    }
  }
  return lines;
}

function unionTimes(tracks: Track[]): number[] {
  const times = new Set<number>();
  for (const track of tracks) {
    for (const frame of track.keyframes) times.add(frame.time);
  }
  return [...times].sort((a, b) => a - b);
}

function easingAt(tracks: Track[], time: number): string {
  for (const track of tracks) {
    const frame = track.keyframes.find((candidate) => candidate.time === time);
    if (frame && interpolationOf(frame.easing) !== 'linear') return frame.easing;
  }
  return 'linear';
}

function findTracks(tracks: Track[], keys: string[]): Track[] {
  return tracks.filter((track) => keys.includes(keyOf(track.property)));
}

const COMP_WIDTH = 1920;
const COMP_HEIGHT = 1080;

const KNOWN_KEYS = new Set([
  'x',
  'y',
  'translatex',
  'translatey',
  'positionx',
  'positiony',
  'position',
  'translate',
  'scale',
  'scalex',
  'scaley',
  'rotation',
  'rotate',
  'rz',
  'opacity',
  'alpha',
]);

function layerLines(name: string, tracks: Track[], duration: number): string[] {
  const lines: string[] = [
    `  var layer = comp.layers.addNull(${fmt(duration)});`,
    `  layer.name = ${JSON.stringify(name)};`,
    '  var transform = layer.property("ADBE Transform Group");',
  ];

  // Position: combine x and y (or a [x, y] position track) so the two
  // axes land on the same keys instead of fighting over one property.
  const positionTrack = findTracks(tracks, ['position', 'translate'])[0];
  const xTrack = findTracks(tracks, ['x', 'translatex', 'positionx'])[0];
  const yTrack = findTracks(tracks, ['y', 'translatey', 'positiony'])[0];
  const positionTracks = [positionTrack, xTrack, yTrack].filter(
    (track): track is Track => track !== undefined,
  );
  if (positionTracks.length > 0) {
    const samples = unionTimes(positionTracks).map((time): [number, string, string] => {
      const x = positionTrack
        ? sampleAt(positionTrack, time, 0) * COMP_WIDTH
        : xTrack
          ? sampleAt(xTrack, time) * COMP_WIDTH
          : COMP_WIDTH / 2;
      const y = positionTrack
        ? sampleAt(positionTrack, time, 1) * COMP_HEIGHT
        : yTrack
          ? sampleAt(yTrack, time) * COMP_HEIGHT
          : COMP_HEIGHT / 2;
      return [time, `[${fmt(x)}, ${fmt(y)}]`, easingAt(positionTracks, time)];
    });
    lines.push(...keyframeLines('position', 'ADBE Position', samples));
  }

  const scaleTrack = findTracks(tracks, ['scale'])[0];
  const scaleXTrack = findTracks(tracks, ['scalex'])[0];
  const scaleYTrack = findTracks(tracks, ['scaley'])[0];
  const scaleTracks = [scaleTrack, scaleXTrack, scaleYTrack].filter(
    (track): track is Track => track !== undefined,
  );
  if (scaleTracks.length > 0) {
    const samples = unionTimes(scaleTracks).map((time): [number, string, string] => {
      let sx = 100;
      let sy = 100;
      if (scaleTrack) {
        const frame = scaleTrack.keyframes[0] as Frame;
        sx = sampleAt(scaleTrack, time, 0) * 100;
        sy =
          (Array.isArray(frame.value)
            ? sampleAt(scaleTrack, time, 1)
            : sampleAt(scaleTrack, time, 0)) * 100;
      }
      if (scaleXTrack) sx = sampleAt(scaleXTrack, time) * 100;
      if (scaleYTrack) sy = sampleAt(scaleYTrack, time) * 100;
      return [time, `[${fmt(sx)}, ${fmt(sy)}]`, easingAt(scaleTracks, time)];
    });
    lines.push(...keyframeLines('scale', 'ADBE Scale', samples));
  }

  const rotationTrack = findTracks(tracks, ['rotation', 'rotate', 'rz'])[0];
  if (rotationTrack) {
    const samples = rotationTrack.keyframes.map((frame): [number, string, string] => [
      frame.time,
      fmt((sampleAt(rotationTrack, frame.time) * 180) / Math.PI),
      frame.easing,
    ]);
    lines.push(...keyframeLines('rotation', 'ADBE Rotate Z', samples));
  }

  const opacityTrack = findTracks(tracks, ['opacity', 'alpha'])[0];
  if (opacityTrack) {
    const samples = opacityTrack.keyframes.map((frame): [number, string, string] => {
      const value = sampleAt(opacityTrack, frame.time);
      const percent = value <= 1 ? value * 100 : value;
      return [frame.time, fmt(Math.min(100, Math.max(0, percent))), frame.easing];
    });
    lines.push(...keyframeLines('opacity', 'ADBE Opacity', samples));
  }

  return lines;
}

/**
 * Export a performance as an After Effects ExtendScript (.jsx) string
 * that creates a comp with a keyframed null per layer.
 */
export function exportAfterEffects(perf: Performance): string {
  const prepared = (perf.layers ?? []).map((layer, index) => ({
    name: String(layer.name ?? `Layer ${index + 1}`),
    tracks: normalizeTracks(layer),
  }));

  let lastKeyframe = 0;
  for (const layer of prepared) {
    for (const track of layer.tracks) {
      for (const frame of track.keyframes) {
        lastKeyframe = Math.max(lastKeyframe, frame.time);
      }
    }
  }
  const duration =
    typeof perf.duration === 'number' && perf.duration > 0
      ? perf.duration
      : lastKeyframe > 0
        ? lastKeyframe
        : 1;
  const fps = typeof perf.fps === 'number' && perf.fps > 0 ? perf.fps : 30;

  const skipped: string[] = [];
  for (const layer of prepared) {
    for (const track of layer.tracks) {
      if (!KNOWN_KEYS.has(keyOf(track.property))) {
        skipped.push(`${layer.name}: ${track.property}`);
      }
    }
  }

  const compName =
    typeof perf.name === 'string' && perf.name.trim() !== '' ? perf.name : 'Gesture';

  const lines: string[] = [
    '// Gesture export for After Effects.',
    '// Run via File > Scripts > Run Script File...',
    '// One null per layer; parent your artwork to the nulls.',
  ];
  if (skipped.length > 0) {
    lines.push('// Not exported (no transform equivalent):');
    for (const entry of skipped) {
      lines.push(`//   ${entry.replace(/[\r\n]+/g, ' ')}`);
    }
  }
  lines.push(
    '(function () {',
    '  app.beginUndoGroup("Gesture import");',
    '  try {',
    `    var comp = app.project.items.addComp(${JSON.stringify(compName)}, ${COMP_WIDTH}, ${COMP_HEIGHT}, 1, ${fmt(duration)}, ${fmt(fps)});`,
  );

  const active = prepared.filter((layer) => layer.tracks.length > 0);
  if (active.length === 0) {
    lines.push('    // Nothing to keyframe: the performance has no tracks.');
  }
  for (const layer of active) {
    // layerLines is written at one indent level; nest it inside try.
    for (const line of layerLines(layer.name, layer.tracks, duration)) {
      lines.push(`  ${line}`);
    }
  }

  lines.push(
    '    comp.openInViewer();',
    '  } finally {',
    '    app.endUndoGroup();',
    '  }',
    '})();',
    '',
  );
  return lines.join('\n');
}
