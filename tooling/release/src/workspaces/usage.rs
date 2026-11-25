//! Stamp released workspaces and the packages which use their runtime or build output.
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Command;

/// A package's previous stamp and local inputs that ship with or are compiled into it.
#[derive(Default)]
struct Package {
    /// Version currently stored in the package's manifest.
    version: String,
    /// Package names from the Cargo and pnpm workspaces used to build this package.
    uses: BTreeSet<String>,
}

/// Runs a metadata query and decodes its machine-readable output.
fn query(cwd: &Path, command: &mut Command) -> Result<Value, String> {
    let output = command
        .current_dir(cwd)
        .output()
        .map_err(|e| format!("{command:?}: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "{command:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    serde_json::from_slice(&output.stdout).map_err(|e| format!("{command:?}: {e}"))
}

/// Required string from a package manager's JSON result.
fn field<'a>(record: &'a Value, key: &str) -> Result<&'a str, String> {
    record
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing package field {key}"))
}

/// Local npm dependencies include regular, optional and peer inputs. A workspace alias names the real package.
fn npm_inputs(manifest: &Value, dir: &Path, paths: &BTreeMap<PathBuf, String>) -> BTreeSet<String> {
    let mut uses = BTreeSet::new();
    for field in ["dependencies", "optionalDependencies", "peerDependencies"] {
        for (name, spec) in manifest
            .get(field)
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            let Some(reference) = spec.as_str().and_then(|s| s.strip_prefix("workspace:")) else {
                continue;
            };
            if reference.starts_with('.') {
                if let Ok(path) = dir.join(reference).canonicalize()
                    && let Some(target) = paths.get(&path)
                {
                    let _ = uses.insert(target.clone());
                }
            } else {
                let target = reference
                    .rsplit_once('@')
                    .filter(|(target, _)| !target.is_empty())
                    .map_or(name.as_str(), |(target, _)| target);
                let _ = uses.insert(target.to_owned());
            }
        }
    }
    uses
}

/// Maps Cargo normal and build dependencies to pnpm package names by directory, including renamed crates.
fn cargo_inputs(
    metadata: &Value,
    paths: &BTreeMap<PathBuf, String>,
    packages: &mut BTreeMap<String, Package>,
) -> Result<(), String> {
    for member in metadata
        .get("packages")
        .and_then(Value::as_array)
        .ok_or("missing Cargo packages")?
    {
        let file = Path::new(field(member, "manifest_path")?);
        let dir = file
            .parent()
            .ok_or("missing Cargo workspace directory")?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let name = paths
            .get(&dir)
            .ok_or_else(|| format!("missing pnpm workspace for {}", file.display()))?;
        let package = packages
            .get_mut(name)
            .ok_or_else(|| format!("unknown workspace {name}"))?;
        for dependency in member
            .get("dependencies")
            .and_then(Value::as_array)
            .ok_or("missing Cargo dependencies")?
        {
            if dependency.get("kind").and_then(Value::as_str) == Some("dev") {
                continue;
            }
            if let Some(path) = dependency.get("path").and_then(Value::as_str) {
                let path = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
                if let Some(input) = paths.get(&path) {
                    let _ = package.uses.insert(input.clone());
                }
            }
        }
    }
    Ok(())
}

/// Includes every transitive consumer exactly once, preserving each directly requested release type and its notes.
fn stamp(
    releases: &mut Vec<Value>,
    packages: &BTreeMap<String, Package>,
    version: &str,
) -> Result<(), String> {
    let mut affected = BTreeSet::new();
    for entry in releases.iter() {
        if field(entry, "type")? != "none" {
            let _ = affected.insert(field(entry, "name")?.to_owned());
        }
    }
    // Each nonempty release stages these two dated artifacts, even for a manifest-only compatibility change.
    if !affected.is_empty() {
        for producer in ["@botzin/game", "@botzin/sim"] {
            if packages.contains_key(producer) {
                let _ = affected.insert(producer.to_owned());
            }
        }
    }
    loop {
        let size = affected.len();
        for (name, package) in packages {
            if !package.uses.is_disjoint(&affected) {
                let _ = affected.insert(name.clone());
            }
        }
        if size == affected.len() {
            break;
        }
    }
    for entry in releases.iter_mut() {
        let name = field(entry, "name")?;
        if affected.remove(name) {
            if field(entry, "type")? == "none" {
                entry["type"] = json!("patch");
            }
            entry["newVersion"] = json!(version);
        }
    }
    for name in affected {
        let package = packages
            .get(&name)
            .ok_or_else(|| format!("unknown workspace {name}"))?;
        releases.push(json!({"name": name, "oldVersion": package.version, "newVersion": version, "type":"patch", "changesets":[]}));
    }
    Ok(())
}

/// Assigns one package date to the Changesets plan and the transitive Cargo and npm consumers of its releases.
// spec: docs/specs/release/versions.md#workspace-package-versions
pub(super) fn stamp_plan(cwd: &Path, plan: &mut Value, version: &str) -> Result<(), String> {
    let workspace = query(
        cwd,
        super::pnpm()?.args(["--silent", "-r", "list", "--depth=-1", "--json"]),
    )?;
    let root = cwd.canonicalize().map_err(|e| e.to_string())?;
    let mut paths = BTreeMap::new();
    for member in workspace.as_array().ok_or("missing pnpm workspaces")? {
        let dir = Path::new(field(member, "path")?)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if dir != root {
            let _ = paths.insert(dir, field(member, "name")?.to_owned());
        }
    }
    let mut packages = BTreeMap::new();
    for (dir, name) in &paths {
        let file = dir.join("package.json");
        let manifest: Value = serde_json::from_slice(&crate::read(&file)?)
            .map_err(|e| format!("{}: {e}", file.display()))?;
        let _ = packages.insert(
            name.clone(),
            Package {
                version: field(&manifest, "version")?.to_owned(),
                uses: npm_inputs(&manifest, dir, &paths),
            },
        );
    }
    let cargo = query(
        cwd,
        Command::new("cargo").args(["metadata", "--no-deps", "--format-version", "1"]),
    )?;
    cargo_inputs(&cargo, &paths, &mut packages)?;
    stamp(
        plan.get_mut("releases")
            .and_then(Value::as_array_mut)
            .ok_or("missing Changesets releases")?,
        &packages,
        version,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A shared source reaches a renamed Rust build consumer and an npm peer consumer but skips dev-only users.
    #[test]
    fn stamps_mixed_transitive_consumers() -> Result<(), String> {
        let root = std::env::current_dir()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let src = root.join("src");
        let paths = BTreeMap::from([
            (root.clone(), "producer".to_owned()),
            (src.clone(), "compiler".to_owned()),
        ]);
        let mut packages: BTreeMap<String, Package> = ["producer", "compiler", "app", "test-only"]
            .into_iter()
            .map(|name| {
                (
                    name.to_owned(),
                    Package {
                        version: "1.0.0".into(),
                        ..Package::default()
                    },
                )
            })
            .collect();
        let cargo = json!({"packages":[{"manifest_path":src.join("Cargo.toml"),"dependencies":[{"name":"renamed","kind":"build","path":root}]},{"manifest_path":root.join("Cargo.toml"),"dependencies":[{"kind":"dev","path":src}]}]});
        cargo_inputs(&cargo, &paths, &mut packages)?;
        let manifest = json!({"peerDependencies":{"alias":"workspace:compiler@*"},"devDependencies":{"test-only":"workspace:*"}});
        packages.get_mut("app").ok_or("missing app")?.uses = npm_inputs(&manifest, &root, &paths);
        packages.get_mut("test-only").ok_or("missing fixture")?.uses = npm_inputs(
            &json!({"devDependencies":{"producer":"workspace:*"}}),
            &root,
            &paths,
        );
        let untouched = json!({"name":"test-only","type":"none","oldVersion":"1.0.0","newVersion":"1.0.0","changesets":[]});
        let mut releases = vec![
            json!({"name":"producer","type":"minor","changesets":["note"]}),
            json!({"name":"compiler","type":"none","oldVersion":"1.0.0","changesets":[]}),
            untouched.clone(),
        ];
        stamp(&mut releases, &packages, "2026.11.25-1.2.3")?;
        let expected = vec![
            json!({"name":"producer","type":"minor","changesets":["note"],"newVersion":"2026.11.25-1.2.3"}),
            json!({"name":"compiler","type":"patch","oldVersion":"1.0.0","changesets":[],"newVersion":"2026.11.25-1.2.3"}),
            untouched,
            json!({"name":"app","type":"patch","oldVersion":"1.0.0","newVersion":"2026.11.25-1.2.3","changesets":[]}),
        ];
        if releases != expected || !packages.get("producer").is_some_and(|p| p.uses.is_empty()) {
            return Err(format!(
                "unexpected release closure or dev edge: {releases:?}"
            ));
        }
        Ok(())
    }
}
