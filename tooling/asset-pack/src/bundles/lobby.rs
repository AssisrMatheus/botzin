//! Assembles the renderer's private lobby inputs from an already converted checkout.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::{Bundle, read_under, relative};
use crate::reviewed_ktx::Tier;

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

/// Extracts relative external `images[*].uri` filenames from a binary glTF's JSON chunk.
fn glb_external_uris(bytes: &[u8]) -> Result<Vec<String>, String> {
    if bytes.len() < 20 || bytes.get(0..4) != Some(b"glTF") || bytes.get(16..20) != Some(b"JSON") {
        return Ok(Vec::new());
    }
    let len_bytes: [u8; 4] = bytes
        .get(12..16)
        .ok_or("truncated GLB JSON length")?
        .try_into()
        .map_err(|_| "truncated GLB JSON length")?;
    let json_len = usize::try_from(u32::from_le_bytes(len_bytes)).map_err(|e| e.to_string())?;
    let json_end = 20_usize.checked_add(json_len).ok_or("GLB JSON overflow")?;
    let slice = bytes.get(20..json_end).ok_or("truncated GLB JSON")?;
    let doc: Value = serde_json::from_slice(slice).map_err(|e| format!("GLB JSON: {e}"))?;
    let mut uris = Vec::new();
    for image in doc
        .get("images")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(uri) = image.get("uri").and_then(Value::as_str)
            && !uri.is_empty()
            && !uri.starts_with("data:")
        {
            let _ = relative(uri)?;
            uris.push(uri.to_owned());
        }
    }
    Ok(uris)
}

/// Stages a GLB plus any external relative `images[*].uri` files beside it into `bundle`.
fn stage_glb_with_uris(
    root: &Path,
    bundle: &mut Bundle,
    converted: &BTreeMap<String, PathBuf>,
    delivered_glb: &str,
    source_glb: PathBuf,
    role: &str,
) -> Result<(), String> {
    let bytes = read_under(root, &source_glb)?;
    let uris = glb_external_uris(&bytes)?;
    let source_dir = source_glb
        .parent()
        .and_then(Path::to_str)
        .map_or_default(|s| s.replace('\\', "/"));
    let delivered_dir = delivered_glb.rsplit_once('/').map_or("", |(dir, _)| dir);
    add(bundle, delivered_glb, source_glb, role);
    for uri in uris {
        let lookup = if source_dir.is_empty() {
            uri.to_ascii_lowercase()
        } else {
            format!("{}/{uri}", source_dir.to_ascii_lowercase())
        };
        let uri_source = converted.get(&lookup).cloned().ok_or_else(|| {
            format!("missing external texture URI `{uri}` referenced by {delivered_glb}")
        })?;
        let delivered_uri = if delivered_dir.is_empty() {
            uri
        } else {
            format!("{delivered_dir}/{uri}")
        };
        add(bundle, &delivered_uri, uri_source, role);
    }
    Ok(())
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
        let source = static_input(converted, "work/converted", &model)?;
        stage_glb_with_uris(
            root,
            bundle,
            converted,
            &format!("statics/{model}"),
            source,
            "statics",
        )?;
        let classic_sibling = format!("{stem}.classic.ktx2.glb");
        if let Ok(classic_source) = static_input(converted, "work/converted", &classic_sibling) {
            stage_glb_with_uris(
                root,
                bundle,
                converted,
                &format!("statics/{classic_sibling}"),
                classic_source,
                "statics",
            )?;
        }
        for tier in Tier::ALL {
            let tiered = format!("{stem}.{}.ktx2.glb", tier.as_str());
            if let Ok(tier_source) = static_input(converted, "work/converted", &tiered) {
                stage_glb_with_uris(
                    root,
                    bundle,
                    converted,
                    &format!("statics/{tiered}"),
                    tier_source,
                    "statics",
                )?;
            }
        }
        add(
            bundle,
            &format!("statics/{shape}"),
            static_input(&raw_shapes, "work/assets", &shape)?,
            "static_headers",
        );
    }
    Ok(())
}

/// Whether `file` is `<stem>.ktx2.glb`, `<stem>.classic.ktx2.glb`, `<stem>.<tier>.ktx2.glb`, or an external
/// split KTX2 image `<stem>.*.ktx2` (`work/texture-contract.md`).
fn is_model_or_tier(file: &str, stem: &str) -> bool {
    let Some(rest) = file.strip_prefix(stem) else {
        return false;
    };
    if rest == ".ktx2.glb" || rest == ".classic.ktx2.glb" {
        return true;
    }
    if rest.starts_with('.')
        && Path::new(rest)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ktx2"))
    {
        return true;
    }
    Tier::ALL
        .iter()
        .any(|tier| rest == format!(".{}.ktx2.glb", tier.as_str()))
}

/// Includes just the full player and weapon models (and their reviewed texture tiers) from the converted appearance directories.
fn appearance(path: &str) -> Option<&'static str> {
    let tail = path.strip_prefix("data/shapes/")?;
    let mut parts = tail.split('/');
    match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("player"), Some(_), Some(file), None) if is_model_or_tier(file, "player") => {
            Some("players")
        }
        (Some("weapons"), Some(_), Some(file), None) if is_model_or_tier(file, "weapon") => {
            Some("weapons")
        }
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
    for (key, source) in &converted {
        let path = key
            .strip_prefix("work/converted/")
            .ok_or("not a converted asset")?;
        let extension = Path::new(path).extension().and_then(|ext| ext.to_str());
        let role =
            if path.starts_with("data/interiors/") && matches!(extension, Some("glb" | "ktx2")) {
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
            if extension == Some("glb") {
                stage_glb_with_uris(
                    root,
                    &mut bundle,
                    &converted,
                    &delivered,
                    source.clone(),
                    role,
                )?;
            } else {
                add(&mut bundle, &delivered, source.clone(), role);
            }
        }
    }
    if !bundle.files.values().any(|roles| roles.contains("players")) {
        return Err("no converted player models for lobby".into());
    }
    Ok(BTreeMap::from([(NAME.to_owned(), bundle)]))
}

#[cfg(test)]
mod tests {
    use super::{appearance, glb_external_uris};
    use serde_json::json;

    /// Both classic, `.classic` sibling, reviewed-tier, and external split KTX2 files are staged into `lobby/world`.
    #[test]
    fn appearance_accepts_classic_and_reviewed_tier_models() {
        assert_eq!(
            appearance("data/shapes/player/bot01/player.ktx2.glb"),
            Some("players")
        );
        assert_eq!(
            appearance("data/shapes/player/bot01/player.classic.ktx2.glb"),
            Some("players")
        );
        assert_eq!(
            appearance("data/shapes/player/bot01/player.high.ktx2.glb"),
            Some("players")
        );
        assert_eq!(
            appearance("data/shapes/player/bot01/player.img0.ktx2"),
            Some("players")
        );
        assert_eq!(
            appearance("data/shapes/weapons/singlecannon/weapon.ultra.ktx2.glb"),
            Some("weapons")
        );
        assert_eq!(
            appearance("data/shapes/weapons/singlecannon/weapon.ultra.img0.ktx2"),
            Some("weapons")
        );
        assert_eq!(
            appearance("data/shapes/player/bot01/player_view.high.ktx2.glb"),
            None
        );
    }

    /// External `images[*].uri` references are extracted from GLB JSON chunks while embedded images and data URIs are skipped.
    #[test]
    fn extracts_relative_external_texture_uris_from_glb() {
        let doc = json!({
            "asset": { "version": "2.0" },
            "images": [
                { "bufferView": 0, "mimeType": "image/ktx2" },
                { "uri": "platform.ultra.img1.ktx2", "mimeType": "image/ktx2" },
                { "uri": "data:image/ktx2;base64,AA==" }
            ]
        });
        let mut json_bytes = serde_json::to_vec(&doc).unwrap();
        while !json_bytes.len().is_multiple_of(4) {
            json_bytes.push(b' ');
        }
        let total = u32::try_from(20 + json_bytes.len()).unwrap();
        let mut glb = Vec::new();
        glb.extend_from_slice(b"glTF");
        glb.extend_from_slice(&2_u32.to_le_bytes());
        glb.extend_from_slice(&total.to_le_bytes());
        glb.extend_from_slice(&u32::try_from(json_bytes.len()).unwrap().to_le_bytes());
        glb.extend_from_slice(b"JSON");
        glb.extend_from_slice(&json_bytes);
        assert_eq!(
            glb_external_uris(&glb).unwrap(),
            vec!["platform.ultra.img1.ktx2".to_owned()]
        );
    }

    /// Builds a minimal valid binary glTF with an optional relative external KTX2 image URI.
    fn minimal_glb(uri: Option<&str>) -> Vec<u8> {
        let doc = uri.map_or_else(
            || json!({"asset":{"version":"2.0"}}),
            |u| json!({"asset":{"version":"2.0"},"images":[{"uri":u,"mimeType":"image/ktx2"}]}),
        );
        let mut jb = serde_json::to_vec(&doc).unwrap();
        while !jb.len().is_multiple_of(4) {
            jb.push(b' ');
        }
        let total = u32::try_from(20 + jb.len()).unwrap();
        let mut out = Vec::new();
        out.extend_from_slice(b"glTF");
        out.extend_from_slice(&2_u32.to_le_bytes());
        out.extend_from_slice(&total.to_le_bytes());
        out.extend_from_slice(&u32::try_from(jb.len()).unwrap().to_le_bytes());
        out.extend_from_slice(b"JSON");
        out.extend_from_slice(&jb);
        out
    }

    /// `lobby::plan` stages lightmap `.ktx2`, classic/tier GLBs, and external spilled `.img*.ktx2` URIs for statics and interiors.
    #[test]
    fn lobby_plan_stages_lightmaps_tiers_and_external_uris() {
        use super::{NAME, plan};
        use std::fs;

        let root = std::env::temp_dir().join(format!("botzin-lobby-plan-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for dir in [
            "packages/game-schema/fixtures",
            "packages/terrain/dist",
            "work/assets/data/missions",
            "work/assets/data/shapes/scene",
            "work/converted/data/shapes/scene",
            "work/converted/data/shapes/player/bot01",
            "work/converted/data/interiors/buildings/building_a",
            "work/converted/data/terrains",
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        fs::write(
            root.join("packages/game-schema/fixtures/content.mvp.json"),
            br#"{"maps":{"world_1":{"terrainFile":"world_1.ter","statics":[{"shape":"scene/tree.dts"}]}}}"#,
        )
        .unwrap();
        fs::write(root.join("packages/terrain/dist/botzin_terrain.wasm"), b"w").unwrap();
        fs::write(root.join("work/converted/ktx2-manifest.json"), b"{}").unwrap();
        fs::write(root.join("work/assets/data/missions/world_1.ter"), b"ter").unwrap();
        fs::write(root.join("work/assets/data/shapes/scene/tree.dts"), b"dts").unwrap();
        for (path, bytes) in [
            (
                "work/converted/data/shapes/scene/tree.ktx2.glb",
                minimal_glb(None),
            ),
            (
                "work/converted/data/shapes/scene/tree.classic.ktx2.glb",
                minimal_glb(None),
            ),
            (
                "work/converted/data/shapes/scene/tree.ultra.ktx2.glb",
                minimal_glb(Some("tree.ultra.img0.ktx2")),
            ),
            (
                "work/converted/data/shapes/scene/tree.ultra.img0.ktx2",
                b"\xABKTX 20\xBB\r\n\x1A\n".to_vec(),
            ),
            (
                "work/converted/data/shapes/player/bot01/player.ktx2.glb",
                minimal_glb(None),
            ),
            (
                "work/converted/data/shapes/player/bot01/player.high.ktx2.glb",
                minimal_glb(None),
            ),
            (
                "work/converted/data/interiors/buildings/building_a/bda.ultra.ktx2.glb",
                minimal_glb(Some("bda.ultra.img0.ktx2")),
            ),
            (
                "work/converted/data/interiors/buildings/building_a/bda.ultra.img0.ktx2",
                b"\xABKTX 20\xBB\r\n\x1A\n".to_vec(),
            ),
            (
                "work/converted/data/terrains/world_1_light.ktx2",
                b"\xABKTX 20\xBB\r\n\x1A\n".to_vec(),
            ),
            (
                "work/converted/data/terrains/deadcolony_interior0_lm.ktx2",
                b"\xABKTX 20\xBB\r\n\x1A\n".to_vec(),
            ),
        ] {
            fs::write(root.join(path), bytes).unwrap();
        }
        let bundles = plan(&root).unwrap();
        let files = &bundles[NAME].files;
        for expected in [
            "statics/tree.ktx2.glb",
            "statics/tree.classic.ktx2.glb",
            "statics/tree.ultra.ktx2.glb",
            "statics/tree.ultra.img0.ktx2",
            "data/shapes/player/bot01/player.ktx2.glb",
            "data/shapes/player/bot01/player.high.ktx2.glb",
            "data/interiors/buildings/building_a/bda.ultra.ktx2.glb",
            "data/interiors/buildings/building_a/bda.ultra.img0.ktx2",
            "data/terrains/world_1_light.ktx2",
            "data/terrains/deadcolony_interior0_lm.ktx2",
        ] {
            assert!(files.contains_key(expected), "missing {expected}");
        }
        let _ = fs::remove_dir_all(&root);
    }
}
