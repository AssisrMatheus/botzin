//! The ways a DIF read fails. Every failure names the byte offset it happened at.

use thiserror::Error;

/// A DIF could not be read.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum DifError {
    /// The file ended before a field was complete.
    #[error("truncated at byte {offset}: wanted {wanted} more byte(s), {left} left")]
    Truncated {
        /// Offset of the field that could not be read.
        offset: usize,
        /// Bytes the field needed.
        wanted: usize,
        /// Bytes that remained.
        left: usize,
    },
    /// A count field promises more elements than the rest of the file could hold.
    #[error("count {count} at byte {offset} cannot fit in the {left} byte(s) left")]
    CountTooLarge {
        /// Offset of the count field.
        offset: usize,
        /// The count read.
        count: u32,
        /// Bytes that remained after the count.
        left: usize,
    },
    /// A version word is not the one the engine accepts.
    #[error("{what} version {found} at byte {offset}, expected {expected}")]
    Version {
        /// Which version word.
        what: &'static str,
        /// Offset of the word.
        offset: usize,
        /// Value read.
        found: u32,
        /// Value the engine requires.
        expected: u32,
    },
    /// A reserved "future expansion" word the engine requires to be zero was not.
    #[error("reserved word at byte {offset} is {found}, expected 0")]
    Reserved {
        /// Offset of the word.
        offset: usize,
        /// Value read.
        found: u32,
    },
    /// A tagged block (sub-object key) is not one the engine knows.
    #[error("unknown {what} {found} at byte {offset}")]
    UnknownTag {
        /// Which tag.
        what: &'static str,
        /// Offset of the tag.
        offset: usize,
        /// Value read.
        found: u32,
    },
    /// The embedded PNG is malformed.
    #[error("bad PNG at byte {offset}: {reason}")]
    Png {
        /// Offset where the PNG starts.
        offset: usize,
        /// What was wrong.
        reason: &'static str,
    },
    /// Bytes remain after the resource's last field.
    #[error("{unread} unread byte(s) after the resource, starting at byte {offset}")]
    Trailing {
        /// Offset of the first unread byte.
        offset: usize,
        /// How many bytes were left.
        unread: usize,
    },
    /// An index in the file points outside the table it indexes.
    #[error("{what}: index {index} outside table of {len}")]
    Index {
        /// Which table.
        what: &'static str,
        /// The index.
        index: usize,
        /// The table's length.
        len: usize,
    },
}
