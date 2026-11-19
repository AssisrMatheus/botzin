//! The command line of `botzin-validate`: `check` re-simulates one replay and prints the verdict, `bench` times it.
//!
//! The documents directory holds what [`crate::docs`] describes: `manifest.json`, `content.json`, `terrain.ter`
//! and `shapes.blob`. The sim directory holds shipped sim modules named by their hash, `<sha256>.wasm`; the one a
//! replay names is loaded and its bytes are hashed again. Released sims are loaded from their release folder;
//! the release name and module digest come from its release.json.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use botzin_log::logger;

use crate::docs::{Documents, Manifest};
use crate::engine::NativeEngine;
use crate::host::{WasmEngine, WasmModule};
use crate::releases::Release;
use crate::replay::decode_replay;
use crate::validate::validate_with_releases;
use crate::verdict::{Reason, Verdict};

/// Usage text for `--help` and after an argument error.
pub const HELP: &str = "\
# botzin-validate: re-simulate a ranked replay headless (T-135, ADR 0020)

synopsis:
  botzin-validate check <replay> --docs <dir> --sim-dir <dir>   run the shipped sim .wasm named by the replay
  botzin-validate check <replay> --docs <dir> --native          run the linked sim (build id taken from the replay)
  botzin-validate bench <replay> --docs <dir> (--sim-dir <dir> | --native) [--runs <n>]   time the re-simulation

<dir> for --docs holds manifest.json, content.json, terrain.ter, shapes.blob (derived data only; see
`sim-derive`). <dir> for --sim-dir holds <sha256>.wasm files for dev, and release folders
containing release.json and botzin_sim.wasm for released replays.
Last line: PASS (valid) or FAIL (invalid, with the tick and reason). Exit code 0 valid, 1 invalid, 2 usage or I/O.
";

/// The inputs both commands share.
struct Job {
    /// The replay bytes.
    replay: Vec<u8>,
    /// The manifest.
    manifest: Manifest,
    /// The content pack.
    content: Vec<u8>,
    /// The derived terrain.
    terrain: Vec<u8>,
    /// The derived shapes.
    shapes: Vec<u8>,
    /// The sim `.wasm` the replay names, compiled, or `None` for the linked sim.
    sim: Option<WasmModule>,
    /// The build id the replay names.
    build: String,
    /// Release documents held under the sim directory.
    releases: Vec<Release>,
    /// Selected release index.
    selected: Option<usize>,
}

/// Reads a file, naming it in the error.
fn read(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|error| format!("{}: {error}", path.display()))
}

/// The options of one command.
struct Options {
    /// The replay file.
    replay: PathBuf,
    /// The documents directory.
    docs: PathBuf,
    /// The sim directory, or `None` for `--native`.
    sim_dir: Option<PathBuf>,
    /// Repetitions for `bench`.
    runs: usize,
}

/// Parses `<replay> --docs <dir> (--sim-dir <dir> | --native) [--runs <n>]`.
fn options(args: &[&str], cwd: &Path) -> Option<Options> {
    let (replay, mut rest) = args.split_first()?;
    let mut docs = None;
    let mut sim_dir = None;
    let mut native = false;
    let mut runs = 5;

    while let Some((flag, tail)) = rest.split_first() {
        rest = tail;
        match *flag {
            "--native" => native = true,
            "--docs" | "--sim-dir" | "--runs" => {
                let (value, tail) = rest.split_first()?;

                rest = tail;
                match *flag {
                    "--docs" => docs = Some(cwd.join(value)),
                    "--sim-dir" => sim_dir = Some(cwd.join(value)),
                    _ => runs = value.parse().ok()?,
                }
            }
            _ => return None,
        }
    }
    (native != sim_dir.is_some()).then_some(Options {
        replay: cwd.join(replay),
        docs: docs?,
        sim_dir,
        runs,
    })
}

/// Loads everything a run needs.
// spec: docs/specs/release/versions.md#carrying-the-versions
fn load(options: &Options) -> Result<Job, String> {
    let replay = read(&options.replay)?;
    let header = decode_replay(&replay).map_err(|part| format!("not a replay: {part}"))?;
    let manifest = Manifest::parse(&read(&options.docs.join("manifest.json"))?)?;
    let mut releases = Vec::new();
    let mut release_paths = Vec::new();
    if header.versions.sim_release != "dev"
        && let Some(dir) = &options.sim_dir
    {
        for entry in fs::read_dir(dir).map_err(|error| error.to_string())? {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path().join("release.json");
            if path.is_file() {
                releases.push(Release::parse(&read(&path)?)?);
                release_paths.push(entry.path());
            }
        }
    }
    let selected = releases
        .iter()
        .position(|release| release.sim == header.versions.sim_release);
    let sim = match &options.sim_dir {
        Some(_) if header.versions.sim_release != "dev" && selected.is_none() => None,
        Some(dir) => {
            let path = selected
                .and_then(|index| release_paths.get(index))
                .map_or_else(
                    || dir.join(format!("{}.wasm", header.sim_build)),
                    |path| path.join("botzin_sim.wasm"),
                );
            Some(WasmModule::compile(&read(&path)?)?)
        }
        None => None,
    };

    Ok(Job {
        content: read(&options.docs.join("content.json"))?,
        terrain: read(&options.docs.join("terrain.ter"))?,
        shapes: read(&options.docs.join("shapes.blob"))?,
        manifest,
        replay,
        sim,
        build: header.sim_build,
        releases,
        selected,
    })
}

/// One re-simulation of the job on a fresh engine.
fn run_once(job: &Job) -> Result<Verdict, String> {
    let docs = Documents {
        content: &job.content,
        terrain: &job.terrain,
        shapes: &job.shapes,
    };

    if let Some(module) = &job.sim {
        let mut engine = WasmEngine::instantiate(module)?;

        Ok(validate_with_releases(
            &mut engine,
            &job.manifest,
            &docs,
            &job.replay,
            &job.releases,
            job.selected.and_then(|index| job.releases.get(index)),
        ))
    } else {
        let mut engine = NativeEngine::new(&job.build);

        Ok(validate_with_releases(
            &mut engine,
            &job.manifest,
            &docs,
            &job.replay,
            &job.releases,
            job.selected.and_then(|index| job.releases.get(index)),
        ))
    }
}

/// `check`: the verdict, then PASS or FAIL.
fn check(options: &Options, out: &mut impl Write) -> io::Result<ExitCode> {
    let job = match load(options) {
        Ok(job) => job,
        Err(message) => return fail_io(&message, out),
    };
    let started = Instant::now();
    let verdict = match run_once(&job) {
        Ok(verdict) => verdict,
        Err(message) => return fail_io(&message, out),
    };
    let elapsed = started.elapsed();

    logger::info(
        "botzin-validate",
        "verdict",
        &[verdict.to_string().as_str().into()],
    );
    writeln!(out, "# botzin-validate check: {}", options.replay.display())?;
    writeln!(out)?;
    writeln!(out, "engine: {}", engine_name(&job))?;
    writeln!(out, "sim build: {}", job.build)?;
    writeln!(
        out,
        "elapsed: {:.3} s (including module load)",
        elapsed.as_secs_f64()
    )?;
    writeln!(out, "verdict: {verdict}")?;
    match verdict {
        Verdict::Valid(_) => {
            writeln!(out, "PASS botzin-validate: {verdict}")?;
            Ok(ExitCode::SUCCESS)
        }
        Verdict::Invalid { .. } => {
            writeln!(out, "FAIL botzin-validate: {verdict}")?;
            Ok(ExitCode::from(1))
        }
    }
}

/// `bench`: median of `runs` timed re-simulations, as a multiple of the match's real time.
fn bench(options: &Options, out: &mut impl Write) -> io::Result<ExitCode> {
    let job = match load(options) {
        Ok(job) => job,
        Err(message) => return fail_io(&message, out),
    };
    let mut seconds = Vec::new();
    let mut last = None;

    for _ in 0..options.runs.max(1) {
        // The module is compiled once at load; every run instantiates it and loads the documents, as a validation
        // does.
        let started = Instant::now();

        match run_once(&job) {
            Ok(verdict) => last = Some(verdict),
            Err(message) => return fail_io(&message, out),
        }
        seconds.push(started.elapsed().as_secs_f64());
    }
    seconds.sort_by(f64::total_cmp);
    let median = seconds
        .get(seconds.len() / 2)
        .copied()
        .unwrap_or(f64::INFINITY);
    let Some(Verdict::Valid(outcome)) = last else {
        let verdict = last.map_or_else(String::new, |verdict| verdict.to_string());

        writeln!(
            out,
            "FAIL botzin-validate bench: not a valid replay ({verdict})"
        )?;
        return Ok(ExitCode::from(1));
    };
    let tick_ms = decode_replay(&job.replay).map_or(0, |replay| replay.tick_ms);
    let match_seconds = f64::from(outcome.ticks) * f64::from(tick_ms) / 1000.0;

    writeln!(out, "# botzin-validate bench: {}", options.replay.display())?;
    writeln!(out)?;
    writeln!(out, "engine: {}", engine_name(&job))?;
    writeln!(
        out,
        "ticks: {} ({match_seconds:.1} s of play at {tick_ms} ms per tick)",
        outcome.ticks
    )?;
    writeln!(
        out,
        "runs: {} (seconds, sorted): {}",
        seconds.len(),
        seconds
            .iter()
            .map(|s| format!("{s:.3}"))
            .collect::<Vec<_>>()
            .join(", ")
    )?;
    writeln!(
        out,
        "PASS botzin-validate bench: median {median:.3} s for {match_seconds:.1} s of play = {:.0}x real time ({:.1} us per tick)",
        match_seconds / median,
        median * 1e6 / f64::from(outcome.ticks.max(1))
    )?;
    Ok(ExitCode::SUCCESS)
}

/// The engine's name for reports.
fn engine_name(job: &Job) -> &'static str {
    if job.sim.is_some() {
        "wasmtime over the shipped sim .wasm (named and re-hashed by the replay's build id)"
    } else {
        "linked sim (native)"
    }
}

/// Reports an I/O or load failure; exit code 2.
fn fail_io(message: &str, out: &mut impl Write) -> io::Result<ExitCode> {
    writeln!(out, "## Error\n\n{message}\n\nCheck the paths; see --help.")?;
    writeln!(out, "FAIL botzin-validate: {message}")?;
    Ok(ExitCode::from(2))
}

/// Runs the command line `args` (without the program name) from `cwd`, writing the report to `out`.
///
/// # Errors
///
/// An error writing the report.
pub fn run(args: &[String], cwd: &Path, out: &mut impl Write) -> io::Result<ExitCode> {
    let words: Vec<&str> = args.iter().map(String::as_str).collect();

    match words.as_slice() {
        ["--help" | "-h"] => {
            write!(out, "{HELP}")?;
            Ok(ExitCode::SUCCESS)
        }
        [command @ ("check" | "bench"), rest @ ..] => match options(rest, cwd) {
            Some(parsed) if *command == "check" => check(&parsed, out),
            Some(parsed) => bench(&parsed, out),
            None => {
                writeln!(out, "bad arguments\n\n{HELP}")?;
                Ok(ExitCode::from(2))
            }
        },
        _ => {
            writeln!(out, "bad arguments\n\n{HELP}")?;
            Ok(ExitCode::from(2))
        }
    }
}

/// The reason a verdict names, for tests that match on it.
#[must_use]
pub const fn reason_of(verdict: &Verdict) -> Option<&Reason> {
    match verdict {
        Verdict::Invalid { reason, .. } => Some(reason),
        Verdict::Valid(_) => None,
    }
}
