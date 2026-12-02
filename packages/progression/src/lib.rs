//! Ranked points, credits, patente, level, room gate and ranking order (`ADR 0062`, `T-524`).
//!
//! The only place that computes them: the accounts worker, the validator Durable Object and the client import
//! this crate. Everything is a pure function of its arguments; it builds natively and for
//! `wasm32-unknown-unknown`, uses no I/O and no clock, and equal inputs give equal outputs on every platform.
//! spec: docs/adr/0062-ranked-points-and-progression.md

#![cfg_attr(not(test), no_std)]

extern crate alloc;

pub mod award;
pub mod standing;

pub use award::{
    Ineligible, MatchFacts, SeatAward, SeatFacts, award, decay_quarters, eligibility,
    gain_multiplier, kill_points, loss_multiplier,
};
pub use standing::{
    CpuDifficulty, MAX_PATENT, RankEntry, cpu_badge, level_for, next_patent, page_positions,
    patent, positions, rank_order, room_allowed,
};
