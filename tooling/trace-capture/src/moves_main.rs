//! `trace-moves`: the T-082 move-pipeline capture and its checks.
//!
//! `capture` records the run-wide `moves.txt` (the client `Move` stream, the local packet, the server queue and the
//! player ticks, stamped with move ids) from one run of the unmodified game under Proton; `verify` checks a run
//! directory against a scenario file ([`trace_capture::move_checks::Goals`]). The frozen `trace-capture` binary and the
//! T-005 `trace-events` binary are untouched.

use std::ffi::OsString;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use trace_capture::capture::Options;
use trace_capture::move_checks::{Goals, verify};
use trace_capture::moves::parse_rows;
use trace_capture::mvcapture::capture_moves;
use trace_capture::trace::parse;

/// Usage text.
const HELP: &str = "\
# trace-moves: the T-082 move-pipeline capture and checks

synopsis:
  trace-moves capture <game-exe> <out-dir> --port <n> --action-dir <dir> [options] -- <launcher> [launcher-args...]
  trace-moves verify <run-dir> --scenario <file>

capture options:
- --port <n>               port of the WineDbg GDB proxy (required)
- --action-dir <dir>       numbered action-N.txt files and finish.txt, with optional `when` lines (required)
- --gdb <path>             GDB executable (default gdb)
- --idle-secs <n>          give up after this many seconds without a stop (default 900)
- --notes <file>           input notes copied into run.txt
- --exe-origin <retail-sha256> <how>  when the executable is a dump
- --wineserver <path>      wineserver to run with -k on every exit path

The run directory gets moves.txt, run.txt, progress.txt, gdb.log. The records and the addresses they are read from are
in trace_capture::moves; the checks are in trace_capture::move_checks.
verify prints one PASS or FAIL line per check, one `finding` line per measurement, then PASS or FAIL. Exit 0 on PASS,
1 on FAIL, 2 on error. The scenario is `key value` lines: frames_min, moves_min, jumps_min, denied_jumps_min,
place <x> <y> <z>, and the yes-keys client_cadence, packet_model, queue_model, idle_gap, move_integrity, jump_rule, send_gate.
";

/// A parsed command line.
enum Command {
    /// Print the usage text.
    Help,
    /// Verify a run directory against a scenario file.
    Verify(PathBuf, PathBuf),
    /// Capture a run.
    Capture(Box<Options>),
}

/// Resolves a relative path against the directory the command was started from (pnpm's `INIT_CWD` when set).
fn resolve(path: &OsString) -> PathBuf {
    let path = PathBuf::from(path);
    match std::env::var_os("INIT_CWD") {
        Some(base) if path.is_relative() => PathBuf::from(base).join(path),
        _ => path,
    }
}

/// Parses the `capture` arguments after the command word.
fn parse_capture(mut args: impl Iterator<Item = OsString>) -> Result<Command, String> {
    let game = resolve(&args.next().ok_or("capture needs the game executable")?);
    let out = resolve(&args.next().ok_or("capture needs an output directory")?);
    let mut options = Options {
        game: game
            .canonicalize()
            .map_err(|e| format!("{}: {e}", game.display()))?,
        out,
        port: 0,
        shots: 0,
        gdb: "gdb".into(),
        idle_secs: 900,
        notes: None,
        equip_flag: None,
        equip_script: None,
        equip_effects: Vec::new(),
        action_dir: None,
        exe_origin: None,
        weapon_fallback: None,
        wineserver: None,
        launcher: Vec::new(),
    };
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().ok_or(format!("{name} needs a value"));
        match arg.to_string_lossy().as_ref() {
            "--port" => {
                options.port = value("--port")?
                    .to_string_lossy()
                    .parse()
                    .map_err(|_| "--port is not a number".to_owned())?;
            }
            "--idle-secs" => {
                options.idle_secs = value("--idle-secs")?
                    .to_string_lossy()
                    .parse()
                    .map_err(|_| "--idle-secs is not a number".to_owned())?;
            }
            "--gdb" => options.gdb = value("--gdb")?,
            "--notes" => options.notes = Some(resolve(&value("--notes")?)),
            "--action-dir" => options.action_dir = Some(resolve(&value("--action-dir")?)),
            "--exe-origin" => {
                let retail = value("--exe-origin")?.to_string_lossy().into_owned();
                let how = value("--exe-origin")?.to_string_lossy().into_owned();
                options.exe_origin = Some((retail, how));
            }
            "--wineserver" => options.wineserver = Some(value("--wineserver")?.into()),
            "--" => {
                options.launcher = args.collect();
                break;
            }
            other => return Err(format!("unknown option: {other}")),
        }
    }
    if options.port == 0 {
        return Err("--port is required".into());
    }
    if options.action_dir.is_none() {
        return Err("--action-dir is required".into());
    }
    if options.launcher.is_empty() {
        return Err("give the launcher after `--`".into());
    }
    Ok(Command::Capture(Box::new(options)))
}

/// Parses the arguments after the program name.
fn parse_args(mut args: impl Iterator<Item = OsString>) -> Result<Command, String> {
    let first = args.next().ok_or("no command given")?;
    match first.to_string_lossy().as_ref() {
        "--help" | "-h" => Ok(Command::Help),
        "capture" => parse_capture(args),
        "verify" => {
            let dir = resolve(&args.next().ok_or("verify needs a run directory")?);
            let mut scenario = None;
            while let Some(arg) = args.next() {
                match arg.to_string_lossy().as_ref() {
                    "--scenario" => {
                        scenario = Some(resolve(&args.next().ok_or("--scenario needs a value")?));
                    }
                    other => return Err(format!("unknown option: {other}")),
                }
            }
            let scenario = scenario.ok_or("verify needs --scenario <file>")?;
            Ok(Command::Verify(dir, scenario))
        }
        other => Err(format!("unknown command: {other}")),
    }
}

/// Reads and parses a trace file of the run directory.
fn load(
    dir: &Path,
    name: &str,
) -> Result<Vec<trace_capture::trace::Rec>, Box<dyn std::error::Error>> {
    let path = dir.join(name);
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(parse(&text).map_err(|e| format!("{}: {e}", path.display()))?)
}

/// Runs the tool.
fn run() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let mut out = io::stdout().lock();
    match parse_args(std::env::args_os().skip(1)) {
        Ok(Command::Help) => write!(out, "{HELP}")?,
        Ok(Command::Capture(options)) => {
            let summary = capture_moves(&options)?;
            writeln!(out, "{summary}")?;
        }
        Ok(Command::Verify(dir, scenario)) => {
            let goals = Goals::parse(&std::fs::read_to_string(&scenario)?)?;
            let run = load(&dir, "run.txt")?;
            let rows = parse_rows(&load(&dir, "moves.txt")?)?;
            let report = verify(&rows, &run, &goals);
            write!(out, "{}", report.render())?;
            return Ok(if report.passed() {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            });
        }
        Err(message) => {
            writeln!(io::stderr().lock(), "{message}\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// Reports errors with exit status 2.
fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(error) => {
            let _ = writeln!(io::stderr().lock(), "ERROR: {error}");
            ExitCode::from(2)
        }
    }
}
