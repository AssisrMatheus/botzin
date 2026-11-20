// spec: docs/specs/game/scenes/validation.md#the-harness
import { describe, expect, test } from 'bun:test';

import type { Image } from './map-capture.ts';

import { agreement, frameStats, isDrawn } from './modern-frames.ts';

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
});
