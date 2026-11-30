//! Intentions across turns (owner, 2026-11-30): forming a seat's [`CpuIntention`], reading the present for it, and
//! comparing the two under a per-kind tolerance ([`compare`]: continue, adapt or drop).
//!
//! The tree decides what to do with the verdict; these helpers only measure. Every comparison is a tolerance, never an
//! exact match, and reads only the match state, so it follows the determinism rules like the rest of the CPU.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{
    CpuDifficulty, CpuIntention, CpuIntentionKind, CpuIntentionRecord, CpuSubject, Life, MatchState,
};

use crate::access::bot;

/// What to do with an intention after re-checking it.
// spec: docs/specs/game/cpu-players.md#intentions-across-turns
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// The world is as recorded: carry on (and refresh the record).
    Continue,
    /// The world moved a little: keep the goal, re-plan the steps.
    Adapt,
    /// The subject or the carrier is gone, moved too far, or the intention is too old: decide from scratch.
    Drop,
}

/// How far the world may move before an intention adapts or drops, and how long it may last.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tolerance {
    /// Largest movement (subject or carrier) that still continues, world units.
    pub hold: f32,
    /// Largest movement that adapts; beyond it the intention drops.
    pub adapt: f32,
    /// Turns of the seat after the forming turn the intention may last (`$Game::TurnNum` steps).
    pub max_turns: u32,
}

/// The tolerance of `kind` at `difficulty`: lower difficulties re-check more loosely and hold on longer (spec,
/// "Giving up"). Lever-tunable values, written back here.
// spec: docs/specs/game/cpu-players.md#intentions-across-turns
#[must_use]
pub const fn tolerance(kind: CpuIntentionKind, difficulty: CpuDifficulty) -> Tolerance {
    let (hold, adapt, max_turns) = match kind {
        CpuIntentionKind::ReachItem => (1.0, 6.0, 8),
        CpuIntentionKind::ReachPoint => (2.0, 10.0, 6),
        CpuIntentionKind::CloseOnEnemy => (4.0, 20.0, 6),
        CpuIntentionKind::PushEnemy => (3.0, 15.0, 10),
    };
    let looseness = match difficulty {
        CpuDifficulty::Novice => 2.0,
        CpuDifficulty::Advanced => 1.5,
        CpuDifficulty::Pro => 1.0,
    };
    let extra_turns = match difficulty {
        CpuDifficulty::Novice => 8,
        CpuDifficulty::Advanced => 4,
        CpuDifficulty::Pro => 0,
    };

    Tolerance {
        hold: hold * looseness,
        adapt: adapt * looseness,
        max_turns: max_turns + extra_turns,
    }
}

/// The present position and hit points of `subject`, or `None` when it is gone (a bot that is not alive, an item
/// taken or deleted).
#[must_use]
pub fn subject_now(
    content: &ContentPack,
    state: &MatchState,
    subject: CpuSubject,
) -> Option<(Vec3, f32)> {
    match subject {
        CpuSubject::Bot { id } => {
            let found = bot(state, id).filter(|found| found.life == Life::Alive)?;
            let max = content
                .bots
                .get(&found.def_id)
                .map_or(0.0, |def| def.max_damage);

            Some((found.position, (max - found.damage).max(0.0)))
        }
        CpuSubject::Item { id } => state
            .items
            .iter()
            .find(|item| item.id == id && !item.picked && item.delete_at_ms.is_none())
            .map(|item| (item.position, 0.0)),
        CpuSubject::Point { position } => Some((position, 0.0)),
    }
}

/// The record of `subject` and `carrier` as they are now, or `None` when either is gone.
#[must_use]
pub fn record_now(
    content: &ContentPack,
    state: &MatchState,
    subject: CpuSubject,
    carrier: u32,
) -> Option<CpuIntentionRecord> {
    let (subject_position, subject_health) = subject_now(content, state, subject)?;
    let carrier = bot(state, carrier).filter(|found| found.life == Life::Alive)?;

    Some(CpuIntentionRecord {
        subject_position,
        subject_health,
        carrier_position: carrier.position,
    })
}

/// A new intention of `kind` about `subject`, carried by `carrier`, formed at `tick` in turn `turn`; `None` when the
/// subject or the carrier is gone.
#[must_use]
pub fn form(
    content: &ContentPack,
    state: &MatchState,
    kind: CpuIntentionKind,
    subject: CpuSubject,
    carrier: u32,
    tick: u32,
) -> Option<CpuIntention> {
    Some(CpuIntention {
        kind,
        subject,
        carrier,
        formed_tick: tick,
        formed_turn: state.turn.turn_num,
        record: record_now(content, state, subject, carrier)?,
    })
}

/// `intention` with its record refreshed to the present; `None` when its subject or carrier is gone.
#[must_use]
pub fn refresh(
    content: &ContentPack,
    state: &MatchState,
    intention: CpuIntention,
) -> Option<CpuIntention> {
    Some(CpuIntention {
        record: record_now(content, state, intention.subject, intention.carrier)?,
        ..intention
    })
}

/// The straight-line distance between two points.
fn distance(a: Vec3, b: Vec3) -> f32 {
    crate::fmath::length(crate::fmath::sub(a, b))
}

/// Compares `intention`'s record with the present under its kind's tolerance at `difficulty`: [`Verdict::Drop`] when the
/// subject or the carrier is gone or the intention outlived its turns, [`Verdict::Continue`] when neither moved more than
/// the hold distance, [`Verdict::Adapt`] up to the adapt distance, else [`Verdict::Drop`].
// spec: docs/specs/game/cpu-players.md#intentions-across-turns
#[must_use]
pub fn compare(
    content: &ContentPack,
    state: &MatchState,
    intention: &CpuIntention,
    difficulty: CpuDifficulty,
) -> Verdict {
    let limits = tolerance(intention.kind, difficulty);

    if state.turn.turn_num.saturating_sub(intention.formed_turn) > limits.max_turns {
        return Verdict::Drop;
    }
    let Some(now) = record_now(content, state, intention.subject, intention.carrier) else {
        return Verdict::Drop;
    };
    let moved = distance(now.subject_position, intention.record.subject_position).max(distance(
        now.carrier_position,
        intention.record.carrier_position,
    ));

    if moved <= limits.hold {
        Verdict::Continue
    } else if moved <= limits.adapt {
        Verdict::Adapt
    } else {
        Verdict::Drop
    }
}
