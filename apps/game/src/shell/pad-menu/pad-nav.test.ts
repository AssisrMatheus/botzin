// spec: docs/specs/ui/gamepad.md#spatial-navigation
// Design section 7, check 6: the fixture where the cone and the alignment term decide (B down picks D, not the nearer C).
import { describe, expect, test } from 'bun:test';

import {
  NAV_DOWN,
  NAV_LEFT,
  NAV_RIGHT,
  NAV_UP,
  pickFocus,
  topLeft
} from './pad-nav.ts';

/** `x, y, width, height` per control, as the design writes them. */
const FIXTURE = [
  [0, 0, 100, 20], // A
  [120, 0, 100, 20], // B
  [0, 40, 100, 20], // C
  [130, 44, 60, 20], // D
  [300, 200, 50, 20] // E
] as const;

/** The fixture as the engine reads it: `left, top, right, bottom`. */
const rects = new Float32Array(FIXTURE.length * 4);
for (const [index, [x, y, w, h]] of FIXTURE.entries())
  rects.set([x, y, x + w, y + h], index * 4);

const [A, B, C, D, E] = [0, 1, 2, 3, 4];

describe('pickFocus', () => {
  test('A right gives B (score 12 against 102 for D and 740 for E)', () => {
    expect(pickFocus(rects, 5, A, NAV_RIGHT)).toBe(B);
  });

  test('A down gives C (12 against 114 for D)', () => {
    expect(pickFocus(rects, 5, A, NAV_DOWN)).toBe(C);
  });

  test('B down gives D (16 against 80), though C is nearer by edge', () => {
    expect(pickFocus(rects, 5, B, NAV_DOWN)).toBe(D);
  });

  test('alignment alone decides: a fully aligned control 5 px further wins over a nearer one barely overlapping', () => {
    // Both overlap the origin on the cross axis (no ortho gap), so only `main` and `align` differ: P is 20 px below
    // with 10% overlap (20 - 8 x 0.1 = 19.2), Q 25 px below fully aligned (25 - 8 x 1 = 17). Without the alignment
    // term P would win (20 against 25).
    const aligned = new Float32Array([
      0, 0, 100, 20, 90, 40, 190, 60, 0, 45, 100, 65
    ]);
    expect(pickFocus(aligned, 3, 0, NAV_DOWN)).toBe(2);
  });

  test('C up gives A; D right gives E; E right gives nothing (no wrap)', () => {
    expect(pickFocus(rects, 5, C, NAV_UP)).toBe(A);
    expect(pickFocus(rects, 5, D, NAV_RIGHT)).toBe(E);
    expect(pickFocus(rects, 5, E, NAV_RIGHT)).toBe(-1);
  });

  test('left mirrors right; nothing lies above the top row', () => {
    expect(pickFocus(rects, 5, B, NAV_LEFT)).toBe(A);
    expect(pickFocus(rects, 5, A, NAV_UP)).toBe(-1);
    expect(pickFocus(rects, 5, A, NAV_LEFT)).toBe(-1);
  });

  test('a candidate outside the 63 degree cone is skipped', () => {
    // From A, a control far below and only slightly right is not "right" of A.
    const cone = new Float32Array([0, 0, 100, 20, 110, 400, 160, 420]);
    expect(pickFocus(cone, 2, 0, NAV_RIGHT)).toBe(-1);
    expect(pickFocus(cone, 2, 0, NAV_DOWN)).toBe(1);
  });

  test('equal scores go to the nearer centre, then to DOM order', () => {
    // Two twins below A at the same distance: the first in DOM order wins.
    const twins = new Float32Array([
      50, 0, 150, 20, 0, 40, 100, 60, 100, 40, 200, 60
    ]);
    expect(pickFocus(twins, 3, 0, NAV_DOWN)).toBe(1);
  });

  test('an origin outside the list moves nowhere', () => {
    expect(pickFocus(rects, 5, -1, NAV_DOWN)).toBe(-1);
    expect(pickFocus(rects, 5, 5, NAV_DOWN)).toBe(-1);
  });
});

describe('topLeft', () => {
  test('the first row wins, then the leftmost control in it', () => {
    expect(topLeft(rects, 5)).toBe(A);
    const row = new Float32Array([200, 10, 250, 30, 10, 12, 60, 32]);
    expect(topLeft(row, 2)).toBe(1);
    expect(topLeft(rects, 0)).toBe(-1);
  });
});
