//! The one error type of the asset pack: every way an input can be unreadable or an output can fail its check.

use std::path::PathBuf;

/// Why a source could not be read, an asset could not be produced, or a produced asset failed its check.
#[derive(Debug, thiserror::Error)]
pub enum PackError {
    /// A file or directory could not be read or written.
    #[error("{path}: {source}")]
    Io {
        /// The path involved.
        path: PathBuf,
        /// The operating system's error.
        source: std::io::Error,
    },
    /// A script, mission or list file does not have the shape the parser expects.
    #[error("{path}:{line}: {what}")]
    Parse {
        /// Path relative to the scripts or assets root.
        path: String,
        /// 1-based line, 0 when the whole file is at fault.
        line: usize,
        /// What was expected.
        what: String,
    },
    /// A root datablock of the MVP is not defined in any script.
    #[error("root datablock `{0}` is not defined in the decompiled scripts")]
    MissingRoot(String),
    /// A converted or copied output failed its check.
    #[error("{path}: {what}")]
    Check {
        /// The output path, relative to the output root.
        path: String,
        /// What failed.
        what: String,
    },
    /// An external tool the pack reuses (`dts-to-gltf`) could not run or reported a failure.
    #[error("{tool}: {what}")]
    Tool {
        /// The tool's name.
        tool: String,
        /// What went wrong.
        what: String,
    },
    /// The command line asked for something refused (an output outside `work/`).
    #[error("{0}")]
    Refused(String),
}

impl PackError {
    /// An [`PackError::Io`] for `path`.
    pub fn io(path: impl Into<PathBuf>, source: std::io::Error) -> Self {
        Self::Io {
            path: path.into(),
            source,
        }
    }
}
