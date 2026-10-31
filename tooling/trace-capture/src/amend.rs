//! `trace-capture amend`: rebuilds the records an older capture lacked from its stored GDB transcript.
//!
//! golden-1 (T-042 attempt 3) was recorded before `verify` was hardened (T-053): it has no numeric write tick, no
//! `effect` records, no `object`/`ticked` records, a `launch` copied from the first tick and a `disabled` word with no
//! width. Its `gdb.log` holds every breakpoint stop and memory read of the launch, so [`amend`] replays that transcript
//! and writes a new run directory next to the old one. The replay checks every read against the address the
//! decompilation gives ([`crate::addr`]) and every record of the old shot files against the transcript; any
//! disagreement is an error, so the amended records are derived, not copied. The old files are only read.

use std::fs;
use std::path::Path;

use crate::addr;
use crate::gdblog::{Chunk, Log, Stop, parse as parse_log};
use crate::trace::{Rec, TraceError, parse, render, word_text};

/// Why a run could not be amended.
#[derive(Debug, thiserror::Error)]
pub enum AmendError {
    /// The transcript and the stored records disagree, or the transcript lacks something the decompilation requires.
    #[error("{0}")]
    Mismatch(String),
    /// A stored file could not be parsed as trace records.
    #[error("{0}")]
    Trace(#[from] TraceError),
    /// A file could not be read or written.
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

/// Shorthand for a mismatch error.
fn mismatch<T>(why: String) -> Result<T, AmendError> {
    Err(AmendError::Mismatch(why))
}

/// Decompiled script files, to cite lines of datablock values and functions.
#[derive(Debug, Default)]
pub struct Scripts {
    /// `(path relative to the scripts directory with `/`, file text)`.
    files: Vec<(String, String)>,
}

impl Scripts {
    /// Builds an index from `(relative path, text)` pairs.
    #[must_use]
    pub fn new(files: Vec<(String, String)>) -> Self {
        Self { files }
    }

    /// Reads every `.cs` file under `root`.
    ///
    /// # Errors
    ///
    /// Returns an error when the directory cannot be listed.
    pub fn from_dir(root: &Path) -> Result<Self, AmendError> {
        let mut files = Vec::new();
        let mut pending = vec![root.to_path_buf()];
        while let Some(dir) = pending.pop() {
            for entry in fs::read_dir(&dir)? {
                let path = entry?.path();
                if path.is_dir() {
                    pending.push(path);
                } else if let (true, Ok(text), Ok(relative)) = (
                    path.extension().is_some_and(|ext| ext == "cs"),
                    fs::read_to_string(&path),
                    path.strip_prefix(root),
                ) {
                    let name = relative
                        .components()
                        .map(|part| part.as_os_str().to_string_lossy().into_owned())
                        .collect::<Vec<_>>()
                        .join("/");
                    files.push((name, text));
                }
            }
        }
        files.sort();
        Ok(Self { files })
    }

    /// First line (1-based) whose trimmed text starts with `prefix`, with its file.
    fn locate(&self, prefix: &str) -> Option<(&str, usize)> {
        self.files.iter().find_map(|(name, text)| {
            text.lines()
                .position(|line| line.trim_start().starts_with(prefix))
                .map(|index| (name.as_str(), index + 1))
        })
    }

    /// The `script:` citation of the first line starting with `prefix`.
    fn cite(&self, prefix: &str) -> Option<String> {
        self.locate(prefix)
            .map(|(name, line)| format!("script:{name}:{line}"))
    }

    /// Value and line of `field = "value";` inside `datablock <class>(<name>)`.
    fn datablock_field(
        &self,
        class: &str,
        name: &str,
        field: &str,
    ) -> Option<(String, usize, String)> {
        let header = format!("datablock {class}({name})");
        self.files.iter().find_map(|(path, text)| {
            let mut inside = false;
            for (index, line) in text.lines().enumerate() {
                let trimmed = line.trim();
                if trimmed.starts_with(&header) {
                    inside = true;
                } else if inside && trimmed.starts_with("datablock ") {
                    return None;
                } else if inside {
                    let (key, value) = trimmed.split_once('=')?;
                    if key.trim() == field {
                        let value = value.trim().trim_end_matches(';').trim().trim_matches('"');
                        return Some((value.to_owned(), index + 1, path.clone()));
                    }
                }
            }
            None
        })
    }
}

/// The amended run: new `run.txt` records and new shot files.
#[derive(Debug)]
pub struct Amended {
    /// Records of the new `run.txt`.
    pub run: Vec<Rec>,
    /// Records of each new `shot-N.txt`.
    pub shots: Vec<Vec<Rec>>,
}

/// Reads the read numbered `index` of `stop` and checks its address and word count.
fn read(stop: &Stop, index: usize, address: u32, count: usize) -> Result<&Chunk, AmendError> {
    let chunk = stop.reads.get(index).ok_or_else(|| {
        AmendError::Mismatch(format!(
            "log line {}: stop at 0x{:x} has no read #{index} (expected {count} words at 0x{address:x})",
            stop.line, stop.pc
        ))
    })?;
    if chunk.address != address || chunk.words.len() != count {
        return mismatch(format!(
            "log line {}: read #{index} at stop 0x{:x} is 0x{:x} x{}, the decompilation says 0x{address:x} x{count}",
            stop.line,
            stop.pc,
            chunk.address,
            chunk.words.len()
        ));
    }
    Ok(chunk)
}

/// The first word of a one-word chunk.
fn word(chunk: &Chunk) -> u32 {
    chunk.words.first().copied().unwrap_or(0)
}

/// Checks that record `rec` holds exactly `words` (as `0x%08x` tokens).
fn same(label: &str, shot: usize, rec: Option<&Rec>, words: &[u32]) -> Result<(), AmendError> {
    let want: Vec<String> = words.iter().map(|w| word_text(*w)).collect();
    match rec {
        Some(rec) if rec.vals == want => Ok(()),
        Some(rec) => mismatch(format!(
            "shot {shot}: stored {label} {:?} differs from the transcript {want:?}",
            rec.vals
        )),
        None => mismatch(format!("shot {shot}: stored {label} record is missing")),
    }
}

/// Finds the first record with `key`.
fn find<'a>(records: &'a [Rec], key: &str) -> Option<&'a Rec> {
    records.iter().find(|rec| rec.key == key)
}

/// Everything the replay learned about the transcript before it is matched to shots.
struct Replay<'a> {
    /// The parsed transcript.
    log: &'a Log,
    /// The player tick breakpoint, from the fire path's read of the vtable.
    player_tick: u32,
}

impl Replay<'_> {
    /// Index of the first stop at or after `from` with program counter `pc` (and `ecx`, when given).
    fn next(&self, from: usize, pc: u32, ecx: Option<u32>) -> Option<usize> {
        (from..self.log.stops.len()).find(|&at| {
            self.log
                .stops
                .get(at)
                .is_some_and(|stop| stop.pc == pc && ecx.is_none_or(|ecx| stop.ecx == ecx))
        })
    }

    /// True when every player-tick stop with this ESP read the `IsGhost` flag as set, and one exists.
    fn ghost_frame(&self, esp: u32) -> bool {
        let flags: Vec<u32> = self
            .log
            .stops
            .iter()
            .filter(|stop| stop.pc == self.player_tick && stop.esp == esp)
            .filter_map(|stop| {
                stop.reads
                    .first()
                    .and_then(|chunk| chunk.words.first().copied())
            })
            .collect();
        !flags.is_empty() && flags.iter().all(|flags| flags >> 1 & 1 != 0)
    }
}

/// Replays the transcript against the stored records and returns the amended ones.
///
/// # Errors
///
/// Returns [`AmendError::Mismatch`] when the transcript and the stored records disagree or a required read is absent.
pub fn amend(
    run: &[Rec],
    shots: &[Vec<Rec>],
    log: &Log,
    scripts: &Scripts,
) -> Result<Amended, AmendError> {
    let fires: Vec<usize> = log
        .stops
        .iter()
        .enumerate()
        .filter(|(_, stop)| stop.pc == addr::POWER_READ)
        .map(|(index, _)| index)
        .collect();
    if fires.len() != shots.len() {
        return mismatch(format!(
            "the transcript has {} fire-path stops but the run has {} shot files",
            fires.len(),
            shots.len()
        ));
    }
    let first_fire = fires
        .first()
        .and_then(|at| log.stops.get(*at))
        .ok_or_else(|| AmendError::Mismatch("the transcript has no fire path".into()))?;
    let first_shooter = word(read(first_fire, 0, first_fire.esp.wrapping_add(4), 1)?);
    let first_vtable = word(read(first_fire, 2, first_shooter, 1)?);
    let player_tick = word(read(
        first_fire,
        3,
        first_vtable.wrapping_add(addr::TICK_SLOT),
        1,
    )?);
    let replay = Replay { log, player_tick };
    let mut amended_shots = Vec::new();
    let mut players: Vec<u32> = Vec::new();
    for (index, (shot, fire)) in shots.iter().zip(&fires).enumerate() {
        let new = amend_shot(index + 1, shot, *fire, &replay, scripts)?;
        for bot in new.iter().filter(|rec| rec.key == "bot") {
            let object = bot.word(0)?;
            if !players.contains(&object) {
                players.push(object);
            }
        }
        amended_shots.push(new);
    }
    let amended_run = amend_run(run, &replay, &players, scripts)?;
    Ok(Amended {
        run: amended_run,
        shots: amended_shots,
    })
}

/// Amends one shot (number `n`, fire-path stop at index `fire`).
fn amend_shot(
    n: usize,
    shot: &[Rec],
    fire: usize,
    replay: &Replay<'_>,
    scripts: &Scripts,
) -> Result<Vec<Rec>, AmendError> {
    let log = replay.log;
    let stop = log
        .stops
        .get(fire)
        .ok_or_else(|| AmendError::Mismatch("fire stop vanished".into()))?;
    let shooter = word(read(stop, 0, stop.esp.wrapping_add(4), 1)?);
    let power = word(read(stop, 1, shooter.wrapping_add(addr::POWER), 1)?);
    let vtable = word(read(stop, 2, shooter, 1)?);
    let _ = read(stop, 3, vtable.wrapping_add(addr::TICK_SLOT), 1)?;
    let scene = word(read(stop, 4, shooter.wrapping_add(addr::SCENE), 1)?);
    let sky = word(read(stop, 5, scene.wrapping_add(addr::SKY), 1)?);
    let wind = read(stop, 6, sky.wrapping_add(addr::WIND), 3)?;
    same("wind", n, find(shot, "wind"), &wind.words)?;
    same("power", n, find(shot, "power"), &[power])?;
    let aim_stop = (0..fire)
        .rev()
        .find_map(|at| {
            log.stops
                .get(at)
                .filter(|s| s.pc == addr::MUZZLE_VECTOR_DONE)
        })
        .ok_or_else(|| {
            AmendError::Mismatch(format!(
                "shot {n}: no muzzle-vector stop before the fire path"
            ))
        })?;
    same(
        "aim",
        n,
        find(shot, "aim"),
        &read(aim_stop, 0, aim_stop.esp.wrapping_add(4), 3)?.words,
    )?;
    let stored_launch = find(shot, "launch")
        .ok_or_else(|| AmendError::Mismatch(format!("shot {n}: stored launch is missing")))?;
    let object = stored_launch.word(0)?;
    let dispatch = replay
        .next(fire, addr::COLLISION_DISPATCH, Some(object))
        .ok_or_else(|| {
            AmendError::Mismatch(format!(
                "shot {n}: no collision dispatch for 0x{object:08x}"
            ))
        })?;
    let end = replay
        .next(dispatch, replay.player_tick, None)
        .unwrap_or(log.stops.len());
    let window = log.stops.get(fire + 1..end).unwrap_or_default();
    let mut out = vec![Rec::words("shooter", &[shooter], "bin:0x4c8130+esp4")];
    out.extend(
        shot.iter()
            .filter(|rec| ["wind", "aim", "power"].contains(&rec.key.as_str()))
            .cloned(),
    );
    out.extend(bots(n, shot, window, replay)?);
    out.extend(
        shot.iter()
            .filter(|rec| rec.key == "weapon" || rec.key == "field")
            .cloned(),
    );
    out.extend(launch_fields(n, shot, scripts)?);
    let (objects, ticks, launch) = flight(n, shot, window, object, replay)?;
    out.extend(objects);
    out.push(launch);
    out.extend(ticks);
    let impact_stop = log
        .stops
        .get(dispatch)
        .ok_or_else(|| AmendError::Mismatch("dispatch vanished".into()))?;
    impact(n, shot, impact_stop)?;
    out.extend(shot.iter().filter(|rec| rec.key == "impact").cloned());
    out.extend(damages(n, shot, log, dispatch, end)?);
    Ok(out)
}

/// Rebuilds the `bot` records from the player-tick stops of the window and checks them against the stored ones.
fn bots(
    n: usize,
    shot: &[Rec],
    window: &[Stop],
    replay: &Replay<'_>,
) -> Result<Vec<Rec>, AmendError> {
    let stored: Vec<&Rec> = shot.iter().filter(|rec| rec.key == "bot").collect();
    let mut out = Vec::new();
    for stop in window.iter().filter(|stop| stop.pc == replay.player_tick) {
        let Some(flags) = stop.reads.first() else {
            continue;
        };
        if flags.words.first().is_none_or(|flags| flags >> 1 & 1 != 0) || stop.reads.len() < 10 {
            continue;
        }
        let bot = stop.ecx;
        let _ = read(stop, 0, bot.wrapping_add(addr::OBJ_FLAGS), 1)?;
        let _ = read(stop, 1, bot, 1)?;
        let mut words = vec![bot];
        for (slot, offset) in addr::POSITION.iter().enumerate() {
            words.push(word(read(stop, 2 + slot, bot.wrapping_add(*offset), 1)?));
        }
        words.push(word(read(stop, 5, bot.wrapping_add(addr::TEAM), 1)?));
        words.push(word(read(
            stop,
            6,
            bot.wrapping_add(addr::DAMAGE_LEVEL),
            1,
        )?));
        let block = word(read(stop, 7, bot.wrapping_add(addr::SHAPE_DATABLOCK), 1)?);
        words.push(word(read(
            stop,
            8,
            block.wrapping_add(addr::MAX_DAMAGE),
            1,
        )?));
        let raw = word(read(stop, 9, block.wrapping_add(addr::DAMAGE_DISABLED), 1)?);
        let number = out.len();
        let mut with_raw = words.clone();
        with_raw.push(raw);
        same("bot", n, stored.get(number).copied(), &with_raw)?;
        words.push(raw & 0xff);
        out.push(Rec::words("bot", &words, BOT_CITE));
    }
    if out.len() != stored.len() {
        return mismatch(format!(
            "shot {n}: the transcript yields {} bots, {} are stored",
            out.len(),
            stored.len()
        ));
    }
    out.push(Rec::text("bots_read", &["after-fire"], "bin:0x40b55f"));
    Ok(out)
}

/// Citation of a `bot` record with the width of the disabled flag.
const BOT_CITE: &str =
    "bin:0x5fa0b0+0xa8/0xb8/0xc8,bin:0x4c4e00+0x670,bin:0x4c8940+0x6e0,bin:0x4c29e0+0x78/0x308:u8";

/// The `muzzleVelocity` and `velInheritFactor` records, from the script datablock the shot's weapon names.
fn launch_fields(n: usize, shot: &[Rec], scripts: &Scripts) -> Result<Vec<Rec>, AmendError> {
    let weapon = find(shot, "weapon")
        .and_then(|rec| rec.vals.first())
        .ok_or_else(|| AmendError::Mismatch(format!("shot {n}: no weapon record")))?;
    let mut out = Vec::new();
    for (name, offset, call) in addr::LAUNCH_FIELDS {
        let (value, line, path) = scripts
            .datablock_field("ProjectileData", weapon, name)
            .ok_or_else(|| {
                AmendError::Mismatch(format!(
                    "no `{name}` in datablock ProjectileData({weapon}) in the scripts"
                ))
            })?;
        let parsed: f32 = value.parse().map_err(|_| {
            AmendError::Mismatch(format!("{weapon}.{name} = {value:?} is not a number"))
        })?;
        out.push(Rec::text(
            "field",
            &[name, &word_text(parsed.to_bits())],
            &format!("bin:0x{call:x}+0x{offset:x},script:{path}:{line}"),
        ));
    }
    Ok(out)
}

/// Rebuilds the tick records, the launch and the object classification of one shot.
fn flight(
    n: usize,
    shot: &[Rec],
    window: &[Stop],
    object: u32,
    replay: &Replay<'_>,
) -> Result<(Vec<Rec>, Vec<Rec>, Rec), AmendError> {
    let stored: Vec<&Rec> = shot.iter().filter(|rec| rec.key == "tick").collect();
    let ticks: Vec<&Stop> = window
        .iter()
        .filter(|stop| stop.pc == addr::PROJECTILE_TICK && stop.ecx == object)
        .collect();
    if ticks.len() != stored.len() {
        return mismatch(format!(
            "shot {n}: the window has {} ticks of 0x{object:08x} but {} tick records are stored",
            ticks.len(),
            stored.len()
        ));
    }
    let mut records = Vec::new();
    let mut launch: Option<Vec<u32>> = None;
    for (stop, stored) in ticks.iter().zip(&stored) {
        let flags = word(read(stop, 0, object.wrapping_add(addr::OBJ_FLAGS), 1)?);
        let block = read(
            stop,
            1,
            object.wrapping_add(addr::PROJECTILE_STATE),
            addr::PROJECTILE_STATE_WORDS,
        )?;
        let counter = block.words.get(addr::COUNTER_WORD).copied().unwrap_or(0);
        let mut words = vec![object, counter];
        words.extend(block.words.get(..6).unwrap_or_default());
        words.push(flags);
        same("tick", n, Some(stored), &words)?;
        let initial = block.words.get(8..14).unwrap_or_default().to_vec();
        match &launch {
            None => launch = Some(initial),
            Some(first) if *first != initial => {
                return mismatch(format!(
                    "shot {n}: the +0x784 fields changed between ticks (log line {})",
                    stop.line
                ));
            }
            Some(_) => {}
        }
        records.push(Rec::words(
            "tick",
            &words,
            "bin:0x4b5a90+0x764,bin:0x4b5a90+0x40",
        ));
    }
    let initial = launch
        .ok_or_else(|| AmendError::Mismatch(format!("shot {n}: no ticks of the server object")))?;
    let head = stored
        .first()
        .ok_or_else(|| AmendError::Mismatch(format!("shot {n}: no tick records")))?;
    let mut launch_words = vec![object, head.word(1)?];
    launch_words.extend(initial);
    launch_words.push(head.word(8)?);
    let launch_rec = Rec::words(
        "launch",
        &launch_words,
        &format!(
            "bin:0x{:x}+0x{:x}",
            addr::PROJECTILE_INITIAL_COPY,
            addr::PROJECTILE_INITIAL
        ),
    );
    let objects = objects(n, window, object, ticks.len(), head, replay)?;
    Ok((objects, records, launch_rec))
}

/// Classifies every projectile object ticked in the window.
fn objects(
    n: usize,
    window: &[Stop],
    server: u32,
    server_ticks: usize,
    head: &Rec,
    replay: &Replay<'_>,
) -> Result<Vec<Rec>, AmendError> {
    let mut order: Vec<u32> = Vec::new();
    for stop in window
        .iter()
        .filter(|stop| stop.pc == addr::PROJECTILE_TICK)
    {
        if !order.contains(&stop.ecx) {
            order.push(stop.ecx);
        }
    }
    let mut objects = Vec::new();
    let mut ticked = Vec::new();
    for object in order {
        let stops: Vec<&Stop> = window
            .iter()
            .filter(|stop| stop.pc == addr::PROJECTILE_TICK && stop.ecx == object)
            .collect();
        let first = stops
            .first()
            .ok_or_else(|| AmendError::Mismatch("object without stops".into()))?;
        let own_flags = first
            .reads
            .first()
            .filter(|chunk| chunk.address == object.wrapping_add(addr::OBJ_FLAGS))
            .and_then(|chunk| chunk.words.first().copied());
        let counter = first
            .reads
            .get(1)
            .filter(|chunk| chunk.address == object.wrapping_add(addr::PROJECTILE_STATE))
            .and_then(|chunk| chunk.words.get(addr::COUNTER_WORD).copied());
        let (class, basis, value, cite) = if object == server {
            (
                "server",
                "flags",
                own_flags.map_or("-".to_owned(), word_text),
                "bin:0x4b5a90+0x40",
            )
        } else if let Some(flags) = own_flags {
            (
                if flags >> 1 & 1 != 0 {
                    "ghost"
                } else {
                    "server"
                },
                "flags",
                word_text(flags),
                "bin:0x4b5a90+0x40",
            )
        } else if replay.ghost_frame(first.esp) {
            ("ghost", "stackframe", word_text(first.esp), "bin:0x40b55f")
        } else {
            ("ghost", "none", "-".to_owned(), "bin:0x4b5a90")
        };
        objects.push(Rec::text(
            "object",
            &[&word_text(object), class, basis, &value],
            cite,
        ));
        let count = if object == server {
            server_ticks
        } else {
            stops.len()
        };
        let first_counter = if object == server {
            head.vals.get(1).cloned()
        } else {
            counter.map(word_text)
        };
        ticked.push(Rec::text(
            "ticked",
            &[
                &word_text(object),
                first_counter.as_deref().unwrap_or("-"),
                &word_text(u32::try_from(count).unwrap_or(u32::MAX)),
            ],
            "bin:0x4b5a90",
        ));
    }
    if !ticked
        .iter()
        .any(|rec| rec.vals.first() == Some(&word_text(server)))
    {
        return mismatch(format!(
            "shot {n}: the server object 0x{server:08x} never ticked in the window"
        ));
    }
    objects.extend(ticked);
    Ok(objects)
}

/// Checks the stored impact record against the dispatch stop's reads.
fn impact(n: usize, shot: &[Rec], stop: &Stop) -> Result<(), AmendError> {
    let args = read(stop, 0, stop.esp.wrapping_add(4), 3)?;
    let (point, normal, hit) = match args.words.as_slice() {
        [point, normal, hit] => (*point, *normal, *hit),
        _ => return mismatch(format!("shot {n}: dispatch arguments unreadable")),
    };
    let mut words = vec![stop.ecx];
    let counter = word(read(
        stop,
        5,
        stop.ecx.wrapping_add(addr::PROJECTILE_STATE + 0x38),
        1,
    )?);
    words.push(counter);
    words.extend(&read(stop, 1, point, 3)?.words);
    words.extend(&read(stop, 2, normal, 3)?.words);
    words.push(hit);
    words.push(word(read(stop, 3, hit.wrapping_add(addr::OBJ_ID), 1)?));
    words.push(word(read(stop, 4, hit, 1)?));
    same("impact", n, find(shot, "impact"), &words)
}

/// Rebuilds the `damage` records from the `applyDamage` stops between the dispatch and the end of the window.
fn damages(
    n: usize,
    shot: &[Rec],
    log: &Log,
    dispatch: usize,
    end: usize,
) -> Result<Vec<Rec>, AmendError> {
    let stored: Vec<&Rec> = shot.iter().filter(|rec| rec.key == "damage").collect();
    let mut out = Vec::new();
    for at in dispatch..end {
        let Some(stop) = log
            .stops
            .get(at)
            .filter(|stop| stop.pc == addr::APPLY_DAMAGE)
        else {
            continue;
        };
        let bot = stop.ecx;
        let args = read(stop, 0, stop.esp, 2)?;
        let (ret, amount) = (
            args.words.first().copied().unwrap_or(0),
            args.words.get(1).copied().unwrap_or(0),
        );
        let before = word(read(stop, 1, bot.wrapping_add(addr::DAMAGE_LEVEL), 1)?);
        let block = word(read(stop, 2, bot.wrapping_add(addr::SHAPE_DATABLOCK), 1)?);
        let max = word(read(stop, 3, block.wrapping_add(addr::MAX_DAMAGE), 1)?);
        let raw = word(read(stop, 4, block.wrapping_add(addr::DAMAGE_DISABLED), 1)?);
        let mut position = Vec::new();
        for (slot, offset) in addr::POSITION.iter().enumerate() {
            position.push(word(read(stop, 5 + slot, bot.wrapping_add(*offset), 1)?));
        }
        let back = (at + 1..end.max(at + 2))
            .find_map(|next| log.stops.get(next).filter(|s| s.pc == ret))
            .ok_or_else(|| {
                AmendError::Mismatch(format!(
                    "shot {n}: no return stop at 0x{ret:x} for the damage call at log line {}",
                    stop.line
                ))
            })?;
        let after = word(read(back, 0, bot.wrapping_add(addr::DAMAGE_LEVEL), 1)?);
        let mut words = vec![bot, before, max, raw, amount, after];
        words.extend(position);
        let number = out.len();
        same("damage", n, stored.get(number).copied(), &words)?;
        if let Some(disabled) = words.get_mut(3) {
            *disabled = raw & 0xff;
        }
        out.push(Rec::words(
            "damage",
            &words,
            "bin:0x4c2ec0+arg4,bin:0x4c29e0+0x78/0x308:u8",
        ));
    }
    if out.len() != stored.len() {
        return mismatch(format!(
            "shot {n}: the transcript yields {} damage calls, {} are stored",
            out.len(),
            stored.len()
        ));
    }
    Ok(out)
}

/// Rebuilds `run.txt`: numeric write tick, `exe_origin`, `effect` records and the caveats of the amendment.
fn amend_run(
    run: &[Rec],
    replay: &Replay<'_>,
    players: &[u32],
    scripts: &Scripts,
) -> Result<Vec<Rec>, AmendError> {
    let log = replay.log;
    let stored_write = find(run, "write")
        .ok_or_else(|| AmendError::Mismatch("run.txt has no write record".into()))?;
    let address = stored_write.word(0)?;
    let hex = stored_write.vals.get(1).cloned().unwrap_or_default();
    let text = decode_hex(&hex)
        .ok_or_else(|| AmendError::Mismatch("the stored write bytes are not hex".into()))?;
    let wanted = find(run, "equip_reply")
        .map(|rec| rec.vals.join(" "))
        .ok_or_else(|| AmendError::Mismatch("run.txt has no equip_reply".into()))?;
    let answer = log
        .replies
        .iter()
        .find(|printed| wanted.contains(&printed.text))
        .ok_or_else(|| {
            AmendError::Mismatch(format!("the reply {wanted:?} is not in the transcript"))
        })?;
    if !log
        .buffers
        .iter()
        .any(|(line, buffer)| *buffer == address && *line < answer.line)
    {
        return mismatch(format!(
            "no Con::getReturnBuffer result 0x{address:x} before the reply in the transcript"
        ));
    }
    let sweep_start = log
        .stops
        .iter()
        .find(|stop| stop.pc == addr::HEARTBEAT)
        .map(|stop| stop.ecx)
        .ok_or_else(|| AmendError::Mismatch("the transcript has no heartbeat stops".into()))?;
    let sweeps = log
        .stops
        .iter()
        .filter(|stop| {
            stop.pc == addr::HEARTBEAT && stop.ecx == sweep_start && stop.line < answer.line
        })
        .count();
    let tick = sweeps.saturating_sub(1);
    let mut out = Vec::new();
    for rec in run {
        match rec.key.as_str() {
            "write" => out.push(Rec::text(
                "write",
                &[
                    &word_text(address),
                    &hex,
                    &tick.to_string(),
                    "Con::evaluate",
                    "equip",
                    "and",
                    "mount",
                    "the",
                    "cannon",
                    "(script",
                    "text",
                    "in",
                    "a",
                    "Con::getReturnBuffer",
                    "buffer)",
                ],
                "run",
            )),
            "exe_sha256" => {
                out.push(rec.clone());
                out.push(Rec::text(
                    "exe_origin",
                    &[addr::RETAIL_GLL_SHA256, "T-001-static-NRV2D-unpack-of-botzin.gll-(940-bytes-differ:-11-CRT-bytes,-IAT)"],
                    "run",
                ));
            }
            _ => out.push(rec.clone()),
        }
    }
    for effect in effects_of(&text, scripts)? {
        for player in players {
            out.push(Rec::text(
                "effect",
                &["1", &word_text(*player), &effect.0],
                &effect.1,
            ));
        }
    }
    for caveat in CAVEATS {
        out.push(Rec::text(
            "caveat",
            &caveat.split_whitespace().collect::<Vec<_>>(),
            "run",
        ));
    }
    Ok(out)
}

/// Limits of an amended run that are stated in `run.txt` and printed by `verify`.
const CAVEATS: [&str; 4] = [
    "amended: write tick counts server tick sweeps (heartbeat 0x4cd830 stops whose ECX is the first object of the first sweep) before the evaluate reply in gdb.log; no simulation time was read",
    "amended: effect records come from the injected script text and the server players recorded later; no player state was read before or after the write",
    "amended: launch is read from the +0x784 fields at the first tick, not at the writer 0x4b3389, the fields are constant across all ticks in the log; muzzleVelocity and velInheritFactor come from the decompiled script, the addField offsets from static analysis only",
    "amended: the disabled flag was read as 4 bytes (raw word 0x01000000 in golden-1), bin:0x4c29f7 reads only the byte at +0x308, so the u8 value is the low byte of the raw word",
];

/// Decodes a lowercase-hex string into text.
fn decode_hex(hex: &str) -> Option<String> {
    if !hex.len().is_multiple_of(2) {
        return None;
    }
    let bytes: Option<Vec<u8>> = hex
        .as_bytes()
        .chunks(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
        .collect();
    String::from_utf8(bytes?).ok()
}

/// The effects of an injected script: `(call, script citation)` for each `X.equipPlayer(` and `mountImage(...)`.
fn effects_of(script: &str, scripts: &Scripts) -> Result<Vec<(String, String)>, AmendError> {
    let mut out = Vec::new();
    if let Some((before, _)) = script.split_once(".equipPlayer(") {
        let weapon: String = before
            .chars()
            .rev()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let cite = scripts
            .cite(&format!("function {weapon}::equipPlayer("))
            .ok_or_else(|| {
                AmendError::Mismatch(format!(
                    "no `function {weapon}::equipPlayer` in the scripts"
                ))
            })?;
        out.push((format!("{weapon}.equipPlayer"), cite));
    }
    if let Some((_, after)) = script.split_once("mountImage(") {
        let args = after.split(')').next().unwrap_or_default().replace(' ', "");
        let image = args.split(',').next().unwrap_or_default();
        let cite = scripts
            .cite(&format!("datablock ShapeBaseImageData({image})"))
            .ok_or_else(|| {
                AmendError::Mismatch(format!(
                    "no datablock ShapeBaseImageData({image}) in the scripts"
                ))
            })?;
        out.push((format!("mountImage({args})"), cite));
    }
    if out.is_empty() {
        return mismatch(
            "the injected script has no equipPlayer or mountImage call to list as an effect".into(),
        );
    }
    Ok(out)
}

/// Reads `src` and `gdb.log`, amends, and writes `run.txt` and `shot-N.txt` into `dst`; the sources are only read.
///
/// # Errors
///
/// Returns an error when a source file cannot be read, the transcript disagrees with the records, or `dst` exists
/// with a `run.txt` already.
pub fn amend_dir(src: &Path, dst: &Path, scripts_dir: &Path) -> Result<String, AmendError> {
    let read_records =
        |path: &Path| -> Result<Vec<Rec>, AmendError> { Ok(parse(&fs::read_to_string(path)?)?) };
    let run = read_records(&src.join("run.txt"))?;
    let mut shots = Vec::new();
    for number in 1.. {
        let path = src.join(format!("shot-{number}.txt"));
        if !path.exists() {
            break;
        }
        shots.push(read_records(&path)?);
    }
    let log = parse_log(&fs::read_to_string(src.join("gdb.log"))?);
    let scripts = Scripts::from_dir(scripts_dir)?;
    let amended = amend(&run, &shots, &log, &scripts)?;
    if dst.join("run.txt").exists() {
        return mismatch(format!(
            "{} already has a run.txt; amend writes a new directory",
            dst.display()
        ));
    }
    fs::create_dir_all(dst)?;
    fs::write(dst.join("run.txt"), render(&amended.run))?;
    for (index, shot) in amended.shots.iter().enumerate() {
        fs::write(dst.join(format!("shot-{}.txt", index + 1)), render(shot))?;
    }
    Ok(format!(
        "amended {} shots from {} stops of gdb.log into {}",
        amended.shots.len(),
        log.stops.len(),
        dst.display()
    ))
}

#[cfg(test)]
/// Tests the script lookups and the failure paths on in-memory inputs.
mod tests {
    use super::{Scripts, amend, decode_hex, effects_of};
    use crate::gdblog::Log;
    use crate::trace::Rec;

    /// A tiny script tree with one datablock, one function and one image.
    fn scripts() -> Scripts {
        Scripts::new(vec![(
            "base/w.cs".to_owned(),
            "datablock ProjectileData(P) {\n  muzzleVelocity = \"60\";\n}\nfunction Gun::equipPlayer(%a) {\n}\ndatablock ShapeBaseImageData(Img) {\n}\n"
                .to_owned(),
        )])
    }

    /// Values and citations come from the line that holds them.
    #[test]
    fn script_lookups() {
        let found = scripts().datablock_field("ProjectileData", "P", "muzzleVelocity");
        assert_eq!(found, Some(("60".to_owned(), 2, "base/w.cs".to_owned())));
        assert_eq!(
            scripts().cite("function Gun::equipPlayer("),
            Some("script:base/w.cs:4".to_owned())
        );
        assert!(
            scripts()
                .datablock_field("ProjectileData", "P", "nope")
                .is_none()
        );
    }

    /// The effects are the equip call and the mounted image, each with its script line.
    #[test]
    fn effects_from_script_text() {
        let effects = effects_of("Gun.equipPlayer($p);$p.mountImage(Img, 0);", &scripts()).unwrap();
        assert_eq!(
            effects,
            [
                (
                    "Gun.equipPlayer".to_owned(),
                    "script:base/w.cs:4".to_owned()
                ),
                (
                    "mountImage(Img,0)".to_owned(),
                    "script:base/w.cs:6".to_owned()
                ),
            ]
        );
        assert!(effects_of("echo(1);", &scripts()).is_err());
        assert_eq!(decode_hex("4142").as_deref(), Some("AB"));
        assert_eq!(decode_hex("4"), None);
    }

    /// A transcript that does not match the stored shots is an error, not a guess.
    #[test]
    fn mismatch_is_an_error() {
        let shots: Vec<Vec<Rec>> = vec![Vec::new()];
        assert!(amend(&[], &shots, &Log::default(), &scripts()).is_err());
        assert!(amend(&[], &[], &Log::default(), &scripts()).is_err());
    }
}
