//! Lookups into [`MatchState`] by id, with no indexing.

use botzin_game_schema::state::{BotState, ClientState, MatchState};

/// The bot with entity id `id`.
#[must_use]
pub fn bot(state: &MatchState, id: u32) -> Option<&BotState> {
    state.bots.iter().find(|bot| bot.id == id)
}

/// The bot with entity id `id`, mutably.
pub fn bot_mut(state: &mut MatchState, id: u32) -> Option<&mut BotState> {
    state.bots.iter_mut().find(|bot| bot.id == id)
}

/// The client with id `id`.
#[must_use]
pub fn client(state: &MatchState, id: u8) -> Option<&ClientState> {
    state.clients.iter().find(|client| client.id == id)
}

/// The client with id `id`, mutably.
pub fn client_mut(state: &mut MatchState, id: u8) -> Option<&mut ClientState> {
    state.clients.iter_mut().find(|client| client.id == id)
}

/// The id of `$Game::TurnClient`: `turn.turnClient` indexes `playingOrder`.
#[must_use]
pub fn turn_client_id(state: &MatchState) -> Option<u8> {
    let index = usize::from(state.turn.turn_client?);

    state.playing_order.get(index).copied()
}

/// Allocates the next entity id; ids are never reused within a match.
pub fn alloc_entity_id(state: &mut MatchState) -> u32 {
    let id = state.next_entity_id;

    state.next_entity_id = id.wrapping_add(1);
    id
}

/// Converts whole milliseconds to seconds as `f32` (`ms / 1000`), exact for the small values the rules use.
#[must_use]
#[expect(
    clippy::cast_precision_loss,
    reason = "tick and weapon times are far below 2^24 ms, so the conversion is exact"
)]
pub const fn ms_to_seconds(ms: u32) -> f32 {
    ms as f32 / 1000.0
}
