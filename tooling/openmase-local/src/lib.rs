//! Reproducible staging, building, database seeding, server lifecycle and optional client launching for the local
//! `Botzin.OpenMASE` runtime under `work/openmase-local/`.
//!
//! All original assets and vendored sources under `vendor/` are read-only (spec: docs/architecture/reverse-engineering.md#safety). Every build artifact,
//! staged game copy, SQLite database and log stays under `work/` (spec: docs/specs/release/versions.md#static-release-staging), and the normal offline launch
//! (`-mase none`) is preserved alongside optional local `OpenMASE` launches (spec: docs/architecture/reverse-engineering.md#safety, `INV-PLATFORM-005`).

pub mod cli;
pub mod db;
pub mod launch;
pub mod md5;
pub mod server;
pub mod stage;

use std::io;
use std::path::{Component, Path, PathBuf};

use thiserror::Error;

/// Exit code used when waiting for `work/.proton.lock` times out.
pub const LOCK_TIMEOUT_EXIT: u8 = 75;

/// Failure returned by `openmase-local` operations.
#[derive(Debug, Error)]
pub enum Error {
    /// Could not locate the repository root (`pnpm-workspace.yaml`).
    #[error("repository root not found from `{}` (no pnpm-workspace.yaml ancestor)", .0.display())]
    RootNotFound(PathBuf),
    /// Requested output directory is not inside `<repo>/work/`.
    #[error(
        "output directory `{out}` must be inside `{work}` (spec: docs/specs/release/versions.md#static-release-staging)"
    )]
    OutputOutsideWork {
        /// Requested output path.
        out: String,
        /// Repository `work/` root.
        work: String,
    },
    /// Required vendored source or original install asset is missing.
    #[error("missing required input `{path}` ({hint})")]
    MissingInput {
        /// Repository-relative or absolute path that was expected.
        path: String,
        /// Actionable hint for the user.
        hint: String,
    },
    /// An I/O error occurred on a specific path.
    #[error("I/O error on `{path}`: {source}")]
    Io {
        /// Path involved in the failing I/O call.
        path: String,
        /// Underlying I/O error.
        #[source]
        source: io::Error,
    },
    /// Spawning an external tool (`go`, `sqlite3`, `umu-run`, `wine`, `botzin.patch.exe`) failed.
    #[error("failed to start `{program}`: {source}")]
    Spawn {
        /// Program name or path.
        program: String,
        /// Underlying spawn error.
        #[source]
        source: io::Error,
    },
    /// An external tool exited with a non-zero status.
    #[error("`{command}` failed (exit {code:?}): {detail}")]
    CommandFailed {
        /// Command summary.
        command: String,
        /// Exit code if available.
        code: Option<i32>,
        /// Captured stderr or stdout snippet.
        detail: String,
    },
    /// Waiting for `work/.proton.lock` exceeded the configured limit.
    #[error("timed out waiting {secs}s for lock `{path}`")]
    LockTimeout {
        /// Lock file path.
        path: String,
        /// Wait limit in seconds.
        secs: u64,
    },
    /// Waiting for `OpenMASE` server listeners timed out.
    #[error(
        "timed out waiting {secs}s for OpenMASE ports (TCP 33600/33650/27999, UDP 28002); see `{log}`"
    )]
    ServerReadyTimeout {
        /// Wait limit in seconds.
        secs: u64,
        /// Log file path.
        log: String,
    },
    /// Invalid CLI arguments or configuration.
    #[error("{0}")]
    Usage(String),
}

impl Error {
    /// Wraps an `io::Error` with the path that failed.
    #[must_use]
    pub fn io(path: &Path, source: io::Error) -> Self {
        Self::Io {
            path: path.display().to_string(),
            source,
        }
    }
}

/// Canonical repository and runtime paths derived from a repository root and an output directory inside `work/`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Layout {
    /// Repository root containing `pnpm-workspace.yaml`.
    pub root: PathBuf,
    /// Runtime output directory inside `<root>/work/` (default `<root>/work/openmase-local`).
    pub out: PathBuf,
}

impl Layout {
    /// Constructs a layout, verifying that `out` resolves strictly inside `<root>/work/` (spec: docs/specs/release/versions.md#static-release-staging).
    ///
    /// # Errors
    ///
    /// Returns [`Error::OutputOutsideWork`] when `out` is outside `<root>/work/`.
    pub fn new(root: &Path, out: &Path) -> Result<Self, Error> {
        let root_norm = normalize_path(root);
        let work_norm = root_norm.join("work");
        let out_abs = if out.is_absolute() {
            out.to_path_buf()
        } else {
            root_norm.join(out)
        };
        let out_norm = normalize_path(&out_abs);
        if !out_norm.starts_with(&work_norm) || out_norm == work_norm {
            return Err(Error::OutputOutsideWork {
                out: out_norm.display().to_string(),
                work: work_norm.display().to_string(),
            });
        }
        Ok(Self {
            root: root_norm,
            out: out_norm,
        })
    }

    /// Default layout rooted at `root` with output `<root>/work/openmase-local`.
    ///
    /// # Errors
    ///
    /// Propagates [`Self::new`].
    pub fn default_for(root: &Path) -> Result<Self, Error> {
        let out = Path::new("work").join("openmase-local");
        Self::new(root, &out)
    }

    /// Vendored `Botzin.OpenMASE` Go source directory (`vendor/Botzin.OpenMASE/src`).
    #[must_use]
    pub fn vendor_openmase_src(&self) -> PathBuf {
        self.root.join("vendor").join("Botzin.OpenMASE").join("src")
    }

    /// Vendored `Botzin.OpenMASE` `.env.example` file.
    #[must_use]
    pub fn vendor_env_example(&self) -> PathBuf {
        self.vendor_openmase_src().join(".env.example")
    }

    /// Vendored `Botzin.OpenMASE` items seed SQL (`vendor/Botzin.OpenMASE/sql/items.sql`).
    #[must_use]
    pub fn vendor_items_sql(&self) -> PathBuf {
        self.root
            .join("vendor")
            .join("Botzin.OpenMASE")
            .join("sql")
            .join("items.sql")
    }

    /// Vendored retail install directory under `vendor/Botzin!!!`.
    #[must_use]
    pub fn vendor_game_install(&self) -> PathBuf {
        self.root
            .join("vendor")
            .join("Botzin!!!")
            .join("drive_c")
            .join("Program Files (x86)")
            .join("Green Land Studios")
            .join("BOTZIN")
    }

    /// Vendored patch overlay directory (`vendor/Botzin!!!/Install/patch_install`).
    #[must_use]
    pub fn vendor_patch_install(&self) -> PathBuf {
        self.root
            .join("vendor")
            .join("Botzin!!!")
            .join("Install")
            .join("patch_install")
    }

    /// Built `OpenMASE` binary path (`<out>/bin/openmase` or `openmase.exe` on Windows).
    #[must_use]
    pub fn server_bin(&self) -> PathBuf {
        let name = if cfg!(windows) {
            "openmase.exe"
        } else {
            "openmase"
        };
        self.out.join("bin").join(name)
    }

    /// Runtime server working directory (`<out>/server`).
    #[must_use]
    pub fn server_dir(&self) -> PathBuf {
        self.out.join("server")
    }

    /// Runtime `.env` path (`<out>/server/.env`).
    #[must_use]
    pub fn server_env(&self) -> PathBuf {
        self.server_dir().join(".env")
    }

    /// Runtime SQLite database path (`<out>/server/botzin.db`).
    #[must_use]
    pub fn db_path(&self) -> PathBuf {
        self.server_dir().join("botzin.db")
    }

    /// Server PID file path (`<out>/server/openmase.pid`).
    #[must_use]
    pub fn pid_path(&self) -> PathBuf {
        self.server_dir().join("openmase.pid")
    }

    /// Server log file path (`<out>/logs/openmase.log`).
    #[must_use]
    pub fn log_path(&self) -> PathBuf {
        self.out.join("logs").join("openmase.log")
    }

    /// Staged game directory (`<out>/game`).
    #[must_use]
    pub fn game_dir(&self) -> PathBuf {
        self.out.join("game")
    }

    /// Staged patched game executable (`<out>/game/botzin.patch.exe`).
    #[must_use]
    pub fn game_exe(&self) -> PathBuf {
        self.game_dir().join("botzin.patch.exe")
    }

    /// Optional `OpenMASE` preferences script (`<out>/game/base/prefs-openmase.cs`).
    #[must_use]
    pub fn prefs_openmase(&self) -> PathBuf {
        self.game_dir().join("base").join("prefs-openmase.cs")
    }

    /// Shared repository Proton/Wine lock (`work/.proton.lock`).
    #[must_use]
    pub fn proton_lock(&self) -> PathBuf {
        self.root.join("work").join(".proton.lock")
    }

    /// Default per-runtime Proton/Wine prefix (`<out>/proton-prefix`).
    #[must_use]
    pub fn default_prefix(&self) -> PathBuf {
        self.out.join("proton-prefix")
    }

    /// Formats `path` relative to `self.root` with forward slashes when inside the repository.
    #[must_use]
    pub fn rel(&self, path: &Path) -> String {
        let shown = path.strip_prefix(&self.root).unwrap_or(path);
        forward_slashes(shown)
    }
}

/// Walks ancestors of `start` to find the repository root containing `pnpm-workspace.yaml`.
///
/// # Errors
///
/// Returns [`Error::RootNotFound`] if no ancestor contains `pnpm-workspace.yaml`.
pub fn find_root(start: &Path) -> Result<PathBuf, Error> {
    let mut cur = normalize_path(start);
    loop {
        if cur.join("pnpm-workspace.yaml").is_file() {
            return Ok(cur);
        }
        let Some(parent) = cur.parent() else {
            return Err(Error::RootNotFound(start.to_path_buf()));
        };
        cur = parent.to_path_buf();
    }
}

/// Lexically normalizes `.` and `..` components without requiring the path to exist on disk.
#[must_use]
pub fn normalize_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push(comp.as_os_str());
                }
            }
            Component::RootDir | Component::Prefix(_) | Component::Normal(_) => {
                out.push(comp.as_os_str());
            }
        }
    }
    out
}

/// Renders a path with forward slashes so output is deterministic across Windows, Linux and macOS.
#[must_use]
pub fn forward_slashes(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::{Error, Layout, normalize_path};

    /// Rejects output directories outside `<root>/work/` (spec: docs/specs/release/versions.md#static-release-staging).
    #[test]
    fn layout_refuses_output_outside_work() {
        let root = PathBuf::from("repo");
        assert!(Layout::default_for(&root).is_ok());
        assert!(matches!(
            Layout::new(&root, Path::new("work")),
            Err(Error::OutputOutsideWork { .. })
        ));
        assert!(matches!(
            Layout::new(&root, Path::new("vendor/Botzin.OpenMASE")),
            Err(Error::OutputOutsideWork { .. })
        ));
        assert!(matches!(
            Layout::new(&root, Path::new("work/../outside")),
            Err(Error::OutputOutsideWork { .. })
        ));
    }

    /// Lexical normalization collapses `.` and `..` segments.
    #[test]
    fn normalize_collapses_dot_segments() {
        let p = normalize_path(&PathBuf::from("a").join("b").join("..").join(".").join("c"));
        assert_eq!(p, PathBuf::from("a").join("c"));
    }
}
