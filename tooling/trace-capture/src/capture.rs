//! The capture run: starts the game under the debugger proxy, records shots, writes the run directory.
//!
//! Linux only for now: the proxy is started through `umu-run` (Proton) and readiness is found by trying to bind the
//! proxy port. Provenance goes to `run.txt`, one `shot-N.txt` per shot, and the GDB transcript to `gdb.log`.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::addr;
use crate::gdb::{Gdb, WriteRec};
use crate::recorder::{CaptureError, Recorder};
use crate::scenario::Scenario;
use crate::trace::{Rec, parse, render};
use crate::verify::{Report, verify, verify_events};

/// Everything `capture` needs from the command line.
#[derive(Debug)]
pub struct Options {
    /// The game executable copy under `work/`.
    pub game: PathBuf,
    /// Run directory to create.
    pub out: PathBuf,
    /// Port of the `WineDbg` GDB proxy.
    pub port: u16,
    /// Shots to record at least (one must damage a bot).
    pub shots: usize,
    /// GDB executable.
    pub gdb: OsString,
    /// Seconds without a stop before giving up.
    pub idle_secs: u64,
    /// File with the input notes appended to `run.txt`.
    pub notes: Option<PathBuf>,
    /// Existing file whose appearance triggers the weapon equip script.
    pub equip_flag: Option<PathBuf>,
    /// Script text to run through `Con::evaluate` when the flag appears.
    pub equip_script: Option<String>,
    /// What the injected script changes, one `<call>@<script citation>` per effect (required with `equip_script`).
    pub equip_effects: Vec<String>,
    /// Optional directory of numbered action files, consumed at heartbeat stops.
    pub action_dir: Option<PathBuf>,
    /// Retail file the executable derives from: `(sha256, derivation)`, required when it is not a retail hash.
    pub exe_origin: Option<(String, String)>,
    /// Stated reason for using a weapon other than `SingleCannon`, if any.
    pub weapon_fallback: Option<String>,
    /// `wineserver` to run with `-k` on every exit path.
    pub wineserver: Option<PathBuf>,
    /// Launcher and its arguments, placed before the game executable.
    pub launcher: Vec<OsString>,
}

/// Counts server ticks from the heartbeat stops: every tick visits the same objects in the same order, so a tick starts
/// at each stop whose `ECX` is the first object the first stop saw. [`TickClock::tick`] is the zero-based tick the
/// most recent stop belongs to (the same rule `amend` applies to a stored transcript).
#[derive(Debug, Default)]
struct TickClock {
    /// The object that starts a tick.
    start: Option<u32>,
    /// Stops seen at the start object.
    sweeps: u64,
}

impl TickClock {
    /// Records a heartbeat stop at `ecx`.
    fn observe(&mut self, ecx: u32) {
        let start = *self.start.get_or_insert(ecx);
        if ecx == start {
            self.sweeps += 1;
        }
    }

    /// The current tick, zero-based.
    fn tick(&self) -> u64 {
        self.sweeps.saturating_sub(1)
    }
}

/// Kills the proxy and the Wine server when dropped, so no path leaves the prefix running.
struct Cleanup {
    /// The proxy process.
    proxy: Child,
    /// `wineserver` to run with `-k`.
    wineserver: Option<PathBuf>,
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

/// Reads the SHA-256 of a file, as lowercase hex.
fn sha256(path: &Path) -> Result<String, CaptureError> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let _ = io::copy(&mut file, &mut hasher)?;
    Ok(format!("{:x}", hasher.finalize()))
}

/// True when something listens on TCP `port`.
///
/// The probe binds the loopback address instead of connecting, because the `WineDbg` proxy serves one GDB client and a
/// probing connection would use it up. `AddrInUse` on IPv4 or IPv6 loopback means a listener holds the port (a
/// dual-stack wildcard listener collides with both). Any other bind error, such as no IPv6 on the host, says nothing.
fn listening(port: u16) -> bool {
    let loopback: [IpAddr; 2] = [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()];
    loopback.iter().any(|ip| {
        TcpListener::bind((*ip, port)).is_err_and(|error| error.kind() == io::ErrorKind::AddrInUse)
    })
}

/// Waits for the proxy to listen, failing if it exits first.
fn wait_for_proxy(proxy: &mut Child, port: u16) -> Result<(), CaptureError> {
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        if listening(port) {
            return Ok(());
        }
        if proxy.try_wait()?.is_some() {
            return Err(CaptureError::Debugger(
                "debugger proxy exited before it listened".into(),
            ));
        }
        thread::sleep(Duration::from_millis(250));
    }
    Err(CaptureError::Debugger(format!(
        "nothing listened on port {port} within 180 s"
    )))
}

/// Joins writes and settings into the provenance records.
fn provenance(
    options: &Options,
    writes: &[WriteRec],
    equip: &[String],
    players: &[u32],
    shooter: Option<u32>,
    actions: &[(usize, Vec<String>)],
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
    let command = std::env::args().collect::<Vec<_>>().join(" ");
    let notes = match &options.notes {
        Some(path) => fs::read_to_string(path)?
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        None => String::new(),
    };
    let cite = "run";
    let hash = sha256(&options.game)?;
    let mut run = vec![
        Rec::text("exe_sha256", &[&hash], cite),
        Rec::text("exe", &[&options.game.to_string_lossy()], cite),
        Rec::text("command", &[&command], cite),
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
        Rec::text("writes", &[&writes.len().to_string()], cite),
    ];
    if let Some((retail, how)) = &options.exe_origin {
        run.insert(1, Rec::text("exe_origin", &[retail, how], cite));
    }
    for write in writes {
        let mut tokens = vec![
            format!("0x{:08x}", write.address),
            write.bytes.clone(),
            write.tick.to_string(),
        ];
        tokens.extend(write.reason.split_whitespace().map(str::to_owned));
        let refs: Vec<&str> = tokens.iter().map(String::as_str).collect();
        run.push(Rec::text("write", &refs, cite));
    }
    for (index, effects) in actions {
        for (effect, script) in effects.iter().filter_map(|e| e.split_once('@')) {
            let (selector, call) = effect.split_once(':').unwrap_or(("all", effect));
            for player in players {
                if (selector == "shooter" && Some(*player) != shooter)
                    || (selector == "other" && Some(*player) == shooter)
                {
                    continue;
                }
                run.push(Rec::text(
                    "effect",
                    &[&index.to_string(), &crate::trace::word_text(*player), call],
                    script,
                ));
            }
        }
    }
    for line in equip {
        run.push(Rec::text("equip_reply", &[line], cite));
    }
    Ok(run)
}

/// Records progress where the input script can read it.
fn progress(out: &Path, recorder: &Recorder) -> Result<(), CaptureError> {
    fs::write(
        out.join("progress.txt"),
        format!("shots {}\n", recorder.count()),
    )?;
    Ok(())
}

/// Runs the capture and writes the run directory, then verifies it.
///
/// # Errors
///
/// Returns an error when the proxy, GDB or the recorder fails; partial records are still written.
pub fn capture(options: &Options) -> Result<Report, CaptureError> {
    if !cfg!(target_os = "linux") {
        return Err(CaptureError::Unexpected(
            "capture is supported on Linux with Proton only (INV-PLATFORM-005)".into(),
        ));
    }
    if options.equip_script.is_some() && options.equip_effects.is_empty() {
        return Err(CaptureError::Unexpected(
            "--equip-script changes game state: declare each effect with --equip-effect <call>@<script:path:line>".into(),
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
    let mut recorder = Recorder::new(options.shots);
    let mut writes = Vec::new();
    let mut equip_reply = Vec::new();
    let mut actions = Vec::new();
    let result = drive(
        options,
        &mut gdb,
        &mut recorder,
        &mut writes,
        &mut equip_reply,
        &mut actions,
    );
    gdb.finish();
    let mut players: Vec<u32> = Vec::new();
    for bot in recorder
        .shots()
        .iter()
        .flatten()
        .filter(|rec| rec.key == "bot")
    {
        if let Some(object) = bot.word(0).ok().filter(|object| !players.contains(object)) {
            players.push(object);
        }
    }
    let shooter = recorder.shots().first().and_then(|shot| {
        shot.iter()
            .find(|rec| rec.key == "shooter")
            .and_then(|rec| rec.word(0).ok())
    });
    let run = provenance(options, &writes, &equip_reply, &players, shooter, &actions)?;
    fs::write(options.out.join("run.txt"), render(&run))?;
    for (index, shot) in recorder.shots().iter().enumerate() {
        fs::write(
            options.out.join(format!("shot-{}.txt", index + 1)),
            render(shot),
        )?;
    }
    result?;
    Ok(verify(&run, recorder.shots()))
}

/// The stop loop: persistent breakpoints, the heartbeat that runs the equip script, and the recorder.
fn drive(
    options: &Options,
    gdb: &mut Gdb,
    recorder: &mut Recorder,
    writes: &mut Vec<WriteRec>,
    equip_reply: &mut Vec<String>,
    actions: &mut Vec<(usize, Vec<String>)>,
) -> Result<(), CaptureError> {
    for address in [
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
    ] {
        gdb.breakpoint(address)?;
    }
    let mut clock = TickClock::default();
    // Action queues wait for a player tick, rather than stopping on every GameBase object during mission download.
    let heartbeat = if options.action_dir.is_some() {
        addr::PLAYER_TICK_THUNK
    } else {
        addr::HEARTBEAT
    };
    let mut equipped = options.equip_flag.is_none();
    let mut action_number = 1;
    let heartbeat_active = !equipped || options.action_dir.is_some();
    if heartbeat_active {
        gdb.breakpoint(heartbeat)?;
    }
    loop {
        let regs = gdb.resume()?;
        if regs.pc == heartbeat {
            clock.observe(regs.ecx);
            let flagged = options
                .equip_flag
                .as_ref()
                .is_some_and(|flag| flag.exists());
            if !equipped && flagged {
                let script = options.equip_script.as_deref().unwrap_or("");
                let (made, reply) = gdb.evaluate(script, clock.tick())?;
                actions.push((writes.len() + 1, options.equip_effects.clone()));
                writes.extend(made);
                equip_reply.extend(reply);
                equipped = true;
            }
            if equipped && let Some(dir) = &options.action_dir {
                let path = dir.join(format!("action-{action_number}.txt"));
                if path.exists() {
                    let action = fs::read_to_string(&path)?;
                    let (effects, script) = action.split_once('\n').ok_or_else(|| {
                        CaptureError::Unexpected(format!(
                            "{} needs effects and script",
                            path.display()
                        ))
                    })?;
                    let effects: Vec<String> =
                        effects.split_whitespace().map(str::to_owned).collect();
                    if effects.is_empty()
                        || effects.iter().any(|effect| !effect.contains("@script:"))
                    {
                        return Err(CaptureError::Unexpected(format!(
                            "{} needs cited effects",
                            path.display()
                        )));
                    }
                    let (made, reply) = gdb.evaluate(script.trim(), clock.tick())?;
                    actions.push((writes.len() + 1, effects));
                    writes.extend(made);
                    equip_reply.extend(reply);
                    fs::write(dir.join(format!("done-{action_number}")), b"")?;
                    action_number += 1;
                }
            }
        }
        let before = recorder.count();
        let step = recorder.on_stop(regs, gdb)?;
        for address in &step.tbreaks {
            if !heartbeat_active || *address != heartbeat {
                gdb.tbreak(*address)?;
            }
        }
        if recorder.count() != before {
            progress(&options.out, recorder)?;
        }
        if step.done {
            return Ok(());
        }
    }
}

/// Loads a run directory and verifies it, with the scenario check when one is given. `scripts` is the decompiled script
/// tree (default `work/scripts/decompiled`) that the `image_state_names` goal reads.
///
/// # Errors
///
/// Returns an error when `run.txt`, a shot file or `events.txt` (read when present) cannot be read or parsed.
pub fn verify_dir(
    dir: &Path,
    scenario: Option<&Scenario>,
    scripts: &Path,
) -> Result<Report, CaptureError> {
    let read = |path: &Path| -> Result<Vec<Rec>, CaptureError> {
        parse(&fs::read_to_string(path)?)
            .map_err(|error| CaptureError::Unexpected(format!("{}: {error}", path.display())))
    };
    let run = read(&dir.join("run.txt"))?;
    let mut shots = Vec::new();
    for number in 1.. {
        let path = dir.join(format!("shot-{number}.txt"));
        if !path.exists() {
            break;
        }
        shots.push(read(&path)?);
    }
    let events_path = dir.join("events.txt");
    let events = if events_path.exists() {
        Some(read(&events_path)?)
    } else {
        None
    };
    let script = |path: &str| {
        fs::read_to_string(scripts.join(path)).map_err(|error| format!("{path}: {error}"))
    };
    Ok(verify_events(
        &run,
        &shots,
        events.as_deref(),
        scenario,
        &script,
    ))
}

#[cfg(test)]
/// Tests the tick clock.
mod tests {
    use super::TickClock;
    #[cfg(not(target_arch = "wasm32"))]
    use super::{listening, sha256};
    #[cfg(not(target_arch = "wasm32"))]
    use std::net::TcpListener;

    /// A tick starts at each visit of the first object seen; the tick is zero-based.
    #[test]
    fn clock_counts_sweeps() {
        let mut clock = TickClock::default();
        for ecx in [10, 20, 30, 10, 20, 30, 10, 20] {
            clock.observe(ecx);
        }
        assert_eq!(clock.tick(), 2);
    }

    /// A bound port reads as listening and a released one does not; the probe makes no connection.
    #[test]
    #[cfg(not(target_arch = "wasm32"))]
    fn listening_follows_the_port() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(listening(port));
        drop(listener);
        assert!(!listening(port));
    }

    /// A run directory with `events.txt` gets the `events` check, one without it does not, and a scenario with event
    /// goals fails when the stream is missing.
    #[test]
    #[cfg(not(target_arch = "wasm32"))]
    fn verify_dir_reads_events() {
        use super::verify_dir;
        use crate::scenario::Scenario;
        let dir = std::env::temp_dir().join(format!("botzin-events-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("run.txt"), "exe_sha256 00 @run\n").unwrap();
        let outcome = |report: &super::Report| {
            report
                .checks
                .iter()
                .find(|(name, _)| *name == "events")
                .map(|(_, outcome)| outcome.clone())
        };
        let plain = verify_dir(&dir, None, &dir).unwrap();
        assert_eq!(outcome(&plain), None);
        let goals = Scenario::parse("frames_min 1\n").unwrap();
        let missing = verify_dir(&dir, Some(&goals), &dir).unwrap();
        assert!(
            outcome(&missing)
                .unwrap()
                .unwrap_err()
                .contains("no events.txt")
        );
        std::fs::write(dir.join("events.txt"), "frame 1 0 32 0 0 @bin:0x48df70\n").unwrap();
        let with = verify_dir(&dir, Some(&goals), &dir).unwrap();
        assert_eq!(outcome(&with), Some(Ok(())));
        assert!(with.render().contains("FAIL 1 provenance"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The in-process hash matches the SHA-256 test vector for `abc`.
    #[test]
    #[cfg(not(target_arch = "wasm32"))]
    fn sha256_of_a_file() {
        let path = std::env::temp_dir().join(format!("botzin-sha256-{}.txt", std::process::id()));
        std::fs::write(&path, b"abc").unwrap();
        let hash = sha256(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        assert_eq!(
            hash,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
