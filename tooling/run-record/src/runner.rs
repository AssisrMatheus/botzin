//! "Use the record, else run" under `work/runs/<key>/<suite>.lock`.

use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::Error;
use crate::record::{Invalid, Record, Status, find_summary, iso_utc};

/// What to run, and under which key.
#[derive(Clone, Debug)]
pub struct RunRequest {
    /// The run directory: `<root>/work/runs/<key>`.
    pub dir: PathBuf,
    /// The key id, stored in the record.
    pub key: String,
    /// The suite name: `<suite>.lock`, `<suite>.log` and `<suite>.result`.
    pub suite: String,
    /// The command, program first.
    pub command: Vec<String>,
    /// Text the summary line contains (`--summary`), replacing the built-in rules.
    pub summary: Option<String>,
    /// Whether the suite measures wall-clock time.
    pub timing: bool,
    /// Give up waiting for the suite lock after this long.
    pub lock_wait: Duration,
    /// Stop the command after this long.
    pub timeout: Option<Duration>,
    /// How `timeout` was chosen, written to the record (T-396).
    pub limit_note: Option<String>,
    /// The command to execute when it differs from `command`, the recorded and compared template, because
    /// `{timeout}` was substituted (T-396).
    pub exec_command: Option<Vec<String>>,
}

/// What happened.
#[derive(Clone, Debug)]
pub struct Outcome {
    /// `true` when an existing valid record was used and nothing ran.
    pub used: bool,
    /// Why an existing record was not used, if there was one.
    pub rejected: Option<Invalid>,
    /// The record used or written.
    pub record: Record,
}

/// Seconds since the Unix epoch now.
fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// The log and the tee target, written together under one lock so lines do not interleave.
type Sinks = Arc<Mutex<(File, Box<dyn Write + Send>)>>;

/// Copies a child's stream line by line to the log and the tee target.
fn pump(stream: impl Read, sinks: &Sinks) {
    let mut reader = BufReader::new(stream);
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        if let Ok(mut guard) = sinks.lock() {
            let _ = guard.0.write_all(&line);
            let _ = guard.1.write_all(&line);
            let _ = guard.1.flush();
        }
        line.clear();
    }
}

/// Classifies how a finished process ended.
fn status_of(exit: ExitStatus) -> (Status, Option<i32>) {
    match exit.code() {
        None | Some(137) => (Status::Killed, exit.code()),
        code => (Status::Exited, code),
    }
}

/// Runs the command with stdout and stderr teed to `log_path` and `tee`.
fn execute(
    request: &RunRequest,
    log_path: &Path,
    tee: Box<dyn Write + Send>,
) -> Result<(Status, Option<i32>), Error> {
    let command = request.exec_command.as_ref().unwrap_or(&request.command);
    let (program, args) = command.split_first().ok_or(Error::EmptyCommand)?;
    let label = command.join(" ");
    let log = File::create(log_path).map_err(|e| Error::io(log_path, e))?;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|source| Error::Spawn {
            command: label,
            source,
        })?;
    let sinks: Sinks = Arc::new(Mutex::new((log, tee)));
    let mut pumps = Vec::new();
    if let Some(out) = child.stdout.take() {
        let sinks = Arc::clone(&sinks);
        pumps.push(thread::spawn(move || pump(out, &sinks)));
    }
    if let Some(err) = child.stderr.take() {
        let sinks = Arc::clone(&sinks);
        pumps.push(thread::spawn(move || pump(err, &sinks)));
    }
    let started = Instant::now();
    let result = loop {
        match child.try_wait() {
            Ok(Some(exit)) => break status_of(exit),
            Ok(None)
                if request
                    .timeout
                    .is_some_and(|limit| started.elapsed() >= limit) =>
            {
                let _ = child.kill();
                let _ = child.wait();
                break (Status::TimedOut, None);
            }
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => break (Status::Killed, None),
        }
    };
    for handle in pumps {
        let _ = handle.join();
    }
    Ok(result)
}

/// Takes the exclusive lock, trying until `wait` has passed.
fn acquire(lock: &File, path: &Path, wait: Duration) -> Result<(), Error> {
    let started = Instant::now();
    loop {
        match lock.try_lock() {
            Ok(()) => return Ok(()),
            Err(TryLockError::WouldBlock) if started.elapsed() < wait => {
                thread::sleep(Duration::from_millis(50));
            }
            Err(TryLockError::WouldBlock) => {
                return Err(Error::LockTimeout {
                    path: path.to_owned(),
                    secs: wait.as_secs(),
                });
            }
            Err(TryLockError::Error(e)) => return Err(Error::io(path, e)),
        }
    }
}

/// The exit code a command uses when it stopped itself at its own time limit (`timeout(1)`, and `harness-lifecycle.ts`).
pub const SELF_TIMEOUT_EXIT: i32 = 124;

/// Whether the command stopped itself at the limit it was given through `{timeout}`: exit 124, or a summary line
/// containing `TIMED OUT` (T-396). Such a run is recorded as timed out, so it is invalid and never reused or sampled.
fn stopped_itself_on_timeout(exit_code: Option<i32>, summary: Option<&str>) -> bool {
    exit_code == Some(SELF_TIMEOUT_EXIT) || summary.is_some_and(|s| s.contains("TIMED OUT"))
}

/// Holds `<suite>.lock`, then uses the valid `<suite>.result` or runs the command and writes log and result.
///
/// The lock is released when this returns, so a second caller for the same key and suite waits here and then reads
/// the record the first one wrote.
///
/// # Errors
///
/// Fails when the run directory, lock, log or result cannot be used, or the command cannot start.
pub fn use_record_else_run(
    request: &RunRequest,
    tee: Box<dyn Write + Send>,
) -> Result<Outcome, Error> {
    fs::create_dir_all(&request.dir).map_err(|e| Error::io(&request.dir, e))?;
    let lock_path = request.dir.join(format!("{}.lock", request.suite));
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&lock_path)
        .map_err(|e| Error::io(&lock_path, e))?;
    acquire(&lock, &lock_path, request.lock_wait)?;

    let result_path = request.dir.join(format!("{}.result", request.suite));
    let mut rejected = None;
    match fs::read_to_string(&result_path) {
        Ok(text) => {
            let verdict = Record::parse(&text).and_then(|record| {
                record
                    .validity(&request.key, &request.command, request.timing)
                    .map(|()| record)
            });
            match verdict {
                Ok(record) => {
                    return Ok(Outcome {
                        used: true,
                        rejected: None,
                        record,
                    });
                }
                Err(reason) => rejected = Some(reason),
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(Error::io(&result_path, e)),
    }

    // The old result must not outlive a run that dies halfway: remove it before running.
    let _ = fs::remove_file(&result_path);
    let log_path = request.dir.join(format!("{}.log", request.suite));
    let started = now_secs();
    let (status, exit_code) = execute(request, &log_path, tee)?;
    let ended = now_secs();
    let log = fs::read(&log_path).map_err(|e| Error::io(&log_path, e))?;
    let summary = find_summary(&String::from_utf8_lossy(&log), request.summary.as_deref());
    let status =
        if status == Status::Exited && stopped_itself_on_timeout(exit_code, summary.as_deref()) {
            Status::TimedOut
        } else {
            status
        };
    let record = Record {
        key: request.key.clone(),
        suite: request.suite.clone(),
        summary,
        command: request.command.clone(),
        exit_code,
        status,
        timing: request.timing,
        started: iso_utc(started),
        ended: iso_utc(ended),
        limit: request.limit_note.clone(),
    };
    fs::write(&result_path, record.render()).map_err(|e| Error::io(&result_path, e))?;
    Ok(Outcome {
        used: false,
        rejected,
        record,
    })
}

#[cfg(test)]
mod tests {
    use std::fs::{self, OpenOptions};
    use std::io;
    use std::time::Duration;

    use super::{RunRequest, use_record_else_run};
    use crate::record::{Invalid, Record, Status};
    use crate::testutil::Scratch;

    /// A request that appends a line to `count.txt` each time it really runs, then prints `summary`.
    fn request(dir: &Scratch, summary: &str) -> RunRequest {
        let script = format!(
            "echo ran >> {}/count.txt; echo {summary}",
            dir.path().display()
        );
        RunRequest {
            dir: dir.path().join("runs/k"),
            key: "k".into(),
            suite: "s".into(),
            command: sh(&script),
            summary: None,
            timing: false,
            lock_wait: Duration::from_secs(30),
            timeout: None,
            limit_note: None,
            exec_command: None,
        }
    }

    /// A shell command line for the host.
    fn sh(script: &str) -> Vec<String> {
        if cfg!(windows) {
            vec![
                "cmd".into(),
                "/C".into(),
                script.replace("echo ran >>", "echo ran>>"),
            ]
        } else {
            vec!["sh".into(), "-c".into(), script.into()]
        }
    }

    /// How many times the command really ran.
    fn runs(dir: &Scratch) -> usize {
        fs::read_to_string(dir.path().join("count.txt")).map_or(0, |t| t.lines().count())
    }

    /// Runs the request with the output discarded.
    fn go(request: &RunRequest) -> super::Outcome {
        use_record_else_run(request, Box::new(io::sink())).expect("runs")
    }

    /// The first call runs and records; the second uses the record without running.
    #[test]
    fn second_call_uses_the_record() {
        let dir = Scratch::new();
        let req = request(&dir, "PASS demo");
        let first = go(&req);
        assert!(!first.used);
        assert_eq!(first.record.summary.as_deref(), Some("PASS demo"));
        assert_eq!(first.record.exit_code, Some(0));
        let log = fs::read_to_string(req.dir.join("s.log")).expect("log");
        assert!(log.contains("PASS demo"));
        let second = go(&req);
        assert!(second.used);
        assert_eq!(runs(&dir), 1);
    }

    /// A different key runs again (its record lives under another directory name, and a copied one is rejected).
    #[test]
    fn key_mismatch_runs_again() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        let _ = go(&req);
        req.key = "other".into();
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::KeyDiffers));
        assert_eq!(runs(&dir), 2);
    }

    /// Different flags run again.
    #[test]
    fn command_mismatch_runs_again() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        let _ = go(&req);
        req.command.push("extra".into());
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::CommandDiffers));
    }

    /// A run without a summary line is recorded but never reused.
    #[test]
    fn no_summary_runs_again() {
        let dir = Scratch::new();
        let req = request(&dir, "nothing useful");
        assert_eq!(go(&req).record.summary, None);
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::NoSummary));
        assert_eq!(runs(&dir), 2);
    }

    /// A timing FAIL is never reused; a FAIL elsewhere is.
    #[test]
    fn timing_fail_runs_again() {
        let dir = Scratch::new();
        let mut req = request(&dir, "FAIL slow");
        req.command = sh(&format!(
            "echo ran >> {}/count.txt; echo FAIL slow; echo PASS later row; exit 1",
            dir.path().display()
        ));
        let first = go(&req);
        assert_eq!(
            first.record.exit_code,
            Some(1),
            "the exit code is the verdict"
        );
        assert!(go(&req).used, "plain FAIL is a result");
        req.timing = true;
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::TimingFail));
    }

    /// A run stopped by `--timeout` is recorded as timed out and never reused.
    #[test]
    fn timeout_is_recorded_and_invalid() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        req.command = if cfg!(windows) {
            vec!["ping".into(), "-n".into(), "30".into(), "127.0.0.1".into()]
        } else {
            vec!["sleep".into(), "30".into()]
        };
        req.timeout = Some(Duration::from_millis(200));
        let first = go(&req);
        assert_eq!(first.record.status, Status::TimedOut);
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::TimedOut));
    }

    /// A command that exits 124 is recorded as timed out and never reused (T-396).
    #[cfg(unix)]
    #[test]
    fn exit_124_is_timed_out() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        req.command = sh("echo PASS x; exit 124");
        let first = go(&req);
        assert_eq!(first.record.status, Status::TimedOut);
        assert_eq!(first.record.exit_code, Some(124));
        assert_eq!(go(&req).rejected, Some(Invalid::TimedOut));
    }

    /// A summary line with `TIMED OUT` is recorded as timed out, whatever the exit code (T-396).
    #[cfg(unix)]
    #[test]
    fn timed_out_summary_is_timed_out() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        req.command = sh("echo 'FAIL game e2e TIMED OUT after 5 s'; exit 1");
        req.summary = Some("TIMED OUT".into());
        let first = go(&req);
        assert_eq!(first.record.status, Status::TimedOut);
        assert_eq!(go(&req).rejected, Some(Invalid::TimedOut));
    }

    /// A process killed by a signal is recorded as killed and never reused.
    #[cfg(unix)]
    #[test]
    fn killed_is_recorded_and_invalid() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        req.command = sh("echo PASS early; kill -9 $$");
        let first = go(&req);
        assert_eq!(first.record.status, Status::Killed);
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::Killed));
    }

    /// A run that exits 3 with an `INVALID` summary is run again, never used; a plain exit-1 FAIL is still a result.
    #[test]
    fn invalid_run_is_run_again() {
        let dir = Scratch::new();
        let script = format!(
            "echo ran >> {}/count.txt; echo allocation summary: INVALID; exit 3",
            dir.path().display()
        );
        let mut req = request(&dir, "x");
        req.command = sh(&script);
        let first = go(&req);
        assert_eq!(first.record.exit_code, Some(3));
        assert!(first.rejected.is_none());
        let again = go(&req);
        assert!(!again.used);
        assert_eq!(again.rejected, Some(Invalid::InvalidRun));
        assert_eq!(runs(&dir), 2);
    }

    /// A held lock makes a second caller give up with `LockTimeout` after `lock_wait`, without running.
    #[test]
    fn lock_wait_is_bounded() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        fs::create_dir_all(&req.dir).expect("dir");
        let held = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(req.dir.join("s.lock"))
            .expect("open");
        held.lock().expect("lock");
        req.lock_wait = Duration::from_millis(200);
        let err = use_record_else_run(&req, Box::new(io::sink())).expect_err("times out");
        assert!(matches!(err, crate::Error::LockTimeout { .. }));
        assert_eq!(runs(&dir), 0);
        held.unlock().expect("unlock");
        assert!(!go(&req).used);
    }

    /// A corrupt result file is rejected and replaced by a fresh run.
    #[test]
    fn unreadable_record_runs_again() {
        let dir = Scratch::new();
        let req = request(&dir, "PASS demo");
        let _ = go(&req);
        fs::write(req.dir.join("s.result"), "garbage").expect("write");
        let again = go(&req);
        assert_eq!(again.rejected, Some(Invalid::Unreadable));
        assert!(
            Record::parse(&fs::read_to_string(req.dir.join("s.result")).expect("read")).is_ok()
        );
    }

    /// The substituted command runs, the record keeps the `{timeout}` template, and the `limit:` line is written (T-396).
    #[cfg(unix)]
    #[test]
    fn substituted_command_runs_and_record_keeps_template() {
        let dir = Scratch::new();
        let mut req = request(&dir, "PASS demo");
        req.command = sh("echo \"PASS got $0\"");
        req.command.push("{timeout}".into());
        let mut exec = req.command.clone();
        let _ = exec.pop();
        exec.push("77".into());
        req.exec_command = Some(exec);
        req.limit_note = Some("77 s (test limit)".into());
        let outcome = go(&req);
        let log = fs::read_to_string(req.dir.join("s.log")).expect("log");
        assert!(log.contains("PASS got 77"), "{log}");
        assert_eq!(
            outcome.record.command.last().map(String::as_str),
            Some("{timeout}")
        );
        assert_eq!(outcome.record.limit.as_deref(), Some("77 s (test limit)"));
        let result = fs::read_to_string(req.dir.join("s.result")).expect("result");
        assert!(result.contains("\nlimit: 77 s (test limit)\n"), "{result}");
        // The template, not the substituted command, is what a later call compares.
        assert!(go(&req).used);
    }
}
