// Unit tests for ground fog pure maths, terrain+water dry-margin packing, draw order and seamless noise (T-541).
// spec: docs/modern-rendering/fog.md#ground-fog
import { describe, expect, test } from 'bun:test';

import { buildTranslucentTree } from '../../../effects/translucent-order.ts';
import { TERRAIN_BLOCK_SQUARES } from '../../../world/world-environment.ts';
import {
  buildTerrainHeightDryField,
  DRY_SENTINEL,
  EMPTY_HEIGHT,
  generateSeamlessNoise,
  groundFogLevers,
  groundFogRenderOrder,
  groundFogThickness,
  landingBurstRadius,
  MAX_BRUSHES,
  MAX_BURSTS,
  MAX_DISTURBERS,
  snapGridCell
} from './ground-fog-params.ts';

describe('groundFogThickness', () => {
  test('ramps quadratically inside the fog slab and caps cleanly at the slab base', () => {
    // Looking straight down (descent = 1) through a 2 m slab (tBase = 2):
    // at rayLen = 1 m (halfway): 1*1*1 / 4 = 0.25; at rayLen = 2 m (base): 2*2*1 / 4 = 1.0; beyond base stays 1.0.
    expect(groundFogThickness(0, 1, 2)).toBe(0);
    expect(groundFogThickness(1, 1, 2)).toBeCloseTo(0.25, 6);
    expect(groundFogThickness(2, 1, 2)).toBeCloseTo(1, 6);
    expect(groundFogThickness(50, 1, 2)).toBeCloseTo(1, 6);
  });

  test('clamps grazing angles and negative rays safely', () => {
    expect(groundFogThickness(-3, 0.5, 1)).toBe(0);
    // Grazing ray (descent = 0 -> clamped to 0.18), slab = 1 -> tBase = 1/0.18, max thickness = 0.5 / 0.18
    expect(groundFogThickness(100, 0, 1)).toBeCloseTo(0.5 / 0.18, 6);
  });
});

describe('groundFogRenderOrder', () => {
  test('places dry-land fog after water when eye is above water and before water when submerged', () => {
    const swampWater = buildTranslucentTree([
      { area: 1024 * 1024, surfaceZ: 40.33 }
    ]);

    // Eye above water looking at dry-land fog (above water): draws after water (renderOrder 0)
    expect(groundFogRenderOrder(swampWater, 1, 55, 42)).toBe(3);
    // Eye submerged below water looking at dry-land fog (above water): draws before water
    expect(groundFogRenderOrder(swampWater, 1, 35, 42)).toBe(-1);
    // No water blocks: simple positive order
    expect(groundFogRenderOrder(undefined, 0, 55, 42)).toBe(1);
  });
});

describe('buildTerrainHeightDryField', () => {
  test('marks submerged terrain negative, dry land above water positive, and empty squares as empty', () => {
    const heights = new Uint16Array(
      TERRAIN_BLOCK_SQUARES * TERRAIN_BLOCK_SQUARES
    );
    // Fill everything at 45 m (45 * 32 = 1440)
    heights.fill(45 * 32);
    // Put square (100, 100) at 30 m (below swamp water surfaceZ = 40.33)
    heights[100 * TERRAIN_BLOCK_SQUARES + 100] = 30 * 32;

    const field = buildTerrainHeightDryField({
      // Empty run of length 1 at offset 10
      emptySquares: [(1 << 16) | 10],
      heights,
      origin: [-1024, -1024],
      squareSize: 8,
      waters: [{ position: [-336, -864, -59.6687], scale: [1024, 1024, 100] }]
    });

    // Empty square at index 10
    expect(field[10 * 2]).toBe(EMPTY_HEIGHT);
    expect(field[10 * 2 + 1]).toBe(-DRY_SENTINEL);

    // Submerged square (100, 100): torqueX = -1024 + 800 = -224, torqueY = -224 (inside swamp water)
    const subIdx = (100 * TERRAIN_BLOCK_SQUARES + 100) * 2;
    expect(field[subIdx]).toBeCloseTo(30, 3);
    expect(field[subIdx + 1]).toBeCloseTo(30 - 40.3313, 3);

    // Dry square (101, 100) inside water region: height 45 m -> margin +4.67 m
    const dryIdx = (100 * TERRAIN_BLOCK_SQUARES + 101) * 2;
    expect(field[dryIdx]).toBeCloseTo(45, 3);
    expect(field[dryIdx + 1]).toBeCloseTo(45 - 40.3313, 3);

    // Dry square (0, 0) outside water region: torque (-1024, -1024) -> DRY_SENTINEL
    expect(field[0]).toBeCloseTo(45, 3);
    expect(field[1]).toBe(DRY_SENTINEL);
  });
});

describe('snapGridCell & generateSeamlessNoise', () => {
  test('snaps coordinates to integer cells without drift', () => {
    expect(snapGridCell(10.4, 2)).toBe(5);
    expect(snapGridCell(-10.6, 2)).toBe(-5);
  });

  test('produces deterministic tileable noise in [0, 255]', () => {
    const a = generateSeamlessNoise(32);
    const b = generateSeamlessNoise(32);

    expect(a).toEqual(b);
    expect(a.length).toBe(32 * 32);

    let min = 255;
    let max = 0;

    for (const v of a) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(max).toBeGreaterThan(min + 40);
  });

  test('defines the groundFog lever group with presentation scope', () => {
    expect(groundFogLevers.defaults.enabled).toBe(true);
    expect(groundFogLevers.defaults.disturbance).toBe(true);
    expect(Object.keys(groundFogLevers.spec).length).toBeGreaterThan(10);
  });
});

describe('landingBurstRadius', () => {
  // spec: docs/modern-rendering/fog.md#ground-fog
  test('grows with the fall speed between its floor and its ceiling', () => {
    expect(landingBurstRadius(0)).toBe(1.6);
    expect(landingBurstRadius(5)).toBeCloseTo(2.5, 6);
    expect(landingBurstRadius(10)).toBeGreaterThan(landingBurstRadius(5));
    expect(landingBurstRadius(100)).toBe(4.5);
  });

  test('the brushes hold every mover and every burst', () => {
    expect(MAX_BRUSHES).toBe(MAX_DISTURBERS + MAX_BURSTS);
  });
});
