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
    /// A mission file has no `TerrainBlock`; the simulation loads terrain only (`world_2`, T-239).
    #[error(
        "{stem}.mis has no TerrainBlock: the mission is interior-only and is not imported until T-239 (interior collision)"
    )]
    NoTerrain {
        /// The mission stem.
        stem: String,
    },
    /// The generated content could not be serialised or the committed fixture parsed.
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}
