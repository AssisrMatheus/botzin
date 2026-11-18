import { describe, expect, test } from 'bun:test';

import { WORLD_1_FOLIAGE } from '../render-kit/world/world-foliage.ts';
import {
  createRandom,
  type FoliageFields,
  FoliagePlacementError,
  type GroundProbe,
  placeFoliage,
  terrainAt
} from './foliage-placement.ts';

describe('MRandomLCG (mRandom.cc)', () => {
  test('it is the minimal standard generator: seed 1 gives 16807, 282475249, 1622650073, 984943658, 1144108930', () => {
    const random = createRandom(1);

    expect([1, 2, 3, 4, 5].map(() => random.randI())).toEqual([
      16807, 282475249, 1622650073, 984943658, 1144108930
    ]);
  });

  test('the 10000th value from seed 1 is 1043618065 (Park and Miller)', () => {
    const random = createRandom(1);
    let value = 0;

    for (let index = 0; index < 10000; index += 1) {
      value = random.randI();
    }

    expect(value).toBe(1043618065);
  });

  test('randF stays inside [0, 1) and range is i + (n - i) * randF', () => {
    const random = createRandom(WORLD_1_FOLIAGE.seed);

    for (let index = 0; index < 1000; index += 1) {
      const value = random.range(3, 5);

      expect(value).toBeGreaterThanOrEqual(3);
      expect(value).toBeLessThanOrEqual(5);
    }
  });
});

/** Squares 8 m wide, flat at `height` raw units. */
const flat = (height: number) => ({
  heights: new Uint16Array(256 * 256).fill(height),
  origin: [-1024, -1024] as const,
  squareSize: 8
});

describe('terrain surface under a point (terrData.cc:1552 split)', () => {
  test('a flat block is level with an upward normal', () => {
    const at = terrainAt(flat(3200), 0, 0);

    expect(at.z).toBeCloseTo(100, 6);
    expect(at.normalZ).toBeCloseTo(1, 6);
  });

  test('the two diagonals interpolate differently across one square', () => {
    const heights = new Uint16Array(256 * 256);
    // Raw 32 per metre: the corner (x=1, y=1) of square (0, 0) is 8 m up and every other corner is 0.
    heights[256 + 1] = 256;
    const terrain = { heights, origin: [0, 0] as const, squareSize: 8 };
    // Square (0, 0) is Split45: cut from (0, 0) to (1, 1); the centre lies on the cut, halfway up.
    expect(terrainAt(terrain, 4, 4).z).toBeCloseTo(4, 6);
    // Square (1, 0) is not Split45: cut from (2, 0) to (1, 1); the corner at (1, 1) is up, so the cut midpoint (12, 4)
    // is halfway between 8 and 0.
    expect(terrainAt(terrain, 12, 4).z).toBeCloseTo(4, 6);
    // Near triangle (1, 0), (2, 0), (1, 1): the height is 8 * fy.
    expect(terrainAt(terrain, 12, 2).z).toBeCloseTo(2, 6);
    // Far triangle (2, 1), (2, 0), (1, 1): the height is 8 * (1 - fx), whatever fy.
    expect(terrainAt(terrain, 12, 6).z).toBeCloseTo(4, 6);
  });
});

/** The world_1 replicator fields with some overridden. */
const fields = (overrides: Partial<FoliageFields> = {}) =>
  ({ ...WORLD_1_FOLIAGE, ...overrides }) satisfies FoliageFields;

describe('CreateFoliage (fxFoliageReplicator.cc:439)', () => {
  const terrain = flat(2400);
  /** A probe that always hits the flat terrain. */
  const probe: GroundProbe = (x, y) => ({
    kind: 'terrain',
    ...terrainAt(terrain, x, y)
  });

  test('800 items on open terrain: all inside the ellipse, sized by the datablock, deterministic', () => {
    const items = placeFoliage(fields(), probe);

    expect(items).not.toBeInstanceOf(Error);

    if (items instanceof Error) {
      return;
    }

    expect(items).toHaveLength(800);

    for (const item of items) {
      expect(
        Math.hypot(item.x + 41.8608, item.y + 282.535)
      ).toBeLessThanOrEqual(150.01);
      expect(item.z).toBeCloseTo(75, 3);
      expect(item.height).toBeGreaterThanOrEqual(0.4);
      expect(item.height).toBeLessThanOrEqual(2);
      // `FixAspectRatio` locks the width to the height.
      expect(item.width).toBe(item.height);
    }

    expect(items.filter((item) => item.flipped).length).toBeGreaterThan(300);
    expect(placeFoliage(fields(), probe)).toEqual(items);
  });

  test('a surface that is not allowed is retried and, after the retry budget, the item is dropped', () => {
    /** A probe whose first hit is water, with nothing below it. */
    const water: GroundProbe = (x, y, skipWater) =>
      skipWater
        ? undefined
        : { kind: 'water', normalZ: 1, z: terrainAt(terrain, x, y).z };

    expect(placeFoliage(fields(), water)).toEqual([]);
  });

  test('half water, half land: items land only on the land half and use the retries', () => {
    /** A probe with water west of the centre and terrain east of it. */
    const half: GroundProbe = (x, y) =>
      x < -41.8608
        ? { kind: 'water', normalZ: 1, z: 80 }
        : { kind: 'terrain', ...terrainAt(terrain, x, y) };
    const items = placeFoliage(fields(), half);

    expect(items).not.toBeInstanceOf(Error);

    if (items instanceof Error) {
      return;
    }

    expect(items).toHaveLength(800);
    expect(items.every((item) => item.x >= -41.8608)).toBe(true);
  });

  test('water with AllowOnWater but not the surface places the item on the ground below it', () => {
    /** A probe whose water hides terrain at 75 m. */
    const covered: GroundProbe = (x, y, skipWater) =>
      skipWater
        ? { kind: 'terrain', ...terrainAt(terrain, x, y) }
        : { kind: 'water', normalZ: 1, z: 90 };
    const items = placeFoliage(fields({ allowOnWater: true }), covered);

    expect(items).not.toBeInstanceOf(Error);

    if (!(items instanceof Error)) {
      expect(items.every((item) => Math.abs(item.z - 75) < 1e-3)).toBe(true);
    }
  });

  test('a surface steeper than the allowed slope is refused', () => {
    /** A probe whose surface is nearly vertical. */
    const steep: GroundProbe = () => ({ kind: 'terrain', normalZ: 0.2, z: 1 });

    expect(placeFoliage(fields({ allowedTerrainSlope: 45 }), steep)).toEqual(
      []
    );
    expect(
      (placeFoliage(fields({ allowedTerrainSlope: 90 }), steep) as unknown[])
        .length
    ).toBe(800);
  });

  test('every surface disallowed, and a rotated replicator, are refused', () => {
    expect(
      placeFoliage(
        fields({ allowOnStatics: false, allowOnTerrain: false }),
        probe
      )
    ).toBeInstanceOf(FoliagePlacementError);
    expect(
      placeFoliage(fields({ rotation: [0, 0, 1, 30] }), probe)
    ).toBeInstanceOf(FoliagePlacementError);
  });
});
