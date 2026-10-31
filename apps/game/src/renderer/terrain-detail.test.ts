import { expect, test } from 'bun:test';

import {
  detailBlend,
  detailFadeDistance,
  detailRepeatsPerUnit,
  detailWeight,
  worldToScreenScale
} from './terrain-detail.ts';

const HALF_PI = Math.PI / 2;
/** Vertical FOV of a horizontal 90 degrees at 4:3 (the T-093 reference camera). */
const VERTICAL_FOV = 2 * Math.atan(Math.tan(HALF_PI / 2) / (4 / 3));

test('detail texture repeats 62 times per texture width of world units', () => {
  expect(detailRepeatsPerUnit(256)).toBe(62 / 256);
});

test('the reference camera has a pixel scale of 512 and a 60 unit fade distance', () => {
  const scale = worldToScreenScale(768, VERTICAL_FOV);

  expect(scale).toBeCloseTo(512, 9);
  expect(detailFadeDistance(8, scale)).toBeCloseTo(60, 9);
  // Half the window, half the scale: the detail ends at 28 units.
  expect(detailFadeDistance(8, scale / 2)).toBeCloseTo(28, 9);
});

test('the original 800 by 600 viewport gives a 46 unit detail fade', () => {
  const scale = worldToScreenScale(600, VERTICAL_FOV);

  expect(scale).toBeCloseTo(400, 9);
  expect(detailFadeDistance(8, scale)).toBeCloseTo(46, 9);
});

test('the weight falls linearly to zero at the fade distance and is a byte', () => {
  expect(detailWeight(0, 60, 0)).toBe(1);
  expect(detailWeight(30, 60, 0)).toBe(128 / 255);
  expect(detailWeight(60, 60, 0)).toBe(0);
  expect(detailWeight(500, 60, 0)).toBe(0);
  // Haze takes it away in proportion, and negative distances do not exceed one.
  expect(detailWeight(0, 60, 0.5)).toBe(128 / 255);
  expect(detailWeight(-5, 60, 0)).toBe(1);
});

test('detail interpolate and framebuffer blend clamp the final colour (bin:0x65c880, bin:0x65c96a)', () => {
  expect(detailBlend(0.8, 0.36, 1)).toBeCloseTo(0.576, 12);
  expect(detailBlend(0.8, 0.36, 0)).toBeCloseTo(0.8, 12);
  expect(detailBlend(0.5, 0.2, 0.5)).toBeCloseTo(0.35, 12);
  expect(detailBlend(0.5, 0.7, 1)).toBeCloseTo(0.7, 12);
  expect(detailBlend(0.8, 0.7, 1)).toBe(1);
});
