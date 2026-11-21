//! Which of a client's bots it controls: `GameConnection::tabPlayers` and its network command
//! (`script:base/server/game.cs:984 "function GameConnection::tabPlayers"`, `:1200 "function serverCmdTabPlayers"`).
//! T-144, rows 9, 10 and 15 of `docs/research/match-rules.md`.

use botzin_game_schema::state::{ImageStateName, MatchState, TurnPhase};

use crate::access::{bot, client, client_mut, turn_client_id};

/// The most bots one client holds (`$Game::MaxPlayersPerClient = 10`, `script:base/server/game.cs:1 "MaxPlayersPerClient"`).
pub(crate) const MAX_PLAYERS_PER_CLIENT: usize = 10;

/// The `equip_slot` value that stands for the `TabPlayers` command instead of an `EquipItem` slot. The original sends
/// two separate network commands (`script:base/client/default.bind.cs:58 "commandToServer('TabPlayers')"` and
/// `script:base/client/inventory.cs:3 "commandToServer('EquipItem', %num)"`); the input wire carries one command byte
/// per tick, and the tray has ten slots at most (`maxTray`), so 255 is never a tray slot.
pub const TAB_PLAYERS_SLOT: u8 = u8::MAX;

/// The first `equip_slot` value that stands for `serverCmdPlayGr` instead of an `EquipItem` slot: gesture `n` (1 to
/// [`GESTURE_COUNT`]) travels as `GESTURE_SLOT_BASE + n`. The original sends it as a separate network command
/// (`script:base/client/default.bind.cs:609-618 "commandToServer('playGr',\"01\")"`, `ctrl 1`..`ctrl 0`); the input wire
/// carries one command byte per tick, like [`TAB_PLAYERS_SLOT`], so a tray slot (0..9) and a gesture never share a tick.
/// The range 235..=244 stays clear of the tray, of [`TAB_PLAYERS_SLOT`] and of 254, which tests use as an out-of-range tray slot (T-179).
pub const GESTURE_SLOT_BASE: u8 = 234;

/// How many gestures the binds send: `ctrl 1`..`ctrl 0` is 1 to 10 (`default.bind.cs:609-618`).
pub const GESTURE_COUNT: u8 = 10;

/// The gesture number an `equip_slot` stands for, or `None` for any other value.
#[must_use]
pub const fn gesture_of(slot: u8) -> Option<u8> {
    if slot > GESTURE_SLOT_BASE && slot <= GESTURE_SLOT_BASE + GESTURE_COUNT {
        Some(slot - GESTURE_SLOT_BASE)
    } else {
        None
    }
}

/// `%client.Player`: the bot `client_id` controls, which can name a parked bot (see [`tab_players`]).
#[must_use]
pub fn controlled_bot(state: &MatchState, client_id: u8) -> Option<u32> {
    client(state, client_id)?.player
}

/// The Player control object assigned by `nextTurn` until `processStageEnd`, including a verdict that leaves it
/// assigned (`script:base/server/game.cs:227-228,340-354,1300-1312`).
#[must_use]
pub fn player_control_object(state: &MatchState, client_id: u8) -> Option<u32> {
    let controlling_client = match state.turn.phase {
        TurnPhase::Starting | TurnPhase::Active => turn_client_id(state),
        TurnPhase::Over => state.turn.verdict_player_client,
        _ => None,
    };
    if controlling_client != Some(client_id) {
        return None;
    }
    controlled_bot(state, client_id)
}

/// `GameConnection::tabPlayers`: moves `client.Player` to the next filled slot, wrapping past the last of the ten.
/// Returns whether it moved. It refuses with no bots (`:987 "numPlayers == 0.0"`), while this client is the one
/// firing (`:991 "$Game::FireClient == %this"`) and while `Player`'s image is in state `Power`
/// (`:996 "getImageState(\"0\") $= \"Power\""`), and it visits every slot at most once
/// (`:998 "$Game::MaxPlayersPerClient"`). A dead bot still holds its slot until `removePlayer`, so it can be chosen.
///
/// `switchControl` / `controlPlayer()` (`:1007`..`:1011`) move the control object and re-focus spectators only
/// when the client was controlling its Player. Otherwise the existing orbit target stays in place.
pub fn tab_players(state: &mut MatchState, client_id: u8) -> bool {
    let Some(owner) = client(state, client_id) else {
        return false;
    };

    if crate::engineering::num_players(state, owner) == 0
        || state.turn.fire_client == Some(client_id)
    {
        return false;
    }
    let charging = owner
        .player
        .and_then(|id| bot(state, id))
        .is_some_and(|player| {
            player.mounted_weapon.is_some() && player.image.state == ImageStateName::Power
        });

    if charging {
        return false;
    }
    let previous = owner.player;
    let mut number = usize::from(owner.player_num);

    for _ in 0..MAX_PLAYERS_PER_CLIENT {
        number += 1;
        if number >= MAX_PLAYERS_PER_CLIENT {
            number = 0;
        }
        let found = owner
            .bots
            .iter()
            .filter_map(|id| bot(state, *id))
            .find(|live| usize::from(live.slot) == number)
            .map(|live| live.id);

        if let Some(id) = found {
            if turn_client_id(state) == Some(client_id)
                && state.turn.phase != TurnPhase::Pending
                && player_control_object(state, client_id).is_none()
                && previous != Some(id)
            {
                state.turn.spectated_bot = state.turn.spectated_bot.or(previous);
            }
            if let Some(target) = client_mut(state, client_id) {
                target.player = Some(id);
                target.player_num = u8::try_from(number).unwrap_or(0);
            }
            return true;
        }
    }
    false
}
