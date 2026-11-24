// T-457: the frame measures of the output and lens smoke on synthetic images whose answer is known.
// spec: docs/modern-rendering/lens-effects.md#oracle
import { describe, expect, test } from 'bun:test';

import type { Image } from './map-capture.ts';

import {
  bestScale,
  channelSplit,
  meanLuma,
  scaleRange,
  sharpness,
  smearShare
} from './modern-lens-frames.ts';

const WHOLE = { x0: 0, x1: 1, y0: 0, y1: 1 };

/** A grey checker of `cell` pixels, each channel from `paint(x, y)` (0 or 1 per cell). */
const image = (
  width: number,
  height: number,
  paint: (x: number, y: number, channel: number) => number
): Image => {
  const data = new Uint8Array(width * height * 3);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        data[(y * width + x) * 3 + channel] = paint(x, y, channel);
      }
    }
  }

  return { data, height, width };
};

/** An aperiodic pattern of 6-pixel blocks with hashed grey values, sampled at (x, y) scaled about the centre. */
const blocks = (x: number, y: number, scale = 1, width = 160, height = 90) => {
  const bx = Math.floor((width / 2 + (x - width / 2) * scale) / 6);
  const by = Math.floor((height / 2 + (y - height / 2) * scale) / 6);
  const hash =
    Math.imul((bx * 73_856_093) ^ (by * 19_349_663), 0x9e37_79b1) >>> 0;

  return 20 + (hash % 211);
};

describe('the lens frame measures', () => {
  test('sharpness: hard blocks are sharper than a flat field and than its box blur', () => {
    const hard = image(64, 64, (x, y) => blocks(x, y, 1, 64, 64));
    const flat = image(64, 64, () => 128);
    const soft = image(64, 64, (x, y) => {
      let sum = 0;

      for (let j = -3; j <= 3; j += 1) {
        for (let k = -3; k <= 3; k += 1) sum += blocks(x + k, y + j, 1, 64, 64);
      }

      return Math.round(sum / 49);
    });

    expect(sharpness(flat, WHOLE)).toBe(0);
    expect(sharpness(soft, WHOLE)).toBeLessThan(sharpness(hard, WHOLE) * 0.8);
  });

  test('channel split: blue drawn 4 pixels further out than red at the right edge reads +4', () => {
    const split = image(160, 90, (x, y, channel) =>
      channel === 2 ? blocks(x - 4, y) : channel === 0 ? blocks(x, y) : 128
    );
    const none = image(160, 90, (x, y) => blocks(x, y));
    const right = { x0: 0.8, x1: 0.95, y0: 0.45, y1: 0.55 };

    expect(channelSplit(split, right)).toBe(4);
    expect(channelSplit(none, right)).toBe(0);
  });

  test('best scale: a frame zoomed by 1/0.9 about its centre fits the reference at 0.9', () => {
    const reference = image(160, 90, (x, y) => blocks(x, y));
    const zoomed = image(160, 90, (x, y) => blocks(x, y, 0.9));

    const scale = bestScale(
      zoomed,
      reference,
      { x0: 0.2, x1: 0.8, y0: 0.2, y1: 0.8 },
      scaleRange(0.8, 1.1, 0.01)
    );

    // One grid step of tolerance: the measure samples the nearest pixel.
    expect(Math.abs(scale - 0.9)).toBeLessThanOrEqual(0.011);
  });

  test('smear share: a hard dark square is solid; the same square box-blurred along x is mostly partial', () => {
    /** A dark square on a grey field, optionally blurred over `width` pixels along x. */
    const square = (width: number) =>
      image(100, 60, (x, y) => {
        if (y < 20 || y >= 40) return 210;

        let sum = 0;

        for (let k = 0; k < width; k += 1)
          sum += x - k >= 40 && x - k < 60 ? 40 : 210;

        return Math.round(sum / width);
      });

    expect(smearShare(square(1), WHOLE)).toBe(0);
    expect(smearShare(square(16), WHOLE)).toBeGreaterThan(0.4);
  });

  test('mean luma of a region', () => {
    expect(
      meanLuma(
        image(10, 10, () => 100),
        WHOLE
      )
    ).toBeCloseTo(100, 5);
  });
});
