//! Command-line front end of `cite-check`: parses arguments, runs the check, prints one report.
//!
//! All logic lives in the `cite_check` library so it is unit-tested natively and under WebAssembly.

use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use botzin_log::{Value, logger};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# cite-check: verify `script:` citations in docs/research (T-035)

synopsis: cite-check [--docs <dir>] [--scripts <dir>]

- --docs <dir>     markdown notes to scan, non-recursive (default: <repo>/docs/research)
- --scripts <dir>  root the citation paths are relative to (default: <repo>/work/scripts/decompiled)

Citation: script:<path>:<line> \"<token>\" ; the token ends at the first unescaped quote and may contain \\\"
Last line of output is PASS or FAIL. Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
Diagnostics go to stderr through botzin-log (docs/architecture/logging.md): BOTZIN_LOG=info or =debug shows them.
";

/// What the command line asked for.
enum Request {
    /// Print the usage text.
    Help,
    /// Run the check with optional directory overrides.
    Check {
        /// Directory of notes to scan, when given.
        docs: Option<PathBuf>,
        /// Citation root, when given.
        scripts: Option<PathBuf>,
    },
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = String>) -> Result<Request, String> {
    let mut docs = None;
    let mut scripts = None;
    let mut args = args;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => return Ok(Request::Help),
            "--docs" => docs = Some(args.next().ok_or("--docs needs a directory")?.into()),
            "--scripts" => scripts = Some(args.next().ok_or("--scripts needs a directory")?.into()),
            other => return Err(format!("unknown argument: {other}")),
        }
    }

    Ok(Request::Check { docs, scripts })
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();

    let (docs, scripts) = match parse_args(std::env::args().skip(1)) {
        Ok(Request::Help) => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        Ok(Request::Check { docs, scripts }) => (docs, scripts),
        Err(message) => {
            logger::error("cite-check", "bad arguments", &[message.as_str().into()]);
            writeln!(io::stderr().lock(), "{message}\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };

    let cwd = std::env::current_dir()?;
    let root = cite_check::find_repo_root(&cwd).unwrap_or_else(|| cwd.clone());
    let docs = docs.map_or_else(|| root.join("docs").join("research"), |path| cwd.join(path));
    let scripts = scripts.map_or_else(
        || root.join("work").join("scripts").join("decompiled"),
        |path| cwd.join(path),
    );

    logger::info(
        "cite-check",
        "checking citations",
        &[Value::Map(vec![
            ("docs".to_owned(), docs.display().to_string().into()),
            ("scripts".to_owned(), scripts.display().to_string().into()),
        ])],
    );
    match cite_check::run(&docs, &scripts, &root) {
        Ok(report) => {
            logger::info(
                "cite-check",
                if report.passed() { "passed" } else { "failed" },
                &[],
            );
            write!(out, "{}", report.render())?;
            Ok(if report.passed() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Err(error) => {
            logger::error("cite-check", "run failed", &[error.to_string().into()]);
            writeln!(out, "FAIL cite-check: {error}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Entry point: maps a failure to write the report onto exit code 2.
fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
