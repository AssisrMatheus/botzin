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
/// Mouse x (`yaw`) turns the bot; mouse y (`pitch`) aims, clamped by the sim at the look limits.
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
        (rig.bot().yaw - yaw0 - delta).abs() < 1.0e-4,
        "{}",
        rig.bot().yaw
    );
    assert!(
        (rig.bot().pitch - pitch0 - delta).abs() < 1.0e-4,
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
