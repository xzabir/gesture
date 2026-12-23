// Web Animations API export: a JS snippet that plays the performance
// with element.animate().
//
// Tag each element with the layer name it should follow:
//   <div data-gesture-layer="Title">...</div>
// then paste the snippet into a page (or a module) and it runs.
// `gestureAnimations` collects the Animation objects so callers can
// pause, scrub (currentTime), or cancel them.
//
// Property mapping matches the CSS exporter: x/y are fractions of the
// stage (cqw/cqh — give the stage `container-type: size`), rotation in
// radians, scale around 1, opacity 0-1, weight -> fontWeight, tracking
// -> letterSpacing in em; unknown properties become CSS custom
// properties. Tracks are sampled at the union of the layer's keyframe
// times so transform stays a single value per keyframe.

import type { Performance } from '../core/types';

type Value = number | number[] | string;

interface Frame {
  time: number;
  value: Value;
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

function round(n: number): number {
  const rounded = Math.round(n * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}

function toValue(raw: unknown): Value {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    return raw.map((entry) =>
      typeof entry === 'number' && Number.isFinite(entry) ? entry : 0,
    );
  }
  return 0;
}

const EASING_ALIASES: Record<string, string> = {
  linear: 'linear',
  ease: 'ease',
  'ease-in': 'ease-in',
  'ease-out': 'ease-out',
  'ease-in-out': 'ease-in-out',
  easein: 'ease-in',
  easeout: 'ease-out',
  easeinout: 'ease-in-out',
  easeinquad: 'cubic-bezier(0.11, 0, 0.5, 0)',
  easeoutquad: 'cubic-bezier(0.5, 1, 0.89, 1)',
  easeinoutquad: 'cubic-bezier(0.45, 0, 0.55, 1)',
  easeincubic: 'cubic-bezier(0.32, 0, 0.67, 0)',
  easeoutcubic: 'cubic-bezier(0.33, 1, 0.68, 1)',
  easeinoutcubic: 'cubic-bezier(0.65, 0, 0.35, 1)',
  spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  step: 'steps(1, end)',
  hold: 'steps(1, end)',
  constant: 'steps(1, end)',
};

function waapiEasing(raw: unknown, bezier?: unknown): string {
  if (
    raw === 'bezier' &&
    Array.isArray(bezier) &&
    bezier.length === 4 &&
    bezier.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  ) {
    return `cubic-bezier(${(bezier as number[]).map(fmt).join(', ')})`;
  }
  if (
    Array.isArray(raw) &&
    raw.length === 4 &&
    raw.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  ) {
    return `cubic-bezier(${(raw as number[]).map(fmt).join(', ')})`;
  }
  let name = '';
  if (typeof raw === 'string') name = raw.trim();
  else if (raw !== null && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    for (const key of ['css', 'name', 'type', 'kind']) {
      if (typeof record[key] === 'string') {
        name = (record[key] as string).trim();
        break;
      }
    }
  }
  if (/^(cubic-bezier|steps)\([0-9.,\s%a-z-]+\)$/i.test(name)) return name;
  const key = name.toLowerCase().replace(/[\s_]+/g, '-');
  return EASING_ALIASES[key] ?? EASING_ALIASES[key.replace(/-/g, '')] ?? 'linear';
}

function normalizeTracks(layer: Performance['layers'][number]): Track[] {
  return (layer.tracks ?? [])
    .map((track) => ({
      property: String(track.property ?? 'value'),
      keyframes: [...(track.keyframes ?? [])]
        .map((keyframe) => ({
          time:
            typeof keyframe.time === 'number' && Number.isFinite(keyframe.time)
              ? Math.max(0, keyframe.time)
              : 0,
          value: toValue(keyframe.value as unknown),
          easing: waapiEasing(keyframe.easing as unknown, keyframe.bezier as unknown),
        }))
        .sort((a, b) => a.time - b.time),
    }))
    .filter((track) => track.keyframes.length > 0);
}

function sampleAt(track: Track, time: number): Value {
  const frames = track.keyframes;
  const first = frames[0] as Frame;
  const last = frames[frames.length - 1] as Frame;
  if (time <= first.time) return first.value;
  if (time >= last.time) return last.value;
  let i = 1;
  while (i < frames.length && (frames[i] as Frame).time < time) i += 1;
  const a = frames[i - 1] as Frame;
  const b = frames[i] as Frame;
  if (b.time === a.time) return b.value;
  const k = (time - a.time) / (b.time - a.time);
  if (typeof a.value === 'number' && typeof b.value === 'number') {
    return a.value + (b.value - a.value) * k;
  }
  const aValue = a.value;
  const bValue = b.value;
  if (Array.isArray(aValue) && Array.isArray(bValue)) {
    const length = Math.max(aValue.length, bValue.length);
    return Array.from({ length }, (_, index) => {
      const from = aValue[index] ?? 0;
      const to = bValue[index] ?? from;
      return from + (to - from) * k;
    });
  }
  return a.value;
}

function easingAt(tracks: Track[], time: number): string {
  for (const track of tracks) {
    const frame = track.keyframes.find((candidate) => candidate.time === time);
    if (frame && frame.easing !== 'linear') return frame.easing;
  }
  return 'linear';
}

function scalar(value: Value, fallback = 0): number {
  if (typeof value === 'number') return value;
  if (Array.isArray(value)) return value[0] ?? fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function kebab(property: string): string {
  return property
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .toLowerCase();
}

const PX_PROPERTIES = new Set([
  'width',
  'height',
  'top',
  'left',
  'right',
  'bottom',
  'font-size',
  'border-radius',
  'gap',
]);

function camel(kebabName: string): string {
  return kebabName.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** One WAAPI keyframe object for a sampled time. */
function keyframeAt(
  tracks: Track[],
  time: number,
  duration: number,
): Record<string, string | number> {
  const translate: string[] = [];
  const rotate: string[] = [];
  const skew: string[] = [];
  const scale: string[] = [];
  const frame: Record<string, string | number> = {
    offset: round(Math.min(1, Math.max(0, time / duration))),
  };

  for (const track of tracks) {
    const value = sampleAt(track, time);
    const key = track.property.toLowerCase().replace(/[^a-z]/g, '');
    switch (key) {
      case 'x':
      case 'translatex':
      case 'positionx':
        translate.push(`translateX(${fmt(scalar(value) * 100)}cqw)`);
        break;
      case 'y':
      case 'translatey':
      case 'positiony':
        translate.push(`translateY(${fmt(scalar(value) * 100)}cqh)`);
        break;
      case 'z':
      case 'translatez':
        translate.push(`translateZ(${fmt(scalar(value))}px)`);
        break;
      case 'position':
      case 'translate': {
        const pair = Array.isArray(value) ? value : [scalar(value), 0];
        translate.push(
          `translate(${fmt((pair[0] ?? 0) * 100)}cqw, ${fmt((pair[1] ?? 0) * 100)}cqh)`,
        );
        break;
      }
      case 'rotation':
      case 'rotate':
      case 'rz':
        rotate.push(`rotate(${fmt(scalar(value))}rad)`);
        break;
      case 'rotatex':
      case 'rx':
        rotate.push(`rotateX(${fmt(scalar(value))}rad)`);
        break;
      case 'rotatey':
      case 'ry':
        rotate.push(`rotateY(${fmt(scalar(value))}rad)`);
        break;
      case 'skewx':
        skew.push(`skewX(${fmt(scalar(value))}rad)`);
        break;
      case 'skewy':
        skew.push(`skewY(${fmt(scalar(value))}rad)`);
        break;
      case 'scale':
        if (Array.isArray(value)) {
          scale.push(`scale(${fmt(value[0] ?? 1)}, ${fmt(value[1] ?? value[0] ?? 1)})`);
        } else {
          scale.push(`scale(${fmt(scalar(value, 1))})`);
        }
        break;
      case 'scalex':
        scale.push(`scaleX(${fmt(scalar(value, 1))})`);
        break;
      case 'scaley':
        scale.push(`scaleY(${fmt(scalar(value, 1))})`);
        break;
      case 'opacity':
      case 'alpha':
        frame.opacity = round(Math.min(1, Math.max(0, scalar(value, 1))));
        break;
      case 'weight':
      case 'fontweight':
        frame.fontWeight = round(scalar(value, 400));
        break;
      case 'tracking':
      case 'letterspacing':
        frame.letterSpacing = `${fmt(scalar(value))}em`;
        break;
      default: {
        const name = kebab(track.property);
        if (PX_PROPERTIES.has(name)) {
          frame[camel(name)] =
            typeof value === 'string' ? value : `${fmt(scalar(value))}px`;
        } else if (Array.isArray(value)) {
          frame[`--${name}`] = value.map(fmt).join(' ');
        } else {
          frame[`--${name}`] = typeof value === 'string' ? value : fmt(scalar(value));
        }
      }
    }
  }

  const transform = [...translate, ...rotate, ...skew, ...scale];
  if (transform.length > 0) frame.transform = transform.join(' ');
  const easing = easingAt(tracks, time);
  if (time < duration && easing !== 'linear') frame.easing = easing;
  return frame;
}

/**
 * Export a performance as a self-contained JS snippet using
 * element.animate(). Elements are matched by data-gesture-layer="<name>".
 */
export function exportWAAPI(perf: Performance): string {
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

  // Keyed by layer name; a repeated name gets a " (2)" suffix so no
  // layer silently overwrites another in the snippet.
  const layers: Record<string, Record<string, string | number>[]> = {};
  for (const layer of prepared) {
    let name = layer.name;
    if (name in layers) {
      let suffix = 2;
      while (`${name} (${suffix})` in layers) suffix += 1;
      name = `${name} (${suffix})`;
    }
    const times = new Set<number>([0, duration]);
    for (const track of layer.tracks) {
      for (const frame of track.keyframes) {
        times.add(Math.min(frame.time, duration));
      }
    }
    layers[name] = [...times]
      .sort((a, b) => a - b)
      .map((time) => keyframeAt(layer.tracks, time, duration));
  }

  const data = JSON.stringify(layers, null, 2);
  const durationMs = Math.round(duration * 1000);

  return [
    '// Gesture export (Web Animations API).',
    '// Tag each element: <div data-gesture-layer="Layer name"></div>',
    `const gestureLayers = ${data};`,
    'const gestureAnimations = [];',
    'for (const [name, keyframes] of Object.entries(gestureLayers)) {',
    "  const selector = '[data-gesture-layer=\"' + CSS.escape(name) + '\"]';",
    '  document.querySelectorAll(selector).forEach((element) => {',
    `    gestureAnimations.push(element.animate(keyframes, { duration: ${durationMs}, fill: "both" }));`,
    '  });',
    '}',
    '',
  ].join('\n');
}
