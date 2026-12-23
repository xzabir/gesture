// Conducting typography. The hand is a baton: height is dynamics
// (low and still is quiet, raised is a swell), sideways is phrasing
// (tracking opens as you move across), and speed is accent — how
// hard the change lands. Letters near the baton answer first and
// loudest; the rest of the line follows like a section coming in.

import { Spring, clamp, lerp } from './interpolation.js';

export interface ConductPointer {
  x: number;
  y: number;
  /** Normalized units per second. */
  vx?: number;
  vy?: number;
}

export interface LetterHome {
  x: number;
  y: number;
}

export interface LetterPose {
  x: number;
  y: number;
  /** Radians. */
  rotation: number;
  /** Variable-font weight axis, 100–900 by default. */
  weight: number;
  /** Extra letter-spacing, in em. */
  tracking: number;
  scale: number;
}

export interface ConductorOptions {
  /** How far the baton's influence reaches, in the letters' units. */
  radius?: number;
  /** Overall gain on every effect. 1 is the house tuning. */
  strength?: number;
  minWeight?: number;
  maxWeight?: number;
  /** Weight when the hand is low and far away. */
  baseWeight?: number;
  maxRotation?: number;
  /** Seconds the baton is anticipated ahead of itself. Conductor only. */
  lookahead?: number;
}

type ResolvedOptions = Required<ConductorOptions>;

const DEFAULTS: ResolvedOptions = {
  radius: 0.38,
  strength: 1,
  minWeight: 100,
  maxWeight: 900,
  baseWeight: 320,
  maxRotation: 0.35,
  lookahead: 0.07,
};

// Letters are normally in the same normalized 0–1 stage as the
// pointer. If someone hands us pixels, scale the radius to the line
// instead of making them do the conversion first.
function resolveRadius(
  letters: readonly LetterHome[],
  options: ResolvedOptions,
  radiusWasGiven: boolean,
): number {
  if (radiusWasGiven || letters.length === 0) return options.radius;
  let span = 0;
  for (const letter of letters) {
    span = Math.max(span, Math.abs(letter.x), Math.abs(letter.y));
  }
  return span > 2 ? options.radius * span * 2 : options.radius;
}

function poseFor(
  pointer: ConductPointer,
  letter: LetterHome,
  index: number,
  options: ResolvedOptions,
  radius: number,
): LetterPose {
  const vx = pointer.vx ?? 0;
  const vy = pointer.vy ?? 0;
  const speed = Math.hypot(vx, vy);
  // Accent saturates: past a certain whip of the hand, faster
  // shouldn't mean louder, it should just mean sooner.
  const accent = Math.tanh(speed / 1.4);
  // Hand up (y near 0) is a swell, hand down is quiet.
  const lift = clamp(1 - pointer.y, 0, 1);

  const dx = letter.x - pointer.x;
  const dy = letter.y - pointer.y;
  const distance = Math.hypot(dx, dy);
  // Gaussian falloff, no hard edge where the influence stops.
  const near = Math.exp(-((distance / radius) ** 2));
  // A ripple running out from the baton along the line, so a sweep
  // reads as a phrase travelling, not every letter jumping at once.
  const ripple = Math.sin(index * 0.6 - pointer.x * 6) * accent;

  const s = options.strength;
  const unit = radius / DEFAULTS.radius; // displacement in letter units

  const weight = clamp(
    options.baseWeight +
      lift * (options.maxWeight - options.baseWeight) * 0.72 * s +
      near * 170 * s +
      accent * near * 90 * s +
      ripple * 24 * s,
    options.minWeight,
    options.maxWeight,
  );

  return {
    // Letters lean toward the baton and get carried a little by its
    // velocity; they rise as it passes over them.
    x: letter.x + (-dx * 0.06 + vx * 0.018) * near * s * unit,
    y:
      letter.y -
      (0.012 + lift * 0.03 + accent * 0.02) * near * s * unit +
      vy * 0.012 * near * s * unit,
    rotation: clamp(
      (vx * 0.16 + dx * 0.22 + ripple * 0.03) * near * s,
      -options.maxRotation,
      options.maxRotation,
    ),
    weight,
    // Sideways phrasing: tracking opens to the right, closes to the
    // left, and breathes a little wider around the baton.
    tracking: (pointer.x - 0.5) * 0.24 * s + near * 0.045 * s,
    scale: 1 + (lift * 0.07 + near * 0.16 + accent * near * 0.06) * s,
  };
}

// One frame, no memory. Where the letters want to be for this hand
// position; use Conductor if you want them to travel there.
export function conductTypography(
  pointer: ConductPointer,
  letters: readonly LetterHome[],
  options: ConductorOptions = {},
): LetterPose[] {
  const resolved = { ...DEFAULTS, ...options };
  const radius = resolveRadius(letters, resolved, options.radius !== undefined);
  return letters.map((letter, i) => poseFor(pointer, letter, i, resolved, radius));
}

interface LetterSprings {
  x: Spring;
  y: Spring;
  rotation: Spring;
  weight: Spring;
  tracking: Spring;
  scale: Spring;
}

// The stateful version, and the one that feels like conducting.
// Every channel of every letter is a spring chasing the pose above:
// underdamped enough to overshoot on an accent and settle, stiffer
// near the front of the line so a gesture ripples down it instead of
// arriving everywhere at once. The baton itself is anticipated —
// aimed where the hand is about to be, not where it was sampled.
export class Conductor {
  private letters: LetterHome[] = [];
  private springs: LetterSprings[] = [];
  private readonly options: ResolvedOptions;
  private readonly radiusWasGiven: boolean;
  private smoothed: ConductPointer | null = null;

  constructor(
    lettersOrOptions: readonly LetterHome[] | ConductorOptions = [],
    options: ConductorOptions = {},
  ) {
    if (Array.isArray(lettersOrOptions)) {
      this.options = { ...DEFAULTS, ...options };
      this.radiusWasGiven = options.radius !== undefined;
      this.setLetters(lettersOrOptions as readonly LetterHome[]);
    } else {
      const opts = lettersOrOptions as ConductorOptions;
      this.options = { ...DEFAULTS, ...opts };
      this.radiusWasGiven = opts.radius !== undefined;
    }
  }

  setLetters(letters: readonly LetterHome[]): this {
    this.letters = letters.map((l) => ({ x: l.x, y: l.y }));
    this.springs = this.letters.map((letter, i) => {
      // Later letters are lazier. That's the wave.
      const lag = 1 / (1 + i * 0.07);
      const spring = (
        value: number,
        stiffness: number,
        dampingRatio: number,
      ): Spring => {
        const k = stiffness * lag;
        return new Spring({
          stiffness: k,
          damping: 2 * dampingRatio * Math.sqrt(k),
          value,
        });
      };
      return {
        x: spring(letter.x, 140, 0.72),
        y: spring(letter.y, 140, 0.72),
        // Rotation and scale ring the most; they're the visible
        // overshoot. Weight is damped harder, type shouldn't wobble.
        rotation: spring(0, 110, 0.5),
        weight: spring(this.options.baseWeight, 90, 0.85),
        tracking: spring(0, 90, 0.8),
        scale: spring(1, 120, 0.55),
      };
    });
    return this;
  }

  reset(): this {
    this.smoothed = null;
    return this.setLetters(this.letters);
  }

  // Advance one frame. dt in seconds; a missing or silly dt falls
  // back to a 60fps frame rather than freezing the line.
  update(
    pointer: ConductPointer,
    dt = 1 / 60,
    letters?: readonly LetterHome[],
  ): LetterPose[] {
    if (letters && letters.length !== this.letters.length) {
      this.setLetters(letters);
    } else if (letters) {
      this.letters = letters.map((l) => ({ x: l.x, y: l.y }));
    }
    if (this.letters.length === 0) return [];

    const step = dt > 0 ? Math.min(dt, 0.25) : 1 / 60;

    // Smooth the baton itself first — raw pointer velocity is mostly
    // sampling noise — then aim ahead of it by the lookahead, so the
    // letters start answering before the hand arrives. Anticipation
    // is most of what makes this read as conducting rather than
    // dragging.
    if (!this.smoothed) {
      this.smoothed = { x: pointer.x, y: pointer.y, vx: 0, vy: 0 };
    }
    const alpha = 1 - Math.exp(-step / 0.045);
    const prev = this.smoothed;
    const vx = lerp(prev.vx ?? 0, pointer.vx ?? 0, alpha);
    const vy = lerp(prev.vy ?? 0, pointer.vy ?? 0, alpha);
    this.smoothed = {
      x: lerp(prev.x, pointer.x, alpha),
      y: lerp(prev.y, pointer.y, alpha),
      vx,
      vy,
    };
    const aimed: ConductPointer = {
      x: this.smoothed.x + vx * this.options.lookahead,
      y: this.smoothed.y + vy * this.options.lookahead,
      vx,
      vy,
    };

    const radius = resolveRadius(this.letters, this.options, this.radiusWasGiven);

    return this.letters.map((letter, i) => {
      const target = poseFor(aimed, letter, i, this.options, radius);
      const springs = this.springs[i] as LetterSprings;
      return {
        x: springs.x.step(target.x, step),
        y: springs.y.step(target.y, step),
        rotation: springs.rotation.step(target.rotation, step),
        weight: springs.weight.step(target.weight, step),
        tracking: springs.tracking.step(target.tracking, step),
        scale: springs.scale.step(target.scale, step),
      };
    });
  }
}
