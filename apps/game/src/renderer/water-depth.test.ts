import { describe, expect, test } from 'bun:test';

import {
  TERRAIN_BLOCK_SQUARES,
  WORLD_1_EMPTY_SQUARES,
  WORLD_1_WATER
} from '../render-kit/world/world-environment.ts';
import {
  buildDepthMaps,
  DEPTH_MAP_RESOLUTION,
  emptySquareMask,
  fluidRegion,
  terrainHeightAt
} from './water-depth.ts';

/** A heightfield with every grid point at one raw height. */
const flat = (raw: number) =>
  new Uint16Array(TERRAIN_BLOCK_SQUARES * TERRAIN_BLOCK_SQUARES).fill(raw);
const none = new Uint8Array(TERRAIN_BLOCK_SQUARES * TERRAIN_BLOCK_SQUARES);

describe('fluid region (fluid::SetInfo)', () => {
  test("world_1's river covers 512 by 512 from fluid-space (912, 432) in high-resolution mode", () => {
    const region = fluidRegion(WORLD_1_WATER.position, WORLD_1_WATER.scale);

    expect(region).toMatchObject({
      highResolution: true,
      sizeX: 512,
      sizeY: 512,
      squaresX: 64,
      squareX0: 114,
      squareY0: 54,
      x0: 912,
      y0: 432
    });
    // `mSurfaceZ = position.z + scale.z` (waterBlock.cc:121).
    expect(region.surfaceZ).toBeCloseTo(43.2075, 6);
  });
});

describe('terrain height (TerrainBlock::getHeight)', () => {
  test('a flat field has its height everywhere, and an empty square has none', () => {
    const heights = flat(32 * 10);

    expect(terrainHeightAt(heights, none, 100.3, 77.7)).toBeCloseTo(10, 9);

    const mask = emptySquareMask([(1 << 16) | (3 * 256 + 5)]);

    expect(
      terrainHeightAt(heights, mask, 5 * 8 + 1, 3 * 8 + 1)
    ).toBeUndefined();
    expect(terrainHeightAt(heights, mask, 6 * 8 + 1, 3 * 8 + 1)).toBeCloseTo(
      10,
      9
    );
  });

  test('a split-45 square interpolates on its own diagonal', () => {
    const heights = flat(0);

    // Square (0,0) is Split45: corners (0,0) = 0, (1,0) = 8, (0,1) = 0, (1,1) = 16 raw/32 units.
    heights[1] = 8 * 32;
    heights[256 + 1] = 16 * 32;

    // xp > yp: bottom half, z = bl + xp (br - bl) + yp (tr - br).
    expect(terrainHeightAt(heights, none, 0.75 * 8, 0.25 * 8)).toBeCloseTo(
      0.75 * 8 + 0.25 * (16 - 8),
      9
    );
  });

  test('the world_1 empty squares are not under the river', () => {
    const mask = emptySquareMask(WORLD_1_EMPTY_SQUARES);
    const region = fluidRegion(WORLD_1_WATER.position, WORLD_1_WATER.scale);
    let under = 0;

    for (
      let y = region.squareY0;
      y < region.squareY0 + region.squaresY;
      y += 1
    ) {
      for (
        let x = region.squareX0;
        x < region.squareX0 + region.squaresX;
        x += 1
      ) {
        under += mask[y * TERRAIN_BLOCK_SQUARES + x] ?? 0;
      }
    }

    expect(mask.reduce((sum, value) => sum + value, 0)).toBe(1 + 6 + 6 + 6);
    expect(under).toBe(0);
  });
});

describe('depth maps (GenerateDepthTextures)', () => {
  const params = {
    depthGradient: WORLD_1_WATER.depthGradient,
    maxAlpha: WORLD_1_WATER.maxAlpha,
    minAlpha: WORLD_1_WATER.minAlpha,
    position: WORLD_1_WATER.position,
    scale: WORLD_1_WATER.scale,
    shoreDepth: WORLD_1_WATER.shoreDepth
  };
  const level = WORLD_1_WATER.position[2] + WORLD_1_WATER.scale[2];

  /** Maps for a terrain flat `depth` below the water level. */
  const atDepth = (depth: number) =>
    buildDepthMaps(flat(Math.round((level - depth) * 32)), none, params);

  test('passes the terrain square size to the water grid (bin:0x6296c0, 0x60a7d0, 0x628d00, 0x60a410)', () => {
    expect(atDepth(10).squareSize).toBe(8);
    expect(buildDepthMaps(flat(0), none, params, 4).squareSize).toBe(4);
  });

  test('terrain above the water line gets min alpha, truncated to a byte (0.03 * 255 = 7)', () => {
    const maps = atDepth(-5);

    expect(maps.surface[0]).toBe(7);
    expect(maps.shore[0]).toBe(7);
    expect(maps.surface.length).toBe(DEPTH_MAP_RESOLUTION ** 2);
  });

  test('half the shore depth gives the linear mid alpha on both maps', () => {
    const maps = atDepth(10);
    const expected = Math.trunc((0.97 * 0.5 + 0.03) * 255);

    // Heights are quantised to 1/32, so allow one byte.
    expect(Math.abs((maps.surface[0] ?? 0) - expected)).toBeLessThanOrEqual(1);
    expect(Math.abs((maps.shore[0] ?? 0) - expected)).toBeLessThanOrEqual(1);
  });

  test('deep water is opaque on the surface map and clear on the shore map', () => {
    const deep = atDepth(40);
    const shoreEdge = atDepth(30);

    expect(deep.surface[0]).toBe(255);
    expect(deep.shore[0]).toBe(0);
    expect(shoreEdge.surface[0]).toBe(255);
    // At 1.5 shore depths: 1 - (0.97 * 0.5 + 0.03) = 0.485.
    expect(
      Math.abs((shoreEdge.shore[0] ?? 0) - Math.trunc(0.485 * 255))
    ).toBeLessThanOrEqual(1);
  });
});
