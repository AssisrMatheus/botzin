import { describe, expect, test } from 'bun:test';

import {
  GRADE_LUTS,
  gradeLevers,
  lottesCoefficients,
  TONE_CURVES,
  toneLevers
} from './tone-params.ts';

/** The Lottes curve on one value, clamped to 1 as the shader clamps it, per channel. */
const lottes = (x: number, shape: Parameters<typeof lottesCoefficients>[0]) => {
  const { b, c } = lottesCoefficients(shape);
  const xa = x ** shape.contrast;

  // A shoulder under 1 can overshoot 1 just below the white point; the shader's clamp turns that into flat white.
  return Math.min(1, xa / (xa ** shape.shoulder * b + c));
};

describe('tone levers', () => {
  test('both effects are off by default (ADR 0015 Decision 4: identity until ADR B)', () => {
    expect(toneLevers.defaults.enabled).toBe(false);
    expect(gradeLevers.defaults.enabled).toBe(false);
  });

  test('the curve and grade options include their defaults', () => {
    expect(TONE_CURVES.some((name) => name === toneLevers.defaults.curve)).toBe(
      true
    );
    expect(GRADE_LUTS.some((name) => name === gradeLevers.defaults.lut)).toBe(
      true
    );
  });

  test('the Lottes curve puts mid grey at midOut and the white point at 1 for the default shape', () => {
    const shape = toneLevers.defaults;

    expect(lottes(0.18, shape)).toBeCloseTo(shape.midOut, 6);
    expect(lottes(shape.whitePoint, shape)).toBeCloseTo(1, 6);
  });

  test('the displayed curve stays monotonic over the scene range for shapes across the lever ranges', () => {
    for (const contrast of [0.8, 1.08, 1.6]) {
      for (const shoulder of [0.9, 1.48, 2]) {
        const shape = { contrast, midOut: 0.43, shoulder, whitePoint: 1 };
        let previous = 0;

        for (let x = 0.001; x <= 1; x += 0.001) {
          const y = lottes(x, shape);

          expect(y).toBeGreaterThanOrEqual(previous - 1e-9);
          previous = y;
        }
      }
    }
  });
});
