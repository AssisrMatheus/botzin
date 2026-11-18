// T-225: the translucent order of a world emitter against the water blocks, hand-worked from the stock BSP
// (`sceneState.cc` `buildTranslucentBSP`, `renderNode`) that Botzin's `insertRenderImage` (`bin:0x5deb40`) and
// `insertIntoNode` (`bin:0x5decc0`) share.
import { describe, expect, test } from 'bun:test';

import {
  buildTranslucentTree,
  closestOnAxis,
  waterRank,
  watersBefore
} from './translucent-order.ts';

/** The swamp's `swamp_water` (`swamp.mis`: position z -59.6687, scale z 100): surface 40.3313. */
const SWAMP = [{ area: 1024 * 1024, surfaceZ: -59.6687 + 100 }];

describe('one water block', () => {
  const tree = buildTranslucentTree(SWAMP);

  test('an emitter below the surface is drawn before the water while the eye is above it', () => {
    // `renderNode`: the eye is in front, so the back side first, then the water image.
    expect(watersBefore(tree, 1, 60, 5)).toBe(0);
    expect(watersBefore(tree, 1, 60, 5)).toBe(0);
  });

  test('an emitter above the surface is drawn after the water while the eye is above it', () => {
    expect(watersBefore(tree, 1, 60, 80)).toBe(1);
  });

  test('the eye below the surface reverses both', () => {
    expect(watersBefore(tree, 1, 0, 5)).toBe(1);
    expect(watersBefore(tree, 1, 0, 80)).toBe(0);
  });

  test('a point exactly at the surface is in front (d >= 0)', () => {
    expect(watersBefore(tree, 1, 60, SWAMP[0]?.surfaceZ ?? 0)).toBe(1);
  });

  test('no water: nothing before', () => {
    expect(watersBefore(buildTranslucentTree([]), 0, 60, 5)).toBe(0);
  });
});

describe('two water blocks (world_4: Magma_1 and Magma_2)', () => {
  // `world_4.mis`: Magma_1 at z 90, scale 2048 x 2048 x 102 (surface 192); Magma_2 at z 221.504, 128 x 128 x 40 (261.504).
  const planes = [
    { area: 128 * 128, surfaceZ: 261.504 },
    { area: 2048 * 2048, surfaceZ: 192 }
  ];
  const tree = buildTranslucentTree(planes);

  test('the larger polygon is the root whatever the file order', () => {
    // The small block lies above the root's plane, so it is in front of it.
    expect(tree?.plane.surfaceZ).toBe(192);
    expect(tree?.front?.plane.surfaceZ).toBe(261.504);
    expect(tree?.back).toBeUndefined();
  });

  test('an eye above both draws the back of the root, the root, then the small block', () => {
    // Eye 300: a point at 100 (behind the root) is first; a point at 200 (between) follows the root, before the small block;
    // a point at 280 follows both.
    expect(watersBefore(tree, 2, 300, 100)).toBe(0);
    expect(watersBefore(tree, 2, 300, 200)).toBe(1);
    expect(watersBefore(tree, 2, 300, 280)).toBe(2);
  });

  test('an eye between the two draws the small block first on the front side', () => {
    // Eye 220 is in front of the root and behind the small block: root.back, root, then (small block's side the eye is not
    // on: its front), the small block, then its back.
    expect(watersBefore(tree, 2, 220, 100)).toBe(0);
    expect(watersBefore(tree, 2, 220, 280)).toBe(1);
    expect(watersBefore(tree, 2, 220, 200)).toBe(2);
  });
  // `renderNode` `bin:0x5dfc60`, `buildTranslucentBSP` `bin:0x5defe0`: the nodes of `world_4.mis`. The volcano node (z 259.195) has
  // a box z of 0 to 259.195, so its reference z is the eye height clamped to that (`setImageRefPoint`, `bin:0x5dd900`).
  /** The volcano node's reference z for an eye height. */
  const volcano = (eyeZ: number) => closestOnAxis(eyeZ, 0, 259.195);
  // Each `MagmaSmoke` node is at most z 90.582: behind both blocks for any eye.
  /** A MagmaSmoke node's reference z for an eye height. */
  const smoke = (eyeZ: number) => closestOnAxis(eyeZ, 0, 90.582);

  test('the volcano node is between the two blocks only while the eye is above the small one (z 261.504)', () => {
    expect(watersBefore(tree, 2, 300, volcano(300))).toBe(1);
    expect(watersBefore(tree, 2, 261.6, volcano(261.6))).toBe(1);
    expect(watersBefore(tree, 2, 261.5, volcano(261.5))).toBe(2);
    expect(watersBefore(tree, 2, 220, volcano(220))).toBe(2);
    expect(watersBefore(tree, 2, 150, volcano(150))).toBe(2);
  });

  test('the MagmaSmoke nodes are before both blocks with the eye over the big one, after both below it', () => {
    expect(watersBefore(tree, 2, 300, smoke(300))).toBe(0);
    expect(watersBefore(tree, 2, 192, smoke(192))).toBe(0);
    expect(watersBefore(tree, 2, 191.9, smoke(191.9))).toBe(2);
    expect(watersBefore(tree, 2, 50, smoke(50))).toBe(2);
  });
});

describe('the water images in `renderNode` order (world_4)', () => {
  const small = { area: 128 * 128, surfaceZ: 261.504 };
  const big = { area: 2048 * 2048, surfaceZ: 192 };
  const tree = buildTranslucentTree([small, big]);

  test('eye above both: Magma_1 then Magma_2; between: the same; below: Magma_2 then Magma_1', () => {
    expect([waterRank(tree, 300, big), waterRank(tree, 300, small)]).toEqual([
      0, 1
    ]);
    expect([waterRank(tree, 220, big), waterRank(tree, 220, small)]).toEqual([
      0, 1
    ]);
    expect([waterRank(tree, 100, big), waterRank(tree, 100, small)]).toEqual([
      1, 0
    ]);
  });

  test('an emitter with `before` images ahead of it sits between rank before-1 and rank before', () => {
    // The volcano node at eye 300: one image (Magma_1) ahead, so between Magma_1 (rank 0) and Magma_2 (rank 1).
    const eye = 300;
    const before = watersBefore(tree, 2, eye, closestOnAxis(eye, 0, 259.195));

    expect(before).toBe(1);
    expect(waterRank(tree, eye, big)).toBeLessThan(before);
    expect(waterRank(tree, eye, small)).toBeGreaterThanOrEqual(before);
  });
});

describe('the emitter box', () => {
  test('the closest point of a box to the eye clamps each axis (`<= min` takes min, `> max` takes max)', () => {
    expect(closestOnAxis(5, 0, 10)).toBe(5);
    expect(closestOnAxis(-3, 0, 10)).toBe(0);
    expect(closestOnAxis(12, 0, 10)).toBe(10);
    expect(closestOnAxis(0, 0, 10)).toBe(0);
  });
});
