//! Reader for version 3 Torque terrain files.
//!
//! Layout: `terrain/terrData.cc:constructTerrainFile` in the stock TGE reference.

use thiserror::Error;

pub mod ffi;
pub mod foliage;
mod foliage_content;
pub mod foliage_ground;
pub mod lod;

/// Side length of the periodic height field.
pub const SIDE: usize = 256;
/// Number of entries in each field.
pub const CELLS: usize = SIDE * SIDE;
/// Maximum number of material layers.
pub const MATERIALS: usize = 8;

/// Terrain as stored on disk; heights are unsigned 11.5 fixed-point values.
#[derive(Debug, PartialEq, Eq)]
pub struct Terrain {
    /// Height samples in row-major order.
    pub heights: Vec<u16>,
    /// Packed base material indices and persisted flags.
    pub material_flags: Vec<u8>,
    /// Material paths in layer order.
    pub material_names: Vec<String>,
    /// One opacity field per material.
    pub alpha_maps: Vec<Vec<u8>>,
    /// Editor texture generator script bytes.
    pub texture_script: Vec<u8>,
    /// Editor heightfield generator script bytes.
    pub heightfield_script: Vec<u8>,
}

impl Terrain {
    /// Smallest and largest raw height sample, `(0, 0)` for an empty field (never the case after [`parse`]).
    #[must_use]
    pub fn height_range(&self) -> (u16, u16) {
        let low = self.heights.iter().copied().min().unwrap_or_default();
        let high = self.heights.iter().copied().max().unwrap_or_default();
        (low, high)
    }
}

/// Invalid terrain input.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum TerrainError {
    /// The file ended in a field.
    #[error("truncated terrain data")]
    Truncated,
    /// The file is not version 3.
    #[error("unsupported terrain version")]
    Version,
    /// A material path is not UTF-8.
    #[error("invalid material name")]
    Name,
    /// The file has extra data.
    #[error("trailing terrain data")]
    Trailing,
}

/// Advances over a checked range of input bytes.
fn take<'a>(input: &mut &'a [u8], count: usize) -> Result<&'a [u8], TerrainError> {
    let (head, tail) = input
        .split_at_checked(count)
        .ok_or(TerrainError::Truncated)?;
    *input = tail;
    Ok(head)
}

/// Reads a byte.
fn byte(input: &mut &[u8]) -> Result<u8, TerrainError> {
    take(input, 1)?
        .first()
        .copied()
        .ok_or(TerrainError::Truncated)
}

/// Reads a length-prefixed editor script.
fn script(input: &mut &[u8]) -> Result<Vec<u8>, TerrainError> {
    let length = u32::from_le_bytes(
        take(input, 4)?
            .try_into()
            .map_err(|_| TerrainError::Truncated)?,
    );
    let length = usize::try_from(length).map_err(|_| TerrainError::Truncated)?;
    Ok(take(input, length)?.to_vec())
}

/// Parses a complete TER v3 file, rejecting truncation and trailing bytes.
///
/// # Errors
/// Returns an error if the input is not a complete supported terrain file.
pub fn parse(bytes: &[u8]) -> Result<Terrain, TerrainError> {
    let mut input = bytes;
    if byte(&mut input)? != 3 {
        return Err(TerrainError::Version);
    }
    let heights = take(&mut input, CELLS * 2)?
        .as_chunks::<2>()
        .0
        .iter()
        .copied()
        .map(u16::from_le_bytes)
        .collect();
    let material_flags = take(&mut input, CELLS)?.to_vec();
    let mut material_names = Vec::new();
    for _ in 0..MATERIALS {
        let len = usize::from(byte(&mut input)?);
        let name = std::str::from_utf8(take(&mut input, len)?).map_err(|_| TerrainError::Name)?;
        if !name.is_empty() {
            material_names.push(name.to_owned());
        }
    }
    let alpha_maps = (0..material_names.len())
        .map(|_| take(&mut input, CELLS).map(<[u8]>::to_vec))
        .collect::<Result<Vec<_>, _>>()?;
    let texture_script = script(&mut input)?;
    let heightfield_script = script(&mut input)?;
    if !input.is_empty() {
        return Err(TerrainError::Trailing);
    }
    Ok(Terrain {
        heights,
        material_flags,
        material_names,
        alpha_maps,
        texture_script,
        heightfield_script,
    })
}

#[cfg(test)]
mod tests {
    //! Structural tests use synthetic data, never original assets.
    use super::{CELLS, TerrainError, parse};

    /// Builds a small, valid v3 file with full-sized fields.
    fn fixture() -> Vec<u8> {
        let mut bytes = vec![3];
        bytes.extend(std::iter::repeat_n(0, CELLS * 2 + CELLS));
        bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
        bytes.extend(std::iter::repeat_n(255, CELLS));
        bytes.extend_from_slice(&[0; 8]);
        bytes
    }

    /// Checks the layers and exact end of the data.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn parses_and_checks_boundaries() {
        let bytes = fixture();
        let result = parse(&bytes);
        assert!(result.is_ok());
        if let Ok(terrain) = result {
            assert_eq!(terrain.heights.len(), CELLS);
            assert_eq!(terrain.material_flags.len(), CELLS);
            assert_eq!(terrain.material_names, ["roc"]);
            assert_eq!(terrain.alpha_maps.len(), 1);
        }
        let mut truncated = bytes.clone();
        let _ = truncated.pop();
        assert_eq!(parse(&truncated), Err(TerrainError::Truncated));
        let mut extra = bytes;
        extra.push(0);
        assert_eq!(parse(&extra), Err(TerrainError::Trailing));
    }
}
