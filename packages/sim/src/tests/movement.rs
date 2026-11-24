//! T-049 movement over a synthetic ground: the rest, the walk, the jump and a long fall. The golden push
//! replay (`tests/movement_golden.rs`) is the check against the original; these tests pin the rules that replay
//! does not reach (input to velocity, the landing damage).

mod controls;
mod jump_speed;
mod legality;
mod water;

use botzin_game_schema::common::Vec3;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{Life, MatchState};

use super::harness::{config, content, setups};
use crate::flight::BallisticFlight;
use crate::setup::start_match;
use crate::tests::tick_with_compat as tick_with;
use crate::world::{CollisionPoly, WorldHit, WorldQuery};

/// The height of the synthetic ground.
pub(super) const GROUND: f32 = 50.0;

/// An infinite horizontal slab at [`GROUND`].
pub(super) struct Slab;

impl WorldQuery for Slab {
    /// Visits the two synthetic ground triangles without allocation.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        let ground = GROUND;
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
        Some(GROUND)
    }

    /// Two triangles that cover the query box.
    fn collision_polygons(&self, min: Vec3, max: Vec3) -> Option<Vec<CollisionPoly>> {
        if min[2] > GROUND + 50.0 || max[2] < GROUND - 50.0 {
            return Some(Vec::new());
        }
        let (x0, y0, x1, y1) = (min[0] - 10.0, min[1] - 10.0, max[0] + 10.0, max[1] + 10.0);
        let corner = |x: f32, y: f32| [x, y, GROUND];
        let triangle = |a: Vec3, b: Vec3, c: Vec3| CollisionPoly {
            vertices: vec![a, b, c],
            normal: [0.0, 0.0, 1.0],
            d: -GROUND,
            is_static: false,
        };

        Some(vec![
            triangle(corner(x0, y0), corner(x0, y1), corner(x1, y1)),
            triangle(corner(x0, y0), corner(x1, y1), corner(x1, y0)),
        ])
    }
}

/// A two-client match over the slab, with a bot of client 0 at `position`, and the world to step it in.
struct Rig {
    /// The state.
    state: MatchState,
    /// The ground.
    world: Slab,
}

impl Rig {
    /// A match with client 0's bot at `position`, at rest.
    fn new(position: Vec3) -> Self {
        let content = content();
        let world = Slab;
        let (mut state, _events) =
            start_match(&content, &world, &config([1, 2]), &setups(&[1, 2])).unwrap();
        let bot = state
            .bots
            .iter_mut()
            .find(|bot| bot.client_id == 0)
            .unwrap();

        bot.position = position;
        bot.velocity = [0.0; 3];
        Self { state, world }
    }

    /// Client 0's bot.
    fn bot(&self) -> &botzin_game_schema::state::BotState {
        self.state
            .bots
            .iter()
            .find(|bot| bot.client_id == 0)
            .unwrap()
    }

    /// One tick with client 0 holding `axes` and the jump trigger `jump`.
    fn step(&mut self, axes: [f32; 3], jump: bool) {
        let inputs = TickInputs {
            tick: self.state.tick + 1,
            inputs: vec![ClientInput {
                client_id: 0,
                axes,
                yaw: 0.0,
                pitch: 0.0,
                fire: false,
                jump,
                first_person: false,
                free_look: false,
                equip_slot: None,
            }],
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

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot standing on the ground with no input stays where it is, bit for bit, with zero velocity
/// (`bin:0x4ac670`: the gravity into the surface is cancelled and the run acceleration removes the rest).
fn a_bot_at_rest_on_the_ground_does_not_move() {
    let mut rig = Rig::new([0.0, 0.0, GROUND]);
    // Settle: the slab is hit on the first tick.
    for _ in 0..3 {
        rig.step([0.0; 3], false);
    }
    let rest = rig.bot().position.map(f32::to_bits);

    for _ in 0..100 {
        rig.step([0.0; 3], false);
        assert_eq!(rig.bot().position.map(f32::to_bits), rest);
        assert_eq!(rig.bot().velocity, [0.0; 3]);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Holding forward accelerates along the heading (+y at yaw 0) to `maxForwardSpeed` (5.6) in whole ticks of
/// `runForce / mass * TickSec` (1.536 per tick), and releasing it stops the bot the same way.
fn walking_forward_accelerates_to_the_forward_speed_and_stops() {
    let mut rig = Rig::new([0.0, 0.0, GROUND]);

    for _ in 0..3 {
        rig.step([0.0; 3], false);
    }
    let start_y = rig.bot().position[1];
    let mut speeds = Vec::new();

    for _ in 0..8 {
        rig.step([0.0, 1.0, 0.0], false);
        speeds.push(rig.bot().velocity[1]);
    }
    // Drag takes 0.96% of the speed each tick, so the cap is reached just under 5.6.
    assert!(speeds[0] > 1.4 && speeds[0] < 1.54, "{speeds:?}");
    assert!((speeds[7] - 5.6).abs() < 0.06, "{speeds:?}");
    assert!(rig.bot().velocity[0].abs() < 1.0e-6);
    assert!(rig.bot().position[1] - start_y > 0.5);
    for _ in 0..8 {
        rig.step([0.0; 3], false);
    }
    assert_eq!(rig.bot().velocity, [0.0; 3]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A player walking into another player's box stops at its near face (`bin:0x420c30`, `bin:0x4adc80`).
fn another_player_blocks_forward_motion() {
    let mut rig = Rig::new([0.0, 0.0, GROUND]);
    let other = rig
        .state
        .bots
        .iter_mut()
        .find(|bot| bot.client_id != 0)
        .unwrap();
    other.position = [0.0, 3.0, GROUND];
    other.velocity = [0.0; 3];
    for _ in 0..80 {
        rig.step([0.0, 1.0, 0.0], false);
    }
    assert!(rig.bot().position[1] > 2.0, "{:?}", rig.bot().position);
    assert!(rig.bot().position[1] < 2.4, "{:?}", rig.bot().position);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A jump adds `jumpForce / mass` (8.3) to the vertical velocity in one tick and the bot lands again on its
/// own, without damage (`bin:0x4ac670`, the jump block).
fn a_jump_leaves_the_ground_and_lands_unhurt() {
    let mut rig = Rig::new([0.0, 0.0, GROUND]);

    for _ in 0..3 {
        rig.step([0.0; 3], false);
    }
    rig.step([0.0; 3], true);
    assert!(rig.bot().velocity[2] > 7.5, "{:?}", rig.bot().velocity);
    assert!(rig.bot().position[2] > GROUND);
    for _ in 0..60 {
        rig.step([0.0; 3], false);
    }
    assert!((rig.bot().position[2] - GROUND).abs() < 0.02);
    assert!(rig.bot().damage.abs() < f32::EPSILON);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A fall that ends above `minImpactSpeed` (45) hurts by `speed * speedDamageScale` (0.4) and starts the
/// recovery state (`Armor::onImpact`, `script:base/server/player.cs:1331`; `bin:0x4adc80`).
fn a_long_fall_hurts_by_the_impact_speed_and_starts_the_recovery() {
    let mut rig = Rig::new([0.0, 0.0, GROUND + 130.0]);
    let mut last_speed = 0.0_f32;

    for _ in 0..400 {
        rig.step([0.0; 3], false);
        if rig.bot().damage > 0.0 {
            break;
        }
        last_speed = -rig.bot().velocity[2];
    }
    let bot = rig.bot();

    assert_eq!(bot.life, Life::Alive);
    assert!(bot.damage > 0.0, "the fall must hurt");
    assert!(last_speed > 45.0, "{last_speed}");
    // `last_speed` is the speed after the previous tick; the impact speed is one tick of gravity and drag later.
    assert!(
        (bot.damage - 0.4 * last_speed).abs() < 0.4 * 0.7 + 0.05,
        "{} vs {}",
        bot.damage,
        0.4 * last_speed
    );
    assert!(bot.recovering);
    assert!(bot.recover_ticks > 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A world without a collision model leaves every bot where it was placed (the old behaviour, which the other
/// tests of this crate rely on).
fn a_world_without_collision_does_not_move_bots() {
    let content = content();
    let area = content.maps["world_1"].mission_area;
    let world = crate::world::MissionAreaWorld::new(area);
    let (mut state, _events) =
        start_match(&content, &world, &config([1, 2]), &setups(&[1, 2])).unwrap();
    let before: Vec<Vec3> = state.bots.iter().map(|bot| bot.position).collect();

    for tick in 1..=20 {
        let inputs = TickInputs {
            tick,
            inputs: Vec::new(),
        };

        let _events = tick_with(&content, &mut state, &inputs, &world, &BallisticFlight).unwrap();
    }
    let after: Vec<Vec3> = state.bots.iter().map(|bot| bot.position).collect();

    assert_eq!(before, after);
}
