//! T-140: each in-match binding of the original (`work/scripts/decompiled/base/client/default.bind.cs:580-619`),
//! as the move it produces, drives the bot and has its documented effect (`docs/research/controls.md`). The inputs
//! are the values the shell's `quantiseAxis`/`quantiseAngle` write, so they sit on the Move lattice (INV-NET-008).

use botzin_game_schema::input::{ClientInput, TickInputs};

use super::{GROUND, Rig};
use crate::flight::BallisticFlight;
use crate::tests::tick_with_compat as tick_with;

/// One tick of client 0 with the given input.
fn step(rig: &mut Rig, input: ClientInput) {
    let inputs = TickInputs {
        tick: rig.state.tick + 1,
        inputs: vec![input],
    };
    let _events = tick_with(
        &super::content(),
        &mut rig.state,
        &inputs,
        &rig.world,
        &BallisticFlight,
    )
    .unwrap();
}

/// A neutral input for client 0.
fn neutral() -> ClientInput {
    ClientInput {
        client_id: 0,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire: false,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    }
}

/// A rig that has settled on the ground.
fn settled() -> Rig {
    let mut rig = Rig::new([0.0, 0.0, GROUND]);
    for _ in 0..3 {
        step(&mut rig, neutral());
    }
    rig
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `d` (`moveright`, `mvRightAction`) moves +x at yaw 0; `a` the other way; `w` +y; `s` -y.
fn the_move_keys_move_the_bot_along_the_heading() {
    for (axes, axis, sign) in [
        ([1.0, 0.0, 0.0], 0, 1.0_f32),
        ([-1.0, 0.0, 0.0], 0, -1.0),
        ([0.0, 1.0, 0.0], 1, 1.0),
        ([0.0, -1.0, 0.0], 1, -1.0),
    ] {
        let mut rig = settled();
        let start = rig.bot().position;
        for _ in 0..10 {
            step(&mut rig, ClientInput { axes, ..neutral() });
        }
        let moved = (rig.bot().position[axis] - start[axis]) * sign;
        assert!(moved > 0.3, "{axes:?}: {moved}");
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Mouse x (`yaw`) turns the bot; mouse y (`pitch`) aims, clamped by the sim at the look limits. T-152: the `Move` is in
/// the original's signs (positive yaw turns right, positive pitch looks down), the stored heading and elevation are
/// counter-clockwise and up-positive, so a positive delta lowers both.
fn the_mouse_turns_and_aims() {
    let mut rig = settled();
    let (yaw0, pitch0) = (rig.bot().yaw, rig.bot().pitch);
    let delta = 1043.0 * 0.000_095_873_8_f32;
    step(
        &mut rig,
        ClientInput {
            yaw: delta,
            pitch: delta,
            ..neutral()
        },
    );
    assert!(
        ((rig.bot().yaw - yaw0 + delta).rem_euclid(std::f32::consts::TAU)).min(
            std::f32::consts::TAU
                - (rig.bot().yaw - yaw0 + delta).rem_euclid(std::f32::consts::TAU)
        ) < 1.0e-4,
        "{}",
        rig.bot().yaw
    );
    assert!(
        (rig.bot().pitch - pitch0 + delta).abs() < 1.0e-4,
        "{}",
        rig.bot().pitch
    );
    for _ in 0..80 {
        step(
            &mut rig,
            ClientInput {
                pitch: 0.5,
                ..neutral()
            },
        );
    }
    let pitch = rig.bot().pitch;
    step(
        &mut rig,
        ClientInput {
            pitch: 0.5,
            ..neutral()
        },
    );
    assert_eq!(
        rig.bot().pitch.to_bits(),
        pitch.to_bits(),
        "pitch saturates"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Space (`jump`, trigger 2) lifts the bot.
fn space_jumps() {
    let mut rig = settled();
    step(
        &mut rig,
        ClientInput {
            jump: true,
            ..neutral()
        },
    );
    assert!(rig.bot().velocity[2] > 7.5);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Mouse button 0 (`mouseTrigger`, trigger 0) with the weapon equipped by `1` (`equipItem(0)`) starts the weapon's
/// charge/fire cycle on the bot's turn; the image state leaves `Idle`/ready (observed via the bot's image state).
fn the_trigger_starts_the_weapon_cycle() {
    let mut rig = settled();
    // The rig's match is still `Pending`, where `EquipItem` has no control object to act on; mount the way the
    // command would (nothing is mounted at spawn).
    crate::action::equip_every_bot(
        &super::super::harness::content(),
        &rig.world,
        &mut rig.state,
        0,
    )
    .unwrap();
    let before = format!("{:?}", rig.bot().image);
    for _ in 0..40 {
        step(
            &mut rig,
            ClientInput {
                fire: true,
                ..neutral()
            },
        );
    }
    assert_ne!(format!("{:?}", rig.bot().image), before);
}

/// T-152: a bot turned by a positive `Move` yaw (a right turn: `mRot.z += yaw`, stock `player.cc:1413`, `research/camera.md`
/// "Mouse yaw and pitch") from a settled rig, with the `Move` turn applied in one tick.
fn turned_right(radians: f32) -> Rig {
    let mut rig = settled();
    step(
        &mut rig,
        ClientInput {
            yaw: radians,
            ..neutral()
        },
    );
    rig
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-152, `aim_vector`: a positive `Move` yaw turns the aim to the bot's right (+x at heading 0, where forward is +y),
/// and a positive `Move` pitch looks down (negative z), the original's signs (`research/camera.md`).
fn a_positive_move_yaw_aims_right_and_a_positive_pitch_aims_down() {
    let mut rig = settled();
    step(
        &mut rig,
        ClientInput {
            yaw: 1043.0 * 0.000_095_873_8,
            pitch: 1043.0 * 0.000_095_873_8,
            ..neutral()
        },
    );
    let aim = crate::flight::aim_vector(rig.bot().yaw, rig.bot().pitch);
    assert!(aim[0] > 0.0, "right turn aims to +x: {aim:?}");
    assert!(aim[1] > 0.0, "still mostly forward: {aim:?}");
    assert!(aim[2] < 0.0, "positive pitch aims down: {aim:?}");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-152, the movement vector (`updateMove`, `bin:0x4ac670`: forward `(sin z, cos z)`, right `(cos z, -sin z)` for the
/// original's `mRot.z`): after a quarter right turn forward is +x, so holding `w` moves the bot along +x.
fn forward_after_a_right_turn_moves_along_plus_x() {
    let mut rig = turned_right(std::f32::consts::FRAC_PI_2);
    let start = rig.bot().position;
    for _ in 0..10 {
        step(
            &mut rig,
            ClientInput {
                axes: [0.0, 1.0, 0.0],
                ..neutral()
            },
        );
    }
    let moved = [
        rig.bot().position[0] - start[0],
        rig.bot().position[1] - start[1],
    ];
    assert!(
        moved[0] > 0.3,
        "forward after a right turn is +x: {moved:?}"
    );
    assert!(moved[1].abs() < 0.05, "no drift along y: {moved:?}");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-152, the muzzle (`flight::muzzle_point`, `bin:0x4d1fe0`): a right turn moves the muzzle to +x of the bot, and a
/// positive `Move` pitch (looking down) lowers it (`muzzle_rig`: head pitch is positive downwards).
fn the_muzzle_follows_a_right_turn_and_a_downward_pitch() {
    let level = settled();
    let rotated = turned_right(std::f32::consts::FRAC_PI_2);
    let bot = rotated.bot();
    let muzzle = crate::flight::muzzle_point(bot.position, bot.yaw, bot.pitch);
    assert!(
        muzzle[0] - bot.position[0] > 0.3,
        "right turn puts the muzzle at +x: {muzzle:?}"
    );
    let mut down = settled();
    step(
        &mut down,
        ClientInput {
            pitch: 0.5,
            ..neutral()
        },
    );
    let (a, b) = (level.bot(), down.bot());
    let level_z = crate::flight::muzzle_point(a.position, a.yaw, a.pitch)[2] - a.position[2];
    let down_z = crate::flight::muzzle_point(b.position, b.yaw, b.pitch)[2] - b.position[2];
    assert!(
        down_z < level_z,
        "looking down lowers the muzzle: {down_z} {level_z}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-152, `player_cast` (`bin:0x4a6360`): the box turns with the heading. After a 45 degree right turn the long axis
/// runs along `(1, -1)` (right is `(cos z, -sin z)`): a vertical ray hits at `(0.6, -0.6)` and misses at `(0.6, 0.6)`.
fn the_cast_box_follows_a_right_turn() {
    let rig = turned_right(std::f32::consts::FRAC_PI_4);
    let bot = rig.bot();
    let size = [2.0, 0.5, 2.0];
    let ray = |x: f32, y: f32| {
        crate::player_cast::cast(
            bot,
            size,
            [
                bot.position[0] + x,
                bot.position[1] + y,
                bot.position[2] + 5.0,
            ],
            [
                bot.position[0] + x,
                bot.position[1] + y,
                bot.position[2] - 1.0,
            ],
        )
    };
    assert!(ray(0.6, -0.6).is_some(), "on the turned long axis");
    assert!(ray(0.6, 0.6).is_none(), "off the long axis");
}

/// The current Move sets the camera position before the image update. Free look
/// moves only the head, which returns halfway toward the aim after release (bin:0x4ac764).
#[test]
fn first_person_and_free_look_follow_the_controlling_move() {
    let mut rig = settled();
    rig.state.turn.phase = botzin_game_schema::state::TurnPhase::Active;
    let (yaw, pitch) = (rig.bot().yaw, rig.bot().pitch);
    step(
        &mut rig,
        ClientInput {
            first_person: true,
            free_look: true,
            yaw: 0.3,
            pitch: -0.2,
            ..neutral()
        },
    );
    assert!(rig.bot().first_person);
    assert_eq!((rig.bot().yaw, rig.bot().pitch), (yaw, pitch));
    let [offset, elevation] = rig.bot().eye_angles.unwrap();
    assert!(offset < -0.29 && elevation > 0.19);
    step(&mut rig, neutral());
    assert!(!rig.bot().first_person);
    assert_eq!(
        rig.bot().eye_angles,
        Some([offset * 0.5, f32::midpoint(pitch, elevation)])
    );
}
