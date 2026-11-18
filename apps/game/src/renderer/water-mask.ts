// Which 8 x 8-square blocks of a `WaterBlock` the original draws (T-226): the fluid's level-5 accept mask, built from the
// terrain under the block. Pure functions over the raw heightfield, no three.js. Shell code (INV-STRUCTURE-005).
//
// The simulation's copy of the same rule is `packages/sim/src/fluid_mask.rs` (T-227, `docs/research/player-water.md`,
// "The fluid accept mask"); this is the renderer's own port of the same binary code, so the mesh draws only the blocks the
// original's quadtree (`RunQuadTree` tests the reject mask before it emits a block) would. Binary: `fluid::SetInfo`
// `bin:0x60a410` (snapping, via `0x60a7d0`), `fluid::RebuildMasks` `bin:0x60a140`, `fluid::FloodFill` `bin:0x609dc0`, the reject
// bit setter `bin:0x609b00`. Stock for comparison: `fluidSupport.cc:262-345` (`RebuildMasks`), `:200` (`FloodFill`), `:365` (`SetInfo`).
import {
  FLUID_SPACE_OFFSET,
  TERRAIN_BLOCK_SQUARES
} from '../render-kit/world/world-environment.ts';

/** Squares per block along an axis: the level-5 mask loops 9 grid points, 8 squares (`bin:0x60a140`). */
export const SQUARES_PER_BLOCK = 8;
/** The fluid is at most 256 squares across (`bin:0x60a410` clamps with `0x100`). */
const MAX_SQUARES = 256;
/** Heights are 11.5 fixed point: the level is the surface times 32 (`bin:0x721310`). */
const HEIGHT_SCALE = 32;

/** What the mask reads of a block. */
export type MaskInput = {
  readonly position: readonly [number, number, number];
  readonly removeWetEdges: boolean;
  readonly scale: readonly [number, number, number];
  readonly waveMagnitude: number;
};

/** C `ftol` of the CRT (`bin:0x6a5f40`): truncation toward zero. */
const ftol = (value: number) => Math.trunc(value);

/** The squares a size covers: `ftol(size / squareSize + 0.5)`, rounded up to whole blocks, 8 to 256 (`bin:0x60a410`; no high-resolution mode). */
const squaresOf = (size: number, squareSize: number) =>
  Math.max(
    SQUARES_PER_BLOCK,
    Math.min(
      MAX_SQUARES,
      (ftol(size / squareSize + 0.5) + SQUARES_PER_BLOCK - 1) &
        ~(SQUARES_PER_BLOCK - 1)
    )
  );

/**
 * The wet grid of a block, `(squaresX + 1) x (squaresY + 1)` points: a point is wet when the (periodic) terrain height
 * there is below `(u16) ftol((waveMagnitude * 0.5 + surfaceZ) * 32)` (`bin:0x60a140`, stock `fluidSupport.cc:289-302`).
 */
const wetGrid = (
  heights: Uint16Array,
  squareX0: number,
  squareY0: number,
  squaresX: number,
  squaresY: number,
  level: number
) => {
  const width = squaresX + 1;
  const rows = squaresY + 1;
  const wet = new Uint8Array(width * rows);
  const mask = TERRAIN_BLOCK_SQUARES - 1;

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const raw =
        heights[
          (((squareY0 + row) & mask) << 8) | ((squareX0 + column) & mask)
        ];

      wet[row * width + column] = raw !== undefined && raw < level ? 1 : 0;
    }
  }

  return { rows, wet, width };
};

/**
 * `removeWetEdges` (`bin:0x609dc0`, stock `fluid::FloodFill`): dries every wet point four-way connected to a wet point of
 * the grid's edge. The stack is a plain array of packed indices.
 */
const dryEdges = (wet: Uint8Array, width: number, rows: number) => {
  const stack: number[] = [];

  for (let x = 0; x < width; x += 1) {
    stack.push(x, (rows - 1) * width + x);
  }

  for (let y = 0; y < rows; y += 1) {
    stack.push(y * width, y * width + width - 1);
  }

  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    if (wet[top] === 1) {
      wet[top] = 0;
      const x = top % width;

      if (x > 0) stack.push(top - 1);
      if (x + 1 < width) stack.push(top + 1);
      if (top >= width) stack.push(top - width);
      if (top + width < width * rows) stack.push(top + width);
    }
  }
};

/**
 * The blocks the fluid draws: `accepted[blockY * blocksX + blockX]` is 1 when any of the block's 9 x 9 wet-grid points is
 * wet (after the edge fill, when `removeWetEdges` is set). Block `(0, 0)` is the block at the region's minimum corner, `y`
 * growing with Torque `y`. `squareSize` is the terrain's (`bin:0x60a7d0`).
 */
export const fluidAcceptedBlocks = (
  heights: Uint16Array,
  input: MaskInput,
  squareSize: number
) => {
  const period = squareSize * TERRAIN_BLOCK_SQUARES;
  /** The block corner in squares: `ftol(fluidSpaceCorner / squareSize + 0.5)` clamped to `0 .. period - squareSize` (`bin:0x60a410`). */
  const origin = (corner: number) =>
    Math.min(
      ftol(period - squareSize),
      Math.max(0, ftol((corner + FLUID_SPACE_OFFSET) / squareSize + 0.5))
    );
  const squareX0 = origin(input.position[0]);
  const squareY0 = origin(input.position[1]);
  const squaresX = squaresOf(input.scale[0], squareSize);
  const squaresY = squaresOf(input.scale[1], squareSize);
  const surface = input.position[2] + input.scale[2];
  const level =
    ftol((input.waveMagnitude * 0.5 + surface) * HEIGHT_SCALE) & 0xffff;
  const { rows, wet, width } = wetGrid(
    heights,
    squareX0,
    squareY0,
    squaresX,
    squaresY,
    level
  );

  if (input.removeWetEdges) {
    dryEdges(wet, width, rows);
  }

  const blocksX = squaresX / SQUARES_PER_BLOCK;
  const blocksY = squaresY / SQUARES_PER_BLOCK;
  const accepted = new Uint8Array(blocksX * blocksY);

  for (let blockY = 0; blockY < blocksY; blockY += 1) {
    for (let blockX = 0; blockX < blocksX; blockX += 1) {
      let any = false;

      for (let y = 0; y <= SQUARES_PER_BLOCK && !any; y += 1) {
        for (let x = 0; x <= SQUARES_PER_BLOCK; x += 1) {
          if (
            wet[
              (blockY * SQUARES_PER_BLOCK + y) * width +
                blockX * SQUARES_PER_BLOCK +
                x
            ] === 1
          ) {
            any = true;
            break;
          }
        }
      }

      accepted[blockY * blocksX + blockX] = any ? 1 : 0;
    }
  }

  return { accepted, blocksX, blocksY, squaresX, squaresY, squareX0, squareY0 };
};

/** The mask of a block. */
export type AcceptedBlocks = ReturnType<typeof fluidAcceptedBlocks>;

/**
 * `fluid::IsFluidAtXY` (`bin:0x60abc0`, stock `fluidSupport.cc:625`) at a fluid-space point: the point is truncated, moved to the
 * block's origin, wrapped to the terrain period and shifted by 6 (7 when the square size is exactly 16) into a block index;
 * an index of 32 or more is refused. Botzin has no "outside the range" test, so a point below or left of the block
 * wraps to the far end of the period, which is also how the fluid tiles (`tiledCells`).
 */
export const acceptsFluidSpace = (
  mask: AcceptedBlocks,
  squareSize: number,
  x: number,
  y: number
) => {
  const period = Math.trunc(squareSize * TERRAIN_BLOCK_SQUARES);
  const shift = Math.abs(squareSize - 16) < Number.EPSILON ? 7 : 6;
  const blockX = ((Math.trunc(x) - mask.squareX0 * 8) & (period - 1)) >> shift;
  const blockY = ((Math.trunc(y) - mask.squareY0 * 8) & (period - 1)) >> shift;

  return (
    blockX < 32 &&
    blockY < 32 &&
    blockX < mask.blocksX &&
    blockY < mask.blocksY &&
    mask.accepted[blockY * mask.blocksX + blockX] === 1
  );
};

/**
 * The grid cells the original draws for a block: its accepted blocks, repeated in the nine terrain periods around the eye
 * (`fluid::RunQuadTree` pushes reps `I - 1 .. I + 1` by `J - 1 .. J + 1`, `fluidQuadTree.cc:206-236`; Botzin's setup `bin:0x607520` does the same at
 * `bin:0x607610..0x6077c8`, `I = ftol(eyeX / [fluid+0x14])`, with `I` and `J` the
 * eye's period: 0 for any eye inside the terrain), and cut to the part within `reach` of the terrain's period (the eye
 * cannot leave it; the original's frustum stops at the visible distance, so what lies farther draws nothing).
 *
 * A cell is `step` (two squares) across and lies in a lattice anchored at the block's origin; cell `(gx, gy)` covers fluid-space
 * `x0 + gx * step` to `+ step`, `y` likewise, `gy` growing with Torque `y`. Four cells make a block.
 */
export const tiledCells = (
  mask: AcceptedBlocks,
  squareSize: number,
  reach: number
) => {
  const step = squareSize * 2;
  const period = squareSize * TERRAIN_BLOCK_SQUARES;
  const perPeriod = period / step;
  const cellsPerBlock = SQUARES_PER_BLOCK / 2;
  const x0 = mask.squareX0 * squareSize;
  const y0 = mask.squareY0 * squareSize;
  const columns = mask.blocksX * cellsPerBlock;
  const rows = mask.blocksY * cellsPerBlock;
  const low = -reach;
  const high = period + reach;
  const cells: number[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let repY = -1; repY <= 1; repY += 1) {
    for (let repX = -1; repX <= 1; repX += 1) {
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          if (
            mask.accepted[
              Math.floor(row / cellsPerBlock) * mask.blocksX +
                Math.floor(column / cellsPerBlock)
            ] !== 1
          ) {
            continue;
          }

          const gx = column + repX * perPeriod;
          const gy = row + repY * perPeriod;
          const left = x0 + gx * step;
          const bottom = y0 + gy * step;

          if (
            left + step <= low ||
            left >= high ||
            bottom + step <= low ||
            bottom >= high
          ) {
            continue;
          }

          cells.push(gx, gy);
          minX = Math.min(minX, gx);
          maxX = Math.max(maxX, gx);
          minY = Math.min(minY, gy);
          maxY = Math.max(maxY, gy);
        }
      }
    }
  }

  return {
    cells: Int32Array.from(cells),
    maxX,
    maxY,
    minX,
    minY,
    step,
    x0,
    y0
  };
};

/** The cells of a block. */
export type TiledCells = ReturnType<typeof tiledCells>;
