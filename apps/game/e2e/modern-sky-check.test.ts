// spec: docs/modern-rendering/clouds.md#oracle-additions
import { describe, expect, test } from 'bun:test';

import type { Image } from './map-capture.ts';

import {
  bandColour,
  bandRows,
  changedShare,
  cloudRedOverBlue,
  shadowRatios,
  toneDisplay
} from './modern-sky-check.ts';

/** A `width` x `height` image filled by `paint(x, y)`. */
const image = (
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly number[]
): Image => {
  const data = new Uint8Array(width * height * 3);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r = 0, g = 0, b = 0] = paint(x, y);

      data.set([r, g, b], (y * width + x) * 3);
    }
  }

  return { data, height, width };
};

describe('the sky frame checks (T-460)', () => {
  const sky = image(10, 10, () => [80, 110, 180]);
  const clouds = image(10, 10, (x) =>
    x < 3 ? [230, 230, 230] : [80, 110, 180]
  );

  test('the cover share counts the pixels the clouds changed', () => {
    expect(changedShare(clouds, sky)).toBeCloseTo(0.3, 12);
    expect(changedShare(sky, sky)).toBe(0);
  });

  test('a shadowed half of the ground gives its ratio and share', () => {
    const lit = image(10, 10, () => [120, 120, 100]);
    const shaded = image(10, 10, (x) =>
      x < 5 ? [60, 60, 50] : [120, 120, 100]
    );
    const ratios = shadowRatios([[shaded, lit]]);

    expect(ratios.p5).toBeCloseTo(0.5, 2);
    expect(ratios.shadowed).toBe(0.5);
  });

  // T-460 fix: the check pools its ground patches, so one clear patch beside a shadowed one gives the mean share.
  test('pooled patches give the share over all of them', () => {
    const lit = image(10, 10, () => [120, 120, 100]);
    const shaded = image(10, 10, (x) =>
      x < 5 ? [60, 60, 50] : [120, 120, 100]
    );

    expect(
      shadowRatios([
        [shaded, lit],
        [lit, lit]
      ]).shadowed
    ).toBe(0.25);
  });

  // T-460 fix: the dusk region is every cloud pixel, so a warm, dim cloud base counts as much as a white top.
  test('red over blue weighs every cloud pixel', () => {
    const background = image(4, 1, () => [80, 110, 180]);
    const mixed = image(4, 1, (x) =>
      x < 2 ? [250, 250, 250] : [200, 120, 100]
    );

    expect(cloudRedOverBlue(mixed, background)).toBeCloseTo(
      (250 * 2 + 200 * 2) / (250 * 2 + 100 * 2),
      12
    );
  });

  test('band colour, red over blue, and the band rows of a level horizon', () => {
    expect(bandColour(sky, 0, 10)).toEqual([80, 110, 180]);
    expect(cloudRedOverBlue(clouds, sky)).toBe(1);

    const [top, bottom] = bandRows(1440, 58.7, 0, 1, 4);

    expect(bottom).toBeLessThan(720);
    expect(top).toBeLessThan(bottom);
  });

  test('the Modern output curve maps black to black, keeps order and stays in 8 bits', () => {
    expect(toneDisplay(0)).toBe(0);
    expect(toneDisplay(0.5)).toBeLessThan(toneDisplay(0.82));
    expect(toneDisplay(1)).toBeLessThanOrEqual(255);
  });
});
