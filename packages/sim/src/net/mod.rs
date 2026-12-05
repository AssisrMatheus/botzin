//! Rollback netcode for rooms of two to ten peers (T-066; ADR 0006, ADR 0010, ADR 0011).
//!
//! - [`session`]: [`NetSession`], the rollback session: stamps local inputs, predicts the remote client's by
//!   repeating its last input, re-simulates when a late input differs, confirms ticks and hashes them.
//! - [`delay`]: the adaptive input-delay controller of ADR 0010.
//! - [`integrity`]: per-match Ed25519 seat keys, chunk signatures and the commit-reveal seed of ranked matches
//!   (T-526, ADR 0020 follow-ups E and F).
//! - [`replay`]: the recorder of confirmed inputs and chunk hashes, exported as `MessagePack` (T-134, ADR 0020).
//! - [`recovery`]: input-prefix receipts that keep a ranked match ranked through a seat's absence and return (T-555).
//! - [`message`]: the `MessagePack` envelope peers exchange; each frame in it is a `TickInputs` from
//!   `botzin-input-codec`.
//! - [`resume`]: the hand-over that lets a peer whose page reloaded resume a running match, and the departure a seat
//!   that leaves on purpose sends every other one.
//!
//! The session is pure Rust over plain data. It never reads a clock (the caller passes `now_ms`, used only by
//! the delay controller), never touches a socket (the shell moves the bytes, INV-STRUCTURE-005), and shares no
//! state with the simulation except [`botzin_game_schema::state::MatchState`].

pub mod delay;
pub mod error;
pub mod integrity;
pub mod message;
pub mod recovery;
pub mod replay;
pub mod resume;
pub mod session;
pub mod solo;

pub use error::NetError;
pub use session::{Env, NetSession, NetStats, Stall, StepOutcome};

#[cfg(test)]
mod correction_fixture_tests;
#[cfg(test)]
mod migration_tests;
#[cfg(test)]
mod recovery_tests;
#[cfg(test)]
mod replay_tests;
#[cfg(test)]
mod resume_tests;
#[cfg(test)]
mod sandbox_tests;
#[cfg(test)]
mod spectator_tests;
#[cfg(test)]
mod team_tests;
#[cfg(test)]
mod tests;
