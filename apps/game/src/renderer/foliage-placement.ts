// Historical T-097 reference used by its existing tests; the running app generates foliage in Rust/WASM (T-100).
// Where world_1's `fxFoliageReplicator` puts its billboards (T-097): a port of stock `fxFoliageReplicator::CreateFoliage`
// (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxFoliageReplicator.cc:439`) over `MRandomLCG` (`engine/math/mRandom.cc`).
// Pure: it takes the replicator's fields and a ground probe and returns the items. All arithmetic is single precision
// like the engine's `F32`, so the random sequence, and every decision that depends on it, follows the original's.

import { HEIGHT_SCALE } from '@botzin/terrain-view/terrain-mesh';

import type { WORLD_1_FOLIAGE } from '../render-kit/world/world-foliage.ts';

/** The 31-bit modulus of the engine's generator (`S32_MAX`). */
const MODULUS = 2_147_483_647;
const MULTIPLIER = 16_807;
/** `MRandomLCG::msQuotient` and `msRemainder` (`mRandom.cc:52`). */
const QUOTIENT = Math.floor(MODULUS / MULTIPLIER);
const REMAINDER = MODULUS % MULTIPLIER;
/** Samples per side of a terrain block (`TerrainBlock::BlockSize`). */
const BLOCK_SIZE = 256;
const DEGREES_TO_RADIANS = Math.PI / 180;
/** The upper bound of the flip draw (`randF(0, 1000) < 500`). */
const FLIP_RANGE = 1000;
const FLIP_THRESHOLD = 500;
const f32 = Math.fround;

/** Indicates that the replicator's fields cannot be placed as the engine would. */
export class FoliagePlacementError extends Error {
  readonly name = 'FoliagePlacementError';
}

/** `MRandomLCG` (`mRandom.cc:62`): Schrage's method for `seed * 16807 mod (2^31 - 1)`. */
export const createRandom = (seed: number) => {
  let state = seed | 0;

  /** `MRandomLCG::randI`: the next integer, 1 to 2^31 - 2. */
  const randI = () => {
    if (state <= QUOTIENT) {
      state = (state * MULTIPLIER) % MODULUS;
    } else {
      const high = Math.trunc(state / QUOTIENT);
      const low = state % QUOTIENT;
      const test = MULTIPLIER * low - REMAINDER * high;

      state = test > 0 ? test : test + MODULUS;
    }

    return state;
  };
  /** `MRandomGenerator::randF()`: 0 to 1 in single precision (`mRandom.h:36`). */
  const randF = () => f32(f32(randI()) * f32(1 / MODULUS));
  /** `MRandomGenerator::randF(i, n)`: `i + (n - i) * randF()` (`mRandom.h:48`). */
  const range = (low: number, high: number) =>
    f32(f32(low) + f32(f32(high - low) * randF()));

  return { randF, randI, range };
};

/** The replicator fields this placement reads: a subset of `WORLD_1_FOLIAGE`. */
export type FoliageFields = WidenFields<
  Pick<
    typeof WORLD_1_FOLIAGE,
    | 'allowedTerrainSlope'
    | 'allowOnInteriors'
    | 'allowOnStatics'
    | 'allowOnTerrain'
    | 'allowOnWater'
    | 'allowWaterSurface'
    | 'fixAspectRatio'
    | 'fixSizeToMax'
    | 'foliageCount'
    | 'foliageRetries'
    | 'innerRadiusX'
    | 'innerRadiusY'
    | 'maxHeight'
    | 'maxWidth'
    | 'minHeight'
    | 'minWidth'
    | 'offsetZ'
    | 'outerRadiusX'
    | 'outerRadiusY'
    | 'position'
    | 'randomFlip'
    | 'rotation'
    | 'seed'
  >
>;

/** One billboard: its foot, size, and whether its texture is mirrored. */
export type FoliageItem = {
  readonly flipped: boolean;
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
};

/** What a downward ray from above hits first: the surface type, its height and its normal's `z`. */
export type GroundHit = {
  readonly kind: 'static' | 'terrain' | 'water';
  readonly normalZ: number;
  readonly z: number;
};

/** Casts a vertical ray at `(x, y)` from above; with `skipWater` the water surface is not a candidate. */
export type GroundProbe = (
  x: number,
  y: number,
  skipWater: boolean
) => GroundHit | undefined;

/** A constant's type widened to what a replicator field can hold. */
type Widen<T> = T extends boolean
  ? boolean
  : T extends number
    ? number
    : T extends readonly [number, number, number]
      ? readonly [number, number, number]
      : T extends readonly [number, number, number, number]
        ? readonly [number, number, number, number]
        : T;

/** Maps every field of a record through `Widen`. */
type WidenFields<T> = { readonly [K in keyof T]: Widen<T[K]> };

/**
 * Places the replicator's billboards. Each tries up to `foliageRetries` random spots in the ring between the inner and
 * outer radii (an ellipse), casts a ray from 2000 above to 2000 below, and keeps the first spot whose hit type is
 * allowed and whose normal is not steeper than `allowedTerrainSlope`; an item that finds none is dropped.
 */
export const placeFoliage = (fields: FoliageFields, ground: GroundProbe) => {
  const [, , , angleDegrees] = fields.rotation;

  if (angleDegrees !== 0) {
    return new FoliagePlacementError('a rotated replicator is not supported');
  }

  if (
    !fields.allowOnTerrain &&
    !fields.allowOnInteriors &&
    !fields.allowOnStatics &&
    !fields.allowOnWater
  ) {
    return new FoliagePlacementError('every placement surface is disallowed');
  }

  const random = createRandom(fields.seed);
  const [originX, originY] = fields.position;
  const slopeLimit = f32(
    Math.sin(f32((90 - fields.allowedTerrainSlope) * DEGREES_TO_RADIANS))
  );
  const items: FoliageItem[] = [];

  for (let index = 0; index < fields.foliageCount; index += 1) {
    let retries = fields.foliageRetries;
    let hit: GroundHit | undefined;
    let x = 0;
    let y = 0;

    do {
      const hypX = random.range(fields.innerRadiusX, fields.outerRadiusX);
      const hypY = random.range(fields.innerRadiusY, fields.outerRadiusY);
      const angle = random.range(0, f32(Math.PI * 2));

      x = f32(originX + f32(hypX * f32(Math.cos(angle))));
      y = f32(originY + f32(hypY * f32(Math.sin(angle))));
      hit = ground(x, y, false);

      if (hit !== undefined) {
        const refused =
          (hit.kind === 'terrain' && !fields.allowOnTerrain) ||
          (hit.kind === 'static' && !fields.allowOnStatics) ||
          (hit.kind === 'water' && !fields.allowOnWater);

        if (refused) {
          hit = undefined;
        } else if (hit.kind === 'water' && !fields.allowWaterSurface) {
          // The terrain under the water is the hit, or the spot fails (`fxFoliageReplicator.cc:600`).
          hit = ground(x, y, true);
        }
      }

      if (hit !== undefined && hit.normalZ < slopeLimit) {
        hit = undefined;
      }
    } while (hit === undefined && (retries -= 1) > 0);

    if (hit === undefined) {
      continue;
    }

    const height = fields.fixSizeToMax
      ? fields.maxHeight
      : random.range(fields.minHeight, fields.maxHeight);
    const width = fields.fixAspectRatio
      ? height
      : fields.fixSizeToMax
        ? fields.maxWidth
        : random.range(fields.minWidth, fields.maxWidth);
    const flipped = fields.randomFlip
      ? random.range(0, FLIP_RANGE) >= FLIP_THRESHOLD
      : false;

    items.push({
      flipped,
      height,
      width,
      x,
      y,
      z: f32(hit.z + fields.offsetZ)
    });
  }

  return items;
};

/** The terrain block's placement and heights, as `TerrainData` holds them. */
export type TerrainGround = {
  /** Raw 11.5 fixed-point heights, 256 by 256, row-major (`TerrainData.heights`). */
  readonly heights: Uint16Array;
  /** The block's south-west corner in world x and y (`maps.<id>.terrain.position`). */
  readonly origin: readonly [number, number];
  readonly squareSize: number;
  /** The mission's water blocks, which the replicator's ray meets (`WaterBlock::castRay`); none on a map without water. */
  readonly water?: readonly WaterSurface[];
};

/** A water block as the replicator's ray meets it: the surface plane inside the block's rectangle (T-236). */
export type WaterSurface = {
  /** The high corner in world x and y (exclusive). */
  readonly max: readonly [number, number];
  /** The low corner in world x and y. */
  readonly min: readonly [number, number];
  /** `position.z + scale.z` (`waterBlock.cc:123`). */
  readonly surface: number;
};

/** The terrain surface under `(x, y)`: height and normal `z`, from the two-triangle split of the square. */
export const terrainAt = (terrain: TerrainGround, x: number, y: number) => {
  const gridX = (x - terrain.origin[0]) / terrain.squareSize;
  const gridY = (y - terrain.origin[1]) / terrain.squareSize;
  const squareX = Math.floor(gridX);
  const squareY = Math.floor(gridY);
  const fx = gridX - squareX;
  const fy = gridY - squareY;

  /** The height of a grid corner; the field is periodic (`& BlockMask`). */
  const corner = (cx: number, cy: number) =>
    (terrain.heights[
      (((cy % BLOCK_SIZE) + BLOCK_SIZE) % BLOCK_SIZE) * BLOCK_SIZE +
        (((cx % BLOCK_SIZE) + BLOCK_SIZE) % BLOCK_SIZE)
    ] ?? 0) * HEIGHT_SCALE;
  const h00 = corner(squareX, squareY);
  const h10 = corner(squareX + 1, squareY);
  const h01 = corner(squareX, squareY + 1);
  const h11 = corner(squareX + 1, squareY + 1);
  // A square with `(x ^ y) & 1 == 0` is cut from its (x, y) corner to (x + 1, y + 1); any other from (x + 1, y) to
  // (x, y + 1) (`terrData.cc:1552`, `docs/research/physics.md` "Triangle split").
  const split45 = ((squareX ^ squareY) & 1) === 0;
  let z: number;
  let slopeX: number;
  let slopeY: number;

  if (split45) {
    if (fx >= fy) {
      slopeX = h10 - h00;
      slopeY = h11 - h10;
    } else {
      slopeX = h11 - h01;
      slopeY = h01 - h00;
    }

    z = h00 + slopeX * fx + slopeY * fy;
  } else if (fx + fy <= 1) {
    slopeX = h10 - h00;
    slopeY = h01 - h00;
    z = h00 + slopeX * fx + slopeY * fy;
  } else {
    // The triangle (1, 1), (1, 0), (0, 1): the height rises from the far corner along both edges.
    const along = h01 - h11;
    const across = h10 - h11;

    z = h11 + along * (1 - fx) + across * (1 - fy);
    slopeX = -along;
    slopeY = -across;
  }

  const dzdx = slopeX / terrain.squareSize;
  const dzdy = slopeY / terrain.squareSize;

  return { normalZ: 1 / Math.hypot(dzdx, dzdy, 1), z };
};
