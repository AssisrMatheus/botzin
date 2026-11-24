//! MVP content, live state, per-tick input and render-snapshot types (ADR 0011, INV-DATA-001).
//!
//! The Rust types are the single source: `schema/*.schema.json` is generated from them and a test fails
//! when the committed files drift. `fixtures/` holds the MVP examples (map `world_1`, bot `Bot01Shape`,
//! weapons `SingleCannon` and `AssaultRifle`), and `mapping/game-rules.json` maps every citation of
//! `docs/research/game-rules.md` to a field of these documents ([`rule_map`]).

pub mod common;
pub mod content;
pub mod input;
pub mod player_rig;
pub mod rule_map;
pub mod schema;
pub mod snapshot;
pub mod state;
pub mod validate;

#[cfg(test)]
mod tests;
