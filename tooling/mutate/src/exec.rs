//! Runs a check command as a child the tool can stop, with its output in a log file.

use std::fs::{self, File};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use crate::Error;

/// What to run.
#[derive(Clone, Debug)]
pub struct CheckSpec {
    /// The command, program first.
    pub argv: Vec<String>,
    /// The working directory.
    pub cwd: PathBuf,
    /// Stop the command after this long.
    pub timeout: Option<Duration>,
    /// The file that receives stdout and stderr together.
    pub log: PathBuf,
}

/// How a check ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    /// The command exited with this code (-1 when a signal ended it).
    Exited(i32),
    /// The tool's own time limit stopped it.
    TimedOut,
    /// The runner was told to stop (a signal) and ended the command.
    Stopped,
}

/// The result of one check.
#[derive(Clone, Debug)]
pub struct CheckResult {
    /// How it ended.
    pub end: End,
    /// Wall-clock time.
    pub duration: Duration,
    /// The log's text (lossy UTF-8).
    pub text: String,
}

impl CheckResult {
    /// Whether the check failed: a non-zero exit, a time limit, or `run-record`'s own `status: timeout` record line.
    #[must_use]
    pub fn failed(&self) -> bool {
        !matches!(self.end, End::Exited(0))
    }

    /// Whether a time limit ended it, by the tool's own limit or `run-record`'s (`status: timeout` in its record).
    #[must_use]
    pub fn timed_out(&self) -> bool {
        self.end == End::TimedOut || self.text.lines().any(|l| l.trim() == "status: timeout")
    }
}

impl CheckResult {
    /// Whether the check was ended from outside: `run-record` recorded `status: killed` (a SIGKILL, such as the
    /// memory kill of `botzin.slice`; AGENTS.md "Jobs"). Such a run is invalid, never a kill of the mutant.
    #[must_use]
    pub fn invalid(&self) -> bool {
        self.end != End::Stopped && self.text.lines().any(|l| l.trim() == "status: killed")
    }
}

/// Runs `spec`, polling `stop` so a signal ends the child and returns [`End::Stopped`].
///
/// # Errors
/// [`Error::Io`] when the log cannot be created or the command cannot start.
pub fn run_check(spec: &CheckSpec, stop: &AtomicBool) -> Result<CheckResult, Error> {
    let (program, args) = spec
        .argv
        .split_first()
        .ok_or_else(|| Error::Usage("empty check command".into()))?;
    if let Some(dir) = spec.log.parent() {
        fs::create_dir_all(dir).map_err(|e| Error::io(dir, e))?;
    }
    let log = File::create(&spec.log).map_err(|e| Error::io(&spec.log, e))?;
    let err = log.try_clone().map_err(|e| Error::io(&spec.log, e))?;
    let mut command = Command::new(program);
    let _ = command
        .args(args)
        .current_dir(&spec.cwd)
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(err);
    // WHY: its own process group, so a stop or a timeout ends the whole tree (bun, run-record, browsers) and the
    // terminal's Ctrl-C reaches only this tool, which restores the live mutant first.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let _ = command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|e| Error::io(PathBuf::from(program), e))?;
    let started = Instant::now();
    let end = loop {
        match child.try_wait() {
            Ok(Some(status)) => break End::Exited(status.code().unwrap_or(-1)),
            Ok(None) if stop.load(Ordering::SeqCst) => {
                terminate(&mut child);
                break End::Stopped;
            }
            Ok(None) if spec.timeout.is_some_and(|t| started.elapsed() >= t) => {
                terminate(&mut child);
                break End::TimedOut;
            }
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(_) => {
                terminate(&mut child);
                break End::Exited(-1);
            }
        }
    };
    let duration = started.elapsed();
    let text = fs::read(&spec.log).map_or_else(
        |_| String::new(),
        |b| String::from_utf8_lossy(&b).into_owned(),
    );
    Ok(CheckResult {
        end,
        duration,
        text,
    })
}

/// Ends the child and its process group: a terminate request, five seconds' grace, then a kill.
fn terminate(child: &mut Child) {
    #[cfg(unix)]
    {
        use nix::sys::signal::{Signal, killpg};
        use nix::unistd::Pid;
        if let Ok(pid) = i32::try_from(child.id()) {
            let group = Pid::from_raw(pid);
            let _ = killpg(group, Signal::SIGTERM);
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline && child.try_wait().is_ok_and(|s| s.is_none()) {
                thread::sleep(Duration::from_millis(25));
            }
            let _ = killpg(group, Signal::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// The first line that names the failure: a bun `(fail)` line, else a `FAILED`/`FAIL` line, a panic, an `error`
/// line, else the last non-empty line; at most 160 characters.
#[must_use]
pub fn first_fail_line(text: &str) -> String {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let rules: [&dyn Fn(&str) -> bool; 4] = [
        &|l| l.starts_with("(fail)"),
        &|l| l.contains("FAILED") || l.starts_with("FAIL"),
        &|l| l.contains("panicked at"),
        &|l| l.starts_with("error") || l.contains("Error:"),
    ];
    let hit = rules
        .iter()
        .find_map(|rule| lines.iter().find(|l| rule(l)))
        .or_else(|| lines.last());
    hit.map_or_else(String::new, |l| l.chars().take(160).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mutate-exec-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The test binary itself is the portable child: `args` pick a helper test below.
    fn spec(name: &str, extra: &[&str], timeout: Option<Duration>) -> CheckSpec {
        let dir = temp(name);
        let mut argv = vec![
            std::env::current_exe()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
        ];
        argv.extend(extra.iter().map(ToString::to_string));
        CheckSpec {
            argv,
            cwd: dir.clone(),
            timeout,
            log: dir.join("check.log"),
        }
    }

    /// Helper child: sleeps a minute, so a stop or a time limit has to end it.
    #[test]
    #[ignore = "child process of the exec tests"]
    fn hang_helper() {
        thread::sleep(Duration::from_secs(60));
    }

    /// Helper child: fails.
    #[test]
    #[ignore = "child process of the exec tests"]
    fn fail_helper() {
        assert_eq!(1, 2, "helper failure line");
    }

    /// A passing and a failing child give their exit code and a log.
    #[test]
    fn reports_exit_codes() {
        let stop = AtomicBool::new(false);
        let ok = run_check(&spec("ok", &["--list"], None), &stop).unwrap();
        assert_eq!(ok.end, End::Exited(0));
        assert!(!ok.failed());
        let bad = run_check(
            &spec(
                "bad",
                &["--ignored", "--exact", "exec::tests::fail_helper"],
                None,
            ),
            &stop,
        )
        .unwrap();
        assert_eq!(bad.end, End::Exited(101));
        assert!(bad.failed() && !bad.timed_out());
        assert!(bad.text.contains("helper failure line"), "{}", bad.text);
    }

    /// The tool's own limit ends a hanging child and says so.
    #[test]
    fn the_limit_ends_a_hang() {
        let stop = AtomicBool::new(false);
        let args = ["--ignored", "--exact", "exec::tests::hang_helper"];
        let result = run_check(
            &spec("limit", &args, Some(Duration::from_millis(400))),
            &stop,
        )
        .unwrap();
        assert_eq!(result.end, End::TimedOut);
        assert!(result.timed_out() && result.failed());
        assert!(result.duration < Duration::from_secs(30));
    }

    /// A stop request ends the child while it runs, so the caller can restore the live mutant.
    #[test]
    fn a_stop_ends_the_child() {
        let stop = AtomicBool::new(false);
        let args = ["--ignored", "--exact", "exec::tests::hang_helper"];
        let spec = spec("stop", &args, None);
        let result = thread::scope(|scope| {
            let handle = scope.spawn(|| run_check(&spec, &stop));
            thread::sleep(Duration::from_millis(300));
            stop.store(true, Ordering::SeqCst);
            handle.join().unwrap()
        })
        .unwrap();
        assert_eq!(result.end, End::Stopped);
        assert!(result.duration < Duration::from_secs(30));
    }

    /// The first failing line follows the rules in order, and falls back to the last line.
    #[test]
    fn first_fail_line_rules() {
        assert_eq!(
            first_fail_line("ok\n(fail) a > b [1ms]\n(fail) c\n"),
            "(fail) a > b [1ms]"
        );
        assert_eq!(
            first_fail_line("x\ntest foo ... FAILED\n"),
            "test foo ... FAILED"
        );
        assert_eq!(
            first_fail_line("thread 'x' panicked at y\nlast"),
            "thread 'x' panicked at y"
        );
        assert_eq!(first_fail_line("one\n\ntwo\n"), "two");
        assert_eq!(first_fail_line(""), "");
        assert_eq!(first_fail_line(&"a".repeat(300)).chars().count(), 160);
    }

    /// `status: timeout` in run-record's record marks a timeout even when the exit code is plain.
    #[test]
    fn run_record_timeout_line_counts() {
        let result = CheckResult {
            end: End::Exited(1),
            duration: Duration::ZERO,
            text: "summary: x\nstatus: timeout\n".into(),
        };
        assert!(result.timed_out());
    }

    /// A shell child that starts a background loop appending to `beat` (about `ticks` tenths of a second).
    #[cfg(unix)]
    fn loop_spec(name: &str, lead: &str, ticks: u32) -> (CheckSpec, PathBuf) {
        let mut spec = spec(name, &[], None);
        let beat = spec.cwd.join("beat");
        let script = format!(
            "{lead}( i=0; while [ $i -lt {ticks} ]; do echo x >> '{}'; i=$((i+1)); sleep 0.1; done ) & wait",
            beat.display()
        );
        spec.argv = vec!["sh".into(), "-c".into(), script];
        (spec, beat)
    }

    /// Runs `spec`, stops it after 400 ms and reports the heartbeat file's size right away and 700 ms later.
    #[cfg(unix)]
    fn stop_and_watch(spec: &CheckSpec, beat: &std::path::Path) -> (CheckResult, u64, u64) {
        let stop = AtomicBool::new(false);
        let result = thread::scope(|scope| {
            let handle = scope.spawn(|| run_check(spec, &stop));
            thread::sleep(Duration::from_millis(400));
            stop.store(true, Ordering::SeqCst);
            handle.join().unwrap()
        })
        .unwrap();
        let size = || fs::metadata(beat).map_or(0, |m| m.len());
        let at_end = size();
        thread::sleep(Duration::from_millis(700));
        (result, at_end, size())
    }

    /// A stop ends the whole process group: a grandchild started by the check does not outlive it.
    #[cfg(unix)]
    #[test]
    fn a_stop_ends_grandchildren() {
        let (spec, beat) = loop_spec("group", "", 100);
        let (result, at_end, later) = stop_and_watch(&spec, &beat);
        assert_eq!(result.end, End::Stopped);
        assert!(at_end > 0, "the grandchild ran");
        assert_eq!(
            at_end, later,
            "the grandchild was still running after the stop"
        );
    }

    /// A child that ignores the terminate request is killed with its group after the grace period.
    #[cfg(unix)]
    #[test]
    fn a_kill_ends_what_ignores_terminate() {
        let (spec, beat) = loop_spec("ignore", "trap '' TERM; ", 150);
        let (result, at_end, later) = stop_and_watch(&spec, &beat);
        assert_eq!(result.end, End::Stopped);
        assert!(
            result.duration >= Duration::from_secs(4),
            "{:?}",
            result.duration
        );
        assert_eq!(at_end, later, "the group was not killed");
    }

    /// A child that obeys the terminate request ends at once, not after the five seconds' grace.
    #[cfg(unix)]
    #[test]
    fn terminate_is_tried_before_the_kill() {
        let mut spec = spec("term", &[], None);
        spec.argv = vec!["sh".into(), "-c".into(), "sleep 30 & wait".into()];
        let stop = AtomicBool::new(false);
        let result = thread::scope(|scope| {
            let handle = scope.spawn(|| run_check(&spec, &stop));
            thread::sleep(Duration::from_millis(300));
            stop.store(true, Ordering::SeqCst);
            handle.join().unwrap()
        })
        .unwrap();
        assert!(
            result.duration < Duration::from_secs(3),
            "{:?}",
            result.duration
        );
    }

    /// `status: killed` marks a check ended from outside; a stop does not.
    #[test]
    fn run_record_killed_line_is_invalid() {
        let killed = |end| CheckResult {
            end,
            duration: Duration::ZERO,
            text: "exit: 137\nstatus: killed\n".into(),
        };
        assert!(killed(End::Exited(1)).invalid());
        assert!(!killed(End::Stopped).invalid());
        let plain = CheckResult {
            end: End::Exited(1),
            duration: Duration::ZERO,
            text: "status: exited\n".into(),
        };
        assert!(!plain.invalid());
    }
}
