//! Command-line front end of `trace-capture`: `capture` records a run from the original game, `verify` checks one.

use std::ffi::OsString;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use trace_capture::amend::amend_dir;
use trace_capture::capture::{Options, capture, verify_dir};
use trace_capture::scenario::Scenario;

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# trace-capture: golden traces from the original game under Proton (T-042)

synopsis:
  trace-capture capture <game-exe> <out-dir> --port <n> [options] -- <launcher> [launcher-args...]
  trace-capture verify <run-dir> [--scenario <golden-2 | file>] [--scripts <dir>]
  trace-capture amend <src-run-dir> <dst-run-dir> [--scripts <dir>]

capture options:
- --shots <n>              shots to record at least; one must damage a bot (default 3)
- --gdb <path>             GDB executable (default gdb)
- --idle-secs <n>          give up after this many seconds without a breakpoint (default 900)
- --notes <file>           input notes copied into run.txt
- --equip-flag <file>      when this file exists, run --equip-script in the game (heartbeat breakpoint)
- --equip-script <text>    TorqueScript for Con::evaluate (the weapon swap); its writes are listed in run.txt
- --equip-effect <call>@<script:path:line>  one state change of the equip script, repeatable (required with --equip-script)
- --action-dir <dir>       execute numbered action-N.txt files at heartbeat stops
- --exe-origin <retail-sha256> <how>  when the executable is a dump: the retail file it derives from and how
- --weapon-fallback <why>  state why a weapon other than SingleCannon was fired
- --wineserver <path>      wineserver to run with -k on every exit path

The launcher starts the WineDbg GDB proxy, for example umu-run winedbg.exe --gdb --no-start --port <n>; the game
executable and `-mase none` follow its arguments. The run directory gets run.txt, shot-N.txt, gdb.log.
verify prints one PASS or FAIL line per oracle check, one `caveat` line per limit of the evidence it accepts, then
PASS or FAIL. Exit 0 on PASS, 1 on FAIL, 2 on error. --scenario adds a fifth check: the named preset (golden-2) or a
file of `key value` lines (min_flight_ticks, min_pitches, pitch_tolerance, other_target_damage, kill, blocked_coverage,
direct_hit, push_ticks, leaves_area). When the run directory holds events.txt (T-005) a sixth check, `events`, checks it:
record syntax and order, actions linked to run.txt, and the scenario's event keys (bots_min, mounted_at_first_tick,
equip_mounts <ticks>, shots_before_dry_fire, turn_unlocks, refill, locked_trigger_ignored, frames_min, frame_order, tick_order,
event_lifo, projectile_order, image_state_names <script>, image_timeouts <seconds>...); --scripts is the decompiled
script tree the image_state_names key reads (default work/scripts/decompiled); what it measured is printed as `finding` lines.
amend replays <src>/gdb.log against the records in <src> and writes the records an older capture lacked (numeric write
tick, effect, object, ticked, launch from the +0x784 fields, disabled width, muzzleVelocity) into a new <dst>; it only
reads <src>. --scripts is the decompiled script tree used for citations (default work/scripts/decompiled).
Relative paths resolve against the directory the command was started from (pnpm's INIT_CWD when set).
";

/// A parsed command line.
enum Command {
    /// Print the usage text.
    Help,
    /// Verify a run directory, with an optional scenario (a preset name or a file).
    Verify(PathBuf, Option<String>, PathBuf),
    /// Amend a run directory into a new one.
    Amend(PathBuf, PathBuf, PathBuf),
    /// Capture a run.
    Capture(Box<Options>),
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = OsString>) -> Result<Command, String> {
    let mut args = args.peekable();
    let first = args.next().ok_or("no command given")?;
    match first.to_string_lossy().as_ref() {
        "--help" | "-h" => Ok(Command::Help),
        "verify" => {
            let dir = args.next().ok_or("verify needs a run directory")?;
            let mut scenario = None;
            let mut scripts = OsString::from("work/scripts/decompiled");
            while let Some(arg) = args.next() {
                match arg.to_string_lossy().as_ref() {
                    "--scripts" => scripts = args.next().ok_or("--scripts needs a value")?,
                    "--scenario" => {
                        scenario = Some(
                            args.next()
                                .ok_or("--scenario needs a value")?
                                .to_string_lossy()
                                .into_owned(),
                        );
                    }
                    other => return Err(format!("unknown option: {other}")),
                }
            }
            Ok(Command::Verify(resolve(&dir), scenario, resolve(&scripts)))
        }
        "amend" => {
            let src = args.next().ok_or("amend needs a source run directory")?;
            let dst = args.next().ok_or("amend needs a destination directory")?;
            let mut scripts = OsString::from("work/scripts/decompiled");
            while let Some(arg) = args.next() {
                match arg.to_string_lossy().as_ref() {
                    "--scripts" => scripts = args.next().ok_or("--scripts needs a value")?,
                    other => return Err(format!("unknown option: {other}")),
                }
            }
            Ok(Command::Amend(
                resolve(&src),
                resolve(&dst),
                resolve(&scripts),
            ))
        }
        "capture" => parse_capture(args),
        other => Err(format!("unknown command: {other}")),
    }
}

/// Resolves a relative path against the directory the user started the command from: pnpm runs a workspace script in
/// the workspace directory and keeps the invocation directory in `INIT_CWD`.
fn resolve(path: &OsString) -> PathBuf {
    let path = PathBuf::from(path);
    match std::env::var_os("INIT_CWD") {
        Some(base) if path.is_relative() => PathBuf::from(base).join(path),
        _ => path,
    }
}

/// Reads the next value as a number.
fn number<T: std::str::FromStr>(
    value: &mut impl FnMut(&str) -> Result<OsString, String>,
    name: &str,
) -> Result<T, String> {
    value(name)?
        .to_string_lossy()
        .parse()
        .map_err(|_| format!("{name} is not a number"))
}

/// Reads the next value as text.
fn text(
    value: &mut impl FnMut(&str) -> Result<OsString, String>,
    name: &str,
) -> Result<String, String> {
    value(name).map(|v| v.to_string_lossy().into_owned())
}

/// Parses the `capture` arguments.
fn parse_capture(mut args: impl Iterator<Item = OsString>) -> Result<Command, String> {
    let game = resolve(&args.next().ok_or("capture needs the game executable")?);
    let out = resolve(&args.next().ok_or("capture needs an output directory")?);
    let mut options = Options {
        game: game
            .canonicalize()
            .map_err(|e| format!("{}: {e}", game.display()))?,
        out,
        port: 0,
        shots: 3,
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
            "--port" => options.port = number(&mut value, "--port")?,
            "--shots" => options.shots = number(&mut value, "--shots")?,
            "--idle-secs" => options.idle_secs = number(&mut value, "--idle-secs")?,
            "--gdb" => options.gdb = value("--gdb")?,
            "--notes" => options.notes = Some(resolve(&value("--notes")?)),
            "--equip-flag" => options.equip_flag = Some(resolve(&value("--equip-flag")?)),
            "--equip-script" => options.equip_script = Some(text(&mut value, "--equip-script")?),
            "--action-dir" => options.action_dir = Some(resolve(&value("--action-dir")?)),
            "--equip-effect" => options
                .equip_effects
                .push(text(&mut value, "--equip-effect")?),
            "--exe-origin" => {
                let retail = text(&mut value, "--exe-origin")?;
                let how = text(&mut value, "--exe-origin")?;
                options.exe_origin = Some((retail, how));
            }
            "--weapon-fallback" => {
                options.weapon_fallback = Some(text(&mut value, "--weapon-fallback")?);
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
    if options.launcher.is_empty() {
        return Err("give the launcher after `--`".into());
    }
    Ok(Command::Capture(Box::new(options)))
}

/// Loads a scenario: a preset name, else a file of `key value` lines.
fn load_scenario(name: &str) -> Result<Scenario, Box<dyn std::error::Error>> {
    if let Some(preset) = Scenario::named(name) {
        return Ok(preset);
    }
    let path = resolve(&OsString::from(name));
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("{name}: not a preset (golden-2) and not a readable file: {e}"))?;
    Ok(Scenario::parse(&text)?)
}

/// Runs the tool and returns its exit code, or an error to report.
fn run() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let mut out = io::stdout().lock();
    match parse_args(std::env::args_os().skip(1)) {
        Ok(Command::Help) => write!(out, "{HELP}")?,
        Ok(Command::Verify(dir, scenario, scripts)) => {
            let scenario = scenario.map(|name| load_scenario(&name)).transpose()?;
            let report = verify_dir(&dir, scenario.as_ref(), &scripts)?;
            write!(out, "{}", report.render())?;
            return Ok(if report.passed() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            });
        }
        Ok(Command::Amend(src, dst, scripts)) => {
            writeln!(out, "{}", amend_dir(&src, &dst, &scripts)?)?;
        }
        Ok(Command::Capture(options)) => {
            let report = capture(&options)?;
            write!(out, "{}", report.render())?;
            return Ok(if report.passed() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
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
