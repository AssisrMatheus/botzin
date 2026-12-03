//! Exports the bytes a static game-content origin serves from an already staged local release.

use super::{CHANNEL_SCHEMA, CLIENT_SCHEMA, SIM_SCHEMA, export_stage};
use super::{
    check_published_sim, copy_tree, dated, document, file_set, publish, read, read_under, string,
};
use std::fs;
use std::path::Path;

/// Publishes an immutable tree, or checks a previously exported tree for identical bytes.
fn immutable(source: &Path, parent: &Path, name: &str) -> Result<(), String> {
    let dest = parent.join(name);
    if !dest.exists() {
        return publish(parent, name, |tmp| copy_tree(source, tmp));
    }
    let files = file_set(source)?;
    if files != file_set(&dest)? {
        return Err(format!("immutable file list changed: {}", dest.display()));
    }
    for file in files {
        if read_under(source, &file)? != read_under(&dest, &file)? {
            return Err(format!(
                "immutable file changed: {}",
                dest.join(file).display()
            ));
        }
    }
    Ok(())
}

/// Exports every retained dated asset or simulation directory after checking its published manifests.
fn versions(root: &Path, out: &Path, kind: &str) -> Result<usize, String> {
    let base = root.join(kind);
    let mut count = 0;
    for entry in fs::read_dir(&base).map_err(|e| format!("{}: {e}", base.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "non-UTF-8 version")?;
        if kind == "sim" && name == "channels" {
            continue;
        }
        if !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            return Err(format!("unexpected {kind} entry {name}"));
        }
        dated(kind, &name)?;
        if kind == "sim" {
            check_published_sim(root, &name)?;
        } else {
            let _ = asset_pack::bundles::check(&base, Some(&name))?;
        }
        immutable(&entry.path(), &out.join(kind), &name)?;
        count += 1;
    }
    Ok(count)
}

/// Installs a file with a single rename, leaving identical exports intact and rejecting changed immutable files.
fn install(dest: &Path, temp: &Path, bytes: &[u8], mutable: bool) -> Result<(), String> {
    if dest.exists() {
        if read(dest)? == bytes {
            return Ok(());
        }
        if !mutable {
            return Err(format!("immutable file changed: {}", dest.display()));
        }
    }
    fs::create_dir_all(dest.parent().ok_or("missing destination parent")?)
        .map_err(|e| e.to_string())?;
    super::write(temp, bytes)?;
    fs::rename(temp, dest).map_err(|e| format!("{}: {e}", dest.display()))
}

/// Reads and verifies the stable channel named by a release category.
fn stable(root: &Path, kind: &str) -> Result<String, String> {
    let doc = document(
        &root.join(kind).join("channels/stable.json"),
        CHANNEL_SCHEMA,
    )?;
    let pin = string(&doc, kind)?;
    dated(kind, pin)?;
    Ok(pin.to_owned())
}

/// Stages validation records for exactly the maps referenced by the pinned simulation.
fn validation(derived: &Path, sim: &Path, out: &Path) -> Result<usize, String> {
    let release = document(&sim.join("release.json"), SIM_SCHEMA)?;
    let files = release
        .get("files")
        .and_then(serde_json::Value::as_object)
        .ok_or("missing simulation files")?;
    let mut count = 0;
    for file in files.keys() {
        let Some(map) = file
            .strip_prefix("maps/")
            .and_then(|p| p.strip_suffix("/shapes.blob"))
        else {
            continue;
        };
        let src = derived.join(super::relative(map)?);
        for (local, staged) in [
            ("content.json", "content.json".to_owned()),
            ("shapes.blob", file.clone()),
            ("terrain.ter", format!("maps/{map}/terrain.ter")),
        ] {
            if read_under(&src, local)? != read_under(sim, &staged)? {
                return Err(format!(
                    "validation input {map}/{local} differs from sim release"
                ));
            }
        }
        let _ = sim_derive::cli::stage_documents(&src, out)?;
        count += 1;
    }
    if count == 0 {
        return Err("no validation maps in the pinned sim".into());
    }
    Ok(count)
}

/// Verifies that the offline list describes real bytes under the given game pins before publishing its URL.
fn offline_bytes(root: &Path, path: &str, assets: &str, sim: &str) -> Result<Vec<u8>, String> {
    let bytes = read_under(root, path)?;
    let doc: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|e| format!("{path}: {e}"))?;
    if string(&doc, "assets")? != assets || string(&doc, "sim")? != sim {
        return Err(format!("offline content does not match pins: {path}"));
    }
    let files = doc
        .get("files")
        .and_then(serde_json::Value::as_array)
        .filter(|rows| !rows.is_empty())
        .ok_or("empty offline content list")?;
    let asset_prefix = format!("assets/{assets}/");
    let sim_prefix = format!("sim/{sim}/");
    let mut seen = std::collections::BTreeSet::new();
    for file in files {
        let url = string(file, "url")?
            .strip_prefix('/')
            .ok_or("expected a root-relative offline URL")?;
        if !(url.starts_with(&asset_prefix)
            || url.starts_with(&sim_prefix)
            || url.starts_with("sim/channels/"))
            || !seen.insert(url)
        {
            return Err(format!("unexpected offline URL: {url}"));
        }
        let payload = read_under(root, url)?;
        if file.get("bytes").and_then(serde_json::Value::as_u64)
            != u64::try_from(payload.len()).ok()
            || string(file, "sha256")? != super::hash(&payload)
        {
            return Err(format!("offline file size or hash mismatch: {url}"));
        }
    }
    Ok(bytes)
}

/// Writes the selected release's origin tree and publishes its sim channel pointers last.
// spec: docs/specs/release/versions.md#serving
pub(super) fn export(root: &Path, out: &Path, derived: &Path) -> Result<String, String> {
    fs::create_dir_all(out).map_err(|e| format!("{}: {e}", out.display()))?;
    let dest = out.canonicalize().map_err(|e| e.to_string())?;
    let src = root.canonicalize().map_err(|e| e.to_string())?;
    if src.starts_with(&dest) || dest.starts_with(&src) {
        return Err("export and staging directories overlap".into());
    }
    let sim = stable(&src, "sim")?;
    let client = stable(&src, "client")?;
    let client_doc = document(
        &src.join("client").join(client).join("client.json"),
        CLIENT_SCHEMA,
    )?;
    let assets = string(&client_doc, "assets")?;
    dated("assets", assets)?;
    let descriptor = document(&src.join("sim").join(&sim).join("release.json"), SIM_SCHEMA)?;
    if let Some(pin) = descriptor.get("assets").and_then(serde_json::Value::as_str)
        && pin != assets
    {
        return Err(format!(
            "stable client assets {assets} differ from stable sim assets {pin}"
        ));
    }
    if !src.join("assets").join(assets).is_dir() {
        return Err(format!("missing pinned assets {assets}"));
    }

    // Serialize mutable pointer writes and keep half-written metadata outside the served paths.
    let guard = export_stage(&dest)?;
    let temp = guard.stage.join(".file.tmp");

    let offline = format!("offline/{assets}/{sim}.json");
    let bytes = offline_bytes(&src, &offline, assets, &sim)?;
    let asset_count = versions(&src, &dest, "assets")?;
    let sim_count = versions(&src, &dest, "sim")?;
    let maps = validation(derived, &src.join("sim").join(&sim), &guard.stage)?;
    for key in file_set(&guard.stage)? {
        install(
            &dest.join("validation").join(&key),
            &temp,
            &read_under(&guard.stage, &key)?,
            false,
        )?;
    }
    install(&dest.join(offline), &temp, &bytes, false)?;
    let channels = src.join("sim/channels");
    for name in file_set(&channels)? {
        let channel = document(&channels.join(&name), CHANNEL_SCHEMA)?;
        let version = string(&channel, "sim")?;
        dated("sim", version)?;
        if !dest.join("sim").join(version).is_dir() {
            return Err(format!("unpublished channel target: {version}"));
        }
        install(
            &dest.join("sim/channels").join(&name),
            &temp,
            &read_under(&channels, &name)?,
            true,
        )?;
    }
    Ok(format!(
        "# Local CDN export\n\nAssets versions: {asset_count}\nSimulation versions: {sim_count}\nValidator maps: {maps}\nAssets pin: {assets}\nSimulation pin: {sim}\nOutput: {}\nPASS release export-cdn",
        out.display()
    ))
}
