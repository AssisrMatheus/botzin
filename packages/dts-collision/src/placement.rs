//! A shape placed in the world, and `Container::castRay` over it.
//!
//! # Evidence
//!
//! `Container::castRay` (`sim/sceneObject.cc`, stock) moves the segment into each object's space with
//! `mWorldToObj`, divides by the object's scale (`convolveInverse(mObjScale)`), calls the object's `castRay`
//! and, when `ri.t < currentT`, takes `info->point.interpolate(start, end, t)` in world space.
//!
//! The mission's `rotation = "x y z angle"` is an axis and an angle in degrees; the engine turns it into a
//! matrix with `AngAxisF::setMatrix`, which builds the quaternion `(axis * sin(a/2), cos(a/2))` and calls
//! `QuatF::setMatrix` (`math/mQuat.cc:58`, [`crate::math::quat_matrix`]). The projectile ray cast mask `0x801400d`
//! (`bin:0x4b5f45`, `docs/research/physics.md`) has `StaticObjectType` (bit 0), which `TSStatic`'s constructor
//! sets (`bin:0x4e20b7`: `typeMask |= 0x5000001`), so a projectile collides with statics; the spawn cast
//! (`script:base/server/game.cs:620`) names `StaticTSObjectType` (bit 24, in the same constructor mask).
//!
//! The container only calls an object's `castRay` when the object's world box meets the segment
//! (`ptr->getWorldBox().collideLine(start, end)`, `sceneObject.cc` in the stock tree, `Box3F::collideLine` in
//! `math/mBox.cc`). The world box is the shape bounds scaled by `mObjScale` and moved by `mObjToWorld`
//! (`SceneObject::resetWorldBox`, `m_matF_x_box3F_C`). This matters: the collision hull of `ribon.dts` pokes out
//! of the shape bounds (`tests/assets.rs`), so a segment that never touches the box never hits the hull.
//! `HYPOTHESIS`: the original's binned path is the stock one (its decompilation is not part of T-064); the bin
//! grid itself is not modelled because it only skips objects whose world box is away from the segment.

use std::sync::Arc;

use crate::math::{Affine, Vec3, inverse, mul_point, quat_matrix};
use crate::shape::CollisionShape;

/// A hit in world space.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StaticHit {
    /// Fraction along the segment, `0..=1`.
    pub t: f32,
    /// `from * (1 - t) + to * t`.
    pub point: Vec3,
    /// The entered hull plane's normal (unit before the node transform, which is a rotation), as `TSShapeInstance::castRay` returns it: moved by the collision
    /// node's transform (`MatrixF::mulV` on `RayInfo+0x10`, `bin:0x62f1b7..0x62f1c1`), so in the shape's own
    /// space. Neither `TSStatic::castRay` (`bin:0x4e19d0`) nor `Container::castRay` (`bin:0x5fbff0`) turns it
    /// into world space (stock: only the point is interpolated back), so a rotated or scaled static reports
    /// the normal of its unrotated, unscaled shape.
    pub normal: Vec3,
}

/// A `TSStatic`: a collision shape with its mission transform.
#[derive(Clone, Debug)]
pub struct StaticObject {
    /// The shape.
    shape: Arc<CollisionShape>,
    /// `mObjToWorld`.
    object_to_world: Affine,
    /// `mWorldToObj`.
    world_to_object: Affine,
    /// `mObjScale`.
    scale: Vec3,
    /// `mWorldBox`: minimum then maximum corner.
    world_box: [Vec3; 2],
}

/// `mDegToRad` for `f32`.
const DEG_TO_RAD: f32 = core::f32::consts::PI / 180.0;

/// `SceneObject::resetWorldBox`: the box scaled by `scale`, then `MatrixF::mul(Box3F)` (the axis-aligned box of
/// the transformed box, summed row by row from the translation).
#[must_use]
pub fn world_box(bounds: &[Vec3; 2], to_world: &Affine, scale: Vec3) -> [Vec3; 2] {
    let (low, high) = (
        [
            bounds[0][0] * scale[0],
            bounds[0][1] * scale[1],
            bounds[0][2] * scale[2],
        ],
        [
            bounds[1][0] * scale[0],
            bounds[1][1] * scale[1],
            bounds[1][2] * scale[2],
        ],
    );
    let mut min = [to_world[0][3], to_world[1][3], to_world[2][3]];
    let mut max = min;

    for (row, (lo, hi)) in to_world.iter().zip(min.iter_mut().zip(max.iter_mut())) {
        for (cell, (small, large)) in row.iter().zip(low.iter().zip(&high)) {
            let a = cell * small;
            let b = cell * large;

            *lo += a.min(b);
            *hi += a.max(b);
        }
    }
    [min, max]
}

/// `Box3F::collideLine(start, end)` (`math/mBox.cc:9`): the segment meets the box, ends inclusive.
#[must_use]
pub fn collide_line(bounds: &[Vec3; 2], start: Vec3, end: Vec3) -> bool {
    let (mut first, mut last) = (0.0_f32, 1.0_f32);

    let axes = start.iter().zip(&end).zip(bounds[0].iter().zip(&bounds[1]));

    for ((s, e), (low, high)) in axes {
        let (s, e, low, high) = (*s, *e, *low, *high);
        let delta = e - s;
        let (enter, leave) = if s < e {
            if s > high || e < low {
                return false;
            }
            (
                if s < low { (low - s) / delta } else { 0.0 },
                if e > high { (high - s) / delta } else { 1.0 },
            )
        } else {
            if e > high || s < low {
                return false;
            }
            (
                if s > high { (high - s) / delta } else { 0.0 },
                if e < low { (low - s) / delta } else { 1.0 },
            )
        };

        if enter > first {
            first = enter;
        }
        if leave < last {
            last = leave;
        }
        if last < first {
            return false;
        }
    }
    true
}

/// The object-to-world matrix the engine builds from a mission's `position` and axis-angle `rotation` (degrees):
/// `AngAxisF::setMatrix` ([`quat_matrix`] of `(axis * sin(a/2), cos(a/2))`), then the translation column.
#[must_use]
pub fn mission_matrix(position: Vec3, rotation: [f32; 4]) -> Affine {
    let [ax, ay, az, degrees] = rotation;
    let (sin, cos) = {
        let half = degrees * DEG_TO_RAD * 0.5;
        (libm::sinf(half), libm::cosf(half))
    };
    let mut object_to_world = quat_matrix(ax * sin, ay * sin, az * sin, cos);

    for (row, value) in object_to_world.iter_mut().zip(position) {
        row[3] = value;
    }
    object_to_world
}

impl StaticObject {
    /// Places `shape` at `position` with the mission's axis-angle `rotation` (degrees) and `scale`. `None` when
    /// the scale has a zero or non-finite component, or the transform is not invertible.
    #[must_use]
    pub fn new(
        shape: Arc<CollisionShape>,
        position: Vec3,
        rotation: [f32; 4],
        scale: Vec3,
    ) -> Option<Self> {
        Self::from_matrix(shape, mission_matrix(position, rotation), scale)
    }

    /// Places `shape` at the object-to-world matrix `object_to_world` (rotation rows and translation column) with
    /// `scale`: what `setTransform` and `setScale` leave on a shape whose transform the game computed rather than
    /// read from the mission (`fxShapeReplicator`, T-230). `None` as [`Self::new`].
    #[must_use]
    pub fn from_matrix(
        shape: Arc<CollisionShape>,
        object_to_world: Affine,
        scale: Vec3,
    ) -> Option<Self> {
        if scale.iter().any(|s| *s == 0.0 || !s.is_finite()) {
            return None;
        }
        let world_box = world_box(&shape.bounds(), &object_to_world, scale);

        Some(Self {
            shape,
            object_to_world,
            world_to_object: inverse(&object_to_world)?,
            scale,
            world_box,
        })
    }

    /// `mObjToWorld`.
    #[must_use]
    pub const fn object_to_world(&self) -> &Affine {
        &self.object_to_world
    }

    /// `mObjScale`.
    #[must_use]
    pub const fn scale(&self) -> Vec3 {
        self.scale
    }

    /// The shape.
    #[must_use]
    pub fn shape(&self) -> &CollisionShape {
        &self.shape
    }

    /// The placed object's world bounding box, used to select its collision convexes.
    #[must_use]
    pub const fn world_bounds(&self) -> [Vec3; 2] {
        self.world_box
    }

    /// A point of the shape's space in the world: scaled by `mObjScale`, then moved by `mObjToWorld`.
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

    /// The segment `from -> to` in object space: `mWorldToObj`, then `convolveInverse(scale)`.
    fn to_object(&self, point: Vec3) -> Vec3 {
        let moved = mul_point(&self.world_to_object, point);

        [
            moved[0] / self.scale[0],
            moved[1] / self.scale[1],
            moved[2] / self.scale[2],
        ]
    }

    /// The hit of the world segment `from -> to`, if it meets the world box and enters the shape's collision
    /// hulls.
    #[must_use]
    pub fn cast_ray(&self, from: Vec3, to: Vec3) -> Option<StaticHit> {
        if !collide_line(&self.world_box, from, to) {
            return None;
        }
        let hit = self
            .shape
            .cast_ray(self.to_object(from), self.to_object(to))?;
        let keep = 1.0 - hit.t;

        Some(StaticHit {
            t: hit.t,
            point: [
                from[0] * keep + to[0] * hit.t,
                from[1] * keep + to[1] * hit.t,
                from[2] * keep + to[2] * hit.t,
            ],
            normal: hit.normal,
        })
    }
}
