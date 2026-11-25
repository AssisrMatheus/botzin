//! Consume Changesets for the pnpm workspace and keep paired Cargo packages at the same version.
use jiff::{Timestamp, tz::TimeZone};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use toml_edit::DocumentMut;

/// Runs a release step in the repository root, preserving its console output.
fn step(cwd: &Path, command: &mut Command) -> Result<(), String> {
    let status = command
        .current_dir(cwd)
        .status()
        .map_err(|err| format!("{command:?}: {err}"))?;
    if !status.success() {
        return Err(format!("{command:?} exited with {status}"));
    }
    Ok(())
}

/// Builds a pnpm invocation using the same CLI that started this workspace script.
fn pnpm() -> Result<Command, String> {
    let path = PathBuf::from(
        std::env::var_os("npm_execpath")
            .ok_or("run through pnpm --filter @botzin/release version:workspaces")?,
    );
    if matches!(
        path.extension().and_then(|ext| ext.to_str()),
        Some("js" | "cjs" | "mjs")
    ) {
        let mut node = Command::new("node");
        let _ = node.arg(path);
        Ok(node)
    } else {
        Ok(Command::new(path))
    }
}

/// Reads standard Changesets Markdown entries. README and dotfiles belong to configuration.
fn notes(cwd: &Path) -> Result<Vec<PathBuf>, String> {
    let mut entries = Vec::new();
    for item in fs::read_dir(cwd.join(".changeset")).map_err(|e| e.to_string())? {
        let path = item.map_err(|e| e.to_string())?.path();
        if path.is_file()
            && path.extension().is_some_and(|ext| ext == "md")
            && path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    !name.starts_with('.')
                        && !name.eq_ignore_ascii_case("README.md")
                        && !matches!(name, "AGENTS.md" | "CLAUDE.md" | "GEMINI.md")
                })
        {
            entries.push(path);
        }
    }
    Ok(entries)
}

/// Changes only the string value of a paired crate's version, preserving comments and dependency constraints.
fn aligned(source: &str, version: &str) -> Result<Option<String>, String> {
    let mut manifest: DocumentMut = source
        .parse()
        .map_err(|e: toml_edit::TomlError| e.to_string())?;
    let value = manifest
        .get_mut("package")
        .and_then(|pkg| pkg.get_mut("version"))
        .and_then(toml_edit::Item::as_value_mut)
        .ok_or("missing package.version")?;
    if value.as_str() == Some(version) {
        return Ok(None);
    }
    let _ = semver::Version::parse(version).map_err(|e| e.to_string())?;
    let decor = value.decor().clone();
    *value = toml_edit::Value::from(version);
    *value.decor_mut() = decor;
    Ok(Some(manifest.to_string()))
}

/// Obtains the local member manifests through Cargo, so excluded and external packages are never edited.
fn sync_crates(cwd: &Path) -> Result<(), String> {
    let output = Command::new("cargo")
        .current_dir(cwd)
        .args(["metadata", "--no-deps", "--format-version", "1"])
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }
    let metadata: Value = serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
    for package in metadata
        .get("packages")
        .and_then(Value::as_array)
        .ok_or("missing workspace packages")?
    {
        let path = Path::new(
            package
                .get("manifest_path")
                .and_then(Value::as_str)
                .ok_or("missing manifest path")?,
        );
        let manifest = path.with_file_name("package.json");
        let npm: Value = serde_json::from_slice(&super::read(&manifest)?)
            .map_err(|e| format!("{}: {e}", manifest.display()))?;
        let version = npm
            .get("version")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("missing version in {}", manifest.display()))?;
        let source = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        if let Some(updated) =
            aligned(&source, version).map_err(|e| format!("{}: {e}", path.display()))?
        {
            super::write(path, updated.as_bytes())?;
        }
    }
    step(cwd, Command::new("cargo").args(["update", "--workspace"]))
}

/// Produces the canonical dated CDN identifier from a UTC instant.
fn dated_id(instant: Timestamp) -> String {
    instant
        .to_zoned(TimeZone::UTC)
        .strftime("%Y-%-m-%-d-%-H.%-M.%-S")
        .to_string()
}

/// Bumps pnpm packages, synchronizes Cargo members and both locks, then records the reviewed deployment ID.
// spec: docs/specs/release/versions.md#workspace-package-versions
pub(super) fn version(cwd: &Path) -> Result<String, String> {
    let pending = notes(cwd)?;
    if pending.is_empty() {
        return Ok("PASS release version-workspaces: no changesets".to_owned());
    }
    let report = cwd
        .join("work")
        .join(format!("changeset-plan-{}.json", std::process::id()));
    fs::create_dir_all(cwd.join("work")).map_err(|e| e.to_string())?;
    step(
        cwd,
        pnpm()?
            .args(["exec", "changeset", "status", "--output"])
            .arg(&report),
    )?;
    let plan: Value = serde_json::from_slice(&super::read(&report)?).map_err(|e| e.to_string())?;
    fs::remove_file(report).map_err(|e| e.to_string())?;
    let has_bump = plan
        .get("releases")
        .and_then(Value::as_array)
        .ok_or("missing Changesets release plan")?
        .iter()
        .any(|entry| entry.get("oldVersion") != entry.get("newVersion"));
    let version = dated_id(Timestamp::now());
    let marker = cwd.join("release.json");
    if has_bump && marker.exists() {
        let old: Value =
            serde_json::from_slice(&super::read(&marker)?).map_err(|e| e.to_string())?;
        let previous = old
            .get("version")
            .and_then(Value::as_str)
            .ok_or("missing previous release version")?;
        if !super::release_id(previous)
            || asset_pack::bundles::version_fields(previous)
                >= asset_pack::bundles::version_fields(&version)
        {
            return Err(format!(
                "current UTC release {version} must follow previous release {previous}"
            ));
        }
    }
    step(cwd, pnpm()?.args(["exec", "changeset", "version"]))?;
    if pending.iter().any(|note| note.exists()) {
        return Err("Changesets did not consume all pending notes".into());
    }
    if !has_bump {
        return Ok("PASS release version-workspaces: consumed empty changesets".to_owned());
    }
    sync_crates(cwd)?;
    step(
        cwd,
        pnpm()?.args([
            "install",
            "--lockfile-only",
            "--no-frozen-lockfile",
            "--ignore-scripts",
        ]),
    )?;
    super::write_json(&marker, &json!({ "version": version }))?;
    Ok(format!("PASS release version-workspaces: {version}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A version bump preserves TOML formatting, comments and dependency versions and repeats cleanly.
    #[test]
    fn changes_only_package_version() {
        let source = "[package]\nname = \"x\"\nversion = \"0.1.0\" # package\n[dependencies]\ny = \"0.1.0\"\n";
        let updated = source.replacen("0.1.0", "0.1.1", 1);
        assert_eq!(aligned(source, "0.1.1"), Ok(Some(updated.clone())));
        assert_eq!(aligned(&updated, "0.1.1"), Ok(None));
        assert!(aligned(source, "invalid").is_err());
    }

    /// UTC and unpadded date and time survive a timezone boundary.
    #[test]
    fn utc_release_id() {
        assert_eq!(
            "2026-01-03T20:04:05-05:00"
                .parse()
                .map(dated_id)
                .ok()
                .as_deref(),
            Some("2026-1-4-1.4.5")
        );
    }
}
