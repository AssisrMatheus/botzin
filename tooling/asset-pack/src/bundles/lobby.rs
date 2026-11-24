//! Assembles the renderer's private lobby inputs from an already converted checkout.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::{Bundle, read_under, relative};

/// The one bundle a release lobby reads.
pub(super) const NAME: &str = "lobby/world";

/// Adds a delivered file, with its source relative to the repository root.
/// When the delivered path is an alias, the source remains at its existing pack location.
fn add(bundle: &mut Bundle, path: &str, source: PathBuf, role: &str) {
    let _ = bundle
        .files
        .entry(path.to_owned())
        .or_default()
        .insert(role.to_owned());
    let _ = bundle.sources.insert(path.to_owned(), source);
}

/// Lists ordinary files below a directory without following links. An unstaged optional directory is empty.
fn files(dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mut pending = vec![dir.to_path_buf()];
    let mut found = Vec::new();
    while let Some(folder) = pending.pop() {
        if !folder.exists() {
            continue;
        }
        for entry in fs::read_dir(&folder).map_err(|err| format!("{}: {err}", folder.display()))? {
            let entry = entry.map_err(|err| err.to_string())?;
            let kind = entry.file_type().map_err(|err| err.to_string())?;
            if kind.is_dir() {
                pending.push(entry.path());
            } else if kind.is_file() {
                found.push(entry.path());
            }
        }
    }
    found.sort();
    Ok(found)
}

/// Indexes the source tree with the game's case-insensitive filenames, keeping the real path for reads.
fn file_index(root: &Path, folder: &str) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut index = BTreeMap::new();
    for path in files(&root.join(folder))? {
        let path = path.strip_prefix(root).map_err(|err| err.to_string())?;
        let key = path
            .to_str()
            .ok_or("non-UTF-8 asset path")?
            .replace('\\', "/");
        if index
            .insert(key.to_ascii_lowercase(), path.to_path_buf())
            .is_some()
        {
            return Err(format!("ambiguous asset path: {key}"));
        }
    }
    Ok(index)
}

/// Reads the file a mission names in either of the same two shape folders the dev host searches.
fn static_input(
    index: &BTreeMap<String, PathBuf>,
    prefix: &str,
    file: &str,
) -> Result<PathBuf, String> {
    index
        .get(&format!("{prefix}/data/shapes/scene/{file}"))
        .or_else(|| index.get(&format!("{prefix}/data/shapes/{file}")))
        .cloned()
        .ok_or_else(|| format!("missing lobby static under {prefix}: {file}"))
}

/// Adds the terrain and headers of every mission present in the content document.
fn stage_missions(
    root: &Path,
    bundle: &mut Bundle,
    content: &Value,
    converted: &BTreeMap<String, PathBuf>,
) -> Result<(), String> {
    let maps = content["maps"]
        .as_object()
        .filter(|maps| !maps.is_empty())
        .ok_or("missing lobby missions")?;
    let raw_shapes = file_index(root, "work/assets/data/shapes")?;
    let mut statics = BTreeSet::new();
    for (id, map) in maps {
        let preview = format!("data/missions/{}.png", id.to_ascii_lowercase());
        let source = Path::new("work/assets").join(relative(&preview)?);
        if root.join(&source).is_file() {
            add(bundle, &preview, source, "map_previews");
        }
        if let Some(terrain) = map.get("terrainFile") {
            let terrain = terrain
                .as_str()
                .ok_or_else(|| format!("{id}: invalid terrain file"))?;
            let path = format!("data/missions/{terrain}");
            let source = Path::new("work/assets").join(relative(&path)?);
            add(bundle, &path, source, "terrain");
        }
        for entry in map["statics"]
            .as_array()
            .ok_or_else(|| format!("{id}: missing statics"))?
        {
            let shape = entry["shape"]
                .as_str()
                .ok_or_else(|| format!("{id}: invalid static shape"))?;
            let path = shape
                .strip_prefix("scene/")
                .unwrap_or(shape)
                .to_ascii_lowercase();
            let _ = relative(&path)?;
            let _ = statics.insert(path);
        }
    }
    for shape in statics {
        let stem = shape
            .strip_suffix(".dts")
            .ok_or_else(|| format!("invalid static shape: {shape}"))?;
        let model = format!("{stem}.ktx2.glb");
        add(
            bundle,
            &format!("statics/{model}"),
            static_input(converted, "work/converted", &model)?,
            "statics",
        );
        add(
            bundle,
            &format!("statics/{shape}"),
            static_input(&raw_shapes, "work/assets", &shape)?,
            "static_headers",
        );
    }
    Ok(())
}

/// Includes just the full player and weapon models from the converted appearance directories.
fn appearance(path: &str) -> Option<&'static str> {
    let tail = path.strip_prefix("data/shapes/")?;
    let mut parts = tail.split('/');
    match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("player"), Some(_), Some("player.ktx2.glb"), None) => Some("players"),
        (Some("weapons"), Some(_), Some("weapon.ktx2.glb"), None) => Some("weapons"),
        _ => None,
    }
}

/// Prepares the single lobby bundle for the immutable asset-pack writer.
// spec: docs/specs/game/scenes/lobby.md#private-release-assets
pub(super) fn plan(root: &Path) -> Result<BTreeMap<String, Bundle>, String> {
    let mut bundle = Bundle {
        source_root: Some(root.to_path_buf()),
        ..Bundle::default()
    };
    let content_path = PathBuf::from("packages/game-schema/fixtures/content.mvp.json");
    let content: Value =
        serde_json::from_slice(&read_under(root, &content_path)?).map_err(|e| e.to_string())?;
    add(&mut bundle, "content.json", content_path, "content");
    add(
        &mut bundle,
        "ktx2-manifest.json",
        PathBuf::from("work/converted/ktx2-manifest.json"),
        "textures",
    );
    add(
        &mut bundle,
        "terrain.wasm",
        PathBuf::from("packages/terrain/dist/botzin_terrain.wasm"),
        "terrain",
    );

    let converted = file_index(root, "work/converted/data")?;
    stage_missions(root, &mut bundle, &content, &converted)?;
    for (key, source) in converted {
        let path = key
            .strip_prefix("work/converted/")
            .ok_or("not a converted asset")?;
        let extension = Path::new(path).extension().and_then(|ext| ext.to_str());
        let role = if path.starts_with("data/interiors/") && extension == Some("glb") {
            Some("interiors")
        } else if ["data/skies/", "data/textures/", "data/terrains/"]
            .iter()
            .any(|prefix| path.starts_with(prefix))
            && matches!(extension, Some("json" | "webp" | "ktx2" | "bin"))
        {
            Some("world")
        } else {
            appearance(path)
        };
        if let Some(role) = role {
            let delivered = source
                .strip_prefix("work/converted")
                .map_err(|err| err.to_string())?
                .to_str()
                .ok_or("non-UTF-8 converted asset path")?
                .replace('\\', "/");
            add(&mut bundle, &delivered, source, role);
        }
    }
    if !bundle.files.values().any(|roles| roles.contains("players")) {
        return Err("no converted player models for lobby".into());
    }
    Ok(BTreeMap::from([(NAME.to_owned(), bundle)]))
}
