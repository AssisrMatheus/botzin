//! Command-line front end of `portability-scan`: parses arguments, runs the scan, prints one report.
//!
//! All logic lives in the `portability_scan` library so it is unit-tested natively and under WebAssembly.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use botzin_log::logger;
use portability_scan::{Report, apply_known, render, scan_repo};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# portability-scan: find constructs that run on one operating system only (T-025)

synopsis: portability-scan [--root <dir>] [--known <file>] [--limit <n> | --all]

Scans package.json scripts, .husky hooks, root configuration (lint-staged) and the sources of every workspace
under apps/, packages/ and tooling/ for POSIX-only or Linux-only constructs (INV-PLATFORM-005).

- --root <dir>    repository root (default: the nearest parent holding pnpm-workspace.yaml)
- --known <file>  findings a task already owns, one `<path> <kind> <task>` per line
                  (default: <root>/tooling/portability-scan/known-findings.txt when it exists)
- --limit <n>     rows per table (default 100)
- --all           every row

A finding is fixed, answered by `portability-ok: <kind> -- <reason>` in a comment on its line or the line above,
covered (pnpm shell emulator, platform branch) or tracked in the known file. Last line is PASS or FAIL.
Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error. Diagnostics go to stderr through botzin-log.

Example: pnpm --filter @botzin/portability-scan start
";

/// What the command line asked for.
enum Request {
    /// Print the usage text.
    Help,
    /// Run the scan.
    Scan {
        /// Repository root override.
        root: Option<PathBuf>,
        /// Known-findings file override.
        known: Option<PathBuf>,
        /// Rows per table.
        limit: usize,
    },
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = String>) -> Result<Request, String> {
    let (mut root, mut known, mut limit) = (None, None, 100);
    let mut args = args;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => return Ok(Request::Help),
            "--root" => root = Some(args.next().ok_or("--root needs a directory")?.into()),
            "--known" => known = Some(args.next().ok_or("--known needs a file")?.into()),
            "--all" => limit = usize::MAX,
            "--limit" => {
                limit = args
                    .next()
                    .and_then(|value| value.parse().ok())
                    .ok_or("--limit needs a number")?;
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }

    Ok(Request::Scan { root, known, limit })
}

/// Finds the nearest ancestor of `start` that holds `pnpm-workspace.yaml`.
fn find_root(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .find(|dir| dir.join("pnpm-workspace.yaml").is_file())
        .map(Path::to_path_buf)
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();

    let (root, known, limit) = match parse_args(std::env::args().skip(1)) {
        Ok(Request::Help) => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        Ok(Request::Scan { root, known, limit }) => (root, known, limit),
        Err(message) => {
            logger::error(
                "portability-scan",
                "bad arguments",
                &[message.as_str().into()],
            );
            writeln!(io::stderr().lock(), "{message}\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };

    let cwd = std::env::current_dir()?;
    let root = root.map_or_else(
        || find_root(&cwd).unwrap_or_else(|| cwd.clone()),
        |path| cwd.join(path),
    );
    let known = known
        .map(|path| cwd.join(path))
        .or_else(|| {
            Some(
                root.join("tooling")
                    .join("portability-scan")
                    .join("known-findings.txt"),
            )
        })
        .filter(|path| path.is_file());

    logger::info(
        "portability-scan",
        "scanning",
        &[root.display().to_string().into()],
    );
    let mut scan = match scan_repo(&root) {
        Ok(scan) => scan,
        Err(error) => {
            logger::error(
                "portability-scan",
                "scan failed",
                &[error.to_string().into()],
            );
            writeln!(
                out,
                "## Error\n\nwhat: {error}\ninput: {}\nnext: fix the file named above, then run again\n\nFAIL portability-scan: could not scan",
                root.display()
            )?;
            return Ok(ExitCode::from(2));
        }
    };
    let stale = match known {
        Some(path) => apply_known(&mut scan.findings, &std::fs::read_to_string(path)?),
        None => Vec::new(),
    };
    let report = Report { scan, stale };
    write!(out, "{}", render(&report, limit))?;
    Ok(if report.passed() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}

/// Entry point: maps a failure to write the report onto exit code 2.
fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
