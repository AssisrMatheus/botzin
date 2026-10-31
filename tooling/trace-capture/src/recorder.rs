//! The breakpoint-driven recorder: turns debugger stops into trace records.
//!
//! The recorder owns no debugger. The driver reports each stop (program counter, `ECX`, `ESP`) and lends a
//! [`Target`] to read memory. The recorder only reads; every address and offset is in [`crate::addr`] with its
//! decompilation evidence. One shot goes through the phases `Idle`, `Armed` (fire path seen, waiting for the
//! server projectile), `Tracking` (ticks of that one object), `Closing` (dispatch seen, collecting damage) and
//! back to `Idle` at the next player tick, which is after the explosion's script ran in the same server tick.
//!
//! T-053 additions, from the review of golden-1: every projectile object ticked in the shot window is read (`+0x40`
//! flags, counter) and listed as `object` and `ticked`, so a companion ghost is classified by its own flags; the launch
//! is read at the creation path (`bin:0x4b33b7`, after `Projectile::onAdd` copied position and velocity into
//! `+0x784..+0x79b`) instead of copied from the first tick; the datablock's `muzzleVelocity` and `velInheritFactor` are
//! read for the launch cross-check; the bots are read right after the previous shot closed (the next turn's start)
//! when that is possible, and the `bots_read` record says which.

use crate::addr;
use crate::trace::{AreaBounds, MissionArea, Rec};

/// Failure while recording.
#[derive(Debug, thiserror::Error)]
pub enum CaptureError {
    /// The debugger or the target process misbehaved.
    #[error("debugger: {0}")]
    Debugger(String),
    /// A value the recorder needs was not what the decompilation says it is.
    #[error("unexpected state: {0}")]
    Unexpected(String),
    /// Reading or writing a file failed.
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

/// Read access to the debuggee's memory.
pub trait Target {
    /// Reads `count` consecutive 32-bit words starting at `address`.
    ///
    /// # Errors
    ///
    /// Returns [`CaptureError::Debugger`] when the memory cannot be read.
    fn words(&mut self, address: u32, count: usize) -> Result<Vec<u32>, CaptureError>;

    /// Reads a NUL-terminated string at `address`.
    ///
    /// # Errors
    ///
    /// Returns [`CaptureError::Debugger`] when the memory cannot be read.
    fn cstr(&mut self, address: u32) -> Result<String, CaptureError>;
}

/// Registers at a stop.
#[derive(Clone, Copy, Debug)]
pub struct Regs {
    /// Program counter: the address of the breakpoint that fired.
    pub pc: u32,
    /// `ECX`, the `this` pointer of `thiscall` functions.
    pub ecx: u32,
    /// Stack pointer.
    pub esp: u32,
    /// `EAX`: the `MissionArea` object at `bin:0x4b5baf` (`addr::MISSION_AREA_READ`).
    pub eax: u32,
}

/// What the driver should do before resuming.
#[derive(Debug, Default)]
pub struct Step {
    /// One-shot breakpoints to set (deleted by the debugger when hit).
    pub tbreaks: Vec<u32>,
    /// True when the capture has what it needs.
    pub done: bool,
}

/// Where a shot is in its life.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Phase {
    /// No shot in progress.
    Idle,
    /// Fire path seen; waiting for the first server projectile tick.
    Armed,
    /// Sampling the ticks of one projectile.
    Tracking,
    /// Dispatch seen; collecting the damage calls of the explosion.
    Closing,
}

/// A damage call that has been entered and whose result is awaited at its return address.
#[derive(Debug)]
struct Pending {
    /// Return address to break on.
    ret: u32,
    /// Target bot.
    target: u32,
    /// Words before the call: `[target, before, max, disabled, amount]` and the target position.
    head: Vec<u32>,
}

/// A coverage test in progress: entered at `bin:0x4ed7cf`, finished at one of the two returns.
#[derive(Debug)]
struct Cover {
    /// The target of `calcExplosionCoverage`.
    target: u32,
    /// The target's position words.
    position: Vec<u32>,
    /// The first container cast hit (`bin:0x4ed800` seen).
    first_hit: bool,
    /// The cast up by 1.0 missed (`bin:0x4ed843` seen).
    raised_miss: bool,
}

/// A `Player::applyImpulse` call that has been entered and whose velocity is read at its return address.
#[derive(Debug)]
struct PendingPush {
    /// Return address to break on.
    ret: u32,
    /// The pushed player.
    bot: u32,
    /// Words before the call: bot, position argument x3, impulse x3, mass, velocity before x3.
    head: Vec<u32>,
}

/// A pushed player whose position and velocity are sampled at its next ticks.
#[derive(Debug)]
struct Motion {
    /// The player.
    bot: u32,
    /// Samples taken so far.
    seen: usize,
}

/// Player-tick stops to wait for the motion samples after the dispatch before the shot is closed anyway.
const MOTION_WAIT_STOPS: usize = 400;

/// Records shots from debugger stops.
#[derive(Debug)]
pub struct Recorder {
    /// Shots required; capture continues until one of them damaged a bot.
    want: usize,
    /// Finished shots, one record list each.
    shots: Vec<Vec<Rec>>,
    /// Records of the shot in progress.
    cur: Vec<Rec>,
    /// Phase of the shot in progress.
    phase: Phase,
    /// The tracked projectile object.
    obj: u32,
    /// The shooter's vtable and tick, found at the fire path.
    player: Option<(u32, u32)>,
    /// Bots already recorded for this shot.
    seen: Vec<u32>,
    /// True while bots are still being collected.
    collecting: bool,
    /// Last muzzle vector read.
    aim: Option<Rec>,
    /// `MissionArea` object read at the shot's first server tick; read again at the dispatch.
    area: Option<u32>,
    /// True between a tick of the tracked object and the next stop, which may be that tick's `MissionArea` read.
    area_wait: bool,
    /// Damage call in flight.
    pending: Option<Pending>,
    /// True once any shot damaged a bot.
    damaged: bool,
    /// Launch words read at the creation path: object, counter, initial position and velocity, flags.
    created: Option<Vec<u32>>,
    /// Projectile objects ticked in the shot window, in first-seen order.
    ticked: Vec<Ticked>,
    /// Bots read after the previous shot closed (the next turn's start), complete once `turn_done`.
    turn_bots: Vec<Rec>,
    /// State of the between-shots bot collection.
    turn: Turn,
    /// Coverage test in flight.
    cover: Option<Cover>,
    /// Impulse call in flight.
    push: Option<PendingPush>,
    /// Pushed players being sampled.
    motion: Vec<Motion>,
    /// Player-tick stops spent waiting for the motion samples.
    waited: usize,
}

/// The between-shots bot collection: bots read right after a shot closed are the next turn's start state.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Turn {
    /// Not collecting (before the first shot, or the collection was consumed by the fire path).
    Off,
    /// Collecting bots at the player ticks.
    Collecting,
    /// Every bot was seen (a repeat ended the pass).
    Done,
}

/// A projectile object that ticked in the shot window.
#[derive(Debug)]
struct Ticked {
    /// The object.
    object: u32,
    /// Its `+0x40` flags word.
    flags: u32,
    /// Its counter at the first tick.
    first: u32,
    /// Ticks seen in the window (the tracked server object counts its samples only).
    count: u32,
}

/// Converts a read of exactly one word.
fn one(words: &[u32]) -> Result<u32, CaptureError> {
    words
        .first()
        .copied()
        .ok_or_else(|| CaptureError::Unexpected("short memory read".into()))
}

impl Recorder {
    /// Creates a recorder that wants at least `want` shots, one of which must damage a bot.
    #[must_use]
    pub fn new(want: usize) -> Self {
        Self {
            want,
            shots: Vec::new(),
            cur: Vec::new(),
            phase: Phase::Idle,
            obj: 0,
            player: None,
            seen: Vec::new(),
            collecting: false,
            aim: None,
            area: None,
            area_wait: false,
            pending: None,
            damaged: false,
            created: None,
            ticked: Vec::new(),
            turn_bots: Vec::new(),
            turn: Turn::Off,
            cover: None,
            push: None,
            motion: Vec::new(),
            waited: 0,
        }
    }

    /// Finished shots.
    #[must_use]
    pub fn shots(&self) -> &[Vec<Rec>] {
        &self.shots
    }

    /// Number of finished shots.
    #[must_use]
    pub fn count(&self) -> usize {
        self.shots.len()
    }

    /// Handles one stop.
    ///
    /// # Errors
    ///
    /// Returns an error when memory cannot be read or a pointer the decompilation says must exist is null.
    pub fn on_stop(&mut self, regs: Regs, target: &mut dyn Target) -> Result<Step, CaptureError> {
        let mut step = Step::default();
        if self
            .pending
            .as_ref()
            .is_some_and(|pending| pending.ret == regs.pc)
        {
            self.damage_after(target)?;
        } else if self.push.as_ref().is_some_and(|push| push.ret == regs.pc) {
            self.push_after(target)?;
        } else if regs.pc == addr::COVERAGE_ENTRY {
            self.coverage_entry(regs, target)?;
        } else if regs.pc == addr::COVERAGE_FIRST_HIT {
            if let (Phase::Closing, Some(cover)) = (self.phase, self.cover.as_mut()) {
                cover.first_hit = true;
            }
        } else if regs.pc == addr::COVERAGE_RAISED_MISS {
            if let (Phase::Closing, Some(cover)) = (self.phase, self.cover.as_mut()) {
                cover.raised_miss = true;
            }
        } else if regs.pc == addr::COVERAGE_RETURN_ONE || regs.pc == addr::COVERAGE_RETURN_ZERO {
            self.coverage_exit(regs.pc == addr::COVERAGE_RETURN_ONE);
        } else if regs.pc == addr::APPLY_IMPULSE {
            self.push_before(regs, target, &mut step)?;
        } else if regs.pc == addr::MUZZLE_VECTOR_DONE {
            let vector = target.words(regs.esp.wrapping_add(4), 3)?;
            self.aim = Some(Rec::words("aim", &vector, "bin:0x4c53c9+esp4"));
        } else if regs.pc == addr::POWER_READ {
            self.fire(regs, target, &mut step)?;
        } else if regs.pc == addr::PROJECTILE_ADD_DONE {
            self.created(regs, target)?;
        } else if regs.pc == addr::PROJECTILE_TICK {
            self.projectile(regs, target)?;
        } else if regs.pc == addr::MISSION_AREA_READ {
            self.mission_area_first(regs, target)?;
        } else if regs.pc == addr::COLLISION_DISPATCH {
            self.dispatch(regs, target, &mut step)?;
        } else if regs.pc == addr::APPLY_DAMAGE {
            self.damage_before(regs, target, &mut step)?;
        } else if self.player.is_some_and(|(_, tick)| tick == regs.pc) {
            self.player_tick(regs, target, &mut step)?;
        }
        step.done = self.finished();
        Ok(step)
    }

    /// True when enough shots were recorded and one of them damaged a bot.
    fn finished(&self) -> bool {
        self.phase == Phase::Idle && self.shots.len() >= self.want && self.damaged
    }

    /// Moves the shot in progress to the finished list.
    fn finalize(&mut self) {
        self.list_objects();
        if !self.cur.is_empty() {
            self.shots.push(std::mem::take(&mut self.cur));
        }
        self.phase = Phase::Idle;
        self.collecting = false;
        self.motion.clear();
        self.cover = None;
        self.push = None;
        self.waited = 0;
    }

    /// Fire path (`getImageLastPower`): shooter, charge, wind, and the bots (read already at the turn start, or
    /// collected from the next player ticks).
    fn fire(
        &mut self,
        regs: Regs,
        target: &mut dyn Target,
        step: &mut Step,
    ) -> Result<(), CaptureError> {
        if self.phase == Phase::Closing {
            self.finalize();
        }
        self.cur.clear();
        self.ticked.clear();
        self.created = None;
        self.area = None;
        self.area_wait = false;
        self.cover = None;
        self.push = None;
        self.motion.clear();
        self.waited = 0;
        let shooter = one(&target.words(regs.esp.wrapping_add(4), 1)?)?;
        let power = one(&target.words(shooter.wrapping_add(addr::POWER), 1)?)?;
        let vtable = one(&target.words(shooter, 1)?)?;
        let tick = one(&target.words(vtable.wrapping_add(addr::TICK_SLOT), 1)?)?;
        let scene = one(&target.words(shooter.wrapping_add(addr::SCENE), 1)?)?;
        let sky = one(&target.words(scene.wrapping_add(addr::SKY), 1)?)?;
        if sky == 0 {
            return Err(CaptureError::Unexpected(
                "sky pointer is null at the fire path".into(),
            ));
        }
        let wind = target.words(sky.wrapping_add(addr::WIND), 3)?;
        let velocity = target.words(shooter.wrapping_add(addr::VELOCITY), 3)?;
        self.cur
            .push(Rec::words("shooter", &[shooter], "bin:0x4c8130+esp4"));
        self.cur
            .push(Rec::words("wind", &wind, "bin:0x60b100+0xed8"));
        self.cur.push(Rec::words(
            "shooter_velocity",
            &velocity,
            "bin:0x4c8130+esp4+0x850",
        ));
        if let Some(aim) = self.aim.take() {
            self.cur.push(aim);
        }
        self.cur
            .push(Rec::words("power", &[power], "bin:0x4c8130+0x344"));
        self.player = Some((vtable, tick));
        self.seen.clear();
        if self.turn == Turn::Done && !self.turn_bots.is_empty() {
            self.cur.append(&mut self.turn_bots);
            self.cur
                .push(Rec::text("bots_read", &["turn-start"], "bin:0x40b55f"));
            self.collecting = false;
        } else {
            self.turn_bots.clear();
            self.collecting = true;
            self.cur
                .push(Rec::text("bots_read", &["after-fire"], "bin:0x40b55f"));
            step.tbreaks.push(tick);
        }
        self.turn = Turn::Off;
        self.phase = Phase::Armed;
        Ok(())
    }

    /// End of `Projectile::onAdd`: the launch, read where the engine copied position and velocity into `+0x784`.
    fn created(&mut self, regs: Regs, target: &mut dyn Target) -> Result<(), CaptureError> {
        if self.phase != Phase::Armed || self.created.is_some() {
            return Ok(());
        }
        let object = regs.ecx.wrapping_sub(addr::ADD_DONE_ECX_BIAS);
        let flags = one(&target.words(object.wrapping_add(addr::OBJ_FLAGS), 1)?)?;
        if flags >> 1 & 1 != 0 {
            return Ok(());
        }
        let initial = target.words(
            object.wrapping_add(addr::PROJECTILE_INITIAL),
            addr::PROJECTILE_INITIAL_WORDS,
        )?;
        let counter = one(&target.words(
            object.wrapping_add(addr::PROJECTILE_STATE + 4 * addr::COUNTER_WORD_U32),
            1,
        )?)?;
        let mut words = vec![object, counter];
        words.extend(initial);
        words.push(flags);
        self.created = Some(words);
        Ok(())
    }

    /// Projectile tick: every object is listed with its own flags; the first server instance after the fire path is
    /// adopted and only that one is sampled.
    fn projectile(&mut self, regs: Regs, target: &mut dyn Target) -> Result<(), CaptureError> {
        self.area_wait = false;
        if self.phase == Phase::Idle {
            return Ok(());
        }
        let flags = one(&target.words(regs.ecx.wrapping_add(addr::OBJ_FLAGS), 1)?)?;
        let tracked = self.phase != Phase::Armed && regs.ecx == self.obj;
        if tracked && self.phase == Phase::Closing {
            return Ok(());
        }
        let ghost = flags >> 1 & 1 != 0;
        if !tracked && (ghost || self.phase != Phase::Armed) {
            return self.note_other(regs.ecx, flags, target);
        }
        let block = target.words(
            regs.ecx.wrapping_add(addr::PROJECTILE_STATE),
            addr::PROJECTILE_STATE_WORDS,
        )?;
        let counter = *block
            .get(addr::COUNTER_WORD)
            .ok_or_else(|| CaptureError::Unexpected("short state".into()))?;
        let state = block
            .get(..6)
            .ok_or_else(|| CaptureError::Unexpected("short state".into()))?;
        let mut words = vec![regs.ecx, counter];
        words.extend_from_slice(state);
        words.push(flags);
        let tick = Rec::words("tick", &words, "bin:0x4b5a90+0x764,bin:0x4b5a90+0x40");
        if self.phase == Phase::Armed {
            self.obj = regs.ecx;
            self.adopt(regs.ecx, target)?;
            if let Some(created) = self.created.take().filter(|c| c.first() == Some(&regs.ecx)) {
                let cite = format!(
                    "bin:0x{:x}+0x{:x}",
                    addr::PROJECTILE_INITIAL_COPY,
                    addr::PROJECTILE_INITIAL
                );
                self.cur.push(Rec::words("launch", &created, &cite));
            }
            self.phase = Phase::Tracking;
        }
        if self.phase == Phase::Tracking {
            self.cur.push(tick);
            self.tally(regs.ecx, flags, counter);
            self.area_wait = true;
        }
        Ok(())
    }

    /// The `MissionArea` lookup of a tracked tick (`bin:0x4b5baf`, `EAX` is the object): read 1 of the shot, taken at
    /// its first server tick and filed before `launch`. A stop that does not follow a tracked tick is another object's.
    fn mission_area_first(
        &mut self,
        regs: Regs,
        target: &mut dyn Target,
    ) -> Result<(), CaptureError> {
        if !std::mem::take(&mut self.area_wait) || self.area.is_some() {
            return Ok(());
        }
        let rec = Self::read_area(regs.eax, target)?;
        let at = ["launch", "tick"]
            .iter()
            .find_map(|key| self.cur.iter().position(|rec| rec.key == *key))
            .unwrap_or(self.cur.len());
        self.cur.insert(at, rec);
        self.area = Some(regs.eax);
        Ok(())
    }

    /// Reads the `mission_area` record of `object`: `x y w h` and `bottom` from the offsets `0x497b60` loads, or the
    /// null record when the engine has no `MissionArea`.
    fn read_area(object: u32, target: &mut dyn Target) -> Result<Rec, CaptureError> {
        let cite = format!(
            "{},{}",
            addr::MISSION_AREA_CITE_OBJECT,
            addr::MISSION_AREA_CITE_FIELDS
        );
        if object == 0 {
            return Ok(MissionArea {
                object,
                bounds: None,
            }
            .to_rec(&cite));
        }
        let mut words = Vec::new();
        for offset in addr::MISSION_AREA_FIELDS {
            words.push(one(&target.words(object.wrapping_add(offset), 1)?)?);
        }
        let [x, y, w, h, bottom] = words.as_slice() else {
            return Err(CaptureError::Unexpected("short mission area".into()));
        };
        Ok(MissionArea {
            object,
            bounds: Some(AreaBounds {
                x: x.cast_signed(),
                y: y.cast_signed(),
                w: w.cast_signed(),
                h: h.cast_signed(),
                bottom: f32::from_bits(*bottom),
            }),
        }
        .to_rec(&cite))
    }

    /// Notes a tick of an object that is not the tracked one: flags and first counter, no samples.
    fn note_other(
        &mut self,
        object: u32,
        flags: u32,
        target: &mut dyn Target,
    ) -> Result<(), CaptureError> {
        if let Some(found) = self.ticked.iter_mut().find(|t| t.object == object) {
            found.count += 1;
            return Ok(());
        }
        let counter = one(&target.words(
            object.wrapping_add(addr::PROJECTILE_STATE + 4 * addr::COUNTER_WORD_U32),
            1,
        )?)?;
        self.tally(object, flags, counter);
        Ok(())
    }

    /// Counts one tick of `object`, adding it to the list at its first tick.
    fn tally(&mut self, object: u32, flags: u32, counter: u32) {
        if let Some(found) = self.ticked.iter_mut().find(|t| t.object == object) {
            found.count += 1;
        } else {
            self.ticked.push(Ticked {
                object,
                flags,
                first: counter,
                count: 1,
            });
        }
    }

    /// Writes the `object` and `ticked` records of the finished shot window.
    fn list_objects(&mut self) {
        for t in std::mem::take(&mut self.ticked) {
            let class = if t.flags >> 1 & 1 == 0 {
                "server"
            } else {
                "ghost"
            };
            self.cur.push(Rec::text(
                "object",
                &[
                    &crate::trace::word_text(t.object),
                    class,
                    "flags",
                    &crate::trace::word_text(t.flags),
                ],
                "bin:0x4b5a90+0x40",
            ));
            self.cur.push(Rec::words(
                "ticked",
                &[t.object, t.first, t.count],
                "bin:0x4b5a90",
            ));
        }
    }

    /// Records the weapon name and the fields the tick and the launch read for a newly adopted projectile.
    fn adopt(&mut self, object: u32, target: &mut dyn Target) -> Result<(), CaptureError> {
        let datablock = one(&target.words(object.wrapping_add(addr::PROJECTILE_DATABLOCK), 1)?)?;
        let name = one(&target.words(datablock.wrapping_add(addr::OBJ_NAME), 1)?)?;
        let name = target.cstr(name)?;
        self.cur
            .push(Rec::text("weapon", &[&name], "bin:0x4b5a90+0x754+0x4"));
        for (field, offset, in_datablock) in addr::TICK_FIELDS {
            let base = if in_datablock { datablock } else { object };
            let word = one(&target.words(base.wrapping_add(offset), 1)?)?;
            let cite = format!("bin:0x4b5a90+0x{offset:x}");
            self.cur.push(Rec::text(
                "field",
                &[field, &crate::trace::word_text(word)],
                &cite,
            ));
        }
        for (field, offset, call) in addr::LAUNCH_FIELDS {
            let word = one(&target.words(datablock.wrapping_add(offset), 1)?)?;
            let cite = format!("bin:0x{call:x}+0x{offset:x}");
            self.cur.push(Rec::text(
                "field",
                &[field, &crate::trace::word_text(word)],
                &cite,
            ));
        }
        Ok(())
    }

    /// Collision dispatch of the tracked projectile: impact point and hit object, then stop sampling.
    fn dispatch(
        &mut self,
        regs: Regs,
        target: &mut dyn Target,
        step: &mut Step,
    ) -> Result<(), CaptureError> {
        if self.phase != Phase::Tracking || regs.ecx != self.obj {
            return Ok(());
        }
        let args = target.words(regs.esp.wrapping_add(4), 3)?;
        let [point, normal, hit] = args.as_slice() else {
            return Err(CaptureError::Unexpected("short dispatch arguments".into()));
        };
        let point = target.words(*point, 3)?;
        let normal = target.words(*normal, 3)?;
        let id = one(&target.words(hit.wrapping_add(addr::OBJ_ID), 1)?)?;
        let hit_vtable = one(&target.words(*hit, 1)?)?;
        let counter = one(&target.words(regs.ecx.wrapping_add(addr::PROJECTILE_STATE + 0x38), 1)?)?;
        if let Some(area) = self.area {
            let rec = Self::read_area(area, target)?;
            self.cur.push(rec);
        }
        let mut words = vec![regs.ecx, counter];
        words.extend(point);
        words.extend(normal);
        words.extend([*hit, id, hit_vtable]);
        self.cur
            .push(Rec::words("impact", &words, "bin:0x4b2390+args"));
        self.phase = Phase::Closing;
        if let Some((_, tick)) = self.player {
            step.tbreaks.push(tick);
        }
        Ok(())
    }

    /// `applyDamage` entry while closing: bot, amount and level before; arms the return address.
    fn damage_before(
        &mut self,
        regs: Regs,
        target: &mut dyn Target,
        step: &mut Step,
    ) -> Result<(), CaptureError> {
        if self.phase != Phase::Closing {
            return Ok(());
        }
        let bot = regs.ecx;
        let args = target.words(regs.esp, 2)?;
        let (Some(ret), Some(amount)) = (args.first(), args.get(1)) else {
            return Err(CaptureError::Unexpected(
                "short stack at applyDamage".into(),
            ));
        };
        let before = one(&target.words(bot.wrapping_add(addr::DAMAGE_LEVEL), 1)?)?;
        let block = one(&target.words(bot.wrapping_add(addr::SHAPE_DATABLOCK), 1)?)?;
        let max = one(&target.words(block.wrapping_add(addr::MAX_DAMAGE), 1)?)?;
        let disabled = one(&target.words(block.wrapping_add(addr::DAMAGE_DISABLED), 1)?)? & 0xff;
        let mut head = vec![bot, before, max, disabled, *amount];
        for offset in addr::POSITION {
            head.push(one(&target.words(bot.wrapping_add(offset), 1)?)?);
        }
        self.pending = Some(Pending {
            ret: *ret,
            target: bot,
            head,
        });
        step.tbreaks.push(*ret);
        Ok(())
    }

    /// Return from `applyDamage`: read the level after and write the damage record.
    fn damage_after(&mut self, target: &mut dyn Target) -> Result<(), CaptureError> {
        let Some(pending) = self.pending.take() else {
            return Ok(());
        };
        let after = one(&target.words(pending.target.wrapping_add(addr::DAMAGE_LEVEL), 1)?)?;
        let mut words = pending.head.clone();
        words.insert(5, after);
        if words.get(1) != Some(&after) {
            self.damaged = true;
        }
        self.cur.push(Rec::words(
            "damage",
            &words,
            "bin:0x4c2ec0+arg4,bin:0x4c29e0+0x78/0x308:u8",
        ));
        Ok(())
    }

    /// Entry of `calcExplosionCoverage` for one target of the radius search (only while an explosion is being processed).
    fn coverage_entry(&mut self, regs: Regs, target: &mut dyn Target) -> Result<(), CaptureError> {
        if self.phase != Phase::Closing {
            return Ok(());
        }
        let bot = regs.ecx.wrapping_sub(addr::COVERAGE_ENTRY_ECX_BIAS);
        let mut position = Vec::new();
        for offset in addr::POSITION {
            position.push(one(&target.words(bot.wrapping_add(offset), 1)?)?);
        }
        self.cover = Some(Cover {
            target: bot,
            position,
            first_hit: false,
            raised_miss: false,
        });
        Ok(())
    }

    /// Return of `calcExplosionCoverage`: `one` is true for the `fld1` return. The stops seen since the entry name the path.
    fn coverage_exit(&mut self, one: bool) {
        let Some(cover) = self.cover.take() else {
            return;
        };
        let path = match (cover.first_hit, cover.raised_miss, one) {
            (false, _, true) => "clear",
            (true, false, false) => "up-blocked",
            (true, true, false) => "over-blocked",
            (true, true, true) => "over-clear",
            // A path the decompilation does not have: keep the stops so `verify` rejects it.
            (first, raised, result) => {
                let odd = format!(
                    "odd-{}-{}-{}",
                    u8::from(first),
                    u8::from(raised),
                    u8::from(result)
                );
                self.push_coverage(&cover, &odd, one);
                return;
            }
        };
        self.push_coverage(&cover, path, one);
    }

    /// Appends the `coverage` record.
    fn push_coverage(&mut self, cover: &Cover, path: &str, one: bool) {
        let mut vals = vec![crate::trace::word_text(cover.target)];
        vals.extend(
            cover
                .position
                .iter()
                .map(|word| crate::trace::word_text(*word)),
        );
        vals.push(path.to_owned());
        vals.push(crate::trace::word_text(if one {
            1.0_f32.to_bits()
        } else {
            0
        }));
        let refs: Vec<&str> = vals.iter().map(String::as_str).collect();
        self.cur
            .push(Rec::text("coverage", &refs, addr::COVERAGE_CITE));
    }

    /// Entry of `Player::applyImpulse` while an explosion is processed: reads the arguments, the mass and the velocity before,
    /// and arms the return address.
    fn push_before(
        &mut self,
        regs: Regs,
        target: &mut dyn Target,
        step: &mut Step,
    ) -> Result<(), CaptureError> {
        if self.phase != Phase::Closing {
            return Ok(());
        }
        let bot = regs.ecx;
        let args = target.words(regs.esp, 3)?;
        let [ret, position, impulse] = args.as_slice() else {
            return Err(CaptureError::Unexpected(
                "short stack at applyImpulse".into(),
            ));
        };
        let mut head = vec![bot];
        head.extend(target.words(*position, 3)?);
        head.extend(target.words(*impulse, 3)?);
        head.push(one(&target.words(bot.wrapping_add(addr::MASS), 1)?)?);
        head.extend(target.words(bot.wrapping_add(addr::VELOCITY), 3)?);
        self.push = Some(PendingPush {
            ret: *ret,
            bot,
            head,
        });
        step.tbreaks.push(*ret);
        Ok(())
    }

    /// Return from `Player::applyImpulse`: the velocity after, the `push` record, and the start of the motion samples.
    fn push_after(&mut self, target: &mut dyn Target) -> Result<(), CaptureError> {
        let Some(push) = self.push.take() else {
            return Ok(());
        };
        let mut words = push.head.clone();
        words.extend(target.words(push.bot.wrapping_add(addr::VELOCITY), 3)?);
        self.cur.push(Rec::words("push", &words, addr::PUSH_CITE));
        if !self.motion.iter().any(|motion| motion.bot == push.bot) {
            self.motion.push(Motion {
                bot: push.bot,
                seen: 0,
            });
        }
        Ok(())
    }

    /// One `motion` sample (position and velocity) when `bot` is a pushed player with samples left.
    fn sample_motion(&mut self, bot: u32, target: &mut dyn Target) -> Result<(), CaptureError> {
        let Some(motion) = self
            .motion
            .iter_mut()
            .find(|motion| motion.bot == bot && motion.seen < addr::MOTION_TICKS)
        else {
            return Ok(());
        };
        let index = u32::try_from(motion.seen).unwrap_or(u32::MAX);
        motion.seen += 1;
        let mut words = vec![bot, index];
        for offset in addr::POSITION {
            words.push(one(&target.words(bot.wrapping_add(offset), 1)?)?);
        }
        words.extend(target.words(bot.wrapping_add(addr::VELOCITY), 3)?);
        self.cur
            .push(Rec::words("motion", &words, addr::MOTION_CITE));
        Ok(())
    }

    /// True while a pushed player still has samples to take.
    fn motion_pending(&self) -> bool {
        self.motion
            .iter()
            .any(|motion| motion.seen < addr::MOTION_TICKS)
    }

    /// Player tick: collects bots after the fire path or between shots, closes the shot after the dispatch.
    fn player_tick(
        &mut self,
        regs: Regs,
        target: &mut dyn Target,
        step: &mut Step,
    ) -> Result<(), CaptureError> {
        let Some((vtable, tick)) = self.player else {
            return Ok(());
        };
        if self.phase == Phase::Closing {
            self.sample_motion(regs.ecx, target)?;
            if self.motion_pending() && self.waited < MOTION_WAIT_STOPS {
                self.waited += 1;
                step.tbreaks.push(tick);
                return Ok(());
            }
            self.finalize();
            self.turn = Turn::Collecting;
            self.turn_bots.clear();
            self.seen.clear();
            step.tbreaks.push(tick);
            return Ok(());
        }
        let between = self.turn == Turn::Collecting && self.phase == Phase::Idle;
        if !self.collecting && !between {
            return Ok(());
        }
        let flags = one(&target.words(regs.ecx.wrapping_add(addr::OBJ_FLAGS), 1)?)?;
        if flags >> 1 & 1 != 0 || one(&target.words(regs.ecx, 1)?)? != vtable {
            step.tbreaks.push(tick);
            return Ok(());
        }
        if self.seen.contains(&regs.ecx) {
            if between {
                self.turn = Turn::Done;
            } else {
                self.collecting = false;
            }
            return Ok(());
        }
        self.seen.push(regs.ecx);
        let bot = Self::read_bot(regs.ecx, target)?;
        if between {
            self.turn_bots.push(bot);
        } else {
            self.cur.push(bot);
        }
        step.tbreaks.push(tick);
        Ok(())
    }

    /// Reads one bot: object, position, team, damage level, maximum damage, disabled flag (one byte, `bin:0x4c29f7`).
    fn read_bot(bot: u32, target: &mut dyn Target) -> Result<Rec, CaptureError> {
        let mut words = vec![bot];
        for offset in addr::POSITION {
            words.push(one(&target.words(bot.wrapping_add(offset), 1)?)?);
        }
        words.push(one(&target.words(bot.wrapping_add(addr::TEAM), 1)?)?);
        words.push(one(&target.words(bot.wrapping_add(addr::DAMAGE_LEVEL), 1)?)?);
        let block = one(&target.words(bot.wrapping_add(addr::SHAPE_DATABLOCK), 1)?)?;
        words.push(one(&target.words(block.wrapping_add(addr::MAX_DAMAGE), 1)?)?);
        words.push(one(&target.words(block.wrapping_add(addr::DAMAGE_DISABLED), 1)?)? & 0xff);
        let cite = "bin:0x5fa0b0+0xa8/0xb8/0xc8,bin:0x4c4e00+0x670,bin:0x4c8940+0x6e0,bin:0x4c29e0+0x78/0x308:u8";
        Ok(Rec::words("bot", &words, cite))
    }
}

#[cfg(test)]
/// Tests the recorder on a simulated debuggee, then checks its output with `verify`.
mod tests {
    use std::collections::HashMap;

    use super::{CaptureError, Recorder, Regs, Target};
    use crate::addr;
    use crate::trace::MissionArea;
    use crate::trace::Rec;
    use crate::verify::verify;

    /// Sparse memory: words by address, strings by address.
    #[derive(Default)]
    struct Memory {
        /// Word at each address.
        words: HashMap<u32, u32>,
        /// String at each address.
        strings: HashMap<u32, String>,
    }

    impl Target for Memory {
        fn words(&mut self, address: u32, count: usize) -> Result<Vec<u32>, CaptureError> {
            (0..count)
                .map(|i| {
                    let at = address.wrapping_add(u32::try_from(i * 4).unwrap_or(0));
                    Ok(self.words.get(&at).copied().unwrap_or(0))
                })
                .collect()
        }

        fn cstr(&mut self, address: u32) -> Result<String, CaptureError> {
            Ok(self.strings.get(&address).cloned().unwrap_or_default())
        }
    }

    /// Stops at `pc` with registers and lets the recorder handle it.
    fn stop(rec: &mut Recorder, mem: &mut Memory, pc: u32, ecx: u32, esp: u32) -> Vec<u32> {
        rec.on_stop(
            Regs {
                pc,
                ecx,
                esp,
                eax: 0,
            },
            mem,
        )
        .map(|step| step.tbreaks)
        .unwrap_or_default()
    }

    /// Stops at `pc` with `EAX` set, for the `MissionArea` read.
    fn stop_eax(rec: &mut Recorder, mem: &mut Memory, pc: u32, eax: u32) {
        let _ = rec.on_stop(
            Regs {
                pc,
                ecx: 0,
                esp: ESP,
                eax,
            },
            mem,
        );
    }

    /// The simulated `MissionArea` object: `x = -512`, `y = -480`, `w = 1024`, `h = 1000`, `bottom = -1.0`.
    const AREA: u32 = 0xa500;

    /// Builds the memory of one bot at `bot`.
    fn bot(mem: &mut Memory, bot: u32, vtable: u32, damage: f32) {
        let block = bot + 0x10_0000;
        let _ = mem.words.insert(bot, vtable);
        let _ = mem.words.insert(bot + addr::SHAPE_DATABLOCK, block);
        let _ = mem
            .words
            .insert(block + addr::MAX_DAMAGE, 100.0_f32.to_bits());
        let _ = mem.words.insert(bot + addr::DAMAGE_LEVEL, damage.to_bits());
        let _ = mem.words.insert(bot + addr::TEAM, 1);
    }

    /// Addresses of the simulated game: shooter, second bot, projectile, sky and the player tick function.
    const SHOOTER: u32 = 0x1000;
    /// The second bot.
    const OTHER: u32 = 0x2000;
    /// The server projectile of the first shot.
    const PROJECTILE: u32 = 0x9000;
    /// The player tick function the shooter's vtable names.
    const TICK_FN: u32 = 0x4d_0000;
    /// Stack pointer used for every stop except the aim read.
    const ESP: u32 = 0xf000;

    /// Builds the simulated game: two bots, wind, charge, one datablock and the shooter's argument on the stack.
    fn game() -> Memory {
        let (sky, vt) = (0x7000, 0x5000);
        let mut mem = Memory::default();
        bot(&mut mem, SHOOTER, vt, 0.0);
        bot(&mut mem, OTHER, vt, 0.0);
        let _ = mem.words.insert(vt + addr::TICK_SLOT, TICK_FN);
        let _ = mem.words.insert(SHOOTER + addr::SCENE, 0x6000);
        let _ = mem.words.insert(0x6000 + addr::SKY, sky);
        let _ = mem.words.insert(sky + addr::WIND, 3.0_f32.to_bits());
        let _ = mem.words.insert(SHOOTER + addr::POWER, 0.5_f32.to_bits());
        let _ = mem.words.insert(0x8000 + 4, 0x8100);
        let _ = mem
            .strings
            .insert(0x8100, addr::CANNON_PROJECTILE.to_owned());
        let _ = mem
            .words
            .insert(0x8000 + addr::LAUNCH_FIELDS[0].1, 60.0_f32.to_bits());
        let _ = mem.words.insert(ESP + 4, SHOOTER);
        let lifetime = addr::TICK_FIELDS
            .iter()
            .find(|field| field.0 == "lifetimeTicks");
        if let Some((_, offset, _)) = lifetime {
            let _ = mem.words.insert(0x8000 + offset, 468);
        }
        mem
    }

    /// Gives `projectile` the datablock and, as state and creation copy, a launch of aim (0, 1, 0) x 60 x 0.5.
    fn projectile(mem: &mut Memory, projectile: u32) {
        let _ = mem
            .words
            .insert(projectile + addr::PROJECTILE_DATABLOCK, 0x8000);
        let _ = mem.words.insert(projectile + addr::OBJ_FLAGS, 0x100);
        let at = |base: u32| projectile + base + 16;
        let _ = mem
            .words
            .insert(at(addr::PROJECTILE_STATE), 30.0_f32.to_bits());
        let _ = mem
            .words
            .insert(at(addr::PROJECTILE_INITIAL), 30.0_f32.to_bits());
    }

    /// Plays one shot: aim, fire, creation, three ticks with a ghost companion, bots, dispatch and damage on `OTHER`.
    fn play_shot(rec: &mut Recorder, mem: &mut Memory, projectile: u32, close: bool) {
        let aim_esp = 0xe000;
        for (slot, value) in [0.0_f32, 1.0, 0.0].iter().enumerate() {
            let at = aim_esp + 4 + u32::try_from(slot * 4).unwrap_or(0);
            let _ = mem.words.insert(at, value.to_bits());
        }
        let _ = stop(rec, mem, addr::MUZZLE_VECTOR_DONE, SHOOTER, aim_esp);
        let _ = mem.words.insert(ESP + 4, SHOOTER);
        let _ = stop(rec, mem, addr::POWER_READ, SHOOTER, ESP);
        let created = projectile + addr::ADD_DONE_ECX_BIAS;
        let _ = stop(rec, mem, addr::PROJECTILE_ADD_DONE, created, ESP);
        let ghost = 0x9500;
        let _ = mem.words.insert(ghost + addr::OBJ_FLAGS, 0x2);
        for counter in 0..3 {
            let _ = mem
                .words
                .insert(projectile + addr::PROJECTILE_STATE + 0x38, counter);
            let _ = stop(rec, mem, addr::PROJECTILE_TICK, projectile, ESP);
            if counter == 0 || counter == 2 {
                let _ = mem.words.insert(AREA + 0x4c, (-512_i32).cast_unsigned());
                let _ = mem.words.insert(AREA + 0x50, (-480_i32).cast_unsigned());
                let _ = mem.words.insert(AREA + 0x54, 1024);
                let _ = mem.words.insert(AREA + 0x58, 1000);
                let _ = mem.words.insert(AREA + 0x68, (-1.0_f32).to_bits());
                stop_eax(rec, mem, addr::MISSION_AREA_READ, AREA);
            }
            if counter == 1 {
                let _ = stop(rec, mem, addr::PROJECTILE_TICK, ghost, ESP);
            }
        }
        for bot in [SHOOTER, OTHER, SHOOTER] {
            let _ = stop(rec, mem, TICK_FN, bot, ESP);
        }
        let _ = mem
            .words
            .insert(projectile + addr::PROJECTILE_STATE + 0x38, 3);
        let (point, normal) = (0x3000, 0x3100);
        for (slot, value) in [point, normal, OTHER].iter().enumerate() {
            let _ = mem
                .words
                .insert(ESP + 4 + u32::try_from(slot * 4).unwrap_or(0), *value);
        }
        let _ = stop(rec, mem, addr::COLLISION_DISPATCH, projectile, ESP);
        let _ = mem.words.insert(ESP, 0xa000);
        let _ = mem.words.insert(ESP + 4, 35.0_f32.to_bits());
        let _ = stop(rec, mem, addr::APPLY_DAMAGE, OTHER, ESP);
        let _ = mem
            .words
            .insert(OTHER + addr::DAMAGE_LEVEL, 35.0_f32.to_bits());
        let _ = stop(rec, mem, 0xa000, 0, ESP);
        if close {
            let _ = stop(rec, mem, TICK_FN, SHOOTER, ESP);
        }
    }

    /// One full shot is recorded, lists both projectile objects, and passes the verifier's per-shot checks.
    #[test]
    fn records_a_damaging_shot() {
        let mut mem = game();
        projectile(&mut mem, PROJECTILE);
        let mut rec = Recorder::new(1);
        play_shot(&mut rec, &mut mem, PROJECTILE, false);
        let step = rec.on_stop(
            Regs {
                pc: TICK_FN,
                ecx: SHOOTER,
                esp: ESP,
                eax: 0,
            },
            &mut mem,
        );
        assert!(step.is_ok_and(|step| step.done));
        let shot: &[Rec] = rec.shots().first().map_or(&[], Vec::as_slice);
        assert_eq!(shot.iter().filter(|r| r.key == "tick").count(), 3);
        assert_eq!(shot.iter().filter(|r| r.key == "bot").count(), 2);
        let keys: Vec<&str> = shot.iter().map(|r| r.key.as_str()).collect();
        let at = |key: &str| keys.iter().position(|k| *k == key);
        let areas: Vec<usize> = keys
            .iter()
            .enumerate()
            .filter(|(_, k)| **k == "mission_area")
            .map(|(index, _)| index)
            .collect();
        assert_eq!(areas.len(), 2, "one read per end of the shot: {shot:?}");
        assert!(areas.first() < at("launch").as_ref(), "{keys:?}");
        assert!(areas.last() < at("impact").as_ref(), "{keys:?}");
        let parsed: Vec<_> = shot
            .iter()
            .filter(|r| r.key == "mission_area")
            .map(MissionArea::from_rec)
            .collect();
        assert_eq!(parsed.first(), parsed.last());
        assert!(parsed.first().is_some_and(|area| {
            area.as_ref().is_ok_and(|a| {
                a.bounds
                    .is_some_and(|b| b.x == -512 && b.bottom.to_bits() == (-1.0_f32).to_bits())
            })
        }));
        let classes: Vec<&str> = shot
            .iter()
            .filter(|r| r.key == "object")
            .filter_map(|r| r.vals.get(1).map(String::as_str))
            .collect();
        assert_eq!(classes, ["server", "ghost"], "{shot:?}");
        let report = verify(&[], &[shot.to_vec()]);
        let trajectory = report.checks.get(2).map(|(_, outcome)| outcome.clone());
        assert_eq!(trajectory, Some(Ok(())), "{}", report.render());
        let damage = report.checks.get(3).map(|(_, outcome)| outcome.clone());
        assert_eq!(damage, Some(Ok(())), "{}", report.render());
    }

    /// The explosion's `coverage` calls, the impulse and 30 samples of the pushed bot are recorded before the shot closes,
    /// and the finished shot passes the record checks of `verify`.
    #[test]
    fn records_coverage_push_and_motion() {
        let mut mem = game();
        projectile(&mut mem, PROJECTILE);
        let mut rec = Recorder::new(1);
        play_shot(&mut rec, &mut mem, PROJECTILE, false);
        let bias = addr::COVERAGE_ENTRY_ECX_BIAS;
        for (bot, stops) in [
            (
                OTHER,
                vec![
                    addr::COVERAGE_FIRST_HIT,
                    addr::COVERAGE_RAISED_MISS,
                    addr::COVERAGE_RETURN_ONE,
                ],
            ),
            (SHOOTER, vec![addr::COVERAGE_RETURN_ONE]),
        ] {
            let _ = stop(&mut rec, &mut mem, addr::COVERAGE_ENTRY, bot + bias, ESP);
            for pc in stops {
                let _ = stop(&mut rec, &mut mem, pc, 0, ESP);
            }
        }
        let (position, impulse, ret) = (0x3200, 0x3300, 0xb000);
        for (slot, word) in [ret, position, impulse].iter().enumerate() {
            let _ = mem
                .words
                .insert(ESP + u32::try_from(slot * 4).unwrap_or(0), *word);
        }
        let _ = mem.words.insert(impulse + 8, 720.0_f32.to_bits());
        let _ = mem.words.insert(OTHER + addr::MASS, 80.0_f32.to_bits());
        let tbreaks = stop(&mut rec, &mut mem, addr::APPLY_IMPULSE, OTHER, ESP);
        assert!(tbreaks.contains(&ret), "{tbreaks:?}");
        let _ = mem
            .words
            .insert(OTHER + addr::VELOCITY + 8, 9.0_f32.to_bits());
        let _ = stop(&mut rec, &mut mem, ret, 0, ESP);
        for tick in 0..30 {
            let step = rec.on_stop(
                Regs {
                    pc: TICK_FN,
                    ecx: OTHER,
                    esp: ESP,
                    eax: 0,
                },
                &mut mem,
            );
            assert_eq!(rec.count(), usize::from(tick == 29), "tick {tick}");
            assert!(step.is_ok());
        }
        let shot: &[Rec] = rec.shots().first().map_or(&[], Vec::as_slice);
        let count = |key: &str| shot.iter().filter(|r| r.key == key).count();
        assert_eq!(
            (count("coverage"), count("push"), count("motion")),
            (2, 1, 30)
        );
        let paths: Vec<&str> = shot
            .iter()
            .filter(|r| r.key == "coverage")
            .filter_map(|r| r.vals.get(4).map(String::as_str))
            .collect();
        assert_eq!(paths, ["over-clear", "clear"]);
        assert_eq!(crate::explosion::check(1, shot), Ok(()));
        assert!(crate::explosion::push_window(&[shot.to_vec()], 30));
    }

    /// After a shot closes the next one's bots come from the between-shots pass and say `turn-start`.
    #[test]
    fn second_shot_reads_bots_at_the_turn_start() {
        let mut mem = game();
        projectile(&mut mem, PROJECTILE);
        projectile(&mut mem, 0x9800);
        let mut rec = Recorder::new(2);
        play_shot(&mut rec, &mut mem, PROJECTILE, true);
        for bot in [SHOOTER, OTHER, SHOOTER] {
            let _ = stop(&mut rec, &mut mem, TICK_FN, bot, ESP);
        }
        play_shot(&mut rec, &mut mem, 0x9800, true);
        let bases: Vec<Option<&str>> = rec
            .shots()
            .iter()
            .map(|shot| {
                shot.iter()
                    .find(|r| r.key == "bots_read")
                    .and_then(|r| r.vals.first().map(String::as_str))
            })
            .collect();
        assert_eq!(rec.shots().len(), 2, "{:?}", rec.shots().last());
        assert_eq!(bases, [Some("after-fire"), Some("turn-start")]);
        let second = rec
            .shots()
            .get(1)
            .map_or(0, |shot| shot.iter().filter(|r| r.key == "bot").count());
        assert_eq!(second, 2);
    }
}
