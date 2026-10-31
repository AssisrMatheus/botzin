//! The recorder of `events.txt` (T-005, attempt 3): one debugger stop in, records out.
//!
//! The grammar and the engine address each record is read from are in [`crate::events`] (frozen with its checks in
//! [`crate::event_checks`]); this module only reads. Every field except `order` is a raw read of a register or of
//! memory at the cited address, formatted as the grammar says. The recorder computes nothing else: the process-list
//! snapshot is the walk of the engine's own list, the tick column is the raw `lastTick`, and the flags are the bytes.
//!
//! **One round trip per stop.** After `continue`, GDB runs a *stop script* ([`EvRecorder::stop_script`]) while the target is halted:
//! the registers, the raw `lastTick` (`bin:0x93c828`) and, for the program counter that stopped, the reads of that
//! record. [`parse_stop`] turns the output into a [`Stop`], and [`EvRecorder::handle`] writes the records.
//!
//! **Binding conditions of the round-3 freeze review** (`docs/tasks/open/T-005-observe-gameplay.md`), and where they are
//! kept:
//!
//! 1. `orderList` runs for the client list too. The entry stop (`bin:0x48dbd0`) remembers whether `ECX == 0x93c5b8`, and
//!    only then does the return stop (`bin:0x48dd09`) write a `process_list`. The list is read at the return, after the
//!    sort, because the check compares the recorded list with the model *after* the stock sort.
//! 2. The bot of every record is the object pointer: `ECX` of `Player::processTick`, the `EBX` of `bin:0x4b022c`, the
//!    `ECX` of `mountImage`, the control object `[conn+0x348]` of a command, and the `botN` of an action resolves to
//!    the N-th server player seen (first `move_in`).
//! 3. At `bin:0x5168fe` the text at `0x945798` must equal `[EBP+0xc0]` (decimal); otherwise the capture fails.
//! 4. and 5. are properties of the actions the driver runs ([`crate::evcapture`]).
//!
//! Server only: a stop at a client ghost is read (the flags word is part of the same round trip) and dropped.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use crate::events::STATE_NAMES;
use crate::gdb::{parse_string, parse_words};
use crate::recorder::{CaptureError, Regs};
use crate::trace::{Rec, word_text};

/// The server `ProcessList` instance (`serverProcess` `bin:0x483020`: `mov ecx,0x93c5b8`).
pub const SERVER_LIST: u32 = 0x0093_c5b8;
/// `ProcessList::lastTick`, the raw `u32` `SERVER_LIST + 0x270`, the `tick` column of every record.
pub const TICK_ADDR: u32 = 0x0093_c828;
/// `ProcessList::lastTime` (`SERVER_LIST + 0x274`).
pub const LAST_TIME_ADDR: u32 = 0x0093_c82c;
/// `ProcessList::advanceServerTime`, entry (`ECX` list, `[esp+4]` delta).
pub const FRAME: u32 = 0x0048_df70;
/// Return of `Sim::postEvent` (`ECX` event).
pub const EVENT_POST: u32 = 0x0045_0077;
/// `Sim::advanceToTime` after the pop (`ESI` event).
pub const EVENT: u32 = 0x0045_01bc;
/// `Projectile::processTick` (`ECX` object).
pub const PROJ_TICK: u32 = 0x004b_5a90;
/// `Player::processTick` entry (`ECX` player, `[esp+4]` move).
pub const MOVE_IN: u32 = 0x004b_0120;
/// The move the tick uses (`EBX` player, `ESI` move).
pub const MOVE_USED: u32 = 0x004b_022c;
/// `GameBase::onAdd`, server branch, the `call` of `plLinkBefore` (`ECX` object).
pub const PROCESS_ADD: u32 = 0x0048_6066;
/// `GameBase::onRemove`, the `call` of `plUnlink` (`ECX` object).
pub const PROCESS_REMOVE: u32 = 0x0048_6090;
/// `GameBase::processAfter` entry (`ECX` object, `[esp+4]` after object).
pub const PROCESS_AFTER: u32 = 0x0048_60a0;
/// `ProcessList::orderList` entry.
pub const ORDER_ENTRY: u32 = 0x0048_dbd0;
/// `ProcessList::orderList` return.
pub const ORDER_RET: u32 = 0x0048_dd09;
/// `RemoteCommandEvent::process`, server branch, the call of `Con::execute`.
pub const COMMAND_IN: u32 = 0x0051_68fe;
/// The instruction after that call.
pub const COMMAND_OUT: u32 = 0x0051_6903;
/// `ShapeBase::mountImage` entry.
pub const MOUNT_CALL: u32 = 0x004d_17a0;
/// `ShapeBase::updateImageState` entry.
pub const IMAGE_TICK: u32 = 0x004d_51f0;
/// `ShapeBase::setImageState` entry.
pub const SET_STATE: u32 = 0x004d_49f0;
/// Console `setImageAmmo` handler.
pub const SET_AMMO: u32 = 0x004c_83b0;
/// Console `getImageLastPower` handler (one call per projectile).
pub const FIRE: u32 = 0x004c_8130;
/// Head of the event queue (`Sim::postEvent` list head).
pub const QUEUE_HEAD: u32 = 0x0092_fdd4;
/// The queue's next sequence number (`bin:0x450047`).
pub const QUEUE_SEQ: u32 = 0x0092_fde8;

/// Every address the recorder breaks at.
pub const BREAKPOINTS: [u32; 18] = [
    FRAME,
    EVENT_POST,
    EVENT,
    PROJ_TICK,
    MOVE_IN,
    MOVE_USED,
    PROCESS_ADD,
    PROCESS_REMOVE,
    PROCESS_AFTER,
    ORDER_ENTRY,
    ORDER_RET,
    COMMAND_IN,
    COMMAND_OUT,
    MOUNT_CALL,
    IMAGE_TICK,
    SET_STATE,
    SET_AMMO,
    FIRE,
];

/// The registers at a stop, and the raw server tick.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Wide {
    /// Program counter.
    pub pc: u32,
    /// `ECX`.
    pub ecx: u32,
    /// `ESP`.
    pub esp: u32,
    /// `EAX`.
    pub eax: u32,
    /// `EBX`.
    pub ebx: u32,
    /// `ESI`.
    pub esi: u32,
    /// `EDI`.
    pub edi: u32,
    /// `EBP`.
    pub ebp: u32,
    /// The raw `lastTick` (`bin:0x93c828`).
    pub tick: u64,
}

impl Wide {
    /// The four registers the per-shot recorder reads.
    #[must_use]
    pub fn regs(&self) -> Regs {
        Regs {
            pc: self.pc,
            ecx: self.ecx,
            esp: self.esp,
            eax: self.eax,
        }
    }
}

/// One `@@S` section of a stop script's output.
#[derive(Clone, Debug, Default)]
pub struct Section {
    /// The section kind, for example `move_in`.
    pub kind: String,
    /// `@@V name word...` lines: hexadecimal values.
    vals: HashMap<String, Vec<u32>>,
    /// `@@B name` blocks: the lines that followed.
    blocks: HashMap<String, Vec<String>>,
    /// `@@L word...` rows (the process-list walk).
    pub(crate) rows: Vec<Vec<u32>>,
}

impl Section {
    /// The values of `@@V name`.
    pub(crate) fn val(&self, name: &str) -> Result<&[u32], CaptureError> {
        self.vals
            .get(name)
            .map(Vec::as_slice)
            .ok_or_else(|| CaptureError::Unexpected(format!("{}: no value {name}", self.kind)))
    }

    /// One value of `@@V name`.
    pub(crate) fn at(&self, name: &str, index: usize) -> Result<u32, CaptureError> {
        self.val(name)?.get(index).copied().ok_or_else(|| {
            CaptureError::Unexpected(format!("{}: value {name}[{index}] missing", self.kind))
        })
    }

    /// The words of the `x/Nwx` block `name`.
    pub(crate) fn words(&self, name: &str) -> Result<Vec<u32>, CaptureError> {
        let lines = self
            .blocks
            .get(name)
            .ok_or_else(|| CaptureError::Unexpected(format!("{}: no block {name}", self.kind)))?;
        if lines
            .iter()
            .any(|line| line.contains("Cannot access memory"))
        {
            return Err(CaptureError::Debugger(format!(
                "{}: block {name}: {lines:?}",
                self.kind
            )));
        }
        Ok(parse_words(lines))
    }

    /// The string of the `x/s` block `name`, `None` when the block is absent (a guarded read that was skipped).
    fn string(&self, name: &str) -> Result<Option<String>, CaptureError> {
        let Some(lines) = self.blocks.get(name) else {
            return Ok(None);
        };
        if lines
            .iter()
            .any(|line| line.contains("Cannot access memory"))
        {
            return Err(CaptureError::Debugger(format!(
                "{}: block {name}: {lines:?}",
                self.kind
            )));
        }
        Ok(parse_string(lines))
    }

    /// True when the object whose flags are in block `flags` is a server object (`bin:0x4b5a90+0x40`, bit 1 clear).
    pub(crate) fn server(&self) -> Result<bool, CaptureError> {
        let words = self.words("flags")?;
        let flags = words
            .first()
            .copied()
            .ok_or_else(|| CaptureError::Unexpected(format!("{}: empty flags block", self.kind)))?;
        Ok(flags >> 1 & 1 == 0)
    }
}

/// One stop: registers, tick and sections.
#[derive(Clone, Debug, Default)]
pub struct Stop {
    /// Registers and the raw tick.
    pub regs: Wide,
    /// The sections the script printed.
    pub sections: Vec<Section>,
}

impl Stop {
    /// The section of `kind`.
    pub(crate) fn section(&self, kind: &str) -> Result<&Section, CaptureError> {
        self.sections
            .iter()
            .find(|section| section.kind == kind)
            .ok_or_else(|| CaptureError::Unexpected(format!("stop has no {kind} section")))
    }
}

/// Parses hexadecimal tokens.
fn hex_tokens(rest: &str) -> Vec<u32> {
    rest.split_whitespace()
        .filter_map(|token| u32::from_str_radix(token, 16).ok())
        .collect()
}

/// Turns the output lines of one `continue` plus stop script into a [`Stop`].
///
/// # Errors
///
/// Returns an error when the registers or the tick are missing.
pub fn parse_stop(lines: &[String]) -> Result<Stop, CaptureError> {
    let mut regs: Option<Vec<u32>> = None;
    let mut tick: Option<u32> = None;
    let mut sections: Vec<Section> = Vec::new();
    let mut block: Option<String> = None;
    for line in lines {
        let Some(at) = line.find("@@") else {
            if let (Some(name), Some(section)) = (&block, sections.last_mut()) {
                section
                    .blocks
                    .entry(name.clone())
                    .or_default()
                    .push(line.clone());
            }
            continue;
        };
        let marker = line.get(at..).unwrap_or("");
        if let Some(rest) = marker.strip_prefix("@@REGS ") {
            regs = Some(hex_tokens(rest));
            block = None;
        } else if let Some(rest) = marker.strip_prefix("@@TICK ") {
            tick = hex_tokens(rest).first().copied();
            block = None;
        } else if let Some(rest) = marker.strip_prefix("@@S ") {
            sections.push(Section {
                kind: rest.trim().to_owned(),
                ..Section::default()
            });
            block = None;
        } else if let Some(rest) = marker.strip_prefix("@@B ") {
            let name = rest.trim().to_owned();
            if let Some(section) = sections.last_mut() {
                let _ = section.blocks.entry(name.clone()).or_default();
            }
            block = Some(name);
        } else if let Some(rest) = marker.strip_prefix("@@V ") {
            let mut parts = rest.split_whitespace();
            if let (Some(name), Some(section)) = (parts.next(), sections.last_mut()) {
                let values: Vec<u32> = parts
                    .filter_map(|token| u32::from_str_radix(token, 16).ok())
                    .collect();
                let _ = section.vals.insert(name.to_owned(), values);
            }
            block = None;
        } else if let Some(rest) = marker.strip_prefix("@@L ") {
            if let Some(section) = sections.last_mut() {
                section.rows.push(hex_tokens(rest));
            }
            block = None;
        }
    }
    let regs = regs.ok_or_else(|| {
        CaptureError::Debugger(format!("debuggee did not stop (no @@REGS): {lines:?}"))
    })?;
    let [pc, ecx, esp, eax, ebx, esi, edi, ebp] = regs.as_slice() else {
        return Err(CaptureError::Debugger(format!(
            "unreadable registers: {regs:?}"
        )));
    };
    let tick = tick.ok_or_else(|| {
        CaptureError::Debugger("no @@TICK: the raw lastTick at bin:0x93c828 was unreadable".into())
    })?;
    Ok(Stop {
        regs: Wide {
            pc: *pc,
            ecx: *ecx,
            esp: *esp,
            eax: *eax,
            ebx: *ebx,
            esi: *esi,
            edi: *edi,
            ebp: *ebp,
            tick: u64::from(tick),
        },
        sections,
    })
}

/// A `setImageState` call in progress: entered on the server, read again at its return.
#[derive(Clone, Debug)]
struct PendingState {
    /// The player.
    bot: u32,
    /// The slot.
    slot: u8,
    /// State name at the entry.
    old: String,
    /// Return address of the call.
    ret: u32,
    /// `ESP` at the entry (the stack is above it at the return).
    esp: u32,
    /// The slot's base address (`bot + 0x32c + 0xcc * slot`).
    base: u32,
}

/// Per-bot bookkeeping.
#[derive(Clone, Debug, Default)]
struct Bot {
    /// The last `disableMove` seen.
    disable: Option<bool>,
    /// Lock-to-unlock edges seen.
    edges: usize,
}

/// What the driver should do after a stop.
#[derive(Clone, Debug, Default)]
pub struct Reaction {
    /// One-shot breakpoints to set.
    pub tbreaks: Vec<u32>,
    /// The server player whose `move_in` was just written (a safe moment to run an action).
    pub server_tick: Option<u32>,
}

/// Counters the driver's `when` conditions read.
#[derive(Clone, Copy, Debug, Default)]
pub struct Progress {
    /// Server players seen.
    pub bots: usize,
    /// The least number of lock-to-unlock edges over the players seen.
    pub min_edges: usize,
    /// `fire` records.
    pub fires: usize,
    /// `serverCmdEquipItem` dispatches that returned.
    pub equips: usize,
    /// Slot-0 entries into `DryFire`.
    pub dryfires: usize,
    /// Tick of the first `DryFire`.
    pub first_dry: Option<u64>,
    /// Tick of the latest `fire` record.
    pub last_fire: Option<u64>,
    /// The latest raw tick.
    pub tick: u64,
}

/// The recorder state.
#[derive(Debug, Default)]
pub struct EvRecorder {
    /// The records, in order.
    rows: Vec<Rec>,
    /// Rows already handed to the writer.
    flushed: usize,
    /// Server players in first-seen order.
    bots: Vec<u32>,
    /// Bookkeeping per bot.
    state: HashMap<u32, Bot>,
    /// The process-list snapshot was written.
    snapshot: bool,
    /// The last `orderList` entry was for the server list.
    list_pending: bool,
    /// `setImageState` calls in progress.
    pending: Vec<PendingState>,
    /// Images whose `stateName` array was recorded.
    named: HashSet<u32>,
    /// The counters.
    progress: Progress,
}

/// Formats a decimal.
fn dec(value: u32) -> String {
    value.to_string()
}

/// A flag byte as `0` or `1`; anything else is an error (the engine stores a `bool`).
fn flag(value: u8, what: &str) -> Result<String, CaptureError> {
    match value {
        0 => Ok("0".to_owned()),
        1 => Ok("1".to_owned()),
        other => Err(CaptureError::Unexpected(format!(
            "{what} is {other}, not a bool byte"
        ))),
    }
}

/// A `Move` as the tokens of the grammar: 15 tokens from the 17 words at the move pointer.
pub(crate) fn move_tokens(words: &[u32]) -> Result<Vec<String>, CaptureError> {
    if words.len() != 17 {
        return Err(CaptureError::Unexpected(format!(
            "a Move is 17 words, read {}",
            words.len()
        )));
    }
    let mut out: Vec<String> = words
        .get(6..12)
        .unwrap_or_default()
        .iter()
        .map(|word| word_text(*word))
        .collect();
    let byte = |n: usize| -> u8 {
        let word = words.get(14 + n / 4).copied().unwrap_or(0);
        word.to_le_bytes().get(n % 4).copied().unwrap_or(0)
    };
    for n in 0..9 {
        out.push(flag(byte(n), "a Move flag byte (+0x38..+0x40)")?);
    }
    Ok(out)
}

impl EvRecorder {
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
    pub fn bots(&self) -> &[u32] {
        &self.bots
    }

    /// The counters for the driver's conditions.
    #[must_use]
    pub fn progress(&self) -> Progress {
        let mut progress = self.progress;
        progress.bots = self.bots.len();
        progress.min_edges = self
            .bots
            .iter()
            .map(|bot| self.state.get(bot).map_or(0, |state| state.edges))
            .min()
            .unwrap_or(0);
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

    /// Writes the process-list snapshot before the first record, from the stop's `list` section.
    fn ensure_snapshot(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        if self.snapshot {
            return Ok(());
        }
        let section = stop.section("list")?;
        self.list_record(stop.regs.tick, section, "bin:0x93c5b8+0x25c/0x264")?;
        self.snapshot = true;
        Ok(())
    }

    /// Writes one `process_list` record from a walk.
    fn list_record(
        &mut self,
        tick: u64,
        section: &Section,
        cite: &str,
    ) -> Result<(), CaptureError> {
        let end = section.at("ln", 1)?;
        if end != SERVER_LIST {
            return Err(CaptureError::Unexpected(format!(
                "the process-list walk ended at {} instead of the head {}: the list is broken or too long",
                word_text(end),
                word_text(SERVER_LIST)
            )));
        }
        let mut vals = vec![dec(u32::try_from(section.rows.len()).unwrap_or(u32::MAX))];
        for row in &section.rows {
            let [object, after] = row.as_slice() else {
                return Err(CaptureError::Unexpected("a list row is not 2 words".into()));
            };
            vals.push(format!("{}/{}", word_text(*object), word_text(*after)));
        }
        self.push(tick, "process_list", &vals, cite);
        Ok(())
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
        if let Some(index) = self
            .pending
            .iter()
            .rposition(|pending| pending.ret == regs.pc && regs.esp > pending.esp)
        {
            self.state_return(stop, index, &mut reaction)?;
            return Ok(reaction);
        }
        match regs.pc {
            FRAME => self.frame(stop)?,
            EVENT_POST => self.event_post(stop)?,
            EVENT => self.event(stop)?,
            PROJ_TICK => self.proj_tick(stop)?,
            MOVE_IN => self.move_in(stop, &mut reaction)?,
            MOVE_USED => self.move_used(stop)?,
            PROCESS_ADD => {
                self.ensure_snapshot(stop)?;
                self.push(
                    regs.tick,
                    "process_add",
                    &[word_text(regs.ecx)],
                    "bin:0x486066",
                );
            }
            PROCESS_REMOVE => self.process_remove(stop)?,
            PROCESS_AFTER => self.process_after(stop)?,
            ORDER_ENTRY => self.list_pending = regs.ecx == SERVER_LIST,
            ORDER_RET => self.order_return(stop)?,
            COMMAND_IN => self.command_in(stop)?,
            COMMAND_OUT => self.command_out(stop)?,
            MOUNT_CALL => self.mount_call(stop)?,
            IMAGE_TICK => self.image_tick(stop)?,
            SET_STATE => self.state_entry(stop, &mut reaction)?,
            SET_AMMO => self.set_ammo(stop)?,
            FIRE => self.fire(stop)?,
            _ => {}
        }
        Ok(reaction)
    }

    /// `frame`: server list only.
    fn frame(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        if stop.regs.ecx != SERVER_LIST {
            return Ok(());
        }
        let section = stop.section("frame")?;
        let (delta, last_tick, last_time) = (
            section.at("f", 0)?,
            section.at("f", 1)?,
            section.at("f", 2)?,
        );
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "frame",
            &[dec(delta), dec(last_tick), dec(last_time)],
            "bin:0x48df70",
        );
        Ok(())
    }

    /// `event_post` from the register read at the return of `Sim::postEvent`.
    fn event_post(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let words = stop.section("event_post")?.words("ev")?;
        let [vtable, _next, time, seq, dest] = words.as_slice() else {
            return Err(CaptureError::Unexpected(
                "event_post: 5 words expected".into(),
            ));
        };
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "event_post",
            &[dec(*seq), dec(*time), word_text(*dest), word_text(*vtable)],
            "bin:0x450077",
        );
        Ok(())
    }

    /// `event` from the register read after the queue pop.
    fn event(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("event")?;
        let words = section.words("ev")?;
        let [vtable, _next, time, seq, dest] = words.as_slice() else {
            return Err(CaptureError::Unexpected("event: 5 words expected".into()));
        };
        let target = section.at("t", 0)?;
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "event",
            &[
                dec(*seq),
                dec(*time),
                word_text(*dest),
                word_text(*vtable),
                dec(target),
            ],
            "bin:0x4501bc",
        );
        Ok(())
    }

    /// `proj_tick`: a server projectile.
    fn proj_tick(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        if !stop.section("proj_tick")?.server()? {
            return Ok(());
        }
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "proj_tick",
            &[word_text(stop.regs.ecx)],
            "bin:0x4b5a90",
        );
        Ok(())
    }

    /// `move_in`, the bot's edge bookkeeping and its first `mount_state`.
    fn move_in(&mut self, stop: &Stop, reaction: &mut Reaction) -> Result<(), CaptureError> {
        let section = stop.section("move_in")?;
        if !section.server()? {
            return Ok(());
        }
        let bot = stop.regs.ecx;
        let disable = section
            .words("dis")?
            .first()
            .copied()
            .ok_or_else(|| CaptureError::Unexpected("move_in: no disableMove word".into()))?;
        let disable = flag(disable.to_le_bytes()[0], "disableMove (+0x830)")?;
        let mut vals = vec![word_text(bot), disable.clone()];
        let pointer = section.at("mv", 0)?;
        if pointer == 0 {
            vals.push("null".to_owned());
        } else {
            vals.extend(move_tokens(&section.words("move")?)?);
        }
        self.ensure_snapshot(stop)?;
        let first = !self.bots.contains(&bot);
        if first {
            self.bots.push(bot);
        }
        let tick = stop.regs.tick;
        self.push(tick, "move_in", &vals, "bin:0x4b0120");
        let locked = disable == "1";
        let entry = self.state.entry(bot).or_default();
        if entry.disable == Some(true) && !locked {
            entry.edges += 1;
        }
        entry.disable = Some(locked);
        if first {
            let slots = section.words("slots")?;
            let [a, b, c, d] = slots.as_slice() else {
                return Err(CaptureError::Unexpected(
                    "mount_state: 4 words expected".into(),
                ));
            };
            self.push(
                tick,
                "mount_state",
                &[
                    word_text(bot),
                    word_text(*a),
                    word_text(*b),
                    word_text(*c),
                    word_text(*d),
                ],
                "bin:0x4b0120+0x32c/0x3f8/0x4c4/0x590",
            );
        }
        reaction.server_tick = Some(bot);
        Ok(())
    }

    /// `move_used` of a server player.
    fn move_used(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let bot = stop.regs.ebx;
        if !self.bots.contains(&bot) {
            return Ok(());
        }
        let mut vals = vec![word_text(bot)];
        if stop.regs.esi == 0 {
            vals.push("null".to_owned());
        } else {
            vals.extend(move_tokens(&stop.section("move_used")?.words("move")?)?);
        }
        self.push(stop.regs.tick, "move_used", &vals, "bin:0x4b022c");
        Ok(())
    }

    /// `process_remove` of a server object.
    fn process_remove(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        if !stop.section("premove")?.server()? {
            return Ok(());
        }
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "process_remove",
            &[word_text(stop.regs.ecx)],
            "bin:0x486090",
        );
        Ok(())
    }

    /// `process_after` of a server object.
    fn process_after(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("pafter")?;
        if !section.server()? {
            return Ok(());
        }
        let after = section.at("a", 0)?;
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "process_after",
            &[word_text(stop.regs.ecx), word_text(after)],
            "bin:0x4860a0",
        );
        Ok(())
    }

    /// `process_list` at the return of a server `orderList`.
    fn order_return(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        if !std::mem::take(&mut self.list_pending) {
            return Ok(());
        }
        self.ensure_snapshot(stop)?;
        let section = stop.section("list")?;
        self.list_record(stop.regs.tick, section, "bin:0x48dd09+0x93c5b8/0x25c/0x264")
    }

    /// `command_in`: the server's dispatch of a remote command.
    fn command_in(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("cmd_in")?;
        let name = section
            .string("name")?
            .ok_or_else(|| CaptureError::Unexpected("command_in: no command name".into()))?;
        let (conn, control) = (section.at("c", 0)?, section.at("c", 1)?);
        let id = section
            .string("id")?
            .ok_or_else(|| CaptureError::Unexpected("command_in: no id text".into()))?;
        if id.trim().parse::<u32>().ok() != Some(conn) {
            return Err(CaptureError::Unexpected(format!(
                "command_in: the text at 0x945798 is {id:?} but [EBP+0xc0] is {conn}: EBP is not the connection at bin:0x5168fe"
            )));
        }
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "command_in",
            &[name, word_text(conn), word_text(control)],
            "bin:0x5168fe",
        );
        Ok(())
    }

    /// `command_out` and the equip counter.
    fn command_out(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("cmd_out")?;
        let name = section
            .string("name")?
            .ok_or_else(|| CaptureError::Unexpected("command_out: no command name".into()))?;
        let conn = section.at("c", 0)?;
        if name == "serverCmdEquipItem" {
            self.progress.equips += 1;
        }
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "command_out",
            &[name, word_text(conn)],
            "bin:0x516903",
        );
        Ok(())
    }

    /// `mount_call`, and `mount_names` after the first slot-0 mount of an image.
    fn mount_call(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("mount")?;
        if !section.server()? {
            return Ok(());
        }
        let (caller, image, slot) = (
            section.at("m", 0)?,
            section.at("m", 1)?,
            section.at("m", 2)?,
        );
        if slot > 3 {
            return Err(CaptureError::Unexpected(format!(
                "mountImage slot {slot} is not 0..=3"
            )));
        }
        let bot = stop.regs.ecx;
        self.ensure_snapshot(stop)?;
        let tick = stop.regs.tick;
        self.push(
            tick,
            "mount_call",
            &[
                word_text(bot),
                dec(slot),
                word_text(image),
                word_text(caller),
            ],
            "bin:0x4d17a0",
        );
        if slot == 0 && image != 0 && self.named.insert(image) {
            if section.val("nm").is_err() {
                return Err(CaptureError::Unexpected(
                    "mount_names: the stateName walk did not complete".into(),
                ));
            }
            let mut vals = vec![word_text(bot), word_text(image)];
            for index in 0..STATE_NAMES {
                vals.push(
                    section
                        .string(&format!("n{index}"))?
                        .unwrap_or_else(|| "-".to_owned()),
                );
            }
            self.push(tick, "mount_names", &vals, "bin:0x4d17a0+0x48");
        }
        Ok(())
    }

    /// The name of the state at a `StateData*` block, `-` for none.
    fn state_name(section: &Section, name: &str) -> Result<String, CaptureError> {
        Ok(section.string(name)?.unwrap_or_else(|| "-".to_owned()))
    }

    /// `image_tick`: a timed or trigger-driven advance of one mounted slot.
    fn image_tick(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("image_tick")?;
        if !section.server()? {
            return Ok(());
        }
        let (slot, dt) = (section.at("a", 0)?, section.at("a", 1)?);
        if slot > 3 {
            return Err(CaptureError::Unexpected(format!(
                "updateImageState slot {slot} is not 0..=3"
            )));
        }
        let words = section.words("slot")?;
        if words.first().copied().unwrap_or(0) == 0 {
            return Ok(());
        }
        let (delay, flags) = (
            words.get(8).copied().unwrap_or(0),
            words.get(10).copied().unwrap_or(0).to_le_bytes(),
        );
        let state = Self::state_name(section, "name")?;
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "image_tick",
            &[
                word_text(stop.regs.ecx),
                dec(slot),
                word_text(dt),
                word_text(delay),
                state,
                flag(flags[0], "triggerDown (+0x28)")?,
                flag(flags[1], "ammo (+0x29)")?,
            ],
            "bin:0x4d51f0",
        );
        Ok(())
    }

    /// `setImageState` entry: remember the old state and wait for the return.
    fn state_entry(&mut self, stop: &Stop, reaction: &mut Reaction) -> Result<(), CaptureError> {
        let section = stop.section("set_state")?;
        if !section.server()? {
            return Ok(());
        }
        let (slot, ret) = (section.at("a", 0)?, section.at("a", 1)?);
        if slot > 3 {
            return Ok(());
        }
        let (base, block, _state) = (
            section.at("sb", 0)?,
            section.at("sb", 1)?,
            section.at("sb", 2)?,
        );
        if block == 0 {
            return Ok(());
        }
        let old = Self::state_name(section, "name")?;
        self.pending.push(PendingState {
            bot: stop.regs.ecx,
            slot: u8::try_from(slot).unwrap_or(0),
            old,
            ret,
            esp: stop.regs.esp,
            base,
        });
        reaction.tbreaks.push(ret);
        Ok(())
    }

    /// `setImageState` return: the new state and the delay after the call.
    fn state_return(
        &mut self,
        stop: &Stop,
        index: usize,
        reaction: &mut Reaction,
    ) -> Result<(), CaptureError> {
        let pending = self.pending.remove(index);
        let section = stop.section("state_ret")?;
        let delay = section.at("r", 1)?;
        let new = Self::state_name(section, "name")?;
        self.ensure_snapshot(stop)?;
        let tick = stop.regs.tick;
        if pending.slot == 0 && new == "DryFire" {
            self.progress.dryfires += 1;
            let _ = self.progress.first_dry.get_or_insert(tick);
        }
        self.push(
            tick,
            "image_state",
            &[
                word_text(pending.bot),
                dec(u32::from(pending.slot)),
                pending.old,
                new,
                word_text(delay),
            ],
            "bin:0x4d49f0",
        );
        if self.pending.iter().any(|other| other.ret == pending.ret) {
            reaction.tbreaks.push(pending.ret);
        }
        Ok(())
    }

    /// `set_image_ammo`: slot and value from the console arguments.
    fn set_ammo(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("ammo")?;
        if !section.server()? {
            return Ok(());
        }
        let bot = section.at("o", 0)?;
        let text = |name: &str| -> Result<String, CaptureError> {
            section
                .string(name)?
                .ok_or_else(|| CaptureError::Unexpected(format!("setImageAmmo: no {name} text")))
        };
        let slot: u32 = text("slot")?
            .trim()
            .parse()
            .map_err(|_| CaptureError::Unexpected("setImageAmmo slot is not a number".into()))?;
        if slot > 3 {
            return Err(CaptureError::Unexpected(format!(
                "setImageAmmo slot {slot} is not 0..=3"
            )));
        }
        let value = text("value")?;
        // `dAtob`: "0" and "false" are false, anything else true.
        let on = !(value.trim() == "0" || value.trim().eq_ignore_ascii_case("false"));
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "set_image_ammo",
            &[
                word_text(bot),
                dec(slot),
                if on { "1" } else { "0" }.to_owned(),
            ],
            "bin:0x4c83b0",
        );
        Ok(())
    }

    /// `fire`: one `getImageLastPower` call of a server shooter.
    fn fire(&mut self, stop: &Stop) -> Result<(), CaptureError> {
        let section = stop.section("fire")?;
        if !section.server()? {
            return Ok(());
        }
        let shooter = section.at("o", 0)?;
        self.progress.fires += 1;
        self.progress.last_fire = Some(stop.regs.tick);
        self.ensure_snapshot(stop)?;
        self.push(
            stop.regs.tick,
            "fire",
            &[word_text(shooter)],
            "bin:0x4c8130+esp4",
        );
        Ok(())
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

    /// Events an injected script posted, read from the queue after `Con::evaluate` returned.
    ///
    /// The debugger cannot stop inside a function it called, so the breakpoint at the return of `Sim::postEvent` is
    /// disabled during an injected evaluate; the events are still queued when the call returns (they are due later), so
    /// their `seq time dest vtable` are read from the queue nodes (`bin:0x92fdd4`, `+4` next, `+8` time, `+0xc` seq,
    /// `+0x10` dest, `[node]` vtable), in posting order.
    pub fn posted(&mut self, tick: u64, events: &[[u32; 4]]) {
        for [seq, time, dest, vtable] in events {
            self.push(
                tick,
                "event_post",
                &[dec(*seq), dec(*time), word_text(*dest), word_text(*vtable)],
                "bin:0x92fdd4+0x4/0x8/0xc/0x10",
            );
        }
    }

    /// The stop script for the next `continue`: the static reads plus the dynamic ones.
    #[must_use]
    pub fn stop_script(&self) -> String {
        let mut script = String::from(STATIC_SCRIPT);
        if !self.snapshot {
            script.push_str(LIST_WALK);
        }
        if self.list_pending {
            let _ = write!(script, "if $pc == 0x{ORDER_RET:x}\n{LIST_WALK}end\n");
        }
        let mut seen: Vec<u32> = Vec::new();
        for pending in self.pending.iter().rev() {
            if seen.contains(&pending.ret) {
                continue;
            }
            seen.push(pending.ret);
            let base = pending.base;
            let _ = write!(
                script,
                "if $pc == 0x{:x}\n echo @@S state_ret\\n\n printf \"@@V r %x %x\\n\", *(unsigned int*)(0x{base:x}+4), *(unsigned int*)(0x{base:x}+0x20)\n if *(unsigned int*)(0x{base:x}+4) != 0\n  echo @@B name\\n\n  x/s *(unsigned int*)*(unsigned int*)(0x{base:x}+4)\n end\nend\n",
                pending.ret
            );
        }
        script
    }

    /// The gdb text that reads the new events of the queue after an injected evaluate.
    #[must_use]
    pub fn queue_script(from: u32, to: u32) -> String {
        format!(
            "echo @@S queue\\n\nset $qp = *(unsigned int*)0x{QUEUE_HEAD:x}\nset $qn = 0\nwhile $qp != 0 && $qn < 20000\n if *(unsigned int*)($qp+0xc) >= 0x{from:x} && *(unsigned int*)($qp+0xc) < 0x{to:x}\n  printf \"@@L %x %x %x %x\\n\", *(unsigned int*)($qp+0xc), *(unsigned int*)($qp+8), *(unsigned int*)($qp+0x10), *(unsigned int*)$qp\n end\n set $qp = *(unsigned int*)($qp+4)\n set $qn = $qn + 1\nend\nprintf \"@@V qn %x\\n\", $qn\n"
        )
    }

    /// The gdb text that reads the server process list (objects with their `processAfter` links).
    #[must_use]
    pub fn list_script() -> &'static str {
        LIST_WALK
    }

    /// Parses the output of [`Self::list_script`] into `(object, after)` pairs, head to tail.
    ///
    /// # Errors
    ///
    /// Returns an error when the walk did not end at the list head.
    pub fn list_rows(lines: &[String]) -> Result<Vec<(u32, u32)>, CaptureError> {
        let stop_like: Vec<String> = ["@@REGS 0 0 0 0 0 0 0 0".to_owned(), "@@TICK 0".to_owned()]
            .into_iter()
            .chain(lines.iter().cloned())
            .collect();
        let stop = parse_stop(&stop_like)?;
        let section = stop.section("list")?;
        if section.at("ln", 1)? != SERVER_LIST {
            return Err(CaptureError::Unexpected(
                "the process-list walk did not end at the head".into(),
            ));
        }
        section
            .rows
            .iter()
            .map(|row| match row.as_slice() {
                [object, after] => Ok((*object, *after)),
                _ => Err(CaptureError::Unexpected("a list row is not 2 words".into())),
            })
            .collect()
    }

    /// Parses the output of [`Self::queue_script`] into `[seq, time, dest, vtable]` rows, in posting order.
    ///
    /// # Errors
    ///
    /// Returns an error when the walk did not finish.
    pub fn queue_events(lines: &[String]) -> Result<Vec<[u32; 4]>, CaptureError> {
        let stop_like: Vec<String> = ["@@REGS 0 0 0 0 0 0 0 0".to_owned(), "@@TICK 0".to_owned()]
            .into_iter()
            .chain(lines.iter().cloned())
            .collect();
        let stop = parse_stop(&stop_like)?;
        let section = stop.section("queue")?;
        let _ = section.val("qn")?;
        let mut events: Vec<[u32; 4]> = Vec::new();
        for row in &section.rows {
            let [seq, time, dest, vtable] = row.as_slice() else {
                return Err(CaptureError::Unexpected(
                    "a queue row is not 4 words".into(),
                ));
            };
            events.push([*seq, *time, *dest, *vtable]);
        }
        events.sort_by_key(|event| event[0]);
        Ok(events)
    }
}

/// The process-list walk as GDB text (`@@L object after` rows, then `@@V ln count end`).
const LIST_WALK: &str = "echo @@S list\\n
set $lp = *(unsigned int*)0x93c814
set $ln = 0
while $lp != 0x93c5b8 && $ln < 6000
 printf \"@@L %x %x\\n\", $lp, *(unsigned int*)($lp+0x264)
 set $lp = *(unsigned int*)($lp+0x25c)
 set $ln = $ln + 1
end
printf \"@@V ln %x %x\\n\", $ln, $lp
";

/// The reads of every static breakpoint, selected by the program counter (`bin:` addresses in the module docs).
const STATIC_SCRIPT: &str = "printf \"@@REGS %x %x %x %x %x %x %x %x\\n\", $pc, $ecx, $esp, $eax, $ebx, $esi, $edi, $ebp
printf \"@@TICK %x\\n\", *(unsigned int*)0x93c828
if $pc == 0x48df70
 echo @@S frame\\n
 printf \"@@V f %x %x %x\\n\", *(unsigned int*)($esp+4), *(unsigned int*)0x93c828, *(unsigned int*)0x93c82c
end
if $pc == 0x450077
 echo @@S event_post\\n
 echo @@B ev\\n
 x/5wx (unsigned int)$ecx
end
if $pc == 0x4501bc
 echo @@S event\\n
 echo @@B ev\\n
 x/5wx (unsigned int)$esi
 printf \"@@V t %x\\n\", *(unsigned int*)0x92fdec
end
if $pc == 0x4b5a90
 echo @@S proj_tick\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
end
if $pc == 0x4b0120
 echo @@S move_in\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
 echo @@B dis\\n
 x/1wx (unsigned int)$ecx+0x830
 set $mv = *(unsigned int*)($esp+4)
 printf \"@@V mv %x\\n\", $mv
 if $mv != 0
  echo @@B move\\n
  x/17wx $mv
 end
 echo @@B slots\\n
 x/1wx (unsigned int)$ecx+0x32c
 x/1wx (unsigned int)$ecx+0x3f8
 x/1wx (unsigned int)$ecx+0x4c4
 x/1wx (unsigned int)$ecx+0x590
end
if $pc == 0x4b022c
 echo @@S move_used\\n
 if (unsigned int)$esi != 0
  echo @@B move\\n
  x/17wx (unsigned int)$esi
 end
end
if $pc == 0x486090
 echo @@S premove\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
end
if $pc == 0x4860a0
 echo @@S pafter\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
 printf \"@@V a %x\\n\", *(unsigned int*)($esp+4)
end
if $pc == 0x5168fe
 echo @@S cmd_in\\n
 echo @@B name\\n
 x/s *(unsigned int*)*(unsigned int*)($esp+4)
 printf \"@@V c %x %x\\n\", *(unsigned int*)((unsigned int)$ebp+0xc0), *(unsigned int*)((unsigned int)$ebp+0x348)
 echo @@B id\\n
 x/s 0x945798
end
if $pc == 0x516903
 echo @@S cmd_out\\n
 echo @@B name\\n
 x/s 0x945170
 printf \"@@V c %x\\n\", *(unsigned int*)((unsigned int)$ebp+0xc0)
end
if $pc == 0x4d17a0
 echo @@S mount\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
 set $img = *(unsigned int*)($esp+4)
 printf \"@@V m %x %x %x\\n\", *(unsigned int*)$esp, $img, *(unsigned int*)($esp+8)
 if $img != 0
  set $ni = 0
  while $ni < 31
   set $nw = *(unsigned int*)($img + 0x48 + 4 * $ni)
   if $nw != 0
    printf \"@@B n%d\\n\", $ni
    x/s $nw
   end
   set $ni = $ni + 1
  end
  printf \"@@V nm %x\\n\", $ni
 end
end
if $pc == 0x4d51f0
 echo @@S image_tick\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
 set $slot = *(unsigned int*)($esp+4)
 printf \"@@V a %x %x\\n\", $slot, *(unsigned int*)($esp+8)
 if $slot < 4
  set $sb = (unsigned int)$ecx + 0x32c + 0xcc * $slot
  echo @@B slot\\n
  x/11wx $sb
  if *(unsigned int*)($sb+4) != 0
   echo @@B name\\n
   x/s *(unsigned int*)*(unsigned int*)($sb+4)
  end
 end
end
if $pc == 0x4d49f0
 echo @@S set_state\\n
 echo @@B flags\\n
 x/1wx (unsigned int)$ecx+0x40
 set $slot = *(unsigned int*)($esp+4)
 printf \"@@V a %x %x\\n\", $slot, *(unsigned int*)$esp
 if $slot < 4
  set $sb = (unsigned int)$ecx + 0x32c + 0xcc * $slot
  printf \"@@V sb %x %x %x\\n\", $sb, *(unsigned int*)$sb, *(unsigned int*)($sb+4)
  if *(unsigned int*)($sb+4) != 0
   echo @@B name\\n
   x/s *(unsigned int*)*(unsigned int*)($sb+4)
  end
 end
end
if $pc == 0x4c83b0
 echo @@S ammo\\n
 set $o = *(unsigned int*)($esp+4)
 printf \"@@V o %x\\n\", $o
 echo @@B flags\\n
 x/1wx $o+0x40
 set $av = *(unsigned int*)($esp+0xc)
 echo @@B slot\\n
 x/s *(unsigned int*)($av+8)
 echo @@B value\\n
 x/s *(unsigned int*)($av+12)
end
if $pc == 0x4c8130
 echo @@S fire\\n
 set $o = *(unsigned int*)($esp+4)
 printf \"@@V o %x\\n\", $o
 echo @@B flags\\n
 x/1wx $o+0x40
end
";

#[cfg(test)]
/// Tests the stop parser and the record builders on stop output written by hand.
mod tests {
    use super::{
        BREAKPOINTS, EvRecorder, FRAME, IMAGE_TICK, MOUNT_CALL, MOVE_IN, ORDER_ENTRY, ORDER_RET,
        PROCESS_ADD, SERVER_LIST, SET_STATE, Stop, parse_stop,
    };

    /// Output lines of one stop, with the `(gdb)` prompts the real GDB prints in front of the first line.
    fn stop(pc: u32, ecx: u32, esp: u32, tick: u32, body: &[&str]) -> Stop {
        let mut lines = vec![
            "Continuing.".to_owned(),
            format!("(gdb) @@REGS {pc:x} {ecx:x} {esp:x} 0 {ecx:x} 0 0 0"),
            format!("@@TICK {tick:x}"),
        ];
        lines.extend(body.iter().map(|line| (*line).to_owned()));
        parse_stop(&lines).unwrap()
    }

    /// An empty list walk (head only).
    const LIST: [&str; 3] = ["@@S list", "@@L 100 0", "@@V ln 1 93c5b8"];

    /// The numbers and flags of a bool byte.
    const MOVE: [&str; 6] = [
        "@@B move",
        "0x7000:\t0x00000000\t0x00000000\t0x00000000\t0x00000000",
        "0x7010:\t0x00000000\t0x00000000\t0x3f800000\t0x00000000",
        "0x7020:\t0x00000000\t0x00000000\t0x00000000\t0x00000000",
        "0x7030:\t0x00000000\t0x00000000\t0x01000000\t0x00000000",
        "0x7040:\t0x00000000",
    ];

    /// A `move_in` stop of a server player.
    fn move_in(tick: u32, disable: u32, slots: &str) -> Stop {
        let mut body: Vec<&str> = LIST.to_vec();
        body.extend([
            "@@S move_in",
            "@@B flags",
            "0x100040:\t0x00000001",
            "@@B dis",
            if disable == 1 {
                "0x100830:\t0x00000001"
            } else {
                "0x100830:\t0x00000000"
            },
            "@@V mv 7000",
        ]);
        body.extend(MOVE);
        body.extend(["@@B slots", slots]);
        stop(MOVE_IN, 0x0010_0000, 0x1000, tick, &body)
    }

    /// The first stop writes the snapshot, then the record; the bot gets one `mount_state`; edges are counted.
    #[test]
    fn move_in_records_snapshot_state_and_edges() {
        let mut rec = EvRecorder::new();
        let slots = "0x100000:\t0x00000000\t0x00000000\t0x00000000\t0x00000000";
        let _ = rec.handle(&move_in(32, 1, slots)).unwrap();
        let _ = rec.handle(&move_in(64, 0, slots)).unwrap();
        let rows = rec.rows();
        let keys: Vec<&str> = rows.iter().map(|row| row.key.as_str()).collect();
        assert_eq!(keys, ["process_list", "move_in", "mount_state", "move_in"]);
        assert_eq!(
            rows.first().map(|row| row.cite.as_str()),
            Some("bin:0x93c5b8+0x25c/0x264")
        );
        assert_eq!(rec.progress().min_edges, 1);
        assert_eq!(
            rows.get(1).map(|row| row.vals.join(" ")),
            Some(
                "2 32 0x00100000 1 0x3f800000 0x00000000 0x00000000 0x00000000 0x00000000 0x00000000 0 0 0 1 0 0 0 0 0"
                    .to_owned()
            )
        );
    }

    /// A ghost object (flags bit 1 set) writes nothing, and no snapshot yet.
    #[test]
    fn ghost_move_in_is_dropped() {
        let mut rec = EvRecorder::new();
        let mut body: Vec<&str> = LIST.to_vec();
        body.extend(["@@S move_in", "@@B flags", "0x100040:\t0x00000002"]);
        let _ = rec
            .handle(&stop(MOVE_IN, 0x0010_0000, 0x1000, 32, &body))
            .unwrap();
        assert_eq!(rec.rows().len(), 0);
        assert!(rec.stop_script().contains("@@S list"));
    }

    /// `orderList` of the client list writes no `process_list`; the server list's return does.
    #[test]
    fn order_list_only_for_the_server_list() {
        let mut rec = EvRecorder::new();
        let slots = "0x100000:\t0x00000000\t0x00000000\t0x00000000\t0x00000000";
        let _ = rec.handle(&move_in(32, 0, slots)).unwrap();
        let before = rec.rows().len();
        let _ = rec
            .handle(&stop(ORDER_ENTRY, 0x0093_c1b8, 0x1000, 32, &[]))
            .unwrap();
        let _ = rec.handle(&stop(ORDER_RET, 0, 0x1000, 32, &LIST)).unwrap();
        assert_eq!(rec.rows().len(), before);
        let _ = rec
            .handle(&stop(ORDER_ENTRY, SERVER_LIST, 0x1000, 32, &[]))
            .unwrap();
        assert!(rec.stop_script().contains("if $pc == 0x48dd09"));
        let _ = rec.handle(&stop(ORDER_RET, 0, 0x1000, 32, &LIST)).unwrap();
        assert_eq!(
            rec.rows().last().map(|row| row.key.as_str()),
            Some("process_list")
        );
    }

    /// A frame of the client list writes nothing; the server's writes decimals and `tick == last_tick`.
    #[test]
    fn frame_server_only() {
        let mut rec = EvRecorder::new();
        let mut body: Vec<&str> = LIST.to_vec();
        body.extend(["@@S frame", "@@V f 20 40 3e"]);
        let _ = rec
            .handle(&stop(FRAME, 0x0093_c1b8, 0x1000, 64, &body))
            .unwrap();
        assert_eq!(rec.rows().len(), 0);
        let _ = rec
            .handle(&stop(FRAME, SERVER_LIST, 0x1000, 64, &body))
            .unwrap();
        let last = rec.rows().last().unwrap();
        assert_eq!(last.vals.join(" "), "2 64 32 64 62");
    }

    /// `setImageState` entry sets a pending return; the return writes `image_state` with old and new names.
    #[test]
    fn image_state_pairs_entry_and_return() {
        let mut rec = EvRecorder::new();
        let slots = "0x100000:\t0x00000000\t0x00000000\t0x00000000\t0x00000000";
        let _ = rec.handle(&move_in(32, 0, slots)).unwrap();
        let entry = stop(
            SET_STATE,
            0x0010_0000,
            0x2000,
            32,
            &[
                "@@S set_state",
                "@@B flags",
                "0x100040:\t0x00000001",
                "@@V a 0 4d1b00",
                "@@V sb 10032c 5000 6000",
                "@@B name",
                "0x6000:\t\"Preactivate\"",
            ],
        );
        let reaction = rec.handle(&entry).unwrap();
        assert_eq!(reaction.tbreaks, vec![0x004d_1b00]);
        assert!(rec.stop_script().contains("if $pc == 0x4d1b00"));
        let back = stop(
            0x004d_1b00,
            0,
            0x2010,
            32,
            &[
                "@@S state_ret",
                "@@V r 6100 3f800000",
                "@@B name",
                "0x6100:\t\"Activate\"",
            ],
        );
        let _ = rec.handle(&back).unwrap();
        let last = rec.rows().last().unwrap();
        assert_eq!(last.key, "image_state");
        assert_eq!(
            last.vals.join(" "),
            "4 32 0x00100000 0 Preactivate Activate 0x3f800000"
        );
        assert!(!rec.stop_script().contains("if $pc == 0x4d1b00"));
    }

    /// An empty slot (no datablock) writes no `image_tick`; a mounted one writes the raw words.
    #[test]
    fn image_tick_skips_empty_slots() {
        let mut rec = EvRecorder::new();
        let slots = "0x100000:\t0x00000000\t0x00000000\t0x00000000\t0x00000000";
        let _ = rec.handle(&move_in(32, 0, slots)).unwrap();
        let empty = stop(
            IMAGE_TICK,
            0x0010_0000,
            0x2000,
            32,
            &[
                "@@S image_tick",
                "@@B flags",
                "0x100040:\t0x00000001",
                "@@V a 0 3d03126f",
                "@@B slot",
                "0x1:\t0x00000000\t0x00000000\t0x00000000\t0x00000000",
                "0x2:\t0x00000000\t0x00000000\t0x00000000\t0x00000000",
                "0x3:\t0x00000000\t0x00000000\t0x00000000",
            ],
        );
        let before = rec.rows().len();
        let _ = rec.handle(&empty).unwrap();
        assert_eq!(rec.rows().len(), before);
        let mounted = stop(
            IMAGE_TICK,
            0x0010_0000,
            0x2000,
            32,
            &[
                "@@S image_tick",
                "@@B flags",
                "0x100040:\t0x00000001",
                "@@V a 0 3d03126f",
                "@@B slot",
                "0x1:\t0x00005000\t0x00006000\t0x00000000\t0x00000000",
                "0x2:\t0x00000000\t0x00000000\t0x00000000\t0x00000000",
                "0x3:\t0x3f4ccccd\t0x00000000\t0x00000101",
                "@@B name",
                "0x6000:\t\"Activate\"",
            ],
        );
        let _ = rec.handle(&mounted).unwrap();
        assert_eq!(
            rec.rows().last().map(|row| row.vals.join(" ")),
            Some("4 32 0x00100000 0 0x3d03126f 0x3f4ccccd Activate 1 1".to_owned())
        );
    }

    /// `mount_call` writes `mount_names` once per image, `-` for a null name; a non-completing walk fails.
    #[test]
    fn mount_names_once_per_image() {
        let mut rec = EvRecorder::new();
        let mut body = LIST.to_vec();
        body.extend([
            "@@S mount",
            "@@B flags",
            "0x100040:\t0x00000001",
            "@@V m 4c7e30 5000 0",
            "@@B n0",
            "0x1:\t\"Preactivate\"",
            "@@B n2",
            "0x2:\t\"Ready\"",
            "@@V nm 1f",
        ]);
        let mount = stop(MOUNT_CALL, 0x0010_0000, 0x2000, 32, &body);
        let _ = rec.handle(&mount).unwrap();
        let names = rec.rows().last().unwrap();
        assert_eq!(names.key, "mount_names");
        assert_eq!(names.vals.get(4).map(String::as_str), Some("Preactivate"));
        assert_eq!(names.vals.get(5).map(String::as_str), Some("-"));
        assert_eq!(names.vals.get(6).map(String::as_str), Some("Ready"));
        assert_eq!(names.vals.len(), 2 + 2 + 31);
        let before = rec.rows().len();
        let _ = rec.handle(&mount).unwrap();
        assert_eq!(rec.rows().len(), before + 1);
        let mut other = EvRecorder::new();
        let _ = body.pop();
        let broken = stop(MOUNT_CALL, 0x0010_0000, 0x2000, 32, &body);
        assert!(other.handle(&broken).is_err());
    }

    /// A process add is recorded after the snapshot; EBP not being the connection fails the capture.
    #[test]
    fn add_and_command_checks() {
        let mut rec = EvRecorder::new();
        let _ = rec
            .handle(&stop(PROCESS_ADD, 0x500, 0x1000, 32, &LIST))
            .unwrap();
        let keys: Vec<&str> = rec.rows().iter().map(|row| row.key.as_str()).collect();
        assert_eq!(keys, ["process_list", "process_add"]);
        let good = stop(
            super::COMMAND_IN,
            0,
            0x1000,
            32,
            &[
                "@@S cmd_in",
                "@@B name",
                "0x1:\t\"serverCmdEquipItem\"",
                "@@V c 7 100",
                "@@B id",
                "0x2:\t\"7\"",
            ],
        );
        let _ = rec.handle(&good).unwrap();
        assert_eq!(
            rec.rows().last().map(|row| row.vals.join(" ")),
            Some("3 32 serverCmdEquipItem 0x00000007 0x00000100".to_owned())
        );
        let bad = stop(
            super::COMMAND_IN,
            0,
            0x1000,
            32,
            &[
                "@@S cmd_in",
                "@@B name",
                "0x1:\t\"serverCmdEquipItem\"",
                "@@V c 7 100",
                "@@B id",
                "0x2:\t\"9\"",
            ],
        );
        assert!(rec.handle(&bad).unwrap_err().to_string().contains("EBP"));
    }

    /// The queue walk lists the new events in posting order.
    #[test]
    fn queue_rows_sorted_by_seq() {
        let lines = [
            "@@S queue",
            "@@L 8 64 10 730000",
            "@@L 7 64 10 730000",
            "@@V qn 3",
        ]
        .map(str::to_owned);
        let events = EvRecorder::queue_events(&lines).unwrap();
        assert_eq!(events.first().map(|event| event[0]), Some(7));
        assert_eq!(events.len(), 2);
        assert!(EvRecorder::queue_events(&["@@S queue".to_owned()]).is_err());
    }

    /// The static breakpoint list is the set the stop script handles.
    #[test]
    fn script_handles_every_breakpoint() {
        let script = EvRecorder::new().stop_script();
        for address in BREAKPOINTS {
            let needle = format!("0x{address:x}");
            assert!(
                script.contains(&needle)
                    || matches!(address, 0x0048_dbd0 | 0x0048_6066 | 0x0048_dd09),
                "no read for {needle}"
            );
        }
    }
}
