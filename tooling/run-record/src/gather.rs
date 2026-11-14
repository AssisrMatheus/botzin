//! Reads the key inputs from the repository and the host.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use crate::Error;
use crate::key::{KeyInputs, ListingEntry, NamedBytes};

/// Runs a helper and returns its stdout.
fn output(command: &mut Command, label: &str) -> Result<Vec<u8>, Error> {
    let out = command.output().map_err(|e| Error::Helper {
        command: label.to_owned(),
        detail: e.to_string(),
    })?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(Error::Helper {
            command: label.to_owned(),
            detail: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
        })
    }
}

/// Runs `git <args>` in `root`.
fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>, Error> {
    output(
        Command::new("git").args(args).current_dir(root),
        &format!("git {}", args.join(" ")),
    )
}

/// The repository root of the current directory (`git rev-parse --show-toplevel`).
///
/// # Errors
///
/// Fails when git is missing or the directory is not in a repository.
pub fn repo_root() -> Result<PathBuf, Error> {
    let out = output(
        Command::new("git").args(["rev-parse", "--show-toplevel"]),
        "git rev-parse --show-toplevel",
    )?;
    Ok(PathBuf::from(String::from_utf8_lossy(&out).trim()))
}

/// Reads a file, giving an empty content when it does not exist.
fn read_or_empty(path: &Path) -> Result<Vec<u8>, Error> {
    match fs::read(path) {
        Ok(bytes) => Ok(bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(Error::io(path, e)),
    }
}

/// Untracked, non-ignored files under `apps/`, `packages/` and `tooling/` with their content.
fn untracked(root: &Path) -> Result<Vec<NamedBytes>, Error> {
    let list = git(
        root,
        &[
            "ls-files",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            "apps",
            "packages",
            "tooling",
        ],
    )?;
    let mut files = Vec::new();
    for name in list.split(|b| *b == 0).filter(|n| !n.is_empty()) {
        let name = String::from_utf8_lossy(name).into_owned();
        // A file that vanished or is a directory-like entry (a nested repository) hashes as absent.
        let content = fs::read(root.join(&name)).unwrap_or_default();
        files.push((name, content));
    }
    Ok(files)
}

/// Built `packages/*/dist/*.wasm` files with their content.
fn wasm(root: &Path) -> Result<Vec<NamedBytes>, Error> {
    let packages = root.join("packages");
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(&packages) else {
        return Ok(files);
    };
    for package in entries.flatten() {
        let Ok(dist) = fs::read_dir(package.path().join("dist")) else {
            continue;
        };
        for file in dist.flatten() {
            let path = file.path();
            if path.extension().is_some_and(|ext| ext == "wasm") {
                let name = format!(
                    "packages/{}/dist/{}",
                    package.file_name().to_string_lossy(),
                    file.file_name().to_string_lossy()
                );
                files.push((name, fs::read(&path).map_err(|e| Error::io(&path, e))?));
            }
        }
    }
    Ok(files)
}

/// The first line of `agent-browser --version`, or `absent` when it cannot run.
fn browser_version() -> String {
    let mut command = if cfg!(windows) {
        let mut c = Command::new("cmd");
        let _ = c.args(["/C", "agent-browser", "--version"]);
        c
    } else {
        let mut c = Command::new("agent-browser");
        let _ = c.arg("--version");
        c
    };
    output(&mut command, "agent-browser --version")
        .ok()
        .and_then(|out| {
            String::from_utf8_lossy(&out)
                .lines()
                .find(|l| !l.trim().is_empty())
                .map(|l| l.trim().to_owned())
        })
        .unwrap_or_else(|| "absent".to_owned())
}

/// Adds the size-and-mtime entries of `path` (recursively for a directory) to `out`.
///
/// A symbolic link is never followed (T-308): it is listed once, as `<path> -> <target>`, with the link's own size and
/// mtime. A Proton prefix holds `pfx -> .` and `dosdevices/z: -> /`, which a following walk never finishes.
fn list_path(root: &Path, path: &Path, out: &mut Vec<ListingEntry>) {
    let shown = path
        .strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => {
            let target = fs::read_link(path)
                .map(|t| t.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            out.push(ListingEntry {
                path: format!("{shown} -> {target}"),
                size: Some(meta.len()),
                mtime_ns: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_nanos()),
            });
        }
        Ok(meta) if meta.is_dir() => {
            if let Ok(entries) = fs::read_dir(path) {
                for entry in entries.flatten() {
                    list_path(root, &entry.path(), out);
                }
            }
        }
        Ok(meta) => out.push(ListingEntry {
            path: shown,
            size: Some(meta.len()),
            mtime_ns: meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos()),
        }),
        Err(_) => out.push(ListingEntry {
            path: shown,
            size: None,
            mtime_ns: None,
        }),
    }
}

/// The size-and-mtime listing of the given `work/` inputs (a missing input is listed as missing).
#[must_use]
pub fn work_listing(root: &Path, inputs: &[PathBuf]) -> Vec<ListingEntry> {
    let mut out = Vec::new();
    for input in inputs {
        list_path(root, &root.join(input), &mut out);
    }
    out
}

/// Gathers every key input for the repository at `root`.
///
/// # Errors
///
/// Fails when git cannot run or a file cannot be read.
pub fn gather(root: &Path, adapter: &str, work_inputs: &[PathBuf]) -> Result<KeyInputs, Error> {
    let head = String::from_utf8_lossy(&git(root, &["rev-parse", "--short", "HEAD"])?)
        .trim()
        .to_owned();
    Ok(KeyInputs {
        head,
        diff: git(root, &["diff", "HEAD", "--binary"])?,
        untracked: untracked(root)?,
        lockfiles: vec![
            (
                "Cargo.lock".to_owned(),
                read_or_empty(&root.join("Cargo.lock"))?,
            ),
            (
                "pnpm-lock.yaml".to_owned(),
                read_or_empty(&root.join("pnpm-lock.yaml"))?,
            ),
        ],
        wasm: wasm(root)?,
        browser: browser_version(),
        adapter: adapter.to_owned(),
        listing: work_listing(root, work_inputs),
    })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    use super::{gather, work_listing};
    use crate::key::compute_key;
    use crate::testutil::Scratch;

    /// Runs git in `dir`, panicking on failure.
    fn run_git(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .args(args)
            .current_dir(dir)
            .status()
            .expect("git runs");
        assert!(status.success(), "git {args:?}");
    }

    /// A repository with one commit and the inputs a key reads.
    fn repo() -> Scratch {
        let dir = Scratch::new();
        run_git(dir.path(), &["init", "-q"]);
        dir.write("Cargo.lock", b"lock");
        dir.write("tracked.txt", b"one");
        run_git(dir.path(), &["add", "."]);
        run_git(
            dir.path(),
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-q",
                "-m",
                "init",
            ],
        );
        dir
    }

    /// The key of the repository now.
    fn key(dir: &Scratch, adapter: &str, inputs: &[PathBuf]) -> String {
        compute_key(&gather(dir.path(), adapter, inputs).expect("gather")).id()
    }

    /// Every input the gatherer reads changes the key, and an unrelated file does not.
    #[test]
    fn each_gathered_input_changes_the_key() {
        let dir = repo();
        let inputs = [PathBuf::from("work/converted")];
        let base = key(&dir, "gpu", &inputs);
        assert_eq!(base, key(&dir, "gpu", &inputs), "stable");

        assert_ne!(base, key(&dir, "swiftshader", &inputs), "adapter");

        dir.write("README.txt", b"not under a keyed directory");
        assert_eq!(
            base,
            key(&dir, "gpu", &inputs),
            "root files outside the key are ignored"
        );

        dir.write("tracked.txt", b"two");
        let edited = key(&dir, "gpu", &inputs);
        assert_ne!(base, edited, "uncommitted edit");

        dir.write("apps/game/new.ts", b"x");
        let untracked = key(&dir, "gpu", &inputs);
        assert_ne!(edited, untracked, "untracked file");

        dir.write("Cargo.lock", b"lock2");
        let cargo = key(&dir, "gpu", &inputs);
        assert_ne!(untracked, cargo, "Cargo.lock");

        dir.write("pnpm-lock.yaml", b"p");
        let pnpm = key(&dir, "gpu", &inputs);
        assert_ne!(cargo, pnpm, "pnpm-lock.yaml");

        dir.write("packages/m/dist/m.wasm", b"wasm");
        let wasm = key(&dir, "gpu", &inputs);
        assert_ne!(pnpm, wasm, "built wasm");

        dir.write("work/converted/a.bin", b"abc");
        let listed = key(&dir, "gpu", &inputs);
        assert_ne!(wasm, listed, "work input appears");

        dir.write("work/converted/a.bin", b"abcd");
        assert_ne!(listed, key(&dir, "gpu", &inputs), "work input size");
    }

    /// A work input's mtime alone changes its listing; a missing input is listed as missing.
    #[test]
    fn listing_sees_mtime_and_missing() {
        let dir = Scratch::new();
        dir.write("work/x/a", b"abc");
        let inputs = [PathBuf::from("work/x"), PathBuf::from("work/none")];
        let before = work_listing(dir.path(), &inputs);
        assert_eq!(before.len(), 2);
        assert_eq!(before.iter().filter(|e| e.size.is_none()).count(), 1);

        let file = fs::OpenOptions::new()
            .write(true)
            .open(dir.path().join("work/x/a"))
            .expect("open");
        file.set_modified(std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(5))
            .expect("set mtime");
        assert_ne!(before, work_listing(dir.path(), &inputs));
    }

    /// A self-loop link and a link to `/` are each listed once as a link and never followed (T-308).
    #[cfg(unix)]
    #[test]
    fn listing_does_not_follow_symlinks() {
        use std::os::unix::fs::symlink;

        let dir = Scratch::new();
        dir.write("work/pfx/real.txt", b"abc");
        let base = dir.path().join("work/pfx");
        symlink(".", base.join("pfx")).expect("loop link");
        fs::create_dir_all(base.join("dosdevices")).expect("dir");
        symlink("/", base.join("dosdevices/z:")).expect("root link");
        let listing = work_listing(dir.path(), &[PathBuf::from("work/pfx")]);
        let mut paths: Vec<&str> = listing.iter().map(|e| e.path.as_str()).collect();
        paths.sort_unstable();
        assert_eq!(
            paths,
            [
                "work/pfx/dosdevices/z: -> /",
                "work/pfx/pfx -> .",
                "work/pfx/real.txt"
            ]
        );
    }
}
