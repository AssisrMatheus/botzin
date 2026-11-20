// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
import { describe, expect, test } from 'bun:test';

import { fibonacciDirection, projectSh, SH_SAMPLES } from './sky-sh.ts';

describe('the sky SH projection (T-460)', () => {
  test('a uniform sky projects on band 0 only: 4 pi x 0.282095', () => {
    const coefficients = projectSh(() => 1);

    expect(coefficients[0]).toBeCloseTo(4 * Math.PI * 0.282_095, 9);
    for (let k = 1; k < 9; k += 1)
      expect(Math.abs(coefficients[k] ?? 1)).toBeLessThan(0.02);
  });

  test('a sky brighter above puts its gradient on the y band', () => {
    const coefficients = projectSh((_x, y) => 1 + y);

    // The integral of y x 0.488603 y over the sphere is 0.488603 x 4 pi / 3.
    expect(coefficients[1]).toBeCloseTo((0.488_603 * 4 * Math.PI) / 3, 2);
  });

  test('the Fibonacci directions are unit length and cover both hemispheres', () => {
    let up = 0;

    for (let index = 0; index < SH_SAMPLES; index += 1) {
      const [x, y, z] = fibonacciDirection(index, SH_SAMPLES);

      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
      if (y > 0) up += 1;
    }

    expect(up).toBe(SH_SAMPLES / 2);
  });
});
