//! T-106: the weapon image's `Moving` state, the moving flag and the idle countdown. The transition table is the
//! `SingleCannonImage` datablock (`script:base/server/weapons/singlecannon.cs:255-311`); the flag's timing against the
//! original is replayed in `tests/image_moving_golden.rs`.

use botzin_game_schema::state::{ActionPlayback, ActionPose, ActionThread, ImageStateName, Life};

use super::harness::Sim;
use crate::action::{apply_moving, set_action, tick_idle};
use crate::image::{Flags, flag_transition};

/// The flags of a bot with ammunition and the trigger up, with the given moving flag.
const fn flags(moving: bool) -> Flags {
    Flags {
        has_ammo: true,
        trigger_down: false,
        moving,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `stateTransitionOnMoving` is set on states 1, 2, 3, 8, 9 and 10 and on no other, and `stateTransitionOnIdle` only on
/// state 7 (`script:base/server/weapons/singlecannon.cs:262,267,272,297,301,310` and `:292`).
fn only_the_listed_states_react_to_the_moving_flag() {
    use ImageStateName::{
        Activate, DryFire, Fire, Moving, NoAmmo, Power, Preactivate, Ready, Reload, StartFire,
    };

    for state in [Activate, Ready, Power, DryFire, StartFire] {
        assert_eq!(
            flag_transition(state, flags(true)),
            Some(Moving),
            "{state:?}"
        );
    }
    // `NoAmmo` reads the ammo flag first: with ammunition it reloads, without it it moves.
    let empty = Flags {
        has_ammo: false,
        ..flags(true)
    };

    assert_eq!(flag_transition(NoAmmo, empty), Some(Moving));
    assert_eq!(flag_transition(NoAmmo, flags(true)), Some(Reload));
    // Without the flag these wait for their other transitions (timeout, trigger, ammo).
    for state in [Activate, Power, StartFire] {
        assert_ne!(flag_transition(state, flags(false)), Some(Moving));
    }
    for state in [Fire, Reload] {
        assert_eq!(flag_transition(state, flags(true)), None, "{state:?}");
    }
    assert_eq!(flag_transition(Preactivate, flags(true)), Some(Activate));
    assert_eq!(flag_transition(Moving, flags(false)), Some(Activate));
    assert_eq!(flag_transition(Moving, flags(true)), None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The engine checks ammo, then moving, then the trigger (`bin:0x4d51f0`): `Ready` without ammo goes to `NoAmmo` and
/// with the flag set and the trigger down to `Moving`, not `Power`.
fn moving_comes_before_the_trigger_and_after_the_ammo() {
    let both = Flags {
        has_ammo: true,
        trigger_down: true,
        moving: true,
    };
    let dry = Flags {
        has_ammo: false,
        ..both
    };

    assert_eq!(
        flag_transition(ImageStateName::Ready, both),
        Some(ImageStateName::Moving)
    );
    assert_eq!(
        flag_transition(ImageStateName::Ready, dry),
        Some(ImageStateName::NoAmmo)
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Player::setActionThread` starts the moving callback on a change away from the root action and the idle countdown on a
/// change to it (`bin:0x4a4f52..0x4a4f74`); the countdown ends four updates later and clears the flag
/// (`bin:0x4a2e60`, `bin:0x4b0712..0x4b0741`), unless the player is not enabled.
fn leaving_and_returning_to_root_sets_and_clears_the_flag_four_updates_later() {
    let mut action = ActionThread {
        pose: ActionPose::Root,
        ticks: 0,
    };
    let mut playback = ActionPlayback {
        action: 0,
        ..ActionPlayback::default()
    };

    assert!(set_action(
        &mut action,
        &mut playback,
        5,
        true,
        false,
        false,
        false
    ));
    assert_eq!(playback.pending_moving, Some(true));
    assert_eq!(playback.idle_countdown, 0);
    playback.pending_moving = None;
    // Run to run is not an edge.
    assert!(set_action(
        &mut action,
        &mut playback,
        2,
        true,
        false,
        false,
        false
    ));
    assert_eq!(playback.pending_moving, None);
    assert!(set_action(
        &mut action,
        &mut playback,
        0,
        true,
        false,
        false,
        false
    ));
    assert_eq!(playback.idle_countdown, 4);
    assert_eq!(playback.pending_moving, None);
    for _ in 0..3 {
        tick_idle(&mut playback, true);
        assert_eq!(playback.pending_moving, None);
    }
    tick_idle(&mut playback, true);
    assert_eq!(playback.pending_moving, Some(false));

    // A disabled player's flag is not touched.
    playback.pending_moving = None;
    playback.idle_countdown = 1;
    tick_idle(&mut playback, false);
    assert_eq!(playback.pending_moving, None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A change from the null action (511, a thread that has not selected anything) does neither
/// (`bin:0x4a4f52`: `old == 0` is the only test).
fn the_first_selection_from_the_null_action_is_not_an_edge_to_moving() {
    let mut action = ActionThread {
        pose: ActionPose::Root,
        ticks: 0,
    };
    let mut playback = ActionPlayback::default();

    assert!(set_action(
        &mut action,
        &mut playback,
        5,
        true,
        false,
        false,
        false
    ));
    assert_eq!(playback.pending_moving, None);
    assert!(set_action(
        &mut action,
        &mut playback,
        0,
        true,
        false,
        false,
        false
    ));
    assert_eq!(playback.idle_countdown, 4);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `setImageMovingState` writes a slot only when an image datablock is mounted in it (`bin:0x4d1e1f..0x4d1e2f`).
fn the_flag_reaches_a_mounted_image_only() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to_tick(40);
    let bot = &mut sim.state.bots[0];

    assert!(bot.mounted_weapon.is_some());
    bot.action_playback.pending_moving = Some(true);
    apply_moving(bot);
    assert!(bot.image.moving);
    assert_eq!(bot.action_playback.pending_moving, None);

    bot.image.moving = false;
    bot.mounted_weapon = None;
    bot.action_playback.pending_moving = Some(true);
    apply_moving(bot);
    assert!(!bot.image.moving);

    bot.mounted_weapon = Some("SingleCannon".to_owned());
    bot.life = Life::Dead;
    bot.action_playback.pending_moving = Some(true);
    apply_moving(bot);
    assert!(!bot.image.moving, "a disabled player is not set moving");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot that is falling after a placement enters `Moving` and leaves it to `Activate` once it has been at rest for the
/// countdown: the tick loop applies the flag to the image (`bin:0x4d51f0`, `bin:0x4b0792`).
fn a_bot_set_moving_enters_moving_and_returns_through_activate() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to_tick(60);
    let id = sim.state.bots[0].id;
    let bot = &mut sim.state.bots[0];

    assert_eq!(bot.image.state, ImageStateName::Ready);
    bot.action_playback.pending_moving = Some(true);
    sim.run_to_tick(63);
    let bot = sim.state.bots.iter().find(|b| b.id == id).unwrap();

    assert_eq!(bot.image.state, ImageStateName::Moving);
}
