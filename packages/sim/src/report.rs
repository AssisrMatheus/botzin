//! The end-of-match report per client: what the original sent its master server for points (`MASERequestScore`,
//! `script:base/server/game.cs:1341-1410`), read from a final state. ADR 0062 (Decision 2) computes ranked points
//! from these values, taken only from the validator's re-simulation (INV-NET-006).
//!
//! Per client the original packs `guid`, `numKills`, `numPlayers` and whether it is a dropped client
//! (`%i >= %count1`: it sits in `DroppedClients`, not `PlayingClients`), and files it under the winners when
//! `%client.team == $Game::WinnerTeam` (`game.cs:1385-1395`).

use botzin_game_schema::state::MatchState;

use crate::cpu::is_cpu;
use crate::engineering::num_players;

/// One client's end-of-match values.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ClientReport {
    /// Client id.
    pub client: u8,
    /// Team (1 or 2).
    pub team: u8,
    /// A CPU seat (ADR 0061): it has no account and earns nothing.
    pub cpu: bool,
    /// Enemy bots killed (`numKills`; team and self kills add nothing, `game.cs:953-982`).
    pub kills: u32,
    /// Own bots alive (`numPlayers`, decoys excluded, `game.cs:727`).
    pub alive: u32,
    /// The client left before the end (`DroppedClients`; the sim marks it not connected).
    pub dropped: bool,
    /// Its team is the winning team (`%client.team == $Game::WinnerTeam`).
    pub won: bool,
}

/// The report of every client of `state`, in ascending client id.
// ADR 0062
#[must_use]
pub fn end_report(state: &MatchState) -> Vec<ClientReport> {
    let mut reports: Vec<ClientReport> = state
        .clients
        .iter()
        .map(|client| ClientReport {
            client: client.id,
            team: client.team,
            cpu: is_cpu(state, client.id),
            kills: client.kills,
            alive: u32::try_from(num_players(state, client)).unwrap_or(u32::MAX),
            dropped: !client.connected,
            won: state.winner_team == Some(client.team),
        })
        .collect();

    reports.sort_by_key(|report| report.client);
    reports
}
