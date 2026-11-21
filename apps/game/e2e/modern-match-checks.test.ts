// spec: docs/specs/game/scenes/validation.md#the-match-harness-t-466
import { describe, expect, test } from 'bun:test';

import type { Image } from './map-capture.ts';

import {
  bestShift,
  boxDifference,
  brighterShare,
  brightIn,
  clampBox,
  countersDiffer,
  movingShare,
  ndcToPixel,
  ownedCounters,
  ratioCorrelation,
  ratioMap,
  ratioSpread
} from './modern-match-checks.ts';

/** A frame of one colour, 8-bit RGB as `decodePng` gives it. */
const flat = (
  width: number,
  height: number,
  rgb: readonly [number, number, number]
): Image => {
  const data = new Uint8Array(width * height * 3);

  for (let at = 0; at < data.length; at += 3) {
    data[at] = rgb[0];
    data[at + 1] = rgb[1];
    data[at + 2] = rgb[2];
  }

  return { data, height, width };
};

/** Paints a box of a frame. */
const paint = (
  image: Image,
  box: { x0: number; x1: number; y0: number; y1: number },
  rgb: readonly number[]
) => {
  for (let y = box.y0; y < box.y1; y += 1) {
    for (let x = box.x0; x < box.x1; x += 1) {
      const at = (y * image.width + x) * 3;

      image.data[at] = rgb[0] ?? 0;
      image.data[at + 1] = rgb[1] ?? 0;
      image.data[at + 2] = rgb[2] ?? 0;
    }
  }
};

describe('the match harness measures', () => {
  test('a box is clamped to the frame', () => {
    expect(
      clampBox({ x0: -5, x1: 50, y0: 3.5, y1: 9.2 }, { height: 8, width: 20 })
    ).toEqual({
      x0: 0,
      x1: 20,
      y0: 3,
      y1: 8
    });
  });

  test('device coordinates map to pixels with y down', () => {
    expect(ndcToPixel({ x: -1, y: 1 }, { height: 100, width: 200 })).toEqual({
      x: 0,
      y: 0
    });
    expect(ndcToPixel({ x: 0, y: 0 }, { height: 100, width: 200 })).toEqual({
      x: 100,
      y: 50
    });
  });

  test('a ghost left in a box is measured, and equal frames differ by nothing', () => {
    const clean = flat(40, 20, [90, 120, 60]);
    const ghost = flat(40, 20, [90, 120, 60]);
    const box = { x0: 0, x1: 20, y0: 0, y1: 20 };

    expect(boxDifference(clean, clean, box)).toEqual({
      above: 0,
      mean: 0,
      p99: 0,
      pixels: 400
    });
    paint(ghost, { x0: 5, x1: 15, y0: 5, y1: 15 }, [200, 40, 40]);

    const measured = boxDifference(clean, ghost, box);

    expect(measured.above).toBeCloseTo(0.25, 6);
    expect(measured.p99).toBe(110);
    // A ghost outside the box is not counted.
    expect(
      boxDifference(clean, ghost, { x0: 20, x1: 40, y0: 0, y1: 20 }).mean
    ).toBe(0);
  });

  test('the velocity view: still pixels read 128 and moving ones leave it', () => {
    const view = flat(10, 10, [128, 128, 128]);

    expect(movingShare(view, { x0: 0, x1: 10, y0: 0, y1: 10 })).toBe(0);
    paint(view, { x0: 0, x1: 5, y0: 0, y1: 10 }, [150, 128, 128]);
    expect(movingShare(view, { x0: 0, x1: 10, y0: 0, y1: 10 })).toBeCloseTo(
      0.5,
      6
    );
  });

  test('bright pixels are counted against the level', () => {
    const image = flat(10, 10, [20, 20, 20]);

    paint(image, { x0: 0, x1: 2, y0: 0, y1: 2 }, [255, 255, 255]);
    const bright = brightIn(image, { x0: 0, x1: 10, y0: 0, y1: 10 });

    expect(bright.count).toBe(4);
    expect(bright.peak).toBeCloseTo(255, 6);
  });

  test('volatile counters are dropped and differences named', () => {
    const owned = ownedCounters({
      'audio.emitters': 1,
      calls: 40,
      geometries: 9,
      'shadows.0.blur': 1,
      textures: 3
    });

    expect(owned).toEqual({ geometries: 9, textures: 3 });
    expect(
      countersDiffer(
        { geometries: 9, textures: 3 },
        { geometries: 10, textures: 3 }
      )
    ).toEqual(['geometries 9 -> 10']);
  });

  test('a glow is the share of pixels brighter than before by more than the level', () => {
    const before = flat(10, 10, [40, 40, 60]);
    const after = flat(10, 10, [40, 40, 60]);

    paint(after, { x0: 0, x1: 5, y0: 0, y1: 2 }, [140, 140, 200]);
    expect(
      brighterShare(before, after, { x0: 0, x1: 10, y0: 0, y1: 10 })
    ).toBeCloseTo(0.1, 6);
    expect(
      brighterShare(before, before, { x0: 0, x1: 10, y0: 0, y1: 10 })
    ).toBe(0);
  });
});

// T-450 final validator: the cloud-shadow drift and mask checks of `modern-match.ts --mode drift`.
describe('ratio maps and their shift', () => {
  /** A ground frame with a dark disc of radius `r` at (`cx`, `cy`) over a static checker. */
  const ground = (
    width: number,
    height: number,
    cx: number,
    cy: number,
    r: number,
    shade = 0.5
  ): Image => {
    const data = new Uint8Array(width * height * 3);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const base = ((x >> 2) + (y >> 2)) % 2 === 0 ? 200 : 180;
        const inside = (x - cx) ** 2 + (y - cy) ** 2 < r * r;
        const value = Math.round(base * (inside ? shade : 1));
        const at = (y * width + x) * 3;

        data[at] = value;
        data[at + 1] = value;
        data[at + 2] = value;
      }
    }

    return { data, height, width };
  };

  test('the checker cancels and the disc moves by the drawn shift', () => {
    const off = ground(160, 96, -1000, -1000, 1);
    const a = ratioMap(ground(160, 96, 60, 40, 20), off, 2);
    const b = ratioMap(ground(160, 96, 72, 34, 20), off, 2);
    const shift = bestShift(a, b, 10);

    expect(Math.abs(shift.x - 6)).toBeLessThan(0.6);
    expect(Math.abs(shift.y + 3)).toBeLessThan(0.6);
    expect(shift.error).toBeLessThan(shift.still);
    expect(ratioSpread(a)).toBeGreaterThan(0.05);
    expect(ratioSpread(off.data.length > 0 ? ratioMap(off, off, 2) : a)).toBe(
      0
    );
  });

  test('one mask correlates with itself, not with a moved one', () => {
    const off = ground(160, 96, -1000, -1000, 1);
    const a = ratioMap(ground(160, 96, 60, 40, 20), off, 2);
    const same = ratioMap(ground(160, 96, 60, 40, 20, 0.6), off, 2);
    const moved = ratioMap(ground(160, 96, 120, 60, 20), off, 2);

    expect(ratioCorrelation(a, same)).toBeGreaterThan(0.99);
    expect(ratioCorrelation(a, moved)).toBeLessThan(0.2);
  });
});
