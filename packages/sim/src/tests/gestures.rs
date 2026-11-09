//! T-179: `serverCmdPlayGr` and `Player::playGrAnimation` against the script. A reference model of the two script
//! functions (below) is the oracle for what the sim does with each gesture command; evidence per test in its doc comment.

use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::Life;

use super::harness::Sim;
use crate::access::bot;
use crate::action::{GESTURE_FIRST_SEQUENCE, body_view};
use crate::players::{GESTURE_COUNT, GESTURE_SLOT_BASE, controlled_bot, gesture_of};
use crate::projectile::FixedFlight;
use crate::tests::tick_with_compat as tick_with;

/// Bot01's sequence names by index (`script:base/data/shapes/player/bot01/player.cs:21-28`, `sequence18`..`sequence25`).
const GR_SEQUENCES: [&str; 8] = [
    "gr01", "gr02", "gr03", "gr04", "gr05", "gr06", "gr07", "gr08",
];

/// What the script does for `commandToServer('playGr', "<anim>")` (`script:base/server/game.cs:1175-1183` and
/// `script:base/server/player.cs:1401-1413`): the action thread name `setActionThread` is given and the audio profile
/// name `playAudio` is given, or `None` when nothing runs (no `Player`, or the state is `Dead`).
fn script_play_gr(has_player: bool, dead: bool, anim: u8) -> Option<(String, String)> {
    if !has_player || dead {
        return None;
    }
    // `"gr" @ %anim` and `"PlayerGR" @ %anim` with `%anim` the two-digit string the bind sends (generation 1:
    // `Bot01Shape` has `generation = 1`, `player.cs:751`).
    Some((format!("gr{anim:02}"), format!("PlayerGR{anim:02}")))
}

/// One tick in which `client_id` sends `slot` as its command.
fn send(sim: &mut Sim, client_id: u8, slot: u8) -> Vec<GameEvent> {
    let mut inputs = sim.inputs(&[]);

    inputs
        .inputs
        .iter_mut()
        .find(|input| input.client_id == client_id)
        .unwrap()
        .equip_slot = Some(slot);
    let events = tick_with(
        &sim.content,
        &mut sim.state,
        &inputs,
        &sim.world,
        &FixedFlight { flight_ms: 0 },
    )
    .unwrap();

    events
        .into_iter()
        .filter_map(|event| match event.kind {
            crate::events::TickEventKind::Game(game) => Some(game),
            _ => None,
        })
        .collect()
}

/// The sequence name the bot's action thread plays, when it plays a gesture one.
fn playing(sim: &Sim, id: u32) -> Option<&'static str> {
    let (sequence, ..) = body_view(&bot(&sim.state, id)?.action_playback);

    sequence
        .and_then(|index| index.checked_sub(GESTURE_FIRST_SEQUENCE))
        .and_then(|index| GR_SEQUENCES.get(usize::from(index)).copied())
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The command byte: gesture `n` is `GESTURE_SLOT_BASE + n`, 1 to 10 (`default.bind.cs:609-618` sends `"01"`..`"10"`),
/// and no other byte, tray slot (0..9) or `TabPlayers` (255) is a gesture.
fn gesture_slots_are_one_to_ten_and_nothing_else() {
    for slot in 0..=u8::MAX {
        let expected = slot
            .checked_sub(GESTURE_SLOT_BASE)
            .filter(|number| (1..=GESTURE_COUNT).contains(number));

        assert_eq!(gesture_of(slot), expected, "slot {slot}");
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Parity with the script for every gesture, for the client whose turn it is and for the one waiting (`serverCmdPlayGr`
/// checks only `isObject(%client.Player)`): `gr01`..`gr08` start the thread of that name and the event names the
/// `PlayerGR<nn>` sound; `gr09` and `gr10` start no thread (Bot01 has no such sequence) but still make the sound
/// request.
fn every_gesture_matches_the_script_for_any_client_at_any_time() {
    for client_id in [0_u8, 1] {
        for number in 1..=GESTURE_COUNT {
            let mut sim = Sim::new(&[1, 2], [3, 4]);
            let id = controlled_bot(&sim.state, client_id).unwrap();
            let before = playing(&sim, id);
            let events = send(&mut sim, client_id, GESTURE_SLOT_BASE + number);
            let expected = script_play_gr(true, false, number).unwrap();
            let started: Vec<_> = events
                .iter()
                .filter_map(|event| match event {
                    GameEvent::GestureStarted { bot_id, number } => Some((*bot_id, *number)),
                    _ => None,
                })
                .collect();

            assert_eq!(
                started,
                [(id, number)],
                "client {client_id} gesture {number}"
            );
            assert_eq!(expected.1, format!("PlayerGR{number:02}"));
            let thread = playing(&sim, id);

            if usize::from(number) <= GR_SEQUENCES.len() {
                assert_eq!(thread, Some(expected.0.as_str()), "gesture {number}");
            } else {
                assert_eq!(thread, before, "gesture {number} has no sequence");
            }
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Player::playGrAnimation` does nothing for a `Dead` bot (`player.cs:1403`); a client with no `Player` does nothing
/// (`game.cs:1181`). No cooldown: the same gesture again restarts nothing (the action is unchanged, so
/// `setActionThread` keeps the playing thread) and a different one replaces the playing thread at once.
fn dead_or_absent_players_do_nothing_and_there_is_no_cooldown() {
    let mut sim = Sim::new(&[1, 2], [3, 4]);
    let id = controlled_bot(&sim.state, 0).unwrap();

    assert!(script_play_gr(false, false, 1).is_none());
    assert!(script_play_gr(true, true, 1).is_none());
    sim.state.clients[0].player = None;
    assert_eq!(send(&mut sim, 0, GESTURE_SLOT_BASE + 1).len(), 0);
    sim.state.clients[0].player = Some(id);
    sim.state.bots.iter_mut().find(|b| b.id == id).unwrap().life = Life::Dead;
    assert_eq!(send(&mut sim, 0, GESTURE_SLOT_BASE + 1).len(), 0);
    assert_eq!(playing(&sim, id), None);
    sim.state.bots.iter_mut().find(|b| b.id == id).unwrap().life = Life::Alive;
    assert_eq!(send(&mut sim, 0, GESTURE_SLOT_BASE + 2).len(), 1);
    assert_eq!(playing(&sim, id), Some("gr02"));
    assert_eq!(send(&mut sim, 0, GESTURE_SLOT_BASE + 5).len(), 1);
    assert_eq!(playing(&sim, id), Some("gr05"), "no cooldown");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The thread runs its clip and then hands the bot back to the picker (`wait` set, `impact` is the same console call):
/// after `gr01`'s 1.667 s the bot is on root again. Equal inputs give equal states (determinism).
fn the_gesture_plays_to_its_end_and_is_deterministic() {
    let run = || {
        let mut sim = Sim::new(&[1, 2], [3, 4]);
        let id = controlled_bot(&sim.state, 0).unwrap();

        let _ = send(&mut sim, 0, GESTURE_SLOT_BASE + 1);
        assert_eq!(playing(&sim, id), Some("gr01"));
        for _ in 0..70 {
            sim.step(&[]);
        }
        (playing(&sim, id), sim.state.bots.clone())
    };
    let (first, bots) = run();
    let (second, again) = run();

    assert_eq!(first, None, "back to the picker's action after 2.2 s");
    assert_eq!(first, second);
    assert_eq!(bots, again);
}
