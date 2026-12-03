//! Documents for tests and benchmarks that need no original file: the committed MVP content pack, a flat `.ter`
//! with materials and scripts (so the derivation has something to strip), and a box shape (with a visual mesh)
//! for each static the map names (spec: docs/specs/release/versions.md#static-release-staging).

use botzin_dts_collision::fixture::BoxShape;
use botzin_terrain::CELLS;

use crate::docs::{DeriveError, Originals, map_has_terrain, shape_keys};

/// The MVP content pack.
pub const CONTENT: &str = include_str!("../../../packages/game-schema/fixtures/content.mvp.json");

/// A flat `.ter` v3 file with one material, an opacity map and a texture script.
#[must_use]
pub fn terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, CELLS));
    bytes.extend_from_slice(&[4, 0, 0, 0, b'p', b'a', b'i', b'n']);
    bytes.extend_from_slice(&[0; 4]);
    bytes
}

/// The synthetic originals of map `world_1`.
///
/// # Errors
///
/// [`DeriveError::Content`] when the content has no `world_1` statics.
pub fn originals() -> Result<Originals, DeriveError> {
    originals_of("world_1")
}

/// The synthetic originals of map `map_id`: a box for each shape its statics name.
///
/// # Errors
///
/// [`DeriveError::Content`] when the content has no such map or its statics are malformed.
pub fn originals_of(map_id: &str) -> Result<Originals, DeriveError> {
    let keys = shape_keys(CONTENT.as_bytes(), map_id)?;
    let shapes = keys
        .into_iter()
        .zip(0_u8..)
        .map(|(key, index)| {
            let size = f32::from(index) + 1.0;

            (
                key,
                BoxShape::new([-size, -size, 0.0], [size, size, size]).bytes(),
            )
        })
        .collect();

    let terrain_bytes = if map_has_terrain(CONTENT.as_bytes(), map_id)? {
        terrain()
    } else {
        Vec::new()
    };

    Ok(Originals {
        content: CONTENT.as_bytes().to_vec(),
        terrain: terrain_bytes,
        shapes,
    })
}
