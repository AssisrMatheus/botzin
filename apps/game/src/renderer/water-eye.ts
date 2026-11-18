import {
  FLUID_SPACE_OFFSET,
  WORLD_1_SQUARE_SIZE
} from '../render-kit/world/world-environment.ts';
// The eye under the water (T-184), after the stock fluid renderer:
// - `fluid::RunQuadTree` (`vendor/tge14/$HWNDPARENT/engine/terrain/fluidQuadTree.cc:165-184`): the surface height at the eye
//   is `surfaceZ + (sin(0.05 eyeX + t) + sin(0.05 eyeY + t)) * waveFactor`, and `EyeSubmerged` is "the eye is under it and the
//   fluid covers its x and y" (`IsFluidAtXY`);
// - `fluid::Render` (`fluidRender.cc:133`): `glCullFace(EyeSubmerged ? GL_BACK : GL_FRONT)`, so the surface shows its other
//   face from below; the environment map is the block's `envMapUnderTexture` (`:136`; world_1 sets none, `sky-water.md`);
// - `fluid::SetupVert` (`fluidQuadTree.cc:845-887`): within `m_Step[2]` of the eye a vertex is pulled to a quarter metre
//   below (eye above) or above (eye below) the eye when it would cross that height, fully within `m_Step[1]` and blended
//   between; Botzin's steps are twice and four times the terrain square size (`bin:0x60a682..0x60a6ca`);
// - `GameRenderFilters` is `bin:0x4841d0` (T-246; stock `game.cc:661-`, which draws (.2, .6, .6, .3) and, for lava, the
//   `gLavaFX` texture grid; the binary differs). Called once per frame from `GameTSCtrl::onRender` (`bin:0x48e83c`). A camera
//   below a `WaterBlock` whose liquid type is 0 to 3 (`bin:0x628c20`) calls `bin:0x513620` (a colour-taking `UnderLavaFX::render`)
//   with colour (0.2, 0.6, 0.6) (`[0x721f8c]` = 0.2f) and alpha 0.6 (`[0x71c604]` = 0.6f) (`bin:0x484819..0x48483a`); types 4 to 6
//   (`bin:0x40e3c7`) give (1, 0, 0) at 0.6 (`bin:0x484854..0x484873`). The routine draws one `GL_TRIANGLE_FAN` over the viewport,
//   `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`bin:0x5136d0..0x5136da`), depth mask off, when the block has no submerge
//   texture (none of the missions sets one). The blend runs on the 8-bit encoded framebuffer.
import { fluidRegion } from './water-depth.ts';

/** How far from the eye a warped vertex is held (`fluidQuadTree.cc:856,871`). */
export const WARP_MARGIN = 0.25;
/** The wave's spatial frequency (`fluidQuadTree.cc:840`). */
export const WAVE_FREQUENCY = 0.05;
/** The filter colour and alpha of an eye in water: `bin:0x484819..0x484837` pushes 0.2f, 0.6f, 0.6f, 0.6f (stock `game.cc:803` has alpha 0.3). */
export const UNDERWATER_FILTER = [0.2, 0.6, 0.6, 0.6] as const;
/** The filter colour and alpha of an eye in lava: `bin:0x484854..0x48486a` pushes 1, 0, 0 and `[0x71c604]` = 0.6f. */
export const LAVA_FILTER = [1, 0, 0, 0.6] as const;

/** A filter quad: colour channels 0..1 and alpha. */
export type FilterQuad = readonly [number, number, number, number];

/**
 * One filter quad over encoded 8-bit colour, as `glBlendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)` does on the framebuffer bytes
 * (`bin:0x5136d0`): `out = dst (1 - a) + colour 255 a`, per channel, unrounded. `out` is written and returned.
 */
export const applyFilter = (
  rgb: readonly [number, number, number],
  filter: FilterQuad,
  out: [number, number, number] = [0, 0, 0]
): [number, number, number] => {
  const alpha = filter[3];

  out[0] = rgb[0] * (1 - alpha) + filter[0] * 255 * alpha;
  out[1] = rgb[1] * (1 - alpha) + filter[1] * 255 * alpha;
  out[2] = rgb[2] * (1 - alpha) + filter[2] * 255 * alpha;

  return out;
};

/** The surface height under or over `(x, y)` (world, Torque axes) at `seconds`. */
export const surfaceAtEye = (
  x: number,
  y: number,
  seconds: number,
  surfaceZ: number,
  waveFactor: number
) =>
  surfaceZ +
  (Math.sin((x + FLUID_SPACE_OFFSET) * WAVE_FREQUENCY + seconds) +
    Math.sin((y + FLUID_SPACE_OFFSET) * WAVE_FREQUENCY + seconds)) *
    waveFactor;

/** Creates the eye test of one block. */
export const createEyeTest = ({
  accepts,
  position,
  scale,
  waveFactor
}: {
  /**
   * `IsFluidAtXY` of a fluid-space point (`water-mask.ts`); without it the block's rectangle stands in (the first version,
   * before the accept mask was ported).
   */
  readonly accepts?: (x: number, y: number) => boolean;
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly waveFactor: number;
}) => {
  const region = fluidRegion(position, scale);
  /** Whether the last {@link place}d eye is above the surface at its own x and y. */
  let above = false;

  return {
    /** Whether the eye {@link place} last tested is above the surface at its own x and y (`sSurfaceAtEye`). */
    eyeAbove: () => above,
    /** The surface height at the eye (`sSurfaceAtEye`). */
    heightAt: (x: number, y: number, seconds: number) =>
      surfaceAtEye(x, y, seconds, region.surfaceZ, waveFactor),
    /**
     * {@link submerged} and the above test for a scene-axes eye (`x`, `y` up, `z` is Torque `-y`) at `time.seconds`, read from
     * objects so no double is boxed for the call (T-340). The surface height is computed once: both tests evaluated it with
     * the same arguments, so the value is the same. Returns whether the eye is submerged.
     */
    place: (
      eye: { readonly x: number; readonly y: number; readonly z: number },
      time: { readonly seconds: number }
    ) => {
      const surface = surfaceAtEye(
        eye.x,
        -eye.z,
        time.seconds,
        region.surfaceZ,
        waveFactor
      );

      above = eye.y > surface;

      if (!(eye.y < surface)) {
        return false;
      }

      const fx = eye.x + FLUID_SPACE_OFFSET;
      const fy = -eye.z + FLUID_SPACE_OFFSET;

      return accepts === undefined
        ? fx >= region.x0 &&
            fx < region.x0 + region.sizeX &&
            fy >= region.y0 &&
            fy < region.y0 + region.sizeY
        : accepts(fx, fy);
    },
    /** `EyeSubmerged` for an eye at Torque `(x, y, z)`. */
    submerged: (x: number, y: number, z: number, seconds: number) => {
      const fx = x + FLUID_SPACE_OFFSET;
      const fy = y + FLUID_SPACE_OFFSET;

      return (
        z < surfaceAtEye(x, y, seconds, region.surfaceZ, waveFactor) &&
        (accepts === undefined
          ? fx >= region.x0 &&
            fx < region.x0 + region.sizeX &&
            fy >= region.y0 &&
            fy < region.y0 + region.sizeY
          : accepts(fx, fy))
      );
    }
  };
};

/**
 * `SetupVert`'s height of a vertex `distance` from the eye: `z` is the wave's height, `eyeZ` the eye's, `eyeAbove` whether
 * the eye is over the surface at its own x and y.
 */
export const warpedHeight = (
  z: number,
  distance: number,
  eyeZ: number,
  eyeAbove: boolean,
  squareSize = WORLD_1_SQUARE_SIZE
) => {
  // `bin:0x6296c0` passes the mission square size via `0x60a7d0` and `0x628d00` to `0x60a410`.
  // The resulting step[1] and step[2] (`0x60a6b6..0x60a6ca`) set the warp thresholds in `0x6050d0`.
  const full = squareSize * 2;
  const range = squareSize * 4;
  if (distance >= range) {
    return z;
  }

  const warp = eyeAbove ? eyeZ - WARP_MARGIN : eyeZ + WARP_MARGIN;

  if (eyeAbove ? z <= warp : z >= warp) {
    return z;
  }

  if (distance < full) {
    return warp;
  }

  const factor = (range - distance) / full;

  return warp * factor + z * (1 - factor);
};
