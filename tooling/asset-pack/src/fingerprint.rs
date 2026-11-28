//! Input fingerprints for shape `.glb` and `.ktx2.glb` outputs under the output root (`work/converted`).
//!
//! One JSON manifest (`shape-fingerprints.json` at the output root, beside `ktx2-manifest.json`) records:
//! - `shapes`: each `.glb` output path -> SHA-256 of the `tooling/dts-to-gltf` converter sources (`src/**` and
//!   `package.json`) plus the shape's source `.dts` and sibling `.dsq`/`.ifl` bytes.
//! - `ktx2`: each `.ktx2.glb` output path -> SHA-256 of the `.glb` bytes it was built from.
//!
//! Keeping one manifest at the output root avoids cluttering every shape folder with sidecars and merges entries from
//! earlier builds whose files still exist on disk, matching `ktx2-manifest.json`.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::error::PackError;
use crate::paths::os_path;

/// File name of the fingerprint manifest at the output root.
pub const MANIFEST_FILE: &str = "shape-fingerprints.json";

/// Whether a shape's `.glb` needs to be converted or can be reused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShapeAction {
    /// The `.glb` does not exist yet.
    ConvertMissing,
    /// The `.glb` exists, but its recorded fingerprint is absent or differs from the current inputs.
    ReconvertChanged,
    /// The `.glb` exists and its recorded fingerprint matches the current inputs.
    Skip,
}

/// Whether a shape's `.ktx2.glb` needs to be built or can be reused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KtxGlbAction {
    /// The `.ktx2.glb` does not exist yet.
    BuildMissing,
    /// The `.ktx2.glb` exists, but its `.glb` was reconverted or differs from what it was built from.
    RebuildChanged,
    /// The `.ktx2.glb` exists and its source `.glb` is unchanged.
    Skip,
}

/// Decides whether a shape's `.glb` must be converted, reconverted, or skipped.
#[must_use]
pub fn shape_action(glb_exists: bool, recorded: Option<&str>, current: &str) -> ShapeAction {
    if !glb_exists {
        ShapeAction::ConvertMissing
    } else if recorded == Some(current) {
        ShapeAction::Skip
    } else {
        ShapeAction::ReconvertChanged
    }
}

/// Decides whether a shape's `.ktx2.glb` must be built, rebuilt, or skipped.
#[must_use]
pub fn ktx_glb_action(
    ktx2_exists: bool,
    glb_reconverted: bool,
    recorded_glb_sha256: Option<&str>,
    current_glb_sha256: &str,
) -> KtxGlbAction {
    if !ktx2_exists {
        KtxGlbAction::BuildMissing
    } else if glb_reconverted || recorded_glb_sha256 != Some(current_glb_sha256) {
        KtxGlbAction::RebuildChanged
    } else {
        KtxGlbAction::Skip
    }
}

/// Persisted fingerprints for converted shapes and their derived KTX2 GLBs.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FingerprintManifest {
    /// Output `.glb` path (relative, `/`-separated) -> SHA-256 of converter + source inputs.
    shapes: BTreeMap<String, String>,
    /// Output `.ktx2.glb` path (relative, `/`-separated) -> SHA-256 of the source `.glb` bytes.
    ktx2: BTreeMap<String, String>,
}

impl FingerprintManifest {
    /// Loads `shape-fingerprints.json` under `out`, returning an empty manifest when missing or unreadable.
    #[must_use]
    pub fn load(out: &Path) -> Self {
        let path = out.join(MANIFEST_FILE);
        let Ok(bytes) = fs::read(&path) else {
            return Self::default();
        };
        let Ok(Value::Object(root)) = serde_json::from_slice::<Value>(&bytes) else {
            return Self::default();
        };
        Self {
            shapes: read_string_map(root.get("shapes")),
            ktx2: read_string_map(root.get("ktx2")),
        }
    }

    /// Returns the recorded fingerprint for a shape `.glb` output path, if any.
    #[must_use]
    pub fn shape(&self, output: &str) -> Option<&str> {
        self.shapes.get(output).map(String::as_str)
    }

    /// Records the fingerprint for a shape `.glb` output path.
    pub fn set_shape(&mut self, output: impl Into<String>, fingerprint: impl Into<String>) {
        let _ = self.shapes.insert(output.into(), fingerprint.into());
    }

    /// Returns the recorded source `.glb` SHA-256 for a `.ktx2.glb` output path, if any.
    #[must_use]
    pub fn ktx2(&self, output: &str) -> Option<&str> {
        self.ktx2.get(output).map(String::as_str)
    }

    /// Records the source `.glb` SHA-256 for a `.ktx2.glb` output path.
    pub fn set_ktx2(&mut self, output: impl Into<String>, glb_sha256: impl Into<String>) {
        let _ = self.ktx2.insert(output.into(), glb_sha256.into());
    }

    /// Merges with any entries already on disk whose files still exist, prunes missing outputs, and writes
    /// `shape-fingerprints.json` deterministically under `out`.
    ///
    /// # Errors
    ///
    /// If the directory cannot be created or the manifest cannot be written.
    pub fn save(&self, out: &Path) -> Result<(), PackError> {
        let mut merged = Self::load(out);
        for (key, value) in &self.shapes {
            let _ = merged.shapes.insert(key.clone(), value.clone());
        }
        for (key, value) in &self.ktx2 {
            let _ = merged.ktx2.insert(key.clone(), value.clone());
        }
        merged.shapes.retain(|key, _| os_path(out, key).is_file());
        merged.ktx2.retain(|key, _| os_path(out, key).is_file());

        fs::create_dir_all(out).map_err(|e| PackError::io(out, e))?;
        let mut root = Map::new();
        let _ = root.insert("ktx2".to_owned(), to_json_map(&merged.ktx2));
        let _ = root.insert("shapes".to_owned(), to_json_map(&merged.shapes));
        let path = out.join(MANIFEST_FILE);
        let bytes =
            serde_json::to_vec_pretty(&Value::Object(root)).map_err(|e| PackError::Check {
                path: MANIFEST_FILE.to_owned(),
                what: e.to_string(),
            })?;
        fs::write(&path, bytes).map_err(|e| PackError::io(&path, e))
    }
}

/// Extracts a sorted `String -> String` map from a JSON object value.
fn read_string_map(value: Option<&Value>) -> BTreeMap<String, String> {
    let Some(Value::Object(map)) = value else {
        return BTreeMap::new();
    };
    map.iter()
        .filter_map(|(key, val)| val.as_str().map(|s| (key.clone(), s.to_owned())))
        .collect()
}

/// Converts a sorted `String -> String` map into a JSON object.
fn to_json_map(map: &BTreeMap<String, String>) -> Value {
    let mut object = Map::new();
    for (key, value) in map {
        let _ = object.insert(key.clone(), Value::String(value.clone()));
    }
    Value::Object(object)
}

/// Formats a SHA-256 digest as 64 lower-case hex characters.
fn hex_digest(digest: &[u8]) -> String {
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// Computes the lower-case SHA-256 hex digest of `bytes`.
#[must_use]
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex_digest(&hasher.finalize())
}

/// Feeds a length-prefixed byte slice into `hasher` so adjacent fields cannot collide.
fn feed_chunk(hasher: &mut Sha256, bytes: &[u8]) {
    let len = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    hasher.update(len.to_le_bytes());
    hasher.update(bytes);
}

/// Normalizes a relative path into `/`-separated UTF-8 text (INV-PLATFORM-005).
fn normalize_rel_path(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// Recursively collects regular files under `dir` into `files`, keyed by their `/`-separated path relative to `base`.
fn collect_files_recursive(
    base: &Path,
    dir: &Path,
    files: &mut BTreeMap<String, PathBuf>,
) -> Result<(), PackError> {
    let entries = fs::read_dir(dir).map_err(|e| PackError::io(dir, e))?;
    for entry in entries {
        let entry = entry.map_err(|e| PackError::io(dir, e))?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|e| PackError::io(&path, e))?;
        if file_type.is_dir() {
            collect_files_recursive(base, &path, files)?;
        } else if file_type.is_file() {
            let rel = path.strip_prefix(base).unwrap_or(&path);
            let _ = files.insert(normalize_rel_path(rel), path);
        }
    }
    Ok(())
}

/// Computes a deterministic SHA-256 fingerprint over `tooling/dts-to-gltf/package.json` and
/// `tooling/dts-to-gltf/src/**` under `root` (INV-PLATFORM-005).
///
/// Missing converter directories (such as in synthetic unit-test scratch roots) hash as an empty file set rather than
/// failing.
///
/// # Errors
///
/// If an existing converter directory or file cannot be read.
pub fn converter_fingerprint(root: &Path) -> Result<String, PackError> {
    let converter_dir = root.join("tooling").join("dts-to-gltf");
    let mut files = BTreeMap::new();

    let package_json = converter_dir.join("package.json");
    if package_json.is_file() {
        let _ = files.insert("package.json".to_owned(), package_json);
    }

    let src_dir = converter_dir.join("src");
    if src_dir.is_dir() {
        collect_files_recursive(&converter_dir, &src_dir, &mut files)?;
    }

    let mut hasher = Sha256::new();
    hasher.update(b"botzin-dts-to-gltf-v1\0");
    for (rel, path) in files {
        let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
        feed_chunk(&mut hasher, rel.as_bytes());
        feed_chunk(&mut hasher, &bytes);
    }
    Ok(hex_digest(&hasher.finalize()))
}

/// Computes a deterministic SHA-256 fingerprint for one shape conversion: the converter fingerprint, the `.dts`
/// source bytes, and every sibling `.dsq` and `.ifl` file in the shape's directory.
///
/// # Errors
///
/// If the `.dts` file, its directory, or a sibling `.dsq`/`.ifl` file cannot be read.
pub fn shape_fingerprint(
    converter_hash: &str,
    assets: &Path,
    source: &str,
) -> Result<String, PackError> {
    let dts_path = os_path(assets, source);
    let dts_bytes = fs::read(&dts_path).map_err(|e| PackError::io(&dts_path, e))?;

    let mut siblings = BTreeMap::new();
    if let Some(dir) = dts_path.parent()
        && dir.is_dir()
    {
        let entries = fs::read_dir(dir).map_err(|e| PackError::io(dir, e))?;
        for entry in entries {
            let entry = entry.map_err(|e| PackError::io(dir, e))?;
            let path = entry.path();
            let file_type = entry.file_type().map_err(|e| PackError::io(&path, e))?;
            if !file_type.is_file() {
                continue;
            }
            let is_companion = path.extension().is_some_and(|ext| {
                ext.eq_ignore_ascii_case("dsq") || ext.eq_ignore_ascii_case("ifl")
            });
            if is_companion {
                let name = entry.file_name().to_string_lossy().into_owned();
                let _ = siblings.insert(name, path);
            }
        }
    }

    let mut hasher = Sha256::new();
    hasher.update(b"botzin-shape-v1\0");
    feed_chunk(&mut hasher, converter_hash.as_bytes());
    feed_chunk(&mut hasher, source.as_bytes());
    feed_chunk(&mut hasher, &dts_bytes);
    for (name, path) in siblings {
        let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
        feed_chunk(&mut hasher, name.as_bytes());
        feed_chunk(&mut hasher, &bytes);
    }
    Ok(hex_digest(&hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::{
        FingerprintManifest, KtxGlbAction, ShapeAction, converter_fingerprint, ktx_glb_action,
        sha256_hex, shape_action, shape_fingerprint,
    };

    /// Temporary directory removed on drop.
    struct TempDir(PathBuf);

    impl TempDir {
        /// Creates a fresh empty directory under the OS temp folder.
        fn new(tag: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "botzin-fp-{tag}-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// Decision matrix for shape `.glb` conversion: missing converts, matching skips, absent/changed reconverts.
    #[test]
    fn shape_action_decides_missing_skip_and_reconvert() {
        assert_eq!(
            shape_action(false, None, "abc"),
            ShapeAction::ConvertMissing
        );
        assert_eq!(
            shape_action(false, Some("abc"), "abc"),
            ShapeAction::ConvertMissing
        );
        assert_eq!(shape_action(true, Some("abc"), "abc"), ShapeAction::Skip);
        assert_eq!(
            shape_action(true, None, "abc"),
            ShapeAction::ReconvertChanged
        );
        assert_eq!(
            shape_action(true, Some("old"), "abc"),
            ShapeAction::ReconvertChanged
        );
    }

    /// Decision matrix for `.ktx2.glb` rebuild: missing builds, reconverted or changed `.glb` rebuilds, same skips.
    #[test]
    fn ktx_glb_action_decides_missing_skip_and_rebuild() {
        assert_eq!(
            ktx_glb_action(false, false, Some("glb1"), "glb1"),
            KtxGlbAction::BuildMissing
        );
        assert_eq!(
            ktx_glb_action(true, false, Some("glb1"), "glb1"),
            KtxGlbAction::Skip
        );
        assert_eq!(
            ktx_glb_action(true, true, Some("glb1"), "glb1"),
            KtxGlbAction::RebuildChanged
        );
        assert_eq!(
            ktx_glb_action(true, false, Some("glb1"), "glb2"),
            KtxGlbAction::RebuildChanged
        );
        assert_eq!(
            ktx_glb_action(true, false, None, "glb1"),
            KtxGlbAction::RebuildChanged
        );
    }

    /// Converter fingerprint changes when `src/**` or `package.json` changes and is stable otherwise.
    #[test]
    fn converter_fingerprint_tracks_src_and_package_json() {
        let dir = TempDir::new("conv");
        let conv = dir.0.join("tooling").join("dts-to-gltf");
        fs::create_dir_all(conv.join("src").join("sub")).unwrap();
        fs::write(conv.join("package.json"), br#"{"version":"1"}"#).unwrap();
        fs::write(conv.join("src").join("gltf.ts"), b"export const v = 1;").unwrap();
        fs::write(conv.join("src").join("sub").join("helper.ts"), b"a").unwrap();

        let first = converter_fingerprint(&dir.0).unwrap();
        let again = converter_fingerprint(&dir.0).unwrap();
        assert_eq!(first, again);

        fs::write(conv.join("src").join("gltf.ts"), b"export const v = 2;").unwrap();
        let after_src = converter_fingerprint(&dir.0).unwrap();
        assert_ne!(first, after_src);

        fs::write(conv.join("package.json"), br#"{"version":"2"}"#).unwrap();
        let after_pkg = converter_fingerprint(&dir.0).unwrap();
        assert_ne!(after_src, after_pkg);
    }

    /// Shape fingerprint changes when `.dts`, `.dsq`, `.ifl`, or converter hash changes.
    #[test]
    fn shape_fingerprint_tracks_dts_dsq_ifl_and_converter() {
        let dir = TempDir::new("shape");
        let assets = dir.0.join("assets");
        let folder = assets.join("data").join("shapes");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("bot.dts"), b"dts-v1").unwrap();
        fs::write(folder.join("bot_run.dsq"), b"dsq-v1").unwrap();
        fs::write(folder.join("skin.ifl"), b"frame0.png\n").unwrap();

        let base = shape_fingerprint("conv1", &assets, "data/shapes/bot.dts").unwrap();
        assert_eq!(
            base,
            shape_fingerprint("conv1", &assets, "data/shapes/bot.dts").unwrap()
        );
        assert_ne!(
            base,
            shape_fingerprint("conv2", &assets, "data/shapes/bot.dts").unwrap()
        );

        fs::write(folder.join("bot.dts"), b"dts-v2").unwrap();
        let after_dts = shape_fingerprint("conv1", &assets, "data/shapes/bot.dts").unwrap();
        assert_ne!(base, after_dts);

        fs::write(folder.join("bot_run.dsq"), b"dsq-v2").unwrap();
        let after_dsq = shape_fingerprint("conv1", &assets, "data/shapes/bot.dts").unwrap();
        assert_ne!(after_dts, after_dsq);

        fs::write(folder.join("skin.ifl"), b"frame1.png\n").unwrap();
        let after_ifl = shape_fingerprint("conv1", &assets, "data/shapes/bot.dts").unwrap();
        assert_ne!(after_dsq, after_ifl);
    }

    /// Manifest persists entries, merges across runs, and prunes files that no longer exist on disk.
    #[test]
    fn manifest_merges_and_prunes_missing_outputs() {
        let dir = TempDir::new("manifest");
        let out = dir.0.join("converted");
        fs::create_dir_all(out.join("data").join("shapes")).unwrap();
        fs::write(out.join("data").join("shapes").join("a.glb"), b"a").unwrap();
        fs::write(out.join("data").join("shapes").join("b.glb"), b"b").unwrap();
        fs::write(out.join("data").join("shapes").join("a.ktx2.glb"), b"ka").unwrap();

        let mut first = FingerprintManifest::default();
        first.set_shape("data/shapes/a.glb", "fp-a");
        first.set_shape("data/shapes/gone.glb", "fp-gone");
        first.set_ktx2("data/shapes/a.ktx2.glb", sha256_hex(b"a"));
        first.save(&out).unwrap();

        let mut second = FingerprintManifest::default();
        second.set_shape("data/shapes/b.glb", "fp-b");
        second.save(&out).unwrap();

        let loaded = FingerprintManifest::load(&out);
        assert_eq!(loaded.shape("data/shapes/a.glb"), Some("fp-a"));
        assert_eq!(loaded.shape("data/shapes/b.glb"), Some("fp-b"));
        assert_eq!(loaded.shape("data/shapes/gone.glb"), None);
        assert_eq!(
            loaded.ktx2("data/shapes/a.ktx2.glb"),
            Some(sha256_hex(b"a").as_str())
        );
    }
}
