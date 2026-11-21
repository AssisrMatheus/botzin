// How far the min/max depth pyramid's chain goes (T-450 wave-B fix), shared by the GPU build (`depth-pyramid.ts`), the
// pyramid march (`reflections.ts`) and its CPU twin (`reflection-march.ts`). Pure: no three.js.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built

/**
 * The smallest level the pyramid builds, by its larger side (T-450 wave-B fix). Below it a level is a handful of texels
 * whose cell spans most of the screen, which a march gains nothing from, and each level is one compute dispatch: the
 * chain now stops at the last level whose larger side is at least this (8 at 1280x720: levels 0 to 7, not 0 to 10).
 */
export const PYRAMID_MIN_SIDE = 8;

/** How many levels the pyramid builds for a `width` x `height` depth: down to {@link PYRAMID_MIN_SIDE}, at least one. */
export const builtPyramidLevels = (width: number, height: number) => {
  const side = Math.max(1, width, height);

  return side < PYRAMID_MIN_SIDE
    ? 1
    : Math.floor(Math.log2(side / PYRAMID_MIN_SIDE)) + 1;
};
