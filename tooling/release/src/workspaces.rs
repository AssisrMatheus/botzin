//! Consume Changesets for the pnpm workspace and keep paired Cargo packages at the same version.
mod usage;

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
pub(super) fn dated_id(instant: Timestamp) -> String {
    instant
        .to_zoned(TimeZone::UTC)
        .strftime("%Y-%-m-%-d-%-H.%-M.%-S")
        .to_string()
}

/// Encodes the same UTC second for Cargo and pnpm, whose version fields require `SemVer`.
fn package_id(version: &str) -> String {
    version.replacen('-', ".", 2)
}

/// Reads the Changesets plan and gives each affected package the package spelling of the release ID.
fn plan(cwd: &Path, version: &str, since: Option<&str>) -> Result<Value, String> {
    let report = report_path(cwd);
    fs::create_dir_all(cwd.join("work")).map_err(|e| e.to_string())?;
    let mut command = pnpm()?;
    let _ = command
        .args(["exec", "changeset", "status", "--output"])
        .arg(&report);
    if let Some(base) = since {
        let _ = command.args(["--since", base]);
    }
    step(cwd, &mut command)?;
    let mut plan: Value =
        serde_json::from_slice(&super::read(&report)?).map_err(|e| e.to_string())?;
    fs::remove_file(report).map_err(|e| e.to_string())?;
    usage::stamp_plan(cwd, &mut plan, &package_id(version))?;
    Ok(plan)
}

/// Per-process transfer file for the Changesets command and library.
fn report_path(cwd: &Path) -> PathBuf {
    cwd.join("work")
        .join(format!("changeset-plan-{}.json", std::process::id()))
}

/// Reads the package entries from a prepared Changesets plan.
fn releases(plan: &Value) -> Result<&Vec<Value>, String> {
    plan.get("releases")
        .and_then(Value::as_array)
        .ok_or_else(|| "missing releases".to_owned())
}

/// Prints the current versions of packages that would take the release PR's UTC stamp.
pub(super) fn preview(cwd: &Path, since: Option<&str>) -> Result<String, String> {
    let plan = plan(cwd, &dated_id(Timestamp::now()), since)?;
    let mut lines = Vec::new();
    for entry in releases(&plan)? {
        if entry["type"] != "none" {
            lines.push(format!(
                "- {} ({})",
                entry["name"].as_str().ok_or("missing package")?,
                entry["oldVersion"].as_str().ok_or("missing version")?
            ));
        }
    }
    lines.sort();
    if lines.is_empty() {
        return Ok("No package version changes.".into());
    }
    Ok(format!(
        "Packages receiving the release timestamp (current versions):\n{}",
        lines.join("\n")
    ))
}

/// Stamps pnpm packages, synchronizes Cargo members and both locks, then records the reviewed deployment ID.
// spec: docs/specs/release/versions.md#workspace-package-versions
pub(super) fn version(cwd: &Path) -> Result<String, String> {
    let pending = notes(cwd)?;
    if pending.is_empty() {
        return Ok("PASS release version-workspaces: no changesets".to_owned());
    }
    let version = dated_id(Timestamp::now());
    let plan = plan(cwd, &version, None)?;
    let has_bump = releases(&plan)?.iter().any(|entry| entry["type"] != "none");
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
    let report = report_path(cwd);
    super::write_json(&report, &plan)?;
    step(
        cwd,
        Command::new("node")
            .arg(".changeset/apply.mjs")
            .arg(&report),
    )?;
    fs::remove_file(report).map_err(|e| e.to_string())?;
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
    super::write(&marker, marker_text(&version)?.as_bytes())?;
    Ok(format!("PASS release version-workspaces: {version}"))
}

/// The root `release.json` marker as the repository's formatter writes it: pretty JSON ending in a newline, so a
/// release stamp never leaves the tree failing `format-check`.
fn marker_text(version: &str) -> Result<String, String> {
    let mut text =
        serde_json::to_string_pretty(&json!({ "version": version })).map_err(|e| e.to_string())?;
    text.push('\n');
    Ok(text)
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

    /// The package and CDN forms name the same second and sort consecutive dates and hours chronologically.
    #[test]
    fn package_dates_sort_in_release_order() -> Result<(), String> {
        let mut earlier = semver::Version::new(0, 0, 0);
        for date in [
            "2026-2-9-9.2.1",
            "2026-2-9-10.2.1",
            "2026-2-10-0.0.0",
            "2026-11-25-0.16.1",
        ] {
            let next = semver::Version::parse(&package_id(date)).map_err(|e| e.to_string())?;
            if earlier >= next {
                return Err(format!("{next} must follow {earlier}"));
            }
            earlier = next;
        }
        if earlier.to_string() == "2026.11.25-0.16.1" {
            Ok(())
        } else {
            Err(format!("unexpected final stamp {earlier}"))
        }
    }

    /// The root marker is pretty JSON with a final newline, as Prettier formats it.
    #[test]
    fn marker_ends_with_a_newline() {
        assert_eq!(
            marker_text("2026-11-28-19.29.37").as_deref(),
            Ok("{\n  \"version\": \"2026-11-28-19.29.37\"\n}\n")
        );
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
