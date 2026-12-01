//! The derived document set: what `sim-derive` writes and the validator reads (`botzin_validator::docs`).

use std::collections::BTreeMap;

use botzin_validator::docs::{Entry, Manifest, sha256_hex};
use rmpv::Value;
use thiserror::Error;

use crate::dts::{DtsError, derive_shape};
use crate::interior::{InteriorDeriveError, derive_interior};
use crate::terrain::derive_terrain;

/// Why the documents could not be derived.
#[derive(Debug, Error)]
pub enum DeriveError {
    /// The content pack is not JSON of the expected shape.
    #[error("content pack: {0}")]
    Content(String),
    /// The terrain is not a `.ter` v3 file.
    #[error("terrain: {0}")]
    Terrain(#[from] botzin_terrain::TerrainError),
    /// A shape file does not reduce.
    #[error("shape {name}: {error}")]
    Shape {
        /// The shape's key.
        name: String,
        /// Why.
        error: DtsError,
    },
    /// A shape the map's statics name was not supplied.
    #[error("no file for shape {0}")]
    MissingShape(String),
    /// An interior file does not reduce (T-228).
    #[error("interior {name}: {error}")]
    Interior {
        /// The interior's key.
        name: String,
        /// Why.
        error: InteriorDeriveError,
    },
    /// Terrain bytes do not match whether the map has a terrain block (T-239).
    #[error("terrain for map {map}: {detail}")]
    TerrainPresence {
        /// The map id.
        map: String,
        /// Why the terrain bytes were rejected.
        detail: &'static str,
    },
}

/// Whether `map_id` in `content` has a terrain block (`terrain` and `terrainFile` both present); `false` for an
/// interior-only map where both are omitted (T-239).
///
/// # Errors
///
/// [`DeriveError::Content`] when `content` is not JSON, `map_id` is absent, or only one of `terrain` /
/// `terrainFile` is present.
pub fn map_has_terrain(content: &[u8], map_id: &str) -> Result<bool, DeriveError> {
    let json: serde_json::Value =
        serde_json::from_slice(content).map_err(|error| DeriveError::Content(error.to_string()))?;
    let map = json
        .get("maps")
        .and_then(|maps| maps.get(map_id))
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| DeriveError::Content(format!("unknown map {map_id}")))?;
    let has_terrain = map.get("terrain").is_some_and(|value| !value.is_null());
    let has_file = map.get("terrainFile").is_some_and(|value| !value.is_null());

    if has_terrain != has_file {
        return Err(DeriveError::Content(format!(
            "map {map_id} has inconsistent terrain and terrainFile"
        )));
    }
    Ok(has_terrain)
}

/// True for a blob key that names an interior (`buildings/platform/platform.dif`); the shapes are `.dts`.
#[must_use]
pub fn is_interior_key(key: &str) -> bool {
    key.len()
        .checked_sub(4)
        .and_then(|at| key.get(at..))
        .is_some_and(|tail| tail.eq_ignore_ascii_case(".dif"))
}

/// The documents the peers played with, as the shell loads them: the content pack JSON, the original `.ter`, and
/// the original DTS files of the map's statics by shape key.
#[derive(Debug)]
pub struct Originals {
    /// The content pack JSON.
    pub content: Vec<u8>,
    /// The original `.ter`.
    pub terrain: Vec<u8>,
    /// `(shape key, original DTS bytes)` in the content's order of first use.
    pub shapes: Vec<(String, Vec<u8>)>,
}

/// The derived documents with their manifest.
#[derive(Debug)]
pub struct Derived {
    /// What maps the hashes of the originals to these documents.
    pub manifest: Manifest,
    /// The content pack (unchanged).
    pub content: Vec<u8>,
    /// The height-only terrain.
    pub terrain: Vec<u8>,
    /// The collision-only shape blob.
    pub shapes: Vec<u8>,
}

/// The shape keys of map `map_id`'s statics, once each in order of first use (`staticShapeKeys` of the shell).
///
/// # Errors
///
/// [`DeriveError::Content`] when the content has no such map or its statics are malformed.
pub fn shape_keys(content: &[u8], map_id: &str) -> Result<Vec<String>, DeriveError> {
    let json: serde_json::Value =
        serde_json::from_slice(content).map_err(|error| DeriveError::Content(error.to_string()))?;
    let statics = json
        .get("maps")
        .and_then(|maps| maps.get(map_id))
        .and_then(|map| map.get("statics"))
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| DeriveError::Content(format!("no statics for map {map_id}")))?;
    let mut keys: Vec<String> = Vec::new();

    for entry in statics {
        let key = entry
            .get("shape")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| DeriveError::Content("a static has no shape".to_owned()))?;

        if !keys.iter().any(|known| known == key) {
            keys.push(key.to_owned());
        }
    }
    Ok(keys)
}

/// Every key of the shape blob for map `map_id`: the shape keys of its statics ([`shape_keys`]), then the interior
/// keys of its `interiors` (T-228), then the shapes of its `replicators` (T-230), once each in order of first use. A map
/// without `interiors` or `replicators` adds none.
///
/// # Errors
///
/// [`DeriveError::Content`] as [`shape_keys`], or when an interior has no `interior` key or a replicator no `shape`.
pub fn blob_keys(content: &[u8], map_id: &str) -> Result<Vec<String>, DeriveError> {
    let mut keys = shape_keys(content, map_id)?;
    let json: serde_json::Value =
        serde_json::from_slice(content).map_err(|error| DeriveError::Content(error.to_string()))?;
    let interiors = json
        .get("maps")
        .and_then(|maps| maps.get(map_id))
        .and_then(|map| map.get("interiors"))
        .and_then(serde_json::Value::as_array);

    for entry in interiors.into_iter().flatten() {
        let key = entry
            .get("interior")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| DeriveError::Content("an interior has no file".to_owned()))?;

        if !keys.iter().any(|known| known == key) {
            keys.push(key.to_owned());
        }
    }
    let replicators = json
        .get("maps")
        .and_then(|maps| maps.get(map_id))
        .and_then(|map| map.get("replicators"))
        .and_then(serde_json::Value::as_array);

    for entry in replicators.into_iter().flatten() {
        let key = entry
            .get("shape")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| DeriveError::Content("a replicator has no shape".to_owned()))?;

        if !keys.iter().any(|known| known == key) {
            keys.push(key.to_owned());
        }
    }
    Ok(keys)
}

/// Encodes shapes as the shell does (`apps/game/src/scenes/match/sim/shape-blob.ts`): a `MessagePack` map of string keys to
/// `bin 32` values, in the order given.
#[must_use]
pub fn encode_blob(shapes: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let count = u16::try_from(shapes.len()).unwrap_or(u16::MAX);

    if count < 16 {
        out.push(0x80 | u8::try_from(count).unwrap_or(0));
    } else {
        out.push(0xde);
        out.extend_from_slice(&count.to_be_bytes());
    }
    for (key, bytes) in shapes {
        let length = u8::try_from(key.len()).unwrap_or(u8::MAX);

        if length < 32 {
            out.push(0xa0 | length);
        } else {
            out.extend_from_slice(&[0xd9, length]);
        }
        out.extend_from_slice(key.as_bytes());
        out.push(0xc6);
        out.extend_from_slice(&u32::try_from(bytes.len()).unwrap_or(u32::MAX).to_be_bytes());
        out.extend_from_slice(bytes);
    }
    out
}

/// The shape blob `blob` with every interior's derived document baked (`InteriorCollision::encode_baked`, T-530): the
/// same tables with every hull's polygons decoded by this sim, which the validator reads without decoding the hulls'
/// poly-list strings again. Shapes are unchanged; the entries keep their order.
///
/// # Errors
///
/// When `blob` is not a shape blob or an interior's document does not read.
pub fn bake_shapes(blob: &[u8]) -> Result<Vec<u8>, String> {
    let mut cursor = blob;
    let Value::Map(entries) =
        rmpv::decode::read_value(&mut cursor).map_err(|error| error.to_string())?
    else {
        return Err("not a shape blob".into());
    };
    let mut baked = Vec::with_capacity(entries.len());

    for (key, value) in entries {
        let (Value::String(key), Value::Binary(bytes)) = (key, value) else {
            return Err("not a shape blob".into());
        };
        let key = key.into_str().ok_or("a shape key is not UTF-8")?;
        let bytes = if is_interior_key(&key) {
            botzin_sim::interior_world::InteriorCollision::decode(&bytes)
                .map_err(|error| format!("{key}: {error}"))?
                .encode_baked()
        } else {
            bytes
        };

        baked.push((key, bytes));
    }
    Ok(encode_blob(&baked))
}

/// Reads a shape blob back into its entries (for checks).
#[must_use]
pub fn decode_blob(blob: &[u8]) -> Option<BTreeMap<String, Vec<u8>>> {
    let mut cursor = blob;
    let Value::Map(entries) = rmpv::decode::read_value(&mut cursor).ok()? else {
        return None;
    };

    entries
        .into_iter()
        .map(|(key, value)| match (key, value) {
            (Value::String(key), Value::Binary(bytes)) => Some((key.into_str()?, bytes)),
            _ => None,
        })
        .collect()
}

/// Derives every document of a match and the manifest that maps the originals' hashes to them.
///
/// An empty `originals.terrain` is preserved as an empty `terrain.ter` for interior-only maps (T-239); callers with a
/// map id should use [`derive_for_map`] so empty bytes are refused for terrain maps and non-empty bytes are refused for
/// interior-only maps.
///
/// # Errors
///
/// [`DeriveError`] for the first document that does not reduce.
pub fn derive(originals: &Originals) -> Result<Derived, DeriveError> {
    let terrain = if originals.terrain.is_empty() {
        Vec::new()
    } else {
        derive_terrain(&originals.terrain)?
    };
    let reduced = originals
        .shapes
        .iter()
        .map(|(name, bytes)| {
            if is_interior_key(name) {
                return derive_interior(bytes)
                    .map(|derived| (name.clone(), derived))
                    .map_err(|error| DeriveError::Interior {
                        name: name.clone(),
                        error,
                    });
            }
            derive_shape(bytes)
                .map(|derived| (name.clone(), derived))
                .map_err(|error| DeriveError::Shape {
                    name: name.clone(),
                    error,
                })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let shapes = encode_blob(&reduced);
    let content_hash = sha256_hex(&originals.content);

    Ok(Derived {
        manifest: Manifest::new(
            Entry {
                source_sha256: content_hash.clone(),
                sha256: content_hash,
            },
            Entry {
                source_sha256: sha256_hex(&originals.terrain),
                sha256: sha256_hex(&terrain),
            },
            Entry {
                source_sha256: sha256_hex(&encode_blob(&originals.shapes)),
                sha256: sha256_hex(&shapes),
            },
        ),
        content: originals.content.clone(),
        terrain,
        shapes,
    })
}

/// [`derive()`] with a map-level check that terrain bytes are non-empty if and only if `map_id` has a terrain block
/// (T-239).
///
/// # Errors
///
/// [`DeriveError::TerrainPresence`] when `originals.terrain` disagrees with [`map_has_terrain`], or any error of
/// [`derive()`].
pub fn derive_for_map(originals: &Originals, map_id: &str) -> Result<Derived, DeriveError> {
    let has_terrain = map_has_terrain(&originals.content, map_id)?;

    if has_terrain && originals.terrain.is_empty() {
        return Err(DeriveError::TerrainPresence {
            map: map_id.to_owned(),
            detail: "empty terrain bytes for terrain map",
        });
    }
    if !has_terrain && !originals.terrain.is_empty() {
        return Err(DeriveError::TerrainPresence {
            map: map_id.to_owned(),
            detail: "non-empty terrain bytes for interior-only map",
        });
    }
    derive(originals)
}
