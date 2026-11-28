//! What happened to each asset of the pack.

use crate::plan::Asset;

/// Detail note appended to a shape's outcome when its `.glb` was reconverted because its input fingerprint changed.
pub const RECONVERTED_NOTE: &str = "reconverted (fingerprint changed)";

/// What happened to one asset.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Converted to a renderer format; `output` is relative to the output root.
    Converted {
        /// The output file.
        output: String,
        /// What the check measured.
        detail: String,
    },
    /// Copied unchanged because it already is a renderer format.
    Copied {
        /// The output file.
        output: String,
        /// What the check measured.
        detail: String,
    },
    /// Carried inside another asset's output (a `.dsq` inside its shape's `.glb`).
    Merged {
        /// The output file that holds it.
        output: String,
        /// What the check measured.
        detail: String,
    },
    /// The original file is loaded as it is by a named loader.
    Direct {
        /// The loader.
        loader: String,
        /// What the check measured.
        detail: String,
    },
    /// Needs a task that has not run yet.
    Waiting {
        /// The task.
        task: String,
    },
    /// The install has no such file, so the original cannot load it either.
    Absent,
    /// Production or the check failed.
    Failed {
        /// Why.
        why: String,
    },
}

/// An asset with its outcome.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    /// The asset.
    pub asset: Asset,
    /// What happened to it.
    pub outcome: Outcome,
}
