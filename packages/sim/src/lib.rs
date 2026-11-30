//! The MVP match simulation (T-045, ADR 0011): pure tick functions over content, state and inputs.
//!
//! Everything the match rules need is here, ported from the original's scripts with each rule's citation in
//! its doc comment: the tick loop ([`mod@tick`]), schedules and turn phases ([`turn`]), turn order and
//! `checkGameState` ([`score`]), respawn ([`respawn`]) and spawn choice ([`spawn`]), the weapon image state
//! machine ([`image`]), the armour step ([`damage`]), match start ([`setup`]) and the rollback helpers
//! ([`rollback`], [`hash`]).
//!
//! Two seams connect the rules to what flies and what is hit: [`world::WorldQuery`] (static geometry, T-048)
//! and [`projectile::ProjectileStep`], implemented by [`flight::BallisticFlight`] (T-047) over the pure
//! calculations of [`ballistics`] and [`damage_model`]. Randomness is counter-based ([`rng`]), time is
//! `tick × tickMs` in integer milliseconds, and nothing reads a clock or a global (INV-DATA-001, INV-NET-002).
//!
//! Unknowns are labelled `HYPOTHESIS` where they are used, each with the task that recovers it.

pub mod access;
pub mod action;
pub mod aim;
pub mod ballistics;
mod collide;
mod combat_feedback;
pub mod cpu;
pub mod damage;
pub mod damage_model;
pub mod debug_commands;
pub mod dmath;
mod engineering;
pub mod error;
pub mod events;
mod eye_rigs;
pub mod ffi;
pub mod field_items;
pub mod flight;
pub mod fluid_mask;
mod fmath;
pub mod frame;
mod guided_flight;
pub mod hash;
pub mod hazard;
pub mod image;
pub mod input_block;
mod input_legality;
pub mod interior_world;
pub mod lightning;
pub mod liquid;
mod muzzle_aim;
mod muzzle_g2;
mod muzzle_mounts;
mod muzzle_rig;
mod muzzle_root;
pub mod net;
pub mod player_move;
mod player_physics;
mod player_sweep;
pub mod players;
pub mod projectile;
pub mod render;
pub mod replicator;
pub mod report;
pub mod respawn;
pub mod rng;
pub mod rollback;
pub mod scenario;
pub mod score;
pub mod setup;
pub mod spawn;
pub mod state_copy;
pub mod statics_world;
pub mod terrain_world;
pub mod tick;
mod trace;
pub mod trajectory;
pub mod tray;
pub mod turn;
pub mod world;

pub use error::SimError;
pub use events::{TickEvent, TickEventKind};
pub use hash::state_hash;
pub use setup::{ClientSetup, MatchConfig, start_match, start_match_with};
pub use tick::{TickBuffers, tick, tick_with};

#[cfg(test)]
mod tests;

/// Player collision for projectile casts.
mod player_cast;
