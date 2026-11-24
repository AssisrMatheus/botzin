//! T-174: the move update's ground, jump and air paths against the rule read from the binary, tick by tick, and the
//! proof that the values come from the bot's datablock (`PlayerData`, `ArmorDef`) and not from the code.
//!
//! # The rule (`bin:0x4ac670`, `docs/research/physics.md` "Player movement (T-174)")
//!
//! One tick on a run surface: gravity into the surface is removed, the requested velocity is projected onto the
//! surface and the velocity gains at most `runForce / mass * TickSec` towards it; a jump adds `jumpForce / mass *
//! normal.z * zScale` to the vertical speed; then `velocity -= velocity * drag * TickSec`. In the air only gravity
//! (`-20 * TickSec`) is added, so there is no air control: the horizontal speed only decays by the drag. The reference
//! below is that recurrence, written from the datablock's values, in `f64`; the port stores `f32`, so the checks use a
//! `1e-4` bound.

use botzin_game_schema::content::{ArmorDef, ContentPack};
use botzin_game_schema::input::{ClientInput, TickInputs};

use super::{GROUND, Rig};
use crate::flight::BallisticFlight;
use crate::tests::tick_with_compat as tick_with;

/// `TickSec` (`bin:0x721020`).
const DT: f64 = 0.032;
/// `Player::mGravity` (`bin:0x8fbab8`).
const GRAVITY: f64 = -20.0;
/// Bound between the `f64` reference and the `f32` port.
const EPS: f64 = 1.0e-4;
/// The datablock `Bot01Shape` is built from (`script:base/server/player.cs:575` `DefaultShape`).
const BOT: &str = "Bot01Shape";

/// Bot 0's datablock values.
fn armor(content: &ContentPack) -> ArmorDef {
    content.bots[BOT].armor
}

/// A content pack whose `Bot01Shape` datablock was changed by `edit`.
fn edited(edit: impl FnOnce(&mut ArmorDef)) -> ContentPack {
    let mut content = super::content();

    edit(&mut content.bots.get_mut(BOT).unwrap().armor);
    content
}

/// One tick of client 0 holding `axes` and the jump trigger `jump`, on `content`.
fn step(rig: &mut Rig, content: &ContentPack, axes: [f32; 3], jump: bool) {
    let inputs = TickInputs {
        tick: rig.state.tick + 1,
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
        content,
        &mut rig.state,
        &inputs,
        &rig.world,
        &BallisticFlight,
    )
    .unwrap();
}

/// A rig on the slab, settled onto the ground.
fn settled(content: &ContentPack) -> Rig {
    let mut rig = Rig::new([0.0, 0.0, GROUND]);

    for _ in 0..3 {
        step(&mut rig, content, [0.0; 3], false);
    }
    rig
}

/// `velocity -= velocity * drag * TickSec` on one component.
fn drag(speed: f64, armor: &ArmorDef) -> f64 {
    speed - speed * f64::from(armor.drag) * DT
}

/// The speed along one axis after `ticks` ticks from rest with the requested speed `top`: the run acceleration
/// is `runForce / mass * TickSec` per tick, limited by what is left to `top`, then the drag.
fn run_series(armor: &ArmorDef, top: f64, ticks: usize) -> Vec<f64> {
    let step = f64::from(armor.run_force) / f64::from(armor.mass) * DT;
    let mut speed = 0.0;

    (0..ticks)
        .map(|_| {
            speed = drag(speed + step.min(top - speed), armor);
            speed
        })
        .collect()
}

/// Vertical speed and height from the launch tick to the landing, from the rule: the launch tick has `jumpForce /
/// mass` added (flat ground, `normal.z = 1`, `zScale = 1`, `scaleZ = 1`), every later tick gravity, then the drag.
/// Returns one `(vz, z)` per tick, the last being the first one that reaches the ground.
fn flight_series(armor: &ArmorDef) -> Vec<(f64, f64)> {
    let impulse = f64::from(armor.jump_force) / f64::from(armor.mass);
    let mut vz = drag(impulse, armor);
    let mut z = f64::from(GROUND) + vz * DT;
    let mut series = vec![(vz, z)];

    while z >= f64::from(GROUND) && series.len() < 400 {
        vz = drag(vz + GRAVITY * DT, armor);
        z += vz * DT;
        series.push((vz, z));
    }
    series
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Top speed forward, backward and sideways on flat ground, and the tick it is reached: every tick equals the
/// recurrence of `bin:0x4ac670` (run force over mass times `TickSec` per tick, then the drag), and the speed is
/// the datablock's `maxForwardSpeed` (5.6), `maxBackwardSpeed` (1.8) or `maxSideSpeed` (2) times `1 - drag * TickSec`,
/// reached in 4, 2 and 2 ticks.
fn top_speed_and_the_ticks_to_reach_it() {
    let content = super::content();
    let armor = armor(&content);

    for (axes, top, axis, sign, ticks_to_top) in [
        ([0.0, 1.0, 0.0], armor.max_forward_speed, 1, 1.0, 4),
        ([0.0, -1.0, 0.0], armor.max_backward_speed, 1, -1.0, 2),
        ([1.0, 0.0, 0.0], armor.max_side_speed, 0, 1.0, 2),
    ] {
        let mut rig = settled(&content);
        let reference = run_series(&armor, f64::from(top), 12);
        let steady = f64::from(top) * (1.0 - f64::from(armor.drag) * DT);
        let mut reached = None;

        for (tick, expected) in reference.iter().enumerate() {
            step(&mut rig, &content, axes, false);
            let speed = f64::from(rig.bot().velocity[axis] * sign);

            assert!(
                (speed - expected).abs() < EPS,
                "{axes:?} tick {}: {speed} against {expected}",
                tick + 1
            );
            // The ground contact leaves the gravity-rest push-out (`0.002`, `bin:0x724c40`) as a vertical speed.
            assert!(
                rig.bot().velocity[2].abs() < 0.01,
                "{:?}",
                rig.bot().velocity
            );
            if reached.is_none() && (speed - steady).abs() < EPS {
                reached = Some(tick + 1);
            }
        }
        assert_eq!(reached, Some(ticks_to_top), "{axes:?}");
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A standing jump, tick by tick: the vertical speed of every tick from launch to landing, the apex tick and
/// height, the air time and the landing tick and place. The launch tick leaves with `jumpForce / mass * (1 -
/// drag * TickSec)` (8.2203 on flat ground), the rise loses `20 * TickSec` plus the drag per tick, there is no
/// terminal speed (the fall stays far below `upResistSpeed`'s cap and the drag is linear), and the landing (a speed
/// under `minImpactSpeed`) leaves the bot standing with no recovery.
fn a_standing_jump_follows_the_rule_every_tick() {
    let content = super::content();
    let armor = armor(&content);
    let reference = flight_series(&armor);
    let mut rig = settled(&content);

    step(&mut rig, &content, [0.0; 3], true);
    assert!((f64::from(rig.bot().velocity[2]) - reference[0].0).abs() < EPS);
    assert_eq!(rig.bot().jump_delay, armor.jump_delay);
    assert!((reference[0].0 - 8.220_32).abs() < 1.0e-4, "{reference:?}");

    let (mut apex_tick, mut apex_z) = (1, f64::from(rig.bot().position[2]));
    let mut previous_vz = rig.bot().velocity[2];
    let mut landing_tick = None;

    for (index, (vz, z)) in reference.iter().enumerate().skip(1) {
        step(&mut rig, &content, [0.0; 3], false);
        let tick = index + 1;
        let bot = rig.bot();

        if index + 1 == reference.len() {
            // The tick that reaches the ground: the sweep stops the fall (`bin:0x4adc80`), the bot is back on the
            // slab, still, with the fall speed spent on the surface.
            assert!(
                f64::from(bot.position[2] - GROUND).abs() < 0.02,
                "{:?}",
                bot.position
            );
            assert!(bot.velocity[2] >= 0.0 && bot.velocity[2] < 0.05, "{vz}");
            landing_tick = Some(tick);
        } else {
            assert!(
                (f64::from(bot.velocity[2]) - vz).abs() < EPS,
                "tick {tick}: {} against {vz}",
                bot.velocity[2]
            );
            assert!((f64::from(bot.position[2]) - z).abs() < EPS, "tick {tick}");
            if bot.velocity[2] < 0.0 && previous_vz >= 0.0 {
                apex_tick = tick - 1;
            }
            if f64::from(bot.position[2]) > apex_z {
                apex_z = f64::from(bot.position[2]);
            }
        }
        previous_vz = bot.velocity[2];
    }
    // The recurrence's apex (the last tick that still rises), its height and its ground tick, pinned.
    let ref_apex_tick = reference.iter().take_while(|(vz, _)| *vz >= 0.0).count();
    let ref_apex_z = reference.iter().map(|(_, z)| *z).fold(f64::MIN, f64::max);

    assert_eq!(apex_tick, ref_apex_tick);
    assert_eq!(apex_tick, 13);
    assert!(
        (apex_z - ref_apex_z).abs() < EPS,
        "{apex_z} against {ref_apex_z}"
    );
    assert!(
        (ref_apex_z - f64::from(GROUND) - 1.7).abs() < 0.2,
        "{ref_apex_z}"
    );
    assert_eq!(landing_tick, Some(reference.len()));
    assert_eq!(reference.len(), 26);
    assert!(!rig.bot().recovering);
    assert!(rig.bot().damage.abs() < f32::EPSILON);
    assert_eq!(rig.bot().velocity[0], 0.0);
    assert_eq!(rig.bot().velocity[1], 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A running jump: the launch keeps the horizontal speed of the run (a jump from flat ground adds no forward
/// impulse, `direction . normal = 0`), the air has no control (holding forward changes nothing: only the drag acts,
/// `1 - drag * TickSec` per tick), the vertical speed is the standing jump's tick for tick, and on landing the speed
/// is kept, then the run acceleration takes over again with no delay (there is no landing slowdown below
/// `minImpactSpeed`).
fn a_running_jump_carries_the_run_speed_through_the_air() {
    let content = super::content();
    let armor = armor(&content);
    let vertical = flight_series(&armor);
    let keep = 1.0 - f64::from(armor.drag) * DT;
    let steady = f64::from(armor.max_forward_speed) * keep;

    for held in [1.0_f32, 0.0] {
        let mut rig = settled(&content);

        for _ in 0..10 {
            step(&mut rig, &content, [0.0, 1.0, 0.0], false);
        }
        assert!((f64::from(rig.bot().velocity[1]) - steady).abs() < EPS);
        // The launch tick still runs on the surface: the run acceleration holds the speed (the key is still down).
        step(&mut rig, &content, [0.0, 1.0, 0.0], true);
        let launch_speed = f64::from(rig.bot().velocity[1]);

        assert!((launch_speed - steady).abs() < EPS, "{launch_speed}");
        assert!((f64::from(rig.bot().velocity[2]) - vertical[0].0).abs() < EPS);
        let mut speed = launch_speed;

        for (index, (vz, _)) in vertical.iter().enumerate().skip(1) {
            step(&mut rig, &content, [0.0, held, 0.0], false);
            let bot = rig.bot();

            if index + 1 == vertical.len() {
                // Landing tick: the vertical speed is spent on the surface, the horizontal speed is not touched.
                assert!(bot.velocity[2] >= 0.0 && bot.velocity[2] < 0.05);
                assert!(
                    (f64::from(bot.velocity[1]) - speed * keep).abs() < EPS,
                    "landing speed {} against {}",
                    bot.velocity[1],
                    speed * keep
                );
            } else {
                speed *= keep;
                assert!(
                    (f64::from(bot.velocity[1]) - speed).abs() < EPS,
                    "held {held} tick {}: {} against {speed}",
                    index + 1,
                    bot.velocity[1]
                );
                assert!((f64::from(bot.velocity[2]) - vz).abs() < EPS);
                assert!(bot.velocity[0].abs() < 1.0e-6);
            }
        }
        assert!(!rig.bot().recovering);
        // After the landing the run acceleration pulls towards the requested speed again, tick by tick.
        speed *= keep;
        let run_step = f64::from(armor.run_force) / f64::from(armor.mass) * DT;

        for tick in 0..6 {
            step(&mut rig, &content, [0.0, held, 0.0], false);
            let target = f64::from(armor.max_forward_speed * held);
            let delta = (target - speed).clamp(-run_step, run_step);

            speed = drag(speed + delta, &armor);
            assert!(
                (f64::from(rig.bot().velocity[1]) - speed).abs() < 2.0e-3,
                "held {held} after landing, tick {tick}: {} against {speed}",
                rig.bot().velocity[1]
            );
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The jump delay and the repeat while the key is held (`bin:0x4ad153`, `bin:0x4ad348`): a launch sets `jumpDelay`
/// (15) and `mJumpSurfaceLastContact` to 8; the delay stays while the bot is in the air and drops by one on each tick
/// it touches a jump surface; a held key launches again on the first tick the delay is 0, 16 ticks after the landing
/// tick; a key that is released does not.
fn the_jump_repeats_while_the_key_is_held_after_the_delay() {
    let content = super::content();
    let armor = armor(&content);
    let mut rig = settled(&content);
    let mut launches = Vec::new();
    let mut delays = Vec::new();

    for tick in 1..=120 {
        let before = rig.bot().velocity[2];

        step(&mut rig, &content, [0.0; 3], true);
        delays.push(rig.bot().jump_delay);
        // A launch sets `mJumpDelay` to `jumpDelay` from a smaller value (the delay is held through the flight).
        if rig.bot().jump_delay == armor.jump_delay
            && (tick == 1 || delays[tick - 2] != armor.jump_delay)
        {
            launches.push(tick);
        }
        let _ = before;
    }
    assert!(launches.len() >= 3, "{launches:?}");
    assert_eq!(launches[0], 1);
    // The same interval every time: the flight (the recurrence's ticks after the launch tick) and the 16 ticks
    // from the landing tick to the next launch.
    let interval = launches[1] - launches[0];

    assert_eq!(launches[2] - launches[1], interval, "{launches:?}");
    assert_eq!(
        interval,
        flight_series(&armor).len() - 1 + 16,
        "{launches:?}"
    );
    assert_eq!(delays[0], armor.jump_delay);
    // The delay is held through the flight (ticks 1 to 26, the landing tick included), counts 14 down to 0 on the
    // 15 ground ticks after it and the launch of tick 42 sets it again.
    let landing = flight_series(&armor).len();

    assert!(
        delays[..landing]
            .iter()
            .all(|delay| *delay == armor.jump_delay)
    );
    let counted: Vec<u32> = (0..armor.jump_delay).rev().collect();

    assert_eq!(delays[landing..landing + 15], counted[..]);
    assert_eq!(delays[landing + 15], armor.jump_delay);
    // Released after the first launch: no second jump.
    let mut rig = settled(&content);

    step(&mut rig, &content, [0.0; 3], true);
    let (mut second, mut lowest) = (false, armor.jump_delay);

    for _ in 0..120 {
        step(&mut rig, &content, [0.0; 3], false);
        let delay = rig.bot().jump_delay;

        lowest = lowest.min(delay);
        second |= lowest < armor.jump_delay && delay == armor.jump_delay;
    }
    assert_eq!(lowest, 0);
    assert!(!second);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The same physics with two datablocks gives different results exactly as the rule says: the values, not the
/// code, decide. Halving `jumpForce`, lowering `maxForwardSpeed` and `drag`, and changing `jumpDelay` moves the
/// launch speed, the top speed and the repeat interval to the values the recurrence gives for that datablock.
fn two_datablocks_run_the_same_physics_to_different_results() {
    let stock = super::content();
    let other = edited(|armor| {
        armor.jump_force *= 0.5;
        armor.max_forward_speed = 3.0;
        armor.drag = 0.1;
        armor.jump_delay = 5;
    });

    assert_ne!(armor(&stock), armor(&other));
    let mut results = Vec::new();

    for content in [&stock, &other] {
        let armor = armor(content);
        let mut rig = settled(content);

        for tick in 0..8 {
            step(&mut rig, content, [0.0, 1.0, 0.0], false);
            let expected = run_series(&armor, f64::from(armor.max_forward_speed), 8)[tick];

            assert!((f64::from(rig.bot().velocity[1]) - expected).abs() < EPS);
        }
        let mut rig = settled(content);

        step(&mut rig, content, [0.0; 3], true);
        let launch = rig.bot().velocity[2];

        assert!((f64::from(launch) - flight_series(&armor)[0].0).abs() < EPS);
        assert_eq!(rig.bot().jump_delay, armor.jump_delay);
        results.push((rig.bot().velocity[1], launch));
    }
    // Speeds and launches differ, with the same code.
    assert!(results[0].1 > 1.9 * results[1].1);
    let mut rig = settled(&other);

    for _ in 0..40 {
        step(&mut rig, &other, [0.0, 1.0, 0.0], false);
    }
    assert!((f64::from(rig.bot().velocity[1]) - 3.0 * (1.0 - 0.1 * DT)).abs() < EPS);
    // A steeper `runSurfaceAngle` is a different cosine: with 0 degrees no ground is a run surface, so the bot gets
    // no run acceleration and slides on from rest without moving.
    let no_run = edited(|armor| armor.run_surface_angle = 0.0);
    let mut rig = settled(&no_run);

    for _ in 0..4 {
        step(&mut rig, &no_run, [0.0, 1.0, 0.0], false);
    }
    assert_eq!(rig.bot().velocity[1], 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A long fall has no speed cap of its own: the vertical speed of every tick follows `v = (v - 20 * TickSec) * (1 -
/// drag * TickSec)` and tends to the terminal speed of that recurrence, `-0.64 * 0.9904 / 0.0096 = -66.03` (the
/// downward side of `bin:0x4ac670` has no `upMaxSpeed` clamp: only a speed above `upResistSpeed` upwards is resisted).
fn a_long_fall_follows_the_gravity_and_drag_recurrence_to_its_terminal_speed() {
    let content = super::content();
    let armor = armor(&content);
    let mut rig = Rig::new([0.0, 0.0, GROUND + 20_000.0]);
    let mut vz = 0.0_f64;

    for tick in 1..=1_500 {
        step(&mut rig, &content, [0.0; 3], false);
        vz = drag(vz + GRAVITY * DT, &armor);
        assert!(
            (f64::from(rig.bot().velocity[2]) - vz).abs() < 2.0e-3,
            "tick {tick}: {} against {vz}",
            rig.bot().velocity[2]
        );
    }
    let terminal = GRAVITY * DT * (1.0 - f64::from(armor.drag) * DT) / (f64::from(armor.drag) * DT);

    assert!((vz - terminal).abs() < 1.0e-3, "{vz} against {terminal}");
    assert!((terminal + 66.03).abs() < 0.01);
}
