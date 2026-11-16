//! Command-line front end of `run-record`: parses arguments, computes the key, runs the suite under the record lock.

use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use run_record::gather::{gather, repo_root};
use run_record::key::compute_key;
use run_record::record::Record;
use run_record::runner::{RunRequest, use_record_else_run};
use run_record::{Error, LOCK_TIMEOUT_EXIT};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# run-record: run-record keys and \"use the record, else run\" (AGENTS.md Jobs, Speed; T-283)

synopsis:
  run-record key [--root <dir>] [--adapter <name>] [--input <path>]...
  run-record run --suite <name> [--root <dir>] [--adapter <name>] [--input <path>]... [--timing] [--timeout <secs>]
                 [--wait <secs>] [--summary <text>]
                 -- <command> [args]...

- key   prints `key: <short HEAD>-<16 hex>` and the digest of each input, so a changed key shows what changed
- run   holds work/runs/<key>/<suite>.lock; prints `USED` and the valid <suite>.result, or runs the command (stdout and
        stderr teed to <suite>.log) and prints `RAN` and the new <suite>.result; exit code is the recorded one
- --root     repository root (default: git toplevel of the current directory)
- --adapter  the adapter the run uses, e.g. rtx3070 or swiftshader (default: unspecified)
- --input    a work/ input the suite reads (file or directory, relative to the root); repeatable
- --summary  text the summary line contains (the last such line); without it the tool recognises Classic/MVP/restart
             `... summary: ...`, `PASS|FAIL game e2e`, cargo `test result:`, bun `N pass` and `PASS|FAIL ...` lines
- --timing   the suite measures wall-clock time: a record with a non-zero exit is never reused
- --wait     give up waiting for the suite lock after this many seconds (default 1800); exit 4 with a LOCK TIMEOUT line
- --timeout  kill the command after this many seconds; the record is then invalid

A record is invalid, and the run is done again, when the key, the command or its flags differ; the run was killed
(signal or exit 137), timed out or has no summary line in its log; it ended INVALID (exit 3 and an INVALID summary line); or it is a timing suite with a non-zero exit.
The exit code decides pass or fail, never the summary text.
Exit: the recorded exit code (1 when none; 3 is an INVALID run), 4 on a lock timeout, 2 on a usage or I/O error.
";

/// Options shared by both subcommands.
struct Common {
    /// Repository root, when given.
    root: Option<PathBuf>,
    /// The adapter name.
    adapter: String,
    /// The `work/` inputs the suite reads.
    inputs: Vec<PathBuf>,
}

/// What the command line asked for.
enum Request {
    /// Print the usage text.
    Help,
    /// Print the key.
    Key(Common),
    /// Use the record or run.
    Run {
        /// Shared options.
        common: Common,
        /// The suite name.
        suite: String,
        /// Whether the suite is a wall-clock timing suite.
        timing: bool,
        /// Kill the command after this many seconds.
        timeout: Option<u64>,
        /// Give up waiting for the lock after this many seconds.
        wait: u64,
        /// Text the summary line contains.
        summary: Option<String>,
        /// The command, program first.
        command: Vec<String>,
    },
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = String>) -> Result<Request, String> {
    let mut args = args;
    let sub = args.next().ok_or("missing subcommand (key or run)")?;
    if sub == "--help" || sub == "-h" {
        return Ok(Request::Help);
    }
    let mut common = Common {
        root: None,
        adapter: "unspecified".to_owned(),
        inputs: Vec::new(),
    };
    let mut suite = None;
    let mut timing = false;
    let mut timeout = None;
    let mut wait = 1800;
    let mut summary = None;
    let mut command = Vec::new();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => return Ok(Request::Help),
            "--root" => common.root = Some(args.next().ok_or("--root needs a directory")?.into()),
            "--adapter" => common.adapter = args.next().ok_or("--adapter needs a name")?,
            "--input" => common
                .inputs
                .push(args.next().ok_or("--input needs a path")?.into()),
            "--suite" if sub == "run" => suite = Some(args.next().ok_or("--suite needs a name")?),
            "--timing" if sub == "run" => timing = true,
            "--timeout" if sub == "run" => {
                let secs = args.next().ok_or("--timeout needs seconds")?;
                timeout = Some(
                    secs.parse()
                        .map_err(|_| format!("--timeout: not a number: {secs}"))?,
                );
            }
            "--summary" if sub == "run" => {
                summary = Some(args.next().ok_or("--summary needs text")?);
            }
            "--wait" if sub == "run" => {
                let secs = args.next().ok_or("--wait needs seconds")?;
                wait = secs
                    .parse()
                    .map_err(|_| format!("--wait: not a number: {secs}"))?;
            }
            "--" if sub == "run" => {
                command = args.by_ref().collect();
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    match sub.as_str() {
        "key" => Ok(Request::Key(common)),
        "run" => {
            let suite = suite.ok_or("run needs --suite <name>")?;
            if suite.is_empty() || suite.contains(['/', '\\']) {
                return Err(format!("--suite must be a plain name: {suite}"));
            }
            if command.is_empty() {
                return Err("run needs a command after --".to_owned());
            }
            Ok(Request::Run {
                common,
                suite,
                timing,
                timeout,
                wait,
                summary,
                command,
            })
        }
        other => Err(format!("unknown subcommand: {other}")),
    }
}

/// Executes the request; `Err` carries a message for stderr.
fn execute(request: Request, out: &mut impl Write) -> Result<ExitCode, String> {
    let (common, run) = match request {
        Request::Help => {
            write!(out, "{HELP}").map_err(|e| e.to_string())?;
            return Ok(ExitCode::SUCCESS);
        }
        Request::Key(common) => (common, None),
        Request::Run {
            common,
            suite,
            timing,
            timeout,
            wait,
            summary,
            command,
        } => (
            common,
            Some((suite, timing, timeout, wait, summary, command)),
        ),
    };
    let root = match &common.root {
        Some(root) => root.clone(),
        None => repo_root().map_err(|e| e.to_string())?,
    };
    let key =
        compute_key(&gather(&root, &common.adapter, &common.inputs).map_err(|e| e.to_string())?);
    writeln!(out, "# run-record\n\nkey: {}", key.id()).map_err(|e| e.to_string())?;
    for (name, digest) in &key.parts {
        writeln!(out, "- {name}: {digest}").map_err(|e| e.to_string())?;
    }
    let Some((suite, timing, timeout, wait, summary, command)) = run else {
        return Ok(ExitCode::SUCCESS);
    };
    let request = RunRequest {
        dir: root.join("work").join("runs").join(key.id()),
        key: key.id(),
        suite,
        command,
        timing,
        summary,
        lock_wait: Duration::from_secs(wait),
        timeout: timeout.map(Duration::from_secs),
    };
    writeln!(
        out,
        "\n## log follows (also in {})\n",
        request.dir.join(format!("{}.log", request.suite)).display()
    )
    .map_err(|e| e.to_string())?;
    out.flush().map_err(|e| e.to_string())?;
    let outcome = match use_record_else_run(&request, Box::new(io::stdout())) {
        Ok(outcome) => outcome,
        Err(error @ Error::LockTimeout { .. }) => {
            writeln!(out, "{error}").map_err(|e| e.to_string())?;
            return Ok(ExitCode::from(LOCK_TIMEOUT_EXIT));
        }
        Err(error) => return Err(error.to_string()),
    };
    report(
        out,
        &request,
        &outcome.record,
        outcome.used,
        outcome.rejected.map(|r| r.to_string()),
    )
    .map_err(|e| e.to_string())?;
    let code = outcome.record.exit_code.unwrap_or(1);
    Ok(ExitCode::from(
        u8::try_from(code.clamp(0, 255)).unwrap_or(1),
    ))
}

/// Prints the verdict line and the record.
fn report(
    out: &mut impl Write,
    request: &RunRequest,
    record: &Record,
    used: bool,
    rejected: Option<String>,
) -> io::Result<()> {
    let result = request.dir.join(format!("{}.result", request.suite));
    if used {
        writeln!(out, "USED record {}", result.display())?;
    } else {
        if let Some(reason) = rejected {
            writeln!(out, "INVALID previous record: {reason}")?;
        }
        writeln!(out, "RAN, wrote {}", result.display())?;
    }
    write!(out, "\n{}", record.render())
}

/// Program entry point.
fn main() -> ExitCode {
    let mut out = io::stdout();
    let parsed = parse_args(std::env::args().skip(1));
    // T-308: a suite run is heavy, so it goes into botzin.slice first (Linux, owner exception 2026-11-14).
    if let Ok(Request::Run { timeout, .. }) = &parsed
        && let Some(code) = run_record::slice::relaunch_if_needed(*timeout)
    {
        return ExitCode::from(u8::try_from(code.clamp(0, 255)).unwrap_or(1));
    }
    let result = parsed.and_then(|request| execute(request, &mut out));
    match result {
        Ok(code) => code,
        Err(message) => {
            let _ = writeln!(
                io::stderr(),
                "run-record: {message}\n\nrun-record --help for usage"
            );
            ExitCode::from(2)
        }
    }
}
