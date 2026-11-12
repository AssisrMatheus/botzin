//! The checks of the T-082 move pipeline: what the original does between a client `Move` and its effect on the server.
//!
//! Input is the typed stream of [`crate::moves`] (`moves.txt`), the provenance records of `run.txt` and the scenario
//! goals ([`Goals`]). Every check asserts a rule that comes from decompiled code (the `bin:` citations are in the doc
//! comment of each function), so a contradicting capture FAILs; what a check measures but does not assert is returned
//! as a `finding` and settles nothing. **No check searches a tick window**: each one states the exact record a record
//! must be followed by, and the exact tick it must carry.
//!
//! | Check | Asserts |
//! | --- | --- |
//! | `syntax` | record order 1, 2, ...; ticks never decrease; `frame` carries `tick == last_tick`; every `ptick` and `getmoves` sits on a tick of its frame |
//! | `provenance` | `run.txt` has the executable hash, the `writes` count, the `prefs_file` record, and each `action` is a `write` with its `effect` |
//! | `client_cadence` | one `collect` per client tick (`ctick` +32) with consecutive ids `first + size`, unless the queue was full (`bin:0x48d003`) |
//! | `packet_model` | each `send` writes the packet the code builds from its queue (`bin:0x48d290..0x48d2b3`), the server reads it at once (`recv_in`, `recv` next) and ends with `max(next, first + count)` (`bin:0x48d4b2..0x48d575`) |
//! | `queue_model` | each `getmoves` consumes `min(queue, credit)` moves in queue order, all at its tick (`bin:0x48d3f6`, `bin:0x48de56..0x48de88`), credit is refilled by the frame's tick count and capped at 30 (`bin:0x48d1a0`); only a control object that is a player (`+0x348`) produces `ptick` records, and `incMoveCredit` zeroes the queue when there is none (`bin:0x48d1bf..0x48d1c8`) |
//! | `send_gate` | `checkPacketSend` (`bin:0x5edbc0`) sends exactly when `force` or `curTime >= last - credit + delay`, updates the credit as `min(credit - last - delay + curTime, 1000)`, stores `last = curTime` only when a packet is built, `delay == 1024 / clamp(rate, 8, 32)` (`bin:0x5ebba0..0x5ebc17`), and each `send` follows one passing check |
//! | `idle_gap` | a controlled player is never ticked without a move (`bin:0x48de3c..0x48de9a`) |
//! | `move_integrity` | the move the server ticks is bit for bit the move the client collected under that id, and arrives after it |
//! | `places` | each scenario `place` is a `setTransform` of the controlled player (`bin:0x4a5d90`) made after the frame's ticks (`bin:0x4967cc` before `0x496897`): no player tick or `getmoves` before the next frame, the next player tick is at the tick of the first later `getmoves` with `min(queue, credit) >= 1`, and starts at the placed position |
//! | `jump_rule` | each `jump_gate` follows a tick whose move has trigger 2 set, and its result is `canJump`'s rule applied to the recorded words (`bin:0x4a1670`) |
//! | `goals` | the scenario's minimum counts of moves, frames and jumps |

use std::collections::{HashMap, HashSet};

use crate::events::Move;
use crate::moves::{JumpState, Mv, Row};
use crate::trace::Rec;
use crate::verify::{Outcome, Report};

/// The `GameConnection` move queue limit of `getNextMove` (`cmp [ecx+0x524],0x2d; jle`, `bin:0x48d003`).
const QUEUE_FULL: u32 = 45;
/// The move credit cap of `incMoveCredit` (`cmp eax,0x1e; jbe`, `bin:0x48d1b0`).
const CREDIT_CAP: u32 = 30;
/// Moves per packet at most (`cmp esi,0x1e; jbe`, `bin:0x48d2ae`).
const PACKET_MAX: usize = 30;
/// A move whose send count reached this is skipped by `moveWritePacket` (`cmp [eax],4; jb`, `bin:0x48d290`).
const SEND_LIMIT: u32 = 4;
/// Milliseconds per engine tick.
const TICK_MS: u64 = 32;
/// Tolerance of a position that must equal a placement, in world units (an `f32` text round trip, not a fit).
const PLACE_TOLERANCE: f32 = 1e-3;

/// What a check measured: the lines it adds to the report's findings.
type Checked = Result<Vec<String>, String>;

/// The goals of a scenario file for the move checks (`key value` lines, `#` comments).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Goals {
    /// `frames_min <n>`: at least this many server frames.
    pub frames_min: Option<u64>,
    /// `moves_min <n>`: at least this many ticks of a controlled player with a move.
    pub moves_min: Option<u64>,
    /// `jumps_min <n>`: at least this many `jump_gate` records with `canJump` true.
    pub jumps_min: Option<u64>,
    /// `denied_jumps_min <n>`: at least this many `jump_gate` records with `canJump` false.
    pub denied_jumps_min: Option<u64>,
    /// `place <x> <y> <z>`, in order: the teleports the run must contain.
    pub places: Vec<[f32; 3]>,
    /// The rules asked for with `<name> yes`.
    pub rules: Vec<Rule>,
}

/// A rule check a scenario can ask for with `<name> yes`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Rule {
    /// `client_cadence`.
    ClientCadence,
    /// `packet_model`.
    PacketModel,
    /// `queue_model`.
    QueueModel,
    /// `idle_gap`.
    IdleGap,
    /// `move_integrity`.
    MoveIntegrity,
    /// `jump_rule`.
    JumpRule,
    /// `send_gate`.
    SendGate,
}

impl Goals {
    /// Parses a scenario file.
    ///
    /// # Errors
    ///
    /// Returns the line number and what is wrong with it; unknown keys are errors.
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut goals = Self::default();
        for (number, line) in text.lines().enumerate() {
            let line = line.split('#').next().unwrap_or("").trim();
            if line.is_empty() {
                continue;
            }
            let fail = |why: &str| format!("scenario line {}: {why}", number + 1);
            let mut tokens = line.split_whitespace();
            let key = tokens.next().unwrap_or("");
            let values: Vec<&str> = tokens.collect();
            let count = || -> Result<u64, String> {
                match values.as_slice() {
                    [value] => value.parse().map_err(|_| fail("a count is expected")),
                    _ => Err(fail("one count is expected")),
                }
            };
            let yes = || -> Result<bool, String> {
                match values.as_slice() {
                    ["yes"] => Ok(true),
                    _ => Err(fail("`yes` is expected")),
                }
            };
            match key {
                "frames_min" => goals.frames_min = Some(count()?),
                "moves_min" => goals.moves_min = Some(count()?),
                "jumps_min" => goals.jumps_min = Some(count()?),
                "denied_jumps_min" => goals.denied_jumps_min = Some(count()?),
                "client_cadence" | "packet_model" | "queue_model" | "idle_gap"
                | "move_integrity" | "jump_rule" | "send_gate" => {
                    let _ = yes()?;
                    goals.rules.push(match key {
                        "client_cadence" => Rule::ClientCadence,
                        "packet_model" => Rule::PacketModel,
                        "queue_model" => Rule::QueueModel,
                        "idle_gap" => Rule::IdleGap,
                        "move_integrity" => Rule::MoveIntegrity,
                        "send_gate" => Rule::SendGate,
                        _ => Rule::JumpRule,
                    });
                }
                "place" => {
                    let numbers: Result<Vec<f32>, _> =
                        values.iter().map(|value| value.parse::<f32>()).collect();
                    match numbers
                        .map_err(|_| fail("numbers are expected"))?
                        .as_slice()
                    {
                        [x, y, z] => goals.places.push([*x, *y, *z]),
                        _ => return Err(fail("`place` takes x y z")),
                    }
                }
                other => return Err(fail(&format!("unknown key {other:?}"))),
            }
        }
        Ok(goals)
    }
}

/// Ticks a server frame runs: `((last_time + delta) & ~31 - last_tick) / 32` (`bin:0x48dfed..0x48e028`).
fn frame_ticks(delta: u64, last_tick: u64, last_time: u64) -> Option<u64> {
    let end = last_time.checked_add(delta)? & !(TICK_MS - 1);
    let span = end.checked_sub(last_tick)?;
    (span % TICK_MS == 0).then_some(span / TICK_MS)
}

/// A position word triple as floats.
fn floats(words: [u32; 3]) -> [f32; 3] {
    words.map(f32::from_bits)
}

/// `canJump` (`bin:0x4a1670`) from the recorded words: `+0x870 == 1`, `+0x6f4 == 0`, `+0x6d0 == 0`, `+0x878 == 0`,
/// the datablock's `+0x378` not above the energy `+0x678` (an unordered compare fails, `fcompp` then `jp`), and
/// `+0x88c < 8`. The words are in the order `+0x6d0, +0x6f4, +0x870, +0x878, +0x678, +0x88c`.
#[must_use]
pub fn can_jump(state: &JumpState, min_energy_word: u32) -> bool {
    let [contact_a, contact_b, surface, delay, energy, since] = *state;
    contact_a == 0
        && contact_b == 0
        && surface == 1
        && delay == 0
        && f32::from_bits(min_energy_word) <= f32::from_bits(energy)
        && since < 8
}

/// Rows of a kind, with their index.
fn indexed(rows: &[Row]) -> impl Iterator<Item = (usize, &Row)> {
    rows.iter().enumerate()
}

/// The player that was ever ticked with a move: the controlled one.
fn controlled(rows: &[Row]) -> Option<u32> {
    rows.iter().find_map(|row| match &row.mv {
        Mv::PTick {
            player,
            mv: Some(_),
            ..
        } => Some(*player),
        _ => None,
    })
}

/// `syntax`: order, ticks, frames.
fn syntax(rows: &[Row]) -> Checked {
    if rows.is_empty() {
        return Err("moves.txt has no records".into());
    }
    let mut frame: Option<(u64, u64)> = None;
    let mut previous = 0_u64;
    let mut frames = 0_u64;
    for (index, row) in indexed(rows) {
        let order = u64::try_from(index).unwrap_or(u64::MAX) + 1;
        if row.order != order {
            return Err(format!(
                "record {order} ({}) is numbered {}: a record was lost or reordered",
                row.mv.kind(),
                row.order
            ));
        }
        if row.tick < previous {
            return Err(format!(
                "record {order} ({}): tick {} is below the previous {previous}",
                row.mv.kind(),
                row.tick
            ));
        }
        previous = row.tick;
        match &row.mv {
            Mv::Frame {
                delta,
                last_tick,
                last_time,
            } => {
                if row.tick != *last_tick {
                    return Err(format!(
                        "record {order} (frame): tick {} differs from last_tick {last_tick}",
                        row.tick
                    ));
                }
                let ticks = frame_ticks(*delta, *last_tick, *last_time).ok_or_else(|| {
                    format!(
                        "record {order} (frame): delta {delta}, last_tick {last_tick}, last_time {last_time} do not give whole ticks"
                    )
                })?;
                frame = Some((*last_tick, ticks));
                frames += 1;
            }
            Mv::PTick { .. } | Mv::GetMoves { .. } => {
                let (last, ticks) = frame.ok_or_else(|| {
                    format!("record {order} ({}): before the first frame", row.mv.kind())
                })?;
                let end = last + TICK_MS * ticks.saturating_sub(1);
                if ticks == 0 || row.tick < last || row.tick > end || row.tick % TICK_MS != 0 {
                    return Err(format!(
                        "record {order} ({}): tick {} is not a tick of the frame that began at {last} and runs {ticks} tick(s)",
                        row.mv.kind(),
                        row.tick
                    ));
                }
            }
            _ => {}
        }
    }
    Ok(vec![format!(
        "{} records, {frames} server frames",
        rows.len()
    )])
}

/// `provenance`: `run.txt` and the actions.
fn provenance(rows: &[Row], run: &[Rec]) -> Checked {
    let first = |key: &str| run.iter().find(|rec| rec.key == key);
    let sha = first("exe_sha256").ok_or("run.txt has no exe_sha256 record")?;
    if sha.vals.first().is_none_or(|hash| hash.len() != 64) {
        return Err("run.txt exe_sha256 is not a SHA-256".into());
    }
    let prefs = first("prefs_file")
        .ok_or("run.txt has no prefs_file record (whether base/prefs.cs existed at launch)")?;
    let writes: Vec<&Rec> = run.iter().filter(|rec| rec.key == "write").collect();
    let declared: usize = first("writes")
        .and_then(|rec| rec.vals.first())
        .and_then(|text| text.parse().ok())
        .ok_or("run.txt has no numeric writes record")?;
    if declared != writes.len() {
        return Err(format!(
            "run.txt says writes {declared} but lists {}",
            writes.len()
        ));
    }
    let effects: Vec<&Rec> = run.iter().filter(|rec| rec.key == "effect").collect();
    let mut actions = 0_usize;
    for (index, row) in indexed(rows) {
        let Mv::Action {
            index: write,
            bot,
            call,
        } = &row.mv
        else {
            continue;
        };
        actions += 1;
        let at = usize::try_from(*write).unwrap_or(usize::MAX);
        let record = at
            .checked_sub(1)
            .and_then(|at| writes.get(at))
            .ok_or_else(|| {
                format!(
                    "record {} (action): write {write} is not in run.txt",
                    index + 1
                )
            })?;
        if record.vals.get(2).map(String::as_str) != Some(row.tick.to_string().as_str()) {
            return Err(format!(
                "record {} (action): tick {} differs from the write's tick {:?}",
                index + 1,
                row.tick,
                record.vals.get(2)
            ));
        }
        let bot_word = crate::trace::word_text(*bot);
        let known = effects.iter().any(|effect| {
            effect.vals.first().map(String::as_str) == Some(write.to_string().as_str())
                && effect.vals.get(1) == Some(&bot_word)
                && effect.vals.get(2) == Some(call)
        });
        if !known {
            return Err(format!(
                "record {} (action): no effect {call} of {bot_word} for write {write} in run.txt",
                index + 1
            ));
        }
    }
    Ok(vec![
        format!(
            "{} writes, {actions} actions linked to run.txt",
            writes.len()
        ),
        format!("base/prefs.cs at launch: {}", prefs.vals.join(" ")),
    ])
}

/// `client_cadence`: one collect per client tick, ids consecutive.
fn client_cadence(rows: &[Row]) -> Checked {
    let mut previous: Option<(u32, u32, u32, u32)> = None;
    let mut collected = 0_u64;
    let mut skipped = 0_u64;
    let mut deepest = 0_u32;
    let mut conn_seen: Option<u32> = None;
    for (index, row) in indexed(rows) {
        let Mv::Collect {
            conn,
            ctick,
            first,
            size,
            ..
        } = &row.mv
        else {
            continue;
        };
        let at = index + 1;
        if *conn_seen.get_or_insert(*conn) != *conn {
            return Err(format!("record {at} (collect): a second client connection"));
        }
        let id = first
            .checked_add(*size)
            .ok_or_else(|| format!("record {at} (collect): id overflows"))?;
        if let Some((last_id, last_tick, last_size, last_first)) = previous {
            if id != last_id.wrapping_add(1) {
                return Err(format!(
                    "record {at} (collect): id {id} follows id {last_id}; ids are first + size and must be consecutive"
                ));
            }
            if *first < last_first {
                return Err(format!(
                    "record {at} (collect): first {first} is below the previous {last_first}"
                ));
            }
            let gap = ctick.wrapping_sub(last_tick);
            let step = u32::try_from(TICK_MS).unwrap_or(32);
            if gap == step {
                // the normal case
            } else if gap > step && gap % step == 0 && last_size >= QUEUE_FULL {
                skipped += u64::from(gap / step - 1);
            } else {
                return Err(format!(
                    "record {at} (collect): client tick {ctick} follows {last_tick} (gap {gap} ms) with the queue at {last_size}: one move is collected per tick unless the queue is full (more than {QUEUE_FULL})"
                ));
            }
        }
        deepest = deepest.max(*size);
        collected += 1;
        previous = Some((id, *ctick, *size, *first));
    }
    if collected == 0 {
        return Err("no collect record".into());
    }
    Ok(vec![format!(
        "{collected} moves collected on one connection, queue depth at most {deepest}, {skipped} client tick(s) skipped on a full queue"
    )])
}

/// The packet `moveWritePacket` builds from a queue: `(first id, ids)`.
fn packet(next: u32, queue: &[(u32, u32)]) -> (u32, Vec<u32>) {
    let mut skip = queue
        .iter()
        .take_while(|(_, sent)| *sent >= SEND_LIMIT)
        .count();
    if skip == queue.len() && !queue.is_empty() {
        skip -= 1;
    }
    let ids: Vec<u32> = queue
        .iter()
        .skip(skip)
        .take(PACKET_MAX)
        .map(|(id, _)| *id)
        .collect();
    (next.wrapping_add(u32::try_from(skip).unwrap_or(0)), ids)
}

/// `packet_model`: send, local read, server state.
#[expect(
    clippy::too_many_lines,
    reason = "one pass over the rows keeps the three models in step"
)]
fn packet_model(rows: &[Row]) -> Checked {
    let mut collected: HashSet<u32> = HashSet::new();
    let mut sent: HashMap<u32, u32> = HashMap::new();
    let mut taken: HashSet<usize> = HashSet::new();
    let mut previous_next: Option<u32> = None;
    let (mut packets, mut empty, mut appended_total, mut rate) = (0_u64, 0_u64, 0_u64, None);
    let mut sends: Vec<u32> = Vec::new();
    let mut largest = 0_usize;
    for (index, row) in indexed(rows) {
        let at = index + 1;
        match &row.mv {
            Mv::Collect { first, size, .. } => {
                let _ = collected.insert(first.wrapping_add(*size));
            }
            Mv::Rate { rate: r, delay } => rate = Some((*r, *delay)),
            Mv::Send {
                next,
                size,
                first,
                ctime,
                queue,
                flags: send_flags,
                ..
            } => {
                if send_flags & 1 == 0 {
                    return Err(format!(
                        "record {at} (send): flags {send_flags:#x} do not mark the connection to the server (bin:0x48d3b0 tests +0xf4 bit 0)"
                    ));
                }
                if queue.len() != usize::try_from(*size).unwrap_or(usize::MAX) {
                    return Err(format!(
                        "record {at} (send): {} entries for size {size}",
                        queue.len()
                    ));
                }
                for (offset, (id, count)) in queue.iter().enumerate() {
                    let expect = first.wrapping_add(u32::try_from(offset).unwrap_or(0));
                    if *id != expect {
                        return Err(format!(
                            "record {at} (send): queue entry {offset} has id {id}, expected {expect} (first {first} plus {offset})"
                        ));
                    }
                    if !collected.contains(id) {
                        return Err(format!("record {at} (send): id {id} was never collected"));
                    }
                    let model = sent.get(id).copied().unwrap_or(0);
                    if *count != model {
                        return Err(format!(
                            "record {at} (send): id {id} has send count {count}, but the model sent it {model} time(s) before"
                        ));
                    }
                }
                let (p, ids) = packet(*next, queue);
                if let Some(front) = ids.first()
                    && *front != p
                {
                    return Err(format!(
                        "record {at} (send): packet first id is next {next} plus the skipped moves = {p}, but that queue entry has id {front} (bin:0x48d27f: the id written is [+0x500] + skipped)"
                    ));
                }
                for id in &ids {
                    *sent.entry(*id).or_insert(0) += 1;
                }
                largest = largest.max(ids.len());
                sends.push(*ctime);
                // the local read follows at once: recv_in, then recv, with nothing but a rate between
                let mut j = index + 1;
                while rows.get(j).is_some_and(|r| matches!(r.mv, Mv::Rate { .. })) {
                    j += 1;
                }
                let (Some(rin), Some(rout)) = (rows.get(j), rows.get(j + 1)) else {
                    return Err(format!(
                        "record {at} (send): no server read follows the send"
                    ));
                };
                let (
                    Mv::RecvIn {
                        next: n0,
                        queue: q0,
                        flags: f0,
                        ..
                    },
                    Mv::Recv {
                        next: n1,
                        queue: q1,
                        ids: queue_ids,
                        flags: f1,
                        ..
                    },
                ) = (&rin.mv, &rout.mv)
                else {
                    return Err(format!(
                        "record {at} (send): the next records are {} and {}, not recv_in and recv: the local connection does not deliver the packet at once",
                        rin.mv.kind(),
                        rout.mv.kind()
                    ));
                };
                if f0 & 1 != 0 || f1 & 1 != 0 {
                    return Err(format!(
                        "record {} (recv): flags {f0:#x}/{f1:#x} mark a connection to the server",
                        j + 1
                    ));
                }
                let _ = taken.insert(j);
                let _ = taken.insert(j + 1);
                if let Some(known) = previous_next
                    && known != *n0
                {
                    return Err(format!(
                        "record {} (recv_in): next {n0} differs from the previous read's {known}",
                        j + 1
                    ));
                }
                let count = u32::try_from(ids.len()).unwrap_or(0);
                let want_next = (*n0).max(p.wrapping_add(count));
                if *n1 != want_next {
                    return Err(format!(
                        "record {} (recv): next is {n1}, the model gives max({n0}, {p} + {count}) = {want_next} (bin:0x48d4c2..0x48d575)",
                        j + 2
                    ));
                }
                let start = (*n0).max(p);
                let end = p.wrapping_add(count);
                let appended: Vec<u32> = if end > start {
                    (start..end).collect()
                } else {
                    Vec::new()
                };
                let have = usize::try_from(*q0).unwrap_or(usize::MAX);
                if usize::try_from(*q1).unwrap_or(usize::MAX) != have + appended.len()
                    || queue_ids.len() != have + appended.len()
                    || queue_ids.get(have..) != Some(appended.as_slice())
                {
                    return Err(format!(
                        "record {} (recv): queue {q1} ids {queue_ids:?} after {q0} queued and {} appended ids {appended:?}",
                        j + 2,
                        appended.len()
                    ));
                }
                previous_next = Some(*n1);
                appended_total += u64::try_from(appended.len()).unwrap_or(0);
                packets += 1;
                if appended.is_empty() {
                    empty += 1;
                }
            }
            Mv::RecvIn { .. } | Mv::Recv { .. } if !taken.contains(&index) => {
                return Err(format!(
                    "record {at} ({}): a server read that no client send produced",
                    row.mv.kind()
                ));
            }
            _ => {}
        }
    }
    if packets == 0 {
        return Err("no send record".into());
    }
    let gaps: Vec<u32> = sends
        .windows(2)
        .map(|w| match w {
            [a, b] => b.wrapping_sub(*a),
            _ => 0,
        })
        .collect();
    let mut findings = vec![format!(
        "{packets} packets delivered at once, {appended_total} moves appended, {empty} with nothing new, at most {largest} moves in one packet"
    )];
    if let Some((r, d)) = rate {
        let min = gaps.iter().min().copied().unwrap_or(0);
        let max = gaps.iter().max().copied().unwrap_or(0);
        findings.push(format!(
            "packet rate word {r}, delay word {d}; client time between sends {min}..{max} ms (not asserted)"
        ));
    }
    Ok(findings)
}

/// One server connection's queue and credit in the model.
#[derive(Debug, Default)]
struct ServerConn {
    /// The queue's move ids, front first.
    queue: Vec<u32>,
    /// The move credit, once read.
    credit: Option<u32>,
    /// The connection word.
    conn: u32,
}

/// `queue_model`: consumption per `getMoveList`, credit per frame.
#[expect(
    clippy::too_many_lines,
    reason = "one pass over the rows keeps queue and credit in step"
)]
fn queue_model(rows: &[Row]) -> Checked {
    let mut conn: Option<ServerConn> = None;
    let mut frame_ticks_now: Option<u64> = None;
    let mut taken: HashSet<usize> = HashSet::new();
    let mut hist: HashMap<usize, u64> = HashMap::new();
    let (mut consumed, mut dropped, mut idle) = (0_u64, 0_u64, 0_u64);
    let mut controlled_player: Option<u32> = None;
    let mut elsewhere = 0_u64;
    let players: HashSet<u32> = rows
        .iter()
        .filter_map(|row| match &row.mv {
            Mv::PTick { player, .. } => Some(*player),
            _ => None,
        })
        .collect();
    for (index, row) in indexed(rows) {
        let at = index + 1;
        if taken.contains(&index) {
            continue;
        }
        match &row.mv {
            Mv::Frame {
                delta,
                last_tick,
                last_time,
            } => {
                frame_ticks_now = frame_ticks(*delta, *last_tick, *last_time);
            }
            Mv::RecvIn { conn: c, queue, .. } | Mv::Credit { conn: c, queue, .. } => {
                let state = conn.get_or_insert_with(|| ServerConn {
                    conn: *c,
                    ..ServerConn::default()
                });
                if state.conn != *c {
                    return Err(format!(
                        "record {at}: a second server connection {c:#x}; the model covers one"
                    ));
                }
                let have = state.queue.len();
                if usize::try_from(*queue).unwrap_or(usize::MAX) != have {
                    return Err(format!(
                        "record {at} ({}): queue {queue}, the model has {have} (a getMoveList empties the queue, bin:0x48d44a)",
                        row.mv.kind()
                    ));
                }
                if let Mv::Credit {
                    ticks,
                    credit,
                    control,
                    ..
                } = &row.mv
                {
                    if let Some(known) = state.credit
                        && known != *credit
                    {
                        return Err(format!(
                            "record {at} (credit): credit {credit} before incMoveCredit, the model has {known} left after this frame's ticks"
                        ));
                    }
                    if let Some(want) = frame_ticks_now
                        && u64::from(*ticks) != want
                    {
                        return Err(format!(
                            "record {at} (credit): ticks {ticks}, the frame ran {want} (bin:0x48e062 passes the elapsed tick count)"
                        ));
                    }
                    state.credit = Some(credit.saturating_add(*ticks).min(CREDIT_CAP));
                    if *control == 0 {
                        // `cmp [ecx+0x348],0; jne; mov [ecx+0x524],0` (bin:0x48d1bf..0x48d1c8)
                        state.queue.clear();
                    }
                }
            }
            Mv::Recv {
                conn: c,
                ids,
                credit,
                queue,
                ..
            } => {
                let state = conn.get_or_insert_with(|| ServerConn {
                    conn: *c,
                    ..ServerConn::default()
                });
                if usize::try_from(*queue).unwrap_or(usize::MAX) != ids.len() {
                    return Err(format!(
                        "record {at} (recv): queue {queue} with {} ids",
                        ids.len()
                    ));
                }
                if ids.get(..state.queue.len()) != Some(state.queue.as_slice()) {
                    return Err(format!(
                        "record {at} (recv): queue {ids:?} does not start with the model's {:?}",
                        state.queue
                    ));
                }
                if ids
                    .windows(2)
                    .any(|w| matches!(w, [a, b] if b.wrapping_sub(*a) != 1))
                {
                    return Err(format!(
                        "record {at} (recv): ids {ids:?} are not consecutive"
                    ));
                }
                if let Some(known) = state.credit
                    && known != *credit
                {
                    return Err(format!(
                        "record {at} (recv): credit {credit}, the model has {known} (a read does not change credit)"
                    ));
                }
                state.credit = Some(*credit);
                state.queue.clone_from(ids);
            }
            Mv::GetMoves {
                conn: c,
                queue,
                credit,
                control,
                ..
            } => {
                let state = conn.get_or_insert_with(|| ServerConn {
                    conn: *c,
                    ..ServerConn::default()
                });
                if state.conn != *c {
                    return Err(format!(
                        "record {at} (getmoves): a second server connection {c:#x}"
                    ));
                }
                if usize::try_from(*queue).unwrap_or(usize::MAX) != state.queue.len() {
                    return Err(format!(
                        "record {at} (getmoves): queue {queue}, the model has {} ids",
                        state.queue.len()
                    ));
                }
                if let Some(known) = state.credit
                    && known != *credit
                {
                    return Err(format!(
                        "record {at} (getmoves): credit {credit}, the model has {known} (refill per frame by its tick count, capped at {CREDIT_CAP}; minus what each tick consumed)"
                    ));
                }
                let n = state
                    .queue
                    .len()
                    .min(usize::try_from(*credit).unwrap_or(usize::MAX));
                let mut j = index;
                // only a Player control object produces `ptick` records; any other object (a Camera) takes the
                // moves with no record (bin:0x48de3c: the virtual `getMoveList` and `processTick` of the control object)
                let ticks_expected = if players.contains(control) { n } else { 0 };
                for (k, id) in state.queue.iter().take(ticks_expected).enumerate() {
                    j += 1;
                    while rows
                        .get(j)
                        .is_some_and(|r| matches!(r.mv, Mv::JumpGate { .. }))
                    {
                        let _ = taken.insert(j);
                        j += 1;
                    }
                    let Some(next) = rows.get(j) else {
                        return Err(format!(
                            "record {at} (getmoves): the run ends before move {k} of {n}"
                        ));
                    };
                    let Mv::PTick {
                        player,
                        mv: Some((got, _)),
                        ..
                    } = &next.mv
                    else {
                        return Err(format!(
                            "record {at} (getmoves): queue {queue} credit {credit} allow {n} move(s), but record {} is {} instead of the tick for id {id} (bin:0x48de6e: processTick per move)",
                            j + 1,
                            next.mv.kind()
                        ));
                    };
                    if got != id || next.tick != row.tick {
                        return Err(format!(
                            "record {} (ptick): id {got} at tick {}, the model consumes id {id} at tick {}",
                            j + 1,
                            next.tick,
                            row.tick
                        ));
                    }
                    if player != control {
                        return Err(format!(
                            "record {} (ptick): player {player:#x} ticked with the moves of a connection whose control object is {control:#x}",
                            j + 1
                        ));
                    }
                    if *controlled_player.get_or_insert(*player) != *player {
                        return Err(format!(
                            "record {} (ptick): a second controlled player {player:#x}",
                            j + 1
                        ));
                    }
                    let _ = taken.insert(j);
                }
                while rows
                    .get(j + 1)
                    .is_some_and(|r| matches!(r.mv, Mv::JumpGate { .. }))
                {
                    j += 1;
                    let _ = taken.insert(j);
                }
                dropped += u64::try_from(state.queue.len() - n).unwrap_or(0);
                if ticks_expected == 0 {
                    elsewhere += u64::try_from(n).unwrap_or(0);
                } else {
                    consumed += u64::try_from(n).unwrap_or(0);
                }
                if n == 0 {
                    idle += 1;
                }
                *hist.entry(n).or_insert(0) += 1;
                state.queue.clear();
                let left = credit.saturating_sub(u32::try_from(n).unwrap_or(0));
                state.credit = Some(left);
            }
            Mv::PTick {
                mv: Some((id, _)), ..
            } => {
                return Err(format!(
                    "record {at} (ptick): id {id} was ticked without a getmoves that allowed it"
                ));
            }
            _ => {}
        }
    }
    if consumed + elsewhere == 0 {
        return Err("no move was consumed by the server".into());
    }
    let mut shape: Vec<(usize, u64)> = hist.into_iter().collect();
    shape.sort_unstable();
    let shape = shape
        .iter()
        .map(|(n, count)| format!("{n} move(s) x{count}"))
        .collect::<Vec<_>>()
        .join(", ");
    Ok(vec![
        format!(
            "{consumed} moves consumed in order by players, {elsewhere} by a control object that is not a player, {dropped} dropped by getMoveList's truncation, {idle} tick(s) with an empty queue"
        ),
        format!("moves per server tick: {shape}"),
    ])
}

/// `idle_gap`: no tick without a move for a player that has been given one.
fn idle_gap(rows: &[Row]) -> Checked {
    let mut moved: HashSet<u32> = HashSet::new();
    let mut idle_before = 0_u64;
    for (index, row) in indexed(rows) {
        if let Mv::PTick { player, mv, .. } = &row.mv {
            if mv.is_some() {
                let _ = moved.insert(*player);
            } else if moved.contains(player) {
                return Err(format!(
                    "record {} (ptick): controlled player {player:#x} was ticked without a move (bin:0x48de9c is the branch of an object its client does not control)",
                    index + 1
                ));
            } else {
                idle_before += 1;
            }
        }
    }
    if moved.is_empty() {
        return Err("no player was ever ticked with a move".into());
    }
    Ok(vec![format!(
        "{} controlled player(s); {idle_before} tick(s) without a move before control began",
        moved.len()
    )])
}

/// `move_integrity`: the move the server ticks is the one the client collected, and later.
fn move_integrity(rows: &[Row]) -> Checked {
    let mut collected: HashMap<u32, (usize, Move, u64)> = HashMap::new();
    let mut appended: HashMap<u32, usize> = HashMap::new();
    let mut previous_queue = 0_usize;
    let mut done: HashSet<u32> = HashSet::new();
    let (mut checked, mut latencies) = (0_u64, Vec::new());
    for (index, row) in indexed(rows) {
        let at = index + 1;
        match &row.mv {
            Mv::Collect {
                first, size, mv, ..
            } => {
                let _ = collected.insert(first.wrapping_add(*size), (index, *mv, row.tick));
            }
            Mv::RecvIn { queue, .. } => previous_queue = usize::try_from(*queue).unwrap_or(0),
            Mv::Recv { ids, .. } => {
                for id in ids.iter().skip(previous_queue) {
                    let _ = appended.entry(*id).or_insert(index);
                }
            }
            Mv::PTick {
                mv: Some((id, mv)), ..
            } => {
                let (at_collect, original, tick_collect) = collected
                    .get(id)
                    .ok_or_else(|| format!("record {at} (ptick): id {id} was never collected"))?;
                if original != mv {
                    return Err(format!(
                        "record {at} (ptick): the move of id {id} differs from record {} (collect): {mv:?} against {original:?}",
                        at_collect + 1
                    ));
                }
                let arrived = appended
                    .get(id)
                    .ok_or_else(|| format!("record {at} (ptick): id {id} was never received"))?;
                if !(at_collect < arrived && *arrived < index) {
                    return Err(format!(
                        "record {at} (ptick): id {id} was collected at record {}, received at {} and ticked here: not in that order",
                        at_collect + 1,
                        arrived + 1
                    ));
                }
                if !done.insert(*id) {
                    return Err(format!("record {at} (ptick): id {id} was ticked twice"));
                }
                latencies.push((row.tick.saturating_sub(*tick_collect)) / TICK_MS);
                checked += 1;
            }
            _ => {}
        }
    }
    if checked == 0 {
        return Err("no tick with a move".into());
    }
    let never = collected.len().saturating_sub(done.len());
    let low = latencies.iter().min().copied().unwrap_or(0);
    let high = latencies.iter().max().copied().unwrap_or(0);
    let total: u64 = latencies.iter().sum();
    let hundredths = total * 100 / u64::try_from(latencies.len()).unwrap_or(1).max(1);
    let mean = format!("{}.{:02}", hundredths / 100, hundredths % 100);
    Ok(vec![
        format!(
            "{checked} moves identical at collect and at the server tick; {never} collected move(s) never ticked (in flight at the end or dropped)"
        ),
        format!(
            "ticks from the collect stop's server tick to the move's tick: min {low}, max {high}, mean {mean} (varies with the frame length and the packet batching; the rule is queue_model)"
        ),
    ])
}

/// `places`: each declared teleport is a `setTransform` that the next tick starts from.
#[expect(
    clippy::too_many_lines,
    reason = "one pass per teleport keeps the placement, the frame and the expected tick together"
)]
fn places(rows: &[Row], goals: &[[f32; 3]]) -> Checked {
    let player = controlled(rows).ok_or("no controlled player")?;
    let mut cursor = 0;
    let mut findings = Vec::new();
    for (number, goal) in goals.iter().enumerate() {
        let found = rows.iter().enumerate().skip(cursor).find(|(_, row)| {
            matches!(&row.mv, Mv::Place { player: p, pos } if *p == player && near(floats(*pos), *goal))
        });
        let Some((at, place)) = found else {
            return Err(format!(
                "teleport {} to {goal:?}: no setTransform of {player:#x} with that position after record {} (bin:0x4a5d90)",
                number + 1,
                cursor + 1
            ));
        };
        // The scheduled event runs after the frame's server ticks (bin:0x4967cc `serverProcess`, then 0x496897
        // `Sim::advanceTime`), so the player is not ticked, and its connection not asked for moves, before the
        // next frame begins.
        let next_frame = rows
            .iter()
            .enumerate()
            .skip(at + 1)
            .find(|(_, row)| matches!(row.mv, Mv::Frame { .. }))
            .map_or(rows.len(), |(i, _)| i);
        if let Some((i, row)) =
            rows.iter()
                .enumerate()
                .take(next_frame)
                .skip(at + 1)
                .find(|(_, row)| {
                    matches!(&row.mv, Mv::PTick { player: p, .. } if *p == player)
                        || matches!(&row.mv, Mv::GetMoves { control, .. } if *control == player)
                })
        {
            return Err(format!(
                "teleport {} to {goal:?}: record {} ({}) ticks the player between its placement (record {}) and the next frame; a scheduled event runs after the frame's ticks",
                number + 1,
                i + 1,
                row.mv.kind(),
                at + 1
            ));
        }
        // The expected first tick: the first later getMoveList of the player's connection that allows a move.
        let expected = rows.iter().enumerate().skip(at + 1).find(|(_, row)| {
            matches!(&row.mv, Mv::GetMoves { control, queue, credit, .. } if *control == player && (*queue).min(*credit) >= 1)
        });
        let Some((expected_at, expected_row)) = expected else {
            return Err(format!(
                "teleport {} to {goal:?}: no later getmoves of the player's connection allows a move (min(queue, credit) >= 1)",
                number + 1
            ));
        };
        let after = rows
            .iter()
            .enumerate()
            .skip(at + 1)
            .find_map(|(i, row)| match &row.mv {
                Mv::PTick { player: p, pos, .. } if *p == player => Some((i, row.tick, *pos)),
                _ => None,
            });
        let Some((tick_at, tick, start)) = after else {
            return Err(format!(
                "teleport {} to {goal:?}: record {} places the player but it is never ticked again",
                number + 1,
                at + 1
            ));
        };
        if !near(floats(start), *goal) {
            return Err(format!(
                "teleport {} to {goal:?}: the next tick (record {}) starts at {:?}; setTransform is immediate, so it must start at the placed position",
                number + 1,
                tick_at + 1,
                floats(start)
            ));
        }
        if tick < place.tick {
            return Err(format!(
                "teleport {}: the next tick precedes the placement",
                number + 1
            ));
        }
        if tick_at < expected_at || tick != expected_row.tick {
            return Err(format!(
                "teleport {} to {goal:?}: the first tick after the placement is record {} at tick {tick}, but the first later getmoves that allows a move is record {} at tick {} (bin:0x48de56: the player is ticked per move of its getMoveList)",
                number + 1,
                tick_at + 1,
                expected_at + 1,
                expected_row.tick
            ));
        }
        let delay = (expected_row.tick - place.tick) / TICK_MS;
        let frames = rows
            .iter()
            .take(tick_at)
            .skip(at + 1)
            .filter(|row| matches!(row.mv, Mv::Frame { .. }))
            .count();
        findings.push(format!(
            "teleport {}: placed at tick {} (record {}), first tick from there at tick {tick} (record {}): {delay} tick(s) later, across {frames} server frame(s), as the first getmoves with a move to give predicts; start position equals the placement",
            number + 1,
            place.tick,
            at + 1,
            tick_at + 1
        ));
        cursor = at + 1;
    }
    Ok(findings)
}

/// True when every coordinate is within [`PLACE_TOLERANCE`].
fn near(a: [f32; 3], b: [f32; 3]) -> bool {
    a.iter()
        .zip(b)
        .all(|(x, y)| (x - y).abs() <= PLACE_TOLERANCE)
}

/// What the send gate leaves behind after a check: the credit and the time of the last packet.
#[derive(Clone, Copy, Debug)]
struct GateOutcome {
    /// `+0x134` after the check.
    credit: u32,
    /// `+0xfc` after the check.
    last: u32,
}

/// `send_gate`: `checkPacketSend` (`bin:0x5edbc0`) against the packets the client sends.
///
/// With `delay` the word at `0x90414c` for a connection to the server (`bin:0x5edbcc..0x5edbdd`): the check passes when
/// `force` is set or `curTime >= last - credit + delay` in unsigned 32-bit arithmetic (`0x5edcad..0x5edcc8`); a passing
/// non-forced check sets `credit = credit - last - delay + curTime`, to 1000 when that exceeds 1000 (`0x5edcce..0x5edce8`),
/// then a packet is built unless the window is full (`0x5edd00..0x5edd07`), and only a built packet stores `last = curTime`
/// (`0x5edd2e`) and reaches `moveWritePacket`. `delay = 1024 / clamp(rate, 8, 32)` (`bin:0x5ebba0..0x5ebc17`).
#[expect(
    clippy::too_many_lines,
    reason = "one pass over the rows keeps the gate, its credit and the sends in step"
)]
fn send_gate(rows: &[Row]) -> Checked {
    let gates: Vec<usize> = rows
        .iter()
        .enumerate()
        .filter(|(_, row)| matches!(row.mv, Mv::Gate { .. }))
        .map(|(index, _)| index)
        .collect();
    if let Some((index, row)) = rows.iter().enumerate().find(|(index, row)| {
        matches!(row.mv, Mv::GatePass { .. } | Mv::Send { .. })
            && gates.first().is_none_or(|first| index < first)
    }) {
        return Err(format!(
            "record {} ({}) comes before any send-gate check",
            index + 1,
            row.mv.kind()
        ));
    }
    let mut previous: Option<GateOutcome> = None;
    let (mut passes, mut window_full, mut forced) = (0_u64, 0_u64, 0_u64);
    let mut pass_times: Vec<u32> = Vec::new();
    let mut shape: Option<(u32, u32)> = None;
    for (position, start) in gates.iter().enumerate() {
        let end = gates.get(position + 1).copied().unwrap_or(rows.len());
        let at = start + 1;
        let Some(Row {
            mv:
                Mv::Gate {
                    flags,
                    cur,
                    last,
                    credit,
                    force,
                    rate,
                    delay,
                    ..
                },
            ..
        }) = rows.get(*start)
        else {
            continue;
        };
        if flags & 1 == 0 {
            return Err(format!(
                "record {at} (gate): flags {flags:#x} do not mark the connection to the server"
            ));
        }
        if !(8..=32).contains(rate) || *delay != 1024 / rate {
            return Err(format!(
                "record {at} (gate): rate {rate} and delay {delay}; the engine clamps the rate to 8..32 and sets delay = 1024 / rate (bin:0x5ebba0..0x5ebc17), so the delay is {}",
                if (8..=32).contains(rate) {
                    (1024 / rate).to_string()
                } else {
                    "undefined for this rate".to_owned()
                }
            ));
        }
        shape = Some((*rate, *delay));
        if let Some(before) = previous
            && (before.last != *last || before.credit != *credit)
        {
            return Err(format!(
                "record {at} (gate): last {last} credit {credit}, the previous check left last {} credit {} (bin:0x5edcce..0x5edce8, 0x5edd2e)",
                before.last, before.credit
            ));
        }
        let threshold = last.wrapping_sub(*credit).wrapping_add(*delay);
        let gate_open = *force != 0 || *cur >= threshold;
        let updated = if *force == 0 && gate_open {
            let value = credit
                .wrapping_sub(*last)
                .wrapping_sub(*delay)
                .wrapping_add(*cur);
            if value > 1000 { 1000 } else { value }
        } else {
            *credit
        };
        let between = rows.get(start + 1..end).unwrap_or_default();
        let built: Vec<(usize, &Row)> = between
            .iter()
            .enumerate()
            .filter(|(_, row)| matches!(row.mv, Mv::GatePass { .. }))
            .collect();
        let sends = between
            .iter()
            .filter(|row| matches!(row.mv, Mv::Send { .. }))
            .count();
        if built.len() > 1 {
            return Err(format!(
                "record {at} (gate): {} packets built by one check",
                built.len()
            ));
        }
        let mut left = GateOutcome {
            credit: updated,
            last: *last,
        };
        forced += u64::from(*force != 0);
        if let Some((offset, pass)) = built.first() {
            let pass_at = start + 1 + offset + 1;
            let Mv::GatePass {
                cur: pass_cur,
                last: pass_last,
                credit: pass_credit,
                ..
            } = &pass.mv
            else {
                continue;
            };
            if !gate_open {
                return Err(format!(
                    "record {pass_at} (gate_pass): a packet was built at {cur} ms with last {last}, credit {credit}, delay {delay}; the gate needs {threshold} ms (bin:0x5edcb4..0x5edcc8)"
                ));
            }
            if pass_cur != cur || pass_last != last || *pass_credit != updated {
                return Err(format!(
                    "record {pass_at} (gate_pass): time {pass_cur} last {pass_last} credit {pass_credit}, the check at record {at} gives time {cur} last {last} credit {updated} (bin:0x5edcce..0x5edce8)"
                ));
            }
            let next = between
                .iter()
                .skip(offset + 1)
                .find(|row| !matches!(row.mv, Mv::Rate { .. }));
            if sends != 1 || !next.is_some_and(|row| matches!(row.mv, Mv::Send { .. })) {
                return Err(format!(
                    "record {pass_at} (gate_pass): a built packet is followed by {} send record(s) and then {} (bin:0x5edd34 calls writePacket, which calls moveWritePacket)",
                    sends,
                    next.map_or("nothing", |row| row.mv.kind())
                ));
            }
            left.last = *cur;
            passes += 1;
            pass_times.push(*cur);
        } else {
            if sends != 0 {
                return Err(format!(
                    "record {at} (gate): {sends} send record(s) after a check that built no packet"
                ));
            }
            window_full += u64::from(gate_open);
        }
        previous = Some(left);
    }
    if passes == 0 {
        return Err("no packet was ever built by the send gate".into());
    }
    let gaps: Vec<u32> = pass_times
        .windows(2)
        .filter_map(|pair| match pair {
            [a, b] => Some(b.wrapping_sub(*a)),
            _ => None,
        })
        .collect();
    let (rate, delay) = shape.unwrap_or_default();
    Ok(vec![
        format!(
            "{} checks, {passes} packets built, {window_full} passing checks with a full window, {forced} forced; every send follows one passing check",
            gates.len()
        ),
        format!(
            "rate word {rate}, delay {delay} ms = 1024 / {rate} (asserted at every check); {} packets per second at that delay; gaps between packets {}..{} ms",
            1000 / delay.max(1),
            gaps.iter().min().copied().unwrap_or(0),
            gaps.iter().max().copied().unwrap_or(0)
        ),
    ])
}

/// `jump_rule`: the gate follows a trigger-2 tick and applies `canJump`.
fn jump_rule(rows: &[Row]) -> Checked {
    let (mut allowed, mut denied) = (0_u64, 0_u64);
    let mut findings = Vec::new();
    for (index, row) in indexed(rows) {
        let Mv::JumpGate {
            player,
            id,
            can,
            trig2,
            block,
            state,
        } = &row.mv
        else {
            continue;
        };
        let at = index + 1;
        let tick = index
            .checked_sub(1)
            .and_then(|i| rows.get(i))
            .ok_or_else(|| format!("record {at} (jump_gate): first record"))?;
        let Mv::PTick {
            player: p,
            pos,
            vel,
            mv: Some((tid, mv)),
            ..
        } = &tick.mv
        else {
            return Err(format!(
                "record {at} (jump_gate): follows a {} record, not the player tick that carries the move (bin:0x4ad153 reads the move's trigger 2)",
                tick.mv.kind()
            ));
        };
        if p != player || tid != id {
            return Err(format!(
                "record {at} (jump_gate): player {player:#x} move {id}, but the tick before is player {p:#x} move {tid}"
            ));
        }
        if !mv.triggers[2] || *trig2 != 1 {
            return Err(format!(
                "record {at} (jump_gate): move {id} has trigger 2 = {} (record) / {trig2} (gate); the gate is only reached when it is set (bin:0x4ad153)",
                mv.triggers[2]
            ));
        }
        if state[0] != 0 {
            return Err(format!(
                "record {at} (jump_gate): +0x6d0 is {} but the gate is only reached when it is 0 (bin:0x4ad15d)",
                state[0]
            ));
        }
        let want = can_jump(state, block[2]);
        if (*can == 1) != want || *can > 1 {
            return Err(format!(
                "record {at} (jump_gate): canJump returned {can}, the rule over the recorded words {state:x?} and minJumpEnergy {:#x} gives {want} (bin:0x4a1670)",
                block[2]
            ));
        }
        if want {
            allowed += 1;
        } else {
            denied += 1;
        }
        let next_vz = rows.iter().skip(index + 1).find_map(|r| match &r.mv {
            Mv::PTick {
                player: q, vel: v, ..
            } if q == player => Some(f32::from_bits(v[2])),
            _ => None,
        });
        findings.push(format!(
            "jump_gate record {at}: move {id} {} (min energy {:.1}, jumpForce {:.1}, jumpDelay {}), z {:.3}, vz {:.3} -> {}",
            if want { "taken" } else { "denied" },
            f32::from_bits(block[2]),
            f32::from_bits(block[0]),
            block[5],
            floats(*pos)[2],
            floats(*vel)[2],
            next_vz.map_or("?".to_owned(), |v| format!("{v:.3}"))
        ));
    }
    if allowed + denied == 0 {
        return Err("no jump_gate record: the run never set trigger 2 on a controlled tick".into());
    }
    findings.insert(
        0,
        format!("{allowed} jump(s) taken, {denied} denied; every gate follows a trigger-2 tick and applies canJump to its recorded words"),
    );
    Ok(findings)
}

/// `goals`: the scenario's minimum counts.
fn goal_counts(rows: &[Row], goals: &Goals) -> Checked {
    let moves = rows
        .iter()
        .filter(|row| matches!(row.mv, Mv::PTick { mv: Some(_), .. }))
        .count();
    let frames = rows
        .iter()
        .filter(|row| matches!(row.mv, Mv::Frame { .. }))
        .count();
    let gates = |taken: bool| {
        rows.iter()
            .filter(|row| matches!(&row.mv, Mv::JumpGate { can, .. } if (*can == 1) == taken))
            .count()
    };
    let wants = [
        ("moves", goals.moves_min, moves),
        ("frames", goals.frames_min, frames),
        ("jumps", goals.jumps_min, gates(true)),
        ("denied jumps", goals.denied_jumps_min, gates(false)),
    ];
    for (name, min, got) in wants {
        if let Some(min) = min
            && u64::try_from(got).unwrap_or(0) < min
        {
            return Err(format!("{name}: {got}, the scenario needs at least {min}"));
        }
    }
    Ok(vec![format!(
        "{moves} ticks with a move, {frames} frames, {} jumps taken, {} denied",
        gates(true),
        gates(false)
    )])
}

/// Runs every check the goals ask for, plus `syntax` and `provenance`.
#[must_use]
pub fn verify(rows: &[Row], run: &[Rec], goals: &Goals) -> Report {
    let mut checks: Vec<(&'static str, Outcome)> = Vec::new();
    let mut findings: Vec<String> = Vec::new();
    let mut add = |name: &'static str, result: Checked| match result {
        Ok(lines) => {
            findings.extend(lines.into_iter().map(|line| format!("{name}: {line}")));
            checks.push((name, Ok(())));
        }
        Err(why) => checks.push((name, Err(why))),
    };
    add("syntax", syntax(rows));
    add("provenance", provenance(rows, run));
    for rule in &goals.rules {
        match rule {
            Rule::ClientCadence => add("client_cadence", client_cadence(rows)),
            Rule::PacketModel => add("packet_model", packet_model(rows)),
            Rule::QueueModel => add("queue_model", queue_model(rows)),
            Rule::IdleGap => add("idle_gap", idle_gap(rows)),
            Rule::MoveIntegrity => add("move_integrity", move_integrity(rows)),
            Rule::JumpRule => add("jump_rule", jump_rule(rows)),
            Rule::SendGate => add("send_gate", send_gate(rows)),
        }
    }
    if !goals.places.is_empty() {
        add("places", places(rows, &goals.places));
    }
    let counts = goals.frames_min.is_some()
        || goals.moves_min.is_some()
        || goals.jumps_min.is_some()
        || goals.denied_jumps_min.is_some();
    if counts {
        add("goals", goal_counts(rows, goals));
    }
    Report {
        checks,
        caveats: Vec::new(),
        findings,
    }
}

#[cfg(test)]
/// Tests the checks on a small synthetic run, and on one defect per rule.
mod tests {
    use super::{Goals, can_jump, packet, verify};
    use crate::events::Move;
    use crate::moves::{Mv, Row};
    use crate::trace::Rec;

    /// The client connection word.
    const CLIENT: u32 = 0x0100_0000;
    /// The server connection word.
    const SERVER: u32 = 0x0200_0000;
    /// The player object word.
    const PLAYER: u32 = 0x0300_0000;
    /// The `f32` bits of 1.0.
    const ONE: u32 = 0x3f80_0000;

    /// A move with trigger 2 as given and the `x` axis as given.
    fn mv(trig2: bool, axis: u32) -> Move {
        Move {
            axes: [axis, 0, 0],
            angles: [0; 3],
            free_look: false,
            fp: false,
            blimp: false,
            triggers: [false, false, trig2, false, false, false],
        }
    }

    /// The `canJump` words of a player standing on the ground with energy 1.0.
    const GROUND: [u32; 6] = [0, 0, 1, 0, ONE, 0];

    /// The synthetic good run: two server frames of four ticks, one packet of four moves, a jump at id 2.
    #[expect(
        clippy::too_many_lines,
        reason = "the run is a literal list of records, one per line of the pipeline"
    )]
    fn good() -> Vec<(u64, Mv)> {
        let mut run = vec![(
            0,
            Mv::Frame {
                delta: 128,
                last_tick: 0,
                last_time: 0,
            },
        )];
        for tick in [0, 32, 64, 96] {
            run.push((
                tick,
                Mv::GetMoves {
                    conn: SERVER,
                    queue: 0,
                    credit: 30,
                    first: 0,
                    control: PLAYER,
                },
            ));
        }
        run.push((
            128,
            Mv::Credit {
                conn: SERVER,
                ticks: 4,
                credit: 30,
                queue: 0,
                control: PLAYER,
            },
        ));
        for id in 0..4_u32 {
            run.push((
                128,
                Mv::Collect {
                    conn: CLIENT,
                    ctick: id * 32,
                    first: 0,
                    size: id,
                    mv: mv(id == 2, id),
                },
            ));
        }
        run.push((
            128,
            Mv::Gate {
                conn: CLIENT,
                flags: 1,
                cur: 130,
                last: 0,
                credit: 0,
                force: 0,
                rate: 8,
                delay: 128,
            },
        ));
        run.push((
            128,
            Mv::GatePass {
                conn: CLIENT,
                flags: 1,
                cur: 130,
                last: 0,
                credit: 2,
            },
        ));
        run.push((
            128,
            Mv::Send {
                conn: CLIENT,
                flags: 1,
                next: 0,
                size: 4,
                first: 0,
                ctime: 128,
                queue: vec![(0, 0), (1, 0), (2, 0), (3, 0)],
            },
        ));
        run.push((
            128,
            Mv::RecvIn {
                conn: SERVER,
                flags: 0,
                next: 0,
                queue: 0,
            },
        ));
        run.push((
            128,
            Mv::Recv {
                conn: SERVER,
                flags: 0,
                next: 4,
                queue: 4,
                credit: 30,
                first: 0,
                ids: vec![0, 1, 2, 3],
            },
        ));
        run.push((
            128,
            Mv::Frame {
                delta: 128,
                last_tick: 128,
                last_time: 128,
            },
        ));
        run.push((
            128,
            Mv::GetMoves {
                conn: SERVER,
                queue: 4,
                credit: 30,
                first: 0,
                control: PLAYER,
            },
        ));
        for id in 0..4_u32 {
            run.push((
                128,
                Mv::PTick {
                    player: PLAYER,
                    disable: 0,
                    pos: [0; 3],
                    vel: [0; 3],
                    state: GROUND,
                    mv: Some((id, mv(id == 2, id))),
                },
            ));
            if id == 2 {
                run.push((
                    128,
                    Mv::JumpGate {
                        player: PLAYER,
                        id: 2,
                        can: 1,
                        trig2: 1,
                        block: [ONE, 0, 0, 0, 0, 15],
                        state: GROUND,
                    },
                ));
            }
        }
        for (tick, credit) in [(160, 26), (192, 26), (224, 26)] {
            run.push((
                tick,
                Mv::GetMoves {
                    conn: SERVER,
                    queue: 0,
                    credit,
                    first: 4,
                    control: PLAYER,
                },
            ));
        }
        run.push((
            256,
            Mv::Credit {
                conn: SERVER,
                ticks: 4,
                credit: 26,
                queue: 0,
                control: PLAYER,
            },
        ));
        run.push((
            256,
            Mv::Gate {
                conn: CLIENT,
                flags: 1,
                cur: 162,
                last: 130,
                credit: 2,
                force: 0,
                rate: 8,
                delay: 128,
            },
        ));
        run
    }

    /// Numbers a list of `(tick, record)` into rows.
    fn rows_of(list: Vec<(u64, Mv)>) -> Vec<Row> {
        list.into_iter()
            .enumerate()
            .map(|(index, (tick, mv))| Row {
                order: u64::try_from(index).unwrap() + 1,
                tick,
                cite: "bin:0x1".to_owned(),
                mv,
            })
            .collect()
    }

    /// The provenance records of a run with no actions.
    fn run_recs() -> Vec<Rec> {
        vec![
            Rec::text("exe_sha256", &[&"a".repeat(64)], "run"),
            Rec::text("prefs_file", &["present", "00"], "base/prefs.cs"),
            Rec::text("writes", &["0"], "run"),
        ]
    }

    /// Every rule and goal the synthetic run satisfies.
    fn goals() -> Goals {
        Goals::parse(
            "client_cadence yes\npacket_model yes\nqueue_model yes\nidle_gap yes\nmove_integrity yes\njump_rule yes\nsend_gate yes\nmoves_min 4\nframes_min 2\njumps_min 1 # one jump\n",
        )
        .unwrap()
    }

    /// The index of the `n`-th player tick of a run.
    fn ptick_at(run: &[(u64, Mv)], n: usize) -> usize {
        run.iter()
            .enumerate()
            .filter(|(_, (_, mv))| matches!(mv, Mv::PTick { .. }))
            .map(|(index, _)| index)
            .nth(n)
            .unwrap()
    }

    /// The first failing check of a mutated run: `(name, message)`.
    fn failure(mutate: impl FnOnce(&mut Vec<(u64, Mv)>)) -> (String, String) {
        let mut run = good();
        mutate(&mut run);
        let report = verify(&rows_of(run), &run_recs(), &goals());
        report
            .checks
            .iter()
            .find_map(|(name, outcome)| {
                outcome
                    .as_ref()
                    .err()
                    .map(|why| ((*name).to_owned(), why.clone()))
            })
            .unwrap_or_default()
    }

    /// The synthetic run passes every check.
    #[test]
    fn good_run_passes() {
        let report = verify(&rows_of(good()), &run_recs(), &goals());
        assert!(report.passed(), "{}", report.render());
        assert_eq!(report.checks.len(), 10);
    }

    /// A consumed id that is not the queue's front fails the queue model.
    #[test]
    fn wrong_id_defect() {
        let (name, why) = failure(|run| {
            let at = ptick_at(run, 0);
            if let Some((
                _,
                Mv::PTick {
                    mv: Some((id, _)), ..
                },
            )) = run.get_mut(at)
            {
                *id = 3;
            }
        });
        assert_eq!(name, "queue_model", "{why}");
        assert!(why.contains("model consumes id"), "{why}");
    }

    /// A tick the credit does not allow fails the queue model.
    #[test]
    fn credit_defect() {
        let (name, why) = failure(|run| {
            if let Some((_, Mv::GetMoves { credit, .. })) = run.get_mut(2) {
                *credit = 7;
            }
        });
        assert_eq!(name, "queue_model", "{why}");
        assert!(why.contains("credit 7"), "{why}");
    }

    /// A move that stays queued past its tick (the server ticks fewer moves than the credit allows) fails.
    #[test]
    fn missing_tick_defect() {
        let (name, why) = failure(|run| {
            let at = run
                .iter()
                .rposition(|(_, mv)| matches!(mv, Mv::PTick { .. }))
                .unwrap();
            let _ = run.remove(at);
        });
        assert_eq!(name, "queue_model", "{why}");
    }

    /// A packet that does not match its queue fails the packet model.
    #[test]
    fn packet_defect() {
        let (name, why) = failure(|run| {
            for (_, mv) in run.iter_mut() {
                if let Mv::Recv { next, .. } = mv {
                    *next = 9;
                }
            }
        });
        assert_eq!(name, "packet_model", "{why}");
        assert!(why.contains("max(0, 0 + 4)"), "{why}");
    }

    /// A delivery that is not immediate fails the packet model.
    #[test]
    fn deferred_delivery_defect() {
        let (name, why) = failure(|run| {
            let at = run
                .iter()
                .position(|(_, mv)| matches!(mv, Mv::RecvIn { .. }))
                .unwrap();
            run.insert(
                at,
                (
                    128,
                    Mv::Place {
                        player: PLAYER,
                        pos: [0; 3],
                    },
                ),
            );
        });
        assert_eq!(name, "packet_model", "{why}");
        assert!(why.contains("not deliver"), "{why}");
    }

    /// A skipped client tick on a short queue fails the cadence check.
    #[test]
    fn cadence_defect() {
        let (name, why) = failure(|run| {
            for (_, mv) in run.iter_mut() {
                if let Mv::Collect { ctick, size, .. } = mv
                    && *size == 3
                {
                    *ctick = 160;
                }
            }
        });
        assert_eq!(name, "client_cadence", "{why}");
    }

    /// A server move that differs from the collected one fails the integrity check.
    #[test]
    fn altered_move_defect() {
        let (name, why) = failure(|run| {
            let at = ptick_at(run, 1);
            if let Some((
                _,
                Mv::PTick {
                    mv: Some((_, m)), ..
                },
            )) = run.get_mut(at)
            {
                m.axes = [ONE, 0, 0];
            }
        });
        assert_eq!(name, "move_integrity", "{why}");
    }

    /// A controlled player ticked without a move fails the idle-gap check.
    #[test]
    fn idle_tick_defect() {
        let (name, why) = failure(|run| {
            let at = run
                .iter()
                .rposition(|(_, mv)| matches!(mv, Mv::Credit { .. }))
                .unwrap();
            run.insert(
                at,
                (
                    224,
                    Mv::PTick {
                        player: PLAYER,
                        disable: 0,
                        pos: [0; 3],
                        vel: [0; 3],
                        state: GROUND,
                        mv: None,
                    },
                ),
            );
        });
        assert_eq!(name, "idle_gap", "{why}");
    }

    /// A jump gate whose result contradicts `canJump` fails the jump rule.
    #[test]
    fn jump_rule_defect() {
        let (name, why) = failure(|run| {
            for (_, mv) in run.iter_mut() {
                if let Mv::JumpGate { state, .. } = mv {
                    state[3] = 5;
                }
            }
        });
        assert_eq!(name, "jump_rule", "{why}");
        assert!(why.contains("canJump returned 1"), "{why}");
    }

    /// `canJump` follows the decompiled conditions one by one.
    #[test]
    fn can_jump_conditions() {
        assert!(can_jump(&GROUND, 0));
        assert!(can_jump(&GROUND, ONE));
        assert!(!can_jump(&GROUND, 0x4000_0000));
        assert!(!can_jump(&[1, 0, 1, 0, ONE, 0], 0));
        assert!(!can_jump(&[0, 1, 1, 0, ONE, 0], 0));
        assert!(!can_jump(&[0, 0, 0, 0, ONE, 0], 0));
        assert!(!can_jump(&[0, 0, 1, 1, ONE, 0], 0));
        assert!(!can_jump(&[0, 0, 1, 0, ONE, 8], 0));
        assert!(!can_jump(&[0, 0, 1, 0, 0x7fc0_0000, 0], 0));
    }

    /// The packet skips moves sent four times, keeps one when all were, and holds 30 at most.
    #[test]
    fn packet_rule() {
        let queue: Vec<(u32, u32)> = vec![(5, 4), (6, 4), (7, 1), (8, 0)];
        assert_eq!(packet(5, &queue), (7, vec![7, 8]));
        let all_sent: Vec<(u32, u32)> = vec![(5, 4), (6, 5)];
        assert_eq!(packet(5, &all_sent), (6, vec![6]));
        let long: Vec<(u32, u32)> = (0..40).map(|id| (id, 0)).collect();
        assert_eq!(packet(0, &long).1.len(), 30);
        assert_eq!(packet(3, &[]), (3, Vec::new()));
    }

    /// A teleport is placed after the frame's ticks, and the next tick is the first the queue allows, at the placed position.
    #[test]
    #[expect(
        clippy::too_many_lines,
        reason = "one good run and four defects, each a literal list of records"
    )]
    fn places_rule() {
        let at = |x: f32| [x.to_bits(), 2.0_f32.to_bits(), 3.0_f32.to_bits()];
        let tick = |pos| Mv::PTick {
            player: PLAYER,
            disable: 0,
            pos,
            vel: [0; 3],
            state: GROUND,
            mv: Some((0, mv(false, 0))),
        };
        let frame = |last: u64| {
            (
                last,
                Mv::Frame {
                    delta: 128,
                    last_tick: last,
                    last_time: last,
                },
            )
        };
        let place = |x: f32| {
            (
                128,
                Mv::Place {
                    player: PLAYER,
                    pos: at(x),
                },
            )
        };
        let moves = |tick: u64, queue: u32, credit: u32| {
            (
                tick,
                Mv::GetMoves {
                    conn: SERVER,
                    queue,
                    credit,
                    first: 0,
                    control: PLAYER,
                },
            )
        };
        let goals = Goals::parse("place 1 2 3").unwrap();
        let check = |run: Vec<(u64, Mv)>| {
            verify(&rows_of(run), &run_recs(), &goals)
                .checks
                .into_iter()
                .find(|(name, _)| *name == "places")
                .map(|(_, outcome)| outcome)
                .unwrap()
        };
        let good = vec![
            frame(0),
            (0, tick(at(9.0))),
            place(1.0),
            frame(128),
            moves(128, 0, 30),
            moves(160, 2, 30),
            (160, tick(at(1.0))),
        ];
        assert_eq!(check(good.clone()), Ok(()));
        let report = verify(&rows_of(good), &run_recs(), &goals);
        assert!(
            report
                .findings
                .iter()
                .any(|line| line.contains("1 tick(s) later")),
            "{}",
            report.render()
        );
        // a tick that does not start at the placed position
        let interpolated = vec![
            frame(0),
            (0, tick(at(9.0))),
            place(1.0),
            frame(128),
            moves(128, 2, 30),
            (128, tick(at(5.0))),
        ];
        assert!(
            check(interpolated).is_err_and(|why| why.contains("must start at the placed position"))
        );
        // the first tick comes later than the first getmoves that allowed a move
        let late = vec![
            frame(0),
            (0, tick(at(9.0))),
            place(1.0),
            frame(128),
            moves(128, 2, 30),
            moves(160, 0, 30),
            (160, tick(at(1.0))),
        ];
        assert!(
            check(late).is_err_and(|why| why.contains("first later getmoves that allows a move"))
        );
        // a tick between the placement and the next frame
        let early = vec![
            frame(0),
            (0, tick(at(9.0))),
            place(1.0),
            (128, tick(at(1.0))),
            frame(128),
            moves(128, 2, 30),
        ];
        assert!(check(early).is_err_and(|why| why.contains("between its placement")));
        // no later getmoves allows a move at all
        let never = vec![
            frame(0),
            (0, tick(at(9.0))),
            place(1.0),
            frame(128),
            moves(128, 0, 30),
        ];
        assert!(check(never).is_err_and(|why| why.contains("allows a move")));
    }

    /// The outcome of the `queue_model` check on a hand-written run.
    fn queue_outcome(run: Vec<(u64, Mv)>) -> Result<(), String> {
        let goals = Goals::parse("queue_model yes")?;
        let outcome = verify(&rows_of(run), &run_recs(), &goals)
            .checks
            .into_iter()
            .find(|(name, _)| *name == "queue_model")
            .map_or_else(
                || Err("no queue_model check".to_owned()),
                |(_, outcome)| outcome,
            );
        // a hand-written run that consumes nothing has nothing else to say about the queue
        outcome.or_else(|why| {
            if why == "no move was consumed by the server" {
                Ok(())
            } else {
                Err(why)
            }
        })
    }

    /// A frame of one tick, a read of two moves, then `rest`.
    fn two_moves(rest: Vec<(u64, Mv)>) -> Vec<(u64, Mv)> {
        let mut run = vec![
            (
                0,
                Mv::Frame {
                    delta: 32,
                    last_tick: 0,
                    last_time: 0,
                },
            ),
            (
                0,
                Mv::RecvIn {
                    conn: SERVER,
                    flags: 0,
                    next: 0,
                    queue: 0,
                },
            ),
            (
                0,
                Mv::Recv {
                    conn: SERVER,
                    flags: 0,
                    next: 2,
                    queue: 2,
                    credit: 30,
                    first: 0,
                    ids: vec![0, 1],
                },
            ),
        ];
        run.extend(rest);
        run
    }

    /// The getmoves of the control object `control`.
    fn control_moves(control: u32) -> (u64, Mv) {
        (
            0,
            Mv::GetMoves {
                conn: SERVER,
                queue: 2,
                credit: 30,
                first: 0,
                control,
            },
        )
    }

    /// A player-tick row with a move.
    fn player_move(id: u32) -> (u64, Mv) {
        (
            0,
            Mv::PTick {
                player: PLAYER,
                disable: 0,
                pos: [0; 3],
                vel: [0; 3],
                state: GROUND,
                mv: Some((id, mv(false, 0))),
            },
        )
    }

    /// A non-player control object (a camera before the player spawns) takes the moves with no player tick.
    #[test]
    fn camera_control_has_no_player_tick() {
        let camera = 0x0400_0000;
        let run = two_moves(vec![control_moves(camera)]);
        assert_eq!(queue_outcome(run.clone()), Ok(()));
        // ... but a player tick with those moves is a defect
        let mut ticked = run;
        ticked.extend([player_move(0)]);
        assert!(
            queue_outcome(ticked)
                .is_err_and(|why| why.contains("without a getmoves that allowed it"))
        );
    }

    /// When a player is the control object its moves must be ticked.
    #[test]
    fn player_control_needs_ticks() {
        let seen = (
            0,
            Mv::PTick {
                player: PLAYER,
                disable: 0,
                pos: [0; 3],
                vel: [0; 3],
                state: GROUND,
                mv: None,
            },
        );
        let missing = two_moves(vec![seen.clone(), control_moves(PLAYER)]);
        assert!(queue_outcome(missing).is_err_and(|why| why.contains("move 0 of 2")));
        let good = two_moves(vec![
            seen,
            control_moves(PLAYER),
            player_move(0),
            player_move(1),
        ]);
        assert_eq!(queue_outcome(good), Ok(()));
    }

    /// `incMoveCredit` with no control object zeroes the queue (`bin:0x48d1bf`); a later read starts from nothing.
    #[test]
    fn credit_zeroes_the_queue_without_a_control_object() {
        let credit = |control| {
            (
                32,
                Mv::Credit {
                    conn: SERVER,
                    ticks: 1,
                    credit: 30,
                    queue: 2,
                    control,
                },
            )
        };
        let recv_in = |queue| {
            (
                32,
                Mv::RecvIn {
                    conn: SERVER,
                    flags: 0,
                    next: 2,
                    queue,
                },
            )
        };
        assert_eq!(
            queue_outcome(two_moves(vec![credit(0), recv_in(0)])),
            Ok(())
        );
        assert!(
            queue_outcome(two_moves(vec![credit(0), recv_in(2)]))
                .is_err_and(|why| why.contains("the model has 0"))
        );
        // with a control object the queue stays
        assert_eq!(
            queue_outcome(two_moves(vec![credit(PLAYER), recv_in(2)])),
            Ok(())
        );
    }

    /// The outcome of the `send_gate` check.
    fn gate_outcome(mutate: impl FnOnce(&mut Vec<(u64, Mv)>)) -> Result<(), String> {
        let mut run = good();
        mutate(&mut run);
        let goals = Goals::parse("send_gate yes")?;
        verify(&rows_of(run), &run_recs(), &goals)
            .checks
            .into_iter()
            .find(|(name, _)| *name == "send_gate")
            .map_or_else(
                || Err("no send_gate check".to_owned()),
                |(_, outcome)| outcome,
            )
    }

    /// The send gate: delay, credit, last-send time and the packet that follows a passing check.
    #[test]
    fn send_gate_rule() {
        assert_eq!(gate_outcome(|_| {}), Ok(()));
        // the delay word is not 1024 / rate
        let why = gate_outcome(|run| {
            for (_, mv) in run.iter_mut() {
                if let Mv::Gate { delay, .. } = mv {
                    *delay = 100;
                }
            }
        });
        assert!(why.is_err_and(|why| why.contains("delay = 1024 / rate")));
        // a rate outside 8..32 is clamped by the engine, so a raw word of 4 is impossible
        let why = gate_outcome(|run| {
            for (_, mv) in run.iter_mut() {
                if let Mv::Gate { rate, delay, .. } = mv {
                    *rate = 4;
                    *delay = 256;
                }
            }
        });
        assert!(why.is_err());
        // a packet is sent without a passing check
        let why = gate_outcome(|run| run.retain(|(_, mv)| !matches!(mv, Mv::GatePass { .. })));
        assert!(
            why.is_err_and(|why| why.contains("send record(s) after a check that built no packet"))
        );
        // a packet is built before the delay has passed
        let why = gate_outcome(|run| {
            let at = run
                .iter()
                .rposition(|(_, mv)| matches!(mv, Mv::Gate { .. }))
                .unwrap();
            run.insert(
                at + 1,
                (
                    256,
                    Mv::GatePass {
                        conn: CLIENT,
                        flags: 1,
                        cur: 162,
                        last: 130,
                        credit: 34,
                    },
                ),
            );
        });
        assert!(why.is_err_and(|why| why.contains("the gate needs 256 ms")));
        // the credit the previous check left is not the one the next check reads
        let why = gate_outcome(|run| {
            if let Some((_, Mv::Gate { credit, .. })) = run
                .iter_mut()
                .rev()
                .find(|(_, mv)| matches!(mv, Mv::Gate { .. }))
            {
                *credit = 3;
            }
        });
        assert!(why.is_err_and(|why| why.contains("the previous check left")));
        // the credit after a passing check is credit - last - delay + curTime
        let why = gate_outcome(|run| {
            for (_, mv) in run.iter_mut() {
                if let Mv::GatePass { credit, .. } = mv {
                    *credit = 9;
                }
            }
        });
        assert!(why.is_err_and(|why| why.contains("bin:0x5edcce")));
    }

    /// The scenario parser rejects unknown keys and bad counts.
    #[test]
    fn scenario_parsing() {
        assert!(Goals::parse("jumps_min x").is_err());
        assert!(Goals::parse("teleport 1 2 3").is_err());
        assert!(Goals::parse("place 1 2").is_err());
        assert!(Goals::parse("queue_model no").is_err());
        assert_eq!(Goals::parse("# nothing\n").unwrap(), Goals::default());
    }

    /// The T-082 scenario file parses (`#[ignore]`d when `work/` is absent, as the asset tests are).
    #[test]
    #[ignore = "reads work/t-082/scenario.txt (git-ignored)"]
    #[cfg(not(target_arch = "wasm32"))]
    fn t082_scenario_file_parses() {
        let path =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/t-082/scenario.txt");
        let text = std::fs::read_to_string(path).unwrap();
        let goals = Goals::parse(&text).unwrap();
        assert_eq!(goals.places.len(), 3);
        assert_eq!(goals.rules.len(), 7);
        assert_eq!(goals.jumps_min, Some(2));
        assert_eq!(goals.moves_min, Some(200));
    }
}
