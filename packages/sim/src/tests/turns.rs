//! The turn loop: every phase transition at its exact simulation millisecond.

use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{ImageStateName, MiscAction, MiscSchedule, TurnPhase};

use super::harness::{Sim, TICK_MS, assert_at, config, content, tick_of};
use crate::error::SimError;
use crate::tests::tick_compat as tick;

/// The turn clock options of the lobby, in milliseconds (`script:base/server/gamelobby.cs:166 "return (%pos +
/// 5.0) * 3.0"`).
const CLOCKS: [u32; 3] = [15_000, 18_000, 21_000];

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:396 "schedule($Game::StartDelay, \"0\", \"nextTurn\")"`: a new match is
/// `Pending` at tick 0 with `TurnClient` the last client, and the first `nextTurn` is due at 4000 ms.
fn pending_match_arms_next_turn_at_the_start_delay() {
    let sim = Sim::new(&[1, 2], [1, 2]);
    let last = u8::try_from(sim.state.playing_order.len() - 1).unwrap();

    assert_eq!(sim.state.tick, 0);
    assert_eq!(sim.state.turn.phase, TurnPhase::Pending);
    assert_eq!(sim.state.turn.turn_client, Some(last));
    assert_eq!((sim.state.turn.turn_num, sim.state.turn.round_num), (0, 0));
    assert_eq!(sim.state.schedules.next_turn, Some(4000));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Turn loop at the default 15 s clock, no shots: `Pending` -4000-> `Starting` (`game.cs:199`..`:236`) -2000->
/// `Active` (`game.cs:273`), clock warning 5 s before the end (`game.cs:236 "sendClockEnding"`),
/// `Ending` when the clock runs out at 4000 + 15000 + 2000 (`game.cs:234 "%delay = $Game::TurnTime +
/// $Game::TurnStartDelay"`), and the next `Starting` 2000 later (`game.cs:338`).
fn turn_loop_hits_every_transition_at_its_exact_millisecond() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(80_000);
    let starting = sim.entered(TurnPhase::Starting);
    let active = sim.entered(TurnPhase::Active);
    let ending = sim.entered(TurnPhase::Ending);
    let warnings = sim.game(|event| matches!(event, GameEvent::ClockWarning).then_some(()));

    // At 80 000 ms turn 5 has just entered `Starting`; its `Active` and clock are still to come.
    assert_eq!(
        (starting.len(), active.len(), ending.len(), warnings.len()),
        (5, 4, 4, 4)
    );
    for turn in 0..5_u32 {
        let base = 4000 + 19_000 * turn;
        let index = usize::try_from(turn).unwrap();

        assert_at(starting[index], base);
        if index < 4 {
            assert_at(active[index], base + 2000);
            assert_at(warnings[index].0, base + 12_000);
            assert_at(ending[index], base + 17_000);
        }
    }
    let order = sim.state.playing_order.clone();

    // Turn 5 has run its `startTurn`; turns alternate round the ring, and `RoundNum` counts each wrap
    // (`script:base/server/game.cs:178 "$Game::RoundNum++"`): turns 1-2 are round 1, 3-4 round 2, 5 round 3.
    assert_eq!(sim.state.turn.turn_num, 5);
    assert_eq!(sim.state.turn.round_num, 3);
    assert_eq!(sim.state.turn.turn_client, Some(0));
    assert_eq!(sim.turn_client(), order[0]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:177 "%cl = 0"`, `:178 "$Game::RoundNum++"`: the first call starts from the
/// last client, so round 1 begins with the first, and every wrap increments the round counter.
fn tab_clients_walks_the_ring_and_counts_rounds() {
    let mut sim = Sim::new(&[1, 2, 1, 2], [3, 4]);
    let order = sim.state.playing_order.clone();
    let mut seen = Vec::new();

    for turn in 0..9_u32 {
        sim.run_to(4000 + 19_000 * turn);
        seen.push((
            sim.turn_client(),
            sim.state.turn.turn_num,
            sim.state.turn.round_num,
        ));
    }
    for (index, (client, turn, round)) in seen.iter().enumerate() {
        assert_eq!(*client, order[index % 4], "turn {turn}");
        assert_eq!(*turn, u32::try_from(index).unwrap() + 1);
        assert_eq!(*round, u32::try_from(index / 4).unwrap() + 1);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The three lobby clocks (`script:base/server/gamelobby.cs:26 "$Game::TurnTime = 15.0 * 1000.0"`, `:166`):
/// `Starting` at 4000, `Active` at 6000, warning at `4000 + T - 3000`, `Ending` at `4000 + T + 2000`, and the
/// next `Starting` 2000 after that (`script:base/server/game.cs:234`..`:236`, `:338`).
fn turn_clock_options_shift_the_end_of_the_turn() {
    for clock in CLOCKS {
        let mut config = config([5, 6]);

        config.settings.turn_time_ms = clock;
        let mut sim = Sim::with(content(), &[1, 2], &config);

        sim.run_to(4000 + clock + 2000 + 2000);
        assert_at(sim.entered(TurnPhase::Starting)[0], 4000);
        assert_at(sim.entered(TurnPhase::Active)[0], 6000);
        let warnings = sim.game(|event| matches!(event, GameEvent::ClockWarning).then_some(()));

        assert_at(warnings[0].0, 4000 + clock + 2000 - 5000);
        assert_at(sim.entered(TurnPhase::Ending)[0], 4000 + clock + 2000);
        assert_at(
            sim.entered(TurnPhase::Starting)[1],
            4000 + clock + 2000 + 2000,
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:273 "commandToAll('StartTurn', $Game::TurnNum, $Game::TurnTime)"`, `:274
/// "$Game::TurnClient.lockPlayers(\"0\")"`: bots are locked while `Starting` and unlocked when `Active`
/// begins; `:227 "$Game::TurnClient.lockPlayers(\"1\")"` locks them at `nextTurn`.
fn start_turn_unlocks_the_active_clients_bots() {
    let mut sim = Sim::new(&[1, 2], [7, 8]);

    sim.run_to(5000);
    let active_client = sim.turn_client();
    let locked = |sim: &Sim| {
        sim.state
            .bots
            .iter()
            .find(|bot| bot.client_id == active_client)
            .unwrap()
            .move_locked
    };

    assert!(locked(&sim));
    sim.run_to(6000);
    assert!(!locked(&sim));
    let started = sim.game(|event| match event {
        GameEvent::TurnStarted {
            turn_num,
            turn_time_ms,
            client_id,
        } => Some((*turn_num, *turn_time_ms, *client_id)),
        _ => None,
    });

    assert_eq!(started.len(), 1);
    assert_at(started[0].0, 6000);
    assert_eq!(started[0].1, (1, 15_000, active_client));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The shot: trigger down then up (`script:base/server/weapons/singlecannon.cs:265`..`:272`), `onStartFire`
/// when `StartFire` is entered (`:306`, `game.cs:367`..`:369`), `onFire` 1 s of ticks later (`:305 "1"`,
/// `:274`, `game.cs:374`), and `endTurn` 2000 ms after the followed projectile is removed
/// (`script:base/server/weapon.cs:215`..`:217`), then `nextTurn` 2000 ms after that (`game.cs:338`).
fn shot_turn_hits_every_transition_at_its_exact_millisecond() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(6000);
    assert_eq!(sim.state.tick, 188);
    let shooter = sim.turn_client();
    let bot_id = sim
        .state
        .bots
        .iter()
        .find(|bot| bot.client_id == shooter)
        .unwrap()
        .id;

    // Trigger held for ticks 189..=198, released in tick 199: `Ready -> Power` in 189, `Power -> StartFire`
    // in 199 (6368 ms).
    for _ in 0..10 {
        sim.step(&[shooter]);
    }
    assert_eq!(sim.state.turn.phase, TurnPhase::Active);
    sim.step(&[]);
    assert_eq!(sim.state.tick, 199);
    let releasing = sim.entered(TurnPhase::Releasing);

    assert_eq!(releasing.len(), 1);
    assert_at(releasing[0], 199 * TICK_MS);
    // `onStartFire`: clock cancelled, `FireClient` set, a 2 s fallback to `nextTurn` armed.
    assert_eq!(sim.state.turn.fire_client, Some(shooter));
    assert_eq!(sim.state.schedules.end_turn, None);
    assert_eq!(sim.state.schedules.start_turn, None);
    assert_eq!(
        sim.state.schedules.misc,
        Some(MiscSchedule {
            at_ms: 199 * TICK_MS + 2000,
            action: MiscAction::NextTurn
        })
    );
    // `StartFire` lasts `ceil(1000 / 32) = 32` ticks, then `Fire` runs `onFire` in tick 231 (7392 ms).
    while sim.state.tick < 230 {
        sim.step(&[]);
    }
    assert_eq!(sim.state.turn.phase, TurnPhase::Releasing);
    sim.step(&[]);
    assert_eq!(sim.state.tick, 231);
    let flying = sim.entered(TurnPhase::Flying);

    assert_eq!(flying.len(), 1);
    assert_at(flying[0], 231 * TICK_MS);
    let shots = sim.game(|event| match event {
        GameEvent::ShotFired { bot_id, weapon_id } => Some((*bot_id, weapon_id.clone())),
        _ => None,
    });

    assert_eq!(shots.len(), 1);
    assert_at(shots[0].0, 231 * TICK_MS);
    assert_eq!(shots[0].1, (bot_id, "SingleCannon".to_owned()));
    // `onFire` cancelled the fallback; the stub removes the followed projectile in the same tick, which
    // arms `endTurn` after the 2000 ms default `endTurnTime`.
    assert_eq!(
        sim.state.schedules.misc,
        Some(MiscSchedule {
            at_ms: 231 * TICK_MS + 2000,
            action: MiscAction::EndTurn
        })
    );
    assert_eq!(sim.state.projectiles.len(), 0);
    assert_eq!(sim.state.turn.followed_projectile, None);
    // One shot: the ammo went from 5 to 4 (`singlecannon.cs:242 "setInventory(SingleCannonAmmo, \"5\")"`).
    let ammo = sim
        .state
        .bots
        .iter()
        .find(|bot| bot.id == bot_id)
        .unwrap()
        .inventory
        .iter()
        .find(|entry| entry.item == "SingleCannonAmmo")
        .unwrap()
        .count;

    assert_eq!(ammo, 4);
    sim.run_to(13_392 + 100);
    assert_at(sim.entered(TurnPhase::Ending)[0], 7392 + 2000);
    assert_at(sim.entered(TurnPhase::Starting)[1], 7392 + 2000 + 2000);
    assert_at(sim.entered(TurnPhase::Active)[1], 7392 + 2000 + 2000 + 2000);
    // The fallback armed at 6368 + 2000 never ran: `onFire` cancelled it.
    assert!(
        sim.entered(TurnPhase::Starting)
            .iter()
            .all(|event| event.at_ms != 199 * TICK_MS + 2000)
    );
    assert_ne!(
        sim.turn_client(),
        shooter,
        "the turn passed to the other client"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/weapon.cs:215 "%endwait = %this.endTurnTime ? %this.endTurnTime :
/// $Game::TurnEndDelay"`: a weapon's `endTurnTime` replaces the default, and 0 is false in `TorqueScript` so
/// it falls back to the default.
fn end_turn_time_of_the_weapon_replaces_the_default_wait() {
    for (end_turn_time, wait) in [(Some(5000), 5000), (Some(0), 2000), (None, 2000)] {
        let mut content = content();

        content
            .weapons
            .get_mut("SingleCannon")
            .unwrap()
            .end_turn_time_ms = end_turn_time;
        let mut sim = Sim::with(content, &[1, 2], &config([1, 2]));

        sim.run_to(6000);
        let shooter = sim.turn_client();

        for _ in 0..10 {
            sim.step(&[shooter]);
        }
        while sim.entered(TurnPhase::Flying).is_empty() {
            sim.step(&[]);
        }
        let flying = sim.entered(TurnPhase::Flying)[0].at_ms;

        sim.run_to(flying + wait + 100);
        assert_at(sim.entered(TurnPhase::Ending)[0], flying + wait);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/weapon.cs:92 "if (!%this.disableEndTurn)"`, `script:base/server/weapons/wallpistol.cs:342
/// "disableEndTurn = \"1\""`: a weapon with `disableEndTurn` fires without stopping the clock, and its
/// projectile is not followed.
fn disable_end_turn_weapons_do_not_end_the_turn() {
    let mut content = content();

    content
        .weapons
        .get_mut("SingleCannon")
        .unwrap()
        .disable_end_turn = true;
    let mut sim = Sim::with(content, &[1, 2], &config([1, 2]));

    sim.run_to(6000);
    let shooter = sim.turn_client();

    for _ in 0..10 {
        sim.step(&[shooter]);
    }
    sim.run_to(8000);
    let shots = sim.game(|event| matches!(event, GameEvent::ShotFired { .. }).then_some(()));

    assert_eq!(shots.len(), 1, "the shot left the barrel");
    assert_eq!(
        sim.state.turn.phase,
        TurnPhase::Active,
        "the clock keeps running"
    );
    assert!(sim.state.schedules.end_turn.is_some());
    assert_eq!(sim.state.turn.followed_projectile, None);
    assert_eq!(sim.entered(TurnPhase::Releasing).len(), 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/weapon.cs:85 "if (!isClientTurn(%obj.client))"`: only the client whose turn it is can
/// start a shot; another client's trigger does nothing to the turn.
fn a_shot_out_of_turn_is_ignored() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(6000);
    let other = sim
        .state
        .playing_order
        .iter()
        .copied()
        .find(|id| *id != sim.turn_client())
        .unwrap();

    for _ in 0..60 {
        sim.step(&[other]);
    }
    assert_eq!(sim.entered(TurnPhase::Releasing).len(), 0);
    assert_eq!(sim.state.turn.phase, TurnPhase::Active);
    let bot = sim
        .state
        .bots
        .iter()
        .find(|bot| bot.client_id == other)
        .unwrap();

    assert_eq!(bot.image.state, ImageStateName::Ready);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/game.cs:227 "$Game::TurnClient.lockPlayers(\"1\")"`: while `Starting` the active
/// client's bots are locked (`disableMove`), so a trigger held from the first tick does nothing until
/// `startTurn` unlocks them. `HYPOTHESIS` (T-049): `disableMove` also blocks the trigger.
fn the_trigger_is_ignored_while_the_bots_are_locked() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(4000);
    let client = sim.turn_client();

    while sim.state.tick * TICK_MS < 5900 {
        sim.step(&[client]);
        let bot = sim
            .state
            .bots
            .iter()
            .find(|bot| bot.client_id == client)
            .unwrap();

        assert_eq!(
            bot.image.state,
            ImageStateName::Ready,
            "tick {}",
            sim.state.tick
        );
    }
    // Ticks 186 and 187 (5952, 5984 ms) and tick 188 (6016 ms): `startTurn` is due at 6000 ms but, as in the
    // engine (T-005 (d), `bin:0x4966c0`: `serverProcess` before `Sim::advanceTime`), its event runs after tick
    // 188's objects, which still see `disableMove`.
    for _ in 0..3 {
        sim.step(&[client]);
        let bot = sim
            .state
            .bots
            .iter()
            .find(|bot| bot.client_id == client)
            .unwrap();

        assert_eq!(
            bot.image.state,
            ImageStateName::Ready,
            "tick {}",
            sim.state.tick
        );
    }
    sim.step(&[client]);
    let bot = sim
        .state
        .bots
        .iter()
        .find(|bot| bot.client_id == client)
        .unwrap();

    assert_eq!(
        bot.image.state,
        ImageStateName::Power,
        "unlocked at 6000 ms (after tick 188's objects), the held trigger starts charging on tick 189"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `script:base/server/weapon.cs:100 "if (isEventPending($Game::TurnSchedule))"`..`:104`, `game.cs:376
/// "cancelClock"`: when the clock runs out while the trigger is held, `endTurn` locks the bots and no shot
/// leaves: the `StartFire` that follows is not the client's turn any more and `onFire` finds no `FireClient`.
fn a_trigger_held_through_the_clock_does_not_fire() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(6000);
    let client = sim.turn_client();

    while sim.state.tick * TICK_MS < 21_000 + 3000 {
        sim.step(&[client]);
    }
    assert_at(sim.entered(TurnPhase::Ending)[0], 21_000);
    assert_eq!(sim.entered(TurnPhase::Releasing).len(), 0);
    assert_eq!(
        sim.game(|event| matches!(event, GameEvent::ShotFired { .. }).then_some(()))
            .len(),
        0
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `shapeImage.cc:1660` (stock `updateImageState`): `StartFire` 1 s, `Fire` 0.2 s, `Reload` 0.8 s
/// (`script:base/server/weapons/singlecannon.cs:305`, `:276`, `:282`), each a count of 32 ms ticks:
/// 32, 7 and 25. `HYPOTHESIS` (T-042): `f32` accumulation may add a tick on exact multiples.
fn image_states_last_whole_object_ticks() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(6000);
    let shooter = sim.turn_client();

    sim.step(&[shooter]);
    let mut trace = Vec::new();

    sim.step(&[]);
    let released = sim.state.tick;

    for _ in 0..80 {
        sim.step(&[]);
        let bot = sim
            .state
            .bots
            .iter()
            .find(|bot| bot.client_id == shooter)
            .unwrap();

        trace.push((sim.state.tick, bot.image.state));
    }
    let entered = |wanted: ImageStateName| {
        trace
            .iter()
            .find(|(_, state)| *state == wanted)
            .map(|(tick, _)| *tick)
    };

    assert_eq!(entered(ImageStateName::Fire), Some(released + 32));
    assert_eq!(entered(ImageStateName::Reload), Some(released + 32 + 7));
    assert_eq!(entered(ImageStateName::Ready), Some(released + 32 + 7 + 25));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// ADR 0011, "Tick": a call simulates tick `state.tick + 1` and refuses inputs for any other tick.
fn inputs_for_another_tick_are_refused() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let mut inputs = sim.inputs(&[]);

    inputs.tick = 5;
    let error = tick(&sim.content, &mut sim.state, &inputs).unwrap_err();

    assert_eq!(
        error,
        SimError::InputTick {
            expected: 1,
            got: 5
        }
    );
    assert_eq!(sim.state.tick, 0, "a refused tick changes nothing");
    let valid = sim.inputs(&[]);

    assert!(tick(&sim.content, &mut sim.state, &valid).is_ok());
    assert_eq!(tick_of(4000), 125);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Activate` lasts 0.6 s (`script:base/server/weapons/singlecannon.cs:261 "stateTimeoutValue[\"1\"] =
/// \"0.6\""`), `ceil(600 / 32) = 19` object ticks, counted from the first update of the match: a bot mounted
/// at the start is `Ready` in tick 19 and still `Activate` in tick 18.
fn a_bot_mounted_at_the_start_is_ready_after_nineteen_ticks() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to_tick(18);
    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.image.state == ImageStateName::Activate)
    );
    sim.run_to_tick(19);
    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.image.state == ImageStateName::Ready)
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Port rule (owner, 2026-11-30, `docs/specs/game/engine/camera-rigs.md#the-ready-stage`): `nextTurn` levels the
/// aim of the turn client's bots and leaves the other clients' aim alone.
fn next_turn_levels_the_turn_clients_aim() {
    let mut sim = Sim::new(&[1, 2], [7, 8]);

    sim.run_to(5000);
    for bot in &mut sim.state.bots {
        bot.pitch = 1.2;
        bot.eye_angles = Some([0.5, 1.0]);
    }
    let first = sim.turn_client();
    let mut ms = 5000;

    while sim.state.turn.turn_num == 1 {
        ms += TICK_MS;
        sim.run_to(ms);
    }
    let next = sim.turn_client();

    assert_ne!(next, first);
    for bot in &sim.state.bots {
        if bot.client_id == next {
            assert_eq!((bot.pitch, bot.eye_angles), (0.0, None));
        } else {
            assert_eq!(bot.pitch.to_bits(), 1.2_f32.to_bits());
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Changelog 1.11 line 384, "the shot must work with two seconds remaining": a charge held with the real
/// trigger input and released exactly 2000 ms before the clock would end the turn (`game.cs:234`: 4000, the 15000 clock
/// and 2000) still fires. `onStartFire` cancels the clock (`game.cs:367`..`:369`), `onFire` runs after `StartFire`'s
/// 1000 ms, and the real stepper launches a shell at the charged power, not a tap's.
fn charged_shot_released_two_seconds_before_expiry_still_fires() {
    use crate::flight::BallisticFlight;

    let expiry_ms = 4000 + 15_000 + 2000;
    let release_ms = expiry_ms - 2000;
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(6000);
    let shooter = sim.turn_client();

    // Hold from 17 s (a two second charge) up to the release tick at 19 s.
    while (sim.state.tick + 1) * TICK_MS < 17_000 {
        sim.step_with(&[], &BallisticFlight);
    }
    while (sim.state.tick + 1) * TICK_MS < release_ms {
        sim.step_with(&[shooter], &BallisticFlight);
    }
    assert_eq!(sim.state.turn.phase, TurnPhase::Active);
    assert_eq!(sim.state.schedules.end_turn, Some(expiry_ms));
    sim.step_with(&[], &BallisticFlight);
    let releasing = sim.entered(TurnPhase::Releasing);

    assert_eq!(releasing.len(), 1);
    assert!(releasing[0].at_ms >= release_ms && releasing[0].at_ms < release_ms + TICK_MS);
    assert_eq!(sim.state.turn.fire_client, Some(shooter));
    assert_eq!(
        sim.state.schedules.end_turn, None,
        "the shot cancelled the clock"
    );

    while sim.state.tick * TICK_MS < expiry_ms && sim.entered(TurnPhase::Flying).is_empty() {
        sim.step_with(&[], &BallisticFlight);
    }
    let fired = sim.game(|event| matches!(event, GameEvent::ShotFired { .. }).then_some(()));

    assert_eq!(fired.len(), 1);
    assert!(
        fired[0].0.at_ms < expiry_ms,
        "the shell left the barrel at {} ms",
        fired[0].0.at_ms
    );
    let shell = sim.state.projectiles.first().expect("a flying shell");
    let speed = shell.velocity.iter().map(|v| v * v).sum::<f32>().sqrt();

    // `muzzleVelocity 60` times the two seconds of charge, not a tap's near-zero power.
    assert!(
        speed > 30.0,
        "the shell has the charged launch velocity, got {speed}"
    );
    assert_eq!(
        sim.entered(TurnPhase::Ending).len(),
        0,
        "the turn is still waiting on the shell"
    );
}
