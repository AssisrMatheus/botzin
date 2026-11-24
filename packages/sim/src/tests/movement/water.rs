//! T-198: a bot in water, against the rule read from the binary, tick by tick.
//!
//! # The rule
//!
//! `ShapeBase::updateContainer` (`bin:0x4c2d30`, stock `shapeBase.cc:1280`) runs at the end of every `updatePos` and
//! leaves, for the next `updateMove`: the coverage `(surface - box bottom) / box height` clamped to `0..=1`
//! (`waterFind`, `bin:0x4c2b20`), and from a coverage of 0.1 the drag `drag x viscosity x coverage` and the buoyancy
//! `(water density / datablock density) x coverage`; below it the datablock's drag and no buoyancy. `updateMove`
//! (`bin:0x4ac670`, stock `player.cc:1452`, `:1639`) then uses the `maxUnderwater*Speed` fields from a coverage of 0.9
//! (`bin:0x4acadc`), adds `-buoyancy x gravity x TickSec` to the vertical speed after the speed caps unless the
//! buoyancy is at most 1, the velocity is zero and the bot stands on a run surface (`bin:0x4ad522`), and takes
//! `velocity x drag x TickSec` off with the container's drag (`bin:0x4ad589`).
//!
//! The references below are that rule written again in `f64` from the content's values: the bot's datablock
//! (`content.bots.Bot01Shape.armor`: `drag` 0.3, `density` 10, `maxUnderwaterForwardSpeed` 4.8, from
//! `script:base/server/player.cs:598`, `:600`, `:612`) and the mission's water block (`world_1`'s `River`: `density` 1,
//! `viscosity` 8, `script:base/data/missions/world_1.mis:873-874`). The port stores `f32`, so the checks use `1e-4`.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ArmorDef, ContentPack, WaterBlock};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{Life, MatchState};

use super::super::harness::{config, setups};
use crate::damage_model::WorldBox;
use crate::flight::BallisticFlight;
use crate::hazard::{MIN_WATER_COVERAGE, update_container, water_surface_z};
use crate::setup::start_match;
use crate::tests::tick_with_compat as tick_with;
use crate::world::{CollisionFace, WorldHit, WorldQuery};

/// `TickSec` (`bin:0x721020`).
const DT: f64 = 0.032;
/// `Player::mGravity` (`bin:0x8fbab8`).
const GRAVITY: f64 = -20.0;
/// Bound between the `f64` reference and the `f32` port.
const EPS: f64 = 1.0e-4;
/// The datablock under test.
const BOT: &str = "Bot01Shape";
/// Where the bot stands: inside `world_1`'s `River` rectangle (x -112 .. 400, y -592 .. -80).
const SPOT: [f32; 2] = [0.0, -300.0];

/// A level floor at a chosen height: the only collision surface of the world.
struct Floor(f32);

impl WorldQuery for Floor {
    /// Two triangles of the floor around the query box.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(CollisionFace<'_>),
    ) -> Option<()> {
        let ground = self.0;

        if min[2] > ground + 50.0 || max[2] < ground - 50.0 {
            return Some(());
        }
        let (x0, y0, x1, y1) = (min[0] - 10.0, min[1] - 10.0, max[0] + 10.0, max[1] + 10.0);
        let corner = |x, y| [x, y, ground];

        for vertices in [
            [corner(x0, y0), corner(x0, y1), corner(x1, y1)],
            [corner(x0, y0), corner(x1, y1), corner(x1, y0)],
        ] {
            visit(CollisionFace {
                vertices: &vertices,
                normal: [0.0, 0.0, 1.0],
                d: -ground,
                is_static: false,
            });
        }
        Some(())
    }

    /// No ray hits.
    fn cast_hit(&self, _from: Vec3, _to: Vec3) -> Option<WorldHit> {
        None
    }

    /// Everywhere is inside.
    fn inside_mission_area(&self, _position: Vec3) -> bool {
        true
    }

    /// The floor's height.
    fn ground_height(&self, _x: f32, _y: f32) -> Option<f32> {
        Some(self.0)
    }
}

/// The MVP content, with `world_1`'s `River` moved so its surface is at `surface`, and without the kill volume unless
/// `keep_kill_volume` (so a living bot can stand deep in the water; the volume is what kills on `world_1`).
fn content_with_surface(surface: f32, keep_kill_volume: bool) -> ContentPack {
    let mut content = super::super::harness::content();
    let map = content.maps.get_mut("world_1").unwrap();
    let block = map.water.first_mut().unwrap();

    block.position[2] = surface - block.scale[2];
    if !keep_kill_volume {
        map.kill_volumes.clear();
    }
    content
}

/// `world_1`'s first water block of `content`.
fn river(content: &ContentPack) -> &WaterBlock {
    &content.maps["world_1"].water[0]
}

/// The coverage, drag and buoyancy `updateContainer` gives a box from `bottom` with height `height` (the rule, in
/// `f64`).
fn container_rule(armor: &ArmorDef, block: &WaterBlock, bottom: f64, height: f64) -> [f64; 3] {
    let surface = f64::from(block.position[2]) + f64::from(block.scale[2]);

    if bottom > surface {
        return [0.0, f64::from(armor.drag), 0.0];
    }
    let coverage = ((surface - bottom) / height).clamp(0.0, 1.0);

    if coverage < f64::from(MIN_WATER_COVERAGE) {
        return [coverage, f64::from(armor.drag), 0.0];
    }
    [
        coverage,
        f64::from(armor.drag) * f64::from(block.viscosity) * coverage,
        f64::from(block.density) / f64::from(armor.density) * coverage,
    ]
}

/// A match on `content` and a floor at `floor`, with client 0's bot at `position`, at rest.
fn rig(content: &ContentPack, floor: f32, position: Vec3) -> (MatchState, Floor) {
    let world = Floor(floor);
    let (mut state, _events) =
        start_match(content, &world, &config([1, 2]), &setups(&[1, 2])).unwrap();

    for bot in &mut state.bots {
        if bot.client_id == 0 {
            bot.position = position;
        } else {
            // The other bot stands far away, out of the water.
            bot.position = [300.0, 300.0, floor];
        }
        bot.velocity = [0.0; 3];
    }
    (state, world)
}

/// Client 0's bot.
fn bot(state: &MatchState) -> &botzin_game_schema::state::BotState {
    state.bots.iter().find(|bot| bot.client_id == 0).unwrap()
}

/// One tick of client 0 holding `axes`.
fn step(content: &ContentPack, state: &mut MatchState, world: &Floor, axes: [f32; 3]) {
    let inputs = TickInputs {
        tick: state.tick + 1,
        inputs: vec![ClientInput {
            client_id: 0,
            axes,
            yaw: 0.0,
            pitch: 0.0,
            fire: false,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        }],
    };

    let _events = tick_with(content, state, &inputs, world, &BallisticFlight).unwrap();
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `updateContainer` at every tenth of a box under water: the coverage is the submerged share of the datablock's
/// `boundingBox` height, the drag and buoyancy change only from 0.1, and they scale with the coverage and the content's
/// values (`viscosity` 8 makes the drag 2.4 at full cover, `density` 1 over 10 the buoyancy 0.1).
fn update_container_follows_the_rule() {
    let content = content_with_surface(50.0, false);
    let armor = content.bots[BOT].armor;
    let block = river(&content);
    let height = armor.bounding_box[2];

    for tenth in -5_i16..=15 {
        let depth = f32::from(tenth) * 0.1 * height;
        let bottom = water_surface_z(block) - depth;
        let shape = WorldBox::player([SPOT[0], SPOT[1], bottom], armor.bounding_box);
        let (container, liquid) = update_container(&content.maps["world_1"], &[], &armor, &shape);
        let [coverage, drag, buoyancy] =
            container_rule(&armor, block, f64::from(bottom), f64::from(height));

        assert!(
            (f64::from(container.coverage) - coverage).abs() < EPS,
            "{tenth}"
        );
        assert!((f64::from(container.drag) - drag).abs() < EPS, "{tenth}");
        assert!(
            (f64::from(container.buoyancy) - buoyancy).abs() < EPS,
            "{tenth}"
        );
        assert_eq!(liquid.is_some(), tenth >= 0, "{tenth}");
    }
    let full = WorldBox::player(
        [SPOT[0], SPOT[1], water_surface_z(block) - 10.0],
        armor.bounding_box,
    );
    let (deep, _) = update_container(&content.maps["world_1"], &[], &armor, &full);

    assert!((deep.drag - 2.4).abs() < 1.0e-6, "{deep:?}");
    assert!((deep.buoyancy - 0.1).abs() < 1.0e-6, "{deep:?}");
    // Just under a tenth covered: the datablock's drag, no buoyancy.
    let shallow = WorldBox::player(
        [SPOT[0], SPOT[1], water_surface_z(block) - 0.09 * height],
        armor.bounding_box,
    );
    let (light, _) = update_container(&content.maps["world_1"], &[], &armor, &shallow);

    assert_eq!(light.drag, armor.drag);
    assert_eq!(light.buoyancy, 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot standing still in water (any coverage) stays where it is, bit for bit: its buoyancy (at most 0.1 with these
/// values) is not applied at rest on a run surface (`bin:0x4ad540`: `isZero` and the run surface skip it).
fn a_bot_standing_still_in_water_does_not_float() {
    let floor = 50.0;

    for depth in [0.5_f32, 1.0, 1.5, 5.0] {
        let content = content_with_surface(floor + depth, false);
        let (mut state, world) = rig(&content, floor, [SPOT[0], SPOT[1], floor]);

        for _ in 0..3 {
            step(&content, &mut state, &world, [0.0; 3]);
        }
        let rest = bot(&state).position.map(f32::to_bits);

        for _ in 0..60 {
            step(&content, &mut state, &world, [0.0; 3]);
            assert_eq!(bot(&state).position.map(f32::to_bits), rest, "{depth}");
            assert_eq!(bot(&state).velocity, [0.0; 3], "{depth}");
        }
        assert_eq!(bot(&state).life, Life::Alive);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Walking under water: from a coverage of 0.9 the forward speed is `maxUnderwaterForwardSpeed` (4.8) and the drag is
/// `0.3 x 8 x coverage`, so the steady speed is `4.8 x (1 - drag x TickSec)` (4.43 when fully covered) where the dry
/// steady speed is `5.6 x (1 - 0.3 x TickSec)`; backward and sideways use `maxUnderwaterBackwardSpeed` (1.8) and
/// `maxUnderwaterSideSpeed` (2). Waist deep (coverage 0.65) the dry speeds apply with the water's drag.
fn walking_in_water_uses_the_underwater_speeds_and_the_water_drag() {
    let floor = 50.0;
    let base = super::super::harness::content();
    let armor = base.bots[BOT].armor;
    let height = f64::from(armor.bounding_box[2]);

    for (depth, axes, axis, sign) in [
        (5.0_f32, [0.0, 1.0, 0.0], 1, 1.0_f32),
        (5.0, [0.0, -1.0, 0.0], 1, -1.0),
        (5.0, [1.0, 0.0, 0.0], 0, 1.0),
        (1.0, [0.0, 1.0, 0.0], 1, 1.0),
        (0.1, [0.0, 1.0, 0.0], 1, 1.0),
    ] {
        let content = content_with_surface(floor + depth, false);
        let (mut state, world) = rig(&content, floor, [SPOT[0], SPOT[1], floor]);

        for _ in 0..3 {
            step(&content, &mut state, &world, [0.0; 3]);
        }
        for _ in 0..40 {
            step(&content, &mut state, &world, axes);
        }
        let bottom = f64::from(bot(&state).position[2]);
        let [coverage, drag, _] = container_rule(&armor, river(&content), bottom, height);
        let under = coverage >= 0.9;
        let top = match (axis, sign > 0.0, under) {
            (1, true, true) => armor.max_underwater_forward_speed,
            (1, false, true) => armor.max_underwater_backward_speed,
            (_, _, true) => armor.max_underwater_side_speed,
            (1, true, false) => armor.max_forward_speed,
            (1, false, false) => armor.max_backward_speed,
            _ => armor.max_side_speed,
        };
        let steady = f64::from(top) * (1.0 - drag * DT);
        let speed = f64::from(bot(&state).velocity[axis] * sign);

        assert!(
            (speed - steady).abs() < 1.0e-3,
            "depth {depth} {axes:?}: {speed} against {steady} (coverage {coverage})"
        );
        if depth >= 5.0 {
            assert!(under);
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot falling into deep water, tick by tick: every tick adds gravity, then (in the air, never at rest) the buoyancy
/// `-buoyancy x gravity x TickSec`, then the drag with the coverage of the tick's starting position; the dry fall above
/// the surface keeps the datablock's drag. After 30 ticks the bot in water falls slower than the same drop in air.
fn a_bot_sinking_in_deep_water_follows_the_rule_every_tick() {
    let floor = 0.0;
    let surface = 30.0;
    let content = content_with_surface(surface, false);
    let armor = content.bots[BOT].armor;
    let height = f64::from(armor.bounding_box[2]);
    let (mut state, world) = rig(&content, floor, [SPOT[0], SPOT[1], surface + 4.0]);
    let (mut vz, mut z) = (0.0_f64, f64::from(surface) + 4.0);
    let mut wet_ticks = 0;

    for tick in 1..=200 {
        let [coverage, drag, buoyancy] = container_rule(&armor, river(&content), z, height);

        vz += GRAVITY * DT;
        if buoyancy != 0.0 {
            vz -= buoyancy * GRAVITY * DT;
        }
        vz -= vz * drag * DT;
        z += vz * DT;
        if z < f64::from(floor) + 1.0 {
            break;
        }
        step(&content, &mut state, &world, [0.0; 3]);
        let bot = bot(&state);

        assert!(
            (f64::from(bot.velocity[2]) - vz).abs() < EPS,
            "tick {tick}: {} against {vz} (coverage {coverage})",
            bot.velocity[2]
        );
        assert!((f64::from(bot.position[2]) - z).abs() < EPS, "tick {tick}");
        if coverage >= 0.1 {
            wet_ticks += 1;
        }
    }
    assert!(wet_ticks > 20, "{wet_ticks}");
    let dry = content_with_surface(-1000.0, false);
    let (mut dry_state, dry_world) = rig(&dry, floor, [SPOT[0], SPOT[1], surface + 4.0]);

    for _ in 0..30 {
        step(&dry, &mut dry_state, &dry_world, [0.0; 3]);
    }
    let (mut wet_state, wet_world) = rig(&content, floor, [SPOT[0], SPOT[1], surface + 4.0]);

    for _ in 0..30 {
        step(&content, &mut wet_state, &wet_world, [0.0; 3]);
    }
    assert!(bot(&wet_state).velocity[2] > bot(&dry_state).velocity[2]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The values come from the bot's datablock: a datablock `density` of 0.5 makes the buoyancy `1 / 0.5 x coverage` = 2
/// under water, above 1, so it is applied even at rest (`bin:0x4ad53e`) and the bot rises; a different
/// `maxUnderwaterForwardSpeed` changes the underwater top speed.
fn the_water_values_come_from_the_datablock() {
    let floor = 50.0;
    let mut light = content_with_surface(floor + 10.0, false);

    light.bots.get_mut(BOT).unwrap().armor.density = 0.5;
    let (mut state, world) = rig(&light, floor, [SPOT[0], SPOT[1], floor]);

    step(&light, &mut state, &world, [0.0; 3]);
    let start = bot(&state).position[2];

    for _ in 0..20 {
        step(&light, &mut state, &world, [0.0; 3]);
    }
    assert!(
        bot(&state).position[2] > start + 0.5,
        "{:?}",
        bot(&state).position
    );

    let mut slow = content_with_surface(floor + 10.0, false);

    slow.bots
        .get_mut(BOT)
        .unwrap()
        .armor
        .max_underwater_forward_speed = 2.0;
    let armor = slow.bots[BOT].armor;
    let (mut state, world) = rig(&slow, floor, [SPOT[0], SPOT[1], floor]);

    for _ in 0..40 {
        step(&slow, &mut state, &world, [0.0, 1.0, 0.0]);
    }
    let drag = f64::from(armor.drag) * f64::from(river(&slow).viscosity);
    let steady = 2.0 * (1.0 - drag * DT);

    assert!((f64::from(bot(&state).velocity[1]) - steady).abs() < 1.0e-3);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `world_1` as shipped: a living bot on ground just above the kill volume's top is covered by less than 0.1, so it
/// walks with the dry speed and drag (`5.6 x (1 - 0.3 x TickSec)`); a bot that falls into the river dies in the kill
/// volume and its body then sinks with the water's drag and buoyancy, tick by tick by the same rule.
fn world_1_living_bots_stay_dry_and_a_body_sinks_by_the_rule() {
    let content = super::super::harness::content();
    let armor = content.bots[BOT].armor;
    let height = f64::from(armor.bounding_box[2]);
    let kill_top = crate::hazard::kill_volume_box(&content.maps["world_1"].kill_volumes[0]).max[2];
    let floor = kill_top + 0.001;
    let (mut state, world) = rig(&content, floor, [SPOT[0], SPOT[1], floor]);

    for _ in 0..3 {
        step(&content, &mut state, &world, [0.0; 3]);
    }
    for _ in 0..20 {
        step(&content, &mut state, &world, [0.0, 1.0, 0.0]);
    }
    let steady = f64::from(armor.max_forward_speed) * (1.0 - f64::from(armor.drag) * DT);

    assert_eq!(bot(&state).life, Life::Alive);
    assert!((f64::from(bot(&state).velocity[1]) - steady).abs() < EPS);

    // A body sinking through the river from just above the surface onto a floor deep in the kill volume.
    let floor = 25.0;
    let start = water_surface_z(river(&content)) + 0.5;
    let (mut state, world) = rig(&content, floor, [SPOT[0], SPOT[1], start]);
    let (mut vz, mut z) = (0.0_f64, f64::from(start));
    let mut wet = 0;

    for tick in 1..=25 {
        let [coverage, drag, buoyancy] = container_rule(&armor, river(&content), z, height);

        vz += GRAVITY * DT;
        if buoyancy != 0.0 {
            vz -= buoyancy * GRAVITY * DT;
        }
        vz -= vz * drag * DT;
        z += vz * DT;
        step(&content, &mut state, &world, [0.0; 3]);
        assert!(
            (f64::from(bot(&state).velocity[2]) - vz).abs() < EPS,
            "tick {tick}: {} against {vz} (coverage {coverage})",
            bot(&state).velocity[2]
        );
        if coverage >= 0.1 {
            wet += 1;
        }
    }
    assert_ne!(bot(&state).life, Life::Alive);
    assert!(wet > 10, "{wet}");
}
