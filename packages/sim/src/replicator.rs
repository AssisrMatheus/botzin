//! `fxShapeReplicator` placement (T-230): the shapes the game scatters from a seed, ported from
//! `fxShapeReplicator::CreateShapes` (`bin:0x4f9f90`; stock `game/fx/fxShapeReplicator.cc` for comparison only).
//!
//! # The rule, from the binary
//!
//! `RenewShapes` (`bin:0x4fa8e0`) destroys the shapes and runs `CreateShapes` unless the object is a server object
//! and `Interactions` (`+0x2e0`) is off. The server calls it from `onAdd` (`bin:0x4fa920`), so the server's
//! shapes (the ones that collide) are made when the replicator is added to the mission, with only the objects
//! before it in the file in the container. The client calls it from `StartClientReplication`, which the
//! mission-download script runs after the whole mission is loaded (`script:base/client/missionDownload.cs:118`),
//! so a ray there meets every object. Both runs use the same code and the same seed.
//!
//! `CreateShapes` does nothing when `HideReplications` (`+0x2e1`) is set or the shape file is empty, and warns
//! and stops when no `AllowOn*` flag is set. Otherwise it seeds the replicator's `MRandomLCG` (vtable
//! `bin:0x73d618`, ported by `Random` below) with `Seed`, and for each of
//! `ShapeCount` shapes:
//!
//! 1. Registers a `fxShapeReplicatedStatic` (a `TSStatic`, so type bits `StaticObject | StaticTS | StaticRendered`)
//!    at the origin with scale 1, where it sits in the container until it is placed. A ray can meet it there.
//! 2. Tries up to `ShapeRetries` candidates. Each draws `HypX = randF(InnerRadiusX, OuterRadiusX)`,
//!    `HypY = randF(InnerRadiusY, OuterRadiusY)` and `Angle = randF(0, 2 pi)` (the double `0x72db70` is `2 pi` as the
//!    `f32` value, `0x71c5a0` is `0`), puts the point `(HypX cos, HypY sin, 0)` through the replicator's render
//!    transform (`this + 0x168`, the mission matrix), and casts the segment from `z = 2000` to `z = -2000` (the floats
//!    `0x72555c` and `0x72db6c`) with mask `0x1d` (`Static | Terrain | Interior | Water`).
//! 3. A hit on terrain, interior or `TSStatic` the matching `AllowOn*` flag refuses fails the candidate (`+0x2c8`
//!    terrain, `+0x2c9` interiors, `+0x2ca` statics, `+0x2cb` water); a water hit with `AllowWaterSurface`
//!    (`+0x2d1`) off recasts with mask `0xd`. A normal whose `z` is under `sin(deg2rad(90 - AllowedTerrainSlope))`
//!    (`+0x2cc`) fails it. The first candidate that passes ends the loop; none passing in `ShapeRetries` tries
//!    destroys the shape and moves on to the next one.
//! 4. The shape stands at the hit point with `OffsetZ` (`+0x2c4`) added to `z`. With `AlignToTerrain` (`+0x2d0`) the
//!    rotation is the euler angles `normal * TerrainAlignment` (`+0x2d4`) and no draw is made; otherwise it draws the
//!    euler `z`, then `y`, then `x` from `randF(ShapeRotateMin, ShapeRotateMax)` in degrees (the call order of
//!    `bin:0x4fa4a0..0x4fa4fa`, which is the right-to-left argument order of `EulerF::set`), converted with `deg * pi / 180`.
//!    `QuatF::set(EulerF)` (`bin:0x5a9bd0`, with the `-e * 0.5` of stock `mQuat.cc`) and `QuatF::setMatrix` give the
//!    matrix, and the position goes into column 3.
//! 5. The scale draws `x`, and unless `FixShapeAspect` (`+0x280`) is set `y` then `z`.
//!
//! So each shape draws three numbers per candidate, then three (or none) for the rotation and one or three for
//! the scale, in that order, and a failed shape consumes only its candidates' draws.
//!
//! # What is modelled
//!
//! The ground a ray meets is the terrain, the mission's `TSStatic` and `InteriorInstance` objects that exist at that
//! time, and the shapes of this and earlier replicators that are already placed (a later ray can land on a placed
//! rock), plus the pending shape at the origin. Water is not modelled (`HYPOTHESIS`: no mission with a replicator has a
//! `WaterBlock`; a map with both would place on the ground under the water). The client's matrix comes from
//! `writeAffineTransform`, which quantises the rotation; this module uses the mission matrix for both passes
//! (`HYPOTHESIS`, exact for the identity rotation of `deadcolony`). The `z` of the point the transform maps is stack
//! garbage in the binary (`randomShapePosLocal.z` is never set); it is taken as 0, which is exact when the
//! replicator's rotation leaves `z` out of `x` and `y` (the identity).
//!
//! Floating point: the binary computes in x87 and stores each named value as `f32`; this port does the same
//! arithmetic in `f64` and rounds to `f32` where the binary stores, with [`crate::dmath`] for the sine and cosine.

use std::sync::Arc;

use botzin_dts_collision::{Affine, CollisionShape, StaticObject, mission_matrix, quat_matrix};
use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{MapDef, ShapeReplicator};

use crate::dmath;
use crate::interior_world::InteriorObject;
use crate::statics_world::{ShapeLibrary, StaticsError};
use crate::terrain_world::TerrainWorld;
use crate::world::{WorldHit, WorldQuery};

/// Floats per record of [`flatten`]: the replicator's index, the 3 x 4 matrix row by row, the scale, and a zero.
pub const REPLICA_FLOATS: usize = 17;

/// The ray's start height (`bin:0x72555c`).
const RAY_TOP: f32 = 2000.0;

/// The ray's end height (`bin:0x72db6c`).
const RAY_BOTTOM: f32 = -2000.0;

/// `2 pi` as the `f32` the binary widens to the double of `bin:0x72db70` (`0x401921fb60000000`).
const TWO_PI: f32 = core::f32::consts::TAU;

/// `pi` as the double of `bin:0x71fae8`.
const PI: f64 = core::f64::consts::PI;

/// The right angle of the slope test (`bin:0x722dc0`).
const RIGHT_ANGLE: f64 = 90.0;

/// The surface kind a downward ray struck, by the type bits `CreateShapes` tests.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Surface {
    /// `TerrainObjectType` (bit 2).
    Terrain,
    /// `InteriorObjectType` (bit 3).
    Interior,
    /// `StaticTSObjectType` (bit 24): a mission `TSStatic` or a placed replica.
    Static,
}

/// A hit with its surface kind.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GroundHit {
    /// What was struck.
    pub surface: Surface,
    /// The hit, as `Container::castRay` reports it.
    pub hit: WorldHit,
}

/// One placed shape: `mObjToWorld` (rotation rows and the translation column) and `mObjScale`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Replica {
    /// The object-to-world matrix.
    pub object_to_world: Affine,
    /// The scale per axis.
    pub scale: Vec3,
}

impl Replica {
    /// The translation column.
    #[must_use]
    pub const fn position(&self) -> Vec3 {
        [
            self.object_to_world[0][3],
            self.object_to_world[1][3],
            self.object_to_world[2][3],
        ]
    }
}

/// What a replicator's rays meet and where its placed shapes go: the container, as far as `CreateShapes` uses it.
pub trait Ground {
    /// `Container::castRay` with mask `0x1d` (`Static | Terrain | Interior | Water`) over the segment `from -> to`;
    /// `pending` is the shape being placed, which the container already holds at the origin.
    fn cast(&self, from: Vec3, to: Vec3, pending: Option<&StaticObject>) -> Option<GroundHit>;

    /// Registers a placed shape in the container so later rays can meet it.
    fn add(&mut self, object: StaticObject);
}

/// The objects a replicator's rays meet, in the container's order: terrain (when present), statics, interiors, then
/// the replicas placed so far.
#[derive(Debug)]
pub struct ReplicaGround<'a> {
    /// The terrain block, when the map has one.
    terrain: Option<&'a TerrainWorld>,
    /// The mission's `TSStatic` objects that exist at this time.
    statics: &'a [StaticObject],
    /// The mission's `InteriorInstance` objects that exist at this time.
    interiors: &'a [InteriorObject],
    /// The replicas already placed.
    placed: Vec<StaticObject>,
}

impl<'a> ReplicaGround<'a> {
    /// A ground of optional `terrain`, `statics` and `interiors`, with `placed` replicas already in the container.
    #[must_use]
    pub const fn new(
        terrain: Option<&'a TerrainWorld>,
        statics: &'a [StaticObject],
        interiors: &'a [InteriorObject],
        placed: Vec<StaticObject>,
    ) -> Self {
        Self {
            terrain,
            statics,
            interiors,
            placed,
        }
    }

    /// The replicas placed so far, to carry into the next replicator's ground.
    #[must_use]
    pub fn into_placed(self) -> Vec<StaticObject> {
        self.placed
    }
}

impl Ground for ReplicaGround<'_> {
    /// The hit with the smallest `t` (only a strictly smaller `t` replaces an earlier one) over the terrain (when
    /// present), the statics, the interiors, the placed replicas and `pending`.
    fn cast(&self, from: Vec3, to: Vec3, pending: Option<&StaticObject>) -> Option<GroundHit> {
        let mut best = self
            .terrain
            .and_then(|terrain| terrain.cast_hit(from, to))
            .map(|hit| GroundHit {
                surface: Surface::Terrain,
                hit,
            });
        let objects = self.statics.iter().chain(&self.placed).chain(pending);

        for object in objects {
            if let Some(found) = object.cast_ray(from, to)
                && best.is_none_or(|current| found.t < current.hit.t)
            {
                best = Some(GroundHit {
                    surface: Surface::Static,
                    hit: WorldHit {
                        t: found.t,
                        point: found.point,
                        normal: found.normal,
                    },
                });
            }
        }
        for object in self.interiors {
            if let Some(found) = object.cast_ray(from, to)
                && best.is_none_or(|current| found.t < current.hit.t)
            {
                best = Some(GroundHit {
                    surface: Surface::Interior,
                    hit: found,
                });
            }
        }
        best
    }

    fn add(&mut self, object: StaticObject) {
        self.placed.push(object);
    }
}

/// The replicator's `MRandomLCG` (`bin:0x5aacb0`, Park and Miller's 16807 modulo `2^31 - 1` by Schrage's method),
/// with the float draw of `bin:0x4e97b0`: the integer times the double `2^-31`, stored as `f32`.
struct Random(i32);

impl Random {
    /// The next integer.
    fn integer(&mut self) -> i32 {
        const MODULUS: i32 = i32::MAX;
        const MULTIPLIER: i32 = 16_807;
        const QUOTIENT: i32 = 127_773;
        const REMAINDER: i32 = 2_836;

        self.0 = if self.0 <= QUOTIENT {
            (i64::from(self.0) * i64::from(MULTIPLIER) % i64::from(MODULUS))
                .try_into()
                .unwrap_or_default()
        } else {
            let value = MULTIPLIER * (self.0 % QUOTIENT) - REMAINDER * (self.0 / QUOTIENT);

            if value > 0 { value } else { value + MODULUS }
        };
        self.0
    }

    /// `randF()`: the next integer scaled into `[0, 1)` and stored as `f32`.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the executable stores each draw as f32"
    )]
    fn unit(&mut self) -> f32 {
        (f64::from(self.integer()) * (1.0 / 2_147_483_648.0)) as f32
    }

    /// `randF(low, high)`: `low + (high - low) * randF()` with the sum rounded once.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the executable stores each draw as f32"
    )]
    fn range(&mut self, low: f32, high: f32) -> f32 {
        let value = self.unit();

        (f64::from(low) + (f64::from(high) - f64::from(low)) * f64::from(value)) as f32
    }
}

/// A radius field as the `f32` the binary converts it to (`FILD`, then `FSTP`).
#[expect(
    clippy::cast_precision_loss,
    reason = "the binary converts the integer field to f32 exactly this way"
)]
const fn radius(value: u32) -> f32 {
    value as f32
}

/// `mDegToRad` as the binary computes it: `deg * pi / 180` in extended precision, stored as `f32`.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores the radians as f32"
)]
fn deg_to_rad(degrees: f32) -> f32 {
    (f64::from(degrees) * PI / 180.0) as f32
}

/// `sin` of an `f32` argument, rounded to `f32` (the binary's `mSin` returns an extended value that is then stored).
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores the result as f32"
)]
fn sin32(value: f32) -> f32 {
    dmath::sin(f64::from(value)) as f32
}

/// `cos` of an `f32` argument, rounded to `f32`.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores the result as f32"
)]
fn cos32(value: f32) -> f32 {
    dmath::cos(f64::from(value)) as f32
}

/// `a * b + c * d` rounded once to `f32` (the products of two `f32` are exact in `f64`).
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores the sum as f32"
)]
fn dot2(a: f32, b: f32, c: f32, d: f32) -> f32 {
    (f64::from(a) * f64::from(b) + f64::from(c) * f64::from(d)) as f32
}

/// `a * b - c * d` rounded once to `f32`.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores the difference as f32"
)]
fn diff2(a: f32, b: f32, c: f32, d: f32) -> f32 {
    (f64::from(a) * f64::from(b) - f64::from(c) * f64::from(d)) as f32
}

/// `QuatF::set(EulerF)` (`bin:0x5a9bd0`, stock `math/mQuat.cc:9`): `x, y, z, w` of the quaternion for the euler
/// angles, each half angle negated.
pub(crate) fn quaternion(euler: Vec3) -> [f32; 4] {
    // `-angle * 0.5` is exact in `f32`.
    let half = |angle: f32| {
        let argument = -angle * 0.5;

        (sin32(argument), cos32(argument))
    };
    let (sx, cx) = half(euler[0]);
    let (sy, cy) = half(euler[1]);
    let (sz, cz) = half(euler[2]);
    let (cos_cos, sin_sin) = (cy * cz, sy * sz);
    let (sin_cos, cos_sin) = (sy * cz, cy * sz);

    [
        dot2(cos_cos, sx, sin_sin, cx),
        diff2(sin_cos, cx, cos_sin, sx),
        diff2(cos_sin, cx, sin_cos, sx),
        dot2(cos_cos, cx, sin_sin, sx),
    ]
}

/// The pending shape the container holds at the origin while its position is searched (`registerObject` runs
/// before the placement loop): identity rotation, scale 1.
fn pending_shape(shape: Option<&Arc<CollisionShape>>) -> Option<StaticObject> {
    shape.and_then(|shape| {
        StaticObject::from_matrix(
            shape.clone(),
            [
                [1.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
            [1.0; 3],
        )
    })
}

/// A candidate's world position: `(HypX cos(a), HypY sin(a), 0)` through the replicator's matrix (`mulP`).
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores each coordinate as f32"
)]
fn candidate(origin: &Affine, hyp: [f32; 2], angle: f32) -> [f32; 2] {
    let x = f64::from(cos32(angle) * hyp[0]);
    let y = f64::from(sin32(angle) * hyp[1]);
    let row =
        |row: &[f32; 4]| (y * f64::from(row[1]) + x * f64::from(row[0]) + f64::from(row[3])) as f32;

    [row(&origin[0]), row(&origin[1])]
}

/// The first candidate ground hit `fields` accepts for one shape, or `None` after `ShapeRetries` tries.
fn find_position(
    fields: &ShapeReplicator,
    origin: &Affine,
    random: &mut Random,
    ground: &impl Ground,
    pending: Option<&StaticObject>,
    threshold: f32,
) -> Option<WorldHit> {
    let inner = fields.inner_radius.map(radius);
    let outer = fields.outer_radius.map(radius);

    for _ in 0..fields.shape_retries.max(1) {
        let hyp = [
            random.range(inner[0], outer[0]),
            random.range(inner[1], outer[1]),
        ];
        let angle = random.range(0.0, TWO_PI);
        let [x, y] = candidate(origin, hyp, angle);
        let Some(found) = ground.cast([x, y, RAY_TOP], [x, y, RAY_BOTTOM], pending) else {
            continue;
        };
        let allowed = match found.surface {
            Surface::Terrain => fields.allow_on_terrain,
            Surface::Interior => fields.allow_on_interiors,
            Surface::Static => fields.allow_on_statics,
        };

        if allowed && f64::from(threshold) <= f64::from(found.hit.normal[2]) {
            return Some(found.hit);
        }
    }
    None
}

/// The slope threshold: `sin(deg2rad(90 - AllowedTerrainSlope))`, each step stored as `f32` (`bin:0x4fa3a3..0x4fa3c5`).
#[expect(
    clippy::cast_possible_truncation,
    reason = "the executable stores each step as f32"
)]
fn slope_threshold(slope: i32) -> f32 {
    let remainder = (RIGHT_ANGLE - f64::from(slope)) as f32;

    sin32(deg_to_rad(remainder))
}

/// The euler angles of a placed shape: `normal * TerrainAlignment` when aligning to the terrain, else three draws
/// (`z`, `y`, `x`, in that order) of the rotation range in degrees.
fn euler(fields: &ShapeReplicator, normal: Vec3, random: &mut Random) -> Vec3 {
    if fields.align_to_terrain {
        let weight = fields.terrain_alignment;

        return [
            weight[0] * normal[0],
            weight[1] * normal[1],
            weight[2] * normal[2],
        ];
    }
    let (low, high) = (fields.shape_rotate_min, fields.shape_rotate_max);
    let z = random.range(low[2], high[2]);
    let y = random.range(low[1], high[1]);
    let x = random.range(low[0], high[0]);

    [deg_to_rad(x), deg_to_rad(y), deg_to_rad(z)]
}

/// The scale of a placed shape: one draw for `x`, and for `y` and `z` unless `FixShapeAspect` repeats it.
fn scale(fields: &ShapeReplicator, random: &mut Random) -> Vec3 {
    let (low, high) = (fields.shape_scale_min, fields.shape_scale_max);
    let x = random.range(low[0], high[0]);

    if fields.fix_shape_aspect {
        return [x; 3];
    }
    let y = random.range(low[1], high[1]);
    let z = random.range(low[2], high[2]);

    [x, y, z]
}

/// What `CreateShapes` makes from one replicator over `ground`: the replicas in order (a shape that finds no position is
/// skipped), each also added to the ground when `shape` is known so later rays can meet it.
///
/// `shape` is the replicated shape's collision data; `None` places the shapes without ground contact.
#[must_use]
pub fn place(
    fields: &ShapeReplicator,
    shape: Option<&Arc<CollisionShape>>,
    ground: &mut impl Ground,
) -> Vec<Replica> {
    let usable = fields.allow_on_terrain
        || fields.allow_on_interiors
        || fields.allow_on_statics
        || fields.allow_on_water;
    let mut replicas = Vec::new();

    if fields.hide_replications || fields.shape.is_empty() || !usable {
        return replicas;
    }
    let origin = mission_matrix(fields.position, fields.rotation);
    let threshold = slope_threshold(fields.allowed_terrain_slope);
    let mut random = Random(fields.seed);

    for _ in 0..fields.shape_count {
        let pending = pending_shape(shape);
        let Some(hit) = find_position(
            fields,
            &origin,
            &mut random,
            ground,
            pending.as_ref(),
            threshold,
        ) else {
            continue;
        };
        let mut position = hit.point;

        position[2] += offset(fields.offset_z);
        let [qx, qy, qz, qw] = quaternion(euler(fields, hit.normal, &mut random));
        let mut object_to_world = quat_matrix(qx, qy, qz, qw);

        for (row, value) in object_to_world.iter_mut().zip(position) {
            row[3] = value;
        }
        let replica = Replica {
            object_to_world,
            scale: scale(fields, &mut random),
        };

        if let Some(object) = shape.and_then(|shape| {
            StaticObject::from_matrix(shape.clone(), replica.object_to_world, replica.scale)
        }) {
            ground.add(object);
        }
        replicas.push(replica);
    }
    replicas
}

/// `OffsetZ` as the `f32` the binary adds to the hit height.
#[expect(
    clippy::cast_precision_loss,
    reason = "the binary converts the integer field to f32 exactly this way"
)]
const fn offset(value: i32) -> f32 {
    value as f32
}

/// The shapes the server creates when each replicator is added: only those with `Interactions`, each seeing the terrain,
/// the `statics_before` and `interiors_before` objects of the mission file that precede it, and the shapes the
/// earlier replicators made. One `Vec` per replicator, in file order (empty for one that makes none).
///
/// # Errors
///
/// [`StaticsError::MissingShape`] when a replicator with `Interactions` names a shape the library does not hold.
pub fn server_replicas(
    map: &MapDef,
    terrain: Option<&TerrainWorld>,
    statics: &[StaticObject],
    interiors: &[InteriorObject],
    library: &ShapeLibrary,
) -> Result<Vec<Vec<Replica>>, StaticsError> {
    let mut placed = Vec::new();
    let mut result = Vec::with_capacity(map.replicators.len());

    for fields in &map.replicators {
        if !fields.interactions {
            result.push(Vec::new());
            continue;
        }
        let shape = library
            .get(&fields.shape)
            .ok_or_else(|| StaticsError::MissingShape(fields.shape.clone()))?;
        let before = |count: u32| usize::try_from(count).unwrap_or(usize::MAX);
        let mut ground = ReplicaGround::new(
            terrain,
            statics
                .get(..before(fields.statics_before))
                .unwrap_or(statics),
            interiors
                .get(..before(fields.interiors_before))
                .unwrap_or(interiors),
            placed,
        );

        result.push(place(fields, Some(shape), &mut ground));
        placed = ground.into_placed();
    }
    Ok(result)
}

/// The shapes every client creates after the mission is loaded: all replicators, each seeing the terrain, every static and
/// interior, and the shapes of the replicators before it. One `Vec` per replicator, in file order. A shape the library
/// does not hold is placed without ground contact.
#[must_use]
pub fn client_replicas(
    map: &MapDef,
    terrain: Option<&TerrainWorld>,
    statics: &[StaticObject],
    interiors: &[InteriorObject],
    library: &ShapeLibrary,
) -> Vec<Vec<Replica>> {
    let mut placed = Vec::new();
    let mut result = Vec::with_capacity(map.replicators.len());

    for fields in &map.replicators {
        let mut ground = ReplicaGround::new(terrain, statics, interiors, placed);

        result.push(place(fields, library.get(&fields.shape), &mut ground));
        placed = ground.into_placed();
    }
    result
}

/// The replicas as the shell reads them: [`REPLICA_FLOATS`] floats each, the replicator's index, the matrix rows, the
/// scale, a zero.
#[must_use]
pub fn flatten(sets: &[Vec<Replica>]) -> Vec<f32> {
    let mut floats = Vec::with_capacity(sets.iter().map(Vec::len).sum::<usize>() * REPLICA_FLOATS);

    for (index, set) in sets.iter().enumerate() {
        for replica in set {
            floats.push(f32::from(u16::try_from(index).unwrap_or(u16::MAX)));
            for row in &replica.object_to_world {
                floats.extend_from_slice(row);
            }
            floats.extend_from_slice(&replica.scale);
            floats.push(0.0);
        }
    }
    floats
}

#[cfg(test)]
mod tests;
