//! The command line of `run-record`: argument parsing and the planning of a run, kept in the library so `cargo test`
//! covers it (the binary is not compiled for tests; T-396).

use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::gather::repo_root;
use crate::runner::RunRequest;
use crate::stats::{
    DEFAULT_FALLBACK_SECS, Limit, TimeoutSpec, auto_limit, collect, parse_timeout, render_stats,
    substitute_timeout, summarize, with_prefix,
};

/// Usage text printed for `--help` and after an argument error.
pub const HELP: &str = "\
# run-record: run-record keys and \"use the record, else run\" (AGENTS.md Jobs, Speed; T-283)

synopsis:
  run-record key [--root <dir>] [--adapter <name>] [--input <path>]...
  run-record run --suite <name> [--root <dir>] [--adapter <name>] [--input <path>]... [--timing]
                 [--timeout <secs>|auto[:<factor>]] [--timeout-fallback <secs>] [--command-prefix <text>]
                 [--wait <secs>] [--summary <text>]
                 -- <command> [args]...
  run-record stats --suite <name> [--root <dir>] [--command-prefix <text>]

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
- --timeout  kill the command after this many seconds; the record is then invalid. `auto[:<factor>]` (T-396) uses the
             p99 (nearest rank) of the passing runs (exit 0) of this suite in work/runs/*/<suite>.result, any key,
             times the factor (default 3), never below 30 s. Samples: the runs whose command starts with
             --command-prefix (when given), else the runs with exactly this command, needing at least 5; never other
             commands of the suite. With fewer, --timeout-fallback seconds (default 1800). The chosen limit and its derivation are printed and written
             to the `limit:` line of <suite>.result
- {timeout}  a command argument exactly `{timeout}` is replaced by the chosen limit in seconds (the record keeps the
             `{timeout}` form, so a changed limit never makes a record look like another command); needs --timeout.
             The command is given the limit, run-record's own kill (and RuntimeMaxSec) comes 30 s later, so the command
             can stop itself first. A run that exits 124 or whose summary contains `TIMED OUT` is recorded as timed out
- stats      prints count, min, p1, p50, mean, p90, p99 and max (seconds) of the passing runs of --suite, any key;
             --command-prefix keeps the runs whose command line starts with the text

A record is invalid, and the run is done again, when the key, the command or its flags differ; the run was killed
(signal or exit 137), timed out or has no summary line in its log; it ended INVALID (exit 3 and an INVALID summary line); or it is a timing suite with a non-zero exit.
The exit code decides pass or fail, never the summary text.
Exit: the recorded exit code (1 when none; 3 is an INVALID run), 4 on a lock timeout, 2 on a usage or I/O error.
";

/// Options shared by both subcommands.
#[derive(Clone, Debug)]
pub struct Common {
    /// Repository root, when given.
    pub root: Option<PathBuf>,
    /// The adapter name.
    pub adapter: String,
    /// The `work/` inputs the suite reads.
    pub inputs: Vec<PathBuf>,
}

/// The options of a `run`.
#[derive(Clone, Debug)]
pub struct RunArgs {
    /// The suite name.
    pub suite: String,
    /// Whether the suite is a wall-clock timing suite.
    pub timing: bool,
    /// Kill the command after this many seconds, or derive the limit (T-396).
    pub timeout: Option<TimeoutSpec>,
    /// The limit when `auto` has too few samples (T-396).
    pub fallback: u64,
    /// Command-line prefix selecting the samples for `auto` and `stats` (T-396).
    pub prefix: Option<String>,
    /// Give up waiting for the lock after this many seconds.
    pub wait: u64,
    /// Text the summary line contains.
    pub summary: Option<String>,
    /// The command, program first, with `{timeout}` unsubstituted.
    pub command: Vec<String>,
}

impl RunArgs {
    /// The time limit for this run: a fixed `--timeout`, or `auto` from the recorded runs under `root` (T-396).
    ///
    /// When the command has a `{timeout}` argument the limit carries a grace: the command is given the limit itself
    /// and run-record's own kill waits longer, so the command can stop its servers and browsers and exit 124 first.
    #[must_use]
    pub fn limit(&self, root: &Path) -> Option<Limit> {
        let has_template = self.command.iter().any(|a| a == "{timeout}");
        let limit = self.timeout.map(|spec| match spec {
            TimeoutSpec::Secs(secs) => Limit::fixed(secs),
            TimeoutSpec::Auto(factor_millis) => auto_limit(
                &collect(root, &self.suite),
                &self.command,
                self.prefix.as_deref(),
                factor_millis,
                self.fallback,
            ),
        });
        limit.map(|l| if has_template { l.with_grace() } else { l })
    }

    /// The request for [`crate::runner::use_record_else_run`]: the command that runs has `{timeout}` replaced by the
    /// limit, the recorded and compared command keeps the template, and run-record's kill is `limit.kill_secs()`.
    #[must_use]
    pub fn request(&self, dir: PathBuf, key: String, limit: Option<&Limit>) -> RunRequest {
        let exec_command = limit.and_then(|l| {
            self.command
                .iter()
                .any(|a| a == "{timeout}")
                .then(|| substitute_timeout(&self.command, l.secs))
        });
        RunRequest {
            dir,
            key,
            suite: self.suite.clone(),
            command: self.command.clone(),
            timing: self.timing,
            summary: self.summary.clone(),
            lock_wait: Duration::from_secs(self.wait),
            timeout: limit.map(|l| Duration::from_secs(l.kill_secs())),
            limit_note: limit.map(Limit::note),
            exec_command,
        }
    }
}

/// The limit the slice relaunch passes to `systemd-run` as the base of `RuntimeMaxSec`: run-record's own kill time.
#[must_use]
pub fn relaunch_secs(limit: Option<&Limit>) -> Option<u64> {
    limit.map(Limit::kill_secs)
}

/// The text `stats` prints for `suite` under `root`, keeping only runs whose command starts with `prefix` (T-396).
#[must_use]
pub fn stats_text(root: &Path, suite: &str, prefix: Option<&str>) -> String {
    let mut samples = collect(root, suite);
    if let Some(prefix) = prefix {
        samples = with_prefix(&samples, prefix);
    }
    render_stats(suite, prefix, summarize(&samples).as_ref())
}

/// The repository root of `common`: `--root`, else the git toplevel.
///
/// # Errors
///
/// Returns the message of the failing `git` call.
pub fn root_of(common: &Common) -> Result<PathBuf, String> {
    match &common.root {
        Some(root) => Ok(root.clone()),
        None => repo_root().map_err(|e| e.to_string()),
    }
}

/// What the command line asked for.
#[derive(Clone, Debug)]
pub enum Request {
    /// Print the usage text.
    Help,
    /// Print the key.
    Key(Common),
    /// Use the record or run.
    Run {
        /// Shared options.
        common: Common,
        /// The run's own options.
        run: RunArgs,
    },
    /// Print the duration statistics of a suite (T-396).
    Stats {
        /// Shared options.
        common: Common,
        /// The suite name.
        suite: String,
        /// Command-line prefix filter.
        prefix: Option<String>,
    },
}

/// Parses the arguments after the program name.
///
/// # Errors
///
/// Returns the message to print: a missing or unknown argument, a bad number, or a `{timeout}` argument without `--timeout`.
pub fn parse_args(args: impl Iterator<Item = String>) -> Result<Request, String> {
    let mut args = args;
    let sub = args
        .next()
        .ok_or("missing subcommand (key, run or stats)")?;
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
    let mut fallback = DEFAULT_FALLBACK_SECS;
    let mut prefix = None;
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
            "--suite" if sub == "run" || sub == "stats" => {
                suite = Some(args.next().ok_or("--suite needs a name")?);
            }
            "--timing" if sub == "run" => timing = true,
            "--timeout" if sub == "run" => {
                let secs = args.next().ok_or("--timeout needs seconds")?;
                timeout = Some(parse_timeout(&secs)?);
            }
            "--timeout-fallback" if sub == "run" => {
                let secs = args.next().ok_or("--timeout-fallback needs seconds")?;
                fallback = secs
                    .parse()
                    .map_err(|_| format!("--timeout-fallback: not a number: {secs}"))?;
            }
            "--command-prefix" if sub == "run" || sub == "stats" => {
                prefix = Some(args.next().ok_or("--command-prefix needs text")?);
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
        "stats" => Ok(Request::Stats {
            common,
            suite: plain_suite(suite)?,
            prefix,
        }),
        "run" => {
            let suite = plain_suite(suite)?;
            if command.is_empty() {
                return Err("run needs a command after --".to_owned());
            }
            if command.iter().any(|a| a == "{timeout}") && timeout.is_none() {
                return Err("a {timeout} argument needs --timeout".to_owned());
            }
            Ok(Request::Run {
                common,
                run: RunArgs {
                    suite,
                    timing,
                    timeout,
                    fallback,
                    prefix,
                    wait,
                    summary,
                    command,
                },
            })
        }
        other => Err(format!("unknown subcommand: {other}")),
    }
}

/// The suite name of `--suite`, which must be a plain file stem.
fn plain_suite(suite: Option<String>) -> Result<String, String> {
    let suite = suite.ok_or("--suite <name> is required")?;
    if suite.is_empty() || suite.contains(['/', '\\']) {
        return Err(format!("--suite must be a plain name: {suite}"));
    }
    Ok(suite)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{Request, RunArgs, parse_args, relaunch_secs, stats_text};
    use crate::record::{Record, Status, iso_utc};
    use crate::stats::TimeoutSpec;
    use crate::testutil::Scratch;

    /// Parses `args` (after the program name), expecting a `run`.
    fn run(args: &[&str]) -> Result<RunArgs, String> {
        match parse_args(args.iter().map(|a| (*a).to_owned()))? {
            Request::Run { run, .. } => Ok(run),
            other => Err(format!("not a run: {other:?}")),
        }
    }

    /// Writes a passing record of `secs` seconds for `command` under `key`.
    fn passing(dir: &Scratch, key: &str, command: &[&str], secs: u64) {
        let record = Record {
            key: key.into(),
            suite: "s".into(),
            summary: Some("PASS x".into()),
            command: command.iter().map(|c| (*c).to_owned()).collect(),
            exit_code: Some(0),
            status: Status::Exited,
            timing: false,
            started: iso_utc(1_700_000_000),
            ended: iso_utc(1_700_000_000 + secs),
            limit: None,
        };
        dir.write(
            &format!("work/runs/{key}/s.result"),
            record.render().as_bytes(),
        );
    }

    /// Five passing runs of `bun e2e {timeout}`, 20 s each.
    fn five_runs() -> Scratch {
        let dir = Scratch::new();
        for i in 0..5 {
            passing(&dir, &format!("k{i}"), &["bun", "e2e", "{timeout}"], 20);
        }
        dir
    }

    /// Defaults and the options added by T-396 reach the parsed run.
    #[test]
    fn parses_timeout_options() {
        let plain = run(&["run", "--suite", "s", "--", "x"]).expect("parses");
        assert_eq!(
            (plain.timeout, plain.fallback, plain.prefix),
            (None, 1800, None)
        );
        let auto = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "auto:2",
            "--timeout-fallback",
            "45",
            "--command-prefix",
            "bun",
            "--",
            "x",
        ])
        .expect("parses");
        assert_eq!(auto.timeout, Some(TimeoutSpec::Auto(2_000)));
        assert_eq!(auto.fallback, 45);
        assert_eq!(auto.prefix.as_deref(), Some("bun"));
        let fixed = run(&["run", "--suite", "s", "--timeout", "90", "--", "x"]).expect("parses");
        assert_eq!(fixed.timeout, Some(TimeoutSpec::Secs(90)));
        assert!(run(&["run", "--suite", "s", "--timeout-fallback", "x", "--", "x"]).is_err());
    }

    /// `stats` accepts `--suite` and `--command-prefix`.
    #[test]
    fn stats_parses_prefix() {
        let parsed = parse_args(
            ["stats", "--suite", "s", "--command-prefix", "bun"]
                .into_iter()
                .map(String::from),
        );
        match parsed {
            Ok(Request::Stats { suite, prefix, .. }) => {
                assert_eq!((suite.as_str(), prefix.as_deref()), ("s", Some("bun")));
            }
            other => panic!("{other:?}"),
        }
        assert!(parse_args(["stats", "--timeout", "5"].into_iter().map(String::from)).is_err());
    }

    /// A `{timeout}` argument needs `--timeout`, and only an exact argument counts.
    #[test]
    fn template_needs_timeout() {
        assert!(run(&["run", "--suite", "s", "--", "x", "{timeout}"]).is_err());
        assert!(
            run(&[
                "run",
                "--suite",
                "s",
                "--timeout",
                "5",
                "--",
                "x",
                "{timeout}"
            ])
            .is_ok()
        );
        assert!(run(&["run", "--suite", "s", "--", "x", "a{timeout}"]).is_ok());
    }

    /// A fixed limit has no grace without `{timeout}`, and 30 s of grace with it; the command gets the limit and
    /// run-record kills at limit + grace.
    #[test]
    fn fixed_limit_and_grace() {
        let dir = Scratch::new();
        let plain =
            run(&["run", "--suite", "s", "--timeout", "90", "--", "x", "y"]).expect("parses");
        let limit = plain.limit(dir.path()).expect("limit");
        assert_eq!((limit.secs, limit.kill_secs()), (90, 90));
        let request = plain.request(dir.path().join("d"), "k".into(), Some(&limit));
        assert_eq!(request.timeout, Some(Duration::from_secs(90)));
        assert_eq!(request.exec_command, None);

        let templ = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "90",
            "--",
            "x",
            "{timeout}",
        ])
        .expect("parses");
        let limit = templ.limit(dir.path()).expect("limit");
        assert_eq!((limit.secs, limit.kill_secs()), (90, 120));
        let request = templ.request(dir.path().join("d"), "k".into(), Some(&limit));
        assert_eq!(request.timeout, Some(Duration::from_secs(120)));
        assert_eq!(
            request.exec_command,
            Some(vec!["x".to_owned(), "90".to_owned()])
        );
        assert_eq!(request.command, ["x", "{timeout}"]);
        assert!(
            request
                .limit_note
                .as_deref()
                .is_some_and(|n| n.starts_with("90 s"))
        );
        assert_eq!(relaunch_secs(Some(&limit)), Some(120));
        assert_eq!(relaunch_secs(None), None);

        let none = run(&["run", "--suite", "s", "--", "x"]).expect("parses");
        assert_eq!(none.limit(dir.path()), None);
        let request = none.request(dir.path().join("d"), "k".into(), None);
        assert_eq!((request.timeout, request.limit_note), (None, None));
    }

    /// `auto` reads the recorded runs of the exact command; the grace applies with `{timeout}`.
    #[test]
    fn auto_limit_from_records() {
        let dir = five_runs();
        let args = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "auto:2",
            "--",
            "bun",
            "e2e",
            "{timeout}",
        ])
        .expect("parses");
        let limit = args.limit(dir.path()).expect("limit");
        // p99 20 s x 2 = 40 s; the command gets 40, run-record kills at 70.
        assert_eq!((limit.secs, limit.kill_secs()), (40, 70));
        let request = args.request(dir.path().join("d"), "k".into(), Some(&limit));
        assert_eq!(
            request.exec_command,
            Some(["bun", "e2e", "40"].map(String::from).to_vec())
        );
        // Default factor 3.
        let args = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "auto",
            "--",
            "bun",
            "e2e",
            "{timeout}",
        ])
        .expect("parses");
        assert_eq!(args.limit(dir.path()).map(|l| l.secs), Some(60));
        // Another command of the suite has no runs: the fallback, not the suite.
        let other = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "auto",
            "--timeout-fallback",
            "45",
            "--",
            "bun",
            "other",
        ])
        .expect("parses");
        let limit = other.limit(dir.path()).expect("limit");
        assert_eq!((limit.secs, limit.kill_secs()), (45, 45));
        let default = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "auto",
            "--",
            "bun",
            "other",
        ])
        .expect("parses");
        assert_eq!(default.limit(dir.path()).map(|l| l.secs), Some(1800));
        // The prefix selects the samples for another command.
        let prefixed = run(&[
            "run",
            "--suite",
            "s",
            "--timeout",
            "auto",
            "--command-prefix",
            "bun e2e",
            "--",
            "bun",
            "other",
        ])
        .expect("parses");
        assert_eq!(prefixed.limit(dir.path()).map(|l| l.secs), Some(60));
    }

    /// `stats` keeps only the runs whose command starts with the prefix.
    #[test]
    fn stats_applies_prefix() {
        let dir = five_runs();
        passing(&dir, "c1", &["cargo", "test"], 100);
        passing(&dir, "c2", &["a", "cargo", "b"], 200);
        let all = stats_text(dir.path(), "s", None);
        assert!(all.contains("count: 7"), "{all}");
        let cargo = stats_text(dir.path(), "s", Some("cargo"));
        assert!(
            cargo.contains("count: 1\n") && cargo.contains("max: 100"),
            "{cargo}"
        );
        assert!(cargo.contains("command-prefix: cargo"));
        let none = stats_text(dir.path(), "s", Some("zzz"));
        assert!(none.contains("count: 0"), "{none}");
    }
}
