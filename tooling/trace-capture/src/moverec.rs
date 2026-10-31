//! The recorder of `moves.txt` (T-082): one debugger stop in, records out.
//!
//! The grammar and the engine address each record is read from are in [`crate::moves`]; this module only reads. Every
//! field except `order` is a raw read of a register or of memory at the cited address, formatted as the grammar says;
//! the recorder computes no field. Like [`crate::evrec`] (whose stop parser it shares), it runs one GDB *stop script*
//! per stop: the registers, the raw server `lastTick` and, for the program counter that stopped, the reads of that
//! record, so one round trip gives everything a record needs. The checks that turn the stream into an answer are in
//! [`crate::move_checks`].
//!
//! The breakpoints are stock-function entries and returns of the move pipeline (`GameConnection::pushMove`,
//! `moveWritePacket`, `moveReadPacket`, `getMoveList`, `incMoveCredit`), `Player::processTick`, `Player::setTransform`
//! and the `canJump` result in `Player::updateMove`. `moveReadPacket` has no register that holds the connection at
//! its returns (`ECX` holds the stack-cookie value there), so the record is read at the two instructions before the
//! register pops, `bin:0x48d57b` and `bin:0x48d596`, where `EBX` is still the connection.

use crate::evrec::{SERVER_LIST, Stop, move_tokens};
use crate::recorder::CaptureError;
use crate::trace::{Rec, word_text};

/// `ProcessList::advanceServerTime` entry (`ECX` list, `[esp+4]` delta).
pub const FRAME: u32 = 0x0048_df70;
/// `GameConnection::pushMove` entry (`ECX` connection, `[esp+4]` the move).
pub const PUSH_MOVE: u32 = 0x0048_d660;
/// `GameConnection::moveWritePacket` entry (`ECX` connection).
pub const WRITE_PACKET: u32 = 0x0048_d270;
/// `GameConnection::moveReadPacket` entry (`ECX` connection).
pub const READ_ENTRY: u32 = 0x0048_d480;
/// `moveReadPacket`, after the final `add [ebx+0x500],eax` of the append path (`EBX` connection).
pub const READ_APPENDED: u32 = 0x0048_d57b;
/// `moveReadPacket`, after the final `add [ebx+0x500],edi` of the no-append path (`EBX` connection).
pub const READ_NONE: u32 = 0x0048_d596;
/// `GameConnection::getMoveList` entry (`ECX` connection).
pub const GET_MOVES: u32 = 0x0048_d3b0;
/// `GameConnection::incMoveCredit` entry (`ECX` connection, `[esp+4]` ticks).
pub const INC_CREDIT: u32 = 0x0048_d1a0;
/// `Player::processTick` entry (`ECX` player, `[esp+4]` the move).
pub const PLAYER_TICK: u32 = 0x004b_0120;
/// `Player::setTransform` entry (`ECX` player, `[esp+4]` the matrix).
pub const SET_TRANSFORM: u32 = 0x004a_5d90;
/// `Player::updateMove`, the instruction after the call of `canJump` (`EBP` player, `EDI` move, `AL` result).
pub const JUMP_GATE: u32 = 0x004a_d171;
/// `NetConnection::checkPacketSend` after `curTime` is read (`ESI` connection, `EAX` the time).
pub const GATE_CHECK: u32 = 0x005e_dbcc;
/// `checkPacketSend`, the instruction after the `windowFull` test: a packet is built (`ESI` connection, `EBX` the time).
pub const GATE_PASS: u32 = 0x005e_dd0d;
/// The client process list's `lastTick` (`0x93c838 + 0x270`; `clientProcess` `bin:0x484013` passes `0x93c838`).
pub const CLIENT_TICK: u32 = 0x0093_caa8;
/// The client process list's `lastTime` (`0x93c838 + 0x274`).
pub const CLIENT_TIME: u32 = 0x0093_caac;
/// The packet rate word of a connection to the server (`bin:0x5ebba0`).
pub const RATE_WORD: u32 = 0x0090_4148;
/// The packet delay word of a connection to the server (`bin:0x5edbc0`).
pub const DELAY_WORD: u32 = 0x0090_414c;

/// Every address the recorder breaks at.
pub const BREAKPOINTS: [u32; 13] = [
    FRAME,
    PUSH_MOVE,
    WRITE_PACKET,
    READ_ENTRY,
    READ_APPENDED,
    READ_NONE,
    GET_MOVES,
    INC_CREDIT,
    PLAYER_TICK,
    SET_TRANSFORM,
    JUMP_GATE,
    GATE_CHECK,
    GATE_PASS,
];

/// The most queue entries one record reads (the client queue holds a few dozen at most).
pub const QUEUE_LIMIT: usize = 128;

/// Counters the driver's `when` conditions read.
#[derive(Clone, Copy, Debug, Default)]
pub struct Progress {
    /// Distinct server players seen.
    pub players: usize,
    /// `collect` records.
    pub collects: usize,
    /// `send` records.
    pub sends: usize,
    /// `place` records of server players made after the first player tick with a move, which is when the player is the
    /// connection's control object: the game's own spawn placement comes earlier and does not count.
    pub places: usize,
    /// `ptick` records of server players with a move: ticks the control object consumed (`bin:0x48de3c`). Zero while a
    /// camera is the control object.
    pub moves: usize,
    /// Actions the driver has run so far (set by the driver, not by the recorder).
    pub actions: usize,
    /// `jump_gate` records with `canJump` true.
    pub jumps: usize,
    /// `frame` records.
    pub frames: usize,
    /// The latest raw server tick.
    pub tick: u64,
}

/// What the driver should do after a stop.
#[derive(Clone, Copy, Debug, Default)]
pub struct Reaction {
    /// A server frame has just begun: nothing is in progress, so an injected action may run.
    pub safe_point: bool,
}

/// The recorder state.
#[derive(Debug, Default)]
pub struct MoveRecorder {
    /// The records, in order.
    rows: Vec<Rec>,
    /// Rows already handed to the writer.
    flushed: usize,
    /// Server players in first-seen order.
    players: Vec<u32>,
    /// The packet rate and delay were written.
    rate_done: bool,
    /// The counters.
    progress: Progress,
}

/// Formats a decimal.
fn dec(value: u32) -> String {
    value.to_string()
}

impl MoveRecorder {
    /// An empty recorder.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The records written so far.
    #[must_use]
    pub fn rows(&self) -> &[Rec] {
        &self.rows
    }

    /// The records not yet handed to the writer (marks them handed).
    pub fn take_new(&mut self) -> &[Rec] {
        let from = self.flushed;
        self.flushed = self.rows.len();
        self.rows.get(from..).unwrap_or_default()
    }

    /// Server players in the order they were first seen.
    #[must_use]
    pub fn players(&self) -> &[u32] {
        &self.players
    }

    /// The counters for the driver's conditions.
    #[must_use]
    pub fn progress(&self) -> Progress {
        let mut progress = self.progress;
        progress.players = self.players.len();
        progress
    }

    /// Appends a record: `<order> <tick> <vals...> @cite`.
    fn push(&mut self, tick: u64, key: &str, vals: &[String], cite: &str) {
        let order = u64::try_from(self.rows.len()).unwrap_or(u64::MAX) + 1;
        let mut tokens = vec![order.to_string(), tick.to_string()];
        tokens.extend(vals.iter().cloned());
        self.rows.push(Rec {
            key: key.to_owned(),
            vals: tokens,
            cite: cite.to_owned(),
        });
    }

    /// An injected action (one effect of one player), as the driver ran it.
    pub fn action(&mut self, tick: u64, index: usize, bot: u32, call: &str, cite: &str) {
        self.push(
            tick,
            "action",
            &[index.to_string(), word_text(bot), call.to_owned()],
            cite,
        );
    }

    /// Handles one stop.
    ///
    /// # Errors
    ///
    /// Returns an error when a read the stop needed is missing or is not what the decompilation says.
    pub fn handle(&mut self, stop: &Stop) -> Result<Reaction, CaptureError> {
        let regs = stop.regs;
        self.progress.tick = self.progress.tick.max(regs.tick);
        let mut reaction = Reaction::default();
        match regs.pc {
            FRAME => self.frame(stop, &mut reaction)?,
            PUSH_MOVE => self.collect(stop)?,
            WRITE_PACKET => self.send(stop)?,
            READ_ENTRY => self.recv_in(stop)?,
            READ_APPENDED | READ_NONE => self.recv(stop)?,
            GET_MOVES => self.get_moves(stop)?,
            INC_CREDIT => self.credit(stop)?,
            PLAYER_TICK => self.player_tick(stop)?,
            SET_TRANSFORM => self.place(stop)?,
            JUMP_GATE => self.jump_gate(stop)?,
            GATE_CHECK => self.gate(stop)?,
            GATE_PASS => self.gate_pass(stop)?,
            _ => {}
        }
        Ok(reaction)
    }

    /// `frame`: server list only.
    fn frame(&mut self, stop: &Stop, reaction: &mut Reaction) -> Result<(), CaptureError> {
        if stop.regs.ecx != SERVER_LIST {
            return Ok(());
        }
        let section = stop.section("frame")?;
        let (delta, last_tick, last_time) = (
            section.at("f", 0)?,
            section.at("f", 1)?,
            section.at("f", 2)?,
        );
        self.progress.frames += 1;
        self.push(
            stop.regs.tick,
            "frame",
            &[dec(delta), dec(last_tick), dec(last_time)],
            "bin:0x48df70",
        );
        reaction.safe_point = true;
        Ok(())
    }

    /// `collect`: a move pushed on the client's connection.
    fn collect(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("collect")?;
        let (conn, flags) = (section.at("c", 0)?, section.at("c", 1)?);
        if flags & 1 == 0 {
            return Ok(());
        }
        let (ctick, first, size) = (
            section.at("c", 2)?,
            section.at("c", 3)?,
            section.at("c", 4)?,
        );
        let mut vals = vec![word_text(conn), dec(ctick), dec(first), dec(size)];
        vals.extend(move_tokens(&section.words("move")?)?);
        self.progress.collects += 1;
        self.push(stop.regs.tick, "collect", &vals, "bin:0x48d660");
        Ok(())
    }

    /// `send` (and the first `rate`): a packet being written by the client's connection.
    fn send(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("send")?;
        let flags = section.at("c", 1)?;
        if flags & 1 == 0 {
            return Ok(());
        }
        let size = section.at("c", 3)?;
        let count = section.at("n", 0)?;
        if usize::try_from(size).unwrap_or(usize::MAX) > QUEUE_LIMIT || count != size {
            return Err(CaptureError::Unexpected(format!(
                "send: the client queue holds {size} moves and {count} were read (limit {QUEUE_LIMIT})"
            )));
        }
        let mut vals = vec![word_text(section.at("c", 0)?), word_text(flags)];
        vals.extend(
            (2..=5)
                .map(|index| section.at("c", index).map(dec))
                .collect::<Result<Vec<_>, _>>()?,
        );
        vals.push(dec(count));
        for row in &section.rows {
            let [id, sent] = row.as_slice() else {
                return Err(CaptureError::Unexpected(
                    "send: a queue row is not 2 words".into(),
                ));
            };
            vals.push(format!("{id}:{sent}"));
        }
        let tick = stop.regs.tick;
        if !self.rate_done {
            self.rate_done = true;
            let rate = section.at("r", 0)?;
            let delay = section.at("r", 1)?;
            self.push(
                tick,
                "rate",
                &[dec(rate), dec(delay)],
                "bin:0x904148/0x90414c",
            );
        }
        self.progress.sends += 1;
        self.push(tick, "send", &vals, "bin:0x48d270");
        Ok(())
    }

    /// `recv_in`: a server connection entering `moveReadPacket`.
    fn recv_in(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("recv_in")?;
        let flags = section.at("c", 1)?;
        if flags & 1 == 1 {
            return Ok(());
        }
        let vals = [
            word_text(section.at("c", 0)?),
            word_text(flags),
            dec(section.at("c", 2)?),
            dec(section.at("c", 3)?),
        ];
        self.push(stop.regs.tick, "recv_in", &vals, "bin:0x48d480");
        Ok(())
    }

    /// `recv`: a server connection leaving `moveReadPacket`.
    fn recv(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("recv")?;
        let flags = section.at("c", 1)?;
        if flags & 1 == 1 {
            return Ok(());
        }
        let queue = section.at("c", 3)?;
        let count = section.at("n", 0)?;
        if usize::try_from(queue).unwrap_or(usize::MAX) > QUEUE_LIMIT || count != queue {
            return Err(CaptureError::Unexpected(format!(
                "recv: the server queue holds {queue} moves and {count} were read (limit {QUEUE_LIMIT})"
            )));
        }
        let mut vals = vec![word_text(section.at("c", 0)?), word_text(flags)];
        vals.extend(
            (2..=5)
                .map(|index| section.at("c", index).map(dec))
                .collect::<Result<Vec<_>, _>>()?,
        );
        vals.push(dec(count));
        for row in &section.rows {
            let [id] = row.as_slice() else {
                return Err(CaptureError::Unexpected(
                    "recv: a queue row is not 1 word".into(),
                ));
            };
            vals.push(dec(*id));
        }
        let cite = if stop.regs.pc == READ_APPENDED {
            "bin:0x48d57b"
        } else {
            "bin:0x48d596"
        };
        self.push(stop.regs.tick, "recv", &vals, cite);
        Ok(())
    }

    /// `getmoves`: `getMoveList` on a server connection.
    fn get_moves(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("getmoves")?;
        if section.at("c", 1)? & 1 == 1 {
            return Ok(());
        }
        let vals = [
            word_text(section.at("c", 0)?),
            dec(section.at("c", 2)?),
            dec(section.at("c", 3)?),
            dec(section.at("c", 4)?),
            word_text(section.at("c", 5)?),
        ];
        self.push(stop.regs.tick, "getmoves", &vals, "bin:0x48d3b0+0x348");
        Ok(())
    }

    /// `credit`: `incMoveCredit` on a server connection.
    fn credit(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("credit")?;
        if section.at("c", 1)? & 1 == 1 {
            return Ok(());
        }
        let vals = [
            word_text(section.at("c", 0)?),
            dec(section.at("c", 2)?),
            dec(section.at("c", 3)?),
            dec(section.at("c", 4)?),
            word_text(section.at("c", 5)?),
        ];
        self.push(stop.regs.tick, "credit", &vals, "bin:0x48d1a0+0x348");
        Ok(())
    }

    /// `gate`: `checkPacketSend` on the connection to the server, before its send gate.
    fn gate(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("gate")?;
        let flags = section.at("c", 1)?;
        if flags & 1 == 0 {
            return Ok(());
        }
        let vals = [
            word_text(section.at("c", 0)?),
            word_text(flags),
            dec(section.at("c", 2)?),
            dec(section.at("c", 3)?),
            dec(section.at("c", 4)?),
            dec(section.at("c", 5)?),
            dec(section.at("c", 6)?),
            dec(section.at("c", 7)?),
        ];
        self.push(stop.regs.tick, "gate", &vals, "bin:0x5edbcc");
        Ok(())
    }

    /// `gate_pass`: a packet is being built.
    fn gate_pass(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("gate_pass")?;
        let flags = section.at("c", 1)?;
        if flags & 1 == 0 {
            return Ok(());
        }
        let vals = [
            word_text(section.at("c", 0)?),
            word_text(flags),
            dec(section.at("c", 2)?),
            dec(section.at("c", 3)?),
            dec(section.at("c", 4)?),
        ];
        self.push(stop.regs.tick, "gate_pass", &vals, "bin:0x5edd0d");
        Ok(())
    }

    /// The `j0..j5` player words of a section's `j` value, as tokens.
    fn jump_words(section: &crate::evrec::Section) -> Result<Vec<String>, CaptureError> {
        (0..6)
            .map(|index| section.at("j", index).map(word_text))
            .collect()
    }

    /// `ptick`: a server player's tick with the move it was given.
    fn player_tick(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("ptick")?;
        if !section.server()? {
            return Ok(());
        }
        let player = stop.regs.ecx;
        let mut vals = vec![word_text(player), word_text(section.at("dis", 0)?)];
        for name in ["pos", "vel"] {
            for index in 0..3 {
                vals.push(word_text(section.at(name, index)?));
            }
        }
        vals.extend(Self::jump_words(section)?);
        if section.at("mv", 0)? == 0 {
            vals.push("null".to_owned());
        } else {
            let words = section.words("move")?;
            let id = words.get(12).copied().ok_or_else(|| {
                CaptureError::Unexpected("ptick: a Move is 17 words, the id word is missing".into())
            })?;
            vals.push(dec(id));
            vals.extend(move_tokens(&words)?);
        }
        if !self.players.contains(&player) {
            self.players.push(player);
        }
        if section.at("mv", 0)? != 0 {
            self.progress.moves += 1;
        }
        self.push(stop.regs.tick, "ptick", &vals, "bin:0x4b0120");
        Ok(())
    }

    /// `place`: a server player's `setTransform`.
    fn place(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("place")?;
        if !section.server()? {
            return Ok(());
        }
        let mut vals = vec![word_text(stop.regs.ecx)];
        for index in 0..3 {
            vals.push(word_text(section.at("p", index)?));
        }
        if self.progress.moves >= 1 {
            self.progress.places += 1;
        }
        self.push(stop.regs.tick, "place", &vals, "bin:0x4a5d90+0xc/0x1c/0x2c");
        Ok(())
    }

    /// `jump_gate`: the result of `canJump` for a move whose trigger 2 is set.
    fn jump_gate(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("jump_gate")?;
        if !section.server()? {
            return Ok(());
        }
        let can = stop.regs.eax & 0xff;
        let mut vals = vec![
            word_text(stop.regs.ebp),
            dec(section.at("g", 0)?),
            dec(can),
            dec(section.at("g", 1)?),
        ];
        for index in 0..6 {
            vals.push(word_text(section.at("db", index)?));
        }
        vals.extend(Self::jump_words(section)?);
        if can == 1 {
            self.progress.jumps += 1;
        }
        self.push(stop.regs.tick, "jump_gate", &vals, "bin:0x4ad171");
        Ok(())
    }

    /// The stop script for the next `continue`.
    #[must_use]
    pub fn stop_script() -> String {
        let mut script = String::from(HEAD_SCRIPT);
        for part in [
            FRAME_SCRIPT,
            COLLECT_SCRIPT,
            SEND_SCRIPT,
            RECV_IN_SCRIPT,
            RECV_SCRIPT,
            GETMOVES_SCRIPT,
            CREDIT_SCRIPT,
            GATE_SCRIPT_CHECK,
            GATE_SCRIPT_PASS,
            PTICK_SCRIPT,
            PLACE_SCRIPT,
            GATE_SCRIPT,
        ] {
            script.push_str(part);
        }
        script
    }
}

/// The registers and the raw server tick, read at every stop.
const HEAD_SCRIPT: &str =
    "printf \"@@REGS %x %x %x %x %x %x %x %x\\n\", $pc, $ecx, $esp, $eax, $ebx, $esi, $edi, $ebp
printf \"@@TICK %x\\n\", *(unsigned int*)0x93c828
";

/// `advanceServerTime` entry: delta, `lastTick`, `lastTime` (`bin:0x48df70`).
const FRAME_SCRIPT: &str = "if $pc == 0x48df70
 echo @@S frame\\n
 printf \"@@V f %x %x %x\\n\", *(unsigned int*)($esp+4), *(unsigned int*)0x93c828, *(unsigned int*)0x93c82c
end
";

/// `pushMove` entry (`bin:0x48d660`): connection, its flags, the client tick, `+0x508`, `+0x524` and the move.
const COLLECT_SCRIPT: &str = "if $pc == 0x48d660
 echo @@S collect\\n
 set $c = (unsigned int)$ecx
 printf \"@@V c %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), *(unsigned int*)0x93caa8, *(unsigned int*)($c+0x508), *(unsigned int*)($c+0x524)
 echo @@B move\\n
 x/17wx *(unsigned int*)($esp+4)
end
";

/// `moveWritePacket` entry (`bin:0x48d270`): the connection fields, the client time, the rate words and the queue.
const SEND_SCRIPT: &str = "if $pc == 0x48d270
 echo @@S send\\n
 set $c = (unsigned int)$ecx
 printf \"@@V c %x %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), *(unsigned int*)($c+0x500), *(unsigned int*)($c+0x524), *(unsigned int*)($c+0x508), *(unsigned int*)0x93caac
 printf \"@@V r %x %x\\n\", *(unsigned int*)0x904148, *(unsigned int*)0x90414c
 set $q = *(unsigned int*)($c+0x52c)
 set $n = *(unsigned int*)($c+0x524)
 set $i = 0
 while $i < $n && $i < 128
  printf \"@@L %x %x\\n\", *(unsigned int*)($q + $i * 0x44 + 0x30), *(unsigned int*)($q + $i * 0x44 + 0x34)
  set $i = $i + 1
 end
 printf \"@@V n %x\\n\", $i
end
";

/// `moveReadPacket` entry (`bin:0x48d480`).
const RECV_IN_SCRIPT: &str = "if $pc == 0x48d480
 echo @@S recv_in\\n
 set $c = (unsigned int)$ecx
 printf \"@@V c %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), *(unsigned int*)($c+0x500), *(unsigned int*)($c+0x524)
end
";

/// `moveReadPacket`, before the register pops (`bin:0x48d57b`, `bin:0x48d596`, `EBX` is the connection).
const RECV_SCRIPT: &str = "if $pc == 0x48d57b || $pc == 0x48d596
 echo @@S recv\\n
 set $c = (unsigned int)$ebx
 printf \"@@V c %x %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), *(unsigned int*)($c+0x500), *(unsigned int*)($c+0x524), *(unsigned int*)($c+0x50c), *(unsigned int*)($c+0x508)
 set $q = *(unsigned int*)($c+0x52c)
 set $n = *(unsigned int*)($c+0x524)
 set $i = 0
 while $i < $n && $i < 128
  printf \"@@L %x\\n\", *(unsigned int*)($q + $i * 0x44 + 0x30)
  set $i = $i + 1
 end
 printf \"@@V n %x\\n\", $i
end
";

/// `getMoveList` entry (`bin:0x48d3b0`).
const GETMOVES_SCRIPT: &str = "if $pc == 0x48d3b0
 echo @@S getmoves\\n
 set $c = (unsigned int)$ecx
 printf \"@@V c %x %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), *(unsigned int*)($c+0x524), *(unsigned int*)($c+0x50c), *(unsigned int*)($c+0x508), *(unsigned int*)($c+0x348)
end
";

/// `incMoveCredit` entry (`bin:0x48d1a0`).
const CREDIT_SCRIPT: &str = "if $pc == 0x48d1a0
 echo @@S credit\\n
 set $c = (unsigned int)$ecx
 printf \"@@V c %x %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), *(unsigned int*)($esp+4), *(unsigned int*)($c+0x50c), *(unsigned int*)($c+0x524), *(unsigned int*)($c+0x348)
end
";

/// `checkPacketSend` after `curTime` (`bin:0x5edbcc`): `ESI` connection, `EAX` the time, the gate's inputs and the rate words.
const GATE_SCRIPT_CHECK: &str = "if $pc == 0x5edbcc
 echo @@S gate\\n
 set $c = (unsigned int)$esi
 printf \"@@V c %x %x %x %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), (unsigned int)$eax, *(unsigned int*)($c+0xfc), *(unsigned int*)($c+0x134), (unsigned int)*(unsigned char*)($esp+0x18), *(unsigned int*)0x904148, *(unsigned int*)0x90414c
end
";

/// `checkPacketSend` after the `windowFull` test (`bin:0x5edd0d`): `ESI` connection, `EBX` the time.
const GATE_SCRIPT_PASS: &str = "if $pc == 0x5edd0d
 echo @@S gate_pass\\n
 set $c = (unsigned int)$esi
 printf \"@@V c %x %x %x %x %x\\n\", $c, *(unsigned int*)($c+0xf4), (unsigned int)$ebx, *(unsigned int*)($c+0xfc), *(unsigned int*)($c+0x134)
end
";

/// `Player::processTick` entry (`bin:0x4b0120`).
const PTICK_SCRIPT: &str = "if $pc == 0x4b0120
 echo @@S ptick\\n
 set $p = (unsigned int)$ecx
 echo @@B flags\\n
 x/1wx $p+0x40
 printf \"@@V dis %x\\n\", *(unsigned int*)($p+0x830)
 printf \"@@V pos %x %x %x\\n\", *(unsigned int*)($p+0xa8), *(unsigned int*)($p+0xb8), *(unsigned int*)($p+0xc8)
 printf \"@@V vel %x %x %x\\n\", *(unsigned int*)($p+0x850), *(unsigned int*)($p+0x854), *(unsigned int*)($p+0x858)
 printf \"@@V j %x %x %x %x %x %x\\n\", *(unsigned int*)($p+0x6d0), *(unsigned int*)($p+0x6f4), *(unsigned int*)($p+0x870), *(unsigned int*)($p+0x878), *(unsigned int*)($p+0x678), *(unsigned int*)($p+0x88c)
 set $mv = *(unsigned int*)($esp+4)
 printf \"@@V mv %x\\n\", $mv
 if $mv != 0
  echo @@B move\\n
  x/17wx $mv
 end
end
";

/// `Player::setTransform` entry (`bin:0x4a5d90`): the matrix position (`+0xc`, `+0x1c`, `+0x2c`).
const PLACE_SCRIPT: &str = "if $pc == 0x4a5d90
 echo @@S place\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
 set $m = *(unsigned int*)($esp+4)
 printf \"@@V p %x %x %x\\n\", *(unsigned int*)($m+0xc), *(unsigned int*)($m+0x1c), *(unsigned int*)($m+0x2c)
end
";

/// `updateMove`, after `canJump` (`bin:0x4ad171`): the move, the datablock words and the player words.
const GATE_SCRIPT: &str = "if $pc == 0x4ad171
 echo @@S jump_gate\\n
 set $p = (unsigned int)$ebp
 echo @@B flags\\n
 x/1wx $p+0x40
 set $d = *(unsigned int*)($p+0x8e4)
 printf \"@@V g %x %x\\n\", *(unsigned int*)((unsigned int)$edi+0x30), (unsigned int)*(unsigned char*)((unsigned int)$edi+0x3d)
 printf \"@@V db %x %x %x %x %x %x\\n\", *(unsigned int*)($d+0x370), *(unsigned int*)($d+0x374), *(unsigned int*)($d+0x378), *(unsigned int*)($d+0x37c), *(unsigned int*)($d+0x380), *(unsigned int*)($d+0x388)
 printf \"@@V j %x %x %x %x %x %x\\n\", *(unsigned int*)($p+0x6d0), *(unsigned int*)($p+0x6f4), *(unsigned int*)($p+0x870), *(unsigned int*)($p+0x878), *(unsigned int*)($p+0x678), *(unsigned int*)($p+0x88c)
end
";

#[cfg(test)]
/// Tests the recorder against canned stop output.
mod tests {
    use super::{
        BREAKPOINTS, FRAME, GATE_CHECK, GATE_PASS, GET_MOVES, MoveRecorder, PLAYER_TICK,
        SET_TRANSFORM,
    };
    use crate::evrec::parse_stop;

    /// Stop output lines from text.
    fn stop(text: &str) -> Vec<String> {
        text.lines().map(str::to_owned).collect()
    }

    /// A server `getMoveList` becomes a record, a client one is dropped.
    #[test]
    fn connections_are_told_apart() {
        let mut recorder = MoveRecorder::new();
        let server = parse_stop(&stop(&format!(
            "@@REGS {GET_MOVES:x} 1000 0 0 0 0 0 0\n@@TICK 640\n@@S getmoves\n@@V c 1000 0 4 1e 7 3000"
        )))
        .unwrap();
        let _ = recorder.handle(&server).unwrap();
        let client = parse_stop(&stop(&format!(
            "@@REGS {GET_MOVES:x} 2000 0 0 0 0 0 0\n@@TICK 640\n@@S getmoves\n@@V c 2000 1 4 1e 7 3000"
        )))
        .unwrap();
        let _ = recorder.handle(&client).unwrap();
        let rows = recorder.rows();
        assert_eq!(rows.len(), 1);
        assert_eq!(
            rows.first().map(|rec| rec.vals.join(" ")),
            Some("1 1600 0x00001000 4 30 7 0x00003000".to_owned())
        );
    }

    /// A player tick of a ghost is dropped; the server player gets its move id and is remembered.
    #[test]
    fn player_ticks() {
        let mut recorder = MoveRecorder::new();
        let mut move_words = ["0x00000000"; 17];
        move_words[12] = "0x00000005";
        let block = format!("0x1000: {}", move_words.join("\t"));
        let text = |flags: &str| {
            format!(
                "@@REGS {PLAYER_TICK:x} aa00 0 0 0 0 0 0\n@@TICK 640\n@@S ptick\n@@B flags\n0xaa40:\t{flags}\n@@V dis 0\n@@V pos 1 2 3\n@@V vel 4 5 6\n@@V j 0 0 1 0 3f800000 1\n@@V mv 1000\n@@B move\n{block}"
            )
        };
        let ghost = parse_stop(&stop(&text("0x00000002"))).unwrap();
        let _ = recorder.handle(&ghost).unwrap();
        assert_eq!(recorder.rows().len(), 0);
        let server = parse_stop(&stop(&text("0x00000000"))).unwrap();
        let _ = recorder.handle(&server).unwrap();
        assert_eq!(recorder.players(), &[0xaa00]);
        let row = recorder.rows().first().unwrap();
        assert_eq!(row.key, "ptick");
        assert!(row.vals.contains(&"5".to_owned()));
    }

    /// `places` and `moves` count what the driver's conditions need: a tick with a move means the player is the
    /// control object, and only placements after it count (the spawn placement comes before the first player tick).
    #[test]
    fn placements_count_after_control() {
        let mut recorder = MoveRecorder::new();
        let place = || {
            parse_stop(&stop(&format!(
                "@@REGS {SET_TRANSFORM:x} aa00 0 0 0 0 0 0\n@@TICK 640\n@@S place\n@@B flags\n0xaa40:\t0x00000000\n@@V p 1 2 3"
            )))
            .unwrap()
        };
        let tick = |mv: &str| {
            let block = format!("0x1000: {}", ["0x00000000"; 17].join("\t"));
            parse_stop(&stop(&format!(
                "@@REGS {PLAYER_TICK:x} aa00 0 0 0 0 0 0\n@@TICK 640\n@@S ptick\n@@B flags\n0xaa40:\t0x00000000\n@@V dis 0\n@@V pos 1 2 3\n@@V vel 4 5 6\n@@V j 0 0 1 0 3f800000 1\n@@V mv {mv}\n@@B move\n{block}"
            )))
            .unwrap()
        };
        let _ = recorder.handle(&place()).unwrap();
        let _ = recorder.handle(&tick("0")).unwrap();
        let state = recorder.progress();
        assert_eq!((state.places, state.moves, state.players), (0, 0, 1));
        let _ = recorder.handle(&tick("1000")).unwrap();
        let _ = recorder.handle(&place()).unwrap();
        let state = recorder.progress();
        assert_eq!((state.places, state.moves), (1, 1));
        assert_eq!(
            recorder.rows().iter().filter(|r| r.key == "place").count(),
            2,
            "every placement is still recorded"
        );
    }

    /// Only server frames are recorded and they open a safe point for an action.
    #[test]
    fn frames_are_server_only() {
        let mut recorder = MoveRecorder::new();
        let client = parse_stop(&stop(&format!(
            "@@REGS {FRAME:x} 93c838 0 0 0 0 0 0\n@@TICK 640\n@@S frame\n@@V f 20 640 650"
        )))
        .unwrap();
        assert!(!recorder.handle(&client).unwrap().safe_point);
        let server = parse_stop(&stop(&format!(
            "@@REGS {FRAME:x} 93c5b8 0 0 0 0 0 0\n@@TICK 640\n@@S frame\n@@V f 20 640 650"
        )))
        .unwrap();
        assert!(recorder.handle(&server).unwrap().safe_point);
        assert_eq!(recorder.rows().len(), 1);
        assert!(BREAKPOINTS.contains(&FRAME));
    }

    /// The stop script has one block per breakpoint address.
    #[test]
    fn script_covers_every_breakpoint() {
        let script = MoveRecorder::stop_script();
        for address in BREAKPOINTS {
            assert!(
                script.contains(&format!("0x{address:x}")),
                "no read for {address:#x}"
            );
        }
    }

    /// The send gate records come from the connection to the server only, with `curTime`, the time of the last packet,
    /// the credit, the force byte and the rate words.
    #[test]
    fn gate_records() {
        let mut recorder = MoveRecorder::new();
        let check = parse_stop(&stop(&format!(
            "@@REGS {GATE_CHECK:x} 0 0 80 0 0 0 0\n@@TICK 640\n@@S gate\n@@V c 1000 1 1f4 64 0 0 8 80"
        )))
        .unwrap();
        let _ = recorder.handle(&check).unwrap();
        let server = parse_stop(&stop(&format!(
            "@@REGS {GATE_CHECK:x} 0 0 80 0 0 0 0\n@@TICK 640\n@@S gate\n@@V c 2000 0 1f4 64 0 0 8 80"
        )))
        .unwrap();
        let _ = recorder.handle(&server).unwrap();
        let pass = parse_stop(&stop(&format!(
            "@@REGS {GATE_PASS:x} 0 0 0 1f4 0 0 0\n@@TICK 640\n@@S gate_pass\n@@V c 1000 1 1f4 64 3e8"
        )))
        .unwrap();
        let _ = recorder.handle(&pass).unwrap();
        let rows = recorder.rows();
        assert_eq!(rows.len(), 2);
        assert_eq!(
            rows.first().map(|rec| rec.vals.join(" ")),
            Some("1 1600 0x00001000 0x00000001 500 100 0 0 8 128".to_owned())
        );
        assert_eq!(
            rows.get(1).map(|rec| rec.vals.join(" ")),
            Some("2 1600 0x00001000 0x00000001 500 100 1000".to_owned())
        );
    }
}
