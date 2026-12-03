//! Allocate a dated immutable asset snapshot from the complete bytes produced on the workstation.
use super::{
    copy_tree, dated, export_stage, file_set, option, read, read_under, string, write, write_json,
};
use jiff::Timestamp;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

/// All significant fields of the root index, excluding its own version label.
fn index(path: &Path) -> Result<Value, String> {
    let mut doc: Value = serde_json::from_slice(&read(&path.join("index.json"))?)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    let _ = doc
        .as_object_mut()
        .ok_or("invalid asset index")?
        .remove("assets");
    Ok(doc)
}

/// Tests every served file, ignoring only the version field in the root index.
fn matches(
    source: &Path,
    files: &BTreeSet<String>,
    expected: &Value,
    prior: &Path,
) -> Result<bool, String> {
    if index(prior)? != *expected || *files != file_set(prior)? {
        return Ok(false);
    }
    for name in files.iter().filter(|name| name.as_str() != "index.json") {
        if read_under(source, name)? != read_under(prior, name)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Lists previously published versions by their six date fields. The retained R2 export takes precedence.
fn history(base: &Path, known: &mut BTreeMap<[u32; 6], PathBuf>) -> Result<(), String> {
    for item in fs::read_dir(base).map_err(|e| format!("{}: {e}", base.display()))? {
        let item = item.map_err(|e| e.to_string())?;
        let name = item
            .file_name()
            .into_string()
            .map_err(|_| "non-UTF-8 asset version")?;
        if name.starts_with('.') {
            continue;
        }
        let key = asset_pack::bundles::version_fields(&name)
            .ok_or_else(|| format!("invalid asset version {name}"))?;
        if !item.file_type().map_err(|e| e.to_string())?.is_dir() {
            return Err(format!("invalid asset version folder {name}"));
        }
        let _ = known.insert(key, item.path());
    }
    Ok(())
}

/// Allocates an unused UTC second, including when two different local exports finish within the same second.
fn next_id(mut now: Timestamp, known: &BTreeMap<[u32; 6], PathBuf>) -> Result<String, String> {
    loop {
        let id = super::workspaces::dated_id(now);
        let key = asset_pack::bundles::version_fields(&id).ok_or("invalid UTC asset stamp")?;
        if !known.contains_key(&key) {
            return Ok(id);
        }
        now = now
            .checked_add(std::time::Duration::from_secs(1))
            .map_err(|e| e.to_string())?;
    }
}

/// Locates the newest matching release, or checks that an explicit pin names precisely these bytes.
fn choose<'a>(
    known: &'a BTreeMap<[u32; 6], PathBuf>,
    requested: Option<&str>,
    source: &Path,
    files: &BTreeSet<String>,
    content: &Value,
) -> Result<Option<&'a Path>, String> {
    let mut duplicate = None;
    for path in known.values().rev() {
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("invalid version folder")?;
        if matches(source, files, content, path)? {
            if requested.is_none_or(|pin| pin == name) {
                return Ok(Some(path));
            }
            duplicate = Some(name);
        } else if requested == Some(name) {
            return Err(format!(
                "assets {name} is already published with different content"
            ));
        }
    }
    if let Some(name) = duplicate {
        return Err(format!(
            "identical asset content is already published at {name}"
        ));
    }
    Ok(None)
}

/// Selects an existing byte-identical version, or verifies and publishes a new self-contained snapshot.
/// Writes the selected index back to the candidate, preserving its published bytes for the rest of staging.
// spec: docs/specs/release/versions.md#static-release-staging
pub(super) fn select(
    root: &Path,
    opt: &BTreeMap<String, String>,
    now: Timestamp,
) -> Result<String, String> {
    let source = Path::new(option(opt, "candidate")?)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let base = root.join("assets");
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let base = base.canonicalize().map_err(|e| e.to_string())?;
    let prior = opt
        .get("prior")
        .map(Path::new)
        .map(Path::canonicalize)
        .transpose()
        .map_err(|e| e.to_string())?;
    for path in std::iter::once(&base).chain(prior.iter()) {
        if source.starts_with(path) || path.starts_with(&source) {
            return Err("asset candidate overlaps published versions".into());
        }
    }
    let requested = opt.get("version").map(String::as_str);
    if let Some(version) = requested {
        dated("assets", version)?;
    }
    let guard = export_stage(root)?;
    let mut known = BTreeMap::new();
    if let Some(prior) = &prior {
        history(prior, &mut known)?;
    }
    history(&base, &mut known)?;
    if let Some(baseline) = opt.get("baseline") {
        dated("assets", baseline)?;
        if !asset_pack::bundles::version_fields(baseline)
            .is_some_and(|fields| known.contains_key(&fields))
        {
            return Err(format!(
                "restore the published assets/{baseline}/ snapshot to {} before comparing the new export",
                base.display()
            ));
        }
    }
    let files = file_set(&source)?;
    let content = index(&source)?;
    let existing = choose(&known, requested, &source, &files, &content)?;
    let version = if let Some(path) = existing {
        path.file_name()
            .and_then(|n| n.to_str())
            .ok_or("invalid version folder")?
            .to_owned()
    } else if let Some(name) = requested {
        name.to_owned()
    } else {
        next_id(now, &known)?
    };
    let target = base.join(&version);
    if let Some(earlier) = prior.map(|p| p.join(&version)).filter(|p| p.is_dir())
        && target.is_dir()
        && (!matches(&source, &files, &content, &earlier)?
            || read(&earlier.join("index.json"))? != read(&target.join("index.json"))?)
    {
        return Err(format!(
            "previous release and retained export disagree on immutable assets {version}"
        ));
    }
    if !target.is_dir() {
        let candidate = guard.stage.join(&version);
        if let Some(path) = existing {
            copy_tree(path, &candidate)?;
        } else {
            copy_tree(&source, &candidate)?;
            let mut stamped = content;
            let _ = stamped
                .as_object_mut()
                .ok_or("invalid asset index")?
                .insert("assets".into(), Value::String(version.clone()));
            write_json(&candidate.join("index.json"), &stamped)?;
        }
        let _ = asset_pack::bundles::check(&guard.stage, Some(&version))?;
        fs::rename(&candidate, &target).map_err(|e| format!("{}: {e}", target.display()))?;
    }
    let bytes = read(&target.join("index.json"))?;
    let doc: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if string(&doc, "assets")? != version {
        return Err(format!("asset folder/index mismatch: {version}"));
    }
    write(&source.join("index.json"), &bytes)?;
    Ok(format!(
        "Assets pin: {version}\nPASS release snapshot-assets"
    ))
}
