//! The polygon queries a `Player` move needs (T-049): box contact (`ClippedPolyList`), the early-out test
//! (`EarlyOutPolyList`) and the swept box (`ExtrudedPolyList`).
//!
//! The original feeds these lists the polygons of the objects in the player's working set. They are stock Torque
//! classes (`collision/clippedPolyList.cc`, `earlyOutPolyList.cc`, `extrudedPolyList.cc`; the binary's calls are
//! `bin:0x4aa7c0` for the contact and `bin:0x4adc80` for the sweep). The structure of this port follows the
//! decompilation of those two functions (`work/t-049/find-contact.c.txt`, `work/t-049/update-pos.c.txt`) and the
//! stock source; the numbers (`sgFrontEpsilon`, `FaceEpsilon`, `EqualEpsilon`) are the stock constants,
//! `HYPOTHESIS` that the binary's copies hold the same values (the golden replay in `tests/movement_golden.rs`
//! is the check). The original computes in `f32` with x87 intermediates; an `f64` stands in for an extended
//! register and every store rounds to `f32` (T-047, `docs/research/physics.md`).

use botzin_game_schema::common::Vec3;

use crate::fmath::{add, dot, scale, sub};
use crate::world::CollisionPoly;

/// Narrows an x87 register to the `f32` a store writes.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the original stores the x87 value as an f32"
)]
pub(crate) const fn store(value: f64) -> f32 {
    value as f32
}

/// `PlaneF`: a unit normal and an offset, `n . p + d`.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Plane {
    /// Normal.
    pub n: Vec3,
    /// Offset.
    pub d: f32,
}

impl Plane {
    /// `PlaneF::distToPlane`: dot and offset in one extended expression.
    pub(crate) fn dist(&self, p: Vec3) -> f32 {
        store(
            f64::from(self.n[0]) * f64::from(p[0])
                + f64::from(self.n[1]) * f64::from(p[1])
                + f64::from(self.n[2]) * f64::from(p[2])
                + f64::from(self.d),
        )
    }

    /// `PlaneF::set(point, n)` for a unit axis normal: `d = -(point . n)`.
    fn axis(point: Vec3, n: Vec3) -> Self {
        Self {
            n,
            d: store(
                -(f64::from(point[0]) * f64::from(n[0])
                    + f64::from(point[1]) * f64::from(n[1])
                    + f64::from(point[2]) * f64::from(n[2])),
            ),
        }
    }

    /// `PlaneF::set(first, middle, last)`: the unit normal `(first - middle) x (last - middle)` through
    /// `middle` (`mPlane.h`).
    pub(crate) fn through(first: Vec3, middle: Vec3, last: Vec3) -> Self {
        let [ax, ay, az] = sub(first, middle).map(f64::from);
        let [bx, by, bz] = sub(last, middle).map(f64::from);
        let cross = [
            store(ay * bz - az * by),
            store(az * bx - ax * bz),
            store(ax * by - ay * bx),
        ];
        let squared = f64::from(dot(cross, cross));

        if squared == 0.0 {
            return Self {
                n: [0.0, 0.0, 1.0],
                d: store(-f64::from(middle[2])),
            };
        }
        let inverse = store(
            1.0 / (f64::from(cross[0]) * f64::from(cross[0])
                + f64::from(cross[1]) * f64::from(cross[1])
                + f64::from(cross[2]) * f64::from(cross[2]))
            .sqrt(),
        );

        Self::axis(middle, scale(cross, inverse))
    }

    /// `PlaneF::invert`.
    const fn inverted(self) -> Self {
        Self {
            n: [-self.n[0], -self.n[1], -self.n[2]],
            d: -self.d,
        }
    }
}

/// The six planes of a world box, in the order the original builds them (`-x`, `+y`, `+x`, `-y`, `-z`, `+z`;
/// `bin:0x4aa7c0`, `bin:0x4adc80`): a point is outside a plane when its distance is positive.
pub(crate) fn box_planes(min: Vec3, max: Vec3) -> [Plane; 6] {
    [
        Plane::axis(min, [-1.0, 0.0, 0.0]),
        Plane::axis(max, [0.0, 1.0, 0.0]),
        Plane::axis(max, [1.0, 0.0, 0.0]),
        Plane::axis(min, [0.0, -1.0, 0.0]),
        Plane::axis(min, [0.0, 0.0, -1.0]),
        Plane::axis(max, [0.0, 0.0, 1.0]),
    ]
}

/// A polygon corner with its plane-side mask.
#[derive(Clone, Copy, Debug)]
struct Corner {
    /// Position.
    point: Vec3,
    /// Bit `i` set when the corner is on the outer side of plane `i`.
    mask: u32,
}

/// `1 << index` for a plane index below 32, or 0.
fn bit(index: usize) -> u32 {
    u32::try_from(index)
        .ok()
        .and_then(|shift| 1_u32.checked_shl(shift))
        .unwrap_or(0)
}

/// The clipping step shared by `ClippedPolyList::end`, `EarlyOutPolyList::end` and `ExtrudedPolyList::testPoly`:
/// cut the loop against every plane in `enabled` that it crosses. `None` when the polygon is wholly outside a
/// plane or degenerates to fewer than three corners.
fn clip(mut corners: Vec<Corner>, planes: &[Plane], enabled: u32) -> Option<Vec<Corner>> {
    let (mut front, mut back) = (0_u32, 0_u32);

    for corner in &corners {
        let mask = corner.mask & enabled;

        front |= mask;
        back |= !mask;
    }
    if front == 0 {
        return Some(corners);
    }
    let cross = front & back;

    // Trivial reject: a plane that is not crossed has every corner on its outer side.
    if !cross & front != 0 {
        return None;
    }
    for (index, plane) in planes.iter().enumerate() {
        let plane_bit = bit(index);

        if enabled & cross & plane_bit == 0 {
            continue;
        }
        let mut next = Vec::with_capacity(corners.len() + 2);
        let mut previous = *corners.last()?;

        for current in &corners {
            if (previous.mask ^ current.mask) & plane_bit != 0 {
                let vv = [
                    current.point[0] - previous.point[0],
                    current.point[1] - previous.point[1],
                    current.point[2] - previous.point[2],
                ];
                let along = f64::from(plane.n[0]) * f64::from(vv[0])
                    + f64::from(plane.n[1]) * f64::from(vv[1])
                    + f64::from(plane.n[2]) * f64::from(vv[2]);
                let t = -f64::from(plane.dist(previous.point)) / along;
                let point = [0, 1, 2].map(|axis| {
                    store(
                        f64::from(previous.point.get(axis).copied().unwrap_or_default())
                            + f64::from(vv.get(axis).copied().unwrap_or_default()) * t,
                    )
                });
                let mut mask = 0;

                // The remaining planes, first outer one wins (stock `iv.mask`).
                for (later, other) in planes.iter().enumerate().skip(index + 1) {
                    if enabled & bit(later) != 0 && other.dist(point) > 0.0 {
                        mask = bit(later);
                        break;
                    }
                }
                next.push(Corner { point, mask });
            }
            if current.mask & plane_bit == 0 {
                next.push(*current);
            }
            previous = *current;
        }
        if next.len() < 3 {
            return None;
        }
        corners = next;
    }
    Some(corners)
}

/// The corners of `poly` with their masks against `planes`, each plane's mask bit set when the corner is at a
/// positive distance (`ClippedPolyList::addPoint`).
fn outer_corners(poly: &CollisionPoly, planes: &[Plane]) -> Vec<Corner> {
    poly.vertices
        .iter()
        .map(|point| {
            let mut mask = 0;

            for (index, plane) in planes.iter().enumerate() {
                if plane.dist(*point) > 0.0 {
                    mask |= bit(index);
                }
            }
            Corner {
                point: *point,
                mask,
            }
        })
        .collect()
}

/// The part of `poly` that lies inside `planes`, as `ClippedPolyList::end` keeps it, or `None` when it is
/// rejected. The player's lists have a zero `mNormal` (`bin:0x4aa7c0`), so no polygon is dropped for facing.
pub(crate) fn clipped_corners(poly: &CollisionPoly, planes: &[Plane]) -> Option<Vec<Vec3>> {
    clip(outer_corners(poly, planes), planes, u32::MAX)
        .map(|corners| corners.into_iter().map(|corner| corner.point).collect())
}

/// `EarlyOutPolyList`: whether any polygon reaches inside the box bounded by `planes`.
pub(crate) fn any_inside(polys: &[CollisionPoly], planes: &[Plane]) -> bool {
    polys
        .iter()
        .any(|poly| clip(outer_corners(poly, planes), planes, u32::MAX).is_some())
}

/// `Player::findContact`'s pick (`bin:0x4aa7c0`): the normal with the greatest `z` among the polygons that reach
/// inside `planes` (the first wins a tie), starting from `-1`. `None` when no polygon reaches inside.
pub(crate) fn flattest_normal(polys: &[CollisionPoly], planes: &[Plane]) -> Option<Vec3> {
    let mut best: Option<(f32, Vec3)> = None;
    let mut any = false;

    for poly in polys {
        if clip(outer_corners(poly, planes), planes, u32::MAX).is_none() {
            continue;
        }
        any = true;
        if poly.normal[2] > best.map_or(-1.0, |(z, _)| z) {
            best = Some((poly.normal[2], poly.normal));
        }
    }
    if any {
        Some(best.map_or([0.0; 3], |(_, normal)| normal))
    } else {
        None
    }
}

/// `sgFrontEpsilon` (`extrudedPolyList.cc`): a corner at least this far in front of a face plane pair counts as
/// in front.
const FRONT_EPSILON: f32 = 0.01;
/// `ExtrudedPolyList::FaceEpsilon`: the distance kept from a face.
const FACE_EPSILON: f32 = 0.01;
/// `ExtrudedPolyList::EqualEpsilon`: times closer than this are equal; a face is active above this dot.
const EQUAL_EPSILON: f32 = 0.0001;
/// `CollisionList::MaxCollisions`.
const MAX_COLLISIONS: usize = 64;

/// One collision the sweep found (`Collision`).
#[derive(Clone, Copy, Debug)]
pub(crate) struct Collision {
    /// The surface normal (the polygon's plane).
    pub normal: Vec3,
    /// `-dot(face normal, polygon normal)` of the box face that hit.
    pub face_dot: f32,
}

/// `CollisionList`: the earliest collisions of a sweep.
#[derive(Clone, Debug)]
pub(crate) struct CollisionList {
    /// The collisions at the earliest time.
    pub collisions: Vec<Collision>,
    /// Fraction of the move at which they happen (`2` while there is none).
    pub t: f32,
    /// The highest polygon corner among the earliest collisions.
    pub max_height: f32,
}

/// One face of the extruded box (`ExtrudedPolyList::ExtrudedFace`).
#[derive(Clone, Copy, Debug)]
struct Face {
    /// The face points into the move.
    active: bool,
    /// `maxDistance`: how far the face travels along its own normal.
    max_distance: f32,
    /// The face plane.
    plane: Plane,
    /// The extruded planes that bound this face's sweep.
    plane_mask: u32,
    /// Scratch: time of the last accepted test.
    time: f32,
    /// Scratch: height of the last accepted test.
    height: f32,
    /// Scratch: `-dot(face, polygon normal)` (stock `faceDot`).
    against: f32,
}

/// `ExtrudedPolyList`: a box swept along a vector, collected against polygons.
pub(crate) struct Extruded {
    /// The six faces of the box.
    faces: [Face; 6],
    /// Face planes and edge planes, in pairs (inverted first).
    planes: Vec<Plane>,
    /// The normalised velocity (zero when the velocity is zero).
    normal_velocity: Vec3,
    /// What has been found so far.
    pub list: CollisionList,
}

/// The box polyhedron's edges: `(vertex 0, vertex 1, face 0, face 1)` in `Polyhedron::buildBox` order
/// (`collision/polyhedron.cc`).
const EDGES: [(usize, usize, usize, usize); 12] = [
    (0, 1, 0, 4),
    (4, 5, 5, 0),
    (0, 4, 3, 0),
    (1, 2, 1, 4),
    (5, 6, 5, 1),
    (1, 5, 0, 1),
    (2, 3, 2, 4),
    (6, 7, 5, 2),
    (2, 6, 1, 2),
    (3, 0, 3, 4),
    (7, 4, 5, 3),
    (3, 7, 2, 3),
];

/// `Point3F::normalize`: the vector scaled by `1 / length`.
fn normalize(v: Vec3) -> Vec3 {
    let squared = f64::from(v[0]) * f64::from(v[0])
        + f64::from(v[1]) * f64::from(v[1])
        + f64::from(v[2]) * f64::from(v[2]);

    if squared == 0.0 {
        return v;
    }
    let factor = store(1.0 / squared.sqrt());

    v.map(|component| store(f64::from(component) * f64::from(factor)))
}

impl Extruded {
    /// `Polyhedron::buildBox` over the axis-aligned box `min..max` (the player's scaled box at its start
    /// position) and `ExtrudedPolyList::extrude` along `vector`, with the move's `velocity`
    /// (`setVelocity`, `setCollisionList`).
    pub(crate) fn new(min: Vec3, max: Vec3, vector: Vec3, velocity: Vec3) -> Self {
        let size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
        let (x, y, z) = (
            [size[0], 0.0, 0.0],
            [0.0, size[1], 0.0],
            [0.0, 0.0, size[2]],
        );
        let points = [
            min,
            add(min, y),
            add(add(min, x), y),
            add(min, x),
            add(min, z),
            add(add(min, y), z),
            add(add(add(min, x), y), z),
            add(add(min, x), z),
        ];
        let at = |index: usize| points.get(index).copied().unwrap_or(min);
        let unit_planes = [
            Plane::axis(at(0), [1.0, 0.0, 0.0]).inverted(),
            Plane::axis(at(2), [0.0, 1.0, 0.0]),
            Plane::axis(at(2), [1.0, 0.0, 0.0]),
            Plane::axis(at(0), [0.0, 1.0, 0.0]).inverted(),
            Plane::axis(at(0), [0.0, 0.0, 1.0]).inverted(),
            Plane::axis(at(4), [0.0, 0.0, 1.0]),
        ];
        let mut planes = Vec::new();
        let mut faces = unit_planes.map(|plane| Face {
            active: false,
            max_distance: 0.0,
            plane,
            plane_mask: 0,
            time: 0.0,
            height: 0.0,
            against: 0.0,
        });

        for face in &mut faces {
            let dot = store(
                f64::from(face.plane.n[0]) * f64::from(vector[0])
                    + f64::from(face.plane.n[1]) * f64::from(vector[1])
                    + f64::from(face.plane.n[2]) * f64::from(vector[2]),
            );

            face.active = dot > EQUAL_EPSILON;
            if face.active {
                face.max_distance = dot;
                face.plane_mask = bit(planes.len());
                planes.push(face.plane.inverted());
                planes.push(face.plane);
            }
        }
        for (v0, v1, f0, f1) in EDGES {
            let active = |index: usize| faces.get(index).is_some_and(|face| face.active);

            if active(f0) || active(f1) {
                let p1 = at(v1);
                let p2 = at(v0);
                let p3 = add(p2, vector);
                let plane = Plane::through(p3, p2, p1);
                let mask = bit(planes.len());

                planes.push(plane);
                planes.push(plane.inverted());
                if let Some(face) = faces.get_mut(f0) {
                    face.plane_mask |= mask;
                }
                if let Some(face) = faces.get_mut(f1) {
                    face.plane_mask |= mask << 1;
                }
            }
        }
        let moving = velocity.iter().any(|component| *component != 0.0);

        Self {
            faces,
            planes,
            normal_velocity: if moving {
                normalize(velocity)
            } else {
                [0.0; 3]
            },
            list: CollisionList {
                collisions: Vec::new(),
                t: 2.0,
                max_height: 0.0,
            },
        }
    }

    /// `ExtrudedPolyList::addPoint` and `end` for one polygon: its corners' masks against the extruded planes,
    /// then the face tests and the collision list update.
    pub(crate) fn add(&mut self, poly: &CollisionPoly) {
        let normal = poly.normal;
        let facing = f64::from(normal[0]) * f64::from(self.normal_velocity[0])
            + f64::from(normal[1]) * f64::from(self.normal_velocity[1])
            + f64::from(normal[2]) * f64::from(self.normal_velocity[2]);

        if self.list.collisions.len() >= MAX_COLLISIONS || store(facing) > 0.0 {
            return;
        }
        let corners: Vec<Corner> = poly
            .vertices
            .iter()
            .map(|point| {
                let mut mask = 0;

                for (index, plane) in self.planes.iter().enumerate().step_by(2) {
                    if plane.dist(*point) >= FRONT_EPSILON {
                        mask |= bit(index);
                    } else {
                        mask |= bit(index + 1);
                    }
                }
                Corner {
                    point: *point,
                    mask,
                }
            })
            .collect();
        let mut hits: Vec<(usize, bool)> = Vec::new();

        for pass_edges in [false, true] {
            for index in 0..self.faces.len() {
                let Some(face) = self.faces.get_mut(index) else {
                    continue;
                };

                if !face.active {
                    continue;
                }
                face.against = store(
                    -(f64::from(face.plane.n[0]) * f64::from(normal[0])
                        + f64::from(face.plane.n[1]) * f64::from(normal[1])
                        + f64::from(face.plane.n[2]) * f64::from(normal[2])),
                );
                if (face.against > 0.0) != pass_edges {
                    let face = *face;

                    if let Some(found) = test_poly(&face, &self.planes, &corners)
                        && let Some(slot) = self.faces.get_mut(index)
                    {
                        slot.time = found.time;
                        slot.height = found.height;
                        hits.push((index, pass_edges));
                    }
                }
            }
            if !hits.is_empty() {
                break;
            }
        }
        let Some((best, _)) = hits.iter().copied().reduce(|best, next| {
            let dot = |index: usize| self.faces.get(index).map_or(0.0, |face| face.against);

            if dot(next.0) > dot(best.0) {
                next
            } else {
                best
            }
        }) else {
            return;
        };
        let Some(face) = self.faces.get(best).copied() else {
            return;
        };

        if face.time <= self.list.t + EQUAL_EPSILON {
            if face.time < self.list.t - EQUAL_EPSILON {
                self.list.t = face.time;
                self.list.collisions.clear();
                self.list.max_height = face.height;
            } else if face.height > self.list.max_height {
                self.list.max_height = face.height;
            }
            self.list.collisions.push(Collision {
                normal,
                face_dot: face.against,
            });
        }
    }
}

/// What a face test found.
struct Found {
    /// Fraction of the move.
    time: f32,
    /// Highest corner within the face's travel.
    height: f32,
}

/// `ExtrudedPolyList::testPoly`: clip the polygon to the sweep of `face` and measure the closest corner.
fn test_poly(face: &Face, planes: &[Plane], corners: &[Corner]) -> Option<Found> {
    let clipped = clip(corners.to_vec(), planes, face.plane_mask)?;
    let mut best_distance = 1.0e30_f32;
    let mut height = -1.0e30_f32;

    for corner in &clipped {
        let dist = face.plane.dist(corner.point);

        if dist <= best_distance {
            best_distance = if dist < 0.0 { 0.0 } else { dist };
        }
        if corner.point[2] > height && dist < face.max_distance {
            height = corner.point[2];
        }
    }
    (best_distance < face.max_distance + FACE_EPSILON).then(|| Found {
        time: store(f64::from(best_distance) / f64::from(face.max_distance)),
        height,
    })
}
