// The eye under the water (T-184), after the stock fluid renderer:
// - `fluid::RunQuadTree` (`vendor/tge14/$HWNDPARENT/engine/terrain/fluidQuadTree.cc:165-184`): the surface height at the eye
//   is `surfaceZ + (sin(0.05 eyeX + t) + sin(0.05 eyeY + t)) * waveFactor`, and `EyeSubmerged` is "the eye is under it and the
//   fluid covers its x and y" (`IsFluidAtXY`);
// - `fluid::Render` (`fluidRender.cc:133`): `glCullFace(EyeSubmerged ? GL_BACK : GL_FRONT)`, so the surface shows its other
//   face from below; the environment map is the block's `envMapUnderTexture` (`:136`; world_1 sets none, `sky-water.md`);
// - `fluid::SetupVert` (`fluidQuadTree.cc:845-887`): within `m_Step[2]` of the eye a vertex is pulled to a quarter metre
//   below (eye above) or above (eye below) the eye when it would cross that height, fully within `m_Step[1]` and blended
//   between; high resolution blocks have `m_Step[1] = 8` and `m_Step[2] = 16` (`fluidSupport.cc:499-503`), and the block's
//   512-unit scale is a high resolution block (`water-depth.ts` `fluidRegion`);
// - `GameRenderFilters` (`game.cc:661-`, `USEOLDFILTERS 1`): a camera below a `WaterBlock` of a water liquid type draws a
//   full-screen quad of colour (0.2, 0.6, 0.6) at alpha 0.3, blended `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`. `HYPOTHESIS`
//   that the binary's filter equals stock: its `GameRenderFilters` is not recognised by Ghidra, and the constants'
//   byte pushes (`0x3e99999a`, `0x3f19999a`, `0x3e4ccccd`) are not found next to each other in `botzin.patch.exe`.
import { fluidRegion } from './water-depth.ts';
import { FLUID_SPACE_OFFSET } from './world-environment.ts';

/** `m_Step[1]` and `m_Step[2]` of a high resolution block (`fluidSupport.cc:501-502`). */
export const WARP_FULL = 8;
export const WARP_RANGE = 16;
/** How far from the eye a warped vertex is held (`fluidQuadTree.cc:856,871`). */
export const WARP_MARGIN = 0.25;
/** The wave's spatial frequency (`fluidQuadTree.cc:840`). */
export const WAVE_FREQUENCY = 0.05;
/** The filter colour and alpha (`game.cc:803`, `glColor4f(.2, .6, .6, .3)`). */
export const UNDERWATER_FILTER = [0.2, 0.6, 0.6, 0.3] as const;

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
  position,
  scale,
  waveFactor
}: {
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly waveFactor: number;
}) => {
  const region = fluidRegion(position, scale);

  return {
    /** The surface height at the eye (`sSurfaceAtEye`). */
    heightAt: (x: number, y: number, seconds: number) =>
      surfaceAtEye(x, y, seconds, region.surfaceZ, waveFactor),
    /** `EyeSubmerged` for an eye at Torque `(x, y, z)`. */
    submerged: (x: number, y: number, z: number, seconds: number) => {
      const fx = x + FLUID_SPACE_OFFSET;
      const fy = y + FLUID_SPACE_OFFSET;

      return (
        z < surfaceAtEye(x, y, seconds, region.surfaceZ, waveFactor) &&
        fx >= region.x0 &&
        fx < region.x0 + region.sizeX &&
        fy >= region.y0 &&
        fy < region.y0 + region.sizeY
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
  eyeAbove: boolean
) => {
  if (distance >= WARP_RANGE) {
    return z;
  }

  const warp = eyeAbove ? eyeZ - WARP_MARGIN : eyeZ + WARP_MARGIN;

  if (eyeAbove ? z <= warp : z >= warp) {
    return z;
  }

  if (distance < WARP_FULL) {
    return warp;
  }

  const factor = (WARP_RANGE - distance) / WARP_FULL;

  return warp * factor + z * (1 - factor);
};
