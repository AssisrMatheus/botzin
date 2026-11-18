//! Scope-only worktrees for shards: a sparse checkout at HEAD plus the main tree's uncommitted changes, so a mutant
//! applied there cannot reach the main tree, and the main tree's own mutants (or another job's) cannot reach it.

use std::fs;
use std::io;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

use crate::Error;
use crate::snapshot::{sha256_hex, slash};

/// What a worktree carries.
#[derive(Clone, Debug, Default)]
pub struct WorktreeSpec {
    /// Directories of the sparse cone (root files are always present).
    pub scope: Vec<String>,
    /// Paths whose uncommitted changes and untracked files are carried over.
    pub paths: Vec<String>,
    /// Paths under the root symlinked in from the main tree (read-only inputs such as `work/cdn`).
    pub links: Vec<String>,
    /// Paths under the root copied in.
    pub copies: Vec<String>,
    /// HEAD only: carry no uncommitted change, untracked file or lockfile from the main tree (the main tree is being
    /// edited, or a half-done change would look like kills).
    pub clean: bool,
    /// Whether to run `pnpm install --frozen-lockfile --prefer-offline`.
    pub install: bool,
}

/// Runs `git` with `args` in `cwd`, feeding `stdin`; returns stdout.
fn git(cwd: &Path, args: &[&str], stdin: Option<&[u8]>) -> Result<Vec<u8>, Error> {
    let command = format!("git {}", args.join(" "));
    let mut child = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Error::Helper {
            command: command.clone(),
            detail: e.to_string(),
        })?;
    if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
        pipe.write_all(bytes).map_err(|e| Error::Helper {
            command: command.clone(),
            detail: e.to_string(),
        })?;
    }
    let output = child.wait_with_output().map_err(|e| Error::Helper {
        command: command.clone(),
        detail: e.to_string(),
    })?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        let tail = String::from_utf8_lossy(&output.stderr);
        let keep: String = tail
            .chars()
            .rev()
            .take(1500)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        Err(Error::Helper {
            command,
            detail: keep,
        })
    }
}

/// The files under `paths` that differ from HEAD in the main tree (modified, added, untracked), relative to `root`.
///
/// # Errors
/// [`Error::Helper`] when `git` fails.
pub fn carried_files(root: &Path, paths: &[String]) -> Result<Vec<PathBuf>, Error> {
    let mut found = Vec::new();
    let tail = |head: &[&str]| -> Vec<String> {
        head.iter()
            .map(ToString::to_string)
            .chain(["--".to_string()])
            .chain(paths.iter().cloned())
            .collect()
    };
    let changed = tail(&["diff", "HEAD", "--name-only", "-z", "--diff-filter=d"]);
    let others = tail(&["ls-files", "--others", "--exclude-standard", "-z"]);
    for args in [changed, others] {
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let out = git(root, &refs, None)?;
        for name in String::from_utf8_lossy(&out)
            .split('\0')
            .filter(|n| !n.is_empty())
        {
            // Turbo's generated configs are per-run files, never inputs.
            let file = Path::new(name)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default();
            let cfg = Path::new(file)
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("cfg"));
            if !(file.starts_with("turbo-") && cfg) {
                found.push(PathBuf::from(name));
            }
        }
    }
    found.sort();
    found.dedup();
    Ok(found)
}

/// Creates the worktree `tree` from `root`'s HEAD and makes it runnable. `git_lock` serialises the steps that take
/// git's own locks, so shards can be set up in parallel threads.
///
/// # Errors
/// [`Error::Helper`] or [`Error::Io`] for any failed step; the half-made worktree is left for [`archive_and_remove`].
pub fn create(
    root: &Path,
    tree: &Path,
    spec: &WorktreeSpec,
    git_lock: &Mutex<()>,
    carried: &[PathBuf],
    diff_log: &Path,
) -> Result<(), Error> {
    if let Some(parent) = tree.parent() {
        fs::create_dir_all(parent).map_err(|e| Error::io(parent, e))?;
    }
    // WHY: `create_dir` fails when the path exists and succeeds for exactly one creator, so a run removes only a
    // worktree it made itself (git accepts an existing empty directory for `worktree add`).
    if let Err(e) = fs::create_dir(tree) {
        return Err(if e.kind() == io::ErrorKind::AlreadyExists {
            Error::WorktreeExists(tree.to_path_buf())
        } else {
            Error::io(tree, e)
        });
    }
    let tree_arg = tree.to_string_lossy().into_owned();
    {
        let _guard = git_lock
            .lock()
            .map_err(|_| Error::Usage("git lock poisoned".into()))?;
        let _ = git(
            root,
            &[
                "worktree",
                "add",
                "--no-checkout",
                "--detach",
                &tree_arg,
                "HEAD",
            ],
            None,
        )?;
        let mut cone = vec!["sparse-checkout", "set", "--cone"];
        cone.extend(spec.scope.iter().map(String::as_str));
        let _ = git(tree, &cone, None)?;
        let _ = git(tree, &["checkout", "--quiet"], None)?;
    }
    let mut diff_args = vec!["diff", "HEAD", "--binary", "--"];
    diff_args.extend(spec.paths.iter().map(String::as_str));
    let diff = if spec.clean {
        Vec::new()
    } else {
        git(root, &diff_args, None)?
    };
    if !diff.is_empty() {
        let _ = git(tree, &["apply", "--whitespace=nowarn"], Some(&diff))?;
    }
    fs::write(
        diff_log,
        format!(
            "diff {} bytes, {} carried files\n",
            diff.len(),
            carried.len()
        ),
    )
    .map_err(|e| Error::io(diff_log, e))?;
    // Untracked files were not in the diff; the tracked ones the diff applied are rewritten from the main tree too, so
    // every carried file is byte for byte the main tree's.
    for rel in carried {
        copy_file(&root.join(rel), &tree.join(rel))?;
    }
    for lock in ["pnpm-lock.yaml", "Cargo.lock"] {
        if !spec.clean {
            copy_file(&root.join(lock), &tree.join(lock))?;
        }
    }
    for dist in glob_dirs(root, "packages", "dist") {
        let spike = dist
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|n| n.to_string_lossy().ends_with("-spike"));
        if !spike && let Ok(rel) = dist.strip_prefix(root) {
            copy_tree(&dist, &tree.join(rel))?;
        }
    }
    for env in glob_files(root, "apps", ".env.local") {
        if let Ok(rel) = env.strip_prefix(root) {
            copy_file(&env, &tree.join(rel))?;
        }
    }
    for rel in &spec.links {
        link(&root.join(rel), &tree.join(rel))?;
    }
    for rel in &spec.copies {
        copy_tree(&root.join(rel), &tree.join(rel))?;
    }
    if spec.install {
        install(tree)?;
    }
    Ok(())
}

/// `pnpm install --frozen-lockfile --prefer-offline` in `tree`.
fn install(tree: &Path) -> Result<(), Error> {
    // WHY: pnpm is a script shim on Windows, which only `cmd` resolves (INV-PLATFORM-005).
    let (program, lead): (&str, &[&str]) = if cfg!(windows) {
        ("cmd", &["/C", "pnpm"])
    } else {
        ("pnpm", &[])
    };
    let output = Command::new(program)
        .args(lead)
        .args(["install", "--frozen-lockfile", "--prefer-offline"])
        .current_dir(tree)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| Error::Helper {
            command: "pnpm install".into(),
            detail: e.to_string(),
        })?;
    if output.status.success() {
        Ok(())
    } else {
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let keep: String = text
            .chars()
            .rev()
            .take(1500)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        Err(Error::Helper {
            command: "pnpm install".into(),
            detail: keep,
        })
    }
}

/// Compares each file of `rels` in `tree` with the same file in `root`; one message per difference.
///
/// This is the check that a mutant live in the main tree was not copied into the worktree, and that the
/// worktree holds exactly the main tree's code before any mutant runs.
#[must_use]
pub fn verify_matches(root: &Path, tree: &Path, rels: &[PathBuf]) -> Vec<String> {
    let hash = |p: &Path| fs::read(p).map(|b| sha256_hex(&b));
    rels.iter()
        .filter_map(|rel| match (hash(&root.join(rel)), hash(&tree.join(rel))) {
            (Ok(a), Ok(b)) if a == b => None,
            (Ok(a), Ok(b)) => Some(format!("{}: main {a}, worktree {b}", slash(rel))),
            (_, Err(e)) => Some(format!("{}: worktree: {e}", slash(rel))),
            (Err(e), _) => Some(format!("{}: main: {e}", slash(rel))),
        })
        .collect()
}

/// Keeps the logs and records a worktree wrote under its `work/` in `archive`, then removes the worktree.
///
/// # Errors
/// [`Error::Helper`] when `git worktree remove` fails and the directory cannot be deleted either.
pub fn archive_and_remove(root: &Path, tree: &Path, archive: &Path) -> Result<(), Error> {
    let work = tree.join("work");
    archive_logs(&work, &work, archive);
    let tree_arg = tree.to_string_lossy().into_owned();
    if git(root, &["worktree", "remove", "--force", &tree_arg], None).is_err() {
        fs::remove_dir_all(tree).map_err(|e| Error::io(tree, e))?;
        let _ = git(root, &["worktree", "prune"], None);
    }
    Ok(())
}

/// Copies the evidence files under `dir` (not symlinks, not `orig`) to `archive`, keeping their layout.
fn archive_logs(base: &Path, dir: &Path, archive: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() || path.file_name().is_some_and(|n| n == "orig") {
            continue;
        }
        if meta.is_dir() {
            archive_logs(base, &path, archive);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| ["out", "log", "txt", "result", "json", "md"].contains(&e))
            && let Ok(rel) = path.strip_prefix(base)
        {
            let target = archive.join(rel);
            if let Some(parent) = target.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::copy(&path, &target);
        }
    }
}

/// Directories `<root>/<parent>/*/<name>`.
fn glob_dirs(root: &Path, parent: &str, name: &str) -> Vec<PathBuf> {
    fs::read_dir(root.join(parent))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join(name))
        .filter(|p| p.is_dir())
        .collect()
}

/// Files `<root>/<parent>/*/<name>`.
fn glob_files(root: &Path, parent: &str, name: &str) -> Vec<PathBuf> {
    fs::read_dir(root.join(parent))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join(name))
        .filter(|p| p.is_file())
        .collect()
}

/// Copies one file, creating its directory.
fn copy_file(from: &Path, to: &Path) -> Result<(), Error> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| Error::io(parent, e))?;
    }
    let _ = fs::copy(from, to).map_err(|e| Error::io(from, e))?;
    Ok(())
}

/// Copies a directory tree (symlinks stay links on Unix), skipping directories named `orig`.
fn copy_tree(from: &Path, to: &Path) -> Result<(), Error> {
    fs::create_dir_all(to).map_err(|e| Error::io(to, e))?;
    for entry in fs::read_dir(from).map_err(|e| Error::io(from, e))? {
        let entry = entry.map_err(|e| Error::io(from, e))?;
        let (src, dst) = (entry.path(), to.join(entry.file_name()));
        let meta = fs::symlink_metadata(&src).map_err(|e| Error::io(&src, e))?;
        if meta.file_type().is_symlink() {
            #[cfg(unix)]
            {
                let target = fs::read_link(&src).map_err(|e| Error::io(&src, e))?;
                let _ = fs::remove_file(&dst);
                std::os::unix::fs::symlink(target, &dst).map_err(|e| Error::io(&dst, e))?;
            }
            #[cfg(not(unix))]
            if src.is_dir() {
                copy_tree(&src, &dst)?;
            } else {
                copy_file(&src, &dst)?;
            }
        } else if meta.is_dir() {
            if entry.file_name() != "orig" {
                copy_tree(&src, &dst)?;
            }
        } else {
            let _ = fs::copy(&src, &dst).map_err(|e| Error::io(&src, e))?;
        }
    }
    Ok(())
}

/// Links `to` at `from`, copying instead where symlinks are not allowed (Windows without the right to create them).
fn link(from: &Path, to: &Path) -> Result<(), Error> {
    link_or_copy(from, to, &symlink)
}

/// Makes `to` available as `from` through `linker`; when the link cannot be made, the read-only input is copied.
fn link_or_copy(
    from: &Path,
    to: &Path,
    linker: &dyn Fn(&Path, &Path) -> io::Result<()>,
) -> Result<(), Error> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| Error::io(parent, e))?;
    }
    match linker(from, to) {
        Ok(()) => Ok(()),
        Err(_) if from.is_dir() => copy_tree(from, to),
        Err(_) => copy_file(from, to),
    }
}

/// A symlink to `from` at `to`.
fn symlink(from: &Path, to: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(from, to)
    }
    #[cfg(windows)]
    {
        if from.is_dir() {
            std::os::windows::fs::symlink_dir(from, to)
        } else {
            std::os::windows::fs::symlink_file(from, to)
        }
    }
}

/// A fresh id for one run: the process id and eight hex digits hashed from the time, a counter and the process id.
#[must_use]
pub fn run_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let pid = std::process::id();
    let hash = sha256_hex(format!("{pid}-{nanos}-{n}").as_bytes());
    format!("{pid}-{}", hash.chars().take(8).collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A file that differs between the trees, and one missing from the worktree, are both named.
    #[test]
    fn verify_names_differences() {
        let base = std::env::temp_dir().join(format!("mutate-wt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (root, tree) = (base.join("root"), base.join("tree"));
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&tree).unwrap();
        for name in ["same", "live", "gone"] {
            fs::write(root.join(name), name).unwrap();
        }
        fs::write(tree.join("same"), "same").unwrap();
        fs::write(tree.join("live"), "a mutant").unwrap();
        let rels: Vec<PathBuf> = ["same", "live", "gone"].iter().map(PathBuf::from).collect();
        let problems = verify_matches(&root, &tree, &rels);
        assert_eq!(problems.len(), 2, "{problems:?}");
        assert!(problems.iter().any(|p| p.starts_with("live:")));
        assert!(problems.iter().any(|p| p.starts_with("gone:")));
    }

    /// Where a symlink is refused the read-only input is copied (a directory or a file); where it works it is linked.
    #[test]
    fn link_falls_back_to_a_copy() {
        let base = std::env::temp_dir().join(format!("mutate-link-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("src/dir/sub")).unwrap();
        fs::write(base.join("src/dir/sub/a.txt"), "a").unwrap();
        fs::write(base.join("src/one.txt"), "one").unwrap();
        let refuse = |_: &Path, _: &Path| Err(io::Error::from(io::ErrorKind::PermissionDenied));
        link_or_copy(&base.join("src/dir"), &base.join("t/dir"), &refuse).unwrap();
        link_or_copy(&base.join("src/one.txt"), &base.join("t/one.txt"), &refuse).unwrap();
        assert_eq!(
            fs::read_to_string(base.join("t/dir/sub/a.txt")).unwrap(),
            "a"
        );
        assert_eq!(fs::read_to_string(base.join("t/one.txt")).unwrap(), "one");
        assert!(
            !fs::symlink_metadata(base.join("t/dir"))
                .unwrap()
                .file_type()
                .is_symlink()
        );
        link(&base.join("src/dir"), &base.join("u/dir")).unwrap();
        assert!(base.join("u/dir/sub/a.txt").is_file());
    }

    /// Run ids differ between calls, so two runs never share a worktree name.
    #[test]
    fn run_ids_are_unique() {
        let ids: std::collections::HashSet<String> = (0..50).map(|_| run_id()).collect();
        assert_eq!(ids.len(), 50);
    }

    /// The archive keeps logs and results, skips `orig` and other extensions, and keeps the layout.
    #[test]
    fn archive_copies_evidence() {
        let base = std::env::temp_dir().join(format!("mutate-arch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let work = base.join("tree/work");
        fs::create_dir_all(work.join("runs/k")).unwrap();
        fs::create_dir_all(work.join("orig")).unwrap();
        fs::write(work.join("runs/k/s.log"), "log").unwrap();
        fs::write(work.join("runs/k/s.result"), "res").unwrap();
        fs::write(work.join("runs/k/big.bin"), "bin").unwrap();
        fs::write(work.join("orig/x.txt"), "o").unwrap();
        let archive = base.join("archive");
        archive_logs(&work, &work, &archive);
        assert!(archive.join("runs/k/s.log").is_file());
        assert!(archive.join("runs/k/s.result").is_file());
        assert!(!archive.join("runs/k/big.bin").exists());
        assert!(!archive.join("orig/x.txt").exists());
    }

    /// A worktree path that already exists is refused untouched: the run did not make it.
    #[test]
    fn create_refuses_an_existing_path() {
        let base = std::env::temp_dir().join(format!("mutate-exists-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let tree = base.join("wt");
        fs::create_dir_all(&tree).unwrap();
        fs::write(tree.join("live.txt"), "another run's file").unwrap();
        let err = create(
            &base,
            &tree,
            &WorktreeSpec::default(),
            &Mutex::new(()),
            &[],
            &base.join("d.txt"),
        )
        .unwrap_err();
        assert!(matches!(err, Error::WorktreeExists(_)), "{err}");
        assert_eq!(
            fs::read_to_string(tree.join("live.txt")).unwrap(),
            "another run's file"
        );
    }
}
