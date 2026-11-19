//! Sim release identities read from release files.

use serde::Deserialize;
use std::collections::BTreeMap;

/// A held release, identified by the release document and its sim module hash.
#[derive(Debug, Deserialize)]
pub struct Release {
    /// The release's own name.
    pub sim: String,
    /// The files recorded by the release.
    pub files: BTreeMap<String, File>,
}

/// A released file's digest.
#[derive(Debug, Deserialize)]
pub struct File {
    /// The digest of its bytes.
    pub sha256: String,
}

impl Release {
    /// Reads the release's identity and module digest from its own JSON.
    ///
    /// # Errors
    ///
    /// Returns a description when the document or its sim module entry is missing.
    // spec: docs/specs/release/versions.md#release-files
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let release: Self = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        if release.sim.is_empty() || !release.files.contains_key("botzin_sim.wasm") {
            return Err("release lacks a sim name or module".into());
        }
        Ok(release)
    }

    /// The sim module's declared digest.
    #[must_use]
    pub fn build(&self) -> Option<&str> {
        self.files
            .get("botzin_sim.wasm")
            .map(|file| file.sha256.as_str())
    }
}
