// T-184: the eye under the water against `fluidQuadTree.cc:165-184` and `:845-887` and `game.cc:803`.
import { describe, expect, test } from 'bun:test';

import {
  createEyeTest,
  surfaceAtEye,
  UNDERWATER_FILTER,
  warpedHeight
} from './water-eye.ts';
import { WORLD_1_WATER } from './world-environment.ts';

const eye = createEyeTest({
  position: WORLD_1_WATER.position,
  scale: WORLD_1_WATER.scale,
  waveFactor: WORLD_1_WATER.waveMagnitude * 0.25
});
const SURFACE = -6.7925 + 50;

describe('EyeSubmerged', () => {
  test('the surface at the eye is the flat height plus the two sines times the wave factor', () => {
    expect(surfaceAtEye(0, -300, 0, SURFACE, 0.25)).toBeCloseTo(
      SURFACE + (Math.sin(1024 * 0.05) + Math.sin(724 * 0.05)) * 0.25,
      9
    );
  });

  test('under the wavy surface inside the footprint is submerged; over it or beside the block is not', () => {
    const top = eye.heightAt(0, -300, 3);

    expect(eye.submerged(0, -300, top - 0.01, 3)).toBe(true);
    expect(eye.submerged(0, -300, top + 0.01, 3)).toBe(false);
    expect(eye.submerged(0, -300, 20, 3)).toBe(true);
    expect(eye.submerged(-200, -300, 20, 3)).toBe(false);
    expect(eye.submerged(0, 0, 20, 3)).toBe(false);
  });
});

describe('the surface near the eye (SetupVert)', () => {
  test('beyond 16 units nothing moves', () => {
    expect(warpedHeight(43, 16, 40, true)).toBe(43);
  });

  test('an eye above the surface holds a vertex that would rise over it a quarter metre under the eye', () => {
    expect(warpedHeight(43, 4, 43.1, true)).toBeCloseTo(42.85, 9);
    // A vertex already lower than that stays.
    expect(warpedHeight(42, 4, 43.1, true)).toBe(42);
  });

  test('an eye below the surface holds a vertex that would sink under it a quarter metre over the eye', () => {
    expect(warpedHeight(43, 4, 42.5, false)).toBe(43);
    expect(warpedHeight(42.4, 4, 42.5, false)).toBeCloseTo(42.75, 9);
  });

  test('between 8 and 16 units the vertex blends by (16 - distance) / 8', () => {
    // Eye above at 43.1: warp 42.85; the vertex at 43.2; distance 12: factor 0.5.
    expect(warpedHeight(43.2, 12, 43.1, true)).toBeCloseTo(43.025, 9);
    expect(warpedHeight(43.2, 8, 43.1, true)).toBeCloseTo(42.85, 9);
    expect(warpedHeight(43.2, 16, 43.1, true)).toBe(43.2);
  });
});

describe('the camera filter', () => {
  test('is (0.2, 0.6, 0.6) at alpha 0.3', () => {
    expect([...UNDERWATER_FILTER]).toEqual([0.2, 0.6, 0.6, 0.3]);
  });
});
