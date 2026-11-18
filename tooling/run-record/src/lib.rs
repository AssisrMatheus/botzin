//! `run-record`: the run-record key of a suite, and "use the record, else run" under the record lock (T-283).
//!
//! The rules are AGENTS.md "Jobs", "Speed": a run is keyed by the short HEAD hash plus a 16-hex sha256 of everything
//! it reads, and its log and result live in `work/runs/<key>/`. [`key`] computes the key from plain data,
//! [`gather`] reads that data from the repository, [`record`] formats and judges `<suite>.result`, and [`runner`]
//! runs a command under `<suite>.lock`.

pub mod cli;
pub mod gather;
pub mod key;
pub mod record;
pub mod runner;
pub mod slice;
pub mod stats;

use std::io;
use std::path::PathBuf;

/// Everything that can go wrong in the tool.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// A file or directory operation failed.
    #[error("{path}: {source}")]
    Io {
        /// The path being used.
        path: PathBuf,
        /// The underlying error.
        source: io::Error,
    },
    /// A `git` or `agent-browser` helper process could not run or exited with an error.
    #[error("{command}: {detail}")]
    Helper {
        /// The helper command line.
        command: String,
        /// Why it failed.
        detail: String,
    },
    /// The command to run could not be started.
    #[error("cannot start {command}: {source}")]
    Spawn {
        /// The command line.
        command: String,
        /// The underlying error.
        source: io::Error,
    },
    /// Another run held the suite lock for the whole `--wait`.
    #[error("LOCK TIMEOUT: {path} still held after {secs} s")]
    LockTimeout {
        /// The lock file.
        path: PathBuf,
        /// How long the wait lasted, in seconds.
        secs: u64,
    },
    /// No command was given to run.
    #[error("no command to run")]
    EmptyCommand,
}

impl Error {
    /// Wraps an I/O error with the path it happened on.
    pub(crate) fn io(path: impl Into<PathBuf>, source: io::Error) -> Self {
        Self::Io {
            path: path.into(),
            source,
        }
    }
}

/// Scratch directories for the unit tests.
#[cfg(test)]
pub(crate) mod testutil {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// Counter that keeps scratch directory names unique inside one test process.
    static NEXT: AtomicU32 = AtomicU32::new(0);

    /// A scratch directory removed on drop.
    pub(crate) struct Scratch(PathBuf);

    impl Scratch {
        /// Creates an empty directory under the system temp directory.
        pub(crate) fn new() -> Self {
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir =
                std::env::temp_dir().join(format!("run-record-test-{}-{n}", std::process::id()));
            fs::create_dir_all(&dir).expect("create scratch directory");
            Self(dir)
        }

        /// The directory path.
        pub(crate) fn path(&self) -> &Path {
            &self.0
        }

        /// Writes `content` to `rel` below the directory, creating parents.
        pub(crate) fn write(&self, rel: &str, content: &[u8]) {
            let path = self.0.join(rel);
            fs::create_dir_all(path.parent().expect("has parent")).expect("create parents");
            fs::write(path, content).expect("write file");
        }
    }

    impl Drop for Scratch {
        /// Removes the directory tree.
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

/// The exit code of `run` when its own lock wait ran out (T-334). It is not 0 (pass), 1 (fail), 2 (usage or I/O error)
/// or 3 (a run that ended `INVALID`), so a caller never mistakes "no result, the lock was busy" for another outcome.
pub const LOCK_TIMEOUT_EXIT: u8 = 4;

#[cfg(test)]
mod exit_tests {
    use super::{Error, LOCK_TIMEOUT_EXIT};
    use crate::record::INVALID_RUN_EXIT;

    /// The lock-timeout code differs from every other code `run` exits with.
    #[test]
    fn lock_timeout_exit_is_its_own() {
        for taken in [0, 1, 2, INVALID_RUN_EXIT] {
            assert_ne!(i32::from(LOCK_TIMEOUT_EXIT), taken);
        }
        let error = Error::LockTimeout {
            path: "x.lock".into(),
            secs: 1,
        };
        assert!(error.to_string().starts_with("LOCK TIMEOUT"));
    }
}
