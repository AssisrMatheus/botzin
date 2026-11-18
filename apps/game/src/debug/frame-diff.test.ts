import { describe, expect, test } from 'bun:test';

import { changedPixels } from './frame-diff.ts';

/** A solid RGBA frame. */
const solid = (width: number, height: number, value: number) =>
  new Uint8Array(width * height * 4).fill(value);

describe('changedPixels', () => {
  test('counts only the pixels that differ inside the window', () => {
    const before = solid(20, 20, 10);
    const after = solid(20, 20, 10);

    for (const [x, y] of [
      [5, 5],
      [6, 5],
      [15, 15]
    ] as const) {
      after.set([200, 200, 200, 255], (y * 20 + x) * 4);
    }

    expect(
      changedPixels(before, after, 20, { centreX: 6, centreY: 6, half: 3 })
    ).toBe(2);
    expect(
      changedPixels(before, after, 20, { centreX: 10, centreY: 10, half: 10 })
    ).toBe(3);
  });

  test('small rounding differences are not changes, and a window past the edge is clipped', () => {
    const before = solid(8, 8, 100);
    const after = solid(8, 8, 101);

    expect(
      changedPixels(before, after, 8, { centreX: 100, centreY: 100, half: 4 })
    ).toBe(0);
    expect(
      changedPixels(before, after, 8, { centreX: 0, centreY: 0, half: 2 })
    ).toBe(0);
  });
});
