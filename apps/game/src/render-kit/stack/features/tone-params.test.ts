import { describe, expect, test } from 'bun:test';

import {
  GRADE_LUTS,
  gradeLevers,
  lottesCoefficients,
  modernTone,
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

// spec: docs/adr/0051-modern-output-transform.md#decision
describe('the Modern output transform (T-457 attempt 2)', () => {
  /** Scene values 0 to 16 in steps of 1/64. */
  const inputs = Array.from({ length: 16 * 64 + 1 }, (_, index) => index / 64);
  const shape = toneLevers.defaults;

  test('each channel rises or holds over 0..16 and reaches white past the white point', () => {
    let last = -1;

    for (const value of inputs) {
      const [red] = modernTone([value, 0, 0], { ...shape, saturation: 1 });

      expect(red).toBeGreaterThanOrEqual(last - 1e-9);
      last = red;
    }

    for (const value of [shape.whitePoint / shape.exposure, 2, 4, 16]) {
      expect(modernTone([value, value, value], shape)[0]).toBeCloseTo(1, 6);
    }
  });

  test('equal channels stay equal (grey stays grey) over 0..16', () => {
    for (const value of inputs) {
      const [r, g, b] = modernTone([value, value, value], shape);

      expect(g).toBe(r);
      expect(b).toBe(r);
    }
  });

  test('a bright orange burns toward white and keeps its order of channels, never turning blue', () => {
    // The lens scene's glow (1, 0.55, 0.2) x 6: the validator measured it light blue before the white-point hold.
    const [r, g, b] = modernTone([6, 3.3, 1.2], shape);

    expect(r).toBeGreaterThanOrEqual(g);
    expect(g).toBeGreaterThanOrEqual(b);
    expect(r).toBeCloseTo(1, 6);
  });
});
