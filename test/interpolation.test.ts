import { describe, expect, it } from 'vitest';

import { cubicBezier, ease, Spring, catmullRom } from '../src/core/interpolation';

const at = (points: readonly [number, number, number, number], t: number) =>
  cubicBezier(points[0], points[1], points[2], points[3], t);

const EASE_IN_OUT = [0.42, 0, 0.58, 1] as const;
const EASE = [0.25, 0.1, 0.25, 1] as const;

describe('cubicBezier', () => {
  it('pins the endpoints at 0 and 1', () => {
    const curves = [
      EASE_IN_OUT,
      EASE,
      [0, 0, 1, 1],
      [0.68, -0.55, 0.27, 1.55],
    ] as const;
    for (const points of curves) {
      expect(at(points, 0)).toBeCloseTo(0, 6);
      expect(at(points, 1)).toBeCloseTo(1, 6);
    }
  });

  it('is monotonic for a standard ease-in-out curve', () => {
    let previous = -Infinity;
    for (let i = 0; i <= 100; i += 1) {
      const value = at(EASE_IN_OUT, i / 100);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = value;
    }
  });

  it('passes through the midpoint of a symmetric curve', () => {
    expect(at(EASE_IN_OUT, 0.5)).toBeCloseTo(0.5, 4);
    expect(at([0.5, 0, 0.5, 1], 0.5)).toBeCloseTo(0.5, 4);
  });

  it('matches the CSS ease curve at its midpoint', () => {
    // cubic-bezier(0.25, 0.1, 0.25, 1) is well past halfway by t=0.5.
    expect(at(EASE, 0.5)).toBeCloseTo(0.8024, 3);
  });

  it('is the identity when both control points sit on the diagonal', () => {
    for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      expect(at([0, 0, 1, 1], t)).toBeCloseTo(t, 3);
    }
  });

  it('ease-out runs ahead of linear early, ease-in lags behind', () => {
    expect(at([0, 0, 0.58, 1], 0.25)).toBeGreaterThan(0.25);
    expect(at([0.42, 0, 1, 1], 0.25)).toBeLessThan(0.25);
  });

  it('clamps progress outside the unit interval', () => {
    expect(at(EASE_IN_OUT, -0.5)).toBe(0);
    expect(at(EASE_IN_OUT, 1.5)).toBe(1);
  });

  it('overshoots when a control point leaves the unit square', () => {
    // Anticipation curve: dips below zero early, above one late.
    const points = [0.68, -0.55, 0.27, 1.55] as const;
    const values = Array.from({ length: 101 }, (_, i) => at(points, i / 100));
    expect(Math.min(...values)).toBeLessThan(0);
    expect(Math.max(...values)).toBeGreaterThan(1);
  });
});

describe('ease', () => {
  it('pins the endpoints of every family', () => {
    for (const name of [
      'linear',
      'easeIn',
      'easeOut',
      'easeInOut',
      'easeInQuad',
      'easeOutCubic',
      'easeInOutSine',
      'easeInExpo',
      'easeOutElastic',
      'easeInOutBounce',
    ]) {
      expect(ease(name, 0), name).toBe(0);
      expect(ease(name, 1), name).toBe(1);
    }
  });

  it('linear is the identity', () => {
    for (const t of [0.2, 0.5, 0.8]) expect(ease('linear', t)).toBeCloseTo(t, 6);
  });

  it('easeIn starts slow and easeOut starts fast', () => {
    expect(ease('easeIn', 0.5)).toBeLessThan(0.5);
    expect(ease('easeOut', 0.5)).toBeGreaterThan(0.5);
    expect(ease('easeInQuad', 0.5)).toBeCloseTo(0.25, 6);
    expect(ease('easeOutQuad', 0.5)).toBeCloseTo(0.75, 6);
  });

  it('easeInOut is symmetric about the midpoint', () => {
    expect(ease('easeInOut', 0.5)).toBeCloseTo(0.5, 4);
    const pair = ease('easeInOutCubic', 0.25) + ease('easeInOutCubic', 0.75);
    expect(pair).toBeCloseTo(1, 6);
  });

  it('accepts the CSS spellings', () => {
    expect(ease('ease-in-out', 0.5)).toBeCloseTo(ease('easeInOut', 0.5), 6);
    expect(ease('ease-in', 0.5)).toBeLessThan(0.5);
  });

  it('plain easings are monotonic over the unit interval', () => {
    const names = ['easeIn', 'easeOut', 'easeInOut', 'easeInOutCubic', 'easeOutSine'];
    for (const name of names) {
      let previous = -Infinity;
      for (let i = 0; i <= 50; i += 1) {
        const value = ease(name, i / 50);
        expect(value, `${name} at step ${i}`).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = value;
      }
    }
  });

  it('rejects an unknown easing name', () => {
    expect(() => ease('wobble', 0.5)).toThrow();
  });
});

describe('Spring', () => {
  const run = (spring: Spring, target: number, seconds: number, dt = 1 / 60) => {
    let peak = -Infinity;
    let value = spring.value;
    for (let i = 0; i < Math.round(seconds / dt); i += 1) {
      value = spring.step(target, dt);
      peak = Math.max(peak, value);
    }
    return { value, peak };
  };

  it('settles on its target', () => {
    const spring = new Spring({ stiffness: 120, damping: 20, value: 0 });
    const { value } = run(spring, 1, 5);
    expect(value).toBeCloseTo(1, 3);
    expect(spring.atRest(1)).toBe(true);
  });

  it('overshoots with low damping, then comes back', () => {
    const spring = new Spring({ stiffness: 120, damping: 2, value: 0 });
    const { value, peak } = run(spring, 1, 10);
    expect(peak).toBeGreaterThan(1.1); // it really went past the target
    expect(value).toBeCloseTo(1, 2); // and still settled afterwards
  });

  it('does not overshoot when heavily damped', () => {
    const spring = new Spring({ stiffness: 80, damping: 40, value: 0 });
    const { value, peak } = run(spring, 1, 10);
    expect(peak).toBeLessThanOrEqual(1.001);
    expect(value).toBeCloseTo(1, 2);
  });

  it('follows a new target after retargeting mid-flight', () => {
    const spring = new Spring({ stiffness: 100, damping: 16, value: 0 });
    run(spring, 1, 0.5);
    const { value } = run(spring, -1, 5);
    expect(value).toBeCloseTo(-1, 2);
  });

  it('stays put when it starts on target', () => {
    const spring = new Spring({ stiffness: 120, damping: 14, value: 0.5 });
    for (let i = 0; i < 120; i += 1) {
      expect(spring.step(0.5, 1 / 60)).toBeCloseTo(0.5, 6);
    }
  });

  it('is stable at a coarse frame step', () => {
    const spring = new Spring({ stiffness: 90, damping: 12, value: 0 });
    for (let i = 0; i < 200; i += 1) {
      const value = spring.step(1, 1 / 30);
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThan(3);
    }
    expect(spring.value).toBeCloseTo(1, 1);
  });

  it('accepts positional stiffness and damping', () => {
    const spring = new Spring(120, 20, 1, 0);
    expect(run(spring, 1, 5).value).toBeCloseTo(1, 3);
  });
});

describe('catmullRom', () => {
  it('passes through every control value', () => {
    const values = [0, 1, 3, 2, 5];
    values.forEach((value, i) => {
      expect(catmullRom(values, i / (values.length - 1))).toBeCloseTo(value, 6);
    });
  });

  it('reproduces a straight line through collinear interior points', () => {
    // Between the middle pair (t from 1/3 to 2/3) the spline is the
    // line itself; the duplicated endpoints bend the outer segments.
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      expect(catmullRom([0, 1, 2, 3], (1 + u) / 3)).toBeCloseTo(1 + u, 6);
    }
  });

  it('is constant when every control point is equal', () => {
    for (const t of [0, 0.3, 0.5, 1]) {
      expect(catmullRom([4, 4, 4, 4], t)).toBeCloseTo(4, 6);
    }
  });

  it('bulges toward a peak instead of cutting the corner', () => {
    // Halfway up to the peak the straight line would read 5; the
    // spline, already leaning into the climb, reads higher.
    const lifted = catmullRom([0, 10, 0], 0.25);
    expect(lifted).toBeGreaterThan(5);
    expect(lifted).toBeLessThan(10);
  });

  it('interpolates 2D points through their homes', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 1, y: 2 },
      { x: 2, y: 0 },
      { x: 3, y: 2 },
    ];
    expect(catmullRom(points, 0)).toEqual({ x: 0, y: 0 });
    const middle = catmullRom(points, 1 / 3);
    expect(middle.x).toBeCloseTo(1, 6);
    expect(middle.y).toBeCloseTo(2, 6);
    expect(catmullRom(points, 1)).toEqual({ x: 3, y: 2 });
  });

  it('clamps t and handles a single point', () => {
    expect(catmullRom([2, 5], -1)).toBeCloseTo(2, 6);
    expect(catmullRom([2, 5], 2)).toBeCloseTo(5, 6);
    expect(catmullRom([7], 0.5)).toBe(7);
  });
});
