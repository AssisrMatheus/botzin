//! The one error type of the simulation crate.

/// Why a simulation call failed. Every variant is a caller or data fault, never a game outcome: a match that
/// ends, a bot that dies or a shot that misses are state changes, not errors.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum SimError {
    /// The inputs are labelled with a tick other than the one being simulated.
    #[error("inputs are for tick {got} but tick {expected} is being simulated")]
    InputTick {
        /// The tick the call simulates (`state.tick + 1`).
        expected: u32,
        /// The tick the inputs carry.
        got: u32,
    },
    /// The state or setup names a map the content does not define.
    #[error("unknown map `{0}`")]
    UnknownMap(String),
    /// The state or setup names a bot definition the content does not define.
    #[error("unknown bot definition `{0}`")]
    UnknownBot(String),
    /// The state or setup names a weapon the content does not define.
    #[error("unknown weapon `{0}`")]
    UnknownWeapon(String),
    /// The setup's loadout names an item that is neither a weapon nor a drone of the content.
    #[error("unknown equipment `{0}`")]
    UnknownEquipment(String),
    /// The match setup breaks a lobby rule.
    #[error("invalid match setup: {0}")]
    Setup(&'static str),
    /// The setup asks for something the MVP does not simulate yet.
    #[error("unsupported in the MVP simulation: {0}")]
    Unsupported(&'static str),
    /// The state refers to an entity that does not exist.
    #[error("state refers to {kind} {id}, which does not exist")]
    Dangling {
        /// What kind of entity.
        kind: &'static str,
        /// Its id.
        id: u32,
    },
    /// The tick counter or a simulation time overflowed `u32`.
    #[error("simulation time overflowed")]
    TimeOverflow,
    /// Scheduled events kept scheduling each other inside one tick (a zero-delay loop in the content).
    #[error("more than {0} scheduled events ran in one tick")]
    EventStorm(u32),
    /// A rollback asked for a tick the snapshot ring no longer holds.
    #[error("the snapshot ring holds no state for tick {0}")]
    SnapshotMissing(u32),
    /// A rollback re-simulation produced a different state or different events than the first run.
    #[error("rollback check failed at tick {tick}: {what}")]
    Desync {
        /// The tick whose re-simulation disagreed.
        tick: u32,
        /// What disagreed.
        what: &'static str,
    },
}
