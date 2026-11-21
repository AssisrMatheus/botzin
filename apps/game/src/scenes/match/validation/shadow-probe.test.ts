// spec: docs/specs/game/scenes/validation.md#the-harness
import { expect, test } from 'bun:test';

import {
  darkestRatio,
  SHADOW_CASTER_HEIGHT,
  SHADOW_SIDE,
  shadowLanding,
  shadowProbePoints
} from './shadow-probe.ts';

test('a 45 degree sun from +x puts the shadow the caster height toward -x of the feet; the lit point stands across it', () => {
  const s = Math.SQRT1_2;
  const points = shadowProbePoints([10, 20, 5], [s, 0, s], () => 5);

  expect(points).toBeDefined();
  expect(points?.shadowed[0]).toBeCloseTo(10 - SHADOW_CASTER_HEIGHT, 6);
  expect(points?.shadowed[1]).toBeCloseTo(20, 6);
  expect(points?.shadowed[2]).toBe(5);
  expect(points?.lit[0]).toBeCloseTo(10 - SHADOW_CASTER_HEIGHT, 6);
  expect(Math.abs((points?.lit[1] ?? 0) - 20)).toBeCloseTo(SHADOW_SIDE, 6);
});

// T-467 round 4: a bot standing above the ground the ray reads casts its shadow farther out, where it lands.
test('a bot 1 m above the ground under a 45 degree sun from +x has its probe 1 m farther toward -x', () => {
  const s = Math.SQRT1_2;
  const points = shadowProbePoints([10, 20, 6], [s, 0, s], () => 5);

  expect(points?.shadowed[0]).toBeCloseTo(10 - SHADOW_CASTER_HEIGHT - 1, 5);
  expect(points?.shadowed[2]).toBe(5);
});

test('a shadow lands on a slope where the ray meets it, and nowhere past the reach', () => {
  const s = Math.SQRT1_2;
  // Ground rising toward -x with slope 0.5: z = -0.5 x. A point (0, 0, 3) under a 45 degree sun from +x lands at x = -2, z = 1.
  const landing = shadowLanding([0, 0, 3], [s, 0, s], (x) => -0.5 * x);

  expect(landing?.[0]).toBeCloseTo(-2, 5);
  expect(landing?.[2]).toBeCloseTo(1, 5);
  expect(shadowLanding([0, 0, 3], [s, 0, s], () => -1000)).toBeUndefined();
});

test('a sun at or under 5 degrees gives no probe', () => {
  expect(shadowProbePoints([0, 0, 0], [1, 0, 0.05], () => 0)).toBeUndefined();
});

test('the darkest ratio finds a shadow anywhere in the window and ignores the excluded bot', () => {
  const width = 64;
  const height = 64;
  const hidden = new Uint8Array(width * height * 4).fill(200);
  const shown = Uint8Array.from(hidden);
  /** Paints a square of `value` into `pixels`. */
  const paint = (
    pixels: Uint8Array,
    x0: number,
    y0: number,
    size: number,
    value: number
  ) => {
    for (let y = y0; y < y0 + size; y += 1) {
      for (let x = x0; x < x0 + size; x += 1)
        pixels.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  };

  // The bot (dark, excluded) and its shadow (half as bright) on the ground.
  paint(shown, 30, 10, 10, 20);
  paint(shown, 10, 40, 14, 100);

  const found = darkestRatio(
    shown,
    hidden,
    width,
    height,
    { x0: 0, x1: 64, y0: 0, y1: 64 },
    { x0: 28, x1: 42, y0: 8, y1: 22 },
    2,
    2
  );

  expect(found.ratio).toBeCloseTo(0.5, 2);
  expect(found.at[1]).toBeGreaterThanOrEqual(40);
  expect(
    darkestRatio(
      hidden,
      hidden,
      width,
      height,
      { x0: 0, x1: 64, y0: 0, y1: 64 },
      { x0: 0, x1: 0, y0: 0, y1: 0 }
    ).ratio
  ).toBe(1);
});
