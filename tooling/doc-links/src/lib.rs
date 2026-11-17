//! `doc-links`: the links between code, tests and docs, checked and added to the code graph
//! (`docs/architecture/doc-links.md`).
//!
//! Code and tests cite docs (`docs/<path>.md#<heading>`, `T-NNN`, `INV-<DOMAIN>-NNN`, `ADR NNNN`); specs name the
//! code they govern in a `Covers` section; docs mention code paths. [`scan`] finds citations and whether each sits
//! in code, a unit test or an end-to-end test, [`markdown`] reads
//! documents, [`catalog`] indexes what exists, [`check`] resolves and validates, [`repo`] reads the repository and
//! the staged commit, [`graph`] adds the links to `graphify-out/graph.json`, and [`report`] prints the results.

pub mod catalog;
pub mod check;
pub mod graph;
pub mod markdown;
pub mod paths;
pub mod repo;
pub mod report;
pub mod scan;

use std::io;
use std::path::PathBuf;

/// Everything that can go wrong in the tool, other than the broken links it reports.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// A file operation failed.
    #[error("{path}: {source}")]
    Io {
        /// The path being used.
        path: PathBuf,
        /// The underlying error.
        source: io::Error,
    },
    /// `git` could not run or exited with an error.
    #[error("{command}: {detail}")]
    Git {
        /// The git command line.
        command: String,
        /// Why it failed.
        detail: String,
    },
    /// The graph file is not the JSON graphify writes.
    #[error("{path}: {detail}")]
    Graph {
        /// The graph file.
        path: PathBuf,
        /// What is wrong with it.
        detail: String,
    },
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
