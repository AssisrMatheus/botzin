//! The water block's fluid accept mask: which points of its rectangle are water (T-227).
//!
//! `WaterBlock::isPointSubmerged` (`bin:0x628a00`) is false above the surface and otherwise asks the fluid whether it
//! has water at the fluid-space x and y (`bin:0x60abc0`, stock `fluid::IsFluidAtXY`, `fluidSupport.cc:625`). The fluid
//! answers from a 32 x 32 bit mask of blocks, built by `fluid::RebuildMasks` (`bin:0x60a140`, stock
//! `fluidSupport.cc:262`) from the terrain's heights. [`FluidMask`] is that mask and that query.
//!
//! What Botzin's fluid does (`work/t-183/botzin.patch.exe`, SHA-256 `18a1eb2e...e46b`; the rule and its addresses
//! are in `docs/research/player-water.md`, "The fluid accept mask"):
//!
//! - Snapping (`bin:0x60a410`, stock `fluid::SetInfo`): the block corner is `ftol(X0 / squareSize + 0.5)` squares,
//!   clamped to `0..=ftol(period - squareSize)`; the size is `ftol(size / squareSize + 0.5)` squares rounded up to a
//!   multiple of 8 and clamped to `8..=256`. **There is no high-resolution mode** (stock halves the block for fluids
//!   of at most 128 squares): every block is 8 x 8 squares.
//! - Wet grid (`bin:0x60a140`): a point of the `(squaresX + 1) x (squaresY + 1)` grid is wet when the terrain height
//!   there (periodic, 256 x 256) is below `ftol((surfaceZ + waveAmplitude x 0.5) x 32)`.
//! - `removeWetEdges` (`bin:0x609dc0`, stock `fluid::FloodFill`): every wet point connected, four-way, to a wet grid
//!   edge point is dried.
//! - A block of 8 x 8 squares is accepted when any of its 9 x 9 grid points is still wet.
//! - Query (`bin:0x60abc0`): the fluid-space point is truncated to integers, moved to the block origin
//!   (`squareX0 x 8`), wrapped to the period (`& (period - 1)`) and shifted by 6 (7 when the square size is exactly
//!   16) into a block index. An index of 32 or more is refused. Unlike stock there is no "outside the range" test:
//!   a point just below or left of the block wraps to the far end of the 2048-unit period.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::WaterBlock;
use thiserror::Error;

/// The terrain field is 256 x 256 samples (`.ter`, stock `TerrainBlock::BlockSize`).
const FIELD: usize = 256;

/// Blocks per mask axis (`fluid` level 5, 32 x 32; `bin:0x60abc0` refuses an index of `0x20`).
const MASK_AXIS: usize = 32;

/// The fluid's squares per block along an axis (`bin:0x60a140` loops 9 points, i.e. 8 squares).
const SQUARES_PER_BLOCK: usize = 8;

/// The fluid's squares per axis at most (`bin:0x60a410` clamps with `0x100`).
const MAX_SQUARES: i32 = 256;

/// Fluid space is the world plus 1024 on x and y (stock `waterBlock.cc:120`; Botzin's `bin:0x628a00` adds the float at
/// `WaterBlock+0x508`: read back as 1024.0 on `Magma_1`, `Magma_2`, `swamp_water` and `world_5`'s `Acid`, after the constructor's
/// 2048.0; `docs/research/player-water.md`, "T-229 attempt 2". What writes 1024.0 over it is untraced).
const FLUID_OFFSET: f32 = 1024.0;

/// `fluid` `+0x10` is the terrain square size; `bin:0x739d8c` holds `16.0` and selects shift 7 (`bin:0x60abd0`).
const WIDE_SQUARE: f32 = 16.0;

/// Fixed-point height scale, 11.5: the surface is multiplied by `32` (`bin:0x721310` is the double `32.0`).
const HEIGHT_SCALE: f64 = 32.0;

/// Why a mask could not be built.
#[derive(Clone, Copy, Debug, Error, PartialEq, Eq)]
pub enum FluidMaskError {
    /// The terrain height field is not 256 x 256 samples.
    #[error("terrain has {0} heights, expected 65536")]
    HeightCount(usize),
    /// The terrain square size is zero.
    #[error("terrain square size is zero")]
    SquareSize,
}

/// What `fluid::SetInfo` and `RebuildMasks` read from the block and the terrain.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FluidParams {
    /// `waveMagnitude` (`WaterBlock`, stored at `fluid+0xc0`: `m_WaveAmplitude`, `bin:0x60a410`).
    pub wave_magnitude: f32,
    /// `removeWetEdges` (`fluid+0x2c`).
    pub remove_wet_edges: bool,
    /// The terrain's `squareSize` (`fluid+0x10`, set by `bin:0x60a7d0`).
    pub square_size: f32,
}

/// The accept mask of one water block and its query (`fluid::IsFluidAtXY`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FluidMask {
    /// `m_SquareX0`: the block corner in squares, fluid space.
    square_x0: i32,
    /// `m_SquareY0`.
    square_y0: i32,
    /// `m_SquaresInX` (a multiple of 8, at most 256).
    squares_x: i32,
    /// `m_SquaresInY`.
    squares_y: i32,
    /// `ftol(squareSize x 256)`, the wrap period of the query (`fluid+0x14`).
    period: i32,
    /// The block shift of the query: 7 when the square size is 16, else 6.
    shift: u32,
    /// The accept bit of each block, `x + (y << 5)` (stock level 5, stored there as the inverse reject bit).
    accept: Vec<bool>,
}

/// `ftol`: x87 conversion with truncation toward zero (`bin:0x6a5f40`, the CRT's `_ftol`; stock uses `(s32)` casts).
#[expect(
    clippy::cast_possible_truncation,
    reason = "ftol truncates toward zero; the values are a few thousand at most"
)]
fn ftol(value: f64) -> i32 {
    value as i32
}

/// The `ftol` of `value / divisor + 0.5` (`bin:0x60a5a5`: `FDIV`, then `FADD` of the double `0.5` at `bin:0x71c730`).
fn squares(value: f32, divisor: f32) -> i32 {
    ftol(f64::from(value) / f64::from(divisor) + 0.5)
}

/// `m_SquaresInX` for a block size: whole squares, up to a multiple of 8, at most 256, at least 8 (`bin:0x60a62e..0x60a67f`).
fn square_count(size: f32, square_size: f32) -> i32 {
    let rounded = (squares(size, square_size) + 7) & !7;

    if rounded > MAX_SQUARES {
        MAX_SQUARES
    } else if rounded <= 0 {
        8
    } else {
        rounded
    }
}

/// `m_SquareX0` for a fluid-space corner: clamped to `0..=2040` (`bin:0x60a5b2..0x60a61b`).
fn square_origin(corner: f32, square_size: f32, period: f32) -> i32 {
    let max = ftol(f64::from(period - square_size));

    squares(corner, square_size).clamp(0, max.max(0))
}

/// A grid index as `usize`; the grid indexes are never negative.
fn index(value: i32) -> usize {
    usize::try_from(value).unwrap_or_default()
}

impl FluidMask {
    /// Builds the mask of `block` over the terrain `heights` (raw 11.5 fixed point, row-major `x + (y << 8)`).
    ///
    /// The block is placed as `WaterBlock::UpdateFluidRegion` does (stock `waterBlock.cc:116`): the corner is the
    /// block position plus 1024 on x and y, the size is its scale. The wet grid is built with the surface
    /// `position.z + scale.z` (`mSurfaceZ`, `waterBlock.cc:123`).
    ///
    /// # Errors
    ///
    /// [`FluidMaskError`] when `heights` is not 256 x 256 or the square size is zero.
    pub fn build(
        block: &WaterBlock,
        params: &FluidParams,
        heights: &[u16],
    ) -> Result<Self, FluidMaskError> {
        if heights.len() != FIELD * FIELD {
            return Err(FluidMaskError::HeightCount(heights.len()));
        }
        if params.square_size <= 0.0 {
            return Err(FluidMaskError::SquareSize);
        }
        let at = |axis: usize| block.position.get(axis).copied().unwrap_or_default();
        let scale = |axis: usize| block.scale.get(axis).copied().unwrap_or_default();
        let surface = at(2) + scale(2);
        let size = params.square_size;
        // `bin:0x60a7d0`: `[+0x14] = squareSize x 256.0` (`bin:0x720d70`).
        let period_units = size * 256.0;
        let period = ftol(f64::from(period_units));
        let corner = |axis: usize| square_origin(at(axis) + FLUID_OFFSET, size, period_units);
        let squares_x = square_count(scale(0), size);
        let squares_y = square_count(scale(1), size);
        let mut mask = Self {
            square_x0: corner(0),
            square_y0: corner(1),
            squares_x,
            squares_y,
            period,
            shift: if (size - WIDE_SQUARE).abs() < f32::EPSILON {
                7
            } else {
                6
            },
            accept: vec![false; MASK_AXIS * MASK_AXIS],
        };

        mask.rebuild(heights, surface, params);
        Ok(mask)
    }

    /// The mask of `block` over the terrain `heights` with the block's own `waveMagnitude` and `removeWetEdges`
    /// ([`WaterBlock`], schema v7) on a terrain of `square_size` world units per square.
    ///
    /// # Errors
    ///
    /// [`FluidMaskError`] as [`Self::build`].
    pub fn for_block(
        block: &WaterBlock,
        square_size: f32,
        heights: &[u16],
    ) -> Result<Self, FluidMaskError> {
        Self::build(
            block,
            &FluidParams {
                wave_magnitude: block.wave_magnitude,
                remove_wet_edges: block.remove_wet_edges,
                square_size,
            },
            heights,
        )
    }

    /// `fluid::RebuildMasks` (`bin:0x60a140`).
    fn rebuild(&mut self, heights: &[u16], surface: f32, params: &FluidParams) {
        let width = index(self.squares_x) + 1;
        let rows = index(self.squares_y) + 1;
        // `bin:0x60a1a2..`: `(u16) ftol((waveAmplitude x 0.5 + surfaceZ) x 32)`.
        let level =
            ftol((f64::from(params.wave_magnitude) * 0.5 + f64::from(surface)) * HEIGHT_SCALE)
                & 0xffff;
        let level = u16::try_from(level).unwrap_or_default();
        let mut wet = vec![false; width * rows];

        for (row, line) in wet.chunks_mut(width).enumerate() {
            for (column, cell) in line.iter_mut().enumerate() {
                // `CONCAT11((char)(y0 + Y), (char)(x0 + X))`: both wrap at 256 (`bin:0x60a1e2..`).
                let y = (index(self.square_y0) + row) & (FIELD - 1);
                let x = (index(self.square_x0) + column) & (FIELD - 1);

                *cell = heights.get(x + y * FIELD).is_some_and(|raw| *raw < level);
            }
        }
        if params.remove_wet_edges {
            dry_edges(&mut wet, width, rows);
        }
        for block_y in 0..index(self.squares_y) / SQUARES_PER_BLOCK {
            for block_x in 0..index(self.squares_x) / SQUARES_PER_BLOCK {
                let any = (0..=SQUARES_PER_BLOCK).any(|y| {
                    (0..=SQUARES_PER_BLOCK).any(|x| {
                        let grid_x = block_x * SQUARES_PER_BLOCK + x;
                        let grid_y = block_y * SQUARES_PER_BLOCK + y;

                        wet.get(grid_y * width + grid_x).copied().unwrap_or(false)
                    })
                });

                if any && let Some(bit) = self.accept.get_mut(block_y * MASK_AXIS + block_x) {
                    *bit = true;
                }
            }
        }
    }

    /// `fluid::IsFluidAtXY` (`bin:0x60abc0`) at a fluid-space point: world x and y plus 1024.
    #[must_use]
    pub fn accepts_fluid_space(&self, x: f32, y: f32) -> bool {
        let wrap = self.period - 1;
        let block = |value: f32, origin: i32| {
            // `ftol`, then `- origin x 8` (three `ADD EAX, EAX`), `& (period - 1)`, `SAR` by the shift.
            (ftol(f64::from(value)).wrapping_sub(origin.wrapping_mul(8)) & wrap) >> self.shift
        };
        let (block_x, block_y) = (block(x, self.square_x0), block(y, self.square_y0));

        if block_x >= 32 || block_y >= 32 {
            return false;
        }
        self.accept
            .get(index(block_y) * MASK_AXIS + index(block_x))
            .copied()
            .unwrap_or(false)
    }

    /// The fluid's answer for a world-space point (`WaterBlock::isPointSubmerged` after the surface test, with
    /// `worldSpace` true: x and y plus 1024, `bin:0x628a00`).
    #[must_use]
    pub fn accepts(&self, point: Vec3) -> bool {
        let at = |axis: usize| point.get(axis).copied().unwrap_or_default();

        self.accepts_fluid_space(at(0) + FLUID_OFFSET, at(1) + FLUID_OFFSET)
    }

    /// The block corner in squares, `m_SquareX0` and `m_SquareY0` (fluid space).
    #[must_use]
    pub const fn origin_squares(&self) -> (i32, i32) {
        (self.square_x0, self.square_y0)
    }

    /// The block size in squares, `m_SquaresInX` and `m_SquaresInY`.
    #[must_use]
    pub const fn size_squares(&self) -> (i32, i32) {
        (self.squares_x, self.squares_y)
    }

    /// The accept bits of the block's own rectangle, one row per block row (`rows[block_y][block_x]`, `block_y`
    /// growing with the fluid-space `y`): the layout the renderer's `fluidAcceptedBlocks` returns and the shared
    /// fixture `packages/game-schema/fixtures/fluid-mask.nine-maps.json` stores.
    #[must_use]
    pub fn accepted_rows(&self) -> Vec<Vec<bool>> {
        let columns = index(self.squares_x) / SQUARES_PER_BLOCK;
        let rows = index(self.squares_y) / SQUARES_PER_BLOCK;

        (0..rows)
            .map(|block_y| {
                (0..columns)
                    .map(|block_x| {
                        self.accept
                            .get(block_y * MASK_AXIS + block_x)
                            .copied()
                            .unwrap_or(false)
                    })
                    .collect()
            })
            .collect()
    }

    /// How many of the 32 x 32 mask blocks accept water.
    #[must_use]
    pub fn accepted_blocks(&self) -> usize {
        self.accept.iter().filter(|bit| **bit).count()
    }
}

/// `removeWetEdges` (`bin:0x60a1fa..0x60a2c0`): dries every wet point four-connected to a wet point on a grid edge.
///
/// `bin:0x609dc0` is stock `fluid::FloodFill` (`fluidSupport.cc:200`), Heckbert's scanline fill, run from every edge
/// point; the set it dries is the four-connected component of each wet edge point, which this explicit stack
/// computes. (The original's fixed 50-entry stack falls back to recursion when full; that changes the order, not
/// the result.)
fn dry_edges(wet: &mut [bool], width: usize, rows: usize) {
    let mut stack: Vec<(usize, usize)> = Vec::new();

    for x in 0..width {
        stack.push((x, 0));
        stack.push((x, rows.saturating_sub(1)));
    }
    for y in 0..rows {
        stack.push((0, y));
        stack.push((width.saturating_sub(1), y));
    }
    while let Some((x, y)) = stack.pop() {
        let Some(cell) = wet.get_mut(y * width + x) else {
            continue;
        };

        if !*cell {
            continue;
        }
        *cell = false;
        if x > 0 {
            stack.push((x - 1, y));
        }
        if x + 1 < width {
            stack.push((x + 1, y));
        }
        if y > 0 {
            stack.push((x, y - 1));
        }
        if y + 1 < rows {
            stack.push((x, y + 1));
        }
    }
}
