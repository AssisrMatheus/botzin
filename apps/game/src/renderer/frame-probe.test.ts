import { describe, expect, test } from 'bun:test';

import { LABEL_RGB, OBJECT_RGB, probeFrame } from './frame-probe.ts';

/** Builds a width x height RGBA frame of dark grey with painted rectangles. */
const frame = (
  width: number,
  height: number,
  rects: readonly [
    readonly [number, number, number],
    number,
    number,
    number,
    number
  ][]
) => {
  const pixels = new Uint8Array(width * height * 4).fill(30);

  for (const [rgb, x0, y0, x1, y1] of rects) {
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        pixels.set([...rgb, 255], (y * width + x) * 4);
      }
    }
  }

  return pixels;
};

describe('probeFrame', () => {
  test('finds each colour class with its centroid and size', () => {
    const probe = probeFrame(
      frame(40, 20, [
        [LABEL_RGB, 2, 2, 12, 6],
        [OBJECT_RGB, 20, 10, 24, 14]
      ]),
      40,
      20
    );

    expect(probe.label).toEqual({
      count: 40,
      height: 4,
      width: 10,
      x: 6.5,
      y: 3.5
    });
    expect(probe.object).toEqual({
      count: 16,
      height: 4,
      width: 4,
      x: 21.5,
      y: 11.5
    });
  });

  test('reports an absent class as empty with NaN centroids', () => {
    const probe = probeFrame(frame(8, 8, []), 8, 8);

    expect(probe.label.count).toBe(0);
    expect(probe.object.x).toBeNaN();
  });
});
