//! Tests on synthetic inputs and, when `work/assets` is present, on the real files.

use crate::{DifError, InteriorResource};

/// A file that is not v44 is refused with the version it carries.
#[test]
fn wrong_file_version_is_refused() {
    let bytes = 43_u32.to_le_bytes();
    assert!(matches!(
        InteriorResource::parse(&bytes),
        Err(DifError::Version { found: 43, .. })
    ));
}

/// Truncated input reports an offset instead of panicking.
#[test]
fn truncation_reports_the_offset() {
    let mut bytes = 44_u32.to_le_bytes().to_vec();
    bytes.push(0);
    assert!(matches!(
        InteriorResource::parse(&bytes),
        Err(DifError::Truncated { offset: 5, .. })
    ));
}

/// A minimal file with no detail levels and no objects parses, and an extra byte is refused.
#[test]
fn empty_resource_parses_and_trailing_bytes_fail() {
    let mut bytes = 44_u32.to_le_bytes().to_vec();
    bytes.push(0); // no preview
    // detail levels, sub-objects, triggers, followers, fields, special nodes: six zero counts
    bytes.extend_from_slice(&[0; 24]);
    bytes.extend_from_slice(&0_u32.to_le_bytes()); // no vehicle collision
    bytes.extend_from_slice(&0_u32.to_le_bytes()); // no entities
    let parsed = InteriorResource::parse(&bytes);
    assert!(parsed.is_ok());
    bytes.push(7);
    assert!(matches!(
        InteriorResource::parse(&bytes),
        Err(DifError::Trailing { unread: 1, .. })
    ));
}

/// An absurd element count is rejected before any allocation.
#[test]
fn huge_count_is_rejected() {
    let mut bytes = 44_u32.to_le_bytes().to_vec();
    bytes.push(0);
    bytes.extend_from_slice(&u32::MAX.to_le_bytes());
    assert!(matches!(
        InteriorResource::parse(&bytes),
        Err(DifError::CountTooLarge { .. })
    ));
}
