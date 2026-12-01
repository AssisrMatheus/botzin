//! T-083: the kill volume and the water of `world_1`. Every constant the assertions use is read off the
//! mission content (`script:base/data/missions/world_1.mis:903` and `:865`), never copied from the code under test.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::{DamageKind, Life, MatchState};

use super::harness::{Sim, TICK_MS, content};
use crate::access::{bot, client, turn_client_id};
use crate::damage_model::WorldBox;
use crate::flight::BallisticFlight;
use crate::hazard::{
    MIN_WATER_COVERAGE, box_in_volume, kill_volume_box, killing_volume, point_in_water_region,
    water_coverage, water_rectangle, water_surface_z,
};
use crate::tests::tick_with_compat as tick_with;
use crate::world::{CollisionPoly, WorldHit, WorldQuery};

/// The top of the kill volume: `position.z + 1 x scale.z` of
/// `script:base/data/missions/world_1.mis:904 "position = \"-316.532 -26.463 23.0627\""` and `:906 "scale = \"600 600 20\""`.
const KILL_TOP: f32 = 23.0627 + 20.0;

/// A horizontal ground at `z` that every box collides with (the bot lands on it).
struct Ground(f32);

impl WorldQuery for Ground {
    /// Visits the two synthetic ground triangles without allocation.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        let ground = self.0;
        if min[2] > ground + 50.0 || max[2] < ground - 50.0 {
            return Some(());
        }
        let (x0, y0, x1, y1) = (min[0] - 10.0, min[1] - 10.0, max[0] + 10.0, max[1] + 10.0);
        let c = |x, y| [x, y, ground];
        for vertices in [
            [c(x0, y0), c(x0, y1), c(x1, y1)],
            [c(x0, y0), c(x1, y1), c(x1, y0)],
        ] {
            visit(crate::world::CollisionFace {
                vertices: &vertices,
                normal: [0.0, 0.0, 1.0],
                d: -ground,
                is_static: false,
            });
        }
        Some(())
    }

    fn cast_hit(&self, _from: Vec3, _to: Vec3) -> Option<WorldHit> {
        None
    }

    fn inside_mission_area(&self, _position: Vec3) -> bool {
        true
    }

    fn ground_height(&self, _x: f32, _y: f32) -> Option<f32> {
        Some(self.0)
    }

    fn collision_polygons(&self, min: Vec3, max: Vec3) -> Option<Vec<CollisionPoly>> {
        let ground = self.0;

        if min[2] > ground + 50.0 || max[2] < ground - 50.0 {
            return Some(Vec::new());
        }
        let (x0, y0, x1, y1) = (min[0] - 10.0, min[1] - 10.0, max[0] + 10.0, max[1] + 10.0);
        let corner = |x: f32, y: f32| [x, y, ground];
        let triangle = |a: Vec3, b: Vec3, c: Vec3| CollisionPoly {
            vertices: vec![a, b, c],
            normal: [0.0, 0.0, 1.0],
            d: -ground,
            is_static: false,
        };

        Some(vec![
            triangle(corner(x0, y0), corner(x0, y1), corner(x1, y1)),
            triangle(corner(x0, y0), corner(x1, y1), corner(x1, y0)),
        ])
    }
}

/// A two-client match on `world_1` over a [`Ground`], with the active client's bot placed at `position`.
struct Rig {
    /// The state.
    state: MatchState,
    /// The ground.
    world: Ground,
    /// The client whose bot was placed.
    victim: u8,
}

impl Rig {
    /// A match whose active client's bot stands at `position`, at rest.
    fn new(ground: f32, position: Vec3) -> Self {
        // Run the match, over a world with no collision (the bots keep their spawn points), to the first turn.
        let mut sim = Sim::new(&[1, 2], [1, 2]);

        while sim.state.turn.turn_num == 0 {
            sim.step(&[]);
        }
        let mut state = sim.state;
        let victim = turn_client_id(&state).unwrap();
        let bot = state
            .bots
            .iter_mut()
            .find(|bot| bot.client_id == victim)
            .unwrap();

        bot.position = position;
        bot.velocity = [0.0; 3];
        Self {
            state,
            world: Ground(ground),
            victim,
        }
    }

    /// The victim's bot.
    fn bot(&self) -> &botzin_game_schema::state::BotState {
        self.state
            .bots
            .iter()
            .find(|bot| bot.client_id == self.victim)
            .unwrap()
    }

    /// One tick with no input.
    fn step(&mut self) {
        let inputs = TickInputs {
            tick: self.state.tick + 1,
            inputs: Vec::new(),
        };

        let _events = tick_with(
            &content(),
            &mut self.state,
            &inputs,
            &self.world,
            &BallisticFlight,
        )
        .unwrap();
    }
}

/// The kill volume of `world_1`.
fn volume() -> botzin_game_schema::content::KillVolume {
    content().maps["world_1"].kill_volumes[0].clone()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The trigger polyhedron `0 0 0 | 1 0 0 | 0 -1 0 | 0 0 1` times the scale `600 600 20` at the position `-316.532
/// -26.463 23.0627` is x `-316.532 .. 283.468`, y `-626.463 .. -26.463` (the `-1` edge runs toward -y), z `23.0627 ..
/// 43.0627` (`script:base/data/missions/world_1.mis:908 "polyhedron"`).
fn the_kill_volume_is_the_scaled_polyhedron_box() {
    let found = kill_volume_box(&volume());
    let near = |a: f32, b: f32| (a - b).abs() < 1e-3;

    assert!(
        near(found.min[0], -316.532) && near(found.max[0], 283.468),
        "{found:?}"
    );
    assert!(
        near(found.min[1], -626.463) && near(found.max[1], -26.463),
        "{found:?}"
    );
    assert!(
        near(found.min[2], 23.0627) && near(found.max[2], KILL_TOP),
        "{found:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot is in the volume when a face of its box reaches it (`Trigger::testObject`, `bin:0x4ddae0`): touching the
/// top plane counts (a vertex on a plane is inside), a box a hair above does not, and a box that lies strictly inside
/// the volume does (all its faces are inside).
fn a_face_of_the_bot_box_reaching_the_volume_is_inside() {
    let volume = kill_volume_box(&volume());
    let size = [0.935, 0.656, 1.532];
    let at = |z: f32| WorldBox::player([0.0, -300.0, z], size);

    assert!(
        box_in_volume(&at(KILL_TOP), &volume),
        "bottom plane on the top plane"
    );
    assert!(!box_in_volume(&at(KILL_TOP + 0.001), &volume));
    assert!(box_in_volume(&at(30.0), &volume), "inside");
    assert!(
        !box_in_volume(&at(21.0), &volume),
        "its top is under the volume"
    );
    assert!(
        !box_in_volume(&WorldBox::player([290.0, -300.0, 30.0], size), &volume),
        "beside it"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Falling into the volume: the bot lives while its box is above the top plane and dies on the first tick that
/// starts with the box reaching it. `onEnterTrigger` calls `Damage("0", "0 0 0", 9999, DeepWater)`
/// (`script:base/server/fxdata.cs:2446`), the bot's 100 hit points are spent (`maxDamage`), nobody is credited, and the
/// bot is destroyed 1 s and removed 5 s after (`script:base/server/player.cs:1361`, `:1376`).
fn a_bot_falling_into_the_volume_dies_with_the_deep_water_damage() {
    // Ground inside the volume (z 30), the bot starts above it.
    let mut rig = Rig::new(30.0, [-100.0, -300.0, 60.0]);
    let mut previous_bottom = 60.0;
    let mut died_at = None;

    for _ in 0..200 {
        let bottom_before = rig.bot().position[2];

        rig.step();
        if rig.bot().life != Life::Alive {
            died_at = Some((rig.state.tick, bottom_before));
            break;
        }
        previous_bottom = bottom_before;
    }
    let (tick, bottom_before) = died_at.expect("the bot never died");

    assert!(
        previous_bottom > KILL_TOP,
        "alive while above the top plane: {previous_bottom}"
    );
    assert!(
        bottom_before <= KILL_TOP,
        "dead on the first tick starting inside: {bottom_before}"
    );
    let dead = rig.bot();

    assert_eq!(dead.life, Life::Dead);
    assert_eq!(dead.damage, 100.0);
    let last = dead.last_damage.as_ref().unwrap();

    assert_eq!(last.damage_type, "DeepWater");
    assert_eq!(last.kind, DamageKind::Environment);
    assert_eq!(last.source_client, None);
    assert_eq!(dead.destroy_at_ms, Some(tick * TICK_MS + 1000));
    assert_eq!(dead.remove_at_ms, Some(tick * TICK_MS + 5000));
    // No killer and no pusher: a self kill costs 2 (`script:base/server/game.cs:979 "%this.incScore(-2.0)"`).
    assert_eq!(client(&rig.state, rig.victim).unwrap().score, -2);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The death by the volume is an environment death credited to the last pusher
/// (`script:base/server/game.cs:963 "else if (isObject(%impulseClient) && %impulseClient != %this)"`): the pusher
/// scores 2 and a kill, the victim loses 1.
fn a_bot_pushed_into_the_volume_credits_the_pusher() {
    let mut rig = Rig::new(30.0, [-100.0, -300.0, 40.0]);
    let victim = rig.victim;
    let pusher = 1 - victim;
    let id = rig.bot().id;

    crate::access::bot_mut(&mut rig.state, id)
        .unwrap()
        .last_impulse_client = Some(pusher);
    rig.step();
    assert_eq!(rig.bot().life, Life::Dead);
    assert_eq!(
        (
            client(&rig.state, pusher).unwrap().score,
            client(&rig.state, pusher).unwrap().kills
        ),
        (2, 1)
    );
    assert_eq!(client(&rig.state, victim).unwrap().score, -1);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// After the death the match goes on: 5 s later `removePlayer` parks the bot and, because it is that client's turn
/// and it has no bot left, `addPlayer` gives it a fresh one at a spawn point, alive with no damage
/// (`script:base/server/game.cs:774 "if (!%this.tabPlayers() && $Game::TurnClient == %this)"`). The turn itself is
/// not ended by the death.
fn the_respawn_follows_five_seconds_after_the_death() {
    let mut rig = Rig::new(30.0, [-100.0, -300.0, 40.0]);
    let client_id = rig.victim;

    rig.step();
    let died = rig.state.tick * TICK_MS;

    assert_eq!(rig.bot().life, Life::Dead);
    let turn_before = rig.state.turn;

    while rig.state.tick * TICK_MS < died + 5000 {
        rig.step();
    }
    let owner = client(&rig.state, client_id).unwrap();

    assert_eq!(owner.bots.len(), 1, "the client has a bot again");
    let new_bot = bot(&rig.state, owner.bots[0]).unwrap();

    assert_eq!(new_bot.life, Life::Alive);
    assert_eq!(new_bot.damage, 0.0);
    assert_eq!(
        turn_client_id(&rig.state),
        Some(client_id),
        "{turn_before:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot that stays outside the volume lives: standing on ground just above the top plane, or beside the volume
/// (x past 283.468) on ground that is under it.
fn a_bot_outside_the_volume_lives() {
    let mut above = Rig::new(KILL_TOP + 0.04, [-100.0, -300.0, KILL_TOP + 0.04]);
    let mut beside = Rig::new(30.0, [300.0, -300.0, 30.0]);

    for _ in 0..40 {
        above.step();
        beside.step();
    }
    assert_eq!(above.bot().life, Life::Alive);
    assert_eq!(beside.bot().life, Life::Alive);
    assert_eq!(above.bot().damage, 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A world with no collision model still runs the trigger (the engine's `findContact` walks the working set whatever
/// the ground): a bot placed inside the volume dies on the next tick, a bot elsewhere does not.
fn the_volume_kills_in_a_world_without_collision() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let victim = sim.turn_client();
    let id = bot_of(&sim, victim);

    crate::access::bot_mut(&mut sim.state, id).unwrap().position = [-100.0, -300.0, 30.0];
    let other = bot_of(&sim, 1 - victim);

    sim.step(&[]);
    assert_eq!(bot(&sim.state, id).unwrap().life, Life::Dead);
    assert_eq!(bot(&sim.state, other).unwrap().life, Life::Alive);
}

/// The bot of `client_id`.
fn bot_of(sim: &Sim, client_id: u8) -> u32 {
    client(&sim.state, client_id).unwrap().bots[0]
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot that is not alive is not hurt again (`script:base/server/player.cs:1238`): the second trigger entry of a
/// body lying in the water changes nothing, neither its record nor the score.
fn a_body_in_the_volume_is_not_killed_twice() {
    let mut rig = Rig::new(30.0, [-100.0, -300.0, 40.0]);

    rig.step();
    let score = client(&rig.state, rig.victim).unwrap().score;
    let record = rig.bot().last_damage.clone();

    for _ in 0..10 {
        rig.step();
    }
    assert_eq!(client(&rig.state, rig.victim).unwrap().score, score);
    assert_eq!(rig.bot().last_damage, record);
    assert!(
        killing_volume(
            &content().maps["world_1"],
            &WorldBox::player(rig.bot().position, [0.935, 0.656, 1.532])
        )
        .is_some()
    );
}

/// The `River` block of `world_1`.
fn river() -> botzin_game_schema::content::WaterBlock {
    content().maps["world_1"].water[0].clone()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `mSurfaceZ = position.z + scale.z` = -6.7925 + 50 = 43.2075 (stock `waterBlock.cc:123`), and the fluid region
/// snaps the block to the 8-unit grid: fluid x 912 .. 1424 and y 432 .. 944, so world x -112 .. 400 and y -592 ..
/// -80 (`script:base/data/missions/world_1.mis:866 "position = \"-112 -592 -6.7925\""`, `:868 "scale = \"512 512
/// 50\""`). The block has no floor: a point far below the surface is under water, one above it is not
/// (`bin:0x628a00`).
fn the_water_block_is_a_surface_over_a_rectangle_with_no_floor() {
    let block = river();
    let (min, max) = water_rectangle(&block);

    assert!((water_surface_z(&block) - 43.2075).abs() < 1e-4);
    assert_eq!((min, max), ([-112.0, -592.0], [400.0, -80.0]));
    assert!(point_in_water_region(&block, [0.0, -300.0, 43.2]));
    assert!(
        point_in_water_region(&block, [0.0, -300.0, -500.0]),
        "no floor"
    );
    assert!(
        !point_in_water_region(&block, [0.0, -300.0, 43.21]),
        "above the surface"
    );
    assert!(
        !point_in_water_region(&block, [401.0, -300.0, 0.0]),
        "east of the block"
    );
    assert!(
        !point_in_water_region(&block, [0.0, -79.0, 0.0]),
        "north of the block"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Why the water physics never shows on `world_1`: the surface is 0.1448 above the kill volume's top, so a bot that
/// is not in the volume (its bottom above 43.0627) is covered by at most `0.1448 / height`, under the 0.1 where
/// `updateContainer` starts to change the drag (`bin:0x4c2d30`), for every bot of the content. And a bot in the volume
/// is dead, whatever the coverage.
fn a_bot_above_the_kill_volume_is_covered_by_less_than_a_tenth() {
    let content = content();
    let block = river();
    let mut sizes: Vec<Vec3> = content
        .bots
        .values()
        .map(|def| def.armor.bounding_box)
        .collect();

    sizes.push([0.935, 0.656, 1.532]);
    for size in sizes {
        let rest = WorldBox::player([0.0, -300.0, KILL_TOP + 0.001], size);
        let coverage = water_coverage(&block, None, &rest).expect("in the water rectangle");

        assert!(
            coverage < MIN_WATER_COVERAGE,
            "{size:?} would be covered {coverage}"
        );
        let low = WorldBox::player([0.0, -300.0, KILL_TOP - 0.001], size);

        assert!(box_in_volume(
            &low,
            &kill_volume_box(&content.maps["world_1"].kill_volumes[0])
        ));
    }
    // Fully under the surface the coverage is 1; above it, none.
    let under = WorldBox::player([0.0, -300.0, 30.0], [0.9, 0.9, 1.5]);

    assert_eq!(water_coverage(&block, None, &under), Some(1.0));
    assert_eq!(
        water_coverage(
            &block,
            None,
            &WorldBox::player([0.0, -300.0, 50.0], [0.9, 0.9, 1.5])
        ),
        None
    );
}

/// A standing, enabled player body at `position` for physical-zone unit tests.
fn test_body(position: Vec3) -> crate::player_move::Body {
    use botzin_game_schema::state::{ActionPlayback, ActionPose, ActionThread};

    crate::player_move::Body {
        position,
        velocity: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        eye_angles: None,
        enabled: true,
        recovering: false,
        recover_ticks: 0,
        reverse_pending: 0,
        jump_delay: 0,
        jump_surface_last_contact: 0,
        jump_surface_normal: [0.0, 0.0, 1.0],
        action: ActionThread {
            pose: ActionPose::Root,
            ticks: 0,
        },
        action_playback: ActionPlayback::default(),
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-239: `PhysicalZone` scales `Container::gravity_mod` and accumulates `applied_force` (`bin:0x4c2c50`), slowing
/// falling players (`bin:0x4acc61`) and pushing them along `appliedForce` (`bin:0x4ad391`).
fn physical_zone_scales_player_gravity_and_applied_force() {
    use botzin_game_schema::content::PhysicalZone;

    use crate::collide::CollisionScratch;
    use crate::hazard::{
        physical_zone_box, physical_zone_gravity_mod, point_in_physical_zone, update_container,
    };
    use crate::player_move::{Move, Params};
    use crate::player_physics::update_move;
    use crate::statics_world::StaticsWorld;

    let content = content();
    let space = &content.maps["world_2"];
    let zone = &space.physical_zones[0];
    let bounds = physical_zone_box(zone);

    assert!((bounds.min[0] - (-754.0)).abs() < 1.0e-3);
    assert!((bounds.max[0] - (-154.0)).abs() < 1.0e-3);
    assert!((bounds.min[1] - (-326.6)).abs() < 1.0e-3);
    assert!((bounds.max[1] - 273.4).abs() < 1.0e-3);
    assert!((bounds.min[2] - (-158.2)).abs() < 1.0e-3);
    assert!((bounds.max[2] - 441.8).abs() < 1.0e-3);

    let inside = [-480.0, 0.0, 120.0];
    let outside = [500.0, 500.0, 120.0];

    assert!(point_in_physical_zone(zone, inside));
    assert!(!point_in_physical_zone(zone, outside));
    assert!((physical_zone_gravity_mod(space, inside) - 0.4).abs() < 1.0e-6);
    assert!((physical_zone_gravity_mod(space, outside) - 1.0).abs() < 1.0e-6);
    assert!((physical_zone_gravity_mod(&content.maps["world_1"], inside) - 1.0).abs() < 1.0e-6);

    let armor = content.bots["Bot01Shape"].armor;
    let shape_in = WorldBox::player(inside, armor.bounding_box);
    let (container_in, liquid_in) = update_container(space, &[], &armor, &shape_in);
    let (container_out, _) = update_container(
        space,
        &[],
        &armor,
        &WorldBox::player(outside, armor.bounding_box),
    );

    assert_eq!(liquid_in, None);
    assert!((container_in.gravity_mod - 0.4).abs() < 1.0e-6);
    assert_eq!(container_in.applied_force, [0.0; 3]);
    assert!((container_out.gravity_mod - 1.0).abs() < 1.0e-6);

    // Player falling inside `gravityMod = 0.4` accelerates at 40% of normal gravity.
    let world = StaticsWorld::empty(space.mission_area);
    let mut scratch = CollisionScratch::default();
    let (mut low_g, mut full_g) = (test_body(inside), test_body(inside));
    let params_low = Params {
        armor,
        speed_mod: 1.0,
        run_cos: 0.7,
        jump_cos: 0.7,
        kill_on_contact: false,
        container: container_in,
    };
    let mut integrate = |body: &mut crate::player_move::Body, container| {
        let params = Params {
            container,
            ..params_low
        };
        assert!(update_move(&world, &params, body, Move::default(), &mut scratch).is_some());
    };

    integrate(&mut low_g, container_in);
    integrate(&mut full_g, container_out);
    let ratio = low_g.velocity[2] / full_g.velocity[2];

    assert!((ratio - 0.4).abs() < 1.0e-3, "fall ratio {ratio}");

    // Applied force from a second overlapping `PhysicalZone` stacks `gravityMod` and pushes along X.
    let mut pushed_map = space.clone();
    pushed_map.physical_zones.push(PhysicalZone {
        name: Some("thruster".to_owned()),
        position: [-500.0, -50.0, 100.0],
        rotation: [1.0, 0.0, 0.0, 0.0],
        scale: [50.0, 50.0, 50.0],
        polyhedron: [
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
        ],
        velocity_mod: 1.0,
        gravity_mod: 0.5,
        applied_force: [800.0, 0.0, 0.0],
    });
    let (stacked, _) = update_container(&pushed_map, &[], &armor, &shape_in);
    let mut pushed = test_body(inside);

    assert!((stacked.gravity_mod - 0.2).abs() < 1.0e-6);
    assert_eq!(stacked.applied_force, [800.0, 0.0, 0.0]);
    integrate(&mut pushed, stacked);
    assert!(pushed.velocity[0] > 0.2, "vx {}", pushed.velocity[0]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-239: ballistic steps inside `world_2`'s `PhysicalZone` (`gravityMod = 0.4`) lose less vertical velocity than
/// under normal gravity (`bin:0x4b5d71`, `bin:0x4e70b0`).
fn physical_zone_scales_projectile_gravity() {
    use crate::ballistics::{ProjectileState, TickEnvironment, ballistic_tick};
    use crate::hazard::physical_zone_gravity_mod;

    let content = content();
    let space = &content.maps["world_2"];
    let inside = [-480.0, 0.0, 120.0];
    let start = ProjectileState {
        position: inside,
        velocity: [0.0, 40.0, 20.0],
    };
    let def = &content.weapons["SingleCannon"].projectile;
    let step_low = ballistic_tick(
        start,
        TickEnvironment {
            gravity_modifier: def.gravity_mod,
            gravity_scale: physical_zone_gravity_mod(space, inside),
            gravity_reduction: 0.0,
            wind_modifier: def.wind_mod,
            wind: [0.0; 3],
            drag: 0.1,
        },
    );
    let step_full = ballistic_tick(
        start,
        TickEnvironment {
            gravity_modifier: def.gravity_mod,
            gravity_scale: 1.0,
            gravity_reduction: 0.0,
            wind_modifier: def.wind_mod,
            wind: [0.0; 3],
            drag: 0.1,
        },
    );

    assert!(step_low.velocity[2] > step_full.velocity[2]);
}

/// Every shipped trigger, zone and armor slope keeps the original calculation's float bits after preload.
#[test]
fn preloaded_geometry_preserves_every_threshold() {
    let pack = content();
    for map in pack.maps.values() {
        let mut world = crate::statics_world::StaticsWorld::empty(map.mission_area);
        world.preload_volumes(map);
        world.preload_armors(&pack);
        let bits = |bounds: WorldBox| [bounds.min.map(f32::to_bits), bounds.max.map(f32::to_bits)];
        assert!(
            world.kill_boxes().iter().copied().map(bits).eq(map
                .kill_volumes
                .iter()
                .map(kill_volume_box)
                .map(bits))
        );
        assert!(
            world.zone_boxes().iter().copied().map(bits).eq(map
                .physical_zones
                .iter()
                .map(crate::hazard::physical_zone_box)
                .map(bits))
        );
        for bot in pack.bots.values() {
            assert_eq!(
                world.surface_cosines(&bot.armor).map(f32::to_bits),
                crate::player_move::surface_cosines(&bot.armor).map(f32::to_bits)
            );
        }
    }
}
