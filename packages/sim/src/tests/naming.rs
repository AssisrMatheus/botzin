//! T-114: the shape name of every bot and the client name it comes from.
//!
//! Rule under test: `%player.setShapeName(%this.nameBase @ " (" @ %i + 1.0 @ ")")`
//! (`script:base/server/game.cs:719`) with `nameBase` from `GameConnection::setPlayerName`
//! (`script:base/server/clientConnection.cs:199`, `:215` to `:225`) and `%i` the first free slot of
//! `addPlayer` (`script:base/server/game.cs:657`).

use super::harness::{Sim, config, content, setups};
use crate::access::{bot, client};
use crate::error::SimError;
use crate::render::{View, render_snapshot};
use crate::respawn::{add_player, remove_player, shape_name};
use crate::setup::{DEFAULT_PLAYER_NAME, start_match_named, unique_player_name};
use crate::tick::Ctx;
use crate::world::MissionAreaWorld;

/// A running two-client match in which both clients hold a second bot (`addPlayer` called again, as it is when
/// `$Game::PlayersPerClient` is 2).
fn two_by_two() -> Sim {
    let mut sim = Sim::new(&[1, 2], [3, 4]);

    for id in [0_u8, 1] {
        let mut ctx = Ctx::new(&sim.content, &sim.world, 0);

        add_player(&mut sim.state, &mut ctx, 0, id).unwrap();
    }
    sim
}

/// The names of `client_id`'s live bots, in slot order of creation.
fn names_of(sim: &Sim, client_id: u8) -> Vec<String> {
    client(&sim.state, client_id)
        .unwrap()
        .bots
        .iter()
        .map(|id| bot(&sim.state, *id).unwrap().name.clone())
        .collect()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `isNameUnique` (`clientConnection.cs:228`) makes the second client's `Player` into `Player.1`, the third's into
/// `Player.2` (`:215` to `:223`); the first keeps `Player`.
fn client_names_are_unique() {
    let mut taken: Vec<String> = Vec::new();

    for _ in 0..3 {
        let name = unique_player_name(&taken, DEFAULT_PLAYER_NAME);

        taken.push(name);
    }
    assert_eq!(taken, ["Player", "Player.1", "Player.2"]);
    let sim = Sim::new(&[1, 2], [3, 4]);

    assert_eq!(client(&sim.state, 0).unwrap().name_base, "Player");
    assert_eq!(client(&sim.state, 1).unwrap().name_base, "Player.1");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Two clients with two bots each: every bot is named `nameBase (slot + 1)`, slot 0 first.
fn two_clients_two_bots_each_follow_the_rule() {
    let sim = two_by_two();

    assert_eq!(names_of(&sim, 0), ["Player (1)", "Player (2)"]);
    assert_eq!(names_of(&sim, 1), ["Player.1 (1)", "Player.1 (2)"]);
    for owner in &sim.state.clients {
        for (slot, id) in owner.bots.iter().enumerate() {
            assert_eq!(
                bot(&sim.state, *id).unwrap().name,
                shape_name(&owner.name_base, slot)
            );
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A freed slot is the next one taken (`for (%i...) if (!isObject(%this.players[%i]))`, `game.cs:657`): after the
/// first bot is parked, the bot added next is the parked one again and is named `Player (1)`.
fn a_freed_slot_is_reused() {
    let mut sim = two_by_two();
    let first = client(&sim.state, 0).unwrap().bots[0];
    let mut ctx = Ctx::new(&sim.content, &sim.world, 0);

    remove_player(&mut sim.state, &mut ctx, 0, first).unwrap();
    assert_eq!(names_of(&sim, 0), ["Player (2)"]);
    let mut ctx = Ctx::new(&sim.content, &sim.world, 0);

    add_player(&mut sim.state, &mut ctx, 0, 0).unwrap();
    assert_eq!(names_of(&sim, 0), ["Player (2)", "Player (1)"]);
    assert_eq!(client(&sim.state, 0).unwrap().bots[1], first);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The render snapshot carries each bot's name and an empty one for projectiles.
fn the_snapshot_carries_the_names() {
    let sim = two_by_two();
    let snapshot = render_snapshot(View {
        content: &sim.content,
        curr: &sim.state,
        prev: &sim.state,
        alpha: 0.0,
        events: Vec::new(),
    });
    let mut names: Vec<&str> = snapshot
        .entities
        .iter()
        .map(|entity| entity.name.as_str())
        .collect();

    names.sort_unstable();
    assert_eq!(
        names,
        ["Player (1)", "Player (2)", "Player.1 (1)", "Player.1 (2)"]
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-161: the snapshot's client lines carry what `PlayerListGui::update` reads (`script:base/client/ui/playerList.gui:105`
/// `%tag @ nameBase TAB score TAB numPlayers TAB order`): the name, `numPlayers` (2 bots each, 1 after a bot is
/// removed, `script:base/server/game.cs:768`), the place in `PlayingClients` and `isAdmin`.
fn the_snapshot_carries_the_player_list_values() {
    let mut sim = two_by_two();
    let view = |sim: &Sim| {
        render_snapshot(View {
            content: &sim.content,
            curr: &sim.state,
            prev: &sim.state,
            alpha: 0.0,
            events: Vec::new(),
        })
        .hud
        .clients
    };
    let before = view(&sim);

    assert_eq!(before.len(), 2);
    assert_eq!(before[0].name, "Player");
    assert_eq!(before[1].name, "Player.1");
    assert_eq!(
        before
            .iter()
            .map(|line| line.num_players)
            .collect::<Vec<_>>(),
        [2, 2]
    );
    assert!(before[0].is_admin && !before[1].is_admin);
    assert!(before.iter().all(|line| line.connected));
    let places: Vec<i32> = before.iter().map(|line| line.order).collect();
    let expected: Vec<i32> = [0_u8, 1]
        .iter()
        .map(|id| {
            i32::try_from(
                sim.state
                    .playing_order
                    .iter()
                    .position(|p| p == id)
                    .unwrap(),
            )
            .unwrap()
        })
        .collect();

    assert_eq!(places, expected);
    let victim = client(&sim.state, 0).unwrap().bots[0];
    let mut ctx = Ctx::new(&sim.content, &sim.world, 0);

    remove_player(&mut sim.state, &mut ctx, 0, victim).unwrap();
    let after = view(&sim);

    assert_eq!(
        after
            .iter()
            .map(|line| line.num_players)
            .collect::<Vec<_>>(),
        [1, 2]
    );
}

/// The client names of a match started with the room's `names`, or its refusal.
fn named(names: &[&str]) -> Result<Vec<String>, SimError> {
    let content = content();
    let config = config([3, 4]);
    let world = MissionAreaWorld::new(content.maps[&config.map_id].mission_area);
    let names: Vec<String> = names.iter().map(|name| (*name).to_owned()).collect();
    let (state, _) = start_match_named(&content, &world, &config, &setups(&[1, 2]), &names, None)?;

    Ok(state
        .clients
        .iter()
        .map(|owner| owner.name_base.clone())
        .collect())
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A room's nicknames stand in for each client's `$Pref::Player::Name` connect argument
/// (`script:base/main.cs:474`); the scoreboard and bot names follow them, and `isNameUnique` still suffixes a repeat
/// (`script:base/server/clientConnection.cs:215` to `:228`). No names keeps the offline `Player`, `Player.1`.
fn room_nicknames_name_the_clients() {
    assert_eq!(
        named(&["Guest-54529e", "Visitante-2cc232"]).unwrap(),
        ["Guest-54529e", "Visitante-2cc232"]
    );
    assert_eq!(named(&["Guest", "Guest"]).unwrap(), ["Guest", "Guest.1"]);
    assert_eq!(named(&[]).unwrap(), ["Player", "Player.1"]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Names that are not a room nickname are refused: one missing, blank, padded, too long or with a control character.
fn bad_room_nicknames_are_refused() {
    let long = "x".repeat(33);

    for names in [
        vec!["Guest"],
        vec!["Guest", ""],
        vec!["Guest", " Pad"],
        vec!["Guest", long.as_str()],
        vec!["Guest", "a\u{7}b"],
    ] {
        assert!(
            matches!(named(&names), Err(SimError::Setup(_))),
            "{names:?}"
        );
    }
    assert_eq!(
        named(&["Guest", &"é".repeat(32)]).unwrap()[1]
            .chars()
            .count(),
        32
    );
}
