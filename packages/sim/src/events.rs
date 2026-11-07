//! What a tick reports: phase transitions and the game events the renderer shows.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::TurnPhase;

/// One thing that happened during a tick, stamped with the exact simulation millisecond it was due.
#[derive(Clone, Debug, PartialEq)]
pub struct TickEvent {
    /// The simulation millisecond of the scheduled deadline (`schedule(...)` arithmetic of the scripts), or
    /// the tick's own time for effects that run inside the object tick (image states).
    pub at_ms: SimMs,
    /// The tick that ran it (the first tick whose time reaches `at_ms`).
    pub tick: u32,
    /// What happened.
    pub kind: TickEventKind,
}

/// The kinds of [`TickEvent`].
#[derive(Clone, Debug, PartialEq)]
pub enum TickEventKind {
    /// An input was outside the original Move lattice (ADR 0020, Decision 7 A).
    InputClamped {
        /// The client whose input was reduced.
        client_id: u8,
    },
    /// The turn phase changed (`research/game-rules.md`, "One turn as phases and transitions").
    Phase {
        /// The phase left.
        from: TurnPhase,
        /// The phase entered.
        to: TurnPhase,
    },
    /// An effect or message for the renderer (ADR 0011, Decision 3).
    Game(GameEvent),
    /// `endMission` ran: the old mission was torn down before the next MVP game.
    MissionEnded,
}
