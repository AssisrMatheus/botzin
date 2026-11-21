//! `WorldQuery` over a Torque terrain block (T-048, ADR 0011 Decision 1): segment casts and ground height.
//!
//! The geometry is the periodic 256 x 256 height field of a `.ter` file ([`botzin_terrain::Terrain`]) with a
//! square size, an origin and a list of empty (hole) squares from the mission. It is content: built once,
//! never mutated, never part of the rollback state (INV-NET-002), and every query is a pure function of its
//! arguments (INV-DATA-001).
//!
//! # Evidence
//!
//! The original is stock TGE terrain collision, with the structure of `terrain/terrCollision.cc`
//! (`castRayI`, `castRayBlock`) and `terrain/terrData.cc` (`getNormalAndHeight`). The functions were
//! decompiled from `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2) and compared
//! with those sources; this port is written from the decompilation:
//!
//! - `bin:0x6160c0` is `TerrainBlock::castRayI` (block-space scaling by `1 / (squareSize << 8)`, the
//!   vertical-segment special case, the per-block loop, the final `normal.z *= squareSize << 8` and
//!   normalisation).
//! - `bin:0x614f80` is `castRayBlock`: the per-square culling (`minHeight`/`maxHeight`, `Empty` only in the
//!   primary block), the two triangle planes, the divider plane and the `t` range tests. It has no `mTile`
//!   test, so the field tiles forever.
//! - `bin:0x6173a0` is `getNormalAndHeight` (the vertical-segment hit, and the height query).
//! - `bin:0x5729d0` is `PlaneF::intersect`; `bin:0x73b9e4` (`0x60ad78ec`) is its "parallel" result.
//!
//! The binary stores a square's `GridSquare.flags` at `+6`: `1` is `Split45`, `2` is `Empty`
//! (`bin:0x614f80`, `bin:0x6173a0`), as in `terrain/terrData.h:86`. **The binary does not contain the rule that
//! chooses `Split45`**: that is `TerrainFile::buildGridMap`, which stock TGE evaluates at level 0 as
//! `((squareX ^ squareY) & 1) == 0` (`terrData.cc:1552`, `:1557`). The rule is taken from stock and is
//! confirmed by data: the impact points of T-042's golden traces lie on the surface this module builds
//! (`tests/terrain_golden.rs`).
//!
//! Differences from stock that the decompilation shows are kept: when the segment starts on the divider's
//! negative side the first candidate keeps the `p1` normal although its `t` is the `p2` plane's, as in
//! `terrCollision.cc:982`. The original computes in `f32` with x87 intermediates; this port uses plain `f32`
//! with the operation order of the decompilation, so results agree within rounding, not bit for bit.
//!
//! Not modelled (`HYPOTHESIS`, no case in `world_1`): the container's bin grid. `Container::castRay`
//! (`sceneObject.cc:1189`) moves the segment into object space with `mWorldToObj` (a translation by the
//! terrain's position, scale 1) and interpolates the hit point back in world space; this module does the same.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{MapDef, MissionArea};
use botzin_log::Value;
use botzin_terrain::{CELLS, Terrain};

use crate::trace;
use crate::world::{CollisionPoly, WorldHit, WorldQuery, in_area_rect};

/// Squares per block edge, as `f32` (`BlockSquareWidth`, `bin:0x6160c0` shifts `squareSize` by 8).
const SIDE_F32: f32 = 256.0;

/// `1 / 256`: the z component of the plane normals (`bin:0x746b8c`, `bin:0x7420a0`).
const INV_SIDE: f32 = 1.0 / 256.0;

/// `fixedToFloat`: raw heights are 11.5 fixed point (`terrData.h:430`, `bin:0x7232d0` reads as the double
/// `0.03125`).
const HEIGHT_SCALE: f32 = 0.031_25;

/// `PlaneF::intersect` result for a segment parallel to the plane (`bin:0x73b9e4` holds `0x60ad78ec`).
const PARALLEL: f32 = f32::from_bits(0x60ad_78ec);

/// Largest number of squares one cast visits. The original has no such bound; a cast longer than this many
/// square edges is far outside any map and is reported as a miss so a malformed segment cannot stall a tick.
const MAX_STEPS: u32 = 1 << 16;

/// Largest cell coordinate accepted (exactly representable in `f32`).
const MAX_CELL: f32 = 4_194_304.0;

/// How a terrain block sits in the world, from the mission's `TerrainBlock` (`world_1.mis:60`).
#[derive(Clone, Debug, PartialEq)]
pub struct TerrainPlacement {
    /// `position`: the block's world origin (the object-to-world transform is this translation only).
    pub origin: Vec3,
    /// `squareSize`: world units per grid square (the engine keeps an integer, `bin:0x6160c0` `+0x378`).
    pub square_size: u16,
    /// `emptySquares`: run pairs `(run << 16) | offset` over the row-major square index, as `S32` bit
    /// patterns (`TerrainBlock::unpackEmptySquares`, `terrData.cc:127`, `bin:0x746ce8`).
    pub empty_square_runs: Vec<u32>,
}

impl TerrainPlacement {
    /// The placement the content holds for `map`: `maps.<id>.terrain`, imported from the mission's
    /// `TerrainBlock` (`world_1.mis:65`, `:66`, `:71`), or `None` for an interior-only map without terrain (T-239).
    /// Nothing is supplied by the caller.
    #[must_use]
    pub fn from_map(map: &MapDef) -> Option<Self> {
        let terrain = map.terrain.as_ref()?;

        Some(Self {
            origin: terrain.position,
            square_size: terrain.square_size,
            empty_square_runs: terrain.empty_squares.clone(),
        })
    }
}

/// Why a [`TerrainWorld`] could not be built.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum TerrainWorldError {
    /// The map omits `terrain` (an interior-only mission, T-239).
    #[error("map has no terrain block")]
    NoTerrain,
    /// The height field is not 256 x 256 samples.
    #[error("terrain has {0} height samples, expected 65536")]
    HeightCount(usize),
    /// The square size is zero.
    #[error("terrain square size is zero")]
    SquareSize,
    /// An empty-square run reaches past the block (`TerrainBlock::unpackEmpties: invalid entry`).
    #[error("empty-square run {0:#x} reaches past the block")]
    EmptyRun(u32),
    /// A water block's fluid mask could not be built.
    #[error(transparent)]
    Fluid(#[from] crate::fluid_mask::FluidMaskError),
}

/// A segment cast's hit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RayHit {
    /// Fraction of the segment, `0..=1` (`RayInfo.t`).
    pub t: f32,
    /// World hit point, `from * (1 - t) + to * t` (`Point3F::interpolate`).
    pub point: Vec3,
    /// Unit surface normal (`RayInfo.normal`, after `castRayI` normalises it).
    pub normal: Vec3,
}

/// The terrain as a [`WorldQuery`].
#[derive(Clone, Debug)]
pub struct TerrainWorld {
    /// Raw 11.5 fixed-point heights, row-major, `x + (y << 8)`.
    heights: Vec<u16>,
    /// Level-0 `GridSquare::Empty`, row-major.
    empty: Vec<bool>,
    /// Block origin.
    origin: Vec3,
    /// World units per square.
    square_size: f32,
    /// The mission area for [`WorldQuery::inside_mission_area`].
    area: MissionArea,
    /// The fluid accept mask of each of the map's water blocks, in mission order, built once at load from these heights
    /// ([`WorldQuery::fluid_masks`]); empty for a world built without a map ([`Self::new`]).
    fluid: Vec<crate::fluid_mask::FluidMask>,
}

/// A plane `n . p + d = 0` (`PlaneF`).
#[derive(Clone, Copy)]
struct Plane {
    /// Normal, not normalised.
    n: [f32; 3],
    /// Offset.
    d: f32,
}

/// Narrows an x87 register to the `f32` a store writes.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the original stores the x87 value as an f32"
)]
const fn store(value: f64) -> f32 {
    value as f32
}

impl Plane {
    /// `PlaneF::set(normal)` then `setPoint(point)`: `d = -(n . point)`, the sum in extended precision (an `f64`
    /// stands in for the x87 registers) and stored as an `f32`.
    fn through(n: [f32; 3], point: [f32; 3]) -> Self {
        let dot = f64::from(point[0]) * f64::from(n[0])
            + f64::from(point[1]) * f64::from(n[1])
            + f64::from(point[2]) * f64::from(n[2]);

        Self { n, d: store(-dot) }
    }

    /// `PlaneF::distToPlane`: the dot product and the offset in one extended-precision expression.
    fn distance(&self, p: [f32; 3]) -> f32 {
        store(
            f64::from(p[0]) * f64::from(self.n[0])
                + f64::from(p[1]) * f64::from(self.n[1])
                + f64::from(p[2]) * f64::from(self.n[2])
                + f64::from(self.d),
        )
    }

    /// `PlaneF::intersect` (`bin:0x5729d0`): the fraction of `a -> b` at the plane, [`PARALLEL`] when parallel.
    /// The segment's difference is stored as `f32`; the denominator `n . (b - a)`, the numerator
    /// `a . n + d` and the quotient `-num / den` are each one extended-precision expression stored as `f32`.
    fn intersect(&self, a: [f32; 3], b: [f32; 3]) -> f32 {
        let delta = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let den = store(
            f64::from(self.n[0]) * f64::from(delta[0])
                + f64::from(delta[1]) * f64::from(self.n[1])
                + f64::from(delta[2]) * f64::from(self.n[2]),
        );
        if den == 0.0 {
            return PARALLEL;
        }
        let num = store(
            f64::from(a[0]) * f64::from(self.n[0])
                + f64::from(a[1]) * f64::from(self.n[1])
                + f64::from(a[2]) * f64::from(self.n[2])
                + f64::from(self.d),
        );

        store(-f64::from(num) / f64::from(den))
    }
}

/// The corner heights of one square: bottom-left, bottom-right, top-left, top-right (x then y).
#[derive(Clone, Copy)]
struct Corners {
    /// `(x, y)`.
    bl: f32,
    /// `(x + 1, y)`.
    br: f32,
    /// `(x, y + 1)`.
    tl: f32,
    /// `(x + 1, y + 1)`.
    tr: f32,
}

/// A ray in block units (`pStart`, `pEnd` of `castRayI`): x and y in blocks, z in world units.
#[derive(Clone, Copy)]
struct BlockRay {
    /// Start.
    start: [f32; 3],
    /// End.
    end: [f32; 3],
}

/// `a == b` for finite floats without `clippy::float_cmp`.
fn same(a: f32, b: f32) -> bool {
    (a - b).abs() == 0.0
}

/// A cell index as `f32`; indices are bounded by [`MAX_CELL`], so the conversion is exact.
#[expect(
    clippy::cast_precision_loss,
    reason = "cell indices are bounded by MAX_CELL (2^22), exactly representable in f32"
)]
fn cell_f32(cell: i32) -> f32 {
    cell as f32
}

/// `floor(value)` as a cell index; `None` when it is outside [`MAX_CELL`] or not finite.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the value is finite and within MAX_CELL, so the truncating cast is exact"
)]
fn floor_cell(value: f32) -> Option<i32> {
    (value.is_finite() && value.abs() <= MAX_CELL).then(|| value.floor() as i32)
}

/// Index into a 256 x 256 field with the periodic mask `& 255` on both axes (`BlockMask`).
fn masked_index(x: i32, y: i32) -> usize {
    // `& 255` leaves 0..=255, so the conversions cannot fail.
    let x = usize::try_from(x & 255).unwrap_or_default();
    let y = usize::try_from(y & 255).unwrap_or_default();
    x + (y << 8)
}

/// `Point3F::normalize` after the engine's `normal.z *= squareSize << 8`.
fn normalize(v: [f32; 3]) -> [f32; 3] {
    let squared = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    if squared == 0.0 {
        return v;
    }
    let factor = 1.0 / squared.sqrt();
    [v[0] * factor, v[1] * factor, v[2] * factor]
}

impl TerrainWorld {
    /// Builds the world for `map` from a parsed `.ter` and the content alone: the placement is
    /// [`TerrainPlacement::from_map`] and the area is the map's `missionArea`.
    ///
    /// # Errors
    ///
    /// [`TerrainWorldError`] when the map has no terrain block, the field is not 256 x 256, the square size is zero
    /// or an empty run is out of range.
    pub fn from_content(terrain: &Terrain, map: &MapDef) -> Result<Self, TerrainWorldError> {
        let placement = TerrainPlacement::from_map(map).ok_or(TerrainWorldError::NoTerrain)?;
        let mut world = Self::new(terrain, &placement, map.mission_area)?;

        // `WaterBlock::onAdd` finds the terrain and `fluid::SetTerrainData` rebuilds the masks (stock `waterBlock.cc:432`).
        world.fluid = map
            .water
            .iter()
            .map(|block| {
                crate::fluid_mask::FluidMask::for_block(block, world.square_size, &world.heights)
            })
            .collect::<Result<_, _>>()?;
        Ok(world)
    }

    /// The mission area held by this terrain world.
    #[must_use]
    pub const fn area(&self) -> MissionArea {
        self.area
    }

    /// Builds the world from a parsed terrain, a placement and the map's area. Callers outside this crate use
    /// [`Self::from_content`], so no placement is typed in by hand.
    ///
    /// # Errors
    ///
    /// [`TerrainWorldError`] when the field is not 256 x 256, the square size is zero or an empty run is out of
    /// range.
    pub(crate) fn new(
        terrain: &Terrain,
        placement: &TerrainPlacement,
        area: MissionArea,
    ) -> Result<Self, TerrainWorldError> {
        if terrain.heights.len() != CELLS {
            return Err(TerrainWorldError::HeightCount(terrain.heights.len()));
        }
        if placement.square_size == 0 {
            return Err(TerrainWorldError::SquareSize);
        }
        let mut empty = vec![false; CELLS];
        for run in &placement.empty_square_runs {
            let offset = usize::from(u16::try_from(run & 0xffff).unwrap_or_default());
            let count = usize::from(u16::try_from(run >> 16).unwrap_or_default());
            for index in offset..offset + count {
                *empty
                    .get_mut(index)
                    .ok_or(TerrainWorldError::EmptyRun(*run))? = true;
            }
        }
        trace::debug("sim.world", 0, "terrain world built", || {
            let holes = empty.iter().filter(|hole| **hole).count();

            vec![
                ("squareSize", Value::from(u32::from(placement.square_size))),
                (
                    "emptySquares",
                    Value::from(u32::try_from(holes).unwrap_or(u32::MAX)),
                ),
            ]
        });
        Ok(Self {
            heights: terrain.heights.clone(),
            empty,
            origin: placement.origin,
            square_size: f32::from(placement.square_size),
            area,
            fluid: Vec::new(),
        })
    }

    /// Height of the lattice point `(x, y)` in world units (periodic).
    fn height(&self, x: i32, y: i32) -> f32 {
        let raw = self.heights.get(masked_index(x, y)).copied().unwrap_or(0);
        f32::from(raw) * HEIGHT_SCALE
    }

    /// The four corner heights of square `(x, y)`.
    fn corners(&self, x: i32, y: i32) -> Corners {
        Corners {
            bl: self.height(x, y),
            br: self.height(x + 1, y),
            tl: self.height(x, y + 1),
            tr: self.height(x + 1, y + 1),
        }
    }

    /// Whether square `(x, y)` is a hole after masking (`GridSquare::Empty` at level 0).
    fn is_empty(&self, x: i32, y: i32) -> bool {
        self.empty.get(masked_index(x, y)).copied().unwrap_or(false)
    }

    /// `TerrainFile::buildGridMap`'s level-0 split: `((squareX ^ squareY) & 1) == 0` (`terrData.cc:1552`).
    fn split45(x: i32, y: i32) -> bool {
        ((x & 255) ^ (y & 255)) & 1 == 0
    }

    /// `TerrainBlock::getNormalAndHeight` (`bin:0x6173a0`): the unnormalised normal `(.., .., squareSize)` and
    /// the surface height at object-space `(x, y)`; `None` over a hole.
    fn normal_and_height(&self, x: f32, y: f32) -> Option<([f32; 3], f32)> {
        let inv = 1.0 / self.square_size;
        let fx = inv * x;
        let fy = inv * y;
        let cx = floor_cell(fx)?;
        let cy = floor_cell(fy)?;
        let xp = fx - cell_f32(cx);
        let yp = fy - cell_f32(cy);
        if self.is_empty(cx, cy) {
            return None;
        }
        let Corners { bl, br, tl, tr } = self.corners(cx, cy);
        let size = self.square_size;
        Some(if Self::split45(cx, cy) {
            if yp < xp {
                (
                    [bl - br, br - tr, size],
                    (tr - br) * yp + (br - bl) * xp + bl,
                )
            } else {
                (
                    [tl - tr, bl - tl, size],
                    (tl - bl) * yp + (tr - tl) * xp + bl,
                )
            }
        } else {
            let xq = 1.0 - xp;
            if yp < xq {
                (
                    [bl - br, bl - tl, size],
                    (tl - bl) * yp + xq * (bl - br) + br,
                )
            } else {
                (
                    [tl - tr, br - tr, size],
                    br + (tl - tr) * xq + (tr - br) * yp,
                )
            }
        })
    }

    /// Ground height under world `(x, y)`: `TerrainBlock::getHeight(Point2F)` (`terrData.cc:~420`, the height
    /// of `bin:0x6173a0`). `None` over a hole. The field repeats outside the block.
    #[must_use]
    pub fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        self.normal_and_height(x - self.origin[0], y - self.origin[1])
            .map(|(_, height)| height)
    }

    /// `castRayBlock` for one level-0 square `(cx, cy)` over the parameter range `start_t..=end_t`
    /// (`bin:0x614f80`): the hit's `t` and unnormalised normal, if the segment crosses the surface there.
    fn cast_square(
        &self,
        ray: &BlockRay,
        cx: i32,
        cy: i32,
        start_t: f32,
        end_t: f32,
    ) -> Option<(f32, [f32; 3])> {
        let dz = ray.end[2] - ray.start[2];
        let start_z = start_t * dz + ray.start[2];
        let end_z = end_t * dz + ray.start[2];
        let c = self.corners(cx, cy);
        let low = c.bl.min(c.br).min(c.tl).min(c.tr);
        let high = c.bl.max(c.br).max(c.tl).max(c.tr);
        if start_z <= low && end_z <= low {
            return None;
        }
        if start_z >= high && end_z >= high {
            return None;
        }
        // Holes apply only in the primary block (`bin:0x614f80`: the flag test is skipped when the
        // coordinates differ from their masked values).
        if self.is_empty(cx, cy) && (0..256).contains(&cx) && (0..256).contains(&cy) {
            return None;
        }
        let xs = cell_f32(cx) * INV_SIDE;
        let ys = cell_f32(cy) * INV_SIDE;
        let (p1, p2, divider_y, point) = if Self::split45(cx, cy) {
            (
                [c.bl - c.br, c.br - c.tr, INV_SIDE],
                [c.tl - c.tr, c.bl - c.tl, INV_SIDE],
                -1.0,
                [xs, ys, c.bl],
            )
        } else {
            (
                [c.tl - c.tr, c.br - c.tr, INV_SIDE],
                [c.bl - c.br, c.bl - c.tl, INV_SIDE],
                1.0,
                [xs + INV_SIDE, ys, c.br],
            )
        };
        let plane1 = Plane::through(p1, point);
        let plane2 = Plane::through(p2, point);
        let divider = Plane::through([1.0, divider_y, 0.0], point);
        let t1 = plane1.intersect(ray.start, ray.end);
        let t2 = plane2.intersect(ray.start, ray.end);
        let td = divider.intersect(ray.start, ray.end);
        let d_start = divider.distance(ray.start);
        let d_end = divider.distance(ray.end);

        if (d_start >= 0.0 && d_end < 0.0) || (d_start < 0.0 && d_end >= 0.0) {
            let (first, second) = if d_start < 0.0 { (t2, t1) } else { (t1, t2) };
            if first > start_t && first <= td && first <= end_t {
                return Some((first, p1));
            }
            if second >= td && second >= start_t && second <= end_t {
                return Some((second, p2));
            }
            return None;
        }
        let (t, normal) = if d_start >= 0.0 { (t1, p1) } else { (t2, p2) };
        (t >= start_t && t <= end_t).then_some((t, normal))
    }

    /// `TerrainBlock::castRay` -> `castRayI(.., collideEmpty = false)` (`bin:0x6160c0`) plus the container's
    /// object-space transform: the first crossing of the terrain surface by the segment `from -> to`.
    ///
    /// The test is two-sided: a segment that starts under the surface still crosses it. `None` for a miss,
    /// a zero-length segment, a non-finite input or a segment that would visit more than
    /// 65 536 squares.
    #[must_use]
    pub fn cast_ray(&self, from: Vec3, to: Vec3) -> Option<RayHit> {
        let start = [
            from[0] - self.origin[0],
            from[1] - self.origin[1],
            from[2] - self.origin[2],
        ];
        let end = [
            to[0] - self.origin[0],
            to[1] - self.origin[1],
            to[2] - self.origin[2],
        ];
        if !start.iter().chain(&end).all(|v| v.is_finite()) {
            return None;
        }
        let (t, normal) = if same(start[0], end[0]) && same(start[1], end[1]) {
            self.cast_vertical(start, end)?
        } else {
            self.cast_slanted(start, end)?
        };
        // `m_point3F_interpolate` (`bin:0x5a62a0`, called from `Container::castRay`, `bin:0x5fc26d`): `1 - t` is
        // stored as an `f32`, then the x87 products and sum stay wider and are rounded once, at the store.
        #[expect(
            clippy::cast_possible_truncation,
            reason = "the original stores the x87 sum as an f32"
        )]
        let mix = |a: f32, b: f32| {
            let inverse = f64::from(1.0 - t);

            (f64::from(a) * inverse + f64::from(b) * f64::from(t)) as f32
        };
        Some(RayHit {
            t,
            point: [
                mix(from[0], to[0]),
                mix(from[1], to[1]),
                mix(from[2], to[2]),
            ],
            normal,
        })
    }

    /// The vertical-segment branch of `castRayI`: the height at the column against the segment's `z` range.
    fn cast_vertical(&self, start: [f32; 3], end: [f32; 3]) -> Option<(f32, [f32; 3])> {
        if same(start[2], end[2]) {
            return None;
        }
        let (normal, height) = self.normal_and_height(start[0], start[1])?;
        let t = (height - start[2]) / (end[2] - start[2]);
        (0.0..=1.0).contains(&t).then(|| (t, normalize(normal)))
    }

    /// The general branch of `castRayI`: walk the squares the segment crosses, nearest first.
    fn cast_slanted(&self, start: [f32; 3], end: [f32; 3]) -> Option<(f32, [f32; 3])> {
        let inv_block = 1.0 / (self.square_size * SIDE_F32);
        let ray = BlockRay {
            start: [start[0] * inv_block, start[1] * inv_block, start[2]],
            end: [end[0] * inv_block, end[1] * inv_block, end[2]],
        };
        // Cell indices are block coordinates times 256 (an exact scaling).
        let mut cx = floor_cell(ray.start[0] * SIDE_F32)?;
        let mut cy = floor_cell(ray.start[1] * SIDE_F32)?;
        if floor_cell(ray.end[0] * SIDE_F32).is_none()
            || floor_cell(ray.end[1] * SIDE_F32).is_none()
        {
            return None;
        }
        let (step_x, recip_x) = Self::axis(ray.start[0], ray.end[0]);
        let (step_y, recip_y) = Self::axis(ray.start[1], ray.end[1]);
        let mut start_t = 0.0_f32;
        for _ in 0..MAX_STEPS {
            let next_x = Self::next_crossing(ray.start[0], recip_x, cx, step_x);
            let next_y = Self::next_crossing(ray.start[1], recip_y, cy, step_y);
            let end_t = 1.0_f32.min(next_x).min(next_y);
            if let Some((t, normal)) = self.cast_square(&ray, cx, cy, start_t, end_t) {
                let scaled = [
                    normal[0],
                    normal[1],
                    normal[2] * (self.square_size * SIDE_F32),
                ];
                return Some((t, normalize(scaled)));
            }
            start_t = end_t;
            if end_t >= 1.0 {
                return None;
            }
            if next_x < next_y {
                cx += step_x;
            } else if next_y < next_x {
                cy += step_y;
            } else {
                cx += step_x;
                cy += step_y;
            }
        }
        None
    }

    /// The per-axis setup of `castRayI`: the cell step (`-1`, `0`, `1`) and `1 / delta`.
    fn axis(start: f32, end: f32) -> (i32, f32) {
        if same(start, end) {
            (0, 0.0)
        } else {
            (if end < start { -1 } else { 1 }, 1.0 / (end - start))
        }
    }

    /// `calcInterceptV` at the next cell edge, or `MAX_FLOAT` for an axis the segment does not move along
    /// (`calcInterceptNone`).
    fn next_crossing(start: f32, inv_delta: f32, cell: i32, step: i32) -> f32 {
        if step == 0 {
            return f32::MAX;
        }
        let edge = cell + i32::from(step == 1);
        (cell_f32(edge) * INV_SIDE - start) * inv_delta
    }
}

impl WorldQuery for TerrainWorld {
    /// The masks built at load.
    fn fluid_masks(&self) -> &[crate::fluid_mask::FluidMask] {
        &self.fluid
    }

    /// The terrain's triangles under the box (T-049), see `polys.rs`.
    fn collision_polygons(&self, min: Vec3, max: Vec3) -> Option<Vec<CollisionPoly>> {
        let mut polys = Vec::new();

        self.collision_polys(min, max, &mut polys);
        Some(polys)
    }

    /// Visits terrain triangles without allocating.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        self.visit_collision_polys(min, max, visit);
        Some(())
    }

    /// The terrain hit of the segment, or `None`. Statics and interiors are not part of this world.
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast_ray(from, to).map(|hit| WorldHit {
            t: hit.t,
            point: hit.point,
            normal: hit.normal,
        })
    }

    /// `HYPOTHESIS` rectangle test, see [`in_area_rect`].
    fn inside_mission_area(&self, position: Vec3) -> bool {
        in_area_rect(&self.area, position)
    }

    /// See [`TerrainWorld::ground_height`].
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        TerrainWorld::ground_height(self, x, y)
    }
}

mod polys;

#[cfg(test)]
mod tests;
