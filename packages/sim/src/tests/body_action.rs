//! T-149: the body action the bot's action thread plays: the sequence picked, its time scale, the impact hit and the
//! snapshot's view of it. Evidence per test in its doc comment; the selector's timing against the original is
//! `tests/action_origin_capture.rs`.

use botzin_game_schema::state::{ActionPlayback, ActionPose, ActionThread, Life};

use super::harness::Sim;
use crate::action::{
    BOT01_GROUND, Ground, IMPACT_ACTION, IMPACT_SEQUENCE, MAX_TIME_SCALE, Motion, advance,
    body_view, play_impact, set_action, update_thread, update_time_scale,
};

/// A thread on the ground that may pick a new action at once.
fn ready() -> (ActionThread, ActionPlayback) {
    let mut thread = ActionThread {
        pose: ActionPose::Root,
        ticks: 0,
    };
    let mut playback = ActionPlayback::default();
    let _ = set_action(&mut thread, &mut playback, 0, true, false, false, true);
    playback.delay = 0;
    (thread, playback)
}

/// The action and sequence after one update at `velocity` and `yaw`.
fn picked(velocity: [f32; 3], yaw: f32) -> (u16, u16) {
    let (mut thread, mut playback) = ready();
    update_thread(
        &mut thread,
        &mut playback,
        Motion {
            velocity,
            yaw,
            can_pick: true,
        },
    );
    (playback.action, playback.sequence)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `bin:0x4a57e0` on the ground picks the best fit of the four move directions above 0.1 m/s: forward is `run`
/// (sequence 2), backward `back` (3), left `strafeL` (4), right `strafeR` (5); below 0.1 it stays at `root` (0)
/// (`player.cs:2-26` sequence numbers).
fn move_directions_pick_run_back_and_the_strafes() {
    assert_eq!(picked([0.0, 4.0, 0.0], 0.0), (1, 2), "forward");
    assert_eq!(picked([0.0, -4.0, 0.0], 0.0), (2, 3), "back");
    assert_eq!(picked([-4.0, 0.0, 0.0], 0.0), (3, 4), "left");
    assert_eq!(picked([4.0, 0.0, 0.0], 0.0), (4, 5), "right");
    assert_eq!(picked([0.0, 0.05, 0.0], 0.0), (0, 0), "slow");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The picker's directions are object-space: a bot turned a quarter turn runs forward along world x or -x
/// (`bin:0x423f30` world-to-object `mulV`, then the dots of `bin:0x4a57e0`).
fn directions_follow_the_heading() {
    let (action, _) = picked([-4.0, 0.0, 0.0], std::f32::consts::FRAC_PI_2);
    assert_eq!(action, 1, "yaw 90 degrees: forward is world -x");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Falling picks `fall` (action 5, sequence 6), and so does 15 updates without contact (`bin:0x4a57e0`: flag `+0x875`,
/// counter `+0x87c < 0xf`).
fn falling_picks_fall() {
    let (mut thread, mut playback) = ready();
    playback.falling = true;
    update_thread(&mut thread, &mut playback, still());
    assert_eq!((playback.action, playback.sequence), (5, 6));

    let (mut thread, mut playback) = ready();
    playback.contact_ticks = 15;
    update_thread(&mut thread, &mut playback, still());
    assert_eq!(playback.action, 5, "no contact for 15 updates");

    let (mut thread, mut playback) = ready();
    playback.contact_ticks = 14;
    update_thread(&mut thread, &mut playback, still());
    assert_eq!(playback.action, 0, "14 updates still count as ground");
}

/// A motion with no velocity.
const fn still() -> Motion {
    Motion {
        velocity: [0.0; 3],
        yaw: 0.0,
        can_pick: true,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A jumping bot plays `jump` (action 6, sequence 8) from 0.5 m/s of speed and `standjump` (action 7, sequence 9) below
/// it: `Point3F::len` (`bin:0x42c890`) against `DAT_0071c89c` = 0.5.
fn the_jump_picks_standjump_below_half_a_metre_per_second() {
    let pick = |velocity: [f32; 3]| {
        let (mut thread, mut playback) = ready();
        playback.jumping = true;
        update_thread(
            &mut thread,
            &mut playback,
            Motion {
                velocity,
                yaw: 0.0,
                can_pick: true,
            },
        );
        (playback.action, playback.sequence)
    };
    assert_eq!(pick([0.0, 0.0, 0.499]), (7, 9));
    assert_eq!(pick([0.0, 0.0, 0.5]), (6, 8));
    assert_eq!(pick([3.0, 0.0, 6.0]), (6, 8));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// An action change from the table sets the sequence of the fixed list: land is action 8 on sequence 7, and the
/// null action (511) has no body view.
fn land_is_sequence_seven_and_null_has_no_view() {
    let (mut thread, mut playback) = ready();
    assert!(set_action(
        &mut thread,
        &mut playback,
        8,
        true,
        true,
        false,
        false
    ));
    assert_eq!(playback.sequence, 7);
    assert_eq!(body_view(&ActionPlayback::default()).0, None);
    assert_eq!(body_view(&playback).0, Some(7));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Bot01 has no velocity-scaled move action: each of its run, back and strafe sequences moves the ground by under 0.01 m,
/// so `getGroundInfo` (`bin:0x49ea30`, threshold `DAT_00721900` = 0.01) keeps the table direction with speed 1 and clears
/// `velocityScale`; the time scale is plus or minus 1 at any speed.
fn bot01_time_scale_is_one_at_any_speed() {
    let (mut thread, mut playback) = ready();
    update_thread(
        &mut thread,
        &mut playback,
        Motion {
            velocity: [0.0, 9.0, 0.0],
            yaw: 0.0,
            can_pick: true,
        },
    );
    assert_eq!(playback.action, 1);
    assert_eq!(playback.time_scale.to_bits(), 1.0_f32.to_bits());
    assert!(
        BOT01_GROUND
            .iter()
            .take(5)
            .all(|ground| ground.speed <= 1.0)
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The rule itself (`bin:0x4a4ff0` end, stock `player.cc:2165-2184`): with `velocityScale` and a speed, the scale is
/// `|dot(object velocity, dir) / speed|` capped at `maxTimeScale` 1.5, negated for a reverse action; land (8) and the null
/// action are left alone.
fn the_velocity_time_scale_is_capped_and_signed() {
    let ground = [
        Ground {
            dir: [0.0, 1.0, 0.0],
            speed: 4.0,
            velocity_scale: true,
        },
        Ground {
            dir: [0.0, 1.0, 0.0],
            speed: 4.0,
            velocity_scale: true,
        },
    ];
    let (_, mut playback) = ready();
    playback.action = 1;
    update_time_scale(&mut playback, &ground, [0.0, 2.0, 0.0], 0.0);
    assert_eq!(playback.time_scale, 0.5);
    update_time_scale(&mut playback, &ground, [0.0, 40.0, 0.0], 0.0);
    assert_eq!(playback.time_scale, MAX_TIME_SCALE);
    update_time_scale(&mut playback, &ground, [0.0, -2.0, 0.0], 0.0);
    assert_eq!(playback.time_scale, 0.5, "the absolute value");
    playback.forward = false;
    update_time_scale(&mut playback, &ground, [0.0, 2.0, 0.0], 0.0);
    assert_eq!(playback.time_scale, -0.5, "a reverse action runs backward");
    // Rotated: a bot at yaw 90 degrees moving along world -x moves forward in its own frame.
    playback.forward = true;
    update_time_scale(
        &mut playback,
        &ground,
        [-2.0, 0.0, 0.0],
        std::f32::consts::FRAC_PI_2,
    );
    assert!((playback.time_scale - 0.5).abs() < 1e-6);
    playback.action = 8;
    playback.time_scale = 0.123;
    update_time_scale(&mut playback, &ground, [0.0, 2.0, 0.0], 0.0);
    assert_eq!(playback.time_scale, 0.123, "land keeps its scale");
    playback.action = 511;
    update_time_scale(&mut playback, &ground, [0.0, 2.0, 0.0], 0.0);
    assert_eq!(
        playback.time_scale, 0.123,
        "the null action keeps its scale"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `setActionThread("impact")` (`script:base/server/player.cs:1421-1424`; console wrapper `bin:0x4a28c0` with hold false,
/// wait true) starts the 0.8333 s `impact` sequence (`sequence26`, `player.cs:28`), waits for its end, and the picker
/// then returns to root.
fn impact_plays_to_its_end_and_returns_to_root() {
    let (mut thread, mut playback) = ready();
    assert!(play_impact(&mut thread, &mut playback));
    assert_eq!(
        (playback.action, playback.sequence),
        (IMPACT_ACTION, IMPACT_SEQUENCE)
    );
    assert!(playback.wait && !playback.hold);
    let mut ticks = 0;
    while playback.action == IMPACT_ACTION && ticks < 200 {
        advance(&mut thread, &mut playback);
        update_thread(&mut thread, &mut playback, still());
        ticks += 1;
    }
    assert_eq!(playback.action, 0);
    // 0.8333344 s at 0.032 s per update is 27 updates to reach the end, then the selection delay of 4.
    assert!((26..=33).contains(&ticks), "{ticks} updates");
    assert_eq!(playback.time_scale, 1.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A hit that leaves the bot enabled plays impact; the killing hit does not (`Armor::onDamage` returns for a Dead bot,
/// `player.cs:1288-1299`; `ShapeBase` disables the bot before `onDamage`).
fn a_hit_plays_impact_and_a_killing_hit_does_not() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let ids: Vec<u32> = sim.state.bots.iter().map(|bot| bot.id).collect();
    let (hit, killed) = (ids[0], ids[1]);
    let now = sim.state.tick * 32;
    for (id, amount) in [(hit, 1.0), (killed, 1000.0)] {
        sim.act(|state, ctx| {
            crate::damage::apply_damage(
                state,
                ctx,
                now,
                id,
                None,
                amount,
                "SingleCannonProjectile",
                crate::damage::DamageKind::Environment,
            )
            .unwrap();
        });
    }
    let bot = |id: u32| sim.state.bots.iter().find(|bot| bot.id == id).unwrap();
    assert_eq!(bot(hit).life, Life::Alive);
    assert_eq!(bot(hit).action_playback.action, IMPACT_ACTION);
    assert_eq!(bot(killed).life, Life::Dead);
    assert_ne!(bot(killed).action_playback.action, IMPACT_ACTION);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The snapshot's body view is the thread's sequence, position and time scale, with the transition progress as the blend
/// (`1` when none runs).
fn the_body_view_reports_the_thread() {
    let (mut thread, mut playback) = ready();
    let _ = set_action(&mut thread, &mut playback, 1, true, false, false, false);
    playback.position = 0.25;
    playback.transition_position = 0.4;
    assert_eq!(body_view(&playback), (Some(2), 0.25, 1.0, 0.4));
    playback.transitioning = false;
    assert_eq!(body_view(&playback).3, 1.0);
}

/// T-486: Bot02's forward DSQ carries 1.228335 m in 1.033334 s. Bot01's
/// ground displacement stays below getGroundInfo's 0.01 threshold (bin:0x49ea30).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn ground_velocity_uses_the_selected_shapes_forward_sequence() {
    let content = super::harness::content();
    for (id, expected) in [("Bot01Shape", 1.0), ("Bot02Shape", 1.0 / 1.188_709)] {
        let (mut thread, mut playback) = ready();
        crate::action::update_for_rig(
            &mut thread,
            &mut playback,
            Motion {
                velocity: [0.0, 1.0, 0.0],
                yaw: 0.0,
                can_pick: true,
            },
            content.bots[id].rig.as_ref(),
        );
        assert_eq!(playback.action, 1);
        assert!(
            (playback.time_scale - expected).abs() < 0.000_002,
            "{id}: {}",
            playback.time_scale
        );
    }
}

/// T-486: `botg2_02/player.cs` registers gr02 as sequence16 (`player_gr_01.dsq`),
/// where Bot01 registers shotlauncherroot. The snapshot carries the constructor index.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn gesture_frame_indexes_and_advances_the_selected_shapes_sequence() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let bot = &mut sim.state.bots[0];
    "BotG202Shape".clone_into(&mut bot.def_id);
    assert!(crate::action::play_gesture(
        &mut bot.action,
        &mut bot.action_playback,
        2,
        true
    ));
    let rig = sim.content.bots[&bot.def_id].rig.as_ref();
    crate::action::advance_for_bot(&bot.def_id, rig, &mut bot.action, &mut bot.action_playback);
    let snapshot = crate::render::render_snapshot(crate::render::View {
        content: &sim.content,
        prev: &sim.state,
        curr: &sim.state,
        alpha: 0.0,
        events: vec![],
    });
    let view = &snapshot.entities[0];
    assert_eq!(view.body_sequence, Some(16));
    assert!((view.body_position - 0.032 / 1.200_001).abs() < 0.000_001);
}
