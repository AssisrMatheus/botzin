//! Integration tests: the built `mutate` binary on a temporary git repository (T-397).
//!
//! These cover `main.rs` and the orchestration in `cli::run` (worktree shards, the baseline, the exit codes, the signal
//! handler), which the unit tests cannot reach. The checks are `git` commands, so they run on every platform.

#![expect(
    clippy::unwrap_used,
    reason = "helpers of an integration test: a failure is a failed test"
)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The first target: `value = 1` is what the check looks for, `keep` is what no check looks at.
const A_TXT: &str = "value = 1\nport = 4321\nkeep\n";
/// A mutant the check `git grep -q "value = 1"` catches.
const KILLED: &str = r#"{"id":"A1","file":"src/a.txt","find":"value = 1","repl":"value = 2","desc":"changes the value"}"#;
/// A mutant no check catches.
const SURVIVOR: &str = r#"{"id":"S1","file":"src/a.txt","find":"keep","repl":"keep2","desc":"changes an unread line"}"#;
/// The check every test uses unless it says otherwise.
const CHECK: [&str; 6] = ["git", "grep", "-q", "value = 1", "--", "src/a.txt"];

/// A temporary repository with one committed target.
struct Repo {
    root: PathBuf,
}

/// What a run printed and how it ended.
struct Ran {
    code: i32,
    out: String,
}

impl Repo {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!("mutate-it-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("work")).unwrap();
        fs::write(root.join("src/a.txt"), A_TXT).unwrap();
        fs::write(root.join("work/seed.log"), "a log a worktree carries\n").unwrap();
        fs::write(root.join(".gitignore"), "work/\n").unwrap();
        fs::write(root.join("pnpm-lock.yaml"), "").unwrap();
        fs::write(root.join("Cargo.lock"), "").unwrap();
        let repo = Self { root };
        repo.git(&["init", "-q", "."]);
        repo.git(&["config", "user.email", "t@example.com"]);
        repo.git(&["config", "user.name", "t"]);
        repo.git(&["add", "-f", "."]);
        repo.git(&["commit", "-qm", "init"]);
        repo
    }

    fn git_out(&self, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(args)
            .current_dir(&self.root)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {out:?}");
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    fn git(&self, args: &[&str]) {
        let _ = self.git_out(args);
    }

    fn path(&self, rel: &str) -> PathBuf {
        self.root.join(rel)
    }

    fn a_txt(&self) -> String {
        fs::read_to_string(self.path("src/a.txt")).unwrap()
    }

    /// Writes a mutant list of `mutants` and returns its path.
    fn list(&self, mutants: &[&str]) -> PathBuf {
        let path = self.root.join("work/list.json");
        fs::write(&path, format!("[{}]", mutants.join(","))).unwrap();
        path
    }

    /// The common arguments of a `run`: the root, the scope, no `pnpm install`, a limit and an output directory.
    fn base(&self, list: &Path, out: &str) -> Vec<String> {
        [
            "run",
            "--root",
            &self.root.to_string_lossy(),
            "--scope",
            "src",
            "--no-install",
            "--timeout",
            "60",
            "--list",
            &list.to_string_lossy(),
            "--out",
            &self.path(out).to_string_lossy(),
        ]
        .map(String::from)
        .to_vec()
    }

    /// Runs `mutate` with `args`, then `-- check`.
    fn run(&self, args: &[String], extra: &[&str], check: &[&str]) -> Ran {
        let output = Command::new(env!("CARGO_BIN_EXE_mutate"))
            .args(args)
            .args(extra)
            .arg("--")
            .args(check)
            .current_dir(&self.root)
            .output()
            .unwrap();
        Ran {
            code: output.status.code().unwrap_or(-1),
            out: format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            ),
        }
    }

    /// How many worktrees git lists, the main tree included.
    fn worktrees(&self) -> usize {
        self.git_out(&["worktree", "list"]).lines().count()
    }

    /// The entries left under `work/wt`.
    fn wt_entries(&self) -> usize {
        fs::read_dir(self.path("work/wt")).map_or(0, Iterator::count)
    }
}

/// Two shards each run their own mutant in their own worktree; killed and survived follow the check; nothing is left.
#[test]
fn shards_run_in_separate_worktrees_and_clean_up() {
    let repo = Repo::new("shards");
    let list = repo.list(&[KILLED, SURVIVOR]);
    let ran = repo.run(&repo.base(&list, "out"), &["--shards", "2"], &CHECK);
    assert_eq!(ran.code, 1, "{}", ran.out);
    assert!(ran.out.contains("[shard-0] A1: KILLED"), "{}", ran.out);
    assert!(ran.out.contains("[shard-1] S1: SURVIVED"), "{}", ran.out);
    assert!(ran.out.contains("survived 1: S1"), "{}", ran.out);
    assert_eq!(
        (repo.worktrees(), repo.wt_entries()),
        (1, 0),
        "worktrees removed"
    );
    assert_eq!(repo.a_txt(), A_TXT, "the main tree was never touched");
    assert!(repo.path("out/results.json").is_file());
    let sha = fs::read_to_string(repo.path("out/orig.sha256")).unwrap();
    assert!(sha.contains("src/a.txt"), "{sha}");
}

/// A survivor fails the run unless the equivalent list names it with a reason.
#[test]
fn survivors_need_an_equivalent_list() {
    let repo = Repo::new("equivalent");
    let list = repo.list(&[KILLED, SURVIVOR]);
    let without = repo.run(&repo.base(&list, "out1"), &[], &CHECK);
    assert_eq!(without.code, 1, "{}", without.out);
    assert!(
        without
            .out
            .contains("FAIL mutate: survivors and no --equivalent list"),
        "{}",
        without.out
    );
    let listed = repo.path("work/equivalent.md");
    fs::write(&listed, "- S1: an unread line, no behaviour\n").unwrap();
    let with = repo.run(
        &repo.base(&list, "out2"),
        &["--equivalent", &listed.to_string_lossy()],
        &CHECK,
    );
    assert_eq!(with.code, 0, "{}", with.out);
    assert!(
        with.out
            .contains("PASS mutate: every survivor is on the equivalent list")
    );
    fs::write(&listed, "- S1\n").unwrap();
    let bare = repo.run(
        &repo.base(&list, "out3"),
        &["--equivalent", &listed.to_string_lossy()],
        &CHECK,
    );
    assert_eq!(bare.code, 1, "a reason is required: {}", bare.out);
}

/// `--only` with an id that is not in the list is an error, not a silent skip.
#[test]
fn only_with_an_unknown_id_is_refused() {
    let repo = Repo::new("only");
    let list = repo.list(&[KILLED]);
    let ran = repo.run(&repo.base(&list, "out"), &["--only", "ZZ9"], &CHECK);
    assert_eq!(ran.code, 2, "{}", ran.out);
    assert!(ran.out.contains("no such mutant"), "{}", ran.out);
    let only = repo.run(&repo.base(&list, "out2"), &["--only", "A1"], &CHECK);
    assert_eq!(only.code, 0, "{}", only.out);
}

/// A check that fails on the unmutated tree means no result would mean anything: the run stops, in place or sharded.
#[test]
fn a_failing_baseline_stops_the_run() {
    let repo = Repo::new("baseline");
    let list = repo.list(&[KILLED]);
    let check = [
        "git",
        "grep",
        "-q",
        "text-that-is-not-there",
        "--",
        "src/a.txt",
    ];
    for (name, mode) in [("inplace", "--in-place"), ("shard", "--shards")] {
        let extra: Vec<&str> = if mode == "--shards" {
            vec!["--shards", "1"]
        } else {
            vec![mode]
        };
        let ran = repo.run(&repo.base(&list, name), &extra, &check);
        assert_eq!(ran.code, 2, "{name}: {}", ran.out);
        assert!(
            ran.out.contains("baseline check failed"),
            "{name}: {}",
            ran.out
        );
        assert!(
            !ran.out.contains("A1:"),
            "{name}: no mutant ran: {}",
            ran.out
        );
    }
    assert_eq!(repo.a_txt(), A_TXT);
    assert_eq!(repo.worktrees(), 1);
}

/// An earlier start of the same `--out` with other target bytes is refused (its `orig.sha256` would be a lie).
#[test]
fn a_changed_target_refuses_a_rerun_of_the_same_out() {
    let repo = Repo::new("rerun");
    let list = repo.list(&[SURVIVOR]);
    let first = repo.run(&repo.base(&list, "out"), &["--in-place"], &CHECK);
    assert_eq!(first.code, 1, "{}", first.out);
    fs::write(repo.path("src/a.txt"), format!("{A_TXT}// edited\n")).unwrap();
    let again = repo.run(&repo.base(&list, "out"), &["--in-place"], &CHECK);
    assert_eq!(again.code, 2, "{}", again.out);
    assert!(
        again.out.contains("an earlier start of this run"),
        "{}",
        again.out
    );
}

/// A check that changes a main-tree target while a worktree run is going is an error: the main tree must stay put.
#[test]
fn a_main_tree_change_during_a_sharded_run_is_an_error() {
    let repo = Repo::new("drift");
    let list = repo.list(&[SURVIVOR]);
    let patch = repo.path("work/drift.patch");
    fs::write(
        &patch,
        "--- a/src/a.txt\n+++ b/src/a.txt\n@@ -1,3 +1,3 @@\n value = 1\n port = 4321\n-keep\n+kept\n",
    )
    .unwrap();
    let root = repo.root.to_string_lossy().into_owned();
    let check = ["git", "-C", &root, "apply", &patch.to_string_lossy()];
    let ran = repo.run(&repo.base(&list, "out"), &["--no-baseline"], &check);
    assert_eq!(ran.code, 2, "{}", ran.out);
    assert!(
        ran.out.contains("main tree changed during the run"),
        "{}",
        ran.out
    );
}

/// `--clean` runs from HEAD alone, so a target the main tree edited no longer matches it: refused before any mutant.
#[test]
fn clean_refuses_a_target_that_differs_from_the_main_tree() {
    let repo = Repo::new("clean");
    fs::write(repo.path("src/a.txt"), format!("{A_TXT}// uncommitted\n")).unwrap();
    let list = repo.list(&[KILLED]);
    let ran = repo.run(&repo.base(&list, "out"), &["--clean"], &CHECK);
    assert_eq!(ran.code, 2, "{}", ran.out);
    assert!(ran.out.contains("src/a.txt: main"), "{}", ran.out);
    assert!(!ran.out.contains("A1:"), "no mutant ran: {}", ran.out);
    assert_eq!((repo.worktrees(), repo.wt_entries()), (1, 0));
}

/// A worktree carries the main tree's uncommitted and untracked files, byte for byte.
#[test]
fn carried_files_reach_the_worktree() {
    let repo = Repo::new("carried");
    fs::write(repo.path("src/a.txt"), format!("{A_TXT}// uncommitted\n")).unwrap();
    fs::write(repo.path("src/new.txt"), "marker\n").unwrap();
    let list = repo.list(&[SURVIVOR]);
    let check = [
        "git",
        "grep",
        "--untracked",
        "-q",
        "marker",
        "--",
        "src/new.txt",
    ];
    let ran = repo.run(&repo.base(&list, "out"), &[], &check);
    assert!(ran.out.contains("[shard-0] baseline passed"), "{}", ran.out);
    assert_eq!(ran.code, 1, "{}", ran.out);
}

/// The logs a worktree wrote are archived before it is removed.
#[test]
fn logs_are_archived_before_removal() {
    let repo = Repo::new("archive");
    let list = repo.list(&[KILLED]);
    let ran = repo.run(
        &repo.base(&list, "out"),
        &["--scope", "work", "--paths", "src", "--paths", "work"],
        &CHECK,
    );
    assert_eq!(ran.code, 0, "{}", ran.out);
    let kept = repo.path("out/shard-0/archive/seed.log");
    assert_eq!(
        fs::read_to_string(kept).unwrap(),
        "a log a worktree carries\n"
    );
    assert_eq!(repo.wt_entries(), 0);
}

/// Shard 0's fixed ports are not shifted: the shift is the shard index times the step.
#[test]
fn shard_zero_keeps_its_ports() {
    let repo = Repo::new("ports");
    let list = repo.list(&[SURVIVOR]);
    let check = ["git", "grep", "-q", "port = 4321", "--", "src/a.txt"];
    let ran = repo.run(
        &repo.base(&list, "out"),
        &["--port", "src/a.txt=4321"],
        &check,
    );
    assert!(ran.out.contains("[shard-0] baseline passed"), "{}", ran.out);
    assert_eq!(ran.code, 1, "{}", ran.out);
}

/// Shard 1 sees every fixed port moved by the step, and both shards run side by side.
#[test]
fn later_shards_get_shifted_ports() {
    let repo = Repo::new("ports1");
    let list = repo.list(&[SURVIVOR, KILLED]);
    let check = [
        "git",
        "grep",
        "-q",
        "-e",
        "port = 4321",
        "-e",
        "port = 4331",
        "--",
        "src/a.txt",
    ];
    let ran = repo.run(
        &repo.base(&list, "out"),
        &[
            "--shards",
            "2",
            "--port",
            "src/a.txt=4321",
            "--port-step",
            "10",
        ],
        &check,
    );
    assert!(ran.out.contains("[shard-1] baseline passed"), "{}", ran.out);
    let strict = ["git", "grep", "-q", "port = 4321", "--", "src/a.txt"];
    let ran = repo.run(
        &repo.base(&list, "out2"),
        &[
            "--shards",
            "2",
            "--port",
            "src/a.txt=4321",
            "--port-step",
            "10",
        ],
        &strict,
    );
    assert_eq!(
        ran.code, 2,
        "shard 1 has 4331, so its baseline fails: {}",
        ran.out
    );
}

/// A worktree path another run holds is never touched: names are unique per run, whatever `--out` is called.
#[test]
fn another_runs_worktree_is_left_alone() {
    let repo = Repo::new("collision");
    repo.git(&[
        "worktree",
        "add",
        "-q",
        "--detach",
        "work/wt/mut-run-0",
        "HEAD",
    ]);
    fs::write(repo.path("work/wt/mut-run-0/src/a.txt"), "value = 2\n").unwrap();
    let list = repo.list(&[KILLED]);
    let ran = repo.run(&repo.base(&list, "mine/run"), &[], &CHECK);
    assert_eq!(ran.code, 0, "{}", ran.out);
    assert_eq!(
        fs::read_to_string(repo.path("work/wt/mut-run-0/src/a.txt")).unwrap(),
        "value = 2\n",
        "the other run's live mutant"
    );
    assert_eq!(repo.worktrees(), 2, "only the other run's worktree remains");
    let again = repo.run(&repo.base(&list, "other/run"), &[], &CHECK);
    assert_eq!(again.code, 0, "{}", again.out);
}

/// Without `--run-record` the default binary is looked for with the platform's executable suffix.
#[test]
fn the_default_run_record_name_has_the_platform_suffix() {
    let repo = Repo::new("suffix");
    let list = repo.list(&[KILLED]);
    let ran = repo.run(&repo.base(&list, "out"), &["--suite", "mut"], &CHECK);
    assert_eq!(ran.code, 2, "{}", ran.out);
    let name = format!("run-record{}", std::env::consts::EXE_SUFFIX);
    assert!(ran.out.contains(&name), "{}", ran.out);
    // A binary with that name is found.
    let dir = repo.path("target/debug");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(&name), "").unwrap();
    let ran = repo.run(
        &repo.base(&list, "out2"),
        &["--suite", "mut", "--no-baseline"],
        &CHECK,
    );
    assert!(!ran.out.contains("not found"), "{}", ran.out);
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::{Duration, Instant};

    /// A fake `run-record` whose record always says `status: killed`: the memory kill of the slice.
    #[test]
    fn a_check_killed_from_outside_is_invalid_not_killed() {
        let repo = Repo::new("invalid");
        let dir = repo.path("target/debug");
        fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("run-record");
        fs::write(
            &fake,
            "#!/bin/sh\necho 'exit: 137'\necho 'status: killed'\nexit 1\n",
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
        let list = repo.list(&[KILLED]);
        let ran = repo.run(
            &repo.base(&list, "out"),
            &["--in-place", "--suite", "mut", "--no-baseline"],
            &CHECK,
        );
        assert_eq!(ran.code, 2, "{}", ran.out);
        assert!(ran.out.contains("killed from outside"), "{}", ran.out);
        assert!(!ran.out.contains("KILLED"), "never a kill: {}", ran.out);
        assert!(
            repo.path("out/A1.invalid.log").is_file(),
            "the first attempt's log is kept"
        );
        assert_eq!(repo.a_txt(), A_TXT);
    }

    /// Starts `mutate` on a check that hangs, signals it once the mutant is live, and returns its exit code.
    fn stopped_by(
        repo: &Repo,
        name: &str,
        extra: &[&str],
        signal: nix::sys::signal::Signal,
    ) -> Ran {
        let live = repo.path(&format!("work/{name}-live.txt"));
        let _ = fs::remove_file(&live);
        let script = format!("cp src/a.txt '{}'; sleep 60", live.display());
        let list = repo.list(&[KILLED]);
        let mut child = Command::new(env!("CARGO_BIN_EXE_mutate"))
            .args(repo.base(&list, name))
            .args(extra)
            .args(["--no-baseline", "--", "sh", "-c", &script])
            .current_dir(&repo.root)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let started = Instant::now();
        while !live.exists() && started.elapsed() < Duration::from_secs(60) {
            std::thread::yield_now();
            std::thread::park_timeout(Duration::from_millis(50));
        }
        assert!(live.exists(), "the check never started");
        let pid = nix::unistd::Pid::from_raw(i32::try_from(child.id()).unwrap());
        nix::sys::signal::kill(pid, signal).unwrap();
        let ended = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait().unwrap() {
                break Some(status);
            }
            if ended.elapsed() > Duration::from_secs(30) {
                child.kill().unwrap();
                let _ = child.wait();
                break None;
            }
            std::thread::park_timeout(Duration::from_millis(50));
        };
        let output = child.wait_with_output().unwrap();
        assert!(status.is_some(), "the signal did not stop the run");
        assert_eq!(
            fs::read_to_string(&live).unwrap().lines().next(),
            Some("value = 2"),
            "the mutant was live"
        );
        Ran {
            code: status.and_then(|s| s.code()).unwrap_or(-1),
            out: String::from_utf8_lossy(&output.stdout).into_owned(),
        }
    }

    /// A signal in the middle of a check ends it, restores the mutant, exits 130 and says the results are partial.
    #[test]
    fn a_signal_restores_the_live_mutant_in_place() {
        use nix::sys::signal::Signal;
        for (name, signal) in [("term", Signal::SIGTERM), ("int", Signal::SIGINT)] {
            let repo = Repo::new(&format!("sig-inplace-{name}"));
            let ran = stopped_by(&repo, name, &["--in-place"], signal);
            assert_eq!(ran.code, 130, "{name}: {}", ran.out);
            assert!(ran.out.contains("STOPPED"), "{name}: {}", ran.out);
            assert_eq!(repo.a_txt(), A_TXT, "{name}: restored");
        }
    }

    /// The same in a worktree shard: the worktree is removed and the main tree was never touched.
    #[test]
    fn a_signal_stops_a_sharded_run_cleanly() {
        use nix::sys::signal::Signal;
        let repo = Repo::new("sig-shard");
        let ran = stopped_by(&repo, "hup", &[], Signal::SIGHUP);
        assert_eq!(ran.code, 130, "{}", ran.out);
        assert!(ran.out.contains("STOPPED"), "{}", ran.out);
        assert_eq!(repo.a_txt(), A_TXT);
        assert_eq!((repo.worktrees(), repo.wt_entries()), (1, 0), "{}", ran.out);
    }
}
