//! The room a match is played in (`$Server::MissionType`, T-156): the trajectory-aid ceiling each client gets and the
//! content generation the room offers.
//!
//! The original has no "room" setting in the match: the main menu opens the server list with level 1, 2 or 3
//! (`script:base/client/ui/mainMenuGui.gui:30,47,64`), the host's `$Server::MissionType` is that level
//! (`script:base/main.cs:436-438`), and two server rules read it, both ported here:
//!
//! - `baseOnMissionLoaded` (`script:base/server/game.cs:414-432`) gives every client `traj = baseTraj + (IQMod - 1)`,
//!   raised to `baseTraj` when below it and capped at 1, and sends it once as `SetMaxTrajectory`
//!   (`script:base/client/game.cs:61-74` stores it in `TrajectoryHud.maxpercent`);
//! - `createServer` (`script:base/server/server.cs:27-35`) sets `$Server::Generation`: 1 for types 1 to 3, 2 for the
//!   G2 room 888 (`$G2_MissionType`, `script:base/main.cs:5`), 0 otherwise. A client's items and bots of another
//!   generation are dropped when the profile is read (`script:base/server/clientConnection.cs:116`), and the lobby
//!   offers only missions of the generation (`script:base/server/gamelobby.cs:5-9`, `:92`).
//!
//! Nothing else in the match reads the room (`docs/research/difficulty-rooms.md`, "What each room does NOT change").

use botzin_game_schema::content::{AimRules, ContentPack};
use botzin_game_schema::state::MatchState;

use crate::access::client;

/// The three G1 difficulty rooms and the G2 room (`mainMenuGui.gui:30,47,64`, base/main.cs:5).
#[must_use]
pub const fn is_room(mission_type: u16) -> bool {
    matches!(mission_type, 1..=3 | 888)
}

/// `baseTraj` of a mission type (`script:base/server/game.cs:411-416`): 1.0, 0.5 and 0.0 for types 1 to 3 (the
/// content's `baseTrajectoryByMissionType`, index `type - 1`) and 0 for any other value, including the menu's
/// `"Any"` (`script:base/main.cs:319`).
#[must_use]
pub fn base_trajectory(aim: &AimRules, mission_type: u16) -> f64 {
    if !is_room(mission_type) {
        return 0.0;
    }

    aim.base_trajectory_by_mission_type
        .get(usize::from(mission_type) - 1)
        .copied()
        .map_or(0.0, f64::from)
}

/// `$Server::Generation` (`script:base/server/server.cs:27-35`): 1 for the three rooms, 0 (everything allowed)
/// for any other type. The G2 room, `$G2_MissionType` 888 (`script:base/main.cs:5`), gives 2 in the original; it uses G2 bots and equipment.
#[must_use]
pub const fn server_generation(mission_type: u16) -> u8 {
    match mission_type {
        1..=3 => 1,
        888 => 2,
        _ => 0,
    }
}

/// `IQMod` of `client_id`: the client's own IQ over `statScale` (formula `script:base/server/clientConnection.cs:196
/// "%client.IQMod = %client.IQ / 100.0"`). The IQ is the player's allocation alone, with no bot term (owner,
/// 2026-11-28; the original added the bot's, `:192`). A client that is not there gives the identity, 1.
// spec: docs/specs/game/player-attributes.md#budget
fn iq_modifier(content: &ContentPack, state: &MatchState, client_id: u8) -> f64 {
    let Some(owner) = client(state, client_id) else {
        return 1.0;
    };

    f64::from(owner.base_attributes.iq) / f64::from(content.ruleset.stat_scale)
}

/// The trajectory-aid ceiling `SetMaxTrajectory` sends `client_id` (`script:base/server/game.cs:425-432`), in script
/// doubles: `base + (IQMod - 1)`, raised to `base` when below and capped at 1.
#[must_use]
pub fn max_trajectory(content: &ContentPack, state: &MatchState, client_id: u8) -> f64 {
    let base = base_trajectory(&content.ruleset.aim, state.settings.mission_type);
    let mut traj = base + (iq_modifier(content, state, client_id) - 1.0);

    if traj < base {
        traj = base;
    }
    if traj > 1.0 {
        traj = 1.0;
    }
    traj
}
