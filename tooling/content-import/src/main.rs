//! Command-line front end of `content-import`: parses arguments, runs the importer, prints one report.
//!
//! All logic lives in the `content_import` library so it is unit-tested natively and under WebAssembly.

use std::fmt::Write as _;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use botzin_log::{Value, logger};
use content_import::{Imported, Sources, diff, import, render_facts};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# content-import: build the MVP content pack from the original's files (T-046)

synopsis: content-import <generate|check|facts> [--root <repo>] [--out <file>]

- generate        write the content pack as JSON to --out (default: the committed fixture,
                  packages/game-schema/fixtures/content.mvp.json); run `pnpm format` afterwards
- check           compare the generated pack with the committed fixture; prints every difference
- facts           print where every value was read (script:<path>:<line>, bin:0x<address> or a declared constant)
- --root <repo>   repository root (default: found from the current directory)
- --out <file>    output file of generate; refused outside work/ unless it is the committed fixture

Reads work/scripts/decompiled (the decompiled scripts and every mission of MissionList, including interior-only
missions without a TerrainBlock, T-239) and work/unpacked/botzin.patch.exe.
Last line of output is PASS or FAIL. Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
Diagnostics go to stderr through botzin-log (docs/architecture/logging.md): BOTZIN_LOG=info or =debug shows them.
";

/// The fixture the importer's output must equal, relative to the repository root.
const FIXTURE: &str = "packages/game-schema/fixtures/content.mvp.json";

/// What the command line asked for.
enum Request {
    /// Print the usage text.
    Help,
    /// Run a command.
    Run {
        /// `generate`, `check` or `facts`.
        command: String,
        /// Repository root override.
        root: Option<PathBuf>,
        /// Output file override.
        out: Option<PathBuf>,
    },
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = String>) -> Result<Request, String> {
    let (mut command, mut root, mut out) = (None, None, None);
    let mut args = args;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => return Ok(Request::Help),
            "--root" => root = Some(args.next().ok_or("--root needs a directory")?.into()),
            "--out" => out = Some(args.next().ok_or("--out needs a file")?.into()),
            "generate" | "check" | "facts" if command.is_none() => command = Some(arg),
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    let command = command.ok_or("name a command: generate, check or facts")?;
    Ok(Request::Run { command, root, out })
}

/// The repository root: the nearest ancestor of `start` that holds `pnpm-workspace.yaml`.
fn find_repo_root(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .find(|directory| directory.join("pnpm-workspace.yaml").is_file())
        .map(Path::to_path_buf)
}

/// One line per refused mission, for the head of a report.
fn refused_lines(imported: &Imported) -> String {
    let mut text = String::new();
    for (stem, reason) in &imported.refused {
        let _ = writeln!(text, "refused {stem}: {reason}");
    }
    text
}

/// Runs the importer for `command`, returning the report text and whether it passed.
fn execute(
    command: &str,
    root: &Path,
    out: Option<&Path>,
    imported: &Imported,
) -> Result<(String, bool), String> {
    match command {
        "facts" => Ok((
            format!("{}PASS content-import: facts\n", render_facts(imported)),
            true,
        )),
        "generate" => {
            let target = out.map_or_else(|| root.join(FIXTURE), Path::to_path_buf);
            if target != root.join(FIXTURE) && !target.starts_with(root.join("work")) {
                return Err(format!(
                    "--out must be inside work/ or the committed fixture (spec: docs/specs/release/versions.md#static-release-staging), not {}",
                    target.display()
                ));
            }
            let text = diff::fixture_text(&imported.content).map_err(|e| e.to_string())?;
            fs::write(&target, &text).map_err(|e| format!("writing {}: {e}", target.display()))?;
            Ok((
                format!(
                    "{}PASS content-import: wrote {} bytes to {} from {} values (run `pnpm format`)\n",
                    refused_lines(imported),
                    text.len(),
                    target.display(),
                    imported.facts.len()
                ),
                true,
            ))
        }
        _ => {
            let fixture = root.join(FIXTURE);
            let committed = fs::read_to_string(&fixture)
                .map_err(|e| format!("reading {}: {e}", fixture.display()))?;
            let differences =
                diff::against_fixture(&imported.content, &committed).map_err(|e| e.to_string())?;
            if differences.is_empty() {
                Ok((
                    format!(
                        "{}PASS content-import: output equals {FIXTURE} ({} values read)\n",
                        refused_lines(imported),
                        imported.facts.len()
                    ),
                    true,
                ))
            } else {
                let listed = format!("- {}\n", differences.join("\n- "));
                Ok((
                    format!(
                        "{listed}FAIL content-import: {} differences from {FIXTURE}\n",
                        differences.len()
                    ),
                    false,
                ))
            }
        }
    }
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();
    let (command, root, output) = match parse_args(std::env::args().skip(1)) {
        Ok(Request::Help) => {
            write!(out, "{HELP}")?;
            return Ok(ExitCode::SUCCESS);
        }
        Ok(Request::Run { command, root, out }) => (command, root, out),
        Err(message) => {
            logger::error(
                "content-import",
                "bad arguments",
                &[message.as_str().into()],
            );
            writeln!(io::stderr().lock(), "{message}\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };
    let cwd = std::env::current_dir()?;
    let root = root.map_or_else(
        || find_repo_root(&cwd).unwrap_or_else(|| cwd.clone()),
        |r| cwd.join(r),
    );
    let output = output.map(|path| cwd.join(path));
    let scripts = root.join("work").join("scripts").join("decompiled");
    let exe = root.join("work").join("unpacked").join("botzin.patch.exe");
    logger::info(
        "content-import",
        "reading sources",
        &[Value::Map(vec![
            ("command".to_owned(), command.as_str().into()),
            ("scripts".to_owned(), scripts.display().to_string().into()),
            ("exe".to_owned(), exe.display().to_string().into()),
        ])],
    );
    let result = Sources::load(&scripts, &exe)
        .and_then(|sources| import(&sources))
        .map_err(|e| e.to_string())
        .and_then(|imported| execute(&command, &root, output.as_deref(), &imported));
    match result {
        Ok((report, passed)) => {
            logger::info(
                "content-import",
                if passed { "passed" } else { "failed" },
                &[],
            );
            write!(out, "{report}")?;
            Ok(if passed {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Err(error) => {
            logger::error("content-import", "run failed", &[error.as_str().into()]);
            writeln!(out, "FAIL content-import: {error}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Entry point: maps a failure to write the report onto exit code 2.
fn main() -> ExitCode {
    run().unwrap_or(ExitCode::from(2))
}
