//! Checks a `.glb` against the DIF it came from: the surface count, read back from the file itself.
//!
//! The Khronos validator checks the glTF structure (`pnpm --filter @botzin/dts-to-gltf start validate`); this
//! check covers what the validator cannot: that the `.glb` holds exactly the parsed surfaces.

use std::collections::BTreeSet;

use serde_json::Value;
use thiserror::Error;

/// Why a `.glb` could not be read back.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum GlbError {
    /// The header, a chunk or the JSON is malformed.
    #[error("malformed glb: {0}")]
    Malformed(&'static str),
}

/// The surface figures read back from a `.glb`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GlbSurfaces {
    /// Distinct `_SURFACE` values across all primitives.
    pub distinct: usize,
    /// `extras.botzin.surfaces`: the count the converter recorded.
    pub recorded: usize,
    /// `extras.botzin.degenerateSurfaces`.
    pub degenerate: usize,
}

/// Reads a little-endian `u32` at `offset`.
fn u32_at(data: &[u8], offset: usize) -> Result<usize, GlbError> {
    let bytes: [u8; 4] = data
        .get(offset..offset + 4)
        .and_then(|s| s.try_into().ok())
        .ok_or(GlbError::Malformed("truncated"))?;
    usize::try_from(u32::from_le_bytes(bytes)).map_err(|_| GlbError::Malformed("length"))
}

/// An unsigned integer field of a JSON object.
fn number(value: &Value, key: &str) -> usize {
    value
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
        .unwrap_or(0)
}

/// Reads the surface figures of a `.glb`.
///
/// # Errors
/// [`GlbError::Malformed`] when the container or its accessors do not parse.
pub fn read_surfaces(glb: &[u8]) -> Result<GlbSurfaces, GlbError> {
    if glb.get(..4) != Some(b"glTF") {
        return Err(GlbError::Malformed("magic"));
    }
    let json_len = u32_at(glb, 12)?;
    let json_bytes = glb
        .get(20..20 + json_len)
        .ok_or(GlbError::Malformed("json chunk"))?;
    let root: Value =
        serde_json::from_slice(json_bytes).map_err(|_| GlbError::Malformed("json"))?;
    let bin_header = 20 + json_len;
    let bin_len = u32_at(glb, bin_header)?;
    let bin = glb
        .get(bin_header + 8..bin_header + 8 + bin_len)
        .ok_or(GlbError::Malformed("bin chunk"))?;
    let accessors = root
        .get("accessors")
        .and_then(Value::as_array)
        .ok_or(GlbError::Malformed("accessors"))?;
    let views = root
        .get("bufferViews")
        .and_then(Value::as_array)
        .ok_or(GlbError::Malformed("bufferViews"))?;
    let mut seen = BTreeSet::new();
    let meshes = root
        .get("meshes")
        .and_then(Value::as_array)
        .ok_or(GlbError::Malformed("meshes"))?;
    let mut recorded = 0;
    let mut degenerate = 0;
    for mesh in meshes {
        if let Some(extras) = mesh.get("extras").and_then(|e| e.get("botzin")) {
            recorded += number(extras, "surfaces");
            degenerate += number(extras, "degenerateSurfaces");
        }
        for primitive in mesh
            .get("primitives")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let index = primitive
                .get("attributes")
                .and_then(|a| a.get("_SURFACE"))
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .ok_or(GlbError::Malformed("_SURFACE attribute"))?;
            let accessor = accessors
                .get(index)
                .ok_or(GlbError::Malformed("accessor index"))?;
            let view = views
                .get(number(accessor, "bufferView"))
                .ok_or(GlbError::Malformed("view index"))?;
            let start = number(view, "byteOffset") + number(accessor, "byteOffset");
            for i in 0..number(accessor, "count") {
                let at = start + i * 4;
                let bytes: [u8; 4] = bin
                    .get(at..at + 4)
                    .and_then(|s| s.try_into().ok())
                    .ok_or(GlbError::Malformed("_SURFACE data"))?;
                let value = f32::from_le_bytes(bytes);
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "values are small whole surface indices"
                )]
                let id = value as u32;
                let _new = seen.insert(id);
            }
        }
    }
    Ok(GlbSurfaces {
        distinct: seen.len(),
        recorded,
        degenerate,
    })
}

/// Reads one scalar `f32` vertex attribute (`_SURFACE`, `_WINDING`) of every primitive, in primitive order.
///
/// # Errors
/// [`GlbError::Malformed`] when the container or the attribute does not parse.
pub fn read_scalar_attribute(glb: &[u8], name: &str) -> Result<Vec<f32>, GlbError> {
    if glb.get(..4) != Some(b"glTF") {
        return Err(GlbError::Malformed("magic"));
    }
    let json_len = u32_at(glb, 12)?;
    let json_bytes = glb
        .get(20..20 + json_len)
        .ok_or(GlbError::Malformed("json chunk"))?;
    let root: Value =
        serde_json::from_slice(json_bytes).map_err(|_| GlbError::Malformed("json"))?;
    let bin_header = 20 + json_len;
    let bin_len = u32_at(glb, bin_header)?;
    let bin = glb
        .get(bin_header + 8..bin_header + 8 + bin_len)
        .ok_or(GlbError::Malformed("bin chunk"))?;
    let accessors = root
        .get("accessors")
        .and_then(Value::as_array)
        .ok_or(GlbError::Malformed("accessors"))?;
    let views = root
        .get("bufferViews")
        .and_then(Value::as_array)
        .ok_or(GlbError::Malformed("bufferViews"))?;
    let mut values = Vec::new();
    for mesh in root
        .get("meshes")
        .and_then(Value::as_array)
        .ok_or(GlbError::Malformed("meshes"))?
    {
        for primitive in mesh
            .get("primitives")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let index = primitive
                .get("attributes")
                .and_then(|a| a.get(name))
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .ok_or(GlbError::Malformed("attribute"))?;
            let accessor = accessors
                .get(index)
                .ok_or(GlbError::Malformed("accessor index"))?;
            let view = views
                .get(number(accessor, "bufferView"))
                .ok_or(GlbError::Malformed("view index"))?;
            let start = number(view, "byteOffset") + number(accessor, "byteOffset");
            for i in 0..number(accessor, "count") {
                let bytes: [u8; 4] = bin
                    .get(start + i * 4..start + i * 4 + 4)
                    .and_then(|s| s.try_into().ok())
                    .ok_or(GlbError::Malformed("attribute data"))?;
                values.push(f32::from_le_bytes(bytes));
            }
        }
    }
    Ok(values)
}
