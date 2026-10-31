//! The failures of the rollback session.

use crate::error::SimError;

/// Why a session call failed. A stall is not an error (it is [`super::StepOutcome::Stalled`]).
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum NetError {
    /// A peer's message did not parse or broke the schema; it is dropped and the match goes on.
    #[error("rejected network message: {0}")]
    Message(&'static str),
    /// The match setup cannot run a session (two clients, one of them local).
    #[error("cannot start a rollback session: {0}")]
    Setup(&'static str),
    /// The simulation failed while stepping or re-simulating.
    #[error(transparent)]
    Sim(#[from] SimError),
}
