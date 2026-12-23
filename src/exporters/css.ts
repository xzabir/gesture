// CSS @keyframes export: one animation per layer.
//
// Property mapping (core units: x/y normalized 0-1 against the stage,
// rotation in radians, scale around 1, opacity 0-1):
//   x, y               -> transform: translateX/Y in cqw/cqh, i.e. a
//                         fraction of the stage. Give the stage
//                         `container-type: size` so cqw/cqh measure it;
//                         without a container they fall back to the
//                         viewport, which is right for a full-screen stage.
//   rotation, rotateX/Y, skewX/Y -> transform functions, in rad
//   scale, scaleX/Y    -> transform functions of the same name
//   opacity            -> opacity
//   weight             -> font-weight
//   tracking           -> letter-spacing, in em
//   width/height/top/left/font-size/... -> that CSS property, in px
//   anything else      -> a CSS custom property (--kebab-case-name),
//                         so the data survives even if CSS has no
//                         built-in name for it.
//
// Tracks on a layer rarely share keyframe times, and a transform is a
// single declaration, so each track is sampled (linearly interpolated,
// held at the ends) at the union of the layer's keyframe times. The
// easing on a frame is the easing of the segment starting there.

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
  // A spring overshoots and settles; CSS has no spring, so approximate
  // the arrival with an overshooting bezier.
  spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  step: 'steps(1, end)',
  hold: 'steps(1, end)',
  constant: 'steps(1, end)',
};

export function cssEasing(raw: unknown, bezier?: unknown): string {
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
          easing: cssEasing(keyframe.easing as unknown, keyframe.bezier as unknown),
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
  return a.value; // strings step, they don't blend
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

function kebab(property: string): string {
  return property
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .toLowerCase();
}

/** Declarations for one sampled frame: transform parts + plain properties. */
function declarations(tracks: Track[], time: number): string[] {
  const translate: string[] = [];
  const rotate: string[] = [];
  const skew: string[] = [];
  const scale: string[] = [];
  const plain: string[] = [];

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
      case 'scale': {
        if (Array.isArray(value)) {
          scale.push(`scale(${fmt(value[0] ?? 1)}, ${fmt(value[1] ?? value[0] ?? 1)})`);
        } else {
          scale.push(`scale(${fmt(scalar(value, 1))})`);
        }
        break;
      }
      case 'scalex':
        scale.push(`scaleX(${fmt(scalar(value, 1))})`);
        break;
      case 'scaley':
        scale.push(`scaleY(${fmt(scalar(value, 1))})`);
        break;
      case 'opacity':
      case 'alpha':
        plain.push(`opacity: ${fmt(Math.min(1, Math.max(0, scalar(value, 1))))};`);
        break;
      case 'weight':
      case 'fontweight':
        plain.push(`font-weight: ${fmt(scalar(value, 400))};`);
        break;
      case 'tracking':
      case 'letterspacing':
        plain.push(`letter-spacing: ${fmt(scalar(value))}em;`);
        break;
      default: {
        const name = kebab(track.property);
        if (typeof value === 'string') {
          plain.push(`${PX_PROPERTIES.has(name) ? name : `--${name}`}: ${value};`);
        } else if (PX_PROPERTIES.has(name)) {
          plain.push(`${name}: ${fmt(scalar(value))}px;`);
        } else if (Array.isArray(value)) {
          plain.push(`--${name}: ${value.map(fmt).join(' ')};`);
        } else {
          plain.push(`--${name}: ${fmt(scalar(value))};`);
        }
      }
    }
  }

  const transform = [...translate, ...rotate, ...skew, ...scale];
  const lines: string[] = [];
  if (transform.length > 0) lines.push(`transform: ${transform.join(' ')};`);
  lines.push(...plain);
  return lines;
}

function slug(name: string, fallback: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned === '' ? fallback : cleaned;
}

function commentText(name: string): string {
  return name.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ');
}

/**
 * Export a performance as CSS: an @keyframes rule and a class per layer.
 * Apply the class to the element that should move:
 *   <div class="gesture-title">...</div>
 */
export function exportCSS(perf: Performance): string {
  const layers = perf.layers ?? [];
  const prepared = layers
    .map((layer, index) => ({
      name: String(layer.name ?? `Layer ${index + 1}`),
      tracks: normalizeTracks(layer),
    }))
    .filter((layer) => layer.tracks.length > 0);

  if (prepared.length === 0) {
    return '/* Gesture: nothing to export (no keyframed tracks). */\n';
  }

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

  const used = new Set<string>();
  const blocks: string[] = [
    '/* Gesture export. Add the class to the element that should move. */',
    '/* x/y are fractions of the stage: give the stage container-type: size. */',
  ];
  if (typeof perf.name === 'string' && perf.name.trim() !== '') {
    blocks.splice(1, 0, `/* ${commentText(perf.name)} */`);
  }

  prepared.forEach((layer, index) => {
    let base = `gesture-${slug(layer.name, `layer-${index + 1}`)}`;
    if (used.has(base)) {
      let suffix = 2;
      while (used.has(`${base}-${suffix}`)) suffix += 1;
      base = `${base}-${suffix}`;
    }
    used.add(base);

    const times = new Set<number>([0, duration]);
    for (const track of layer.tracks) {
      for (const frame of track.keyframes) {
        times.add(Math.min(frame.time, duration));
      }
    }
    const sortedTimes = [...times].sort((a, b) => a - b);

    blocks.push(`/* ${commentText(layer.name)} */`);
    blocks.push(`@keyframes ${base} {`);
    for (const time of sortedTimes) {
      const percent = fmt(Math.min(100, Math.max(0, (time / duration) * 100)));
      const lines = declarations(layer.tracks, time);
      const easing = easingAt(layer.tracks, time);
      if (time < duration && easing !== 'linear') {
        lines.push(`animation-timing-function: ${easing};`);
      }
      blocks.push(`  ${percent}% { ${lines.join(' ')} }`);
    }
    blocks.push('}');
    blocks.push(`.${base} { animation: ${base} ${fmt(duration)}s linear both; }`, '');
  });

  return `${blocks.join('\n').trimEnd()}\n`;
}
