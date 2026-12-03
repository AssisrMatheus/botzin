//! The documents a re-simulation reads, and the manifest that ties them to the hashes in a replay (ADR 0020,
//! Decision 4; INV-NET-010).
//!
//! The validator holds only data derived for the simulation, never an original or a converted file
//! (spec: docs/specs/release/versions.md#static-release-staging): the terrain reduced to its height samples, each static's shape reduced to its collision
//! meshes (both by `tooling/sim-derive`), and the content pack. A replay names the documents its peers played
//! with by the `SHA-256` of those (original) bytes, so the manifest maps each such hash to the derived document
//! that stands in for it and records the derived document's own hash, which the validator re-checks on every
//! run:
//!
//! ```text
//! { "format": "botzin-sim-docs", "version": 1,
//!   "content": { "sourceSha256", "sha256" }, "terrain": { ... }, "shapes": { ... } }
//! ```
//!
//! For the content pack, which the sim reads as it is, both hashes are equal.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::verdict::DocKind;

/// The manifest format name.
pub const MANIFEST_FORMAT: &str = "botzin-sim-docs";
/// The manifest format version.
pub const MANIFEST_VERSION: u32 = 1;

/// One document of the manifest.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Entry {
    /// `SHA-256` (lower-case hex) of the document the peers played with, as a replay header names it.
    pub source_sha256: String,
    /// `SHA-256` of the derived document the validator holds.
    pub sha256: String,
}

/// Which derived documents stand in for which recorded hashes.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
    /// Always [`MANIFEST_FORMAT`].
    pub format: String,
    /// Always [`MANIFEST_VERSION`].
    pub version: u32,
    /// The content pack.
    pub content: Entry,
    /// The terrain (heights only).
    pub terrain: Entry,
    /// The shape blob (collision meshes only).
    pub shapes: Entry,
}

impl Manifest {
    /// A manifest over the three entries.
    #[must_use]
    pub fn new(content: Entry, terrain: Entry, shapes: Entry) -> Self {
        Self {
            format: MANIFEST_FORMAT.to_owned(),
            version: MANIFEST_VERSION,
            content,
            terrain,
            shapes,
        }
    }

    /// Reads a manifest document.
    ///
    /// # Errors
    ///
    /// The JSON error text when the document is not a manifest of this format and version.
    pub fn parse(json: &[u8]) -> Result<Self, String> {
        let manifest: Self = serde_json::from_slice(json).map_err(|error| error.to_string())?;

        if manifest.format != MANIFEST_FORMAT || manifest.version != MANIFEST_VERSION {
            return Err(format!(
                "not a {MANIFEST_FORMAT} version {MANIFEST_VERSION} manifest"
            ));
        }
        Ok(manifest)
    }

    /// The manifest as pretty JSON (stable key order).
    ///
    /// # Errors
    ///
    /// The JSON error text, which cannot happen for these fields.
    pub fn to_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(self).map_err(|error| error.to_string())
    }

    /// The entry of one kind.
    #[must_use]
    pub const fn entry(&self, kind: DocKind) -> &Entry {
        match kind {
            DocKind::Content => &self.content,
            DocKind::Terrain => &self.terrain,
            DocKind::Shapes => &self.shapes,
        }
    }
}

/// The three derived documents, borrowed.
#[derive(Clone, Copy, Debug)]
pub struct Documents<'a> {
    /// The content pack JSON.
    pub content: &'a [u8],
    /// The derived terrain (`.ter` v3 with heights only).
    pub terrain: &'a [u8],
    /// The derived shape blob.
    pub shapes: &'a [u8],
}

impl Documents<'_> {
    /// The bytes of one kind.
    #[must_use]
    pub const fn bytes(&self, kind: DocKind) -> &[u8] {
        match kind {
            DocKind::Content => self.content,
            DocKind::Terrain => self.terrain,
            DocKind::Shapes => self.shapes,
        }
    }
}

/// The three documents, owned: a stepped validation keeps them between steps, because it hashes them a slice per step
/// and creates the match in a later step (T-530).
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct HeldDocuments {
    /// The content pack.
    pub content: Vec<u8>,
    /// The derived terrain.
    pub terrain: Vec<u8>,
    /// The derived shape blob.
    pub shapes: Vec<u8>,
}

impl HeldDocuments {
    /// Copies of `docs`.
    #[must_use]
    pub fn copy(docs: &Documents<'_>) -> Self {
        Self {
            content: docs.content.to_vec(),
            terrain: docs.terrain.to_vec(),
            shapes: docs.shapes.to_vec(),
        }
    }

    /// The document of `kind`.
    #[must_use]
    pub fn bytes(&self, kind: DocKind) -> &[u8] {
        match kind {
            DocKind::Content => &self.content,
            DocKind::Terrain => &self.terrain,
            DocKind::Shapes => &self.shapes,
        }
    }

    /// The documents, borrowed.
    #[must_use]
    pub fn view(&self) -> Documents<'_> {
        Documents {
            content: &self.content,
            terrain: &self.terrain,
            shapes: &self.shapes,
        }
    }
}

/// Lower-case hex of a digest.
#[must_use]
pub fn hex(digest: &[u8]) -> String {
    let mut text = String::with_capacity(digest.len() * 2);

    for byte in digest {
        text.push(char::from_digit(u32::from(byte >> 4), 16).unwrap_or('0'));
        text.push(char::from_digit(u32::from(byte & 15), 16).unwrap_or('0'));
    }
    text
}

/// `SHA-256` of `bytes` as lower-case hex.
#[must_use]
pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}
