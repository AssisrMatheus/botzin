//! Relaunch of `run-record run` into `botzin.slice` (T-308; owner exception to "repo scripts never call `systemd-run`",
//! 2026-11-14, AGENTS.md "Jobs"). It mirrors `apps/game/e2e/harness-lifecycle.ts`: Linux only, skipped when the run is
//! already in the slice, when `BOTZIN_NO_SLICE=1`, or when `systemd-run --user` or the slice unit is missing.

use std::ffi::OsString;
use std::process::{Command, Stdio};

/// Environment variable set in the environment of a run that is already inside the slice (shared with the harnesses).
pub const SLICE_MARKER: &str = "BOTZIN_IN_SLICE";
/// The slice unit every heavy job runs in.
const SLICE: &str = "botzin.slice";
/// `RuntimeMaxSec` base when `--timeout` is not given, in seconds.
const DEFAULT_TIMEOUT_SECS: u64 = 1800;

/// What the environment says about whether to relaunch.
#[derive(Clone, Copy, Debug, Default)]
pub struct Context<'a> {
    /// True on Linux.
    pub linux: bool,
    /// Contents of `/proc/self/cgroup`, when readable.
    pub cgroup: Option<&'a str>,
    /// `BOTZIN_IN_SLICE=1` or `BOTZIN_NO_SLICE=1` is set: the run is marked as in the slice, or opted out.
    pub skip: bool,
    /// `BOTZIN_FORCE_SLICE=1` is set (ignore the cgroup; for tests).
    pub force: bool,
}

/// True when the run should relaunch itself: Linux, not yet in the slice, not opted out.
///
/// The caller still checks that `systemd-run --user` and the slice unit exist.
#[must_use]
pub fn wants_relaunch(ctx: &Context<'_>) -> bool {
    if !ctx.linux || ctx.skip {
        return false;
    }
    ctx.force || !ctx.cgroup.is_some_and(|c| c.contains(SLICE))
}

/// The `systemd-run` argument list that re-runs `exe args...` in the slice.
#[must_use]
pub fn systemd_run_args(
    exe: &OsString,
    args: &[OsString],
    pid: u32,
    timeout_secs: Option<u64>,
) -> Vec<OsString> {
    let max = timeout_secs.unwrap_or(DEFAULT_TIMEOUT_SECS) * 2 + 120;
    let mut out: Vec<OsString> = [
        "--user".to_owned(),
        "--scope".to_owned(),
        "--collect".to_owned(),
        "-q".to_owned(),
        // systemd-run would expand `${VAR}` in the forwarded arguments (a suite's `--cmd` text); pass them through.
        "--expand-environment=no".to_owned(),
        format!("--slice={SLICE}"),
        format!("--unit=bz-run-record-{pid}"),
        "-p".to_owned(),
        format!("RuntimeMaxSec={max}"),
    ]
    .into_iter()
    .map(OsString::from)
    .collect();
    out.push(exe.clone());
    out.extend(args.iter().cloned());
    out
}

/// True when `systemd-run --user` works and the slice unit exists.
fn slice_available() -> bool {
    let ok = |program: &str, args: &[&str]| {
        Command::new(program)
            .args(args)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    };
    ok("systemctl", &["--user", "cat", SLICE]) && ok("systemd-run", &["--version"])
}

/// Re-runs this process in the slice and returns its exit code, or `None` when no relaunch applies or it could not
/// start (the caller then runs in place).
#[must_use]
pub fn relaunch_if_needed(timeout_secs: Option<u64>) -> Option<i32> {
    let cgroup = std::fs::read_to_string("/proc/self/cgroup").ok();
    let flag = |name: &str| std::env::var(name).is_ok_and(|v| v == "1");
    let ctx = Context {
        linux: cfg!(target_os = "linux"),
        cgroup: cgroup.as_deref(),
        skip: flag(SLICE_MARKER) || flag("BOTZIN_NO_SLICE"),
        force: flag("BOTZIN_FORCE_SLICE"),
    };
    if !wants_relaunch(&ctx) || !slice_available() {
        return None;
    }
    let exe = std::env::current_exe().ok()?.into_os_string();
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let status = Command::new("systemd-run")
        .args(systemd_run_args(
            &exe,
            &args,
            std::process::id(),
            timeout_secs,
        ))
        .env(SLICE_MARKER, "1")
        .status()
        .ok()?;
    Some(exit_code(status.code(), signal_of(status)))
}

/// The exit code to report for a child: its own, or `128 + signal` when a signal killed it (137 for SIGKILL, which is how
/// a memory kill is told from a failure).
#[must_use]
pub fn exit_code(code: Option<i32>, signal: Option<i32>) -> i32 {
    code.unwrap_or_else(|| 128 + signal.unwrap_or(0))
}

/// The signal that ended `status`, on Unix.
#[cfg(unix)]
fn signal_of(status: std::process::ExitStatus) -> Option<i32> {
    std::os::unix::process::ExitStatusExt::signal(&status)
}

/// No signals outside Unix.
#[cfg(not(unix))]
fn signal_of(_status: std::process::ExitStatus) -> Option<i32> {
    None
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;

    use super::{Context, exit_code, systemd_run_args, wants_relaunch};

    /// A Linux context outside the slice.
    fn outside() -> Context<'static> {
        Context {
            linux: true,
            cgroup: Some("0::/user.slice/app.scope\n"),
            ..Context::default()
        }
    }

    /// Relaunches on Linux outside the slice, and in no other case.
    #[test]
    fn relaunch_only_on_linux_outside_the_slice() {
        assert!(wants_relaunch(&outside()));
        assert!(!wants_relaunch(&Context {
            linux: false,
            ..outside()
        }));
        assert!(!wants_relaunch(&Context {
            cgroup: Some("0::/user.slice/botzin.slice/bz-x.scope\n"),
            ..outside()
        }));
        assert!(!wants_relaunch(&Context {
            skip: true,
            ..outside()
        }));
        assert!(wants_relaunch(&Context {
            force: true,
            cgroup: Some("0::/botzin.slice/x\n"),
            ..outside()
        }));
    }

    /// A signalled child reports 128 plus the signal; a normal exit keeps its code.
    #[test]
    fn signalled_child_reports_128_plus_signal() {
        assert_eq!(exit_code(Some(3), None), 3);
        assert_eq!(exit_code(None, Some(9)), 137);
        assert_eq!(exit_code(None, Some(15)), 143);
    }

    /// The command line puts the program and its arguments after the slice options, with a bounded lifetime.
    #[test]
    fn command_line_targets_the_slice() {
        let args = systemd_run_args(
            &OsString::from("/t/run-record"),
            &[OsString::from("run"), OsString::from("--timeout")],
            42,
            Some(100),
        );
        let text: Vec<String> = args
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(text.contains(&"--slice=botzin.slice".to_owned()));
        assert!(text.contains(&"--expand-environment=no".to_owned()));
        assert!(text.contains(&"--unit=bz-run-record-42".to_owned()));
        assert!(text.contains(&"RuntimeMaxSec=320".to_owned()));
        assert_eq!(
            text[text.len() - 3..],
            ["/t/run-record", "run", "--timeout"]
        );
    }
}
