// spec: docs/specs/game/scenes/validation.md#the-harness
import { describe, expect, test } from 'bun:test';

import type { Image } from './map-capture.ts';

import {
  agreement,
  edgeStats,
  frameStats,
  isDrawn,
  probeLuma
} from './modern-frames.ts';

/** A frame of one colour. */
const flat = (
  width: number,
  height: number,
  rgb: readonly number[]
): Image => ({
  data: Uint8Array.from(
    { length: width * height * 3 },
    (_unused, index) => rgb[index % 3] ?? 0
  ),
  height,
  width
});

describe('the modern harness frame numbers', () => {
  test('a black frame is not drawn, a lit one is', () => {
    const lit = flat(4, 4, [120, 140, 160]);

    // A lit frame has some detail: one pixel brighter than the rest.
    lit.data.fill(200, 0, 3);
    expect(isDrawn(frameStats(flat(4, 4, [0, 0, 0])))).toBe(false);
    expect(isDrawn(frameStats(flat(4, 4, [10, 10, 10])))).toBe(false);
    expect(isDrawn(frameStats(lit))).toBe(true);
  });

  // T-454: the poisoned scene pass left the canvas at the page background, rgb(16, 20, 24), luma stdev 0.
  test('a frame of one flat colour is not drawn, however bright', () => {
    const background = frameStats(flat(8, 8, [16, 20, 24]));
    const bright = frameStats(flat(8, 8, [120, 140, 160]));

    expect(background.lumaStdev).toBeCloseTo(0, 3);
    expect(bright.lumaStdev).toBeCloseTo(0, 3);
    expect(bright.litFraction).toBe(1);
    expect(isDrawn(bright)).toBe(false);
    expect(isDrawn(background)).toBe(false);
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

// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
describe('edgeStats', () => {
  /** A 16x16 grey image with a vertical black/white edge at column 8, hard or spread over `ramp` pixels. */
  const edge = (ramp: number) => {
    const data = new Uint8Array(16 * 16 * 3);

    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const t =
          ramp === 0
            ? x < 8
              ? 0
              : 1
            : Math.min(1, Math.max(0, (x - 8 + ramp / 2) / ramp));
        const value = Math.round(255 * t);

        data.fill(value, (y * 16 + x) * 3, (y * 16 + x) * 3 + 3);
      }
    }

    return { data, height: 16, width: 16 };
  };

  test('a hard edge has more hard steps than an anti-aliased one', () => {
    const hard = edgeStats(edge(0));
    const soft = edgeStats(edge(6));

    expect(hard.hardEdges).toBe(15);
    expect(soft.hardEdges).toBeLessThan(hard.hardEdges);
    expect(soft.meanStep).toBeGreaterThan(0);
  });
});
