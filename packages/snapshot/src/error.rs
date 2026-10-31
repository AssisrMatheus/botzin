//! Errors of the writer and the reader.

/// Why a snapshot could not be written.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum WriteError {
    /// The snapshot's `schemaVersion` is not the version this crate writes.
    #[error("snapshot schemaVersion {0} is not {expected}", expected = crate::layout::VERSION)]
    Version(u32),
    /// An entity's `defId` or mounted weapon is not a key of the content index.
    #[error("unknown content key {0:?}")]
    UnknownKey(String),
    /// More entities, bots, weapons or tail bytes than the layout's integer fields hold.
    #[error("{0} exceeds the layout's limit")]
    Limit(&'static str),
    /// A bot's team is 0, which the layout reserves for "none".
    #[error("entity {0} has team 0, which the layout reserves for none")]
    Team(u32),
    /// The tail could not be encoded.
    #[error("tail encoding failed")]
    Tail,
}

impl WriteError {
    /// Numeric code the WebAssembly shell reads (0 is success).
    #[must_use]
    pub const fn code(&self) -> u32 {
        match self {
            Self::Version(_) => 3,
            Self::UnknownKey(_) => 4,
            Self::Limit(_) => 5,
            Self::Team(_) => 6,
            Self::Tail => 7,
        }
    }
}

/// Why bytes are not a readable snapshot.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ReadError {
    /// A header field, table or tail lies outside the bytes, or the magic or a size is wrong.
    #[error("malformed snapshot: {0}")]
    Malformed(&'static str),
    /// The version is not [`crate::layout::VERSION`].
    #[error("unsupported snapshot version {0}")]
    Version(u16),
    /// A content index or code does not name anything.
    #[error("{0} code out of range")]
    Code(&'static str),
    /// The tail is not valid `MessagePack` of the expected shape.
    #[error("tail does not decode")]
    Tail,
    /// The tail length is 0 and no previous snapshot was given.
    #[error("tail unchanged but no previous snapshot to take it from")]
    NoPrevious,
}
