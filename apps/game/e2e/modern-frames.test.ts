// spec: docs/specs/game/scenes/validation.md#the-harness
import { describe, expect, test } from 'bun:test';

import type { Image } from './map-capture.ts';

import { agreement, frameStats, isDrawn, probeLuma } from './modern-frames.ts';

/** A frame of one colour. */
const flat = (width: number, height: number, rgb: readonly number[]): Image => ({
  data: Uint8Array.from({ length: width * height * 3 }, (_unused, index) => rgb[index % 3] ?? 0),
  height,
  width
});

describe('the modern harness frame numbers', () => {
  test('a black frame is not drawn, a lit one is', () => {
    expect(isDrawn(frameStats(flat(4, 4, [0, 0, 0])))).toBe(false);
    expect(isDrawn(frameStats(flat(4, 4, [10, 10, 10])))).toBe(false);
    expect(isDrawn(frameStats(flat(4, 4, [120, 140, 160])))).toBe(true);
  });

  test('a frame with mostly black pixels is not drawn even when the rest is bright', () => {
    const image = flat(4, 4, [0, 0, 0]);

    image.data.fill(255, 0, 3 * 6);
    expect(frameStats(image).litFraction).toBe(6 / 16);
    expect(isDrawn(frameStats(image))).toBe(false);
  });

  test('agreement counts the pixels within the tolerance inside the region', () => {
    const a = flat(10, 10, [100, 100, 100]);
    const b = flat(10, 10, [100, 100, 100]);

    // The bottom half of b differs by 20.
    b.data.fill(120, 150);
    expect(agreement(a, b, 8).share).toBe(0.5);
    expect(agreement(a, b, 20).share).toBe(1);
    expect(agreement(a, b, 8, { x0: 0, x1: 1, y0: 0, y1: 0.5 }).share).toBe(1);
    expect(agreement(a, b, 8).meanDifference).toBe(10);
    expect(agreement(a, flat(5, 5, [100, 100, 100]), 8).share).toBe(0);
  });

  // spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
  test('a probe averages the luma of the square around its screen point, clamped to the frame', () => {
    const image = flat(10, 10, [100, 100, 100]);

    // The left half is black.
    for (let y = 0; y < 10; y += 1) image.data.fill(0, y * 30, y * 30 + 15);
    expect(probeLuma(image, 0.9, 0.5, 1)).toBeCloseTo(100, 6);
    expect(probeLuma(image, 0, 0.5, 1)).toBeCloseTo(0, 6);
    // Centre column 4 (black) and 5 (lit) with half 0: one pixel each.
    expect(probeLuma(image, 5 / 9, 0, 0)).toBeCloseTo(100, 6);
    expect(probeLuma(image, 4 / 9, 0, 0)).toBeCloseTo(0, 6);
  });
});
