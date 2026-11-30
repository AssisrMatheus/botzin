import { describe, expect, test } from 'bun:test';

import {
  CONTRAST_PIVOT,
  GRADE_LIMITS,
  GRADE_LUTS,
  gradeLevers,
  lottesCoefficients,
  modernTone,
  neutralTone,
  TONE_CURVES,
  toneLevers
} from './tone-params.ts';

/** The Lottes curve on one value, clamped to 1 as the debug comparison shader clamps it. */
const lottes = (x: number, shape: Parameters<typeof lottesCoefficients>[0]) => {
  const { b, c } = lottesCoefficients(shape);
  const xa = x ** shape.contrast;

  return Math.min(1, xa / (xa ** shape.shoulder * b + c));
};

describe('tone and grade levers (ADR 0051 Amendment 2)', () => {
  test('debug tone override is off by default; shipped Modern per-map grade is on with no canned LUTs', () => {
    expect(toneLevers.defaults.enabled).toBe(false);
    expect(toneLevers.defaults.curve).toBe('neutral');
    expect(gradeLevers.defaults.enabled).toBe(true);
    expect(gradeLevers.defaults.lut).toBe('map');
    expect(GRADE_LUTS).toEqual(['map', 'custom']);
  });

  test('the curve and grade options include their defaults', () => {
    expect(TONE_CURVES.some((name) => name === toneLevers.defaults.curve)).toBe(
      true
    );
    expect(GRADE_LUTS.some((name) => name === gradeLevers.defaults.lut)).toBe(
      true
    );
  });

  test('the debug Lottes helper still places mid grey at midOut and the white point at 1', () => {
    const shape = {
      contrast: 1.08,
      midOut: 0.43,
      shoulder: 1.48,
      whitePoint: 1
    };

    expect(lottes(0.18, shape)).toBeCloseTo(shape.midOut, 6);
    expect(lottes(shape.whitePoint, shape)).toBeCloseTo(1, 6);
  });

  test('grade guardrails match ADR 0051 Amendment 2 bounds', () => {
    expect(GRADE_LIMITS.whiteBalanceOffsetMax).toBe(0.06);
    expect(GRADE_LIMITS.tintMax).toBe(0.035);
    expect(GRADE_LIMITS.contrastMax).toBe(0.1);
  });
});

// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
describe('the Modern output transform (Khronos PBR Neutral, T-517)', () => {
  /** Scene values 0 to 16 in steps of 1/64. */
  const inputs = Array.from({ length: 16 * 64 + 1 }, (_, index) => index / 64);
  const shape = toneLevers.defaults;

  test('neutralTone is exact Khronos PBR Neutral: smooth below 0.76, hyperbolic roll-off above without hard clipping midtones', () => {
    expect(neutralTone([0, 0, 0])).toEqual([0, 0, 0]);
    // At 0.18 linear: x >= 0.08 so offset = 0.04, peak = 0.14 < 0.76 -> exact 0.14 (no midtone lift).
    expect(neutralTone([0.18, 0.18, 0.18])[0]).toBeCloseTo(0.14, 6);
    // At 1.0 linear: compressed gently, below 1.0.
    const atOne = neutralTone([1, 1, 1])[0];

    expect(atOne).toBeGreaterThan(0.8);
    expect(atOne).toBeLessThan(0.95);
    // At 16.0 linear: rolls smoothly near 1.0.
    expect(neutralTone([16, 16, 16])[0]).toBeGreaterThan(0.99);
  });

  test('shadow-anchor contrast pivots exactly about 0.18 linear', () => {
    const atPivotA = modernTone(
      [CONTRAST_PIVOT, CONTRAST_PIVOT, CONTRAST_PIVOT],
      {
        contrast: 1,
        exposure: 1,
        saturation: 1
      }
    );
    const atPivotB = modernTone(
      [CONTRAST_PIVOT, CONTRAST_PIVOT, CONTRAST_PIVOT],
      {
        contrast: 1.2,
        exposure: 1,
        saturation: 1
      }
    );

    expect(atPivotB[0]).toBeCloseTo(atPivotA[0], 9);
    // Below 0.18, contrast > 1 gently deepens shadows.
    const darkA = modernTone([0.05, 0.05, 0.05], {
      contrast: 1,
      exposure: 1,
      saturation: 1
    });
    const darkB = modernTone([0.05, 0.05, 0.05], {
      contrast: 1.04,
      exposure: 1,
      saturation: 1
    });

    expect(darkB[0]).toBeLessThan(darkA[0]);
  });

  test('each channel rises monotonically over 0..16 and rolls smoothly toward white at high HDR', () => {
    let last = -1;

    for (const value of inputs) {
      const [red] = modernTone([value, 0, 0], { ...shape, saturation: 1 });

      expect(red).toBeGreaterThanOrEqual(last - 1e-9);
      last = red;
    }

    expect(modernTone([16, 16, 16], shape)[0]).toBeGreaterThan(0.99);
    expect(modernTone([16, 16, 16], shape)[0]).toBeLessThanOrEqual(1);
  });

  test('equal channels stay equal (grey stays grey) over 0..16', () => {
    for (const value of inputs) {
      const [r, g, b] = modernTone([value, value, value], shape);

      expect(g).toBeCloseTo(r, 12);
      expect(b).toBeCloseTo(r, 12);
    }
  });

  test('a bright orange rolls smoothly toward white and keeps its channel order, never turning blue', () => {
    const [r, g, b] = modernTone([6, 3.3, 1.2], shape);

    expect(r).toBeGreaterThanOrEqual(g);
    expect(g).toBeGreaterThanOrEqual(b);
    expect(r).toBeGreaterThan(0.95);
    expect(b).toBeGreaterThan(0.5);
  });
});
