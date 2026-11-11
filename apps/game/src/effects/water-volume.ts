// Whether a point is in the water (T-150): `ShapeBase::pointInWater` (`vendor/tge14/$HWNDPARENT/engine/game/shapeBase.cc:2842`)
// asks every `WaterBlock` for `isPointSubmergedSimple` (`terrain/waterBlock.cc:949`): the point is at or below the block's
// surface height and `fluid::IsFluidAtXY` holds for its x and y shifted by 1024. The fluid's footprint is the region
// `fluid::SetInfo` makes of the block (`renderer/water-depth.ts` `fluidRegion`); `HYPOTHESIS` that every square of that
// region is fluid (the engine's quad tree marks a square empty only where the terrain's `emptySquares` say, and none lies
// under the block, `world-environment.ts`). The splash and the water explosion use it.
import { fluidRegion } from '../renderer/water-depth.ts';
import { FLUID_SPACE_OFFSET } from '../renderer/world-environment.ts';

/** The block's placement, as `WORLD_1_WATER` holds it. */
export type WaterPlacement = {
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
};

/** The test for one water block (`isPointSubmergedSimple`, `waterBlock.cc:949`). */
const blockVolume = ({ position, scale }: WaterPlacement) => {
  const region = fluidRegion(position, scale);

  /** `isPointSubmergedSimple` for a world point in Torque coordinates. */
  const contains = (x: number, y: number, z: number) => {
    if (z > region.surfaceZ) {
      return false;
    }

    const fx = x + FLUID_SPACE_OFFSET;
    const fy = y + FLUID_SPACE_OFFSET;

    return (
      fx >= region.x0 &&
      fx < region.x0 + region.sizeX &&
      fy >= region.y0 &&
      fy < region.y0 + region.sizeY
    );
  };

  /**
   * `WaterBlock::castRay` for a segment that crosses the surface plane: the crossing's x and y, written into `out`
   * (`waterBlock.cc:967`). Returns false when the segment does not cross, or crosses outside the footprint.
   */
  const surfaceCrossing = (
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    out: [number, number, number]
  ) => {
    const above = region.surfaceZ;

    if (
      (from[2] > above && to[2] > above) ||
      (from[2] < above && to[2] < above)
    ) {
      return false;
    }

    const t = (from[2] - above) / (from[2] - to[2]);
    const x = from[0] + (to[0] - from[0]) * t;
    const y = from[1] + (to[1] - from[1]) * t;

    out[0] = x;
    out[1] = y;
    out[2] = above;

    return contains(x, y, above);
  };

  return { contains, surfaceCrossing, surfaceZ: region.surfaceZ };
};

/**
 * Creates the test for a map's water: one block, or every `WaterBlock` of the mission (T-224). `ShapeBase::pointInWater`
 * asks every block (`shapeBase.cc:2842`), so a point is in water when any block holds it; a segment crosses the water at
 * the first block (in file order) it crosses the surface of. `surfaceZ` is the first block's, which the bots' water sounds
 * scale their depth by; no block means no water (`contains` is false, `surfaceZ` is `-Infinity`). `HYPOTHESIS`: the
 * per-block surface for several blocks at different heights (`world_4`) is T-226's.
 */
export const createWaterVolume = (
  blocks: readonly WaterPlacement[] | WaterPlacement
) => {
  const volumes = ('position' in blocks ? [blocks] : blocks).map((block) =>
    blockVolume(block)
  );

  // Plain loops: these run per projectile and per bot each frame, so they allocate no closure (`docs/best-practices/game-loop.md`).
  /** Whether any block holds the point. */
  const contains = (x: number, y: number, z: number) => {
    for (const volume of volumes) {
      if (volume.contains(x, y, z)) {
        return true;
      }
    }

    return false;
  };
  /** The first block's surface crossing of the segment, written into `out`. */
  const surfaceCrossing = (
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    out: [number, number, number]
  ) => {
    for (const volume of volumes) {
      if (volume.surfaceCrossing(from, to, out)) {
        return true;
      }
    }

    return false;
  };

  return {
    contains,
    surfaceCrossing,
    surfaceZ: volumes[0]?.surfaceZ ?? Number.NEGATIVE_INFINITY
  };
};

/** The test made by {@link createWaterVolume}. */
export type WaterVolume = ReturnType<typeof createWaterVolume>;
