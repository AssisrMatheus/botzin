//! Command-line front end of `run-record`: calls the library's parser, computes the key, runs the suite under the
//! record lock. The logic and its tests live in [`run_record::cli`] (T-396).

use std::io::{self, Write};
use std::process::ExitCode;

use run_record::cli::{HELP, Request, RunArgs, parse_args, relaunch_secs, root_of, stats_text};
use run_record::gather::gather;
use run_record::key::compute_key;
use run_record::record::Record;
use run_record::runner::{RunRequest, use_record_else_run};
use run_record::stats::Limit;
use run_record::{Error, LOCK_TIMEOUT_EXIT};

/// Executes the request; `Err` carries a message for stderr.
fn execute(request: Request, out: &mut impl Write) -> Result<ExitCode, String> {
    let (common, run) = match request {
        Request::Help => {
            write!(out, "{HELP}").map_err(|e| e.to_string())?;
            return Ok(ExitCode::SUCCESS);
        }
        Request::Stats {
            common,
            suite,
            prefix,
        } => {
            let text = stats_text(&root_of(&common)?, &suite, prefix.as_deref());
            write!(out, "{text}").map_err(|e| e.to_string())?;
            return Ok(ExitCode::SUCCESS);
        }
        Request::Key(common) => (common, None),
        Request::Run { common, run } => (common, Some(run)),
    };
    let root = root_of(&common)?;
    let limit = run.as_ref().and_then(|r| r.limit(&root));
    execute_run(&common, run, &root, limit.as_ref(), out)
}

/// Prints the key, then runs `run` (when given) under the record lock.
fn execute_run(
    common: &run_record::cli::Common,
    run: Option<RunArgs>,
    root: &std::path::Path,
    limit: Option<&Limit>,
    out: &mut impl Write,
) -> Result<ExitCode, String> {
    let key =
        compute_key(&gather(root, &common.adapter, &common.inputs).map_err(|e| e.to_string())?);
    writeln!(out, "# run-record\n\nkey: {}", key.id()).map_err(|e| e.to_string())?;
    for (name, digest) in &key.parts {
        writeln!(out, "- {name}: {digest}").map_err(|e| e.to_string())?;
    }
    let Some(run) = run else {
        return Ok(ExitCode::SUCCESS);
    };
    if let Some(limit) = limit {
        writeln!(out, "\ntimeout: {}", limit.note()).map_err(|e| e.to_string())?;
    }
    let request = run.request(
        root.join("work").join("runs").join(key.id()),
        key.id(),
        limit,
    );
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
    // T-396: `--timeout auto` is resolved before the relaunch, so the slice's `RuntimeMaxSec` follows the chosen limit.
    // T-308: a suite run is heavy, so it goes into botzin.slice first (Linux, owner exception 2026-11-14).
    if let Ok(Request::Run { common, run }) = &parsed
        && let Ok(root) = root_of(common)
        && let Some(code) =
            run_record::slice::relaunch_if_needed(relaunch_secs(run.limit(&root).as_ref()))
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
