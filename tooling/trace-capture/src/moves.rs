//! The move-pipeline stream `moves.txt` (T-082): its record types and the parser.
//!
//! T-049's walk and fall replay needed a fitted three-tick move delay. This file records the original's own move
//! pipeline, stamped with move ids, so the delay is derived rather than fitted. It is a second file next to the T-005
//! `events.txt` (whose grammar and checks stay as they were): one run-wide stream, in execution order, written by
//! `trace-moves capture` and read by `trace-moves verify` ([`crate::move_checks`]).
//!
//! Every record carries `<order> <tick>` first (decimal): `order` counts 1, 2, 3 without gaps and is the only value the
//! recorder writes itself; `tick` is the raw server `ProcessList::lastTick` (`bin:0x93c828`, `0x93c5b8 + 0x270`, a
//! multiple of 32 ms) read in the same debugger stop. Every other value is a raw read of a register or memory at the
//! cited address (an `f32` or word as `0x%08x`, a flag as `0`/`1`); the recorder computes no field. Only `action` is not
//! an engine read: it repeats what the action file declared. Server objects are told from ghosts by the object flags
//! (`+0x40`, bit 1 set for a ghost, `bin:0x4b5a90+0x40`), and a connection by its `+0xf4` word (bit 0 set for the
//! connection to the server, `bin:0x48d3b0`: `test [ecx+0xf4],1`).
//!
//! **Connection layout** (the move queue of `GameConnection`, read from `pushMove` `bin:0x48d660`, `moveWritePacket`
//! `bin:0x48d270`, `moveReadPacket` `bin:0x48d480` and `getMoveList` `bin:0x48d3b0`): `+0x500` the next move id to send
//! (client) or to expect (server), `+0x508` the id of the queue's first move, `+0x50c` the server's move credit,
//! `+0x524` the queue size, `+0x52c` the queue base; a queue entry is `0x44` bytes (17 words) with the move id at `+0x30`
//! and the send count at `+0x34`.
//!
//! | Record | Values after `<order> <tick>` | Read at (`bin:`) |
//! | --- | --- | --- |
//! | `frame` | `<delta> <last_tick> <last_time>` (decimal ms) | `0x48df70` entry, `ECX == 0x93c5b8`: `[esp+4]`, `ECX+0x270`, `ECX+0x274` |
//! | `collect` | `<conn> <ctick> <first> <size> <move: 15 tokens>` | `0x48d660` entry (`pushMove`): `ECX`, client `lastTick` `0x93caa8`, `ECX+0x508`, `ECX+0x524`, the move at `[esp+4]`; the id the engine assigns is `first + size` |
//! | `send` | `<conn> <flags> <next> <size> <first> <ctime> <n> <id>:<sendcount>...` | `0x48d270` entry (`moveWritePacket`): `ECX`, `+0xf4`, `+0x500`, `+0x524`, `+0x508`, client `lastTime` `0x93caac`, then every queue entry's `+0x30`, `+0x34` |
//! | `rate` | `<rate> <delay>` | once, at the first `send`: `0x904148`, `0x90414c` (the packet rate and delay of a connection to the server, `bin:0x5ebba0`, `bin:0x5edbc0`) |
//! | `recv_in` | `<conn> <flags> <next> <queue>` | `0x48d480` entry (`moveReadPacket`): `ECX`, `+0xf4`, `+0x500`, `+0x524` |
//! | `recv` | `<conn> <flags> <next> <queue> <credit> <first> <n> <id>...` | `0x48d57b` and `0x48d596` (the two returns, `EBX` is the connection): `+0xf4`, `+0x500`, `+0x524`, `+0x50c`, `+0x508`, every queue entry's `+0x30` |
//! | `getmoves` | `<conn> <queue> <credit> <first> <control>` | `0x48d3b0` entry (`getMoveList`), server connection only: `ECX`, `+0x524`, `+0x50c`, `+0x508`, the control object `+0x348` (`bin:0x48de3c`) |
//! | `credit` | `<conn> <ticks> <credit> <queue> <control>` | `0x48d1a0` entry (`incMoveCredit`, called from `advanceServerTime` `bin:0x48e062`), server connection only: `ECX`, `[esp+4]`, `+0x50c`, `+0x524`, `+0x348` (the queue is zeroed after the call when it is 0, `bin:0x48d1bf..0x48d1c8`) |
//! | `gate` | `<conn> <flags> <cur> <last> <credit> <force> <rate> <delay>` | `0x5edbcc` (`NetConnection::checkPacketSend` `0x5edbc0`, after `call 0x402077`), connection to the server only: `ESI`, `+0xf4`, `EAX` = `curTime`, `+0xfc`, `+0x134`, the force byte `[esp+0x18]`, `0x904148`, `0x90414c` |
//! | `gate_pass` | `<conn> <flags> <cur> <last> <credit>` | `0x5edd0d` (the instruction after the `windowFull` test `0x5edd05..0x5edd07`, reached only when a packet is built): `ESI`, `+0xf4`, `EBX` = `curTime`, `+0xfc` (not yet stored, `0x5edd2e`), `+0x134` |
//! | `ptick` | `<player> <disable> <pos x y z> <vel x y z> <j0..j5> <move>` | `0x4b0120` entry (`Player::processTick`), server player only: `ECX`, `+0x830`, `+0xa8/+0xb8/+0xc8`, `+0x850/+0x854/+0x858`, `+0x6d0/+0x6f4/+0x870/+0x878/+0x678/+0x88c`, and the move at `[esp+4]` |
//! | `place` | `<player> <x y z>` | `0x4a5d90` entry (`Player::setTransform`), server player only: `ECX`, the matrix at `[esp+4]`: `+0xc`, `+0x1c`, `+0x2c` (the reads at `0x4a5da8..0x4a5db6`) |
//! | `jump_gate` | `<player> <id> <can> <trig2> <db0..db5> <j0..j5>` | `0x4ad171` (`updateMove`, the instruction after the call of `canJump` `0x4a1670` at `0x4ad16c`), server player only: `EBP`, the move `EDI` (`+0x30` id, `+0x3d` trigger 2), `AL`, the datablock `[EBP+0x8e4]` words `+0x370/+0x374/+0x378/+0x37c/+0x380/+0x388`, and the six player words as for `ptick` |
//! | `action` | `<index> <bot> <call>` | the `Con::evaluate` of an `--action-dir` file; cites its declared `script:` effect |
//!
//! A `<move>` is `null` (no move) or the move's id and the 15 tokens of [`crate::events::Move`] (`x y z yaw pitch roll`
//! as `f32` bit words, then `freelook fp blimp t0 t1 t2 t3 t4 t5`). `collect` has no id token: the move has not been
//! given one when `pushMove` is entered; its id is `first + size` (`bin:0x48d665..0x48d681`, and the store at `0x48d6d3`).
//!
//! The six player words `j0..j5` are `canJump`'s own inputs (`bin:0x4a1670`): `+0x6d0`, `+0x6f4` must be 0, `+0x870`
//! must be 1, `+0x878` must be 0, `+0x678` (the energy) must not be below the datablock's `+0x378`, and `+0x88c` must be
//! below 8. They are recorded as raw words, so the verifier re-derives `canJump` from them.

use crate::events::Move;
use crate::trace::{Rec, parse_word};

/// Number of `ptick`/`jump_gate` player words (`j0..j5`).
pub const JUMP_WORDS: usize = 6;

/// The six player words `canJump` reads.
pub type JumpState = [u32; JUMP_WORDS];

/// One record of `moves.txt`, typed.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Mv {
    /// A server frame (`ProcessList::advanceServerTime`).
    Frame {
        /// Milliseconds the frame advances.
        delta: u64,
        /// The last processed tick time (`+0x270`), a multiple of 32.
        last_tick: u64,
        /// The last frame time (`+0x274`).
        last_time: u64,
    },
    /// A move collected by the client (`pushMove`).
    Collect {
        /// The client's connection to the server.
        conn: u32,
        /// The client process list's `lastTick`.
        ctick: u32,
        /// The queue's first move id (`+0x508`).
        first: u32,
        /// The queue size before the push (`+0x524`).
        size: u32,
        /// The move.
        mv: Move,
    },
    /// A client packet being written (`moveWritePacket`).
    Send {
        /// The client's connection.
        conn: u32,
        /// The `+0xf4` word.
        flags: u32,
        /// The next id to send (`+0x500`).
        next: u32,
        /// The queue size.
        size: u32,
        /// The queue's first move id (`+0x508`).
        first: u32,
        /// The client process list's `lastTime` (`0x93caac`).
        ctime: u32,
        /// `(id, send count)` of every queue entry, front first.
        queue: Vec<(u32, u32)>,
    },
    /// The packet rate and delay words, read once.
    Rate {
        /// `0x904148`.
        rate: u32,
        /// `0x90414c`.
        delay: u32,
    },
    /// A server connection entering `moveReadPacket`.
    RecvIn {
        /// The server's connection.
        conn: u32,
        /// The `+0xf4` word.
        flags: u32,
        /// The next id expected (`+0x500`).
        next: u32,
        /// The queue size.
        queue: u32,
    },
    /// A server connection leaving `moveReadPacket`.
    Recv {
        /// The server's connection.
        conn: u32,
        /// The `+0xf4` word.
        flags: u32,
        /// The next id expected (`+0x500`).
        next: u32,
        /// The queue size.
        queue: u32,
        /// The move credit (`+0x50c`).
        credit: u32,
        /// The queue's first move id (`+0x508`).
        first: u32,
        /// The id of every queue entry, front first.
        ids: Vec<u32>,
    },
    /// `getMoveList` on a server connection.
    GetMoves {
        /// The server's connection.
        conn: u32,
        /// The queue size.
        queue: u32,
        /// The move credit.
        credit: u32,
        /// The queue's first move id.
        first: u32,
        /// The connection's control object (`+0x348`).
        control: u32,
    },
    /// `incMoveCredit` on a server connection.
    Credit {
        /// The server's connection.
        conn: u32,
        /// The tick count added.
        ticks: u32,
        /// The credit before the call.
        credit: u32,
        /// The queue size.
        queue: u32,
        /// The connection's control object (`+0x348`); the queue is zeroed after the call when it is 0.
        control: u32,
    },
    /// `NetConnection::checkPacketSend` on the connection to the server, before its gate.
    Gate {
        /// The connection.
        conn: u32,
        /// The `+0xf4` word.
        flags: u32,
        /// `curTime`, in milliseconds.
        cur: u32,
        /// The time of the last packet (`+0xfc`).
        last: u32,
        /// The send credit (`+0x134`).
        credit: u32,
        /// The force byte of the call.
        force: u32,
        /// The packet rate word (`0x904148`).
        rate: u32,
        /// The delay word (`0x90414c`).
        delay: u32,
    },
    /// A packet being built after the gate and the `windowFull` test.
    GatePass {
        /// The connection.
        conn: u32,
        /// The `+0xf4` word.
        flags: u32,
        /// `curTime`.
        cur: u32,
        /// The time of the last packet (`+0xfc`, before the store).
        last: u32,
        /// The send credit after the gate's update (`+0x134`).
        credit: u32,
    },
    /// `Player::processTick` of a server player.
    PTick {
        /// The player object word.
        player: u32,
        /// `disableMove` (`+0x830`) as the raw word.
        disable: u32,
        /// Position words (`+0xa8`, `+0xb8`, `+0xc8`).
        pos: [u32; 3],
        /// Velocity words (`+0x850..`).
        vel: [u32; 3],
        /// The six `canJump` player words.
        state: JumpState,
        /// The move id and move, `None` for a null pointer.
        mv: Option<(u32, Move)>,
    },
    /// `Player::setTransform` of a server player.
    Place {
        /// The player object word.
        player: u32,
        /// Position words from the matrix.
        pos: [u32; 3],
    },
    /// The result of `canJump` inside `updateMove`.
    JumpGate {
        /// The player object word.
        player: u32,
        /// The move id (`+0x30`).
        id: u32,
        /// `canJump`'s `AL`.
        can: u32,
        /// The move's trigger 2 byte (`+0x3d`).
        trig2: u32,
        /// Datablock words `+0x370, +0x374, +0x378, +0x37c, +0x380, +0x388`.
        block: [u32; JUMP_WORDS],
        /// The six `canJump` player words.
        state: JumpState,
    },
    /// An injected action (one effect of one player).
    Action {
        /// 1-based index of the `write` record of `run.txt`.
        index: u32,
        /// The player object word.
        bot: u32,
        /// The declared effect call.
        call: String,
    },
}

impl Mv {
    /// The record kind as written in the file.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Frame { .. } => "frame",
            Self::Collect { .. } => "collect",
            Self::Send { .. } => "send",
            Self::Rate { .. } => "rate",
            Self::RecvIn { .. } => "recv_in",
            Self::Recv { .. } => "recv",
            Self::GetMoves { .. } => "getmoves",
            Self::Credit { .. } => "credit",
            Self::Gate { .. } => "gate",
            Self::GatePass { .. } => "gate_pass",
            Self::PTick { .. } => "ptick",
            Self::Place { .. } => "place",
            Self::JumpGate { .. } => "jump_gate",
            Self::Action { .. } => "action",
        }
    }
}

/// One typed line of `moves.txt`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Row {
    /// 1-based position in the file.
    pub order: u64,
    /// Raw server tick the record was read at.
    pub tick: u64,
    /// The citation.
    pub cite: String,
    /// The record.
    pub mv: Mv,
}

/// Reads the values of one record in order.
struct Cursor<'a> {
    /// The record.
    rec: &'a Rec,
    /// Index of the next value.
    at: usize,
}

impl<'a> Cursor<'a> {
    /// The next value as text.
    fn token(&mut self, name: &str) -> Result<&'a str, String> {
        let token = self
            .rec
            .vals
            .get(self.at)
            .ok_or_else(|| format!("field {name}: missing"))?;
        self.at += 1;
        Ok(token.as_str())
    }

    /// The next value as a decimal integer.
    fn dec(&mut self, name: &str) -> Result<u64, String> {
        let token = self.token(name)?;
        token
            .parse()
            .map_err(|_| format!("field {name}: {token:?} is not a decimal integer"))
    }

    /// The next value as a `0x` word.
    fn word(&mut self, name: &str) -> Result<u32, String> {
        let token = self.token(name)?;
        parse_word(token).map_err(|_| format!("field {name}: {token:?} is not a 0x word"))
    }

    /// The next value as a decimal that fits 32 bits.
    fn dec32(&mut self, name: &str) -> Result<u32, String> {
        let value = self.dec(name)?;
        u32::try_from(value).map_err(|_| format!("field {name}: {value} does not fit 32 bits"))
    }

    /// The next three words.
    fn words3(&mut self, name: &str) -> Result<[u32; 3], String> {
        Ok([self.word(name)?, self.word(name)?, self.word(name)?])
    }

    /// The next six words.
    fn words6(&mut self, name: &str) -> Result<[u32; JUMP_WORDS], String> {
        Ok([
            self.word(name)?,
            self.word(name)?,
            self.word(name)?,
            self.word(name)?,
            self.word(name)?,
            self.word(name)?,
        ])
    }

    /// The next value as `0` or `1`.
    fn flag(&mut self, name: &str) -> Result<bool, String> {
        match self.token(name)? {
            "0" => Ok(false),
            "1" => Ok(true),
            other => Err(format!("field {name}: {other:?} is not 0 or 1")),
        }
    }

    /// The 15 tokens of a move.
    fn move15(&mut self) -> Result<Move, String> {
        let axes = self.words3("axis")?;
        let angles = self.words3("angle")?;
        let free_look = self.flag("freelook")?;
        let fp = self.flag("fp")?;
        let blimp = self.flag("blimp")?;
        let mut triggers = [false; 6];
        for trigger in &mut triggers {
            *trigger = self.flag("trigger")?;
        }
        Ok(Move {
            axes,
            angles,
            free_look,
            fp,
            blimp,
            triggers,
        })
    }

    /// A move field: `null`, or the id and 15 tokens.
    fn id_move(&mut self) -> Result<Option<(u32, Move)>, String> {
        if self
            .rec
            .vals
            .get(self.at)
            .is_some_and(|token| token == "null")
        {
            self.at += 1;
            return Ok(None);
        }
        let id = self.dec32("move id")?;
        Ok(Some((id, self.move15()?)))
    }

    /// Fails when values are left over.
    fn finish(&self) -> Result<(), String> {
        let extra = self.rec.vals.len().saturating_sub(self.at);
        if extra == 0 {
            Ok(())
        } else {
            Err(format!("{extra} extra value(s)"))
        }
    }
}

/// Reads an `<id>:<sendcount>` token.
fn id_count(token: &str) -> Result<(u32, u32), String> {
    let (id, count) = token
        .split_once(':')
        .ok_or_else(|| format!("{token:?} is not <id>:<sendcount>"))?;
    let id = id.parse().map_err(|_| format!("{token:?}: bad id"))?;
    let count = count
        .parse()
        .map_err(|_| format!("{token:?}: bad send count"))?;
    Ok((id, count))
}

/// Reads the packet and server-queue records (`send` to `credit`) after `<order> <tick>`.
fn pipeline_record(rec: &Rec, cur: &mut Cursor<'_>) -> Result<Mv, String> {
    Ok(match rec.key.as_str() {
        "send" => {
            let conn = cur.word("conn")?;
            let flags = cur.word("flags")?;
            let next = cur.dec32("next")?;
            let size = cur.dec32("size")?;
            let first = cur.dec32("first")?;
            let ctime = cur.dec32("ctime")?;
            let n = cur.dec32("n")?;
            let mut queue = Vec::new();
            for _ in 0..n {
                queue.push(id_count(cur.token("id:sendcount")?)?);
            }
            Mv::Send {
                conn,
                flags,
                next,
                size,
                first,
                ctime,
                queue,
            }
        }
        "rate" => Mv::Rate {
            rate: cur.dec32("rate")?,
            delay: cur.dec32("delay")?,
        },
        "recv_in" => Mv::RecvIn {
            conn: cur.word("conn")?,
            flags: cur.word("flags")?,
            next: cur.dec32("next")?,
            queue: cur.dec32("queue")?,
        },
        "recv" => {
            let conn = cur.word("conn")?;
            let flags = cur.word("flags")?;
            let next = cur.dec32("next")?;
            let queue = cur.dec32("queue")?;
            let credit = cur.dec32("credit")?;
            let first = cur.dec32("first")?;
            let n = cur.dec32("n")?;
            let mut ids = Vec::new();
            for _ in 0..n {
                ids.push(cur.dec32("id")?);
            }
            Mv::Recv {
                conn,
                flags,
                next,
                queue,
                credit,
                first,
                ids,
            }
        }
        "getmoves" => Mv::GetMoves {
            conn: cur.word("conn")?,
            queue: cur.dec32("queue")?,
            credit: cur.dec32("credit")?,
            first: cur.dec32("first")?,
            control: cur.word("control")?,
        },
        "credit" => Mv::Credit {
            conn: cur.word("conn")?,
            ticks: cur.dec32("ticks")?,
            credit: cur.dec32("credit")?,
            queue: cur.dec32("queue")?,
            control: cur.word("control")?,
        },
        "gate" => Mv::Gate {
            conn: cur.word("conn")?,
            flags: cur.word("flags")?,
            cur: cur.dec32("cur")?,
            last: cur.dec32("last")?,
            credit: cur.dec32("credit")?,
            force: cur.dec32("force")?,
            rate: cur.dec32("rate")?,
            delay: cur.dec32("delay")?,
        },
        "gate_pass" => Mv::GatePass {
            conn: cur.word("conn")?,
            flags: cur.word("flags")?,
            cur: cur.dec32("cur")?,
            last: cur.dec32("last")?,
            credit: cur.dec32("credit")?,
        },
        other => return Err(format!("unknown record kind {other:?}")),
    })
}

/// Reads the record kind and its values after `<order> <tick>`.
fn record(rec: &Rec, cur: &mut Cursor<'_>) -> Result<Mv, String> {
    Ok(match rec.key.as_str() {
        "frame" => Mv::Frame {
            delta: cur.dec("delta")?,
            last_tick: cur.dec("last_tick")?,
            last_time: cur.dec("last_time")?,
        },
        "collect" => Mv::Collect {
            conn: cur.word("conn")?,
            ctick: cur.dec32("ctick")?,
            first: cur.dec32("first")?,
            size: cur.dec32("size")?,
            mv: cur.move15()?,
        },
        "ptick" => Mv::PTick {
            player: cur.word("player")?,
            disable: cur.word("disable")?,
            pos: cur.words3("pos")?,
            vel: cur.words3("vel")?,
            state: cur.words6("state")?,
            mv: cur.id_move()?,
        },
        "place" => Mv::Place {
            player: cur.word("player")?,
            pos: cur.words3("pos")?,
        },
        "jump_gate" => Mv::JumpGate {
            player: cur.word("player")?,
            id: cur.dec32("id")?,
            can: cur.dec32("can")?,
            trig2: cur.dec32("trig2")?,
            block: cur.words6("datablock")?,
            state: cur.words6("state")?,
        },
        "action" => Mv::Action {
            index: cur.dec32("index")?,
            bot: cur.word("bot")?,
            call: cur.token("call")?.to_owned(),
        },
        _ => return pipeline_record(rec, cur),
    })
}

/// Parses the records of a `moves.txt`.
///
/// # Errors
///
/// Returns the 1-based record number and what is wrong with it.
pub fn parse_rows(recs: &[Rec]) -> Result<Vec<Row>, String> {
    let mut rows = Vec::with_capacity(recs.len());
    for (index, rec) in recs.iter().enumerate() {
        let number = index + 1;
        let fail = |why: String| format!("moves record {number} ({}): {why}", rec.key);
        let mut cur = Cursor { rec, at: 0 };
        let order = cur.dec("order").map_err(fail)?;
        let tick = cur.dec("tick").map_err(fail)?;
        let mv = record(rec, &mut cur).map_err(fail)?;
        cur.finish().map_err(fail)?;
        rows.push(Row {
            order,
            tick,
            cite: rec.cite.clone(),
            mv,
        });
    }
    Ok(rows)
}

#[cfg(test)]
/// Tests the grammar.
mod tests {
    use super::{Mv, parse_rows};
    use crate::trace::Rec;

    /// A record from tokens.
    fn rec(key: &str, vals: &[&str]) -> Rec {
        Rec::text(key, vals, "bin:0x1")
    }

    /// The 15 tokens of a zero move.
    const ZERO_MOVE: [&str; 15] = [
        "0x00000000",
        "0x00000000",
        "0x00000000",
        "0x00000000",
        "0x00000000",
        "0x00000000",
        "0",
        "0",
        "0",
        "0",
        "0",
        "1",
        "0",
        "0",
        "0",
    ];

    /// Every record kind parses to its type and a bad one names the record.
    #[test]
    fn grammar() {
        let mut collect = vec!["1", "0", "0x01000000", "5", "7", "2"];
        collect.extend(ZERO_MOVE);
        let mut ptick = vec!["2", "0", "0xaaaa0000", "0x00000000"];
        ptick.extend(["0x3f800000"; 6]);
        ptick.extend(["0x0", "0x0", "0x1", "0x0", "0x3f800000", "0x1"]);
        ptick.push("9");
        ptick.extend(ZERO_MOVE);
        let rows = parse_rows(&[
            rec("collect", &collect),
            rec("ptick", &ptick),
            rec(
                "send",
                &[
                    "3",
                    "0",
                    "0x01000000",
                    "0x1",
                    "5",
                    "2",
                    "5",
                    "1000",
                    "2",
                    "5:1",
                    "6:0",
                ],
            ),
            rec(
                "recv",
                &["4", "0", "0x01000000", "0x0", "7", "2", "30", "5", "1", "5"],
            ),
            rec(
                "getmoves",
                &["5", "0", "0x01000000", "1", "30", "5", "0x03000000"],
            ),
        ])
        .unwrap();
        assert!(matches!(
            rows.first().map(|row| &row.mv),
            Some(Mv::Collect {
                first: 7,
                size: 2,
                ..
            })
        ));
        assert!(matches!(
            rows.get(1).map(|row| &row.mv),
            Some(Mv::PTick {
                mv: Some((9, _)),
                ..
            })
        ));
        assert!(matches!(
            rows.get(2).map(|row| &row.mv),
            Some(Mv::Send { queue, .. }) if queue == &vec![(5, 1), (6, 0)]
        ));
        let bad = parse_rows(&[rec("getmoves", &["1", "0", "0x1", "1", "30", "5"])]);
        assert!(bad.is_err_and(|why| why.contains("moves record 1") && why.contains("control")));
        assert!(parse_rows(&[rec("collect", &["1", "0", "x"])]).is_err());
        assert!(parse_rows(&[rec("nonsense", &["1", "0"])]).is_err());
    }
}
