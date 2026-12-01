//! Interior (`InteriorInstance`) collision for the sim's world query (T-228).
//!
//! The original collides with an interior through three structures of the DIF's detail level 0, none of them
//! regenerated here; each is read straight from the parsed [`botzin_dif::Interior`] tables:
//!
//! - **Ray casts** (`castRay`, the projectile, spawn and coverage casts) walk the **BSP tree**
//!   (`bsp_nodes`, planes): `InteriorInstance::castRay` (`bin:0x588c30`, vtable slot `0x8c`) calls
//!   `Interior::castRay` (`bin:0x580730`), which descends `Interior::castRay_r` (`bin:0x580070`) with the plane
//!   side test of `bin:0x572960` (a point is in front at distance `>= 0.005`, behind at `<= -0.005`, otherwise
//!   on the plane) and the plane intersection of `bin:0x5729d0`. Only the *solid* leaves answer. Botzin's
//!   `InteriorInstance::castRay` then turns the normal into world space with `mTransformPlane`
//!   (`bin:0x5a7810`, the same step as Marble Blast's `InteriorInstance::castRay`; stock TGE 1.4 omits it).
//! - **Player movement** uses **convex hulls**: `InteriorInstance::buildConvex` (`bin:0x58ad70`, vtable slot
//!   `0x80`) moves the query box into object space (`mWorldToObj`, then the inverse scale), tests it against the
//!   detail's bounding box and asks `Interior::getIntersectingHulls` (`bin:0x5809e0`, the 16 x 16 **coordinate
//!   bins**, then the hull's `minX..maxZ` box) for the hulls. Each hull becomes an `InteriorConvex` whose
//!   `getPolyList` (stock `interiorCollision.cc:1529`; the binary's copy was not decompiled, `HYPOTHESIS` that it
//!   is stock) decodes the hull's **poly-list string** into polygons and planes.
//! - **Transforms**: `InteriorInstance`'s type mask is `0x4000009` (`InteriorObjectType | StaticObjectType |
//!   StaticRenderedObjectType`, `bin:0x58bf09`), so it is in the projectile (`0x801400d`), spawn
//!   (`game.cs:620`) and coverage (`radiusDamage.cs:27`) cast masks, and `Player::step` climbs its polygons like
//!   a `TSStatic`'s (they are `StaticObjectType`). The container (`bin:0x5fbff0`) moves a cast into object space
//!   with `mWorldToObj` and divides by the object's scale before calling the object, as for every `SceneObject`;
//!   `Container::castRay` then interpolates the world point from the returned `t`.
//!
//! The solid-leaf *face search* of stock `castRay_r` (which surface was hit, `RayInfo::face`) is not ported: no
//! rule reads it. The interest-normal filter of the poly lists (`AbstractPolyList::isInterestedInPlane`) is not
//! modelled either: every polygon whose mask is non-zero is emitted, a superset of what the original emits
//! for a list that registered an interest normal; `HYPOTHESIS` that the consumers (`ExtrudedPolyList`,
//! `ClippedPolyList`) reject those polygons themselves, as the stock sources do.
//!
//! Everything is `f32` with the original's operation order; sums that the x87 keeps in one register are computed
//! in `f64` and stored once, as the rest of the sim does (`crate::collide::store`).

use std::sync::Arc;

use botzin_dif::{BspNode, CoordBin, Interior, InteriorResource, Plane};
use botzin_dts_collision::{Affine, collide_line, inverse, mul_point, quat_matrix, world_box};
use botzin_game_schema::common::Vec3;
use thiserror::Error;

use crate::collide::store;
use crate::world::{CollisionFace, WorldHit};

/// `NumCoordBins`: the coordinate bins are a 16 by 16 grid (`interior.h`).
const BIN_COUNT: usize = 16;
/// `PlaneF::whichSide`'s thickness (`bin:0x73b9dc`, `0x73b9e0`: `+-0.005f`).
const SIDE_EPSILON: f32 = 0.005;
/// `PARALLEL_PLANE` (`bin:0x73b9e4`: `1e20f`), what `PlaneF::intersect` returns for a parallel segment.
const PARALLEL_PLANE: f32 = 1e20;
/// The shortest segment `Interior::castRay` computes a `t` for (`bin:0x73bd10`: the double `1e-6`).
const MIN_CAST_LENGTH: f64 = 1e-6;
/// `bin:0x723d78`: the double `0.0625`, the factor that turns a box length into a coordinate bin's size.
const BIN_FACTOR: f32 = 0.0625;
/// A plane index's flip bit (`Interior::planeIsFlipped`).
const PLANE_FLIPPED: u16 = 0x8000;
/// A BSP child index that is a leaf (`Interior::isBSPLeafIndex`).
const BSP_LEAF: u16 = 0x8000;
/// A BSP leaf index that is a solid leaf (`Interior::isBSPSolidLeaf`).
const BSP_SOLID: u16 = 0x4000;
/// The plane index `castRay_r` starts with: the segment has not crossed a plane yet (`bin:0x580730`).
const NO_PLANE: u16 = 0xffff;
/// `mDegToRad` for `f32`.
const DEG_TO_RAD: f32 = core::f32::consts::PI / 180.0;
/// How many distinct hulls one query remembers to avoid emitting a hull twice (the original tags each hull with a
/// search counter, `ConvexHull::searchTag`; a shared `&self` cannot, and a player-sized box meets a handful).
const SEEN_HULLS: usize = 256;

/// Why an interior's collision data could not be built.
#[derive(Debug, Error, PartialEq)]
pub enum InteriorError {
    /// The resource has no detail level.
    #[error("interior has no detail level")]
    NoDetailLevel,
    /// A table is the wrong size or an index points outside its table.
    #[error("interior table {0} is inconsistent")]
    Table(&'static str),
    /// A convex hull's poly-list string is truncated or indexes outside the hull's tables.
    #[error("poly-list string of hull {0} is malformed")]
    HullString(usize),
    /// A derived document is not a version-1 or version-2 `BZIC` document, or it is truncated or has trailing bytes.
    #[error("derived interior document is malformed")]
    Derived,
    /// A baked document's decoded polygons do not fit its hulls (T-530).
    #[error("baked interior polygons are inconsistent")]
    Baked,
}

/// The first four bytes of a derived interior document ([`InteriorCollision::encode`]).
const DERIVED_MAGIC: [u8; 4] = *b"BZIC";
/// The derived document's version.
const DERIVED_VERSION: u32 = 1;
/// The baked document's version ([`InteriorCollision::encode_baked`], T-530): version 1's tables, then every hull's
/// decoded polygons.
const BAKED_VERSION: u32 = 2;

/// A forward cursor over a derived document.
struct Input<'a> {
    /// The unread bytes.
    rest: &'a [u8],
}

impl Input<'_> {
    /// The next `count` bytes.
    fn take(&mut self, count: usize) -> Option<&[u8]> {
        let (head, tail) = self.rest.split_at_checked(count)?;

        self.rest = tail;
        Some(head)
    }

    /// A little-endian `u32`.
    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }

    /// A little-endian `f32`.
    fn f32(&mut self) -> Option<f32> {
        Some(f32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }

    /// Three `f32`.
    fn vec3(&mut self) -> Option<Vec3> {
        Some([self.f32()?, self.f32()?, self.f32()?])
    }

    /// A `u32` count and that many fixed-size records of `N` bytes, each read with `read`: the table is sliced out in
    /// one piece instead of field by field (T-530).
    fn records<const N: usize, T>(&mut self, read: impl Fn(&[u8; N]) -> T) -> Option<Vec<T>> {
        let count = usize::try_from(self.u32()?).ok()?;
        let (records, rest) = self.take(count.checked_mul(N)?)?.as_chunks::<N>();

        rest.is_empty().then(|| records.iter().map(read).collect())
    }

    /// A `u32` count and that many bytes.
    fn bytes(&mut self) -> Option<Vec<u8>> {
        let count = usize::try_from(self.u32()?).ok()?;

        Some(self.take(count)?.to_vec())
    }
}

/// The little-endian `f32` at byte `at` of `record`, 0 past its end.
fn f32_at<const N: usize>(record: &[u8; N], at: usize) -> f32 {
    f32::from_le_bytes(word_at(record, at))
}

/// The little-endian `u32` at byte `at` of `record`, 0 past its end.
fn u32_at<const N: usize>(record: &[u8; N], at: usize) -> u32 {
    u32::from_le_bytes(word_at(record, at))
}

/// The little-endian `u16` at byte `at` of `record`, 0 past its end.
fn u16_at<const N: usize>(record: &[u8; N], at: usize) -> u16 {
    record
        .get(at..at + 2)
        .and_then(|bytes| bytes.try_into().ok())
        .map_or(0, u16::from_le_bytes)
}

/// The four bytes at byte `at` of `record`, zero past its end.
fn word_at<const N: usize>(record: &[u8; N], at: usize) -> [u8; 4] {
    record
        .get(at..at + 4)
        .and_then(|bytes| bytes.try_into().ok())
        .unwrap_or_default()
}

/// One polygon of a convex hull, in the interior's own space, with the plane it is emitted with.
#[derive(Clone, Debug, PartialEq)]
pub struct ObjectPoly {
    /// The loop of corners, in the poly-list string's order.
    pub points: Vec<Vec3>,
    /// The plane, as `InteriorConvex::getPolyList` adds it: the stored plane, negated when its index is flipped.
    pub plane: Plane,
}

/// The part of a `ConvexHull` that collision reads: the box `getIntersectingHulls` tests (`minX, maxX, minY, maxY,
/// minZ, maxZ`) and where the hull's poly-list string and its plane and point index lists start.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hull {
    /// `minX, maxX, minY, maxY, minZ, maxZ`.
    pub bounds: [f32; 6],
    /// `polyListPlaneStart`.
    pub poly_list_plane_start: u32,
    /// `polyListPointStart`.
    pub poly_list_point_start: u32,
    /// `polyListStringStart`.
    pub poly_list_string_start: u32,
}

/// One polygon of [`HullPolys`]: where its corners end in [`HullPolys::corners`] and its plane.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct FlatPoly {
    /// One past its last corner.
    end: usize,
    /// Its `mPolyListPlanes` entry: the plane index with the flip bit, which `oriented_plane` turns into the plane it
    /// is emitted with ([`ObjectPoly::plane`]).
    plane: u16,
}

/// Every hull's polygons ([`InteriorCollision::hull_polys`] for every hull), flat and by index: the corners polygon
/// after polygon as indices into `mPoints`, the polygons hull after hull, and where each hull's polygons end. Decoded
/// once when the tables are checked, so placing the interior moves each point and plane into the world once and
/// gathers the corners (T-530: placing deadcolony's interiors decoded every hull string again per placement, moved
/// every corner of every polygon and allocated two vectors per polygon).
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct HullPolys {
    /// The corners of every polygon, as indices into `mPoints`.
    corners: Vec<u32>,
    /// Every polygon.
    polys: Vec<FlatPoly>,
    /// One past each hull's last polygon.
    hulls: Vec<usize>,
}

/// Whether the ranges ending at `ends` follow each other inside `0..=last` and the last ends at `last` (a baked
/// document's hull and polygon ranges, T-530).
fn ascending(mut ends: impl Iterator<Item = usize>, last: usize) -> bool {
    let mut previous = 0;

    ends.all(|end| {
        let fits = end >= previous && end <= last;

        previous = end;
        fits
    }) && previous == last
}

/// The tables of one interior's detail level 0 that collision reads (T-228), copied from the parsed DIF.
#[derive(Clone, Debug)]
pub struct InteriorCollision {
    /// `Interior::mBoundingBox`: minimum then maximum corner.
    pub(crate) bounds: [Vec3; 2],
    /// `mPlanes`.
    pub(crate) planes: Vec<Plane>,
    /// `mPoints`.
    pub(crate) points: Vec<Vec3>,
    /// `mBSPNodes`.
    pub(crate) bsp_nodes: Vec<BspNode>,
    /// `mConvexHulls`.
    pub(crate) hulls: Vec<Hull>,
    /// `mPolyListPlanes`.
    pub(crate) poly_list_planes: Vec<u16>,
    /// `mPolyListPoints`.
    pub(crate) poly_list_points: Vec<u32>,
    /// `mPolyListStrings`.
    pub(crate) poly_list_strings: Vec<u8>,
    /// `mCoordBins`: 16 x 16, indexed `x * 16 + y`.
    pub(crate) coord_bins: Vec<CoordBin>,
    /// `mCoordBinIndices`.
    pub(crate) coord_bin_indices: Vec<u16>,
    /// Every hull's polygons, decoded by `Self::validated` (empty before; they follow from the tables, so equality
    /// ignores them).
    pub(crate) decoded: HullPolys,
}

impl PartialEq for InteriorCollision {
    /// The interiors collide alike: the tables the queries read and every hull's polygons are equal. The poly lists
    /// are not compared: they only decode the polygons, and a baked document leaves them out (T-530).
    fn eq(&self, other: &Self) -> bool {
        self.bounds == other.bounds
            && self.planes == other.planes
            && self.points == other.points
            && self.bsp_nodes == other.bsp_nodes
            && self.hulls == other.hulls
            && self.coord_bins == other.coord_bins
            && self.coord_bin_indices == other.coord_bin_indices
            && self.decoded == other.decoded
    }
}

/// The hit `castRay_r` fills in: the segment's end point in the solid leaf and the plane normal.
#[derive(Clone, Copy, Debug)]
struct Cast {
    /// `RayInfo::point`, in object space.
    point: Vec3,
    /// `RayInfo::normal`, in object space.
    normal: Vec3,
}

/// `PlaneF::distToPlane`: dot and offset in one extended expression, stored once.
fn distance(plane: &Plane, p: Vec3) -> f32 {
    store(
        f64::from(p[2]) * f64::from(plane[2])
            + f64::from(p[0]) * f64::from(plane[0])
            + f64::from(p[1]) * f64::from(plane[1])
            + f64::from(plane[3]),
    )
}

/// `PlaneF::whichSide` (`bin:0x572960`): `1` in front, `-1` behind, `0` on the plane.
fn side(plane: &Plane, p: Vec3) -> i32 {
    let dist = distance(plane, p);

    if dist >= SIDE_EPSILON {
        1
    } else if dist <= -SIDE_EPSILON {
        -1
    } else {
        0
    }
}

/// `PlaneF::intersect(s, e)` (`bin:0x5729d0`): the fraction along `s -> e` where the plane is crossed.
fn intersect(plane: &Plane, s: Vec3, e: Vec3) -> f32 {
    let den = store(
        f64::from(e[2] - s[2]) * f64::from(plane[2])
            + f64::from(e[1] - s[1]) * f64::from(plane[1])
            + f64::from(plane[0]) * f64::from(e[0] - s[0]),
    );

    if den == 0.0 {
        return PARALLEL_PLANE;
    }
    store(
        -(f64::from(s[2]) * f64::from(plane[2])
            + f64::from(s[1]) * f64::from(plane[1])
            + f64::from(s[0]) * f64::from(plane[0])
            + f64::from(plane[3]))
            / f64::from(den),
    )
}

/// `Point3F::interpolate(from, to, f)`: `from * (1 - f) + to * f` per component.
fn interpolate(from: Vec3, to: Vec3, f: f32) -> Vec3 {
    let inverse = 1.0 - f;

    [
        from[0] * inverse + to[0] * f,
        from[1] * inverse + to[1] * f,
        from[2] * inverse + to[2] * f,
    ]
}

/// `Point3F::normalize` (`bin:0x9019a0`, `m_point3F_normalize_C`): scale by `1 / sqrt(x*x + y*y + z*z)`, a zero
/// vector stays zero.
fn normalize(v: Vec3) -> Vec3 {
    let squared = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];

    if squared == 0.0 {
        return v;
    }
    let factor = store(1.0 / f64::from(squared).sqrt());

    [v[0] * factor, v[1] * factor, v[2] * factor]
}

/// `Point3F::operator==`: every component equal.
#[expect(clippy::float_cmp, reason = "the original compares the floats exactly")]
fn same_point(a: Vec3, b: Vec3) -> bool {
    a == b
}

/// `Box3F::isOverlapped`: the boxes touch or intersect.
fn overlapped(a: &[Vec3; 2], b: &[Vec3; 2]) -> bool {
    a[0].iter()
        .zip(&a[1])
        .zip(b[0].iter().zip(&b[1]))
        .all(|((a_min, a_max), (b_min, b_max))| b_min <= a_max && b_max >= a_min)
}

/// `m_matF_x_box3F_C`: the axis-aligned box of `min..max` moved by `m` (Graphics Gems I, pp 548-550), summed row by
/// row from the translation.
fn transform_box(m: &Affine, min: Vec3, max: Vec3) -> [Vec3; 2] {
    let mut out_min = [m[0][3], m[1][3], m[2][3]];
    let mut out_max = out_min;

    for (row, (lo, hi)) in m.iter().zip(out_min.iter_mut().zip(out_max.iter_mut())) {
        for (cell, (small, large)) in row.iter().zip(min.iter().zip(&max)) {
            let a = cell * small;
            let b = cell * large;

            if a < b {
                *lo += a;
                *hi += b;
            } else {
                *lo += b;
                *hi += a;
            }
        }
    }
    [out_min, out_max]
}

/// `m_matF_x_scale_x_planeF_C` (`bin:0x5a7810`, `math/mMath_C.cc:577`): a plane moved by the matrix `m` and the
/// scale `s`. The normal is `R * (n / s)` normalised (the inverse transpose of `m * s`), the point the plane passes
/// through `n * -d` is scaled, then moved by `m`; the offset follows from the two.
pub(crate) fn transform_plane(m: &Affine, s: Vec3, plane: &Plane) -> (Vec3, f32) {
    let n = [plane[0], plane[1], plane[2]];
    let inverse_scale = [1.0 / s[0], 1.0 / s[1], 1.0 / s[2]];
    // `invTrMatrix.mul(invScale)`: column j of the rotation divided by the scale of axis j, then `mulP`.
    let rotated = |row: &[f32; 4]| {
        row[0] * inverse_scale[0] * n[0]
            + row[1] * inverse_scale[1] * n[1]
            + row[2] * inverse_scale[2] * n[2]
    };
    let normal = normalize([rotated(&m[0]), rotated(&m[1]), rotated(&m[2])]);
    let anchor = [
        n[0] * -plane[3] * s[0],
        n[1] * -plane[3] * s[1],
        n[2] * -plane[3] * s[2],
    ];
    let moved = mul_point(m, anchor);
    let offset = -store(
        f64::from(moved[0]) * f64::from(normal[0])
            + f64::from(moved[1]) * f64::from(normal[1])
            + f64::from(moved[2]) * f64::from(normal[2]),
    );

    (normal, offset)
}

impl InteriorCollision {
    /// Copies the collision tables of `resource`'s detail level 0 and checks every index they hold, so a query
    /// never reads outside a table.
    ///
    /// # Errors
    ///
    /// [`InteriorError`] when there is no detail level, a table is the wrong size or an index is out of range.
    pub fn from_resource(resource: &InteriorResource) -> Result<Self, InteriorError> {
        let detail = resource
            .detail_levels
            .first()
            .ok_or(InteriorError::NoDetailLevel)?;

        Self::from_interior(detail)
    }

    /// [`Self::from_resource`] for one parsed detail level.
    ///
    /// # Errors
    ///
    /// As [`Self::from_resource`].
    pub fn from_interior(interior: &Interior) -> Result<Self, InteriorError> {
        Self {
            bounds: [interior.bounding_box.min, interior.bounding_box.max],
            planes: interior.planes.clone(),
            points: interior.points.clone(),
            bsp_nodes: interior.bsp_nodes.clone(),
            hulls: interior
                .convex_hulls
                .iter()
                .map(|hull| Hull {
                    bounds: hull.bounds,
                    poly_list_plane_start: hull.poly_list_plane_start,
                    poly_list_point_start: hull.poly_list_point_start,
                    poly_list_string_start: hull.poly_list_string_start,
                })
                .collect(),
            poly_list_planes: interior.poly_list_planes.clone(),
            poly_list_points: interior.poly_list_points.clone(),
            poly_list_strings: interior.poly_list_strings.clone(),
            coord_bins: interior.coord_bins.clone(),
            coord_bin_indices: interior.coord_bin_indices.clone(),
            decoded: HullPolys::default(),
        }
        .validated()
    }

    /// Checks the sizes and indices every query and every hull decode relies on.
    ///
    /// # Errors
    ///
    /// [`InteriorError::Table`] or [`InteriorError::HullString`] for the first table that is inconsistent.
    pub(crate) fn validated(mut self) -> Result<Self, InteriorError> {
        self.check_tables()?;
        self.decoded = self.decode_hulls()?;
        Ok(self)
    }

    /// The table checks of `Self::validated`: the coordinate bins and the BSP tree's indices.
    ///
    /// # Errors
    ///
    /// [`InteriorError::Table`] for the first table that is inconsistent.
    fn check_tables(&self) -> Result<(), InteriorError> {
        if self.coord_bins.len() != BIN_COUNT * BIN_COUNT {
            return Err(InteriorError::Table("coordinate bins"));
        }
        for bin in &self.coord_bins {
            let start = usize::try_from(bin.bin_start).unwrap_or(usize::MAX);
            let end = start.saturating_add(usize::try_from(bin.bin_count).unwrap_or(usize::MAX));

            if end > self.coord_bin_indices.len() {
                return Err(InteriorError::Table("coordinate bin indices"));
            }
        }
        if self
            .coord_bin_indices
            .iter()
            .any(|hull| usize::from(*hull) >= self.hulls.len())
        {
            return Err(InteriorError::Table("coordinate bin hull index"));
        }
        for node in &self.bsp_nodes {
            if usize::from(node.plane_index & !PLANE_FLIPPED) >= self.planes.len() {
                return Err(InteriorError::Table("bsp plane index"));
            }
            for child in [node.front_index, node.back_index] {
                if child & BSP_LEAF == 0 && usize::from(child) >= self.bsp_nodes.len() {
                    return Err(InteriorError::Table("bsp child index"));
                }
            }
        }
        Ok(())
    }

    /// Decodes every hull's poly-list string ([`Self::hull_polys`]), hull after hull.
    ///
    /// # Errors
    ///
    /// [`InteriorError::HullString`] for the first hull whose string or index lists do not hold what it reads.
    fn decode_hulls(&self) -> Result<HullPolys, InteriorError> {
        let mut decoded = HullPolys::default();

        for index in 0..self.hulls.len() {
            self.decode_hull(index, &mut decoded)?;
            decoded.hulls.push(decoded.polys.len());
        }
        Ok(decoded)
    }

    /// `Interior::getPlane(index)` (the flip bit cleared) with the sign the poly list uses: negated when flipped.
    fn oriented_plane(&self, index: u16) -> Option<Plane> {
        let plane = *self.planes.get(usize::from(index & !PLANE_FLIPPED))?;

        Some(if index & PLANE_FLIPPED == 0 {
            plane
        } else {
            [-plane[0], -plane[1], -plane[2], -plane[3]]
        })
    }

    /// The polygons `InteriorConvex::getPolyList` emits for hull `index` (stock `interiorCollision.cc:1529`), for a
    /// list that is interested in every plane: the string's plane masks are OR-ed into the interest mask and a
    /// polygon is emitted when its own mask meets it.
    ///
    /// The string is `u8 numPlanes, u8 planeMask[numPlanes], u16 (big endian) numPoints, u8 pointMask[numPoints],
    /// u8 numSurfaces`, then per surface `u8 numPoints, u8 mask, u8 plane` and `numPoints` big-endian `u16` indices
    /// into the hull's point list (`Interior::processHullPolyLists`, `interior.cc:1471`).
    ///
    /// # Errors
    ///
    /// [`InteriorError::HullString`] when the hull, its string or its index lists do not hold what it reads.
    pub fn hull_polys(&self, index: usize) -> Result<Vec<ObjectPoly>, InteriorError> {
        let mut fresh = HullPolys::default();
        let (polys, corners, mut start) = if self.decoded.hulls.len() == self.hulls.len() {
            // Decoded already (a checked or baked interior): the hull's range of them.
            let held = &self.decoded;
            let end = *held
                .hulls
                .get(index)
                .ok_or(InteriorError::HullString(index))?;
            let first = index
                .checked_sub(1)
                .and_then(|before| held.hulls.get(before))
                .copied()
                .unwrap_or(0);
            let start = first
                .checked_sub(1)
                .and_then(|before| held.polys.get(before))
                .map_or(0, |poly| poly.end);

            (
                held.polys.get(first..end).unwrap_or_default(),
                held.corners.as_slice(),
                start,
            )
        } else {
            self.decode_hull(index, &mut fresh)?;
            (fresh.polys.as_slice(), fresh.corners.as_slice(), 0)
        };

        Ok(polys
            .iter()
            .map(|poly| {
                let points = corners
                    .get(start..poly.end)
                    .unwrap_or_default()
                    .iter()
                    .filter_map(|corner| self.points.get(usize::try_from(*corner).ok()?).copied())
                    .collect();

                start = poly.end;
                ObjectPoly {
                    points,
                    plane: self.oriented_plane(poly.plane).unwrap_or_default(),
                }
            })
            .collect())
    }

    /// Appends hull `index`'s polygons ([`Self::hull_polys`]) to `out`: their corners to `out.corners`, the polygons to
    /// `out.polys`, both by index once the index is checked. On an error `out` holds part of the hull.
    ///
    /// # Errors
    ///
    /// As [`Self::hull_polys`].
    fn decode_hull(&self, index: usize, out: &mut HullPolys) -> Result<(), InteriorError> {
        let bad = || InteriorError::HullString(index);
        let hull = self.hulls.get(index).ok_or_else(bad)?;
        let start = usize::try_from(hull.poly_list_string_start).map_err(|_| bad())?;
        let string = self.poly_list_strings.get(start..).ok_or_else(bad)?;
        let mut at = 0_usize;
        let mut byte = || -> Result<usize, InteriorError> {
            let value = *string.get(at).ok_or_else(bad)?;

            at += 1;
            Ok(usize::from(value))
        };
        let plane_count = byte()?;

        if plane_count == 0 {
            // `if (numPlanes == 0) return;`: a hull without collision surfaces.
            return Ok(());
        }
        let mut interest = 0_usize;

        for _ in 0..plane_count {
            interest |= byte()?;
        }
        let point_count = (byte()? << 8) | byte()?;

        for _ in 0..point_count {
            let _ = byte()?;
        }
        let surface_count = byte()?;
        let plane_start = usize::try_from(hull.poly_list_plane_start).map_err(|_| bad())?;
        let point_start = usize::try_from(hull.poly_list_point_start).map_err(|_| bad())?;

        out.polys.reserve(surface_count);
        for _ in 0..surface_count {
            let corners = byte()?;
            let mask = byte()?;
            let plane_slot = byte()?;
            let interested = interest & mask != 0;

            for _ in 0..corners {
                let slot = (byte()? << 8) | byte()?;

                if !interested {
                    continue;
                }
                let point_index = *self
                    .poly_list_points
                    .get(point_start + slot)
                    .ok_or_else(bad)?;

                if usize::try_from(point_index).map_or(true, |at| at >= self.points.len()) {
                    return Err(bad());
                }
                out.corners.push(point_index);
            }
            if !interested {
                // A superfluous polygon: the list is not interested, skip its corners.
                continue;
            }
            let plane_index = *self
                .poly_list_planes
                .get(plane_start + plane_slot)
                .ok_or_else(bad)?;

            if self.oriented_plane(plane_index).is_none() {
                return Err(bad());
            }
            out.polys.push(FlatPoly {
                end: out.corners.len(),
                plane: plane_index,
            });
        }
        Ok(())
    }

    /// The hulls `Interior::getIntersectingHulls` finds for the object-space box `min..max`, in its order.
    #[must_use]
    pub fn hulls_in(&self, min: Vec3, max: Vec3) -> Vec<usize> {
        let mut hulls = Vec::new();

        self.intersecting_hulls(&[min, max], &mut |hull| hulls.push(hull));
        hulls
    }

    /// The tables as the compact document the validator holds (INV-NET-010): `BZIC`, a version word, then every
    /// table as little-endian counts and values. It holds only what collision reads; nothing of the original DIF's
    /// geometry for drawing, lightmaps or materials is in it. An interior read from a baked document has no poly lists
    /// to write: bake it again ([`Self::encode_baked`]).
    #[must_use]
    pub fn encode(&self) -> Vec<u8> {
        self.encode_version(DERIVED_VERSION)
    }

    /// The document of [`Self::encode`] with every hull's polygons decoded after the tables instead of the poly lists
    /// they decode from (version 2), so reading it skips decoding the hulls' poly-list strings, the costliest part of
    /// reading an interior (T-530: deadcolony's four interiors). `sim-derive stage` bakes the validator's shapes this way from the derived documents; the polygons
    /// are the ones this sim decodes from the tables ([`Self::hull_polys`]), so the interior reads back equal.
    #[must_use]
    pub fn encode_baked(&self) -> Vec<u8> {
        let mut out = self.encode_version(BAKED_VERSION);
        let decoded = if self.decoded.hulls.len() == self.hulls.len() {
            None
        } else {
            self.decode_hulls().ok()
        };
        let decoded = decoded.as_ref().unwrap_or(&self.decoded);
        let count = |out: &mut Vec<u8>, len: usize| {
            out.extend_from_slice(&u32::try_from(len).unwrap_or(u32::MAX).to_le_bytes());
        };
        let word = |out: &mut Vec<u8>, value: usize| {
            out.extend_from_slice(&u32::try_from(value).unwrap_or(u32::MAX).to_le_bytes());
        };

        count(&mut out, decoded.corners.len());
        for corner in &decoded.corners {
            out.extend_from_slice(&corner.to_le_bytes());
        }
        count(&mut out, decoded.polys.len());
        for poly in &decoded.polys {
            word(&mut out, poly.end);
            out.extend_from_slice(&poly.plane.to_le_bytes());
        }
        count(&mut out, decoded.hulls.len());
        for end in &decoded.hulls {
            word(&mut out, *end);
        }
        out
    }

    /// The tables under `version`'s header.
    fn encode_version(&self, version: u32) -> Vec<u8> {
        let mut out = Vec::new();
        let count = |out: &mut Vec<u8>, len: usize| {
            out.extend_from_slice(&u32::try_from(len).unwrap_or(u32::MAX).to_le_bytes());
        };
        let floats = |out: &mut Vec<u8>, values: &[f32]| {
            for value in values {
                out.extend_from_slice(&value.to_le_bytes());
            }
        };

        out.extend_from_slice(&DERIVED_MAGIC);
        out.extend_from_slice(&version.to_le_bytes());
        floats(&mut out, &self.bounds[0]);
        floats(&mut out, &self.bounds[1]);
        count(&mut out, self.planes.len());
        for plane in &self.planes {
            floats(&mut out, plane);
        }
        count(&mut out, self.points.len());
        for point in &self.points {
            floats(&mut out, point);
        }
        count(&mut out, self.bsp_nodes.len());
        for node in &self.bsp_nodes {
            for word in [node.plane_index, node.front_index, node.back_index] {
                out.extend_from_slice(&word.to_le_bytes());
            }
        }
        count(&mut out, self.hulls.len());
        for hull in &self.hulls {
            floats(&mut out, &hull.bounds);
            for word in [
                hull.poly_list_plane_start,
                hull.poly_list_point_start,
                hull.poly_list_string_start,
            ] {
                out.extend_from_slice(&word.to_le_bytes());
            }
        }
        // A baked document leaves the poly lists out: they only decode the hulls' polygons, which it carries.
        let baked = version == BAKED_VERSION;
        let (planes, points, strings): (&[u16], &[u32], &[u8]) = if baked {
            (&[], &[], &[])
        } else {
            (
                &self.poly_list_planes,
                &self.poly_list_points,
                &self.poly_list_strings,
            )
        };

        count(&mut out, planes.len());
        for word in planes {
            out.extend_from_slice(&word.to_le_bytes());
        }
        count(&mut out, points.len());
        for word in points {
            out.extend_from_slice(&word.to_le_bytes());
        }
        count(&mut out, strings.len());
        out.extend_from_slice(strings);
        count(&mut out, self.coord_bins.len());
        for bin in &self.coord_bins {
            out.extend_from_slice(&bin.bin_start.to_le_bytes());
            out.extend_from_slice(&bin.bin_count.to_le_bytes());
        }
        count(&mut out, self.coord_bin_indices.len());
        for word in &self.coord_bin_indices {
            out.extend_from_slice(&word.to_le_bytes());
        }
        out
    }

    /// Whether `bytes` start like a document [`Self::encode`] wrote.
    #[must_use]
    pub fn is_derived(bytes: &[u8]) -> bool {
        bytes.starts_with(&DERIVED_MAGIC)
    }

    /// Reads a document [`Self::encode`] or [`Self::encode_baked`] wrote and checks its tables like
    /// [`Self::from_resource`] does; a baked document's polygons are taken as decoded once their ranges fit the hulls.
    ///
    /// # Errors
    ///
    /// [`InteriorError::Derived`] when the bytes are not a version-1 or version-2 document or end early or carry extra
    /// bytes, [`InteriorError::Baked`] when baked polygons do not fit, and the table errors of `Self::validated`
    /// otherwise.
    pub fn decode(bytes: &[u8]) -> Result<Self, InteriorError> {
        let mut input = Input { rest: bytes };
        let bad = || InteriorError::Derived;

        if input.take(4).ok_or_else(bad)? != DERIVED_MAGIC {
            return Err(InteriorError::Derived);
        }
        let baked = match input.u32().ok_or_else(bad)? {
            DERIVED_VERSION => false,
            BAKED_VERSION => true,
            _ => return Err(InteriorError::Derived),
        };
        let low = input.vec3().ok_or_else(bad)?;
        let high = input.vec3().ok_or_else(bad)?;
        let planes = input
            .records(|r: &[u8; 16]| [f32_at(r, 0), f32_at(r, 4), f32_at(r, 8), f32_at(r, 12)])
            .ok_or_else(bad)?;
        let points = input
            .records(|r: &[u8; 12]| [f32_at(r, 0), f32_at(r, 4), f32_at(r, 8)])
            .ok_or_else(bad)?;
        let bsp_nodes = input
            .records(|r: &[u8; 6]| BspNode {
                plane_index: u16_at(r, 0),
                front_index: u16_at(r, 2),
                back_index: u16_at(r, 4),
            })
            .ok_or_else(bad)?;
        let hulls = input
            .records(|r: &[u8; 36]| Hull {
                bounds: [
                    f32_at(r, 0),
                    f32_at(r, 4),
                    f32_at(r, 8),
                    f32_at(r, 12),
                    f32_at(r, 16),
                    f32_at(r, 20),
                ],
                poly_list_plane_start: u32_at(r, 24),
                poly_list_point_start: u32_at(r, 28),
                poly_list_string_start: u32_at(r, 32),
            })
            .ok_or_else(bad)?;
        let poly_list_planes = input.records(|r: &[u8; 2]| u16_at(r, 0)).ok_or_else(bad)?;
        let poly_list_points = input.records(|r: &[u8; 4]| u32_at(r, 0)).ok_or_else(bad)?;
        let poly_list_strings = input.bytes().ok_or_else(bad)?;
        let coord_bins = input
            .records(|r: &[u8; 8]| CoordBin {
                bin_start: u32_at(r, 0),
                bin_count: u32_at(r, 4),
            })
            .ok_or_else(bad)?;
        let coord_bin_indices = input.records(|r: &[u8; 2]| u16_at(r, 0)).ok_or_else(bad)?;
        let decoded = if baked {
            // An end past `usize` reads as `usize::MAX` and fails the range checks.
            let end = |word: u32| usize::try_from(word).unwrap_or(usize::MAX);
            let corners = input.records(|r: &[u8; 4]| u32_at(r, 0)).ok_or_else(bad)?;
            let polys = input
                .records(|r: &[u8; 6]| FlatPoly {
                    end: end(u32_at(r, 0)),
                    plane: u16_at(r, 4),
                })
                .ok_or_else(bad)?;
            let hulls = input
                .records(|r: &[u8; 4]| end(u32_at(r, 0)))
                .ok_or_else(bad)?;

            Some(HullPolys {
                corners,
                polys,
                hulls,
            })
        } else {
            None
        };

        if !input.rest.is_empty() {
            return Err(InteriorError::Derived);
        }
        let collision = Self {
            bounds: [low, high],
            planes,
            points,
            bsp_nodes,
            hulls,
            poly_list_planes,
            poly_list_points,
            poly_list_strings,
            coord_bins,
            coord_bin_indices,
            decoded: HullPolys::default(),
        };

        match decoded {
            None => collision.validated(),
            Some(decoded) => collision.baked(decoded),
        }
    }

    /// Takes `decoded` as the hulls' polygons after the table checks of `Self::validated`, once its ranges and indices
    /// fit: one end per hull, polygons and corners in order, nothing past the end, every corner a point and every
    /// plane a plane. The polygons are what `sim-derive stage`
    /// decoded from these tables with this sim (the document is the staged one whose hash the manifest holds).
    ///
    /// # Errors
    ///
    /// The table errors of `Self::validated`, or [`InteriorError::Baked`].
    fn baked(mut self, decoded: HullPolys) -> Result<Self, InteriorError> {
        self.check_tables()?;
        let points = self.points.len();

        if decoded.hulls.len() != self.hulls.len()
            || !ascending(decoded.hulls.iter().copied(), decoded.polys.len())
            || !ascending(
                decoded.polys.iter().map(|poly| poly.end),
                decoded.corners.len(),
            )
            || decoded
                .corners
                .iter()
                .any(|corner| usize::try_from(*corner).map_or(true, |at| at >= points))
            || decoded
                .polys
                .iter()
                .any(|poly| self.oriented_plane(poly.plane).is_none())
        {
            return Err(InteriorError::Baked);
        }
        self.decoded = decoded;
        Ok(self)
    }

    /// The number of convex hulls.
    #[must_use]
    pub fn hull_count(&self) -> usize {
        self.hulls.len()
    }

    /// The detail level's bounding box, `[min, max]` (`Interior::mBoundingBox`).
    #[must_use]
    pub const fn bounds(&self) -> [Vec3; 2] {
        self.bounds
    }

    /// `Interior::getIntersectingHulls` (`bin:0x5809e0`): calls `visit` with every hull whose box meets `query`
    /// (object space), in the order the coordinate bins list them, each once.
    fn intersecting_hulls(&self, query: &[Vec3; 2], visit: &mut dyn FnMut(usize)) {
        let [min, max] = self.bounds;
        let x_size = (max[0] - min[0]) * BIN_FACTOR;
        let y_size = (max[1] - min[1]) * BIN_FACTOR;
        let low_x = if query[0][0] < min[0] {
            min[0]
        } else {
            query[0][0]
        };
        let low_y = if query[0][1] < min[1] {
            min[1]
        } else {
            query[0][1]
        };
        let high_x = if query[1][0] < max[0] {
            query[1][0]
        } else {
            max[0]
        };
        let high_y = if query[1][1] < max[1] {
            query[1][1]
        } else {
            max[1]
        };
        let bin = |value: f32, origin: f32, size: f32, up: bool| -> usize {
            let cell = f64::from((value - origin) / size);
            let cell = if up { cell.ceil() } else { cell.floor() };

            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "`FUN_006a5f40` truncates to an int; the value is clamped to 0..=16 first"
            )]
            let clamped = cell.clamp(0.0, 16.0) as usize;

            clamped
        };
        let (start_x, end_x) = (
            bin(low_x, min[0], x_size, false),
            bin(high_x, min[0], x_size, true),
        );
        let (start_y, end_y) = (
            bin(low_y, min[1], y_size, false),
            bin(high_y, min[1], y_size, true),
        );
        let mut seen = [0_u16; SEEN_HULLS];
        let mut seen_count = 0_usize;

        for x in start_x..end_x {
            for y in start_y..end_y {
                let Some(cell) = self.coord_bins.get(x * BIN_COUNT + y) else {
                    continue;
                };
                let start = usize::try_from(cell.bin_start).unwrap_or(usize::MAX);
                let count = usize::try_from(cell.bin_count).unwrap_or(0);

                for slot in start..start.saturating_add(count) {
                    let Some(&hull_index) = self.coord_bin_indices.get(slot) else {
                        continue;
                    };
                    let Some(hull) = self.hulls.get(usize::from(hull_index)) else {
                        continue;
                    };
                    let [min_x, max_x, min_y, max_y, min_z, max_z] = hull.bounds;
                    let apart = min_x > query[1][0]
                        || min_y > query[1][1]
                        || min_z > query[1][2]
                        || query[0][0] > max_x
                        || query[0][1] > max_y
                        || query[0][2] > max_z;

                    if apart {
                        continue;
                    }
                    if seen.iter().take(seen_count).any(|s| *s == hull_index) {
                        continue;
                    }
                    if let Some(slot) = seen.get_mut(seen_count) {
                        *slot = hull_index;
                        seen_count += 1;
                    }
                    visit(usize::from(hull_index));
                }
            }
        }
    }

    /// `Interior::castRay_r` (`bin:0x580070`): the first solid leaf the object-space segment `s -> e` enters.
    /// `node` is a BSP child index, `plane` the last plane the segment crossed ([`NO_PLANE`] before any).
    fn cast_node(&self, node: u16, plane: u16, s: Vec3, e: Vec3) -> Option<Cast> {
        let mut node = node;

        while node & BSP_LEAF == 0 {
            let current = self.bsp_nodes.get(usize::from(node))?;
            let node_plane = self
                .planes
                .get(usize::from(current.plane_index & !PLANE_FLIPPED))?;
            let (start_side, end_side) = (side(node_plane, s), side(node_plane, e));

            match end_side + 4 + start_side * 3 {
                // Back/back, back/on, on/back.
                0 | 1 | 3 => node = current.back_index,
                // Front/front, front/on, on/front.
                5 | 7 | 8 => node = current.front_index,
                // Back to front: the back half first, then the front half, which remembers this node's plane.
                2 => {
                    let ip = interpolate(s, e, intersect(node_plane, s, e));

                    return self
                        .cast_node(current.back_index, plane, s, ip)
                        .or_else(|| {
                            self.cast_node(current.front_index, current.plane_index, ip, e)
                        });
                }
                // Front to back.
                6 => {
                    let ip = interpolate(s, e, intersect(node_plane, s, e));

                    return self
                        .cast_node(current.front_index, plane, s, ip)
                        .or_else(|| {
                            self.cast_node(current.back_index, current.plane_index, ip, e)
                        });
                }
                // On/on: the segment lies in the plane; try the back subtree, then the front, only if they are nodes.
                4 => {
                    if current.back_index & BSP_LEAF == 0
                        && let Some(hit) = self.cast_node(current.back_index, plane, s, e)
                    {
                        return Some(hit);
                    }
                    if current.front_index & BSP_LEAF != 0 {
                        return None;
                    }
                    return self.cast_node(current.front_index, plane, s, e);
                }
                _ => return None,
            }
        }
        if node & BSP_SOLID == 0 {
            return None;
        }
        let normal = if plane == NO_PLANE {
            // The segment started inside the solid.
            if same_point(s, e) {
                [0.0, 0.0, 1.0]
            } else {
                normalize([s[0] - e[0], s[1] - e[1], s[2] - e[2]])
            }
        } else {
            let stored = *self.planes.get(usize::from(plane & !PLANE_FLIPPED))?;
            let mut normal = [stored[0], stored[1], stored[2]];
            let flip = |n: Vec3| [-n[0], -n[1], -n[2]];

            if plane & PLANE_FLIPPED == 0 {
                if side(&stored, e) == 1 {
                    normal = flip(normal);
                }
            } else {
                normal = flip(normal);
                if side(&stored, e) == -1 {
                    normal = flip(normal);
                }
            }
            normal
        };

        Some(Cast { point: s, normal })
    }

    /// `Interior::castRay` (`bin:0x580730`): the object-space hit of `s -> e` with its fraction `t`, or `None`.
    fn cast_ray(&self, s: Vec3, e: Vec3) -> Option<(f32, Cast)> {
        let hit = self.cast_node(0, NO_PLANE, s, e)?;
        let delta = [e[0] - s[0], e[1] - s[1], e[2] - s[2]];
        let length = store(
            (f64::from(delta[0]) * f64::from(delta[0])
                + f64::from(delta[1]) * f64::from(delta[1])
                + f64::from(delta[2]) * f64::from(delta[2]))
            .sqrt(),
        );

        if f64::from(length) < MIN_CAST_LENGTH {
            return Some((0.0, hit));
        }
        let reciprocal = f64::from(1.0 / length);
        let term = |point: f32, start: f32, step: f32| {
            f64::from(point - start) * reciprocal * f64::from(step)
        };
        let t = store(
            (term(hit.point[2], s[2], delta[2])
                + term(hit.point[1], s[1], delta[1])
                + term(hit.point[0], s[0], delta[0]))
                / f64::from(length),
        );

        Some((t, hit))
    }
}

/// An `InteriorInstance`: a placed interior, its transform and its collision polygons in world space.
#[derive(Clone, Debug)]
pub struct InteriorObject {
    /// The detail level's collision tables.
    collision: Arc<InteriorCollision>,
    /// `mObjToWorld`.
    object_to_world: Affine,
    /// `mWorldToObj`.
    world_to_object: Affine,
    /// `mObjScale`.
    scale: Vec3,
    /// `mWorldBox`: minimum then maximum corner.
    world_box: [Vec3; 2],
    /// The interior's points (`mPoints`) in world space; a polygon's corners index them (the collision's decoded hull
    /// polygons).
    points: Vec<Vec3>,
    /// The planes the polygons are emitted with, in world space: unit normal and offset, two per `mPlanes` entry (as
    /// stored, then flipped), so a polygon's poly-list plane entry finds its own ([`plane_slot`]).
    planes: Vec<(Vec3, f32)>,
}

/// Where the world plane of the poly-list plane entry `entry` (a plane index with the flip bit) is in
/// [`InteriorObject::planes`].
fn plane_slot(entry: u16) -> usize {
    usize::from(entry & !PLANE_FLIPPED) * 2 + usize::from(entry & PLANE_FLIPPED != 0)
}

/// The most corners a hull polygon has: the poly-list string counts them in one byte.
const MAX_POLY_CORNERS: usize = 255;

impl InteriorObject {
    /// Places `collision` at `position` with the mission's axis-angle `rotation` (degrees) and `scale`, the way a
    /// `SceneObject` takes its mission transform (`AngAxisF::setMatrix`, as `TSStatic` does). `None` when the scale
    /// has a zero or non-finite component, the transform is not invertible, or a hull cannot be decoded.
    #[must_use]
    pub fn new(
        collision: Arc<InteriorCollision>,
        position: Vec3,
        rotation: [f32; 4],
        scale: Vec3,
    ) -> Option<Self> {
        if scale.iter().any(|s| *s == 0.0 || !s.is_finite()) {
            return None;
        }
        let [ax, ay, az, degrees] = rotation;
        let half = degrees * DEG_TO_RAD * 0.5;
        let (sin, cos) = (libm::sinf(half), libm::cosf(half));
        let mut object_to_world = quat_matrix(ax * sin, ay * sin, az * sin, cos);

        for (row, value) in object_to_world.iter_mut().zip(position) {
            row[3] = value;
        }
        let world_to_object = inverse(&object_to_world)?;
        let bounds = world_box(&collision.bounds(), &object_to_world, scale);
        let mut object = Self {
            collision,
            object_to_world,
            world_to_object,
            scale,
            world_box: bounds,
            points: Vec::new(),
            planes: Vec::new(),
        };

        // The tables were checked, so every hull is decoded already; a collision built another way decodes them here.
        if object.collision.decoded.hulls.len() != object.collision.hull_count() {
            let mut decoded = (*object.collision).clone();

            decoded.decoded = decoded.decode_hulls().ok()?;
            object.collision = Arc::new(decoded);
        }
        // Each point and each plane a polygon is emitted with is moved into the world once; a polygon's corners are
        // those points (gathered when a query visits it). The values are those of moving every corner and plane of
        // every polygon, which they are (T-530: deadcolony's eight placements held about 600 000 corners).
        let collision = &object.collision;
        let mut planes = vec![([0.0; 3], 0.0); collision.planes.len() * 2];
        let mut moved = vec![false; planes.len()];

        object.points = collision
            .points
            .iter()
            .map(|point| object.to_world(*point))
            .collect();
        for poly in &collision.decoded.polys {
            let slot = plane_slot(poly.plane);
            let Some(done) = moved.get_mut(slot) else {
                continue;
            };

            if core::mem::replace(done, true) {
                continue;
            }
            if let (Some(plane), Some(oriented)) =
                (planes.get_mut(slot), collision.oriented_plane(poly.plane))
            {
                *plane = transform_plane(&object.object_to_world, scale, &oriented);
            }
        }
        object.planes = planes;
        Some(object)
    }

    /// A point of the interior's space in the world: scaled by `mObjScale`, then moved by `mObjToWorld`.
    #[must_use]
    pub fn to_world(&self, point: Vec3) -> Vec3 {
        mul_point(
            &self.object_to_world,
            [
                point[0] * self.scale[0],
                point[1] * self.scale[1],
                point[2] * self.scale[2],
            ],
        )
    }

    /// A world point in the interior's space: `mWorldToObj`, then `convolveInverse(mObjScale)`.
    fn to_object(&self, point: Vec3) -> Vec3 {
        let moved = mul_point(&self.world_to_object, point);

        [
            moved[0] / self.scale[0],
            moved[1] / self.scale[1],
            moved[2] / self.scale[2],
        ]
    }

    /// The collision tables.
    #[must_use]
    pub fn collision(&self) -> &InteriorCollision {
        &self.collision
    }

    /// `mWorldBox`.
    #[must_use]
    pub const fn world_bounds(&self) -> [Vec3; 2] {
        self.world_box
    }

    /// `Container::castRay` for this object (`bin:0x5fbff0`) plus `InteriorInstance::castRay` (`bin:0x588c30`): the
    /// hit of the world segment `from -> to`, with the normal in world space and the point interpolated from `t`.
    #[must_use]
    pub fn cast_ray(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        if !collide_line(&self.world_box, from, to) {
            return None;
        }
        let (t, hit) = self
            .collision
            .cast_ray(self.to_object(from), self.to_object(to))?;
        let normal = transform_plane(
            &self.object_to_world,
            self.scale,
            &[hit.normal[0], hit.normal[1], hit.normal[2], 0.0],
        )
        .0;

        Some(WorldHit {
            t,
            point: interpolate(from, to, t),
            normal,
        })
    }

    /// `Container::findObjects` then `InteriorInstance::buildConvex` and `InteriorConvex::getPolyList` for the world
    /// box `min..max`: visits the polygons of every hull the box meets, in the coordinate bins' order.
    pub fn visit_faces(&self, min: Vec3, max: Vec3, visit: &mut dyn FnMut(CollisionFace<'_>)) {
        if !overlapped(&self.world_box, &[min, max]) {
            return;
        }
        let [low, high] = transform_box(&self.world_to_object, min, max);
        let query = [
            [
                low[0] / self.scale[0],
                low[1] / self.scale[1],
                low[2] / self.scale[2],
            ],
            [
                high[0] / self.scale[0],
                high[1] / self.scale[1],
                high[2] / self.scale[2],
            ],
        ];

        if !overlapped(&query, &self.collision.bounds()) {
            return;
        }
        let decoded = &self.collision.decoded;
        // A polygon's corners, gathered from the world points while it is visited (no allocation).
        let mut corners = [[0.0_f32; 3]; MAX_POLY_CORNERS];

        self.collision.intersecting_hulls(&query, &mut |hull| {
            let Some(&end) = decoded.hulls.get(hull) else {
                return;
            };
            let first = hull
                .checked_sub(1)
                .and_then(|before| decoded.hulls.get(before))
                .copied()
                .unwrap_or(0);
            let mut start = first
                .checked_sub(1)
                .and_then(|before| decoded.polys.get(before))
                .map_or(0, |poly| poly.end);

            for poly in decoded.polys.get(first..end).unwrap_or_default() {
                let mut count = 0;

                for (slot, corner) in corners
                    .iter_mut()
                    .zip(decoded.corners.get(start..poly.end).unwrap_or_default())
                {
                    *slot = usize::try_from(*corner)
                        .ok()
                        .and_then(|at| self.points.get(at))
                        .copied()
                        .unwrap_or_default();
                    count += 1;
                }
                let (normal, d) = self
                    .planes
                    .get(plane_slot(poly.plane))
                    .copied()
                    .unwrap_or_default();

                visit(CollisionFace {
                    vertices: corners.get(..count).unwrap_or_default(),
                    normal,
                    d,
                    is_static: true,
                });
                start = poly.end;
            }
        });
    }

    /// The height of the highest interior surface under world `(x, y)`: a vertical cast from the world box's top to
    /// its bottom. `HYPOTHESIS`: the original has no such function; the simulation's scenario placement asks for
    /// "the ground" and a bot on an interior-only map stands on the highest surface.
    #[must_use]
    pub fn top_height(&self, x: f32, y: f32) -> Option<f32> {
        let [low, high] = self.world_box;

        self.cast_ray([x, y, high[2] + 1.0], [x, y, low[2] - 1.0])
            .map(|hit| hit.point[2])
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
impl InteriorObject {
    /// Every hull's faces as `visit_faces` emits them for a box around the whole object, as bits.
    pub(crate) fn face_bits(&self) -> Vec<(Vec<[u32; 3]>, [u32; 3], u32)> {
        let [low, high] = self.world_box;
        let mut faces = Vec::new();

        self.visit_faces(low, high, &mut |face| {
            faces.push((
                face.vertices
                    .iter()
                    .map(|point| point.map(f32::to_bits))
                    .collect(),
                face.normal.map(f32::to_bits),
                face.d.to_bits(),
            ));
        });
        faces
    }

    /// [`Self::face_bits`] the way placement computed the faces before T-530: every corner of every polygon of the
    /// hulls `visit_faces` reaches moved into the world one by one, and every polygon's plane moved.
    pub(crate) fn face_bits_per_corner(&self) -> Vec<(Vec<[u32; 3]>, [u32; 3], u32)> {
        let [low, high] = self.world_box;
        let mut faces = Vec::new();
        let [min, max] = transform_box(&self.world_to_object, low, high);
        let query = [
            [
                min[0] / self.scale[0],
                min[1] / self.scale[1],
                min[2] / self.scale[2],
            ],
            [
                max[0] / self.scale[0],
                max[1] / self.scale[1],
                max[2] / self.scale[2],
            ],
        ];

        self.collision.intersecting_hulls(&query, &mut |hull| {
            for poly in self.collision.hull_polys(hull).unwrap_or_default() {
                let (normal, d) = transform_plane(&self.object_to_world, self.scale, &poly.plane);

                faces.push((
                    poly.points
                        .iter()
                        .map(|point| self.to_world(*point).map(f32::to_bits))
                        .collect(),
                    normal.map(f32::to_bits),
                    d.to_bits(),
                ));
            }
        });
        faces
    }
}

/// A shared handle to an interior's tables.
pub type SharedInterior = Arc<InteriorCollision>;
