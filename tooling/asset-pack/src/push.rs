//! `asset-pack push` (T-427, ADR 0043): copies one released assets version into each app's git-ignored
//! `public/assets/` folder, the folder the apps read "the CDN" from until it moves to a real one.
//!
//! The game gets the whole version as the CDN holds it (its `index.json`, every manifest it names, older version
//! folders included, and every file they list), byte for byte and verified with [`crate::bundles::check`] once copied:
//! its folder is the future CDN folder. An app that reads only some bundles (Storybook reads `ui/atlases`) gets those
//! bundles and their dependencies at the same paths, each manifest and file verified, and no `<version>/index.json`
//! (that index names bundles the folder does not hold). Beside it the step writes `dev/index.json`, the development
//! pointer: an assets index named `dev` whose bundles point at the pushed manifests
//! (`../<version>/<bundle>/manifest.json`). A development page (the game's dev server or a
//! build without versions, Storybook) reads `<assets base>/dev/index.json`; a release build pins its own dated version
//! and never reads the pointer.
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use serde_json::{Map, Value, json};

use sha2::{Digest, Sha256};

use crate::bundles::{
    INDEX_SCHEMA, MANIFEST_SCHEMA, check, manifest_path, read_under, relative, validate, versions,
};

/// The apps that read released assets, relative to the repository root, each with the bundles it reads (none listed:
/// the whole version). Each gets `public/assets/`. The relay serves no assets.
pub const ASSET_APPS: &[(&str, &[&str])] =
    &[("apps/game", &[]), ("apps/storybook", &["ui/atlases"])];

/// One app a push writes into.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPush {
    /// The app folder, `apps/<name>`, relative to the repository root.
    pub app: PathBuf,
    /// The bundles it reads, their dependencies added; empty for the whole version.
    pub bundles: Vec<String>,
}

impl AppPush {
    /// Parses `apps/<name>` or `apps/<name>=<bundle>,<bundle>` (the `--app` option).
    #[must_use]
    pub fn parse(text: &str) -> Self {
        let (app, bundles) = text.split_once('=').unwrap_or((text, ""));
        Self {
            app: PathBuf::from(app),
            bundles: bundles
                .split(',')
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .collect(),
        }
    }
}

/// Where the assets folder sits inside an app.
pub const PUBLIC_ASSETS: [&str; 2] = ["public", "assets"];

/// The development pointer's version name and folder (`<assets base>/dev/index.json`).
pub const DEV: &str = "dev";

/// What one app's push did.
#[derive(Debug, PartialEq, Eq)]
pub struct Pushed {
    /// The app folder, as given.
    pub app: String,
    /// Files written now.
    pub copied: usize,
    /// Files already there with the same bytes.
    pub kept: usize,
}

/// The files of one released version (or of some of its bundles), relative to the assets root, and its development
/// pointer.
struct Release {
    /// `<version>/index.json` (whole versions only), each manifest pushed and each file a manifest lists.
    files: BTreeSet<PathBuf>,
    /// The manifests pushed, by bundle name.
    manifests: Vec<(String, PathBuf)>,
    /// The `dev/index.json` document.
    pointer: Value,
}

/// Turns a relative path into a URL path with `/` separators.
fn url_path(path: &Path) -> String {
    path.components()
        .filter_map(|part| match part {
            Component::Normal(name) => Some(name.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// Lists a checked version's files (all, or `wanted` and their dependencies) and builds its development pointer.
fn release(source: &Path, version: &str, wanted: &[String]) -> Result<Release, String> {
    let index_path = Path::new(version).join("index.json");
    let index: Value = serde_json::from_slice(&read_under(source, &index_path)?)
        .map_err(|e| format!("{}: {e}", index_path.display()))?;
    let bundles = index
        .get("bundles")
        .and_then(Value::as_object)
        .ok_or("index has no bundles")?;
    let mut chosen: BTreeSet<String> = if wanted.is_empty() {
        bundles.keys().cloned().collect()
    } else {
        wanted.iter().cloned().collect()
    };
    let mut docs = BTreeMap::new();
    while let Some(name) = chosen
        .iter()
        .find(|name| !docs.contains_key(*name))
        .cloned()
    {
        let url = bundles
            .get(&name)
            .and_then(Value::as_str)
            .ok_or_else(|| format!("assets {version} has no bundle {name}"))?;
        let manifest = manifest_path(version, url)?;
        let doc: Value = serde_json::from_slice(&read_under(source, &manifest)?)
            .map_err(|e| format!("{}: {e}", manifest.display()))?;
        for dependency in doc
            .get("dependencies")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let _ = chosen.insert(dependency.as_str().ok_or("bad dependency")?.to_owned());
        }
        let _ = docs.insert(name, (manifest, doc));
    }
    let mut files = if wanted.is_empty() {
        BTreeSet::from([index_path])
    } else {
        BTreeSet::new()
    };
    let mut pointer = Map::new();
    let mut manifests = Vec::new();
    for (name, (manifest, doc)) in docs {
        let folder = manifest.parent().ok_or("manifest has no folder")?;
        for file in doc
            .get("files")
            .and_then(Value::as_object)
            .ok_or("manifest has no files")?
            .keys()
        {
            let _ = files.insert(folder.join(relative(file)?));
        }
        let _ = pointer.insert(name.clone(), json!(format!("../{}", url_path(&manifest))));
        let _ = files.insert(manifest.clone());
        manifests.push((name, manifest));
    }
    let pointer = json!({ "assets": DEV, "bundles": pointer });
    validate(&pointer, INDEX_SCHEMA)?;
    Ok(Release {
        files,
        manifests,
        pointer,
    })
}

/// Checks pushed bundles in place: each manifest against its schema and its name, each listed file's size and SHA-256.
fn check_bundles(target: &Path, manifests: &[(String, PathBuf)]) -> Result<(), String> {
    for (name, manifest) in manifests {
        let doc: Value = serde_json::from_slice(&read_under(target, manifest)?)
            .map_err(|e| format!("{}: {e}", manifest.display()))?;
        validate(&doc, MANIFEST_SCHEMA)?;
        if doc.get("bundle").and_then(Value::as_str) != Some(name.as_str()) {
            return Err(format!("wrong bundle name in {}", manifest.display()));
        }
        let folder = manifest.parent().ok_or("manifest has no folder")?;
        for (file, metadata) in doc
            .get("files")
            .and_then(Value::as_object)
            .ok_or("bad files")?
        {
            let bytes = read_under(target, &folder.join(relative(file)?))?;
            if metadata["bytes"].as_u64() != u64::try_from(bytes.len()).ok()
                || metadata["sha256"] != format!("{:x}", Sha256::digest(&bytes))
            {
                return Err(format!("{name}: size or hash mismatch for {file}"));
            }
        }
    }
    Ok(())
}

/// Checks that an app path is `apps/<name>`: plain components, nothing that leaves the repository.
fn app_folder(app: &Path) -> Result<(), String> {
    let parts: Vec<_> = app.components().collect();
    match parts.as_slice() {
        [Component::Normal(first), Component::Normal(_)] if *first == "apps" => Ok(()),
        _ => Err(format!(
            "{}: an app is apps/<name>, relative to the repository root",
            app.display()
        )),
    }
}

/// Writes bytes through a sibling temporary file and one rename, so a reader never sees half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("no parent folder")?;
    fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    let name = path
        .file_name()
        .ok_or("no file name")?
        .to_string_lossy()
        .into_owned();
    let temporary = parent.join(format!(".{name}.tmp-{}", std::process::id()));
    fs::write(&temporary, bytes).map_err(|e| format!("{}: {e}", temporary.display()))?;
    fs::rename(&temporary, path).map_err(|e| format!("{}: {e}", path.display()))
}

/// Whether git ignores a path in the repository at `root`: the guard that keeps pushed originals out of commits
/// (spec: docs/specs/release/versions.md#static-release-staging).
///
/// # Errors
///
/// If git cannot answer (not installed, not a repository).
pub fn git_ignores(root: &Path, path: &Path) -> Result<bool, String> {
    let status = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["check-ignore", "-q", "--"])
        .arg(url_path(path))
        .status()
        .map_err(|e| format!("git check-ignore: {e}"))?;
    match status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(format!(
            "git check-ignore could not judge {}",
            path.display()
        )),
    }
}

/// Copies one released version into each app's `public/assets/` and writes the development pointer there.
///
/// `source` is the released assets root (`work/cdn/assets`); `selected` the version, else the newest dated one by its
/// numbers; `apps` the app folders relative to `root`, each with the bundles it reads; `ignored` answers whether git ignores a path relative to `root`
/// ([`git_ignores`] in the command, a stand-in in tests). A file already present is kept when its bytes are the
/// released ones and refused when they differ (a published version never changes, INV-RELEASE-003).
///
/// # Errors
///
/// If the version is missing, `dev` or fails its check; an app is not `apps/<name>` or its assets folder is not
/// git-ignored; a file differs or cannot be written; or the copy fails its check.
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
pub fn push(
    root: &Path,
    source: &Path,
    selected: Option<&str>,
    apps: &[AppPush],
    ignored: impl Fn(&Path) -> Result<bool, String>,
) -> Result<(String, Vec<Pushed>), String> {
    let version = match selected {
        Some(DEV) => return Err("dev is the development pointer, never a pushed version".into()),
        Some(version) => version.to_owned(),
        None => versions(source)?
            .into_iter()
            .next()
            .ok_or_else(|| format!("no released assets version under {}", source.display()))?,
    };
    let _ = check(source, Some(&version))?;
    let mut pushed = Vec::new();
    for AppPush { app, bundles } in apps {
        app_folder(app)?;
        let release = release(source, &version, bundles)?;
        let mut pointer = serde_json::to_vec_pretty(&release.pointer).map_err(|e| e.to_string())?;
        pointer.push(b'\n');
        let folder = PUBLIC_ASSETS
            .iter()
            .fold(app.clone(), |path, part| path.join(part));
        let probe = folder.join(DEV).join("index.json");
        if !ignored(&probe)? {
            return Err(format!(
                "{} is not git-ignored: asset export destinations must be git-ignored",
                url_path(&folder)
            ));
        }
        let target = root.join(&folder);
        let (mut copied, mut kept) = (0, 0);
        for file in &release.files {
            let bytes = read_under(source, file)?;
            let destination = target.join(file);
            if destination.exists() {
                let present = fs::read(&destination)
                    .map_err(|e| format!("{}: {e}", destination.display()))?;
                if present != bytes {
                    return Err(format!(
                        "{} differs from the released file: a published version never changes (INV-RELEASE-003)",
                        destination.display()
                    ));
                }
                kept += 1;
            } else {
                write_atomic(&destination, &bytes)?;
                copied += 1;
            }
        }
        let checked = if bundles.is_empty() {
            check(&target, Some(&version)).map(|_| ())
        } else {
            check_bundles(&target, &release.manifests)
        };
        checked.map_err(|e| format!("{}: {e}", url_path(&folder)))?;
        write_atomic(&target.join(DEV).join("index.json"), &pointer)?;
        pushed.push(Pushed {
            app: url_path(app),
            copied,
            kept,
        });
    }
    Ok((version, pushed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    /// The bundles every released index must hold (`bundles::REQUIRED`).
    const REQUIRED: &[&str] = &[
        "maps/world_1",
        "bots/bot01",
        "weapons/singlecannon",
        "items/boobytrap",
        "items/doubledamage",
        "items/healthpack",
        "hud/classic",
        "music/world_1",
        "effects/common",
        "ui/atlases",
    ];

    /// A fresh scratch folder for one test.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("botzin-push-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Writes a released version whose bundles each hold one file; `older` bundles point at `older_version`.
    fn publish(base: &Path, version: &str, body: &[u8], older: Option<(&str, &str)>) {
        let mut index = Map::new();
        for name in REQUIRED {
            if let Some((bundle, older_version)) = older
                && bundle == *name
            {
                let _ = index.insert(
                    (*name).to_owned(),
                    json!(format!("../{older_version}/{name}/manifest.json")),
                );
                continue;
            }
            let folder = base.join(version).join(name);
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join("a.ogg"), body).unwrap();
            let doc = json!({"bundle":name,"dependencies":[],"files":{"a.ogg":{"kind":"audio","bytes":body.len(),"sha256":format!("{:x}",Sha256::digest(body))}},"roles":{"audio":["a.ogg"]}});
            fs::write(
                folder.join("manifest.json"),
                serde_json::to_vec(&doc).unwrap(),
            )
            .unwrap();
            let _ = index.insert((*name).to_owned(), json!(format!("{name}/manifest.json")));
        }
        fs::write(
            base.join(version).join("index.json"),
            serde_json::to_vec(&json!({"assets":version,"bundles":index})).unwrap(),
        )
        .unwrap();
    }

    // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
    #[test]
    fn pushes_the_newest_version_with_its_older_folders_and_a_dev_pointer() {
        let root = scratch("newest");
        let source = root.join("work/cdn/assets");
        publish(&source, "2026-11-9-1.0.0", b"old", None);
        publish(
            &source,
            "2026-11-20-8.22.18",
            b"new",
            Some(("ui/atlases", "2026-11-9-1.0.0")),
        );
        let apps = [
            AppPush::parse("apps/game"),
            AppPush::parse("apps/storybook"),
        ];
        let (version, pushed) = push(&root, &source, None, &apps, |_| Ok(true)).unwrap();
        assert_eq!(version, "2026-11-20-8.22.18");
        assert_eq!(pushed.len(), 2);
        assert!(pushed.iter().all(|app| app.kept == 0 && app.copied > 0));
        for app in ["game", "storybook"] {
            let folder = root.join("apps").join(app).join("public/assets");
            assert!(check(&folder, Some("2026-11-20-8.22.18")).is_ok());
            let pointer: Value =
                serde_json::from_slice(&fs::read(folder.join("dev/index.json")).unwrap()).unwrap();
            assert_eq!(pointer["assets"], "dev");
            assert_eq!(
                pointer["bundles"]["ui/atlases"],
                "../2026-11-9-1.0.0/ui/atlases/manifest.json"
            );
            assert_eq!(
                pointer["bundles"]["maps/world_1"],
                "../2026-11-20-8.22.18/maps/world_1/manifest.json"
            );
            assert!(folder.join("2026-11-9-1.0.0/ui/atlases/a.ogg").exists());
            // Only the referenced older bundle is copied, not the older version's other bundles.
            assert!(!folder.join("2026-11-9-1.0.0/maps").exists());
        }
        // A second push keeps every file and rewrites only the pointer.
        let (_, again) = push(&root, &source, None, &apps, |_| Ok(true)).unwrap();
        assert!(again.iter().all(|app| app.copied == 0 && app.kept > 0));
        fs::remove_dir_all(root).unwrap();
    }

    // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
    #[test]
    fn an_app_that_reads_some_bundles_gets_only_those_and_a_pointer_to_them() {
        let root = scratch("partial");
        let source = root.join("work/cdn/assets");
        publish(&source, "2026-11-20-8.22.18", b"new", None);
        let storybook = [AppPush::parse("apps/storybook=ui/atlases")];
        assert_eq!(storybook[0].bundles, vec!["ui/atlases".to_owned()]);
        let (_, pushed) = push(&root, &source, None, &storybook, |_| Ok(true)).unwrap();
        assert_eq!(pushed[0].copied, 2);
        let folder = root.join("apps/storybook/public/assets");
        assert!(folder.join("2026-11-20-8.22.18/ui/atlases/a.ogg").exists());
        assert!(!folder.join("2026-11-20-8.22.18/maps").exists());
        assert!(!folder.join("2026-11-20-8.22.18/index.json").exists());
        let pointer: Value =
            serde_json::from_slice(&fs::read(folder.join("dev/index.json")).unwrap()).unwrap();
        assert_eq!(
            pointer["bundles"],
            json!({"ui/atlases": "../2026-11-20-8.22.18/ui/atlases/manifest.json"})
        );
        let unknown = [AppPush::parse("apps/storybook=ui/nothing")];
        assert!(push(&root, &source, None, &unknown, |_| Ok(true)).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
    #[test]
    fn refuses_a_changed_file_an_unignored_folder_a_bad_app_and_dev() {
        let root = scratch("refuse");
        let source = root.join("work/cdn/assets");
        publish(&source, "2026-11-20-8.22.18", b"new", None);
        let game = [AppPush::parse("apps/game")];
        assert!(push(&root, &source, Some("dev"), &game, |_| Ok(true)).is_err());
        assert!(
            push(&root, &source, Some("2026-11-21-1.0.0"), &game, |_| Ok(
                true
            ))
            .is_err()
        );
        let error = push(&root, &source, None, &game, |_| Ok(false)).unwrap_err();
        assert!(
            error.contains("asset export destinations must be git-ignored"),
            "{error}"
        );
        assert!(!root.join("apps/game/public").exists());
        for bad in ["packages/ui", "apps/game/public", "../apps/game", "apps"] {
            assert!(
                push(&root, &source, None, &[AppPush::parse(bad)], |_| Ok(true)).is_err(),
                "{bad}"
            );
        }
        let _ = push(&root, &source, None, &game, |_| Ok(true)).unwrap();
        fs::write(
            root.join("apps/game/public/assets/2026-11-20-8.22.18/maps/world_1/a.ogg"),
            b"tampered",
        )
        .unwrap();
        let error = push(&root, &source, None, &game, |_| Ok(true)).unwrap_err();
        assert!(error.contains("INV-RELEASE-003"), "{error}");
        fs::remove_dir_all(root).unwrap();
    }

    // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
    #[test]
    fn a_tampered_release_is_never_pushed() {
        let root = scratch("tampered");
        let source = root.join("work/cdn/assets");
        publish(&source, "2026-11-20-8.22.18", b"new", None);
        fs::write(
            source.join("2026-11-20-8.22.18/hud/classic/a.ogg"),
            b"other",
        )
        .unwrap();
        assert!(
            push(
                &root,
                &source,
                None,
                &[AppPush::parse("apps/game")],
                |_| Ok(true)
            )
            .is_err()
        );
        assert!(!root.join("apps/game/public").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
