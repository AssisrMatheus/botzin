import { describe, expect, test } from 'bun:test';

import { fitScale, hudScale, stepUserScale } from './hud-scale.ts';

describe('hudScale', () => {
  test('is 1 at the design size and scales with the smaller axis', () => {
    expect(hudScale(1280, 720)).toBe(1);
    expect(hudScale(960, 540)).toBe(0.75);
    expect(hudScale(1920, 1080)).toBe(1.5);
    expect(hudScale(1920, 720)).toBe(1);
  });

  test('snaps to the step and clamps to the range', () => {
    expect(hudScale(1600, 900)).toBe(1.25);
    expect(hudScale(320, 180)).toBe(0.5);
    expect(hudScale(7680, 4320)).toBe(3);
  });

  test('multiplies by the user scale before snapping', () => {
    expect(hudScale(1280, 720, 1.5)).toBe(1.5);
    expect(hudScale(1280, 720, 0.5)).toBe(0.5);
  });

  test('is 1 before the first measurement', () => {
    expect(hudScale(0, 0)).toBe(1);
    expect(fitScale(640, 360)).toBe(0.5);
  });
});

describe('stepUserScale', () => {
  test('moves one step and stops at the bounds', () => {
    expect(stepUserScale(1, 1)).toBe(1.25);
    expect(stepUserScale(2, 1)).toBe(2);
    expect(stepUserScale(0.5, -1)).toBe(0.5);
  });
});
