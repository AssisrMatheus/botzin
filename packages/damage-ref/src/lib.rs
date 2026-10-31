//! Reference calculations for explosion damage in Botzin (T-038).
//!
//! The implementation lives in [`botzin_sim::damage_model`] (T-047): the simulation's damage code calls it,
//! so there is one implementation. This crate re-exports the module unchanged and keeps the recorded-hit
//! replay in `tests/golden.rs` as the oracle (`docs/research/physics.md`, "Explosion and damage").

pub use botzin_sim::damage_model::*;
