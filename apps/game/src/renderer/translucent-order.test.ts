// T-225: the translucent order of a world emitter against the water blocks, hand-worked from the stock BSP
// (`sceneState.cc` `buildTranslucentBSP`, `renderNode`) that Botzin's `insertRenderImage` (`bin:0x5deb40`) and
// `insertIntoNode` (`bin:0x5decc0`) share.
import { describe, expect, test } from 'bun:test';

import {
  buildTranslucentTree,
  closestOnAxis,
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
});

describe('the emitter box', () => {
  test('the closest point of a box to the eye clamps each axis (`<= min` takes min, `> max` takes max)', () => {
    expect(closestOnAxis(5, 0, 10)).toBe(5);
    expect(closestOnAxis(-3, 0, 10)).toBe(0);
    expect(closestOnAxis(12, 0, 10)).toBe(10);
    expect(closestOnAxis(0, 0, 10)).toBe(0);
  });
});
