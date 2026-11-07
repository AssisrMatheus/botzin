//! Reduces a `.ter` file to its height samples. The sim reads nothing else of the terrain
//! (`TerrainWorld::from_content` takes `Terrain::heights`; materials, alpha maps and the editor scripts never
//! enter a rule), so the derived file is a valid version 3 `.ter` with the same 256 x 256 heights and everything
//! else empty: no material flags, no material names, no alpha maps, no scripts (INV-NET-010).

use botzin_terrain::{CELLS, TerrainError, parse};

/// Number of material name slots in a `.ter` v3 file.
const NAME_SLOTS: usize = 8;

/// Derives the height-only `.ter` from the original's bytes.
///
/// # Errors
///
/// [`TerrainError`] when the original is not a complete version 3 file.
pub fn derive_terrain(original: &[u8]) -> Result<Vec<u8>, TerrainError> {
    let terrain = parse(original)?;
    let mut out = Vec::with_capacity(1 + CELLS * 3 + NAME_SLOTS + 8);

    out.push(3);
    for height in &terrain.heights {
        out.extend_from_slice(&height.to_le_bytes());
    }
    out.resize(out.len() + CELLS, 0);
    out.resize(out.len() + NAME_SLOTS, 0);
    out.extend_from_slice(&[0; 8]);
    Ok(out)
}
