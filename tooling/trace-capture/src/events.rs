//! The run-wide event stream `events.txt` (T-005): its record types, the parser, and the scenario goals about it.
//!
//! The per-shot files of a run cannot say in which order things happened between shots (a refill between turns, a
//! trigger held while the bots are locked, an event against a tick). `events.txt` is one file for the whole run, in
//! execution order. Every record carries `<order> <tick>` as its first two values (decimal).
//!
//! - `order` counts 1, 2, 3, ... without gaps, so a lost record is a failure. It is the only value the recorder
//!   writes itself.
//! - `tick` is **the engine's clock**: the raw `u32` at `bin:0x93c828`, the server `ProcessList`'s `lastTick`
//!   (`ProcessList + 0x270`; the instance is `0x93c5b8`, passed in `ECX` by `serverProcess` `bin:0x483020`, which calls
//!   `advanceServerTime` `bin:0x48df70`). It is a multiple of 32 (ms) that grows by 32 after each `advanceObjects`
//!   (`bin:0x48e01b`), so every object tick of one engine tick carries the same value, the scheduled events of the
//!   frame carry the value after the frame's last tick, and it never decreases. It is read at every stop, never counted
//!   by the recorder. A `write` record of `run.txt` for an action carries the same raw value (the `action` record
//!   must match it).
//! - Every other value is a raw read of a register, the stack or memory at the cited address (an f32 or word as
//!   `0x%08x`, a flag byte as `0`/`1`, a C string as its text); the recorder computes no field. Only `action` is not
//!   an engine read: it repeats what the action file declared.
//!
//! Every record is read from a **server** object only (the `+0x40` flags test `bin:0x4b5a90+0x40` classifies ghosts);
//! stops at client ghosts are discarded, because the client process runs after the scheduled events of the same
//! frame and would break the frame order the stream is there to show. Citations are `bin:0x...` except `action`,
//! which cites the declared effect's `script:` line.
//!
//! | Record | Values after `<order> <tick>` | Read at (`bin:`) |
//! | --- | --- | --- |
//! | `frame` | `<delta> <last_tick> <last_time>` (decimal ms) | `0x48df70` entry: `[esp+4]`, `ECX+0x270`, `ECX+0x274`; `tick` equals `last_tick` |
//! | `event_post` | `<seq> <time> <dest> <vtable>` | `0x450077` (return of `Sim::postEvent`): `ECX` event, `+0xc`, `+8`, `+0x10`, `[ECX]` |
//! | `event` | `<seq> <time> <dest> <vtable> <target>` | `0x4501bc` (after the pop): `ESI` event, `[0x92fdec]` target |
//! | `proj_tick` | `<object>` | `0x4b5a90` |
//! | `move_in` | `<bot> <disable_move> <move>` | `0x4b0120` entry: `[esp+4]` move, `ECX+0x830` |
//! | `move_used` | `<bot> <move>` | `0x4b022c`: `ESI` the move the tick uses |
//! | `process_add` | `<object>` | `0x486066` (`GameBase::onAdd` `0x486020`, server branch: `push 0x93c5b8; call 0x402973` -> `plLinkBefore(head)` `0x485bc0`): `ECX` |
//! | `process_remove` | `<object>` | `0x486090` (`call plUnlink`, `GameBase::onRemove`): `ECX` |
//! | `process_after` | `<this> <after>` | `0x4860a0` (`GameBase::processAfter`) entry: `ECX`, `[esp+4]` |
//! | `process_list` | `<n> <obj>/<after> ...` (`n` pairs of words) | a snapshot at the first stop (`bin:0x93c5b8+0x25c`), then every `orderList` return (`0x48dd09`): walk `next` (`+0x25c`) from `[0x93c5b8+0x25c]` until `0x93c5b8`, each object with its `+0x264` |
//! | `command_in` | `<name> <conn> <control>` | `0x5168fe` (`RemoteCommandEvent::process`, server branch, call of `Con::execute`): `[argv[0]]` text, `[EBP+0xc0]`, `[EBP+0x348]` |
//! | `command_out` | `<name> <conn>` | `0x516903` (return of that call): text at `0x945170`, `[EBP+0xc0]` |
//! | `mount_state` | `<bot> <slot0> <slot1> <slot2> <slot3>` image datablock words | first `move_in` of the bot: `+0x32c`, `+0x3f8`, `+0x4c4`, `+0x590` |
//! | `mount_call` | `<bot> <slot> <image> <caller>` | `0x4d17a0` entry (`ShapeBase::mountImage`) |
//! | `mount_names` | `<bot> <image> <name0> ... <name30>` (31 entries, `-` for a null one) | after the first slot-0 `mount_call` of an image: the 31 words at `<image> + 0x48`, each read as a C string |
//! | `action` | `<index> <bot> <call>` | the `Con::evaluate` of an `--action-dir` file; cites its `script:` effect |
//! | `image_tick` | `<bot> <slot> <dt> <delay> <state> <trigger_down> <ammo>` | `0x4d51f0` entry (`updateImageState`); `state` is the C string at `[[slot+4]]` |
//! | `image_state` | `<bot> <slot> <old> <new> <delay_after>` | `0x4d49f0` return (`setImageState`); names as for `image_tick` |
//! | `set_image_ammo` | `<bot> <slot> <value>` | `0x4c83b0` (console `setImageAmmo`) |
//! | `fire` | `<shooter>` | `0x4c8130` entry (`getImageLastPower`, called once per projectile by `shootFrom`) |
//!
//! A `<move>` is `null` (no move: an object the server does not drive and that has no AI move) or 15 tokens:
//! `x y z yaw pitch roll` (f32 bit words), then `freelook fp blimp t0 t1 t2 t3 t4 t5` (`0` or `1`), the `Move` layout
//! of `docs/tasks/open/T-005-observe-gameplay.md` (Phase 1, (f)). `dt`, `delay` are f32 bit words; `slot` is `0..=3`.
//!
//! **Process list.** `GameBase::onAdd` links a server object before the head of the server process list
//! (`bin:0x48605f push 0x93c5b8; call 0x402973`, thunk to `plLinkBefore` `bin:0x485bc0`: `next(+0x25c) = head`,
//! `prev(+0x260) = head.prev`, `head.prev = this`, `prev.next = this`), so a new object is appended at the tail.
//! `processAfter` (`bin:0x4860a0`) sets `+0x264` and the server dirty byte `0x93c835` (`0x93c5b8 + 0x27d`), and
//! `orderList` (`bin:0x48dbd0`, called when that byte is set, `0x48dfdd`) is the stock reverse topological sort. The
//! `process_*` records give the model its input (snapshot, adds, removes, `processAfter` calls) and its output (the list
//! after each reorder).
//!
//! **Remote commands.** `RemoteCommandEvent::process` (`bin:0x516780`; the string `serverCmd` is pushed at
//! `bin:0x5168b3`) builds `serverCmd<Name>` in the static buffer `0x945170`, the connection id in `0x945798`, and calls
//! `Con::execute(argc, argv)` at `bin:0x5168fe`; the script handler runs inside that call. `EBP` is the connection
//! (`bin:0x516879` tests `[ebp+0xf4]`, `0x5168cd` reads the id from `[ebp+0xc0]` for the `%d`), and `[conn+0x348]` is its
//! control object (`bin:0x48de3c cmp [ebp+0x348], esi` in `advanceObjects`).
//!
//! **State names.** A mounted slot is `+0x32c + 0xcc * slot`: `+0` the image datablock, `+4` a pointer to the current
//! `StateData`, whose first word (offset `0`) is the name (`const char* name`). The console `getImageState`
//! (registered at `bin:0x70945e`, callback `bin:0x4c8270`, `ShapeBase::getImageState` `bin:0x4d1cb0`) returns it with
//! `mov ecx,[eax+4]; mov eax,[ecx]` (`bin:0x4d1cce`), which fixes the offset. The datablock's `stateName` field is an
//! array of 31 strings at datablock offset `0x48` (`addField` at `bin:0x4cfb8c..0x4cfb97`: count `0x1f`, offset
//! `0x48`), which `mount_names` reads. The `events` check compares those names with the `stateName[i]` lines of
//! the original script (`image_state_names`), so a wrong decode cannot hide a state.
//!
//! Which record fires when, and what each check requires of them, is in [`crate::event_checks`].

use crate::trace::{Rec, parse_word};

/// `MaxStates`: the `stateName` array has 31 entries (`bin:0x4cfb8e` pushes `0x1f` as the element count).
pub const STATE_NAMES: usize = 31;

/// A client `Move` as `Player::processTick` sees it: axes, angles (f32 bit words) and flags.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Move {
    /// `x y z` axes (`+0x18`, `+0x1c`, `+0x20`), f32 bits.
    pub axes: [u32; 3],
    /// `yaw pitch roll` (`+0x24`, `+0x28`, `+0x2c`), f32 bits.
    pub angles: [u32; 3],
    /// `freeLook` (`+0x38`).
    pub free_look: bool,
    /// `mvFP` (`+0x39`).
    pub fp: bool,
    /// `mvBlimp` (`+0x3a`).
    pub blimp: bool,
    /// `trigger[0..6]` (`+0x3b..+0x41`).
    pub triggers: [bool; 6],
}

/// One record of `events.txt`, typed.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Ev {
    /// A server frame (`ProcessList::advanceServerTime`).
    Frame {
        /// Milliseconds the frame advances.
        delta: u64,
        /// The last processed tick time (`+0x270`), a multiple of 32.
        last_tick: u64,
        /// The last frame time (`+0x274`).
        last_time: u64,
    },
    /// An event queued (`Sim::postEvent`).
    EventPost {
        /// Sequence number the queue assigned.
        seq: u32,
        /// Time the event is due, in milliseconds.
        time: u32,
        /// Destination object word.
        dest: u32,
        /// Vtable word of the event (its class).
        vtable: u32,
    },
    /// An event popped for dispatch (`Sim::advanceToTime`).
    Event {
        /// Sequence number.
        seq: u32,
        /// Time the event was due.
        time: u32,
        /// Destination object word.
        dest: u32,
        /// Vtable word of the event (its class).
        vtable: u32,
        /// The target time the frame advances to.
        target: u32,
    },
    /// A projectile tick.
    ProjTick {
        /// The projectile object word.
        object: u32,
    },
    /// `Player::processTick` entry: the move it was given.
    MoveIn {
        /// The player object word.
        bot: u32,
        /// `disableMove` (`+0x830`).
        disable: bool,
        /// The move, `None` for a null pointer.
        mv: Option<Move>,
    },
    /// The move a player tick uses, after the `disableMove` filter.
    MoveUsed {
        /// The player object word.
        bot: u32,
        /// The move, `None` when the tick has none.
        mv: Option<Move>,
    },
    /// A server object linked at the tail of the process list.
    ProcessAdd {
        /// The object word.
        object: u32,
    },
    /// A server object unlinked from the process list.
    ProcessRemove {
        /// The object word.
        object: u32,
    },
    /// A `processAfter` call.
    ProcessAfter {
        /// The object that processes after another.
        this: u32,
        /// The object it processes after (`0` clears it).
        after: u32,
    },
    /// The server process list, each object with its `processAfter` object.
    ProcessList {
        /// `(object, after)` from the head to the tail.
        entries: Vec<(u32, u32)>,
    },
    /// Entry of the server's dispatch of a remote command (`serverCmd<Name>`).
    CommandIn {
        /// The script function name, for example `serverCmdEquipItem`.
        name: String,
        /// The connection id.
        conn: u32,
        /// The connection's control object.
        control: u32,
    },
    /// Return of that dispatch.
    CommandOut {
        /// The script function name.
        name: String,
        /// The connection id.
        conn: u32,
    },
    /// The four image slots of a bot at its first tick.
    MountState {
        /// The player object word.
        bot: u32,
        /// Image datablock word of slots 0 to 3 (`0` when empty).
        slots: [u32; 4],
    },
    /// A `mountImage` call.
    MountCall {
        /// The player object word.
        bot: u32,
        /// Slot argument.
        slot: u8,
        /// Image datablock word.
        image: u32,
        /// Return address of the call.
        caller: u32,
    },
    /// The `stateName` array of an image datablock, read after its first slot-0 mount.
    MountNames {
        /// The player object word.
        bot: u32,
        /// Image datablock word.
        image: u32,
        /// The 31 names, `-` for a null entry.
        names: Vec<String>,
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
    /// An `updateImageState` call.
    ImageTick {
        /// The player object word.
        bot: u32,
        /// Image slot.
        slot: u8,
        /// The `dt` argument, f32 bits (`0` for a trigger-driven update).
        dt: u32,
        /// The slot's `delayTime` on entry, f32 bits.
        delay: u32,
        /// The state name on entry.
        state: String,
        /// `triggerDown` (`+0x28`).
        trigger_down: bool,
        /// `ammo` (`+0x29`).
        ammo: bool,
    },
    /// A `setImageState` call.
    ImageState {
        /// The player object word.
        bot: u32,
        /// Image slot.
        slot: u8,
        /// State name before (`-` for none).
        old: String,
        /// State name after.
        new: String,
        /// The slot's `delayTime` after the call, f32 bits.
        delay_after: u32,
    },
    /// A `setImageAmmo` call.
    SetImageAmmo {
        /// The player object word.
        bot: u32,
        /// Image slot.
        slot: u8,
        /// The ammo flag set.
        value: bool,
    },
    /// A projectile creation by a shooter.
    Fire {
        /// The shooter object word.
        shooter: u32,
    },
}

impl Ev {
    /// The record kind as written in the file.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Frame { .. } => "frame",
            Self::EventPost { .. } => "event_post",
            Self::Event { .. } => "event",
            Self::ProjTick { .. } => "proj_tick",
            Self::MoveIn { .. } => "move_in",
            Self::MoveUsed { .. } => "move_used",
            Self::MountState { .. } => "mount_state",
            Self::ProcessAdd { .. } => "process_add",
            Self::ProcessRemove { .. } => "process_remove",
            Self::ProcessAfter { .. } => "process_after",
            Self::ProcessList { .. } => "process_list",
            Self::CommandIn { .. } => "command_in",
            Self::CommandOut { .. } => "command_out",
            Self::MountCall { .. } => "mount_call",
            Self::MountNames { .. } => "mount_names",
            Self::Action { .. } => "action",
            Self::ImageTick { .. } => "image_tick",
            Self::ImageState { .. } => "image_state",
            Self::SetImageAmmo { .. } => "set_image_ammo",
            Self::Fire { .. } => "fire",
        }
    }
}

/// One typed line of `events.txt`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Row {
    /// 1-based position in the file.
    pub order: u64,
    /// Server tick the record was read at.
    pub tick: u64,
    /// The citation list.
    pub cite: String,
    /// The record.
    pub ev: Ev,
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

    /// The next value as a decimal that fits `u32`.
    fn dec32(&mut self, name: &str) -> Result<u32, String> {
        let value = self.dec(name)?;
        u32::try_from(value).map_err(|_| format!("field {name}: {value} does not fit 32 bits"))
    }

    /// The next value as a `0x` word.
    fn word(&mut self, name: &str) -> Result<u32, String> {
        let token = self.token(name)?;
        parse_word(token).map_err(|_| format!("field {name}: {token:?} is not a 0x word"))
    }

    /// The next value as `0` or `1`.
    fn flag(&mut self, name: &str) -> Result<bool, String> {
        match self.token(name)? {
            "0" => Ok(false),
            "1" => Ok(true),
            other => Err(format!("field {name}: {other:?} is not 0 or 1")),
        }
    }

    /// The next value as an image slot, `0..=3`.
    fn slot(&mut self) -> Result<u8, String> {
        let value = self.dec("slot")?;
        u8::try_from(value)
            .ok()
            .filter(|slot| *slot < 4)
            .ok_or_else(|| format!("field slot: {value} is not 0..=3"))
    }

    /// The next token as `0x......../0x........` (an object and its `processAfter` object).
    fn pair(&mut self) -> Result<(u32, u32), String> {
        let token = self.token("object/after")?;
        let parsed = token
            .split_once('/')
            .and_then(|(object, after)| Some((parse_word(object).ok()?, parse_word(after).ok()?)));
        parsed.ok_or_else(|| format!("field object/after: {token:?} is not 0x.../0x..."))
    }

    /// The next three words.
    fn words3(&mut self, names: [&str; 3]) -> Result<[u32; 3], String> {
        Ok([
            self.word(names[0])?,
            self.word(names[1])?,
            self.word(names[2])?,
        ])
    }

    /// A move: `null` or 15 tokens.
    fn mv(&mut self) -> Result<Option<Move>, String> {
        if self
            .rec
            .vals
            .get(self.at)
            .is_some_and(|token| token == "null")
        {
            self.at += 1;
            return Ok(None);
        }
        let axes = self.words3(["x", "y", "z"])?;
        let angles = self.words3(["yaw", "pitch", "roll"])?;
        let free_look = self.flag("freelook")?;
        let fp = self.flag("fp")?;
        let blimp = self.flag("blimp")?;
        let mut triggers = [false; 6];
        for trigger in &mut triggers {
            *trigger = self.flag("trigger")?;
        }
        Ok(Some(Move {
            axes,
            angles,
            free_look,
            fp,
            blimp,
            triggers,
        }))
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

/// Reads the process-list, remote-command and state-name records; `None` when `rec` is another kind.
fn system_event(rec: &Rec, cur: &mut Cursor<'_>) -> Result<Option<Ev>, String> {
    Ok(Some(match rec.key.as_str() {
        "process_add" => Ev::ProcessAdd {
            object: cur.word("object")?,
        },
        "process_remove" => Ev::ProcessRemove {
            object: cur.word("object")?,
        },
        "process_after" => Ev::ProcessAfter {
            this: cur.word("this")?,
            after: cur.word("after")?,
        },
        "process_list" => {
            let count = cur.dec32("n")?;
            let mut entries = Vec::new();
            for _ in 0..count {
                entries.push(cur.pair()?);
            }
            Ev::ProcessList { entries }
        }
        "command_in" => Ev::CommandIn {
            name: cur.token("name")?.to_owned(),
            conn: cur.word("conn")?,
            control: cur.word("control")?,
        },
        "command_out" => Ev::CommandOut {
            name: cur.token("name")?.to_owned(),
            conn: cur.word("conn")?,
        },
        "mount_names" => {
            let bot = cur.word("bot")?;
            let image = cur.word("image")?;
            let mut names = Vec::with_capacity(STATE_NAMES);
            for _ in 0..STATE_NAMES {
                names.push(cur.token("name")?.to_owned());
            }
            Ev::MountNames { bot, image, names }
        }
        _ => return Ok(None),
    }))
}

/// Reads the record kind and its values after `<order> <tick>`.
fn event(rec: &Rec, cur: &mut Cursor<'_>) -> Result<Ev, String> {
    if let Some(ev) = system_event(rec, cur)? {
        return Ok(ev);
    }
    Ok(match rec.key.as_str() {
        "frame" => Ev::Frame {
            delta: cur.dec("delta")?,
            last_tick: cur.dec("last_tick")?,
            last_time: cur.dec("last_time")?,
        },
        "event_post" => Ev::EventPost {
            seq: cur.dec32("seq")?,
            time: cur.dec32("time")?,
            dest: cur.word("dest")?,
            vtable: cur.word("vtable")?,
        },
        "event" => Ev::Event {
            seq: cur.dec32("seq")?,
            time: cur.dec32("time")?,
            dest: cur.word("dest")?,
            vtable: cur.word("vtable")?,
            target: cur.dec32("target")?,
        },
        "proj_tick" => Ev::ProjTick {
            object: cur.word("object")?,
        },
        "move_in" => Ev::MoveIn {
            bot: cur.word("bot")?,
            disable: cur.flag("disable_move")?,
            mv: cur.mv()?,
        },
        "move_used" => Ev::MoveUsed {
            bot: cur.word("bot")?,
            mv: cur.mv()?,
        },
        "mount_state" => Ev::MountState {
            bot: cur.word("bot")?,
            slots: [
                cur.word("slot0")?,
                cur.word("slot1")?,
                cur.word("slot2")?,
                cur.word("slot3")?,
            ],
        },
        "mount_call" => Ev::MountCall {
            bot: cur.word("bot")?,
            slot: cur.slot()?,
            image: cur.word("image")?,
            caller: cur.word("caller")?,
        },
        "action" => Ev::Action {
            index: cur.dec32("index")?,
            bot: cur.word("bot")?,
            call: cur.token("call")?.to_owned(),
        },
        "image_tick" => Ev::ImageTick {
            bot: cur.word("bot")?,
            slot: cur.slot()?,
            dt: cur.word("dt")?,
            delay: cur.word("delay")?,
            state: cur.token("state")?.to_owned(),
            trigger_down: cur.flag("trigger_down")?,
            ammo: cur.flag("ammo")?,
        },
        "image_state" => Ev::ImageState {
            bot: cur.word("bot")?,
            slot: cur.slot()?,
            old: cur.token("old")?.to_owned(),
            new: cur.token("new")?.to_owned(),
            delay_after: cur.word("delay_after")?,
        },
        "set_image_ammo" => Ev::SetImageAmmo {
            bot: cur.word("bot")?,
            slot: cur.slot()?,
            value: cur.flag("value")?,
        },
        "fire" => Ev::Fire {
            shooter: cur.word("shooter")?,
        },
        other => return Err(format!("unknown record kind {other:?}")),
    })
}

/// Parses `events.txt` records into typed rows.
///
/// Fails on an unknown record, a field that is not what its grammar says, a citation that is not `bin:0x...` (`script:`
/// for `action`), an `order` that is not the previous one plus one, or a `tick` that goes backwards.
///
/// # Errors
///
/// Returns the message naming the record number, its kind and the field.
pub fn parse_rows(records: &[Rec]) -> Result<Vec<Row>, String> {
    let mut rows = Vec::with_capacity(records.len());
    let mut previous_tick = 0;
    for (index, rec) in records.iter().enumerate() {
        let number = index + 1;
        let fail = |why: String| format!("events record {number} ({}): {why}", rec.key);
        let mut cur = Cursor { rec, at: 0 };
        let order = cur.dec("order").map_err(fail)?;
        if order != u64::try_from(number).unwrap_or(u64::MAX) {
            return Err(fail(format!(
                "order is {order}, the record's position is {number} (a record is missing or out of order)"
            )));
        }
        let tick = cur.dec("tick").map_err(fail)?;
        if tick < previous_tick {
            return Err(fail(format!(
                "tick {tick} is below the previous record's {previous_tick}"
            )));
        }
        previous_tick = tick;
        let ev = event(rec, &mut cur).map_err(fail)?;
        cur.finish().map_err(fail)?;
        if let Ev::Frame { last_tick, .. } = &ev
            && *last_tick != tick
        {
            return Err(fail(format!(
                "tick {tick} is not last_tick {last_tick}: both are the same raw read of the server ProcessList"
            )));
        }
        let want = if matches!(ev, Ev::Action { .. }) {
            "script:"
        } else {
            "bin:0x"
        };
        if !rec.cite.starts_with(want) {
            return Err(fail(format!(
                "citation {:?} does not start with {want}",
                rec.cite
            )));
        }
        rows.push(Row {
            order,
            tick,
            cite: rec.cite.clone(),
            ev,
        });
    }
    Ok(rows)
}

/// What a scenario requires of `events.txt`; every key is optional and off by default.
#[derive(Clone, Debug, Default, PartialEq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "each flag is one `key yes|no` line of the scenario file grammar; a nested type would only rename them"
)]
pub struct EventGoals {
    /// At least this many distinct bots have `move_in` records.
    pub bots_min: usize,
    /// Every bot's slots at its first tick: `Some(false)` all empty, `Some(true)` slot 0 mounted.
    pub mounted_at_first_tick: Option<bool>,
    /// Every bot's first equip action follows its first lock-to-unlock edge; each `EquipItem` dispatch (`command_in` to
    /// `command_out`) follows an unused equip action of the bot it controls, every equip action is dispatched, each slot-0
    /// `mount_call` lies inside such a dispatch of its bot, and `Ready` follows.
    pub equip_mounts: bool,
    /// Each bot that reaches `DryFire` made exactly this many `fire` records before it (0 = not required).
    pub shots_before_dry_fire: usize,
    /// Lock-to-unlock edges of a bot between its first `fire` and its first `DryFire` (0 = not required).
    pub turn_unlocks: usize,
    /// `Some(false)`: ammunition is never set again after it reached 0; `Some(true)`: it is.
    pub refill: Option<bool>,
    /// The `disableMove` filter holds in every locked tick, a locked `Power` attempt (key held, slot Ready) was seen,
    /// `Power` was entered unlocked at least once, and no `Power` follows two locked ticks.
    pub locked_trigger_ignored: bool,
    /// At least this many `frame` records (0 = not required).
    pub frames_min: usize,
    /// In each frame the object ticks precede the events, and the tick counts follow the frame arithmetic.
    pub frame_order: bool,
    /// Within a tick of a bot: `move_in`, then `move_used`, then the image advance.
    pub tick_order: bool,
    /// The recorded process lists equal the model (snapshot, appends at `onAdd`, `processAfter` calls, the stock
    /// reverse topological sort), the object ticks of each engine tick follow the list, and the run has projectile steps
    /// with a timed image advance both before and after a `processAfter` that targets the projectile.
    pub projectile_order: bool,
    /// The script (path under the decompiled scripts) whose `stateName[0..n]` lines the decoded names must equal.
    pub image_state_names: Option<String>,
    /// The event queue pops as the stock insertion rule predicts, with at least one tie observed.
    pub event_lifo: bool,
    /// Image timeouts (seconds) that must be observed and match the f32 per-tick model.
    pub image_timeouts: Vec<f32>,
}

impl EventGoals {
    /// True when any goal is set.
    #[must_use]
    pub fn active(&self) -> bool {
        *self != Self::default()
    }

    /// Reads one scenario line; `None` when `key` is not an event key, `Some(Err(why))` for a bad value.
    pub fn set(&mut self, key: &str, value: &str) -> Option<Result<(), &'static str>> {
        let flag = || match value {
            "yes" | "true" => Ok(true),
            "no" | "false" => Ok(false),
            _ => Err("expected yes or no"),
        };
        let count = || value.parse::<usize>().map_err(|_| "not an integer");
        Some(match key {
            "bots_min" => count().map(|n| self.bots_min = n),
            "mounted_at_first_tick" => flag().map(|f| self.mounted_at_first_tick = Some(f)),
            "equip_mounts" => flag().map(|f| self.equip_mounts = f),
            "shots_before_dry_fire" => count().map(|n| self.shots_before_dry_fire = n),
            "turn_unlocks" => count().map(|n| self.turn_unlocks = n),
            "refill" => flag().map(|f| self.refill = Some(f)),
            "locked_trigger_ignored" => flag().map(|f| self.locked_trigger_ignored = f),
            "frames_min" => count().map(|n| self.frames_min = n),
            "frame_order" => flag().map(|f| self.frame_order = f),
            "tick_order" => flag().map(|f| self.tick_order = f),
            "event_lifo" => flag().map(|f| self.event_lifo = f),
            "projectile_order" => flag().map(|f| self.projectile_order = f),
            "image_state_names" => (!value.is_empty() && !value.contains(char::is_whitespace))
                .then(|| self.image_state_names = Some(value.to_owned()))
                .ok_or("expected one script path"),
            "image_timeouts" => value
                .split_whitespace()
                .map(|token| {
                    token
                        .parse::<f32>()
                        .ok()
                        .filter(|s| s.is_finite() && *s > 0.0)
                })
                .collect::<Option<Vec<f32>>>()
                .filter(|list| !list.is_empty())
                .ok_or("expected one or more positive numbers (seconds)")
                .map(|list| self.image_timeouts = list),
            _ => return None,
        })
    }
}

#[cfg(test)]
/// Tests the record parser and the goal keys.
mod tests {
    use super::{Ev, EventGoals, parse_rows};
    use crate::trace::parse;

    /// Parses text into rows.
    fn rows(text: &str) -> Result<Vec<super::Row>, String> {
        let records = parse(text).map_err(|error| error.to_string())?;
        parse_rows(&records)
    }

    /// Every record kind parses, and a move reads as 15 tokens or `null`.
    #[test]
    fn every_kind_parses() {
        let mv =
            "0x00000000 0x00000000 0x00000000 0x3f800000 0x00000000 0x00000000 0 0 0 1 0 0 0 0 0";
        let text = format!(
            "frame 1 0 32 0 0 @bin:0x48df70\n\
             event_post 2 0 7 40 0x00000010 0x00730000 @bin:0x450077\n\
             event 3 0 7 40 0x00000010 0x00730000 64 @bin:0x4501bc\n\
             proj_tick 4 0 0x00000020 @bin:0x4b5a90\n\
             move_in 5 0 0x00000100 1 {mv} @bin:0x4b0120\n\
             move_in 6 0 0x00000200 0 null @bin:0x4b0120\n\
             move_used 7 0 0x00000100 {mv} @bin:0x4b022c\n\
             mount_state 8 0 0x00000100 0x00000000 0x00000000 0x00000000 0x00000000 @bin:0x4b0120+0x32c\n\
             mount_call 9 0 0x00000100 0 0x00000500 0x004c7e30 @bin:0x4d17a0\n\
             action 10 0 1 0x00000100 commandToServer @script:base/client/inventory.cs:3\n\
             image_tick 11 0 0x00000100 0 0x3d03126f 0x00000000 Ready 0 1 @bin:0x4d51f0\n\
             image_state 12 0 0x00000100 0 - Preactivate 0x00000000 @bin:0x4d49f0\n\
             set_image_ammo 13 0 0x00000100 0 1 @bin:0x4c83b0\n\
             fire 14 0 0x00000100 @bin:0x4c8130+esp4\n\
             mount_names 15 0 0x00000100 0x00000500 Preactivate Activate {} @bin:0x4cfb8e\n\
             process_add 16 0 0x00000100 @bin:0x486066\n\
             process_remove 17 0 0x00000100 @bin:0x486090\n\
             process_after 18 0 0x00000050 0x00001000 @bin:0x4860a0\n\
             process_list 19 0 2 0x00000050/0x00000000 0x00000100/0x00001000 @bin:0x48dd09\n\
             command_in 20 0 serverCmdEquipItem 0x00000007 0x00000100 @bin:0x5168fe\n\
             command_out 21 0 serverCmdEquipItem 0x00000007 @bin:0x516903\n",
            ["-"; 29].join(" ")
        );
        let parsed = rows(&text).unwrap();
        assert_eq!(parsed.len(), 21);
        assert!(matches!(
            parsed.get(5).map(|row| &row.ev),
            Some(Ev::MoveIn { mv: None, .. })
        ));
    }

    /// A gap in `order`, a backwards tick, a bad slot, a wrong citation and an unknown kind each fail with a reason.
    #[test]
    fn malformed_records_fail() {
        let gap = rows("fire 2 0 0x00000100 @bin:0x1\n").unwrap_err();
        assert!(gap.contains("order is 2"), "{gap}");
        let back =
            rows("fire 1 5 0x00000100 @bin:0x1\nfire 2 4 0x00000100 @bin:0x1\n").unwrap_err();
        assert!(back.contains("below the previous"), "{back}");
        let slot = rows("set_image_ammo 1 0 0x00000100 4 1 @bin:0x1\n").unwrap_err();
        assert!(slot.contains("slot"), "{slot}");
        let cite = rows("fire 1 0 0x00000100 @script:x.cs:1\n").unwrap_err();
        assert!(cite.contains("bin:0x"), "{cite}");
        let action = rows("action 1 0 1 0x00000100 call @bin:0x1\n").unwrap_err();
        assert!(action.contains("script:"), "{action}");
        let frame = rows("frame 1 64 32 0 0 @bin:0x1\n").unwrap_err();
        assert!(frame.contains("same raw read"), "{frame}");
        let names = rows("mount_names 1 0 0x00000100 0x00000500 Ready @bin:0x1\n").unwrap_err();
        assert!(names.contains("name"), "{names}");
        let list = rows("process_list 1 0 2 0x00000050/0x00000000 @bin:0x1\n").unwrap_err();
        assert!(list.contains("object/after"), "{list}");
        let pair = rows("process_list 1 0 1 0x00000050 @bin:0x1\n").unwrap_err();
        assert!(pair.contains("not 0x"), "{pair}");
        let kind = rows("shot 1 0 @bin:0x1\n").unwrap_err();
        assert!(kind.contains("unknown record"), "{kind}");
        let extra = rows("fire 1 0 0x00000100 0x1 @bin:0x1\n").unwrap_err();
        assert!(extra.contains("extra"), "{extra}");
    }

    /// The goal keys set their fields and reject bad values; other keys are not theirs.
    #[test]
    fn goal_keys() {
        let mut goals = EventGoals::default();
        assert!(!goals.active());
        assert_eq!(goals.set("frames_min", "100"), Some(Ok(())));
        assert_eq!(goals.set("equip_mounts", "yes"), Some(Ok(())));
        assert!(goals.equip_mounts);
        assert_eq!(
            goals.set("image_state_names", "base/server/weapons/singlecannon.cs"),
            Some(Ok(()))
        );
        assert!(matches!(
            goals.set("image_state_names", "two words"),
            Some(Err(_))
        ));
        assert!(matches!(goals.set("equip_mounts", "4"), Some(Err(_))));
        assert_eq!(goals.set("refill", "no"), Some(Ok(())));
        assert_eq!(goals.set("image_timeouts", "0.2 0.6"), Some(Ok(())));
        assert_eq!(goals.image_timeouts, vec![0.2, 0.6]);
        assert!(matches!(goals.set("frames_min", "x"), Some(Err(_))));
        assert!(matches!(goals.set("image_timeouts", "0"), Some(Err(_))));
        assert!(goals.set("kill", "yes").is_none());
        assert!(goals.active());
    }
}
