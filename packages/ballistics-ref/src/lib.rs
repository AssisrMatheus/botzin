//! Evidence-based charge, launch and projectile flight (`bin:0x4d51f0`, `bin:0x4b5a90`).
//!
//! The implementation lives in [`botzin_sim::ballistics`] (T-047): the simulation's projectile stepper calls
//! it, so there is one implementation, and this crate cannot be a dependency of `botzin-sim` because it
//! depends on the sim for `WorldQuery`. It re-exports the module unchanged and keeps the golden replay in
//! `tests/golden.rs` as the oracle (`docs/research/physics.md`).

pub use botzin_sim::ballistics::*;
