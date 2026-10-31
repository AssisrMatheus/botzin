//! The T-005 capture driver: the unmodified game under Proton, one batched run, `events.txt` plus the golden-style shots.
//!
//! It is the recorder side of the frozen T-005 checks. The proxy and GDB are started as [`crate::capture`] does (the
//! same [`Options`]); every stop runs the stop script of [`crate::evrec`], so one round trip reads what a record needs.
//! The per-shot [`Recorder`] still sees its own stops, so `shot-N.txt` come out of the same run.
//!
//! **Actions.** The run is driven by injected `Con::evaluate` scripts, as T-054 and T-072 did, but sequenced by the
//! driver from what it has recorded: `--action-dir` holds numbered files `action-N.txt` (and `finish.txt`)
//!
//! ```text
//! when edges 1 bots 2        optional: wait until every condition holds, tested at each server player tick
//! bot1:commandToServer@script:base/client/inventory.cs:3 all:equipPlayer@script:base/server/weapons/singlecannon.cs:135
//! <TorqueScript, the rest of the file>
//! ```
//!
//! Conditions: `bots N`, `edges N` (every server player has seen N lock-to-unlock edges), `equips N` (`serverCmdEquipItem`
//! dispatches returned), `fires N`, `dryfires N`, `after N` (engine ticks since the previous action), `dry_after N` (ticks
//! since the first `DryFire`, `fire_after N` since the latest `fire`). An effect is `<selector>:<call>@script:<path>:<line>`; `botN` is the N-th server player
//! seen (a `move_in`), `all` every player. Only a `botN` effect writes an `action` record. `finish.txt` holds a `when`
//! line only: when it holds, the capture ends.
//!
//! **Provenance.** Every memory write is listed in `run.txt` (the `Con::evaluate` buffer, one write per action) with the
//! raw tick it ran at, and every state change of an action as `effect` lines. While an evaluate runs, every breakpoint
//! is disabled (a breakpoint hit inside a function the debugger called would abandon the call), so the events the script
//! posts are read from the event queue after the call (`caveat` in `run.txt`).

use std::collections::HashSet;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use crate::addr;
use crate::capture::Options;
use crate::evrec::{BREAKPOINTS, EvRecorder, Progress, parse_stop};
use crate::gdb::{Gdb, WriteRec};
use crate::recorder::{CaptureError, Recorder};
use crate::trace::{Rec, render, word_text};

/// One condition of a `when` line.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Cond {
    /// At least this many server players seen.
    Bots(usize),
    /// Every server player saw at least this many lock-to-unlock edges.
    Edges(usize),
    /// At least this many `serverCmdEquipItem` dispatches returned.
    Equips(usize),
    /// At least this many `fire` records.
    Fires(usize),
    /// At least this many slot-0 entries into `DryFire`.
    DryFires(usize),
    /// At least this many engine ticks since the previous action ran.
    After(u64),
    /// At least this many engine ticks since the first `DryFire`.
    DryAfter(u64),
    /// At least this many engine ticks since the latest `fire` record.
    FireAfter(u64),
}

/// One declared effect of an action.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Effect {
    /// `all` or `botN`.
    pub selector: String,
    /// The call that changes state.
    pub call: String,
    /// The `script:` citation of the call.
    pub cite: String,
}

/// One action file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Action {
    /// The conditions of its `when` line.
    pub when: Vec<Cond>,
    /// The declared effects.
    pub effects: Vec<Effect>,
    /// The `TorqueScript` to evaluate; empty for `finish.txt`.
    pub script: String,
}

/// Parses the number after a condition word.
fn count(token: Option<&&str>, name: &str) -> Result<u64, String> {
    token
        .and_then(|text| text.parse().ok())
        .ok_or_else(|| format!("when {name}: needs a number"))
}

/// Parses a `when` line (without the word `when`).
///
/// # Errors
///
/// Returns the message naming the bad condition.
pub fn parse_when(line: &str) -> Result<Vec<Cond>, String> {
    let tokens: Vec<&str> = line.split_whitespace().collect();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(word) = tokens.get(at) {
        let n = count(tokens.get(at + 1), word)?;
        let size = usize::try_from(n).map_err(|_| format!("when {word}: {n} is too large"))?;
        out.push(match *word {
            "bots" => Cond::Bots(size),
            "edges" => Cond::Edges(size),
            "equips" => Cond::Equips(size),
            "fires" => Cond::Fires(size),
            "dryfires" => Cond::DryFires(size),
            "after" => Cond::After(n),
            "dry_after" => Cond::DryAfter(n),
            "fire_after" => Cond::FireAfter(n),
            other => return Err(format!("when: unknown condition {other:?}")),
        });
        at += 2;
    }
    Ok(out)
}

/// Parses an action file: an optional `when` line, the effects line, then the script.
///
/// # Errors
///
/// Returns the message naming what is missing or malformed.
pub fn parse_action(text: &str, finish: bool) -> Result<Action, String> {
    let mut lines = text.lines().peekable();
    let when = match lines.next_if(|line| line.starts_with("when ")) {
        Some(line) => parse_when(line.trim_start_matches("when "))?,
        None => Vec::new(),
    };
    if finish {
        return Ok(Action {
            when,
            effects: Vec::new(),
            script: String::new(),
        });
    }
    let effects_line = lines.next().ok_or("an action needs an effects line")?;
    let mut effects = Vec::new();
    for item in effects_line.split_whitespace() {
        let (call, cite) = item
            .split_once("@script:")
            .ok_or_else(|| format!("effect {item:?} has no @script: citation"))?;
        let (selector, call) = call
            .split_once(':')
            .ok_or_else(|| format!("effect {item:?} is not <selector>:<call>@script:..."))?;
        let bot = selector
            .strip_prefix("bot")
            .is_some_and(|n| n.parse::<usize>().is_ok_and(|n| n >= 1));
        if selector != "all" && !bot {
            return Err(format!("effect {item:?}: selector is `all` or `botN`"));
        }
        effects.push(Effect {
            selector: selector.to_owned(),
            call: call.to_owned(),
            cite: format!("script:{cite}"),
        });
    }
    if effects.is_empty() {
        return Err("an action declares at least one effect".to_owned());
    }
    let script = lines.collect::<Vec<_>>().join("\n");
    if script.trim().is_empty() {
        return Err("an action needs a script".to_owned());
    }
    Ok(Action {
        when,
        effects,
        script: script.trim().to_owned(),
    })
}

/// True when every condition of `when` holds. `since_action` is the tick of the previous action, if any.
#[must_use]
pub fn holds(when: &[Cond], progress: &Progress, since_action: Option<u64>) -> bool {
    let ticks = |from: Option<u64>| from.map(|from| progress.tick.saturating_sub(from) / 32);
    when.iter().all(|cond| match *cond {
        Cond::Bots(n) => progress.bots >= n,
        Cond::Edges(n) => progress.bots > 0 && progress.min_edges >= n,
        Cond::Equips(n) => progress.equips >= n,
        Cond::Fires(n) => progress.fires >= n,
        Cond::DryFires(n) => progress.dryfires >= n,
        Cond::After(n) => ticks(since_action).is_some_and(|t| t >= n),
        Cond::DryAfter(n) => ticks(progress.first_dry).is_some_and(|t| t >= n),
        Cond::FireAfter(n) => ticks(progress.last_fire).is_some_and(|t| t >= n),
    })
}

/// The player an effect selector resolves to.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Target {
    /// Every player seen by the end of the run.
    All,
    /// One server player (its object pointer).
    Bot(u32),
}

/// The player an effect selector resolves to; `None` when `botN` has not been seen yet.
fn resolve(selector: &str, bots: &[u32]) -> Option<Target> {
    if selector == "all" {
        return Some(Target::All);
    }
    let n: usize = selector.strip_prefix("bot")?.parse().ok()?;
    bots.get(n.checked_sub(1)?).copied().map(Target::Bot)
}

/// Kills the proxy and the Wine server when dropped.
pub(crate) struct Cleanup {
    /// The proxy process.
    pub(crate) proxy: std::process::Child,
    /// `wineserver` to run with `-k`.
    pub(crate) wineserver: Option<PathBuf>,
}

impl Drop for Cleanup {
    /// Stops the proxy and the Wine server.
    fn drop(&mut self) {
        let _ = self.proxy.kill();
        let _ = self.proxy.wait();
        if let Some(server) = &self.wineserver {
            let _ = Command::new(server).arg("-k").status();
        }
    }
}

/// True when something listens on TCP `port` (a loopback bind that fails with `AddrInUse`).
fn listening(port: u16) -> bool {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener};
    let loopback: [IpAddr; 2] = [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()];
    loopback.iter().any(|ip| {
        TcpListener::bind((*ip, port))
            .is_err_and(|error| error.kind() == std::io::ErrorKind::AddrInUse)
    })
}

/// Waits for the proxy to listen, failing if it exits first.
pub(crate) fn wait_for_proxy(
    proxy: &mut std::process::Child,
    port: u16,
) -> Result<(), CaptureError> {
    let deadline = std::time::Instant::now() + Duration::from_secs(180);
    while std::time::Instant::now() < deadline {
        if listening(port) {
            return Ok(());
        }
        if proxy.try_wait()?.is_some() {
            return Err(CaptureError::Debugger(
                "debugger proxy exited before it listened".into(),
            ));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Err(CaptureError::Debugger(format!(
        "nothing listened on port {port} within 180 s"
    )))
}

/// SHA-256 of a file as lowercase hex.
pub(crate) fn sha256(path: &Path) -> Result<String, CaptureError> {
    use sha2::{Digest, Sha256};
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let _ = std::io::copy(&mut file, &mut hasher)?;
    Ok(format!("{:x}", hasher.finalize()))
}

/// What the run did, for `run.txt`.
#[derive(Default)]
struct Journal {
    /// The memory writes (one per evaluated action).
    writes: Vec<WriteRec>,
    /// `(write index, effects)` per action.
    actions: Vec<(usize, Vec<Effect>, Vec<Target>)>,
    /// The engine's reply to each evaluate.
    replies: Vec<String>,
}

/// Joins the writes and the effects into the provenance records.
fn provenance(
    options: &Options,
    journal: &Journal,
    players: &[u32],
) -> Result<Vec<Rec>, CaptureError> {
    let env = |name: &str| std::env::var(name).unwrap_or_else(|_| "unset".into());
    let proton = std::env::var("PROTONPATH")
        .ok()
        .and_then(|path| {
            Path::new(&path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "unknown".into());
    let notes = match &options.notes {
        Some(path) => fs::read_to_string(path)?
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        None => String::new(),
    };
    let cite = "run";
    let mut run = vec![
        Rec::text("exe_sha256", &[&sha256(&options.game)?], cite),
        Rec::text("exe", &[&options.game.to_string_lossy()], cite),
        Rec::text(
            "command",
            &[&std::env::args().collect::<Vec<_>>().join(" ")],
            cite,
        ),
        Rec::text(
            "environment",
            &[&format!(
                "DISPLAY={} WINEPREFIX={} GAMEID={}",
                env("DISPLAY"),
                env("WINEPREFIX"),
                env("GAMEID")
            )],
            cite,
        ),
        Rec::text("proton", &[&proton], cite),
        Rec::text("input_notes", &[&notes], cite),
        Rec::text(
            "weapon_fallback",
            &[options.weapon_fallback.as_deref().unwrap_or("none")],
            cite,
        ),
        Rec::text("writes", &[&journal.writes.len().to_string()], cite),
    ];
    if let Some((retail, how)) = &options.exe_origin {
        run.insert(1, Rec::text("exe_origin", &[retail, how], cite));
    }
    for write in &journal.writes {
        let mut tokens = vec![
            word_text(write.address),
            write.bytes.clone(),
            write.tick.to_string(),
        ];
        tokens.extend(write.reason.split_whitespace().map(str::to_owned));
        let refs: Vec<&str> = tokens.iter().map(String::as_str).collect();
        run.push(Rec::text("write", &refs, cite));
    }
    for (index, effects, resolved) in &journal.actions {
        for (effect, bot) in effects.iter().zip(resolved) {
            let targets: Vec<u32> = match bot {
                Target::All => players.to_vec(),
                Target::Bot(bot) => vec![*bot],
            };
            for player in targets {
                run.push(Rec::text(
                    "effect",
                    &[&index.to_string(), &word_text(player), &effect.call],
                    &effect.cite,
                ));
            }
        }
    }
    for caveat in [
        "events posted inside an injected Con::evaluate are read from the event queue (bin:0x92fdd4) after the call returns, in posting order, not at the return of Sim::postEvent: the debugger disables its breakpoints while it calls into the game",
        "process_list is written at the return of ProcessList::orderList (bin:0x48dd09) for a call that entered with ECX == 0x93c5b8 (bin:0x48dbd0); the first one is a walk of the list at the first recorded stop",
        "the tick column is the raw ProcessList lastTick (bin:0x93c828), read in the same debugger stop as every other field",
    ] {
        run.push(Rec::text("caveat", &[caveat], cite));
    }
    for reply in &journal.replies {
        run.push(Rec::text("equip_reply", &[reply], cite));
    }
    Ok(run)
}

/// Starts the proxy and GDB, runs the capture loop and writes the run directory.
///
/// # Errors
///
/// Returns an error when the proxy, GDB or a read the recorder needs fails; the records written so far are kept.
pub fn capture_events(options: &Options) -> Result<String, CaptureError> {
    if !cfg!(target_os = "linux") {
        return Err(CaptureError::Unexpected(
            "capture is supported on Linux with Proton only (INV-PLATFORM-005)".into(),
        ));
    }
    fs::create_dir_all(&options.out)?;
    let (launcher, args) = options
        .launcher
        .split_first()
        .ok_or_else(|| CaptureError::Unexpected("no launcher given".into()))?;
    let directory = options
        .game
        .parent()
        .ok_or_else(|| CaptureError::Unexpected("game has no directory".into()))?;
    let proxy = Command::new(launcher)
        .args(args)
        .arg(&options.game)
        .args(["-mase", "none"])
        .current_dir(directory)
        .stdout(Stdio::from(fs::File::create(
            options.out.join("proxy.log"),
        )?))
        .stderr(Stdio::from(fs::File::create(
            options.out.join("proxy-error.log"),
        )?))
        .spawn()?;
    let mut guard = Cleanup {
        proxy,
        wineserver: options.wineserver.clone(),
    };
    wait_for_proxy(&mut guard.proxy, options.port)?;
    let mut gdb = Gdb::start(
        &options.gdb,
        options.port,
        &options.game,
        &options.out.join("gdb.log"),
        Duration::from_secs(options.idle_secs),
    )?;
    let mut ev = EvRecorder::new();
    let mut shots = Recorder::new(options.shots);
    let mut journal = Journal::default();
    let result = drive(options, &mut gdb, &mut ev, &mut shots, &mut journal);
    gdb.finish();
    drop(guard);
    fs::write(options.out.join("events.txt"), render(ev.rows()))?;
    for (index, shot) in shots.shots().iter().enumerate() {
        fs::write(
            options.out.join(format!("shot-{}.txt", index + 1)),
            render(shot),
        )?;
    }
    let run = provenance(options, &journal, ev.bots())?;
    fs::write(options.out.join("run.txt"), render(&run))?;
    let summary = format!(
        "events {} records, {} shots, {} actions, {} server players",
        ev.rows().len(),
        shots.count(),
        journal.actions.len(),
        ev.bots().len()
    );
    result?;
    Ok(summary)
}

/// The addresses the per-shot recorder reads at (`capture::drive`).
const SHOT_BREAKPOINTS: [u32; 13] = [
    addr::PROJECTILE_TICK,
    addr::COLLISION_DISPATCH,
    addr::POWER_READ,
    addr::MUZZLE_VECTOR_DONE,
    addr::APPLY_DAMAGE,
    addr::PROJECTILE_ADD_DONE,
    addr::MISSION_AREA_READ,
    addr::COVERAGE_ENTRY,
    addr::COVERAGE_FIRST_HIT,
    addr::COVERAGE_RAISED_MISS,
    addr::COVERAGE_RETURN_ONE,
    addr::COVERAGE_RETURN_ZERO,
    addr::APPLY_IMPULSE,
];

/// Reads an action file by number.
fn read_action(dir: &Path, name: &str, finish: bool) -> Result<Option<Action>, CaptureError> {
    let path = dir.join(name);
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path)?;
    parse_action(&text, finish)
        .map(Some)
        .map_err(|why| CaptureError::Unexpected(format!("{}: {why}", path.display())))
}

/// Reads the engine's next event sequence number.
fn queue_seq(gdb: &mut Gdb) -> Result<u32, CaptureError> {
    let lines = gdb.commands(&format!(
        "printf \"@@V s %x\\n\", *(unsigned int*){:#x}",
        crate::evrec::QUEUE_SEQ
    ))?;
    lines
        .iter()
        .find_map(|line| {
            line.find("@@V s ")
                .and_then(|at| line.get(at + 6..))
                .and_then(|rest| u32::from_str_radix(rest.trim(), 16).ok())
        })
        .ok_or_else(|| CaptureError::Debugger(format!("no queue sequence: {lines:?}")))
}

/// The stop loop.
fn drive(
    options: &Options,
    gdb: &mut Gdb,
    ev: &mut EvRecorder,
    shots: &mut Recorder,
    journal: &mut Journal,
) -> Result<(), CaptureError> {
    let mut wanted: HashSet<u32> = SHOT_BREAKPOINTS.into_iter().collect();
    let mut fixed: HashSet<u32> = BREAKPOINTS.into_iter().collect();
    fixed.extend(SHOT_BREAKPOINTS);
    let mut addresses: Vec<u32> = fixed.iter().copied().collect();
    addresses.sort_unstable();
    for address in addresses {
        gdb.breakpoint(address)?;
    }
    let mut events_file = fs::File::create(options.out.join("events.txt"))?;
    let mut next_action = 1_usize;
    let mut previous: Option<u64> = None;
    let mut stops = 0_u64;
    loop {
        let lines = gdb.resume_with(&ev.stop_script())?;
        let stop = parse_stop(&lines)?;
        stops += 1;
        if wanted.contains(&stop.regs.pc) {
            let outcome = shots.on_stop(stop.regs.regs(), gdb)?;
            for address in &outcome.tbreaks {
                if !fixed.contains(address) {
                    gdb.tbreak(*address)?;
                }
                let _ = wanted.insert(*address);
            }
        }
        let reaction = ev.handle(&stop)?;
        for address in &reaction.tbreaks {
            gdb.tbreak(*address)?;
        }
        let new = ev.take_new();
        if !new.is_empty() {
            events_file.write_all(render(new).as_bytes())?;
        }
        if stops.is_multiple_of(200) {
            events_file.flush()?;
            progress(options, ev, shots, next_action)?;
        }
        if reaction.server_tick.is_none() {
            continue;
        }
        let state = ev.progress();
        if let Some(finish) = read_action(&options.action_dir_or_default()?, "finish.txt", true)?
            && holds(&finish.when, &state, previous)
        {
            events_file.flush()?;
            progress(options, ev, shots, next_action)?;
            return Ok(());
        }
        let dir = options.action_dir_or_default()?;
        let Some(action) = read_action(&dir, &format!("action-{next_action}.txt"), false)? else {
            continue;
        };
        if !holds(&action.when, &state, previous) {
            continue;
        }
        let resolved: Vec<Option<Target>> = action
            .effects
            .iter()
            .map(|effect| resolve(&effect.selector, ev.bots()))
            .collect();
        if resolved.iter().any(Option::is_none) {
            continue;
        }
        let tick = stop.regs.tick;
        let before = queue_seq(gdb)?;
        let list_before = EvRecorder::list_rows(&gdb.commands(EvRecorder::list_script())?)?;
        let (made, reply) = gdb.evaluate_quiet(&action.script, tick)?;
        let after = queue_seq(gdb)?;
        let list_after = EvRecorder::list_rows(&gdb.commands(EvRecorder::list_script())?)?;
        if list_before != list_after {
            return Err(CaptureError::Unexpected(format!(
                "action {next_action} changed the server process list while the breakpoints were disabled (an object added, removed or processAfter set inside the evaluate would be missing from events.txt); post it as a scheduled event instead"
            )));
        }
        let posted =
            EvRecorder::queue_events(&gdb.commands(&EvRecorder::queue_script(before, after))?)?;
        let index = journal.writes.len() + 1;
        journal.writes.extend(made);
        journal.replies.extend(reply);
        let targets: Vec<Target> = resolved.into_iter().flatten().collect();
        for (effect, target) in action.effects.iter().zip(&targets) {
            if let Target::Bot(bot) = target {
                ev.action(tick, index, *bot, &effect.call, &effect.cite);
            }
        }
        ev.posted(tick, &posted);
        journal
            .actions
            .push((index, action.effects.clone(), targets));
        fs::write(dir.join(format!("done-{next_action}")), b"")?;
        next_action += 1;
        previous = Some(tick);
        let new = ev.take_new();
        events_file.write_all(render(new).as_bytes())?;
        events_file.flush()?;
        progress(options, ev, shots, next_action)?;
    }
}

/// Records progress where the input script can read it.
fn progress(
    options: &Options,
    ev: &EvRecorder,
    shots: &Recorder,
    next_action: usize,
) -> Result<(), CaptureError> {
    let state = ev.progress();
    fs::write(
        options.out.join("progress.txt"),
        format!(
            "shots {}\nrecords {}\nnext_action {next_action}\nbots {}\nedges {}\nfires {}\nequips {}\ndryfires {}\ntick {}\n",
            shots.count(),
            ev.rows().len(),
            state.bots,
            state.min_edges,
            state.fires,
            state.equips,
            state.dryfires,
            state.tick
        ),
    )?;
    Ok(())
}

impl Options {
    /// The action directory (required for this driver).
    ///
    /// # Errors
    ///
    /// Returns an error when `--action-dir` was not given.
    fn action_dir_or_default(&self) -> Result<PathBuf, CaptureError> {
        self.action_dir
            .clone()
            .ok_or_else(|| CaptureError::Unexpected("--action-dir is required".into()))
    }
}

#[cfg(test)]
/// Tests the action files and the conditions.
mod tests {
    use super::{Cond, Target, holds, parse_action, parse_when, resolve};
    use crate::evrec::Progress;

    /// A `when` line parses its conditions and rejects unknown ones.
    #[test]
    fn when_lines() {
        assert_eq!(
            parse_when("edges 1 bots 2").unwrap(),
            vec![Cond::Edges(1), Cond::Bots(2)]
        );
        assert!(parse_when("later 3").is_err());
        assert!(parse_when("edges").is_err());
    }

    /// An action has effects with citations and a script; `finish` has neither.
    #[test]
    fn action_files() {
        let text = "when equips 1\nbot1:commandToServer@script:base/client/inventory.cs:3 all:echo@script:base/server/game.cs:1375\necho(1);\nfoo();\n";
        let action = parse_action(text, false).unwrap();
        assert_eq!(action.when, vec![Cond::Equips(1)]);
        assert_eq!(action.effects.len(), 2);
        assert_eq!(
            action.effects.first().map(|e| e.selector.as_str()),
            Some("bot1")
        );
        assert_eq!(
            action.effects.first().map(|e| e.cite.as_str()),
            Some("script:base/client/inventory.cs:3")
        );
        assert_eq!(action.script, "echo(1);\nfoo();");
        assert!(parse_action("x:y@script:a:1\n", false).is_err());
        assert!(parse_action("echo@script:a:1\nfoo();\n", false).is_err());
        assert!(parse_action("bot0:echo@script:a:1\nfoo();\n", false).is_err());
        let finish = parse_action("when dryfires 1 dry_after 100\n", true).unwrap();
        assert_eq!(finish.when, vec![Cond::DryFires(1), Cond::DryAfter(100)]);
    }

    /// Conditions read the recorder's counters; `after` counts engine ticks of 32 ms.
    #[test]
    fn conditions() {
        let progress = Progress {
            bots: 2,
            min_edges: 1,
            tick: 3200,
            first_dry: Some(3200 - 32 * 100),
            ..Progress::default()
        };
        assert!(holds(&[Cond::Bots(2), Cond::Edges(1)], &progress, None));
        assert!(!holds(&[Cond::Edges(2)], &progress, None));
        assert!(holds(&[Cond::After(100)], &progress, Some(0)));
        assert!(!holds(&[Cond::After(101)], &progress, Some(0)));
        assert!(!holds(&[Cond::After(1)], &progress, None));
        assert!(holds(&[Cond::DryAfter(100)], &progress, None));
    }

    /// `botN` resolves to the N-th seen player; an unseen one waits.
    #[test]
    fn selectors() {
        assert_eq!(resolve("all", &[]), Some(Target::All));
        assert_eq!(resolve("bot2", &[10, 20]), Some(Target::Bot(20)));
        assert_eq!(resolve("bot3", &[10, 20]), None);
        assert_eq!(resolve("other", &[10]), None);
    }
}
