// The water block's depth maps (T-087): the alpha textures `WaterBlock::GenerateDepthTextures` builds from the
// terrain under the block (`vendor/tge14/$HWNDPARENT/engine/terrain/waterBlock.cc:162-337`), plus the fluid region
// `fluid::SetInfo` derives (`fluidSupport.cc:365`). Pure functions over the raw heightfield, no three.js.
import {
  FLUID_SPACE_OFFSET,
  TERRAIN_BLOCK_SQUARES,
  WORLD_1_SQUARE_SIZE
} from '../render-kit/world/world-environment.ts';

/** `WaterBlock::eDepthMapResolution` (`waterBlock.h:61`): both depth maps are this many texels square. */
export const DEPTH_MAP_RESOLUTION = 512;

/** Raw heights are 11.5 fixed point (`fixedToFloat`, `terrData.h`). */
const HEIGHT_SCALE = 0.03125;
const BLOCK_MASK = TERRAIN_BLOCK_SQUARES - 1;

/** The water parameters the depth maps read. */
export type DepthParams = {
  readonly depthGradient: number;
  readonly maxAlpha: number;
  readonly minAlpha: number;
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly shoreDepth: number;
};

/** What `fluid::SetInfo` makes of the block's placement (`fluidSupport.cc:365-500`). */
export const fluidRegion = (
  position: readonly [number, number, number],
  scale: readonly [number, number, number]
) => {
  const squareX0 = Math.min(
    2040,
    Math.max(0, Math.trunc((position[0] + FLUID_SPACE_OFFSET) / 8 + 0.5))
  );
  const squareY0 = Math.min(
    2040,
    Math.max(0, Math.trunc((position[1] + FLUID_SPACE_OFFSET) / 8 + 0.5))
  );
  const wantX = Math.trunc(scale[0] / 8 + 0.5);
  const wantY = Math.trunc(scale[1] / 8 + 0.5);
  // "High resolution mode" (a block of at most 128 squares) rounds to whole 4-square blocks, otherwise 8, up to 256.
  const high = wantX <= 128 && wantY <= 128;
  /** Rounds a square count up to whole blocks. */
  const round = (squares: number) =>
    high
      ? Math.max(4, (squares + 3) & ~3)
      : Math.min(256, Math.max(8, (squares + 7) & ~7));
  const squaresX = round(wantX);
  const squaresY = round(wantY);

  return {
    highResolution: high,
    sizeX: squaresX * 8,
    sizeY: squaresY * 8,
    squaresX,
    squaresY,
    squareX0,
    squareY0,
    surfaceZ: position[2] + scale[2],
    x0: squareX0 * 8,
    y0: squareY0 * 8
  };
};

/** Marks the squares of the mission's empty-square runs (`terrData.cc:136-150`). */
export const emptySquareMask = (runs: readonly number[]) => {
  const mask = new Uint8Array(TERRAIN_BLOCK_SQUARES * TERRAIN_BLOCK_SQUARES);

  for (const packed of runs) {
    const offset = packed & 0xffff;
    const run = packed >>> 16;

    for (let index = 0; index < run; index += 1) {
      mask[offset + index] = 1;
    }
  }

  return mask;
};

/**
 * `TerrainBlock::getHeight(Point2F)` (`terrData.cc:421`): the height at a terrain-space point, or `undefined` over an
 * empty square. A square splits along `Split45` when `(x ^ y) & 1` is 0 (`terrData.cc:1552`).
 */
export const terrainHeightAt = (
  heights: Uint16Array,
  empty: Uint8Array,
  x: number,
  y: number,
  squareSize = WORLD_1_SQUARE_SIZE
) => {
  const fx = x / squareSize;
  const fy = y / squareSize;
  const gx = Math.floor(fx);
  const gy = Math.floor(fy);
  const xp = fx - gx;
  const yp = fy - gy;
  const cx = gx & BLOCK_MASK;
  const cy = gy & BLOCK_MASK;

  if (empty[cy * TERRAIN_BLOCK_SQUARES + cx] === 1) {
    return undefined;
  }

  /** The height at one grid point, wrapped to the block. */
  const at = (px: number, py: number) =>
    (heights[(py & BLOCK_MASK) * TERRAIN_BLOCK_SQUARES + (px & BLOCK_MASK)] ??
      0) * HEIGHT_SCALE;
  const bottomLeft = at(cx, cy);
  const bottomRight = at(cx + 1, cy);
  const topLeft = at(cx, cy + 1);
  const topRight = at(cx + 1, cy + 1);

  if (((cx ^ cy) & 1) === 0) {
    return xp > yp
      ? bottomLeft +
          xp * (bottomRight - bottomLeft) +
          yp * (topRight - bottomRight)
      : bottomLeft + xp * (topRight - topLeft) + yp * (topLeft - bottomLeft);
  }

  return 1 - xp > yp
    ? bottomRight +
        (1 - xp) * (bottomLeft - bottomRight) +
        yp * (topLeft - bottomLeft)
    : bottomRight +
        (1 - xp) * (topLeft - topRight) +
        yp * (topRight - bottomRight);
};

/** The alpha byte `((U32)(alpha * 255))`: truncation, never below 0. */
const alphaByte = (alpha: number) => Math.max(0, Math.trunc(alpha * 255));

/**
 * Both depth maps, one alpha byte per texel, row `t` first (`waterBlock.cc:244-300`). The surface map rises from
 * `minAlpha` at the water line to `maxAlpha` at `shoreDepth` and stays there; the shore map follows it to
 * `shoreDepth` and then falls to `minAlpha` by twice that depth. A texel with no terrain height (empty square) is 0.
 */
export const buildDepthMaps = (
  heights: Uint16Array,
  empty: Uint8Array,
  params: DepthParams,
  squareSize = WORLD_1_SQUARE_SIZE
) => {
  const surface = new Uint8Array(DEPTH_MAP_RESOLUTION * DEPTH_MAP_RESOLUTION);
  const shore = new Uint8Array(DEPTH_MAP_RESOLUTION * DEPTH_MAP_RESOLUTION);
  const level = params.position[2] + params.scale[2];
  const origin = [
    params.position[0] + FLUID_SPACE_OFFSET,
    params.position[1] + FLUID_SPACE_OFFSET
  ] as const;
  const texel = [
    params.scale[0] / DEPTH_MAP_RESOLUTION,
    params.scale[1] / DEPTH_MAP_RESOLUTION
  ] as const;
  const range = params.maxAlpha - params.minAlpha;
  const minByte = alphaByte(params.minAlpha);
  const maxByte = alphaByte(params.maxAlpha);

  for (let t = 0; t < DEPTH_MAP_RESOLUTION; t += 1) {
    for (let s = 0; s < DEPTH_MAP_RESOLUTION; s += 1) {
      const height = terrainHeightAt(
        heights,
        empty,
        origin[0] + s * texel[0],
        origin[1] + t * texel[1],
        squareSize
      );
      const index = t * DEPTH_MAP_RESOLUTION + s;

      if (height === undefined) {
        continue;
      }

      const depth = level - height;

      if (depth <= 0) {
        surface[index] = minByte;
        shore[index] = minByte;
      } else if (depth < params.shoreDepth) {
        const norm = Math.min(1, Math.max(0, depth / params.shoreDepth));
        const alpha =
          range * Math.pow(norm, 1 / params.depthGradient) + params.minAlpha;

        surface[index] = alphaByte(alpha);
        shore[index] = alphaByte(alpha);
      } else {
        const norm = Math.min(
          1,
          Math.max(0, (depth - params.shoreDepth) / params.shoreDepth)
        );

        surface[index] = maxByte;
        shore[index] = alphaByte(
          params.maxAlpha -
            (range * Math.pow(norm, 1 / params.depthGradient) + params.minAlpha)
        );
      }
    }
  }

  // The same terrain square size is passed to the fluid before SetInfo (`bin:0x6296c0`, `0x60a7d0`, `0x628d00`).
  return { shore, squareSize, surface };
};
