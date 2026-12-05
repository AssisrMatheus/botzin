//! The rules that keep a ranked replay valid through a seat's absence and return (T-555; contract
//! `docs/research/replay-format.md#ranked-recovery-t-555`). A seat whose `recovery` list is empty keeps the format 4 rules;
//! for a seat that was absent:
//!
//! 1. its signing epochs are well formed ([`shape`]);
//! 2. each epoch's key is the header key (epoch 0) or the one the directory attests for the return before it, valid
//!    and no other seat's ([`check`]);
//! 3. each gap between epochs (and after the last one) is an absence the directory attests, with the same first tick
//!    and, when the seat came back, the same last tick, and lasts at most the grace ([`check`]);
//! 4. every input inside a gap is exactly neutral ([`check`]);
//! 5. each epoch carries the seat's receipt at its last tick ([`check`]), which verifies against the inputs of that
//!    epoch ([`receipt_verifies`], during the re-simulation);
//! 6. its chunk signatures may stop from [`DEPARTURE_GRACE`] before its first absence ([`excused_from`]).

use botzin_sim::net::integrity::{key_is_valid, receipt_message, verify};
use botzin_sim::net::recovery::{DEPARTURE_GRACE, max_absence_ticks};
use botzin_sim::net::replay::neutral;

use crate::evidence::Evidence;
use crate::replay::{Replay, Segment};
use crate::verdict::{Reason, Verdict};

/// A verdict that fails at `tick`.
const fn invalid(tick: u32, reason: Reason) -> Verdict {
    Verdict::Invalid { tick, reason }
}

/// The last tick of client `client`'s seat: its departure's `last`, else the replay's end.
#[must_use]
pub fn seat_end(replay: &Replay, client: u8) -> u32 {
    replay
        .departures
        .iter()
        .find(|(id, _)| *id == client)
        .map_or(replay.end_tick, |(_, last)| (*last).min(replay.end_tick))
}

/// One absence of a seat: `from ..= to`, and whether it runs to the seat's end (the seat did not come back).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Gap {
    /// The first neutral tick.
    pub from: u32,
    /// The last neutral tick.
    pub to: u32,
    /// Whether no epoch follows it.
    pub trailing: bool,
}

/// The gaps of `segments` (well formed, [`shape`]) for a seat ending at `end`.
pub fn gaps(segments: &[Segment], end: u32) -> impl Iterator<Item = Gap> + '_ {
    let between = segments.windows(2).filter_map(|pair| match pair {
        [before, after] => Some(Gap {
            from: before.end + 1,
            to: after.start - 1,
            trailing: false,
        }),
        _ => None,
    });
    let trailing = segments
        .last()
        .filter(|last| last.end < end)
        .map(|last| Gap {
            from: last.end + 1,
            to: end,
            trailing: true,
        });

    between.chain(trailing)
}

/// Rule 1: every recovery list is well formed (epochs 0, 1, 2 ... from tick 1, each `start <= end`, at least one tick
/// between epochs, the last ending by the seat's end) and names at least one absence.
///
/// # Errors
///
/// [`Reason::Malformed`].
pub fn shape(replay: &Replay) -> Result<(), Reason> {
    for (segments, client) in replay.recovery.iter().zip(replay.clients) {
        let Some(first) = segments.first() else {
            continue;
        };
        let end = seat_end(replay, client);

        if first.epoch != 0 || first.start != 1 {
            return Err(Reason::Malformed(
                "recovery does not start with epoch 0 at tick 1",
            ));
        }
        for (index, segment) in segments.iter().enumerate() {
            if u32::try_from(index).ok() != Some(segment.epoch) || segment.start > segment.end {
                return Err(Reason::Malformed("recovery epochs are not consecutive"));
            }
        }
        if segments.windows(2).any(
            |pair| matches!(pair, [before, after] if after.start < before.end.saturating_add(2)),
        ) {
            return Err(Reason::Malformed(
                "recovery epochs leave no absence between them",
            ));
        }
        if segments.last().is_some_and(|last| last.end > end) {
            return Err(Reason::Malformed("recovery epoch ends after its seat"));
        }
        if gaps(segments, end).next().is_none() {
            return Err(Reason::Malformed("recovery names no absence"));
        }
    }
    Ok(())
}

/// Rule 6: the first checkpoint tick from which client `client`'s chunk signatures may be missing because of an
/// absence ([`DEPARTURE_GRACE`] before its first gap), when it had one.
#[must_use]
pub fn excused_from(replay: &Replay, client: u8) -> Option<u32> {
    let index = replay.clients.iter().position(|id| *id == client)?;
    let segments = replay.recovery.get(index)?;
    let gap = gaps(segments, seat_end(replay, client)).next()?;

    Some(gap.from.saturating_sub(DEPARTURE_GRACE))
}

/// The input client `client` has at `tick` from its runs (neutral before the first), and the index of its run.
fn input_at(
    replay: &Replay,
    index: usize,
    tick: u32,
) -> (botzin_game_schema::input::ClientInput, usize) {
    let runs = replay.runs.get(index).map_or(&[][..], Vec::as_slice);
    let next = runs.partition_point(|run| run.tick <= tick);
    let client = replay.clients.get(index).copied().unwrap_or(0);
    let input = next
        .checked_sub(1)
        .and_then(|last| runs.get(last))
        .map_or_else(|| neutral(client), |run| run.input);

    (input, next)
}

/// Rule 4: the first tick of `gap` whose input is not exactly neutral.
fn first_active(replay: &Replay, index: usize, gap: Gap) -> Option<u32> {
    let client = replay.clients.get(index).copied().unwrap_or(0);
    let (input, next) = input_at(replay, index, gap.from);

    if input != neutral(client) {
        return Some(gap.from);
    }
    replay
        .runs
        .get(index)?
        .get(next..)?
        .iter()
        .take_while(|run| run.tick <= gap.to)
        .find(|run| run.input != neutral(client))
        .map(|run| run.tick)
}

/// Rules 2 to 5 (receipt presence) and the evidence's match id, before the re-simulation: the first failure, at its
/// tick. `evidence` is the directory's; without it, any absence is unattested.
///
/// # Errors
///
/// The invalid [`Verdict`].
// spec: docs/specs/networking/match-validator.md#absence-and-recovery
// INV-NET-007
pub fn check(
    replay: &Replay,
    match_id: &[u8; 32],
    evidence: Option<&Evidence>,
) -> Result<(), Verdict> {
    if evidence.is_some_and(|evidence| evidence.match_id != *match_id) {
        return Err(invalid(0, Reason::EvidenceMismatch));
    }
    let tick_limit = max_absence_ticks(replay.tick_ms);

    for (index, (segments, client)) in replay.recovery.iter().zip(replay.clients).enumerate() {
        let Some(header_key) = replay.seats.get(index).map(|seat| seat.key) else {
            continue;
        };
        let other_keys = || {
            replay
                .seats
                .iter()
                .enumerate()
                .filter(move |(at, _)| *at != index)
                .map(|(_, seat)| seat.key)
                .chain(
                    replay
                        .recovery
                        .iter()
                        .enumerate()
                        .filter(move |(at, _)| *at != index)
                        .flat_map(|(_, list)| list.iter().map(|segment| segment.key)),
                )
        };
        let end = seat_end(replay, client);
        let mut next_key = header_key;
        let mut gaps = gaps(segments, end);

        for segment in segments {
            // Rule 2: the key of this epoch.
            if segment.key != next_key
                || !key_is_valid(&segment.key)
                || other_keys().any(|key| key == segment.key)
            {
                return Err(invalid(segment.start, Reason::EpochKey { client }));
            }
            // Rule 5: the receipt at the epoch's last tick (verified during the re-simulation).
            if segment.receipt.is_none() {
                return Err(invalid(segment.end, Reason::MissingReceipt { client }));
            }
            let Some(gap) = gaps.next() else {
                break;
            };
            // Rule 3: the directory attests the absence, and it is within the grace.
            let attested = evidence
                .and_then(|evidence| evidence.absence(client, gap.from))
                .filter(|absence| {
                    if gap.trailing {
                        absence.to.is_none_or(|to| to >= gap.to)
                    } else {
                        absence.to == Some(gap.to)
                    }
                });
            let Some(absence) = attested else {
                return Err(invalid(gap.from, Reason::AbsenceUnattested { client }));
            };

            if gap.to - gap.from + 1 > tick_limit {
                return Err(invalid(gap.from, Reason::AbsenceTooLong { client }));
            }
            // Rule 4: neutral throughout.
            if let Some(tick) = first_active(replay, index, gap) {
                return Err(invalid(tick, Reason::AbsentInput { client }));
            }
            next_key = absence.key.unwrap_or(header_key);
        }
    }
    Ok(())
}

/// Rule 5: whether `segment`'s receipt is client `client`'s signature, under the segment's key, of `digest` (the
/// digest of the replay's inputs from the segment's start through its end) in `match_id`.
// spec: docs/specs/networking/match-validator.md#absence-and-recovery
#[must_use]
pub fn receipt_verifies(
    match_id: &[u8; 32],
    client: u8,
    segment: &Segment,
    digest: &[u8; 32],
) -> bool {
    segment.receipt.is_some_and(|signature| {
        verify(
            &segment.key,
            &receipt_message(
                match_id,
                client,
                segment.epoch,
                segment.start,
                segment.end,
                digest,
            ),
            &signature,
        )
    })
}

/// The segment of client index `index` holding `tick`, if any.
#[must_use]
pub fn segment_at(replay: &Replay, index: usize, tick: u32) -> Option<&Segment> {
    replay
        .recovery
        .get(index)?
        .iter()
        .find(|segment| segment.start <= tick && tick <= segment.end)
}

/// How many receipts end inside ticks `after + 1 ..= after + count`: each costs a signature verification.
#[must_use]
pub fn receipts_within(replay: &Replay, after: u32, count: u32) -> u32 {
    let last = after.saturating_add(count);
    let ends = replay
        .recovery
        .iter()
        .flatten()
        .filter(|segment| segment.end > after && segment.end <= last)
        .count();

    u32::try_from(ends).unwrap_or(u32::MAX)
}
