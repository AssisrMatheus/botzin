//! The mutant loop: one mutant live at a time, the check run as a stoppable child, the file restored and verified.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::Error;
use crate::exec::{CheckResult, CheckSpec, End, first_fail_line, run_check};
use crate::list::{Mutant, apply, check_anchors};
use crate::snapshot::Snapshot;

/// What the check said about a mutant.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Status {
    /// The check failed.
    #[serde(rename = "KILLED")]
    Killed,
    /// The check failed by hitting its time limit (a hang the mutant caused).
    #[serde(rename = "KILLED(timeout)")]
    KilledTimeout,
    /// The check passed.
    #[serde(rename = "SURVIVED")]
    Survived,
}

impl Status {
    /// The word in the report.
    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Self::Killed => "KILLED",
            Self::KilledTimeout => "KILLED(timeout)",
            Self::Survived => "SURVIVED",
        }
    }

    /// Whether the mutant was caught.
    #[must_use]
    pub fn killed(self) -> bool {
        self != Self::Survived
    }
}

/// The result for one mutant.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Outcome {
    /// The mutant id.
    pub id: String,
    /// What it breaks.
    pub desc: String,
    /// The verdict.
    pub status: Status,
    /// The first failing test or check line (empty for a survivor).
    pub first_fail: String,
    /// Wall-clock seconds of the check.
    pub secs: f64,
    /// The check's log.
    pub log: PathBuf,
}

impl Outcome {
    /// One report line.
    #[must_use]
    pub fn line(&self) -> String {
        format!(
            "{}: {} [{}] {} ({:.1} s) {}",
            self.id,
            self.status.word(),
            self.desc,
            self.first_fail,
            self.secs,
            self.log.display()
        )
    }
}

/// Runs the check for one mutant, or for the baseline when `mutant` is `None`.
pub trait Checker: Sync {
    /// Runs the check with its output in `log`.
    ///
    /// # Errors
    /// An error from starting the command.
    fn run(
        &self,
        mutant: Option<&Mutant>,
        log: PathBuf,
        stop: &AtomicBool,
    ) -> Result<CheckResult, Error>;
}

/// How long a check may run.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TimeoutMode {
    /// No limit.
    None,
    /// A fixed number of seconds.
    Secs(u64),
    /// `auto[:factor]`: `run-record`'s p99 limit, else the baseline's duration times the factor, at least 30 s.
    Auto(f64),
}

impl TimeoutMode {
    /// Parses `<secs>`, `auto` or `auto:<factor>`.
    ///
    /// # Errors
    /// [`Error::Usage`] for anything else.
    pub fn parse(text: &str) -> Result<Self, Error> {
        let bad = || {
            Error::Usage(format!(
                "--timeout {text}: expected <secs>, auto or auto:<factor>"
            ))
        };
        if text == "auto" {
            return Ok(Self::Auto(3.0));
        }
        if let Some(factor) = text.strip_prefix("auto:") {
            return factor.parse().map(Self::Auto).map_err(|_| bad());
        }
        text.parse().map(Self::Secs).map_err(|_| bad())
    }

    /// The limit in seconds given the baseline's duration: a fixed value, or `auto`'s fallback (1800 s without a
    /// baseline).
    #[must_use]
    pub fn limit_secs(self, baseline: Option<Duration>) -> Option<u64> {
        match self {
            Self::None => None,
            Self::Secs(s) => Some(s),
            Self::Auto(factor) => Some(baseline.map_or(1800, |b| {
                // WHY: whole seconds, rounded up, never below 30 s: run-record's own `auto` floor (T-396).
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "a positive, small number of seconds"
                )]
                let secs = (b.as_secs_f64() * factor).ceil() as u64;
                secs.max(30)
            })),
        }
    }
}

/// The least backstop, in seconds, of the tool's own limit when `run-record` derives an `auto` limit from history:
/// longer than any limit the hooks allow a check (1800 s).
pub const AUTO_BACKSTOP_SECS: u64 = 3600;

/// The check command of a run.
#[derive(Clone, Debug)]
pub struct CheckPlan {
    /// The check command line, program first.
    pub argv: Vec<String>,
    /// Where it runs, relative to the tree.
    pub cwd: PathBuf,
    /// A `run-record` suite name: when given, the check runs through `run-record run`.
    pub suite: Option<String>,
    /// The `run-record` binary.
    pub run_record: PathBuf,
    /// The time limit.
    pub timeout: TimeoutMode,
}

/// A [`Checker`] that runs the plan's command in a tree.
#[derive(Debug)]
pub struct CommandChecker {
    /// The command.
    pub plan: CheckPlan,
    /// The tree it runs in (the main tree or a shard's worktree).
    pub tree: PathBuf,
    /// The baseline's duration in milliseconds, 0 before it ran.
    baseline_ms: AtomicU64,
}

impl CommandChecker {
    /// A checker for `plan` in `tree`.
    #[must_use]
    pub fn new(plan: CheckPlan, tree: PathBuf) -> Self {
        Self {
            plan,
            tree,
            baseline_ms: AtomicU64::new(0),
        }
    }

    /// Records the baseline's duration, which `auto` limits derive from.
    pub fn set_baseline(&self, duration: Duration) {
        self.baseline_ms.store(
            u64::try_from(duration.as_millis())
                .unwrap_or(u64::MAX)
                .max(1),
            Ordering::SeqCst,
        );
    }

    /// The command to execute for `mutant` (its own `check` line, else the run's), logging to `log`.
    #[must_use]
    pub fn spec(&self, mutant: Option<&Mutant>, log: PathBuf) -> CheckSpec {
        let own = mutant.and_then(|m| m.check.as_deref()).map(split_command);
        let check = own.unwrap_or_else(|| self.plan.argv.clone());
        let ms = self.baseline_ms.load(Ordering::SeqCst);
        let baseline = (ms > 0).then(|| Duration::from_millis(ms));
        let limit = self.plan.timeout.limit_secs(baseline);
        let cwd = self.tree.join(&self.plan.cwd);
        let Some(suite) = &self.plan.suite else {
            return CheckSpec {
                argv: check,
                cwd,
                timeout: limit.map(Duration::from_secs),
                log,
            };
        };
        let mut argv = vec![
            self.plan.run_record.to_string_lossy().into_owned(),
            "run".into(),
            "--suite".into(),
            suite.clone(),
            "--root".into(),
            self.tree.to_string_lossy().into_owned(),
        ];
        if let Some(limit) = limit {
            let flag = if matches!(self.plan.timeout, TimeoutMode::Auto(_)) {
                "auto".to_string()
            } else {
                limit.to_string()
            };
            argv.extend([
                "--timeout".into(),
                flag,
                "--timeout-fallback".into(),
                limit.to_string(),
            ]);
        }
        argv.push("--".into());
        argv.extend(check);
        // WHY: run-record enforces the limit itself and records it; the tool's own limit is only a backstop. Its `auto`
        // limit comes from the recorded history (p99 x factor), which may exceed the baseline-derived one, so the
        // backstop never starts below `AUTO_BACKSTOP_SECS` there: it must never end a check before run-record does.
        let backstop = if matches!(self.plan.timeout, TimeoutMode::Auto(_)) {
            limit.map(|l| l.max(AUTO_BACKSTOP_SECS))
        } else {
            limit
        };
        CheckSpec {
            argv,
            cwd,
            timeout: backstop.map(|l| Duration::from_secs(l + 120)),
            log,
        }
    }
}

impl Checker for CommandChecker {
    fn run(
        &self,
        mutant: Option<&Mutant>,
        log: PathBuf,
        stop: &AtomicBool,
    ) -> Result<CheckResult, Error> {
        run_check(&self.spec(mutant, log), stop)
    }
}

/// Splits a command line on whitespace, honouring single and double quotes.
#[must_use]
pub fn split_command(line: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut started = false;
    for c in line.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '\'' | '"') => {
                quote = Some(c);
                started = true;
            }
            (None, c) if c.is_whitespace() => {
                if started || !current.is_empty() {
                    parts.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            (_, c) => current.push(c),
        }
    }
    if started || !current.is_empty() {
        parts.push(current);
    }
    parts
}

/// Runs one check; a run that was ended from outside ([`CheckResult::invalid`]) is run once more with the mutant still
/// live, and a second one is [`Error::Invalid`]: it is never reported as a kill.
fn run_valid(
    checker: &dyn Checker,
    what: &str,
    mutant: Option<&Mutant>,
    log: &Path,
    stop: &AtomicBool,
) -> Result<CheckResult, Error> {
    let first = checker.run(mutant, log.to_path_buf(), stop)?;
    if !first.invalid() {
        return Ok(first);
    }
    // The first attempt's log is evidence; keep it beside the second.
    let _ = std::fs::rename(log, log.with_extension("invalid.log"));
    let second = checker.run(mutant, log.to_path_buf(), stop)?;
    if second.invalid() {
        return Err(Error::Invalid {
            what: what.to_string(),
            log: log.to_path_buf(),
        });
    }
    Ok(second)
}

/// Runs the baseline (no mutant); it must pass, or no mutant result means anything.
///
/// Returns the check's duration, or `None` when the run was stopped.
///
/// # Errors
/// [`Error::Baseline`] when the check fails.
pub fn baseline(
    checker: &dyn Checker,
    out: &Path,
    label: &str,
    stop: &AtomicBool,
) -> Result<Option<Duration>, Error> {
    let log = out.join(format!("{label}-baseline.log"));
    let result = run_valid(checker, "baseline", None, &log, stop)?;
    match result.end {
        End::Stopped => Ok(None),
        End::Exited(0) => Ok(Some(result.duration)),
        _ => Err(Error::Baseline {
            label: label.to_string(),
            detail: format!("{} (log {})", first_fail_line(&result.text), log.display()),
        }),
    }
}

/// What a mutant loop produced.
#[derive(Debug)]
pub struct Run {
    /// The outcomes, in list order, of the mutants that finished.
    pub outcomes: Vec<Outcome>,
    /// Whether a stop request ended the loop early (the live mutant was restored first).
    pub stopped: bool,
}

/// Applies each mutant of `mutants` in turn to the files of `snapshot`, runs the check, restores the file and
/// verifies every snapshotted file's sha256, calling `on_done` after each.
///
/// A stop request ends the check, restores the live mutant and returns with `stopped` set.
///
/// # Errors
/// [`Error::Anchors`] before anything is mutated, [`Error::Snapshot`] when a file differs after a restore.
pub fn run_mutants(
    snapshot: &Snapshot,
    mutants: &[Mutant],
    checker: &dyn Checker,
    out: &Path,
    stop: &AtomicBool,
    on_done: &mut dyn FnMut(&Outcome),
) -> Result<Run, Error> {
    let problems = check_anchors(mutants, &mut |p| snapshot.text(p));
    if !problems.is_empty() {
        return Err(Error::Anchors(problems));
    }
    let mut outcomes = Vec::new();
    let mut stopped = false;
    for mutant in mutants {
        if stop.load(Ordering::SeqCst) {
            stopped = true;
            break;
        }
        let mutated = apply(&snapshot.text(&mutant.file)?, mutant)?;
        let live = snapshot.apply_live(&mutant.file, &mutated)?;
        let log = out.join(format!("{}.log", mutant.id));
        let result = run_valid(checker, &mutant.id, Some(mutant), &log, stop);
        // The file goes back before anything else, error or not.
        live.restore()?;
        let problems = snapshot.verify();
        if !problems.is_empty() {
            return Err(Error::Snapshot(problems));
        }
        let result = result?;
        if result.end == End::Stopped {
            stopped = true;
            break;
        }
        let status = if !result.failed() {
            Status::Survived
        } else if result.timed_out() {
            Status::KilledTimeout
        } else {
            Status::Killed
        };
        let outcome = Outcome {
            id: mutant.id.clone(),
            desc: mutant.desc.clone(),
            status,
            first_fail: if status == Status::Survived {
                String::new()
            } else {
                first_fail_line(&result.text)
            },
            secs: result.duration.as_secs_f64(),
            log,
        };
        on_done(&outcome);
        outcomes.push(outcome);
    }
    let problems = snapshot.verify();
    if problems.is_empty() {
        Ok(Run { outcomes, stopped })
    } else {
        Err(Error::Snapshot(problems))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A checker that reads the target file while the mutant is live and decides from its text.
    struct Reads {
        file: PathBuf,
        stop_on: Option<&'static str>,
        seen: std::sync::Mutex<Vec<String>>,
    }

    impl Reads {
        /// The fake check: reads the file while the mutant is live and decides from its text.
        fn decide(
            &self,
            mutant: Option<&Mutant>,
            log: &Path,
            stop: &AtomicBool,
        ) -> std::io::Result<CheckResult> {
            let text = fs::read_to_string(&self.file)?;
            if let Some(m) = mutant {
                self.seen
                    .lock()
                    .map_err(|_| std::io::Error::other("poisoned"))?
                    .push(text.clone());
                if self.stop_on == Some(m.id.as_str()) {
                    stop.store(true, Ordering::SeqCst);
                    return Ok(CheckResult {
                        end: End::Stopped,
                        duration: Duration::ZERO,
                        text: String::new(),
                    });
                }
            }
            let end = if text.contains("BAD") {
                End::Exited(1)
            } else {
                End::Exited(0)
            };
            if let Some(dir) = log.parent() {
                fs::create_dir_all(dir)?;
            }
            fs::write(log, &text)?;
            let out = if matches!(end, End::Exited(1)) {
                "(fail) t > x".to_string()
            } else {
                String::new()
            };
            Ok(CheckResult {
                end,
                duration: Duration::from_millis(5),
                text: out,
            })
        }
    }

    impl Checker for Reads {
        fn run(
            &self,
            mutant: Option<&Mutant>,
            log: PathBuf,
            stop: &AtomicBool,
        ) -> Result<CheckResult, Error> {
            self.decide(mutant, &log, stop)
                .map_err(|e| Error::io(log, e))
        }
    }

    fn setup(name: &str) -> (PathBuf, Snapshot, Vec<Mutant>) {
        let dir = std::env::temp_dir().join(format!("mutate-run-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("f.ts"), "let a = 1;\nlet b = 2;\nlet c = 3;\n").unwrap();
        let snap = Snapshot::take(&dir, &[PathBuf::from("f.ts")]).unwrap();
        let m = |id: &str, find: &str, repl: &str| Mutant {
            id: id.into(),
            file: "f.ts".into(),
            find: find.into(),
            repl: repl.into(),
            occ: None,
            desc: format!("d{id}"),
            check: None,
        };
        let list = vec![
            m("A", "a = 1", "a = BAD"),
            m("B", "b = 2", "b = 9"),
            m("C", "c = 3", "c = BAD"),
        ];
        (dir, snap, list)
    }

    /// Mutants run one at a time; the check sees each live; killed and survived follow the check; the file ends identical.
    #[test]
    fn loop_classifies_and_restores() {
        let (dir, snap, list) = setup("loop");
        let checker = Reads {
            file: dir.join("f.ts"),
            stop_on: None,
            seen: std::sync::Mutex::default(),
        };
        let stop = AtomicBool::new(false);
        let mut done = Vec::new();
        let run = run_mutants(&snap, &list, &checker, &dir.join("out"), &stop, &mut |o| {
            done.push(o.id.clone());
        })
        .unwrap();
        let statuses: Vec<_> = run
            .outcomes
            .iter()
            .map(|o| (o.id.as_str(), o.status))
            .collect();
        assert_eq!(
            statuses,
            [
                ("A", Status::Killed),
                ("B", Status::Survived),
                ("C", Status::Killed)
            ]
        );
        assert_eq!(done, ["A", "B", "C"]);
        assert_eq!(run.outcomes[0].first_fail, "(fail) t > x");
        assert_eq!(run.outcomes[1].first_fail.len(), 0);
        let seen = checker.seen.lock().unwrap();
        assert!(
            seen[0].contains("a = BAD") && seen[0].contains("b = 2"),
            "one mutant at a time: {seen:?}"
        );
        assert_eq!(snap.verify().len(), 0);
    }

    /// A stop in the middle of a mutant restores the file and returns what finished.
    #[test]
    fn a_stop_mid_mutant_restores_the_file() {
        let (dir, snap, list) = setup("stop");
        let checker = Reads {
            file: dir.join("f.ts"),
            stop_on: Some("B"),
            seen: std::sync::Mutex::default(),
        };
        let stop = AtomicBool::new(false);
        let run =
            run_mutants(&snap, &list, &checker, &dir.join("out"), &stop, &mut |_| {}).unwrap();
        assert!(run.stopped);
        assert_eq!(run.outcomes.len(), 1);
        assert!(
            checker
                .seen
                .lock()
                .unwrap()
                .last()
                .unwrap()
                .contains("b = 9"),
            "B was live"
        );
        assert_eq!(snap.verify().len(), 0, "restored");
        assert_eq!(
            fs::read_to_string(dir.join("f.ts")).unwrap(),
            "let a = 1;\nlet b = 2;\nlet c = 3;\n"
        );
    }

    /// A bad anchor refuses the whole list before any file is touched.
    #[test]
    fn a_bad_anchor_refuses_before_mutating() {
        let (dir, snap, mut list) = setup("anchor");
        list[2].find = "zzz".into();
        let checker = Reads {
            file: dir.join("f.ts"),
            stop_on: None,
            seen: std::sync::Mutex::default(),
        };
        let stop = AtomicBool::new(false);
        let err =
            run_mutants(&snap, &list, &checker, &dir.join("out"), &stop, &mut |_| {}).unwrap_err();
        assert!(matches!(err, Error::Anchors(_)));
        assert!(checker.seen.lock().unwrap().is_empty());
    }

    /// `--timeout` parsing and the `auto` limit: baseline times the factor, at least 30 s, 1800 s without a baseline.
    #[test]
    fn timeout_modes() {
        assert_eq!(TimeoutMode::parse("90").unwrap(), TimeoutMode::Secs(90));
        assert_eq!(TimeoutMode::parse("auto").unwrap(), TimeoutMode::Auto(3.0));
        assert_eq!(
            TimeoutMode::parse("auto:2.5").unwrap(),
            TimeoutMode::Auto(2.5)
        );
        assert!(TimeoutMode::parse("soon").is_err());
        let auto = TimeoutMode::Auto(3.0);
        assert_eq!(auto.limit_secs(Some(Duration::from_secs(20))), Some(60));
        assert_eq!(auto.limit_secs(Some(Duration::from_secs(2))), Some(30));
        assert_eq!(auto.limit_secs(None), Some(1800));
        assert_eq!(TimeoutMode::None.limit_secs(None), None);
    }

    /// Through run-record the command carries `--timeout auto` with the baseline's fallback and the tree as root.
    #[test]
    fn run_record_wrapping() {
        let plan = CheckPlan {
            argv: vec!["bun".into(), "test".into()],
            cwd: "apps/game".into(),
            suite: Some("mut".into()),
            run_record: "/rr".into(),
            timeout: TimeoutMode::Auto(3.0),
        };
        let checker = CommandChecker::new(plan, PathBuf::from("/tree"));
        checker.set_baseline(Duration::from_secs(20));
        let spec = checker.spec(None, PathBuf::from("/log"));
        let joined = spec.argv.join(" ");
        assert_eq!(
            joined,
            "/rr run --suite mut --root /tree --timeout auto --timeout-fallback 60 -- bun test"
        );
        assert_eq!(spec.cwd, PathBuf::from("/tree/apps/game"));
        // `auto` through run-record: the backstop never starts below AUTO_BACKSTOP_SECS (run-record's history may
        // give a longer limit than the baseline's).
        assert_eq!(
            spec.timeout,
            Some(Duration::from_secs(AUTO_BACKSTOP_SECS + 120))
        );
        let fixed = CheckPlan {
            timeout: TimeoutMode::Secs(90),
            ..checker.plan.clone()
        };
        let spec =
            CommandChecker::new(fixed, PathBuf::from("/tree")).spec(None, PathBuf::from("/log"));
        assert_eq!(spec.timeout, Some(Duration::from_secs(210)));
    }

    /// A checker whose first `bad` runs report run-record's `status: killed`, then pass.
    struct Flaky {
        bad: AtomicU64,
        runs: AtomicU64,
    }

    impl Checker for Flaky {
        fn run(
            &self,
            _: Option<&Mutant>,
            log: PathBuf,
            _: &AtomicBool,
        ) -> Result<CheckResult, Error> {
            let _ = self.runs.fetch_add(1, Ordering::SeqCst);
            let killed = self
                .bad
                .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                .is_ok();
            if let Some(dir) = log.parent() {
                fs::create_dir_all(dir).map_err(|e| Error::io(dir, e))?;
            }
            fs::write(&log, "x").map_err(|e| Error::io(&log, e))?;
            Ok(CheckResult {
                end: End::Exited(i32::from(killed)),
                duration: Duration::ZERO,
                text: if killed {
                    "exit: 137\nstatus: killed\n".into()
                } else {
                    String::new()
                },
            })
        }
    }

    /// A check recorded as `status: killed` is never a kill: one rerun, then an error (FAIL 3 of validation 1).
    #[test]
    fn a_killed_check_is_invalid_not_a_kill() {
        let (dir, snap, list) = setup("invalid");
        let stop = AtomicBool::new(false);
        let once = Flaky {
            bad: AtomicU64::new(1),
            runs: AtomicU64::new(0),
        };
        let run = run_mutants(
            &snap,
            &list[1..2],
            &once,
            &dir.join("out"),
            &stop,
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(run.outcomes[0].status, Status::Survived, "rerun passed");
        assert_eq!(once.runs.load(Ordering::SeqCst), 2);
        assert!(dir.join("out/B.invalid.log").is_file());
        let twice = Flaky {
            bad: AtomicU64::new(2),
            runs: AtomicU64::new(0),
        };
        let err = run_mutants(
            &snap,
            &list[1..2],
            &twice,
            &dir.join("out"),
            &stop,
            &mut |_| {},
        )
        .unwrap_err();
        assert!(matches!(err, Error::Invalid { .. }), "{err}");
        assert_eq!(snap.verify().len(), 0, "restored before the error");
        let base = Flaky {
            bad: AtomicU64::new(2),
            runs: AtomicU64::new(0),
        };
        assert!(matches!(
            baseline(&base, &dir, "t", &stop).unwrap_err(),
            Error::Invalid { .. }
        ));
    }

    /// Command lines split with quotes.
    #[test]
    fn splits_commands() {
        assert_eq!(
            split_command("bun test 'a b' \"c d\"  e"),
            ["bun", "test", "a b", "c d", "e"]
        );
        assert_eq!(split_command("x ''"), ["x", ""]);
    }

    /// `auto` rounds the limit up to whole seconds.
    #[test]
    fn auto_rounds_up() {
        let auto = TimeoutMode::Auto(3.0);
        assert_eq!(
            auto.limit_secs(Some(Duration::from_millis(10_500))),
            Some(32)
        );
    }

    /// Every outcome that was caught counts as killed, a survivor does not.
    #[test]
    fn killed_covers_timeouts() {
        assert!(Status::Killed.killed() && Status::KilledTimeout.killed());
        assert!(!Status::Survived.killed());
    }

    /// A mutant's own `check` replaces the run's command.
    #[test]
    fn a_mutant_check_overrides_the_run() {
        let plan = CheckPlan {
            argv: vec!["bun".into(), "test".into()],
            cwd: PathBuf::new(),
            suite: None,
            run_record: PathBuf::new(),
            timeout: TimeoutMode::Secs(5),
        };
        let checker = CommandChecker::new(plan, PathBuf::from("/t"));
        let own = Mutant {
            id: "A".into(),
            file: "f".into(),
            find: "a".into(),
            repl: "b".into(),
            occ: None,
            desc: String::new(),
            check: Some("cargo test 'a b'".into()),
        };
        assert_eq!(
            checker.spec(Some(&own), PathBuf::from("/l")).argv,
            ["cargo", "test", "a b"]
        );
        assert_eq!(
            checker.spec(None, PathBuf::from("/l")).argv,
            ["bun", "test"]
        );
    }

    /// A failing baseline is an error, whatever its exit code.
    #[test]
    fn a_failing_baseline_is_an_error() {
        struct Fails;
        impl Checker for Fails {
            fn run(
                &self,
                _: Option<&Mutant>,
                _: PathBuf,
                _: &AtomicBool,
            ) -> Result<CheckResult, Error> {
                Ok(CheckResult {
                    end: End::Exited(3),
                    duration: Duration::ZERO,
                    text: "boom".into(),
                })
            }
        }
        let dir = std::env::temp_dir();
        let err = baseline(&Fails, &dir, "t", &AtomicBool::new(false)).unwrap_err();
        assert!(matches!(err, Error::Baseline { .. }), "{err}");
    }

    /// A checker that damages a second target file while the mutant is live.
    struct Damages {
        other: PathBuf,
        runs: AtomicU64,
    }

    impl Checker for Damages {
        fn run(
            &self,
            _: Option<&Mutant>,
            _: PathBuf,
            _: &AtomicBool,
        ) -> Result<CheckResult, Error> {
            let _ = self.runs.fetch_add(1, Ordering::SeqCst);
            fs::write(&self.other, "damaged").map_err(|e| Error::io(&self.other, e))?;
            Ok(CheckResult {
                end: End::Exited(0),
                duration: Duration::ZERO,
                text: String::new(),
            })
        }
    }

    /// The files are verified after each mutant: damage stops the run at that mutant, not at the end.
    #[test]
    fn damage_is_caught_after_each_mutant() {
        let (dir, _, list) = setup("damage");
        fs::write(dir.join("g.ts"), "other").unwrap();
        let snap = Snapshot::take(&dir, &[PathBuf::from("f.ts"), PathBuf::from("g.ts")]).unwrap();
        let checker = Damages {
            other: dir.join("g.ts"),
            runs: AtomicU64::new(0),
        };
        let err = run_mutants(
            &snap,
            &list,
            &checker,
            &dir.join("out"),
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap_err();
        assert!(matches!(err, Error::Snapshot(_)), "{err}");
        assert_eq!(
            checker.runs.load(Ordering::SeqCst),
            1,
            "stopped at the first damaged mutant"
        );
    }
}
