// Blender export: a Python script for Blender's Scripting workspace
// (or `blender --background --python gesture.py`). It creates one Empty
// per layer — reusing an existing object with the same name if there is
// one, so re-running updates the take instead of piling up copies — and
// keyframes it. Parent or constrain your real objects to the empties.
//
// Mapping (core units: x/y normalized 0-1 against the stage, kept
// as-is in scene units; rotation in radians; scale around 1; opacity
// 0-1):
//   x / y / z (or position [x, y, z]) -> location[0/1/2]
//   rotation / rotateX / rotateY      -> rotation_euler[2/0/1]
//   scale / scaleX / scaleY / scaleZ  -> scale[0/1/2]
//   opacity                           -> a keyframed "opacity" custom
//                                        property on the object
// Anything else is keyframed as a custom property under its own name,
// so the data is in the file even if Blender has no built-in slot.
//
// Times land on frames: frame = 1 + round(time * fps). Easing maps to
// f-curve interpolation: linear -> LINEAR, hold/step -> CONSTANT,
// everything else -> BEZIER with the matching ease direction.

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
          return [];
        })
        .sort((a, b) => a.time - b.time),
    }))
    .filter((track) => track.keyframes.length > 0);
}

function keyOf(property: string): string {
  return property.toLowerCase().replace(/[^a-z]/g, '');
}

function scalar(frame: Frame, component = 0): number {
  return Array.isArray(frame.value) ? (frame.value[component] ?? 0) : frame.value;
}

interface Channel {
  /** Blender data path, e.g. "location" or '["opacity"]'. */
  dataPath: string;
  index: number | null;
  /** Python expression assigning the value, given a formatted number. */
  assign: (value: string) => string;
  samples: { time: number; value: number; easing: string }[];
}

/** Resolve a track to one or more Blender channels. */
function channelsFor(track: Track): Channel[] {
  const key = keyOf(track.property);
  const samples = (component = 0, scale = 1) =>
    track.keyframes.map((frame) => ({
      time: frame.time,
      value: scalar(frame, component) * scale,
      easing: frame.easing,
    }));
  const channel = (
    dataPath: string,
    index: number,
    component = 0,
    scale = 1,
  ): Channel => ({
    dataPath,
    index,
    assign: (value) => `obj.${dataPath}[${index}] = ${value}`,
    samples: samples(component, scale),
  });

  switch (key) {
    case 'x':
    case 'translatex':
    case 'positionx':
      return [channel('location', 0)];
    case 'y':
    case 'translatey':
    case 'positiony':
      return [channel('location', 1)];
    case 'z':
    case 'translatez':
    case 'positionz':
      return [channel('location', 2)];
    case 'position':
    case 'translate': {
      const channels = [channel('location', 0, 0), channel('location', 1, 1)];
      if (
        track.keyframes.some(
          (frame) => Array.isArray(frame.value) && frame.value.length > 2,
        )
      ) {
        channels.push(channel('location', 2, 2));
      }
      return channels;
    }
    case 'rotation':
    case 'rotate':
    case 'rz':
      return [channel('rotation_euler', 2)];
    case 'rotatex':
    case 'rx':
      return [channel('rotation_euler', 0)];
    case 'rotatey':
    case 'ry':
      return [channel('rotation_euler', 1)];
    case 'scale': {
      const first = track.keyframes[0] as Frame;
      if (Array.isArray(first.value)) {
        const channels = [channel('scale', 0, 0), channel('scale', 1, 1)];
        if (
          track.keyframes.some(
            (frame) => Array.isArray(frame.value) && frame.value.length > 2,
          )
        ) {
          channels.push(channel('scale', 2, 2));
        }
        return channels;
      }
      return [channel('scale', 0), channel('scale', 1), channel('scale', 2)];
    }
    case 'scalex':
      return [channel('scale', 0)];
    case 'scaley':
      return [channel('scale', 1)];
    case 'scalez':
      return [channel('scale', 2)];
    default: {
      // Opacity and anything unknown: a custom property keeps the data.
      const name = key === 'opacity' || key === 'alpha' ? 'opacity' : track.property;
      return [
        {
          dataPath: `["${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`,
          index: null,
          assign: (value) => `obj[${JSON.stringify(name)}] = ${value}`,
          samples: samples(),
        },
      ];
    }
  }
}

function interpolationOf(easing: string): [string, string] {
  const key = easing.toLowerCase().replace(/[\s_-]+/g, '');
  if (key === 'linear' || key === '') return ['LINEAR', 'AUTO'];
  if (key === 'step' || key === 'hold' || key === 'constant') {
    return ['CONSTANT', 'AUTO'];
  }
  if (key === 'spring' || key === 'bezier' || key === 'cubicbezier') {
    return ['BEZIER', 'AUTO'];
  }
  if (key.includes('inout')) return ['BEZIER', 'EASE_IN_OUT'];
  if (key.includes('out')) return ['BEZIER', 'EASE_OUT'];
  if (key.includes('in')) return ['BEZIER', 'EASE_IN'];
  return ['BEZIER', 'AUTO'];
}

/**
 * Export a performance as a Blender Python (bpy) script string that
 * creates/reuses an Empty per layer and keyframes it.
 */
export function exportBlender(perf: Performance): string {
  const prepared = (perf.layers ?? [])
    .map((layer, index) => ({
      name: String(layer.name ?? `Layer ${index + 1}`),
      tracks: normalizeTracks(layer),
    }))
    .filter((layer) => layer.tracks.length > 0);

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
  const fps = typeof perf.fps === 'number' && perf.fps > 0 ? Math.round(perf.fps) : 30;
  const endFrame = 1 + Math.round(duration * fps);

  const lines: string[] = [
    '# Gesture export for Blender.',
    '# Run in the Scripting workspace, or: blender --background --python this_file.py',
    '# One Empty per layer; parent or constrain your objects to them.',
    'import bpy',
    '',
    'scene = bpy.context.scene',
    `scene.render.fps = ${fps}`,
    'scene.frame_start = 1',
    `scene.frame_end = ${endFrame}`,
    '',
    '',
    'def gesture_empty(name):',
    '    obj = bpy.data.objects.get(name)',
    '    if obj is None:',
    '        obj = bpy.data.objects.new(name, None)',
    '        obj.empty_display_type = "PLAIN_AXES"',
    '    if obj.name not in scene.collection.objects:',
    '        scene.collection.objects.link(obj)',
    '    return obj',
    '',
    '',
    'def gesture_fcurves(obj):',
    '    if obj.animation_data is None or obj.animation_data.action is None:',
    '        return []',
    '    action = obj.animation_data.action',
    '    curves = list(getattr(action, "fcurves", []) or [])',
    '    if curves:',
    '        return curves',
    '    # Blender 4.4+ layered actions.',
    '    for layer in getattr(action, "layers", []):',
    '        for strip in layer.strips:',
    '            channelbag = getattr(strip, "channelbag", None)',
    '            if channelbag is not None:',
    '                curves.extend(channelbag.fcurves)',
    '    return curves',
    '',
    '',
    'def gesture_easing(obj, data_path, index, kinds):',
    '    for curve in gesture_fcurves(obj):',
    '        if curve.data_path != data_path:',
    '            continue',
    '        if index is not None and curve.array_index != index:',
    '            continue',
    '        points = sorted(curve.keyframe_points, key=lambda p: p.co.x)',
    '        for point, (interpolation, easing) in zip(points, kinds):',
    '            point.interpolation = interpolation',
    '            try:',
    '                point.easing = easing',
    '            except Exception:',
    '                pass',
    '',
  ];

  if (prepared.length === 0) {
    lines.push('# Nothing to keyframe: the performance has no tracks.', '');
    return lines.join('\n');
  }

  const usedNames = new Set<string>();
  for (const layer of prepared) {
    // Same-named layers get separate empties ("Name (2)"); re-running
    // the script still finds and updates them by name.
    let name = layer.name;
    if (usedNames.has(name)) {
      let suffix = 2;
      while (usedNames.has(`${name} (${suffix})`)) suffix += 1;
      name = `${name} (${suffix})`;
    }
    usedNames.add(name);
    lines.push(`obj = gesture_empty(${JSON.stringify(name)})`);
    // Merge channels that share a data path + index (e.g. x track and a
    // position track) by keeping the later sample at any given time.
    const channels = new Map<string, Channel>();
    for (const track of layer.tracks) {
      for (const channel of channelsFor(track)) {
        const id = `${channel.dataPath}:${channel.index ?? ''}`;
        const existing = channels.get(id);
        if (existing) {
          const byTime = new Map(existing.samples.map((s) => [s.time, s]));
          for (const sample of channel.samples) byTime.set(sample.time, sample);
          existing.samples = [...byTime.values()].sort((a, b) => a.time - b.time);
        } else {
          channels.set(id, channel);
        }
      }
    }
    for (const channel of channels.values()) {
      const kinds: string[] = [];
      for (const sample of channel.samples) {
        const frame = 1 + Math.round(sample.time * fps);
        lines.push(channel.assign(fmt(sample.value)));
        lines.push(
          channel.index === null
            ? `obj.keyframe_insert(data_path=${JSON.stringify(channel.dataPath)}, frame=${frame})`
            : `obj.keyframe_insert(data_path=${JSON.stringify(channel.dataPath)}, index=${channel.index}, frame=${frame})`,
        );
        const [interpolation, easing] = interpolationOf(sample.easing);
        kinds.push(`(${JSON.stringify(interpolation)}, ${JSON.stringify(easing)})`);
      }
      lines.push(
        `gesture_easing(obj, ${JSON.stringify(channel.dataPath)}, ${
          channel.index === null ? 'None' : channel.index
        }, [${kinds.join(', ')}])`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
