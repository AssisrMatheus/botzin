//! The ways a DTS shape can be refused.

use thiserror::Error;

/// Why [`crate::CollisionShape::parse`] refused a file.
#[derive(Clone, Copy, Debug, Error, PartialEq, Eq)]
pub enum ShapeError {
    /// The file or one of its streams ended inside a field.
    #[error("truncated DTS data")]
    Truncated,
    /// The version is outside the memory-buffer layouts this reader handles (22 to 24, stock `smVersion` 24).
    #[error("unsupported DTS version {0}")]
    Version(u32),
    /// A count, index or stream offset is inconsistent.
    #[error("invalid DTS structure: {0}")]
    Structure(&'static str),
    /// The three streams do not carry the same incrementing guard value (`TSShapeAlloc::checkGuard`).
    #[error("DTS guard {0} mismatch")]
    Guard(u32),
    /// A mesh of a type this reader does not parse (skin 1, decal 2 and sorted 3 meshes), found while walking
    /// the mesh list.
    #[error("unsupported DTS mesh type {0}")]
    MeshType(i32),
    /// A collision mesh with more than one frame; its planes would depend on the frame.
    #[error("collision mesh has {0} frames")]
    Frames(i32),
}
