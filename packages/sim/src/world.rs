//! The world-geometry seam (ADR 0011, Decision 1: `WorldQuery`).
//!
//! Static geometry (terrain, shapes, the mission area) is content: it never changes during a match, so it is
//! never in the rollback state, and the simulation reads it only through this trait. T-048 supplies the
//! implementation over `world_1`'s terrain; until then [`MissionAreaWorld`] and [`FlatWorld`] answer what the
//! rules need.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::MissionArea;

/// `double[0x71c838]` (`0x3fb999999999a000`): the distance the armed-hit path moves the impact along the hit
/// normal (`fld [0x71c838]; fmul normal`, `bin:0x4b5fc3..0x4b5fe3`). It is `0.1` rounded to 40 mantissa bits, not
/// the nearest double to `0.1`.
const IMPACT_OFFSET: f64 = f64::from_bits(0x3fb9_9999_9999_a000);

/// What `Container::castRay` fills in for the first surface a segment meets (`RayInfo`: `t` at `+0x2c`,
/// point at `+0x04`, normal at `+0x10`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WorldHit {
    /// Fraction along the segment, `0..=1`.
    pub t: f32,
    /// `from * (1 - t) + to * t`, in world space.
    pub point: Vec3,
    /// The surface normal as the hit object reports it. The terrain's is the stock triangle-plane normal
    /// (`bin:0x6160c0`); a static's is its hull plane in the shape's own space (see
    /// `botzin_dts_collision::StaticHit::normal`).
    pub normal: Vec3,
}

impl WorldHit {
    /// The position the projectile tick dispatches an armed impact at: `point + normal * 0.1`, per axis
    /// `f32(f32(normal * 0.1) + point)` (`bin:0x4b5fbf..0x4b5feb`: `fmul` by the double, store as `f32`, `fadd`,
    /// store as `f32`). Past the arming ticks the tick moves the projectile here and zeroes its velocity
    /// (`docs/research/physics.md`, "Terrain collision").
    #[must_use]
    pub fn impact_point(&self) -> Vec3 {
        let moved = |axis: usize| {
            let normal = self.normal.get(axis).copied().unwrap_or_default();
            let point = self.point.get(axis).copied().unwrap_or_default();

            #[expect(
                clippy::cast_possible_truncation,
                reason = "the original stores the x87 product as an f32"
            )]
            let shift = (f64::from(normal) * IMPACT_OFFSET) as f32;

            shift + point
        };

        [moved(0), moved(1), moved(2)]
    }
}

/// One convex collision polygon of the static world, in world space: what `Convex::getPolyList` feeds an
/// `AbstractPolyList` (`addPoint`, `vertex`, `plane`). The plane is the polygon's own, not recomputed from the
/// clipped shape.
#[derive(Clone, Debug, PartialEq)]
pub struct CollisionPoly {
    /// The loop of corners, in the order the object emits them.
    pub vertices: Vec<Vec3>,
    /// Unit plane normal, pointing out of the solid.
    pub normal: Vec3,
    /// Plane offset: `normal . p + d == 0` on the polygon.
    pub d: f32,
    /// The polygon belongs to a `StaticObjectType` object (a `TSStatic`), the only kind `Player::step` climbs.
    pub is_static: bool,
}

/// A collision polygon borrowed from world data or a stack-built primitive.
#[derive(Clone, Copy)]
pub struct CollisionFace<'a> {
    /// Corners in emitted order.
    pub vertices: &'a [Vec3],
    /// Outward unit normal.
    pub normal: Vec3,
    /// Plane offset.
    pub d: f32,
    /// Whether this face belongs to a static shape.
    pub is_static: bool,
}

impl CollisionPoly {
    /// Borrows this owned polygon for a query visitor.
    #[must_use]
    pub fn face(&self) -> CollisionFace<'_> {
        CollisionFace {
            vertices: &self.vertices,
            normal: self.normal,
            d: self.d,
            is_static: self.is_static,
        }
    }
}

/// Read-only questions the rules ask about the static world. Implementations hold no mutable state.
pub trait WorldQuery {
    /// Mission-order kill-volume bounds preloaded with the world.
    fn kill_boxes(&self) -> &[crate::damage_model::WorldBox] {
        &[]
    }
    /// Mission-order physical-zone bounds preloaded with the world.
    fn zone_boxes(&self) -> &[crate::damage_model::WorldBox] {
        &[]
    }
    /// The preloaded cosines for the armor's run and jump slope limits.
    fn surface_cosines(&self, armor: &botzin_game_schema::content::ArmorDef) -> [f32; 2] {
        crate::player_move::surface_cosines(armor)
    }

    /// The collision polygons of every object in the player's collision-move mask that overlap the world box
    /// `min..max` (`Container::findObjects` then `Convex::getPolyList`, `bin:0x4adc80`, `bin:0x4aa7c0`), or
    /// `None` when this world has no collision model at all. The simulation does not move a bot in a world that
    /// answers `None` (a bot keeps the position it was placed at), which keeps worlds that only answer the
    /// rules' ray casts unchanged.
    fn collision_polygons(&self, _min: Vec3, _max: Vec3) -> Option<Vec<CollisionPoly>> {
        None
    }

    /// Visits collision faces without allocation, or returns `None` when there is no collision model.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(CollisionFace<'_>),
    ) -> Option<()>;

    /// `Container::castRay` over terrain, interiors and static shapes, from `from` to `to`: the first surface
    /// the segment meets with its normal, or `None` (`bin:0x5fbff0`; the projectile tick calls it with mask
    /// `0x801400d`, `bin:0x4b5f45`).
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit>;

    /// Cast for an unarmed bounce. Interiors report +Z when the segment starts inside
    /// (`bin:0x4b60f0` and the trajectory preview at `bin:0x4e7e3b`).
    fn cast_bounce_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast_hit(from, to)
    }

    /// Explosion coverage cast with the mask from `script:base/server/radiusDamage.cs:27`.
    /// `TSStatic` is excluded (`bin:0x4e20b7`); other worlds may use their ordinary cast.
    fn cast_coverage(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast_hit(from, to)
    }

    /// `containerRayCast` over terrain, interiors and static shapes, from `from` to `to`: the first hit point,
    /// or `None` (`script:base/server/game.cs:621 "containerRayCast"`, used by spawn placement).
    fn cast_segment(&self, from: Vec3, to: Vec3) -> Option<Vec3> {
        self.cast_hit(from, to).map(|hit| hit.point)
    }

    /// `ShapeBase::isInMissionArea` (`bin:0x727a14`, `script:base/server/game.cs:332
    /// "!%player.isInMissionArea()"`).
    fn inside_mission_area(&self, position: Vec3) -> bool;

    /// The ground's height under world `(x, y)`, or `None` where there is none (a hole, or no ground model):
    /// the ground-height half of ADR 0011's seam (T-047's flight uses it).
    fn ground_height(&self, x: f32, y: f32) -> Option<f32>;

    /// The fluid accept mask of each water block of the map, in mission order (`fluid::IsFluidAtXY`, T-227). A world
    /// without terrain answers none, and a block without a mask is tested by its rectangle
    /// ([`crate::hazard::point_in_water_region`]).
    fn fluid_masks(&self) -> &[crate::fluid_mask::FluidMask] {
        &[]
    }
}

/// `HYPOTHESIS` (T-048 recovers the engine function at `bin:0x727a14`): the mission area is the XY rectangle
/// `Area = "x y width height"` (`script:base/data/missions/world_1.mis:10`); height is not checked.
#[must_use]
pub fn in_area_rect(area: &MissionArea, position: Vec3) -> bool {
    let [x, y, width, height] = area.area;

    position[0] >= x && position[0] < x + width && position[1] >= y && position[1] < y + height
}

/// A world that knows only the mission area; segment casts never hit, so spawn placement keeps each
/// sphere's own height. The default until T-048.
#[derive(Clone, Copy, Debug)]
pub struct MissionAreaWorld {
    /// The map's mission area.
    area: MissionArea,
}

impl MissionAreaWorld {
    /// A world over `area`.
    #[must_use]
    pub const fn new(area: MissionArea) -> Self {
        Self { area }
    }
}

impl WorldQuery for MissionAreaWorld {
    /// This world has no movement collision model.
    fn visit_collision_faces(
        &self,
        _min: Vec3,
        _max: Vec3,
        _visit: &mut dyn FnMut(CollisionFace<'_>),
    ) -> Option<()> {
        None
    }

    /// Never hits: there is no terrain here.
    fn cast_hit(&self, _from: Vec3, _to: Vec3) -> Option<WorldHit> {
        None
    }

    /// `HYPOTHESIS` rectangle test, see [`in_area_rect`].
    fn inside_mission_area(&self, position: Vec3) -> bool {
        in_area_rect(&self.area, position)
    }

    /// No ground model here.
    fn ground_height(&self, _x: f32, _y: f32) -> Option<f32> {
        None
    }
}

/// A flat ground plane at a fixed height, inside a mission area: enough to exercise spawn placement.
#[derive(Clone, Copy, Debug)]
pub struct FlatWorld {
    /// The map's mission area.
    area: MissionArea,
    /// Height of the ground plane.
    ground_z: f32,
}

impl FlatWorld {
    /// A flat world with the ground at `ground_z`.
    #[must_use]
    pub const fn new(area: MissionArea, ground_z: f32) -> Self {
        Self { area, ground_z }
    }
}

impl WorldQuery for FlatWorld {
    /// This world has no movement collision model.
    fn visit_collision_faces(
        &self,
        _min: Vec3,
        _max: Vec3,
        _visit: &mut dyn FnMut(CollisionFace<'_>),
    ) -> Option<()> {
        None
    }

    /// Hits the plane when the segment crosses it; the normal is straight up, `t` is where the segment's height
    /// reaches the plane (0 for a level segment).
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        let (low, high) = if from[2] <= to[2] {
            (from[2], to[2])
        } else {
            (to[2], from[2])
        };

        let rise = to[2] - from[2];
        let t = if rise == 0.0 {
            0.0
        } else {
            (self.ground_z - from[2]) / rise
        };

        (low <= self.ground_z && self.ground_z <= high).then_some(WorldHit {
            t,
            point: [from[0], from[1], self.ground_z],
            normal: [0.0, 0.0, 1.0],
        })
    }

    /// `HYPOTHESIS` rectangle test, see [`in_area_rect`].
    fn inside_mission_area(&self, position: Vec3) -> bool {
        in_area_rect(&self.area, position)
    }

    /// The plane's height everywhere.
    fn ground_height(&self, _x: f32, _y: f32) -> Option<f32> {
        Some(self.ground_z)
    }
}
