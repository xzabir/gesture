// JSON export/import for a performance.
//
// File shape ("gesture/1") — the core data model plus a schema tag:
//   {
//     "schema": "gesture/1",
//     "name": "logo intro, third try",
//     "duration": 2.5,            // seconds
//     "fps": 30,
//     "layers": [
//       { "id": "...", "name": "Title", "kind": "type",
//         "tracks": [
//           { "id": "...", "property": "x",
//             "keyframes": [
//               { "time": 0, "value": 0.12, "easing": "ease-out" },
//               { "time": 1, "value": 0.8, "easing": "bezier",
//                 "bezier": [0.2, 0.7, 0.3, 1] }
//             ] }
//         ] }
//     ]
//   }
//
// Units follow the core conventions: time in seconds, x/y normalized
// 0-1 against the stage, scale around 1, rotation in radians, opacity
// 0-1. A keyframe's easing describes the segment starting at it;
// no easing means linear.

import type { CubicBezier, EasingName, LayerKind, Performance } from '../core/types';

export const GESTURE_SCHEMA = 'gesture/1';

const EASING_NAMES: readonly EasingName[] = [
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'spring',
  'bezier',
];

const LAYER_KINDS: readonly LayerKind[] = ['type', 'shape', 'image'];

interface GestureKeyframe {
  time: number;
  value: number;
  easing?: EasingName;
  bezier?: CubicBezier;
}

interface GestureTrack {
  id: string;
  property: string;
  keyframes: GestureKeyframe[];
}

interface GestureLayer {
  id: string;
  name: string;
  kind: LayerKind;
  tracks: GestureTrack[];
}

export interface GestureDocument {
  schema: typeof GESTURE_SCHEMA;
  name?: string;
  duration: number;
  fps: number;
  layers: GestureLayer[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function cleanNumber(value: number): number {
  // Avoid -0 and long float tails in the file.
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function cleanBezier(value: unknown): CubicBezier | undefined {
  if (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  ) {
    const [x1, y1, x2, y2] = value as number[];
    return [
      cleanNumber(x1 as number),
      cleanNumber(y1 as number),
      cleanNumber(x2 as number),
      cleanNumber(y2 as number),
    ];
  }
  return undefined;
}

function cleanEasing(value: unknown): EasingName | undefined {
  return typeof value === 'string' &&
    (EASING_NAMES as readonly string[]).includes(value)
    ? (value as EasingName)
    : undefined;
}

function cleanKind(value: unknown): LayerKind {
  return typeof value === 'string' && (LAYER_KINDS as readonly string[]).includes(value)
    ? (value as LayerKind)
    : 'shape';
}

/** Normalize a performance into the plain gesture/1 document shape. */
export function toGestureDocument(perf: Performance): GestureDocument {
  const layers: GestureLayer[] = (perf.layers ?? []).map((layer, layerIndex) => ({
    id: text(layer.id, `layer-${layerIndex + 1}`),
    name: text(layer.name, `Layer ${layerIndex + 1}`),
    kind: cleanKind(layer.kind),
    // Empty tracks are kept: a round trip should lose nothing.
    tracks: (layer.tracks ?? []).map((track, trackIndex) => ({
      id: text(track.id, `track-${trackIndex + 1}`),
      property: text(track.property, 'value'),
      keyframes: [...(track.keyframes ?? [])]
        .map((keyframe): GestureKeyframe => {
          const frame: GestureKeyframe = {
            time: cleanNumber(Math.max(0, finiteNumber(keyframe.time, 0))),
            value: cleanNumber(finiteNumber(keyframe.value, 0)),
          };
          const easing = cleanEasing(keyframe.easing);
          if (easing !== undefined) frame.easing = easing;
          const bezier = cleanBezier(keyframe.bezier);
          if (bezier !== undefined) frame.bezier = bezier;
          return frame;
        })
        .sort((a, b) => a.time - b.time),
    })),
  }));

  let lastKeyframe = 0;
  for (const layer of layers) {
    for (const track of layer.tracks) {
      for (const keyframe of track.keyframes) {
        lastKeyframe = Math.max(lastKeyframe, keyframe.time);
      }
    }
  }

  const duration = finiteNumber(perf.duration, 0);
  const fps = finiteNumber(perf.fps, 0);

  const doc: GestureDocument = {
    schema: GESTURE_SCHEMA,
    ...(typeof perf.name === 'string' && perf.name.trim() !== ''
      ? { name: perf.name }
      : {}),
    duration: cleanNumber(duration > 0 ? duration : lastKeyframe),
    fps: fps > 0 ? cleanNumber(fps) : 30,
    layers,
  };
  return doc;
}

/** Serialize a performance as a versioned gesture/1 JSON string. */
export function exportJSON(perf: Performance): string {
  return `${JSON.stringify(toGestureDocument(perf), null, 2)}\n`;
}

function parseKeyframe(raw: unknown, where: string): GestureKeyframe {
  if (!isRecord(raw))
    throw new Error(`Invalid gesture file: ${where} is not an object.`);
  const time = raw.time;
  if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) {
    throw new Error(`Invalid gesture file: ${where}.time must be a number >= 0.`);
  }
  const value = raw.value;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid gesture file: ${where}.value must be a number.`);
  }
  const frame: GestureKeyframe = { time, value: cleanNumber(value) };
  if (raw.easing !== undefined) {
    const easing = cleanEasing(raw.easing);
    if (easing === undefined) {
      throw new Error(
        `Invalid gesture file: ${where}.easing must be one of ${EASING_NAMES.join(', ')}.`,
      );
    }
    frame.easing = easing;
  }
  if (raw.bezier !== undefined) {
    const bezier = cleanBezier(raw.bezier);
    if (bezier === undefined) {
      throw new Error(
        `Invalid gesture file: ${where}.bezier must be [x1, y1, x2, y2] numbers.`,
      );
    }
    frame.bezier = bezier;
  }
  return frame;
}

function parseTrack(raw: unknown, where: string, index: number): GestureTrack {
  if (!isRecord(raw))
    throw new Error(`Invalid gesture file: ${where} is not an object.`);
  if (typeof raw.property !== 'string' || raw.property.trim() === '') {
    throw new Error(
      `Invalid gesture file: ${where}.property must be a non-empty string.`,
    );
  }
  const rawKeyframes = raw.keyframes ?? [];
  if (!Array.isArray(rawKeyframes)) {
    throw new Error(`Invalid gesture file: ${where}.keyframes must be an array.`);
  }
  return {
    id: text(raw.id, `track-${index + 1}`),
    property: raw.property,
    keyframes: rawKeyframes
      .map((keyframe, i) => parseKeyframe(keyframe, `${where}.keyframes[${i}]`))
      .sort((a, b) => a.time - b.time),
  };
}

function parseLayer(raw: unknown, index: number): GestureLayer {
  const where = `layers[${index}]`;
  if (!isRecord(raw))
    throw new Error(`Invalid gesture file: ${where} is not an object.`);
  const rawTracks = raw.tracks ?? [];
  if (!Array.isArray(rawTracks)) {
    throw new Error(`Invalid gesture file: ${where}.tracks must be an array.`);
  }
  return {
    id: text(raw.id, `layer-${index + 1}`),
    name: text(raw.name, `Layer ${index + 1}`),
    kind: cleanKind(raw.kind),
    tracks: rawTracks.map((track, i) => parseTrack(track, `${where}.tracks[${i}]`, i)),
  };
}

/**
 * Parse a gesture/1 JSON string back into a performance.
 * A missing "schema" field is accepted (treated as gesture/1); any other
 * schema value is rejected so future formats fail loudly instead of
 * silently dropping data. Keyframes come back sorted by time, missing
 * ids/names/kinds get defaults, and an unknown kind becomes "shape".
 */
export function parseJSON(text: string): Performance {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Invalid gesture file: not valid JSON.');
  }
  if (!isRecord(raw))
    throw new Error('Invalid gesture file: top level must be an object.');
  if (raw.schema !== undefined && raw.schema !== GESTURE_SCHEMA) {
    throw new Error(
      `Unsupported gesture schema: ${JSON.stringify(raw.schema)} (expected "${GESTURE_SCHEMA}").`,
    );
  }
  const rawLayers = raw.layers ?? [];
  if (!Array.isArray(rawLayers)) {
    throw new Error('Invalid gesture file: layers must be an array.');
  }
  const layers = rawLayers.map((layer, i) => parseLayer(layer, i));

  let lastKeyframe = 0;
  for (const layer of layers) {
    for (const track of layer.tracks) {
      for (const keyframe of track.keyframes) {
        lastKeyframe = Math.max(lastKeyframe, keyframe.time);
      }
    }
  }
  const duration = finiteNumber(raw.duration, 0);
  const fps = finiteNumber(raw.fps, 0);

  const perf: Performance = {
    duration: duration > 0 ? duration : lastKeyframe,
    fps: fps > 0 ? fps : 30,
    layers,
  };
  if (typeof raw.name === 'string' && raw.name.trim() !== '') {
    perf.name = raw.name;
  }
  return perf;
}
