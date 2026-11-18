//! `mutate`: runs a task's fixed mutation oracle (T-397).
//!
//! A validator draws a mutant list once (`docs/architecture/validation.md`, "Validator rounds"); this tool applies one
//! mutant at a time, runs the task's check, and reports KILLED or SURVIVED with the first failing line, the duration and
//! the log. [`list`] parses and checks the anchors, [`snapshot`] keeps and verifies the target files byte for byte,
//! [`exec`] runs a check as a child the tool can stop, [`runner`] is the mutant loop, [`plan`] shards and merges,
//! [`worktree`] makes the scope-only worktrees, [`equivalent`] judges survivors, and [`cli`] is the command line.

pub mod cli;
pub mod equivalent;
pub mod exec;
pub mod list;
pub mod plan;
pub mod runner;
pub mod snapshot;
pub mod worktree;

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
    /// The mutant list is not valid.
    #[error("mutant list: {0}")]
    List(String),
    /// Anchors do not match the tree as the list says they must.
    #[error("anchors: {}", .0.join("; "))]
    Anchors(Vec<String>),
    /// A target file differs from its snapshot where it must not.
    #[error("snapshot: {}", .0.join("; "))]
    Snapshot(Vec<String>),
    /// A helper process (`git`, `pnpm`) failed.
    #[error("{command}: {detail}")]
    Helper {
        /// The command line.
        command: String,
        /// Why it failed.
        detail: String,
    },
    /// The baseline check (no mutant) failed, so no result would mean anything.
    #[error("baseline check failed in {label}: {detail}")]
    Baseline {
        /// The tree the baseline ran in.
        label: String,
        /// The first failing line and the log.
        detail: String,
    },
    /// A check was ended from outside (`run-record` recorded `status: killed`, a SIGKILL or the memory kill), so its
    /// verdict would be false.
    #[error("{what}: the check was killed from outside twice (run-record status: killed, a memory kill?); the result is invalid, run it again (log {})", .log.display())]
    Invalid {
        /// The mutant id or `baseline`.
        what: String,
        /// The log of the second attempt.
        log: PathBuf,
    },
    /// The worktree path already exists, so this run did not create it and must not remove it.
    #[error("{} exists and was not created by this run; it is left alone", .0.display())]
    WorktreeExists(PathBuf),
    /// A usage error.
    #[error("{0}")]
    Usage(String),
}

impl Error {
    /// Wraps an I/O error with the path it happened on.
    pub fn io(path: impl Into<PathBuf>, source: io::Error) -> Self {
        Self::Io {
            path: path.into(),
            source,
        }
    }
}
