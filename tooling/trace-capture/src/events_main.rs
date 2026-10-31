//! `trace-events`: the T-005 capture driver. One batched run of the unmodified game, `events.txt` plus the shots.
//!
//! The frozen `trace-capture` binary (`main.rs`) records shots and verifies runs; this one records the run-wide event
//! stream the T-005 `events` check reads. Verify its output with `trace-capture verify <run> --scenario <file>`.

use std::ffi::OsString;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use trace_capture::capture::Options;
use trace_capture::evcapture::capture_events;

/// Usage text.
const HELP: &str = "\
# trace-events: the T-005 event-stream capture

synopsis:
  trace-events capture <game-exe> <out-dir> --port <n> --action-dir <dir> [options] -- <launcher> [launcher-args...]

options:
- --port <n>               port of the WineDbg GDB proxy (required)
- --action-dir <dir>       numbered action-N.txt files and finish.txt, with optional `when` lines (required)
- --shots <n>              shots the per-shot recorder expects (default 5)
- --gdb <path>             GDB executable (default gdb)
- --idle-secs <n>          give up after this many seconds without a stop (default 900)
- --notes <file>           input notes copied into run.txt
- --exe-origin <retail-sha256> <how>  when the executable is a dump
- --wineserver <path>      wineserver to run with -k on every exit path

The run directory gets events.txt, shot-N.txt, run.txt, progress.txt, gdb.log. See the module docs of
trace_capture::evcapture for the action files and trace_capture::evrec for the records.
";

/// Resolves a relative path against the directory the command was started from (pnpm's `INIT_CWD` when set).
fn resolve(path: &OsString) -> PathBuf {
    let path = PathBuf::from(path);
    match std::env::var_os("INIT_CWD") {
        Some(base) if path.is_relative() => PathBuf::from(base).join(path),
        _ => path,
    }
}

/// Parses the command line; `Ok(None)` for `--help`.
fn parse(mut args: impl Iterator<Item = OsString>) -> Result<Option<Options>, String> {
    let first = args.next().ok_or("no command given")?;
    match first.to_string_lossy().as_ref() {
        "--help" | "-h" => return Ok(None),
        "capture" => {}
        other => return Err(format!("unknown command: {other}")),
    }
    let game = resolve(&args.next().ok_or("capture needs the game executable")?);
    let out = resolve(&args.next().ok_or("capture needs an output directory")?);
    let mut options = Options {
        game: game
            .canonicalize()
            .map_err(|e| format!("{}: {e}", game.display()))?,
        out,
        port: 0,
        shots: 5,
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
            "--shots" => {
                options.shots = value("--shots")?
                    .to_string_lossy()
                    .parse()
                    .map_err(|_| "--shots is not a number".to_owned())?;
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
    Ok(Some(options))
}

/// Runs the tool.
fn run() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let mut out = io::stdout().lock();
    match parse(std::env::args_os().skip(1)) {
        Ok(None) => write!(out, "{HELP}")?,
        Ok(Some(options)) => {
            let summary = capture_events(&options)?;
            writeln!(out, "{summary}")?;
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
