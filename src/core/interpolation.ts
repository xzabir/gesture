// The maths of arriving. Curves for planned motion, a spring for
// performed motion, splines for paths a hand actually took.

export interface Point {
  x: number;
  y: number;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// CSS cubic-bezier(): the curve is parametric, so t is x and we have to
// solve for the parameter that produces it, then read off y. Newton
// first (fast when the curve is well behaved), bisection as the net.
export function cubicBezier(
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  t: number,
): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  // Straight diagonal, no solving needed. Covers linear (0,0,1,1).
  if (p1x === p1y && p2x === p2y) return t;

  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;

  const sampleX = (u: number): number => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number): number => ((ay * u + by) * u + cy) * u;
  const slopeX = (u: number): number => (3 * ax * u + 2 * bx) * u + cx;

  let u = t;
  for (let i = 0; i < 8; i += 1) {
    const error = sampleX(u) - t;
    if (Math.abs(error) < 1e-6) return sampleY(u);
    const slope = slopeX(u);
    if (Math.abs(slope) < 1e-6) break;
    u -= error / slope;
    if (u < 0 || u > 1) break;
  }

  // Bisection. x(u) is monotonic for legal CSS control points
  // (p1x, p2x in [0, 1]), so this always lands.
  let lo = 0;
  let hi = 1;
  u = t;
  for (let i = 0; i < 32; i += 1) {
    const x = sampleX(u);
    if (Math.abs(x - t) < 1e-6) break;
    if (x < t) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return sampleY(u);
}

export type EasingName =
  | 'linear'
  | 'ease'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'easeInQuad'
  | 'easeOutQuad'
  | 'easeInOutQuad'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeInQuart'
  | 'easeOutQuart'
  | 'easeInOutQuart'
  | 'easeInQuint'
  | 'easeOutQuint'
  | 'easeInOutQuint'
  | 'easeInSine'
  | 'easeOutSine'
  | 'easeInOutSine'
  | 'easeInExpo'
  | 'easeOutExpo'
  | 'easeInOutExpo'
  | 'easeInCirc'
  | 'easeOutCirc'
  | 'easeInOutCirc'
  | 'easeInBack'
  | 'easeOutBack'
  | 'easeInOutBack'
  | 'easeInElastic'
  | 'easeOutElastic'
  | 'easeInOutElastic'
  | 'easeInBounce'
  | 'easeOutBounce'
  | 'easeInOutBounce';

// A few of these are the ones with a pulse: back pulls away before it
// goes (anticipation), elastic rings like a plucked string, bounce
// lands and settles. The rest are just ways of leaving and arriving.
const BACK = 1.70158;
const BACK_INOUT = BACK * 1.525;

function bounceOut(t: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

const EASINGS: Record<EasingName, (t: number) => number> = {
  linear: (t) => t,
  ease: (t) => cubicBezier(0.25, 0.1, 0.25, 1, t),
  easeIn: (t) => cubicBezier(0.42, 0, 1, 1, t),
  easeOut: (t) => cubicBezier(0, 0, 0.58, 1, t),
  easeInOut: (t) => cubicBezier(0.42, 0, 0.58, 1, t),

  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),

  easeInCubic: (t) => t ** 3,
  easeOutCubic: (t) => 1 - (1 - t) ** 3,
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),

  easeInQuart: (t) => t ** 4,
  easeOutQuart: (t) => 1 - (1 - t) ** 4,
  easeInOutQuart: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2),

  easeInQuint: (t) => t ** 5,
  easeOutQuint: (t) => 1 - (1 - t) ** 5,
  easeInOutQuint: (t) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2),

  easeInSine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  easeOutSine: (t) => Math.sin((t * Math.PI) / 2),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,

  easeInExpo: (t) => 2 ** (10 * t - 10),
  easeOutExpo: (t) => 1 - 2 ** (-10 * t),
  easeInOutExpo: (t) =>
    t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2,

  easeInCirc: (t) => 1 - Math.sqrt(1 - t * t),
  easeOutCirc: (t) => Math.sqrt(1 - (t - 1) ** 2),
  easeInOutCirc: (t) =>
    t < 0.5
      ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2
      : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2,

  easeInBack: (t) => (BACK + 1) * t ** 3 - BACK * t * t,
  easeOutBack: (t) => 1 + (BACK + 1) * (t - 1) ** 3 + BACK * (t - 1) ** 2,
  easeInOutBack: (t) =>
    t < 0.5
      ? ((2 * t) ** 2 * ((BACK_INOUT + 1) * 2 * t - BACK_INOUT)) / 2
      : ((2 * t - 2) ** 2 * ((BACK_INOUT + 1) * (t * 2 - 2) + BACK_INOUT) + 2) / 2,

  easeInElastic: (t) => {
    const c = (2 * Math.PI) / 3;
    return -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * c);
  },
  easeOutElastic: (t) => {
    const c = (2 * Math.PI) / 3;
    return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * c) + 1;
  },
  easeInOutElastic: (t) => {
    const c = (2 * Math.PI) / 4.5;
    return t < 0.5
      ? -(2 ** (20 * t - 10) * Math.sin((20 * t - 11.125) * c)) / 2
      : (2 ** (-20 * t + 10) * Math.sin((20 * t - 11.125) * c)) / 2 + 1;
  },

  easeInBounce: (t) => 1 - bounceOut(1 - t),
  easeOutBounce: bounceOut,
  easeInOutBounce: (t) =>
    t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2,
};

// Accept the CSS spellings too ('ease-in-out'), people will type them.
function normalizeName(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

export function ease(name: EasingName | string, t: number): number {
  const fn = EASINGS[normalizeName(name) as EasingName];
  if (!fn) throw new RangeError(`unknown easing: ${name}`);
  const clamped = clamp(t, 0, 1);
  // Exact endpoints. Elastic and expo only approach theirs, and a
  // keyframe that never quite arrives is a bug you can see.
  if (clamped === 0 || clamped === 1) return clamped;
  return fn(clamped);
}

export interface SpringOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
  value?: number;
  velocity?: number;
}

// A damped harmonic oscillator: F = -k(x - target) - c·v, a = F / m.
// Underdamped (c < 2√(km)) it overshoots and rings a little, which is
// the whole point — performed motion arrives late and settles, it
// doesn't slide into place like a lift.
export class Spring {
  stiffness: number;
  damping: number;
  mass: number;
  value: number;
  velocity: number;

  constructor(
    stiffnessOrOptions: number | SpringOptions = 170,
    damping = 26,
    mass = 1,
    value = 0,
  ) {
    if (typeof stiffnessOrOptions === 'object') {
      this.stiffness = stiffnessOrOptions.stiffness ?? 170;
      this.damping = stiffnessOrOptions.damping ?? 26;
      this.mass = stiffnessOrOptions.mass ?? 1;
      this.value = stiffnessOrOptions.value ?? 0;
      this.velocity = stiffnessOrOptions.velocity ?? 0;
    } else {
      this.stiffness = stiffnessOrOptions;
      this.damping = damping;
      this.mass = mass;
      this.value = value;
      this.velocity = 0;
    }
    if (!(this.mass > 0)) throw new RangeError('spring mass must be > 0');
    if (this.stiffness < 0 || this.damping < 0) {
      throw new RangeError('spring stiffness and damping must be >= 0');
    }
  }

  // Advance toward target by dt seconds. Substepped at 240Hz with
  // semi-implicit Euler, so a stiff spring on a slow frame stays
  // stable instead of exploding, and a tab that was backgrounded for
  // a second doesn't teleport.
  step(target: number, dt: number): number {
    if (!(dt > 0)) return this.value;
    const total = Math.min(dt, 1);
    const steps = Math.max(1, Math.ceil(total / (1 / 240)));
    const h = total / steps;
    for (let i = 0; i < steps; i += 1) {
      const force =
        -this.stiffness * (this.value - target) - this.damping * this.velocity;
      this.velocity += (force / this.mass) * h;
      this.value += this.velocity * h;
    }
    // Settle properly instead of shivering around the target forever.
    if (Math.abs(this.value - target) < 1e-4 && Math.abs(this.velocity) < 1e-4) {
      this.value = target;
      this.velocity = 0;
    }
    return this.value;
  }

  set(value: number, velocity = 0): this {
    this.value = value;
    this.velocity = velocity;
    return this;
  }

  atRest(target: number, epsilon = 1e-3): boolean {
    return Math.abs(this.value - target) < epsilon && Math.abs(this.velocity) < epsilon;
  }
}

// Catmull-Rom through the points, t spread evenly over the segments.
// Endpoints are duplicated for the tangent calculation, so the curve
// starts and finishes exactly where the hand did.
export function catmullRom(points: readonly Point[], t: number): Point;
export function catmullRom(points: readonly number[], t: number): number;
export function catmullRom(
  points: readonly (Point | number)[],
  t: number,
): Point | number {
  if (points.length === 0) throw new RangeError('catmullRom needs points');
  const first = points[0] as Point | number;
  if (points.length === 1) {
    return typeof first === 'number' ? first : { x: first.x, y: first.y };
  }

  const clamped = clamp(t, 0, 1);
  const scaled = clamped * (points.length - 1);
  const index = Math.min(Math.floor(scaled), points.length - 2);
  const u = scaled - index;

  const at = (i: number): Point | number =>
    points[clamp(i, 0, points.length - 1)] as Point | number;
  const p0 = at(index - 1);
  const p1 = at(index);
  const p2 = at(index + 1);
  const p3 = at(index + 2);

  // Standard 0.5-tension basis.
  const basis = (a: number, b: number, c: number, d: number): number =>
    0.5 *
    (2 * b +
      (-a + c) * u +
      (2 * a - 5 * b + 4 * c - d) * u * u +
      (-a + 3 * b - 3 * c + d) * u * u * u);

  if (typeof p1 === 'number') {
    return basis(p0 as number, p1, p2 as number, p3 as number);
  }
  const q0 = p0 as Point;
  const q2 = p2 as Point;
  const q3 = p3 as Point;
  return {
    x: basis(q0.x, p1.x, q2.x, q3.x),
    y: basis(q0.y, p1.y, q2.y, q3.y),
  };
}

// Take the shake out of a recorded path without moving its ends.
// Each interior point leans toward the midpoint of its neighbours by
// `amount` (0 = untouched, 1 = fully averaged). One pass; call it
// again if the take was really nervous. Same number of points out as
// in, so timestamps still line up.
export function smoothPath(points: readonly Point[], amount: number): Point[] {
  const k = clamp(amount, 0, 1);
  if (points.length < 3 || k === 0) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }
  return points.map((p, i) => {
    if (i === 0 || i === points.length - 1) return { x: p.x, y: p.y };
    const prev = points[i - 1] as Point;
    const next = points[i + 1] as Point;
    return {
      x: lerp(p.x, (prev.x + next.x) / 2, k),
      y: lerp(p.y, (prev.y + next.y) / 2, k),
    };
  });
}
