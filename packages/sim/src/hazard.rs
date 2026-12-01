//! Kill volumes and water (T-083).
//!
//! # What `world_1` places
//!
//! - A `Trigger(KillTrigger)` with a 600 x 600 x 20 box and damage type `DeepWater`
//!   (`script:base/data/missions/world_1.mis:903 "new Trigger(KillTrigger)"`);
//! - a `WaterBlock(River)` over it (`script:base/data/missions/world_1.mis:865 "new WaterBlock(River)"`),
//!   liquid type `OceanWater`.
//!
//! # The kill volume
//!
//! - **Shape.** The `polyhedron` field is an origin and three edge vectors; `setDataTypeTriggerPolyhedron` builds the
//!   eight corners `origin + a v0 + b v1 + c v2` and six planes (stock `trigger.cc`, linked from
//!   `docs/research/sim-core.md`, "Water and kill volumes"). The object's scale multiplies the polyhedron
//!   (`Trigger::setTransform` builds the base transform `scale(1 / mObjScale) * worldToObj`), so the volume is the
//!   polyhedron's box scaled and moved to the trigger's position. For `world_1` the vectors are `(1 0 0)`, `(0 -1 0)`
//!   and `(0 0 1)`, so the volume spans x `-316.532 .. 283.468`, y `-626.463 .. -26.463`, z `23.0627 .. 43.0627`.
//! - **When a bot is "in" it.** `Player::findContact` (`bin:0x4aa7c0`, called by `updateMove` every tick) walks the
//!   player's collision working set; for an object of type `TriggerObjectType` (`0x20`) it calls
//!   `Trigger::potentialEnterObject` (`bin:0x4df8e0`) with no other condition. That calls `Trigger::testObject`
//!   (`bin:0x4ddae0`), which asks the player to build its poly list (`Player::buildPolyList`, vtable `bin:0x727170` to
//!   `bin:0x4a1fc0`: the object box at the player's position, no yaw) into the trigger's `ClippedPolyList`; the test
//!   is that a polygon survives the clip against the six planes. So a bot is in the volume when a **face of its box**
//!   reaches the volume ([`box_in_volume`]).
//! - **What happens.** `onEnterTrigger` runs `%obj.Damage("0", "0 0 0", "9999", %trigger.damageType)`
//!   (`script:base/server/fxdata.cs:2446 "%obj.Damage(\"0\", \"0 0 0\", \"9999\", %trigger.damageType)"`): no source
//!   object, the damage type of the volume. It is the ordinary `Armor::Damage`, so a bot that is already dead takes
//!   nothing, and `/ HTMod` and the clamp apply ([`crate::damage::apply_damage`]). The kill is a death with no killer
//!   (a self kill, or credited to the last pusher: `script:base/server/game.cs:963 "else if (isObject(%impulseClient)
//!   && %impulseClient != %this)"`). The turn is not touched by the death itself; the bot is destroyed 1 s later and
//!   removed 5 s later, when `removePlayer` hands a bot to the client whose turn it is
//!   ([`crate::respawn::remove_player`]).
//! - **Timing.** The test runs inside `updateMove` at the position the bot had when the tick began, before
//!   `updatePos` moves it. The bot is already disabled for the rest of that `updateMove` (it can no longer jump).
//!
//! `HYPOTHESIS` (stateless): the engine remembers which objects are inside a trigger (`Trigger::mObjects`) and drops
//! one when `Trigger::processTick` finds it outside (every third tick), so an object cannot enter twice in a row.
//! The port does not keep that list: a kill needs an `Alive` bot, and the 9999 damage kills it on the first call, so a
//! bot that is in the list is dead and the repeat entries do nothing. A parked bot is reused at a spawn point, outside
//! the volume, so a stale list entry cannot suppress a later entry (no `world_1` spawn is inside the volume).
//!
//! `HYPOTHESIS`: the content schema has no trigger rotation. `world_1`'s is `rotation = "1 0 0 0"`
//! (`script:base/data/missions/world_1.mis:905 "rotation"`, angle 0), so the box is axis aligned.
//!
//! # Water
//!
//! The water block is **not** the killing volume and not a box. Stock `WaterBlock` and Botzin's agree on:
//!
//! - `isPointSubmerged` (`bin:0x628a00`): false above the surface `mSurfaceZ` (`+0x504`), then a lookup in the fluid's
//!   accept mask by x and y (`bin:0x60abc0`). There is **no lower bound**: the block's `scale.z` only places the
//!   surface (`mSurfaceZ = position.z + scale.z`, stock `waterBlock.cc:123`).
//! - `removeWetEdges = 0` makes the block's bounds global (stock `waterBlock.cc:399` `setGlobalBounds`), so every
//!   shape query finds it and the point test above decides.
//! - `ShapeBase::updateContainer` (`bin:0x4c2d30`) with its water callback (`bin:0x4c2b20`) tests the point
//!   (box centre x, box centre y, box bottom z), takes the coverage `(surface - box.min.z) / height` clamped to 1, and
//!   only from a coverage of 0.1 changes the drag (`drag x viscosity x coverage`) and the buoyancy.
//! - `Armor::onEnterLiquid` does nothing for liquid types 0 to 3 (water, ocean, river, stagnant) and starts lava damage
//!   for types 4 to 6 (`script:base/server/player.cs:1388 "%obj.setDamageDt($DamageLava, \"Lava\")"`), so `OceanWater`
//!   itself never hurts; death comes from the kill volume only.
//! - `isPointValid` refuses a spawn point only inside a `Lava` or `Acid` block
//!   (`script:base/server/game.cs:596 "if (%obj.liquidType $= \"Lava\" || %obj.liquidType $= \"Acid\")"`); `world_1`'s
//!   block is `OceanWater`, so no `world_1` spawn is refused.
//!
//! The mask is recovered (T-227, [`crate::fluid_mask`], `docs/research/player-water.md` "The fluid accept mask"):
//! `bin:0x60abc0` shifts by 6 (7 for a 16-unit square) because Botzin's fluid has no high-resolution mode, and its
//! mask is built from the terrain heights, the surface plus half the wave amplitude and `removeWetEdges`.
//! [`point_submerged`] is the engine's `isPointSubmerged` given the mask; [`point_in_water_region`] is the surface
//! test plus the block's rectangle, used only for a block with no mask (a world built without terrain). The live sim
//! builds one mask per block at load from the map's terrain ([`crate::terrain_world::TerrainWorld::from_content`],
//! `waveMagnitude` and `removeWetEdges` from the content, schema v7) and [`update_container`], [`water_coverage`] and
//! `isPointValid` ([`crate::spawn`]) use it. For `world_1` inside the mission area the kill volume covers the whole water (see [`water_coverage`]'s
//! test), and a bot just above the volume's top has a coverage under 0.1, so the water physics is inert wherever a
//! living bot can stand there. On `iceland` the surface is 1.07 above the volume's top, so a living bot can stand
//! covered by up to 0.7 (T-191); [`update_container`] gives it the drag and buoyancy of `updateContainer` (T-198).

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ArmorDef, KillVolume, MapDef, PhysicalZone, WaterBlock};

use crate::damage_model::WorldBox;
use crate::fluid_mask::FluidMask;

/// The coverage below which `updateContainer` leaves the drag and buoyancy alone (`bin:0x4c2d30`: `if (coverage <
/// 0.1) return`, the double at `bin:0x71c838`).
pub const MIN_WATER_COVERAGE: f32 = 0.1;

/// Fluid space is the world plus 1024 on x and y (stock `waterBlock.cc:120`; Botzin's `bin:0x628a00` adds the value
/// stored at `+0x508`, `HYPOTHESIS`: 1024 as in stock).
const FLUID_OFFSET: f32 = 1024.0;

/// One component of a vector, 0 when the index is out of range.
fn at(vector: Vec3, axis: usize) -> f32 {
    vector.get(axis).copied().unwrap_or_default()
}

/// The world-space box of a Torque polyhedron volume: the eight corners, scaled, then moved to `position`.
fn polyhedron_box(position: Vec3, scale: Vec3, polyhedron: [Vec3; 4]) -> WorldBox {
    let [origin, edge_x, edge_y, edge_z] = polyhedron;
    let mut min = [f32::INFINITY; 3];
    let mut max = [f32::NEG_INFINITY; 3];

    for bits in 0_u8..8 {
        let weight = |bit: u8| f32::from(u8::from(bits & bit != 0));
        let corner: Vec3 = core::array::from_fn(|axis| {
            let local = at(origin, axis)
                + weight(1) * at(edge_x, axis)
                + weight(2) * at(edge_y, axis)
                + weight(4) * at(edge_z, axis);

            local * at(scale, axis) + at(position, axis)
        });

        for axis in 0..3 {
            if let (Some(low), Some(high)) = (min.get_mut(axis), max.get_mut(axis)) {
                *low = low.min(at(corner, axis));
                *high = high.max(at(corner, axis));
            }
        }
    }
    WorldBox { min, max }
}

/// The world-space box of a kill volume: the eight polyhedron corners, scaled, then moved to the position.
#[must_use]
pub fn kill_volume_box(volume: &KillVolume) -> WorldBox {
    polyhedron_box(volume.position, volume.scale, volume.polyhedron)
}

/// The world-space box of a `PhysicalZone` (`PhysicalZone::testObject`, `bin:0x49d0c0`, T-239).
///
/// `HYPOTHESIS`: axis-aligned like [`kill_volume_box`]; `world_2.mis:787` has `rotation = "1 0 0 0"` (angle 0).
#[must_use]
pub fn physical_zone_box(zone: &PhysicalZone) -> WorldBox {
    polyhedron_box(zone.position, zone.scale, zone.polyhedron)
}

/// Whether a point lies inside (or on the boundary of) an axis-aligned `PhysicalZone`.
#[must_use]
pub fn point_in_physical_zone(zone: &PhysicalZone, point: Vec3) -> bool {
    point_in_box(&physical_zone_box(zone), point)
}

/// Inclusive containment in a preloaded zone.
fn point_in_box(bounds: &WorldBox, point: Vec3) -> bool {
    (0..3).all(|axis| {
        let value = at(point, axis);

        value >= at(bounds.min, axis) && value <= at(bounds.max, axis)
    })
}

/// The product of `gravityMod` over every `PhysicalZone` of `map` containing `point`, or `1.0` when none does
/// (`ShapeBase::physicalZoneFind`, `bin:0x4c2c83..0x4c2c8f`; `GuiTrajectoryHud`, `bin:0x4e70b0`).
#[must_use]
pub fn physical_zone_gravity_mod(map: &MapDef, point: Vec3) -> f32 {
    gravity_in_zones(map, &[], point)
}

/// Accumulates gravity from the mission's preloaded bounds in mission order.
pub(crate) fn gravity_in_zones(map: &MapDef, boxes: &[WorldBox], point: Vec3) -> f32 {
    if map.physical_zones.is_empty() {
        return 1.0;
    }
    let mut gravity_mod = 1.0_f32;

    for (index, zone) in map.physical_zones.iter().enumerate() {
        if point_in_box(
            &boxes
                .get(index)
                .copied()
                .unwrap_or_else(|| physical_zone_box(zone)),
            point,
        ) {
            gravity_mod =
                crate::collide::store(f64::from(zone.gravity_mod) * f64::from(gravity_mod));
        }
    }
    gravity_mod
}

/// `Trigger::testObject` for an axis-aligned trigger and a player box: some face of `player` survives the clip
/// against the trigger's six planes (`bin:0x4ddae0`; the clip is stock `ClippedPolyList::end`, vertices on a plane
/// count as inside).
///
/// A face of the box lies on one of its six planes, so it reaches the trigger when the boxes overlap and one of the
/// player's min or max planes lies within the trigger's range on its axis. A box that lies strictly inside the
/// trigger still has all its faces inside. A trigger that lies strictly inside the box would have no face inside; it
/// cannot happen for a 600 x 600 x 20 volume against a bot.
#[must_use]
pub fn box_in_volume(player: &WorldBox, volume: &WorldBox) -> bool {
    let overlaps = (0..3).all(|axis| {
        at(player.min, axis) <= at(volume.max, axis) && at(player.max, axis) >= at(volume.min, axis)
    });
    let face_inside = (0..3).any(|axis| {
        let within = |value: f32| value >= at(volume.min, axis) && value <= at(volume.max, axis);

        within(at(player.min, axis)) || within(at(player.max, axis))
    });

    overlaps && face_inside
}

/// The first kill volume of `map` that the bot's box is in, in mission order. The engine walks the working set
/// in its own order; with one volume the order is moot (`HYPOTHESIS` for more).
#[must_use]
pub fn killing_volume<'a>(map: &'a MapDef, player: &WorldBox) -> Option<&'a KillVolume> {
    killing_volume_cached(map, &[], player)
}

/// Finds the first touching trigger using mission-order cached bounds.
pub(crate) fn killing_volume_cached<'a>(
    map: &'a MapDef,
    boxes: &[WorldBox],
    player: &WorldBox,
) -> Option<&'a KillVolume> {
    map.kill_volumes
        .iter()
        .enumerate()
        .find_map(|(index, volume)| {
            box_in_volume(
                player,
                &boxes
                    .get(index)
                    .copied()
                    .unwrap_or_else(|| kill_volume_box(volume)),
            )
            .then_some(volume)
        })
}

/// `mSurfaceZ = P.z + mObjScale.z` (stock `waterBlock.cc:123`): the water surface, `f32` sum.
#[must_use]
pub fn water_surface_z(block: &WaterBlock) -> f32 {
    at(block.position, 2) + at(block.scale, 2)
}

/// The block's rectangle in world x and y, as `fluid::SetInfo` snaps it (stock `fluidSupport.cc:365`): the
/// corner is rounded to the 8-unit square grid and the size to whole squares, rounded up to a multiple of 8 (at most
/// 256; Botzin has no high-resolution mode, T-227). `(min, max)` per axis, `max` exclusive. The block's accept mask
/// ([`crate::fluid_mask::FluidMask`]) is inside this rectangle, except for the wrap at the period.
#[must_use]
pub fn water_rectangle(block: &WaterBlock) -> ([f32; 2], [f32; 2]) {
    let axis = |axis: usize| {
        let origin = at(block.position, axis) + FLUID_OFFSET;
        let square = snap_square(origin);
        let count = snap_count(at(block.scale, axis));
        let low = square_to_f32(square) * 8.0 - FLUID_OFFSET;

        (low, low + square_to_f32(count) * 8.0)
    };
    let (min_x, max_x) = axis(0);
    let (min_y, max_y) = axis(1);

    ([min_x, min_y], [max_x, max_y])
}

/// `m_SquareX0 = (s32)((X0 / 8.0f) + 0.5f)`, clamped to `0..=2040`.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the engine converts with an `(s32)` cast, which truncates toward zero"
)]
fn snap_square(origin: f32) -> i32 {
    (((origin / 8.0) + 0.5) as i32).clamp(0, 2040)
}

/// `m_SquaresInX` for a block of `size` along an axis: whole squares, rounded up to a multiple of 8 and clamped to
/// `8..=256` (`bin:0x60a62e..0x60a67f`). Botzin's `fluid::SetInfo` has no high-resolution branch (stock rounds a
/// block of at most 128 squares per axis to a multiple of 4), see [`crate::fluid_mask`].
#[expect(
    clippy::cast_possible_truncation,
    reason = "the engine converts with an `(s32)` cast, which truncates toward zero"
)]
fn snap_count(size: f32) -> i32 {
    let squares = ((size / 8.0) + 0.5) as i32;
    let rounded = ((squares + 7) & !7).min(256);

    if rounded <= 0 { 8 } else { rounded }
}

/// An `i32` square count as `f32` (counts are at most 2048).
#[expect(
    clippy::cast_precision_loss,
    reason = "square indices and counts are below 2^24"
)]
const fn square_to_f32(value: i32) -> f32 {
    value as f32
}

/// The necessary condition of `WaterBlock::isPointSubmerged` (`bin:0x628a00`): at or below the surface and inside
/// the block's rectangle. The engine then consults the accept mask, which is not recovered (module docs), so this is
/// an upper bound of the engine's answer.
#[must_use]
pub fn point_in_water_region(block: &WaterBlock, point: Vec3) -> bool {
    let (min, max) = water_rectangle(block);

    at(point, 2) <= water_surface_z(block)
        && (0..2).all(|axis| {
            let value = at(point, axis);

            value >= min.get(axis).copied().unwrap_or_default()
                && value < max.get(axis).copied().unwrap_or_default()
        })
}

/// `WaterBlock::isPointSubmerged` (`bin:0x628a00`) with a world-space `point`: false above the surface, else the
/// fluid's accept mask ([`FluidMask::accepts`], `bin:0x60abc0`). Without a mask the rectangle is used
/// ([`point_in_water_region`]).
#[must_use]
pub fn point_submerged(block: &WaterBlock, mask: Option<&FluidMask>, point: Vec3) -> bool {
    match mask {
        Some(mask) => at(point, 2) <= water_surface_z(block) && mask.accepts(point),
        None => point_in_water_region(block, point),
    }
}

/// `waterFind` (`bin:0x4c2b20`) for one block and a shape's world box: `None` when the point (box centre x, box
/// centre y, box bottom z) is not in the block ([`point_submerged`]: the block's fluid mask, or its rectangle without one), else the coverage,
/// `1` when the box top is at or below the surface and `(surface - min.z) / (max.z - min.z)` otherwise.
#[must_use]
pub fn water_coverage(
    block: &WaterBlock,
    mask: Option<&FluidMask>,
    shape: &WorldBox,
) -> Option<f32> {
    let [center_x, center_y, _] = shape.center();
    let bottom = at(shape.min, 2);

    if !point_submerged(block, mask, [center_x, center_y, bottom]) {
        return None;
    }
    let surface = water_surface_z(block);
    let top = at(shape.max, 2);

    // `bin:0x4c2bd0..0x4c2be2`: both differences and the quotient on the x87 stack, one `f32` store.
    Some(if top <= surface {
        1.0
    } else {
        crate::collide::store(
            (f64::from(surface) - f64::from(bottom)) / (f64::from(top) - f64::from(bottom)),
        )
        .clamp(0.0, 1.0)
    })
}

/// What `ShapeBase::updateContainer` (`bin:0x4c2d30`, stock `shapeBase.cc:1280`) leaves in a player for the next
/// `updateMove`: `mWaterCoverage` (`+0x69c`), `mDrag` (`+0x68c`), `mBuoyancy` (`+0x690`), `mGravityMod` (`+0x6ac`)
/// and `mAppliedForce` (`+0x6a0..+0x6a8`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Container {
    /// The share of the box under the surface, `0..=1`.
    pub coverage: f32,
    /// `mDrag`: the datablock's `drag`, or `drag x viscosity x coverage` from a coverage of 0.1.
    pub drag: f32,
    /// `mBuoyancy`: 0, or `(water density / datablock density) x coverage` from a coverage of 0.1.
    pub buoyancy: f32,
    /// `mGravityMod` (`+0x6ac`): 1, multiplied by each overlapping active `PhysicalZone::mGravityMod`
    /// (`bin:0x4c2d63`, `bin:0x4c2c83..0x4c2c8f`; T-239).
    pub gravity_mod: f32,
    /// `mAppliedForce` (`+0x6a0..+0x6a8`): `[0, 0, 0]`, summed with each overlapping active
    /// `PhysicalZone::mAppliedForce` (`bin:0x4c2d6b..0x4c2d77`, `bin:0x4c2c95..0x4c2cc5`; T-239).
    pub applied_force: Vec3,
}

/// `ShapeBase::updateContainer` (`bin:0x4c2d30`) for a player whose datablock is `armor` and whose world box is
/// `shape`, with `waterFind` (`bin:0x4c2b20`) for every water block and `physicalZoneFind` (`bin:0x4c2c50`) for
/// every `PhysicalZone` of `map`. Returns the container and the liquid type of the block that set the coverage
/// (`mLiquidType`, `+0x694`).
///
/// - The drag starts as the datablock's (`[+0x26c]+0x6c`), the buoyancy and the coverage as 0, `mGravityMod` as 1
///   (`bin:0x4c2d63`) and `mAppliedForce` as `[0, 0, 0]` (`bin:0x4c2d6b..0x4c2d77`).
/// - Each `PhysicalZone` overlapping `shape` (`PhysicalZone::testObject`, `bin:0x49d0c0`, identical `ClippedPolyList`
///   clip to `Trigger::testObject`) multiplies `mGravityMod` by its `gravityMod` (`bin:0x4c2c83..0x4c2c8f`) and adds
///   its `appliedForce` (`bin:0x4c2c95..0x4c2cc5`).
/// - Each water block whose test point holds the shape ([`water_coverage`]) writes the coverage, its viscosity
///   (`+0x514`), density (`+0x510`) and liquid type (`+0x50c`) to statics, so the last such block wins
///   (`HYPOTHESIS`: the container visits the blocks in mission order; every shipped map with player water has one).
/// - From a coverage of 0.1 (`f32` compared with the double `0.10000000149` at `bin:0x71c838`): `mDrag = drag x
///   viscosity x coverage` and `mBuoyancy = (density / datablock density (+0x70)) x coverage`, each one x87
///   expression stored once as `f32` (`bin:0x4c2df7..0x4c2e13`).
#[must_use]
pub fn update_container<'a>(
    map: &'a MapDef,
    masks: &[FluidMask],
    armor: &ArmorDef,
    shape: &WorldBox,
) -> (Container, Option<&'a str>) {
    container_cached(map, masks, armor, shape, &[])
}

/// Updates the shape container using the world's physical-zone bounds.
pub(crate) fn container_cached<'a>(
    map: &'a MapDef,
    masks: &[FluidMask],
    armor: &ArmorDef,
    shape: &WorldBox,
    boxes: &[WorldBox],
) -> (Container, Option<&'a str>) {
    let mut gravity_mod = 1.0_f32;
    let mut applied_force = [0.0_f32; 3];

    for (index, zone) in map.physical_zones.iter().enumerate() {
        if box_in_volume(
            shape,
            &boxes
                .get(index)
                .copied()
                .unwrap_or_else(|| physical_zone_box(zone)),
        ) {
            gravity_mod =
                crate::collide::store(f64::from(zone.gravity_mod) * f64::from(gravity_mod));
            for (sum, force) in applied_force.iter_mut().zip(zone.applied_force) {
                *sum = crate::collide::store(f64::from(*sum) + f64::from(force));
            }
        }
    }
    let mut found = None;

    for (index, block) in map.water.iter().enumerate() {
        if let Some(coverage) = water_coverage(block, masks.get(index), shape) {
            found = Some((block, coverage));
        }
    }
    let Some((block, coverage)) = found else {
        let dry = Container {
            coverage: 0.0,
            drag: armor.drag,
            buoyancy: 0.0,
            gravity_mod,
            applied_force,
        };

        return (dry, None);
    };
    let mut container = Container {
        coverage,
        drag: armor.drag,
        buoyancy: 0.0,
        gravity_mod,
        applied_force,
    };

    if f64::from(coverage) >= f64::from(MIN_WATER_COVERAGE) {
        container.drag = crate::collide::store(
            f64::from(armor.drag) * f64::from(block.viscosity) * f64::from(coverage),
        );
        container.buoyancy = crate::collide::store(
            f64::from(block.density) / f64::from(armor.density) * f64::from(coverage),
        );
    }
    (container, Some(block.liquid_type.as_str()))
}
