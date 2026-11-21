//! The one error type of the importer: every way a source can fail to give a value.

use crate::exe::ExeError;

/// Why a value could not be read from the original's scripts, mission file or executable.
#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    /// A source file the importer needs was not loaded.
    #[error("source `{0}` is not loaded")]
    MissingSource(String),
    /// An anchor text was not found where the importer looks for the value it introduces.
    #[error("{path}: anchor `{anchor}` not found")]
    AnchorNotFound {
        /// Script or mission path, relative to the scripts root.
        path: String,
        /// The text that was searched.
        anchor: String,
    },
    /// The text at a position is not the kind of value expected there.
    #[error("{path}:{line}: expected {expected}")]
    BadValue {
        /// Script or mission path.
        path: String,
        /// 1-based line.
        line: usize,
        /// What the importer wanted to read.
        expected: String,
    },
    /// Two sources disagree, or a count does not hold.
    #[error("{0}")]
    Inconsistent(String),
    /// The executable could not be parsed or a constant is out of range.
    #[error(transparent)]
    Exe(#[from] ExeError),
    /// A file could not be read.
    #[error("reading {path}: {source}")]
    Io {
        /// The file.
        path: String,
        /// The operating-system error.
        source: std::io::Error,
    },
    /// The generated content could not be serialised or the committed fixture parsed.
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}
