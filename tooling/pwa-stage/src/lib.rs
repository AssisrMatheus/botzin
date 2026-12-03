//! Writes the offline PWA metadata for the current release of a staged site tree.
//!
//! The release stage assembles one site tree (client, sim and assets version folders, the channel files and anything
//! else the game fetches). This tool picks the release a channel names (the client it serves, that client's pinned
//! assets and the sim the sim channel names), checks every file the release files list against its size and SHA-256,
//! and writes two files at the tree's root:
//!
//! - `offline.json`: every file of that release with its URL, size and SHA-256, which of them make the app shell,
//!   which are mutable, and the pages a navigation falls back to.
//! - `sw.js`: the root service worker, a stub naming the release and loading the worker the client build emits
//!   (`<client base>/<client>/pwa-sw.js`). Its bytes change with the release, so browsers install the new worker.
//!
//! Other version folders under the three bases are left out: caches hold the current release only.
//!
//! spec: docs/specs/release/offline.md#the-offline-manifest
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

/// The `format` of the `offline.json` this tool writes.
pub const FORMAT: u64 = 1;

/// Files at the site root the tool writes or a host reads as configuration; never cached.
const EXCLUDED_AT_ROOT: [&str; 5] = [
    "offline.json",
    "sw.js",
    "_headers",
    "_redirects",
    "_routes.json",
];

/// Why staging failed.
#[derive(Debug, thiserror::Error)]
pub enum StageError {
    /// The command line is wrong.
    #[error("{0}\n\n{USAGE}")]
    Usage(String),
    /// A file could not be read or written.
    #[error("{path}: {source}")]
    Io {
        /// The file.
        path: String,
        /// The cause.
        source: io::Error,
    },
    /// A release file is missing a field or is not JSON.
    #[error("{path}: {message}")]
    Document {
        /// The file.
        path: String,
        /// What is wrong.
        message: String,
    },
    /// The tree does not hold a consistent release.
    #[error("{0}")]
    Release(String),
    /// `--check` found an `offline.json` or `sw.js` other than the one the tree gives.
    #[error("{0} is stale: run pwa-stage without --check")]
    Stale(String),
}

/// How to run the tool.
pub const USAGE: &str = "usage: pwa-stage --root <site tree> [--channel stable] [--site-root /] \
[--client-base /client] [--sim-base /sim] [--assets-base /assets] [--check]";

/// What the tool is asked to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    /// The staged site tree; its root is served at `site_root`.
    pub root: PathBuf,
    /// The channel whose release is cached.
    pub channel: String,
    /// The URL path the tree's root is served at, ending in `/`.
    pub site_root: String,
    /// The client base URL path (`PUBLIC_BOTZIN_CLIENT_BASE`).
    pub client_base: String,
    /// The sim base URL path (`PUBLIC_BOTZIN_SIM_BASE`).
    pub sim_base: String,
    /// The assets base URL path (`PUBLIC_BOTZIN_ASSETS_BASE`).
    pub assets_base: String,
    /// Compare with the files on disk instead of writing them.
    pub check: bool,
}

/// Which part of the release a file belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// Precached when the worker installs: the client build, the release documents and the channel files.
    Shell,
    /// Downloaded when the player asks for offline play: the sim files, the assets and everything else.
    Content,
}

/// One file of the release.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// Its URL path from the site root (`/client/<version>/index.html`).
    pub url: String,
    /// Its size.
    pub bytes: u64,
    /// Its SHA-256, lowercase hexadecimal.
    pub sha256: String,
    /// The part it belongs to.
    pub part: Part,
    /// A channel or list file that changes between releases: fetched from the network first.
    pub mutable: bool,
}

/// The release a channel names, and its files.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// The release id: 16 hex digits of the SHA-256 of the versions and every file's URL and hash.
    pub id: String,
    /// The client version.
    pub client: String,
    /// The sim version.
    pub sim: String,
    /// The assets version.
    pub assets: String,
    /// The worker the stub loads.
    pub worker: String,
    /// Page URL paths and the cached file each falls back to.
    pub navigation: BTreeMap<String, String>,
    /// Every file, sorted by URL.
    pub entries: Vec<Entry>,
    /// Files skipped because they belong to other versions.
    pub skipped: usize,
}

/// Runs the command line.
///
/// # Errors
///
/// A usage error, an unreadable or inconsistent tree, or a stale file under `--check`.
pub fn run(args: &[String]) -> Result<String, StageError> {
    let options = parse_args(args)?;
    let plan = plan(&options)?;
    let manifest = manifest_text(&plan)?;
    let worker = worker_stub(&plan, &format!("{}offline.json", options.site_root))?;
    let manifest_path = options.root.join("offline.json");
    let worker_path = options.root.join("sw.js");
    if options.check {
        for (path, text) in [(&manifest_path, &manifest), (&worker_path, &worker)] {
            if fs::read_to_string(path).ok().as_deref() != Some(text.as_str()) {
                return Err(StageError::Stale(path.display().to_string()));
            }
        }
    } else {
        // `offline.json` first: a browser that fetches the new `sw.js` must find the manifest it names.
        write_atomic(&manifest_path, manifest.as_bytes())?;
        write_atomic(&worker_path, worker.as_bytes())?;
    }
    Ok(summary(&plan, &options))
}

/// Reads the command line.
///
/// # Errors
///
/// An unknown flag, a flag without its value, or no `--root`.
pub fn parse_args(args: &[String]) -> Result<Options, StageError> {
    let mut root = None;
    let mut options = Options {
        root: PathBuf::new(),
        channel: "stable".into(),
        site_root: "/".into(),
        client_base: "/client".into(),
        sim_base: "/sim".into(),
        assets_base: "/assets".into(),
        check: false,
    };
    let mut rest = args.iter();
    while let Some(flag) = rest.next() {
        if flag == "--check" {
            options.check = true;
            continue;
        }
        let value = rest
            .next()
            .ok_or_else(|| StageError::Usage(format!("{flag} needs a value")))?
            .clone();
        match flag.as_str() {
            "--root" => root = Some(PathBuf::from(value)),
            "--channel" => options.channel = value,
            "--site-root" => options.site_root = value,
            "--client-base" => options.client_base = value,
            "--sim-base" => options.sim_base = value,
            "--assets-base" => options.assets_base = value,
            _ => return Err(StageError::Usage(format!("unknown flag {flag}"))),
        }
    }
    options.root = root.ok_or_else(|| StageError::Usage("--root is required".into()))?;
    if !options.site_root.starts_with('/') {
        return Err(StageError::Usage("--site-root must start with /".into()));
    }
    if !options.site_root.ends_with('/') {
        options.site_root.push('/');
    }
    if !is_name(&options.channel) {
        return Err(StageError::Usage(format!(
            "invalid channel {}",
            options.channel
        )));
    }
    Ok(options)
}

/// Whether `text` is a safe single path segment (a channel or version name).
fn is_name(text: &str) -> bool {
    !text.is_empty()
        && text != "."
        && text != ".."
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
}

/// The folder of a base under the tree: the base's URL path without the site root (`/client` → `client`).
///
/// # Errors
///
/// A base outside the site root, or one that names the root itself.
pub fn base_dir(site_root: &str, base: &str) -> Result<String, StageError> {
    let trimmed = base.trim_end_matches('/');
    let relative = trimmed
        .strip_prefix(site_root)
        .or_else(|| (format!("{trimmed}/") == site_root).then_some(""))
        .ok_or_else(|| {
            StageError::Usage(format!(
                "base {base} is not under the site root {site_root}"
            ))
        })?;
    if relative.is_empty() || relative.split('/').any(|segment| !is_name(segment)) {
        return Err(StageError::Usage(format!("invalid base {base}")));
    }
    Ok(relative.to_owned())
}

/// Picks the channel's release, checks it and lists its files.
///
/// # Errors
///
/// A missing or malformed release file, a file whose size or hash differs from its listing, a sim that does not
/// accept the client, or a client build without the offline worker.
pub fn plan(options: &Options) -> Result<Plan, StageError> {
    let root = &options.root;
    let client_dir = base_dir(&options.site_root, &options.client_base)?;
    let sim_dir = base_dir(&options.site_root, &options.sim_base)?;
    let assets_dir = base_dir(&options.site_root, &options.assets_base)?;
    let channel = format!("channels/{}.json", options.channel);
    let client = version_field(root, &format!("{client_dir}/{channel}"), "client")?;
    let assets = version_field(
        root,
        &format!("{client_dir}/{client}/client.json"),
        "assets",
    )?;
    let declared = version_field(
        root,
        &format!("{client_dir}/{client}/client.json"),
        "client",
    )?;
    if declared != client {
        return Err(StageError::Release(format!(
            "{client_dir}/{client}/client.json declares client {declared}"
        )));
    }
    let sim = version_field(root, &format!("{sim_dir}/{channel}"), "sim")?;
    let release_path = format!("{sim_dir}/{sim}/release.json");
    let release = read_json(root, &release_path)?;
    let accepted = release
        .get("clients")
        .and_then(Value::as_array)
        .is_some_and(|clients| clients.iter().any(|c| c.as_str() == Some(client.as_str())));
    if !accepted {
        return Err(StageError::Release(format!(
            "sim {sim} does not list client {client} in {release_path}"
        )));
    }
    let worker_path = format!("{client_dir}/{client}/pwa-sw.js");
    if !root.join(&worker_path).is_file() {
        return Err(StageError::Release(format!(
            "{worker_path} is missing: build the client with its offline worker (a release build of @botzin/game)"
        )));
    }
    let scope = Scope {
        client_dir: &client_dir,
        sim_dir: &sim_dir,
        assets_dir: &assets_dir,
        client: &client,
        sim: &sim,
        assets: &assets,
    };
    let mut files = BTreeMap::new();
    let mut skipped = 0;
    for relative in walk(root)? {
        match scope.classify(&relative) {
            Some((part, mutable)) => {
                let (bytes, sha256) = hash_file(&root.join(&relative))?;
                let _ = files.insert(relative, (bytes, sha256, part, mutable));
            }
            None => skipped += 1,
        }
    }
    check_listed(
        &files,
        &format!("{sim_dir}/{sim}"),
        release.get("files"),
        &release_path,
    )?;
    check_assets(root, &files, &format!("{assets_dir}/{assets}"), &assets)?;
    // Validate optional material assets above, including their hashes, but never prefetch
    // disabled renderer channels when installing the shell or downloading the offline game.
    let material_root = format!("{assets_dir}/{assets}/game/files/material-maps");
    let index = format!("{material_root}.json");
    let directory = format!("{material_root}/");
    files.retain(|path, _| path != &index && !path.starts_with(&directory));
    let entries: Vec<Entry> = files
        .into_iter()
        .map(|(relative, (bytes, sha256, part, mutable))| Entry {
            url: format!("{}{relative}", options.site_root),
            bytes,
            sha256,
            part,
            mutable,
        })
        .collect();
    let navigation = navigation(&options.site_root, &client_dir, &client, &entries)?;
    Ok(Plan {
        id: release_id(&client, &sim, &assets, &entries),
        worker: format!("{}{worker_path}", options.site_root),
        client,
        sim,
        assets,
        navigation,
        entries,
        skipped,
    })
}

/// The release's folders, which decide what a tree path is.
struct Scope<'a> {
    /// The client base's folder.
    client_dir: &'a str,
    /// The sim base's folder.
    sim_dir: &'a str,
    /// The assets base's folder.
    assets_dir: &'a str,
    /// The client version.
    client: &'a str,
    /// The sim version.
    sim: &'a str,
    /// The assets version.
    assets: &'a str,
}

impl Scope<'_> {
    /// The part of a tree path and whether it is mutable, or `None` for a path left out: another version's folder, a
    /// file this tool writes, host configuration or a dotfile.
    fn classify(&self, relative: &str) -> Option<(Part, bool)> {
        if relative.split('/').any(|segment| segment.starts_with('.'))
            || EXCLUDED_AT_ROOT.contains(&relative)
        {
            return None;
        }
        for (dir, version, documents) in [
            (self.client_dir, self.client, Documents::All),
            (self.sim_dir, self.sim, Documents::Release),
            (self.assets_dir, self.assets, Documents::Assets),
        ] {
            let Some(inside) = relative
                .strip_prefix(dir)
                .and_then(|rest| rest.strip_prefix('/'))
            else {
                continue;
            };
            if inside.starts_with("channels/") || inside == "releases.json" {
                return Some((Part::Shell, true));
            }
            let in_version = inside
                .strip_prefix(version)
                .and_then(|rest| rest.strip_prefix('/'))?;
            let shell = match documents {
                Documents::All => true,
                Documents::Release => in_version == "release.json",
                Documents::Assets => {
                    in_version == "index.json" || in_version.ends_with("manifest.json")
                }
            };
            return Some((if shell { Part::Shell } else { Part::Content }, false));
        }
        // The host's root page (the stager copies the channel client's `index.html` there) opens the app.
        Some((
            if relative == "index.html" {
                Part::Shell
            } else {
                Part::Content
            },
            false,
        ))
    }
}

/// Which files of a version folder belong to the shell.
#[derive(Clone, Copy)]
enum Documents {
    /// Every file (the client build).
    All,
    /// The sim's `release.json`.
    Release,
    /// The assets index and the bundle manifests.
    Assets,
}

/// The files under `root`, as `/`-separated relative paths, sorted.
fn walk(root: &Path) -> Result<Vec<String>, StageError> {
    let mut found = Vec::new();
    let mut pending = vec![PathBuf::new()];
    while let Some(relative) = pending.pop() {
        let dir = root.join(&relative);
        let listing = fs::read_dir(&dir).map_err(|source| io_error(&dir, source))?;
        for item in listing {
            let item = item.map_err(|source| io_error(&dir, source))?;
            let kind = item
                .file_type()
                .map_err(|source| io_error(&item.path(), source))?;
            let name = item.file_name().to_string_lossy().into_owned();
            let path = relative.join(&name);
            if kind.is_dir() {
                pending.push(path);
            } else if kind.is_file() {
                found.push(
                    path.components()
                        .map(|part| part.as_os_str().to_string_lossy().into_owned())
                        .collect::<Vec<_>>()
                        .join("/"),
                );
            }
        }
    }
    found.sort();
    Ok(found)
}

/// A file's size and SHA-256, read in chunks.
fn hash_file(path: &Path) -> Result<(u64, String), StageError> {
    let mut file = fs::File::open(path).map_err(|source| io_error(path, source))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 1 << 16];
    let mut bytes = 0_u64;
    loop {
        let count = file
            .read(&mut buffer)
            .map_err(|source| io_error(path, source))?;
        let Some(chunk) = buffer.get(..count) else {
            break;
        };
        if count == 0 {
            break;
        }
        hasher.update(chunk);
        bytes += u64::try_from(count).unwrap_or(u64::MAX);
    }
    Ok((bytes, hex(&hasher.finalize())))
}

/// Lowercase hexadecimal.
fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut text, byte| {
            let _ = write!(text, "{byte:02x}");
            text
        })
}

/// An I/O error naming its path.
fn io_error(path: &Path, source: io::Error) -> StageError {
    StageError::Io {
        path: path.display().to_string(),
        source,
    }
}

/// Reads a JSON document from the tree.
fn read_json(root: &Path, relative: &str) -> Result<Value, StageError> {
    let path = root.join(relative);
    let text = fs::read_to_string(&path).map_err(|source| io_error(&path, source))?;
    serde_json::from_str(&text).map_err(|error| StageError::Document {
        path: relative.to_owned(),
        message: error.to_string(),
    })
}

/// A version named by a field of a document in the tree.
fn version_field(root: &Path, relative: &str, field: &str) -> Result<String, StageError> {
    let value = read_json(root, relative)?;
    value
        .get(field)
        .and_then(Value::as_str)
        .filter(|version| is_name(version))
        .map(str::to_owned)
        .ok_or_else(|| StageError::Document {
            path: relative.to_owned(),
            message: format!("no valid {field} version"),
        })
}

/// The hashed files, by tree path: size, SHA-256, part and mutability.
type Files = BTreeMap<String, (u64, String, Part, bool)>;

/// Checks that every file a `files` map lists (`{ "<path>": { "bytes", "sha256" } }`) is in the tree under `dir`
/// with that size and hash.
fn check_listed(
    files: &Files,
    dir: &str,
    listed: Option<&Value>,
    document: &str,
) -> Result<(), StageError> {
    let listed = listed
        .and_then(Value::as_object)
        .ok_or_else(|| StageError::Document {
            path: document.to_owned(),
            message: "no files".into(),
        })?;
    for (path, meta) in listed {
        let relative = format!("{dir}/{path}");
        let found = files.get(&relative).ok_or_else(|| {
            StageError::Release(format!(
                "{relative} is listed in {document} but not in the tree"
            ))
        })?;
        if meta.get("bytes").and_then(Value::as_u64) != Some(found.0)
            || meta.get("sha256").and_then(Value::as_str) != Some(found.1.as_str())
        {
            return Err(StageError::Release(format!(
                "{relative} differs from its listing in {document}"
            )));
        }
    }
    Ok(())
}

/// Checks the assets index and every bundle manifest it names against the tree.
fn check_assets(root: &Path, files: &Files, dir: &str, assets: &str) -> Result<(), StageError> {
    let index_path = format!("{dir}/index.json");
    let index = read_json(root, &index_path)?;
    if index.get("assets").and_then(Value::as_str) != Some(assets) {
        return Err(StageError::Release(format!(
            "{index_path} does not name assets {assets}"
        )));
    }
    let bundles = index
        .get("bundles")
        .and_then(Value::as_object)
        .ok_or_else(|| StageError::Document {
            path: index_path.clone(),
            message: "no bundles".into(),
        })?;
    for (name, manifest) in bundles {
        let relative = manifest
            .as_str()
            .filter(|path| is_relative(path))
            .ok_or_else(|| {
                StageError::Release(format!(
                    "{index_path}: bundle {name} must name a manifest inside the assets version"
                ))
            })?;
        let manifest_path = format!("{dir}/{relative}");
        let manifest = read_json(root, &manifest_path)?;
        let manifest_dir = manifest_path
            .rsplit_once('/')
            .map_or(dir, |(parent, _)| parent);
        check_listed(files, manifest_dir, manifest.get("files"), &manifest_path)?;
    }
    Ok(())
}

/// Whether a manifest path stays inside its folder: relative, no `..`, no scheme.
fn is_relative(path: &str) -> bool {
    !path.starts_with('/')
        && !path.contains("://")
        && path
            .split('/')
            .all(|segment| segment != ".." && !segment.is_empty())
}

/// The pages a navigation falls back to: each `index.html` of the client by its folder URL, and the site root by the
/// client's own root page (the host serves the channel's client there).
fn navigation(
    site_root: &str,
    client_dir: &str,
    client: &str,
    entries: &[Entry],
) -> Result<BTreeMap<String, String>, StageError> {
    let client_root = format!("{site_root}{client_dir}/{client}/");
    let home = format!("{client_root}index.html");
    if !entries.iter().any(|entry| entry.url == home) {
        return Err(StageError::Release(format!(
            "{home} is missing from the client build"
        )));
    }
    let mut pages = BTreeMap::from([(site_root.to_owned(), home)]);
    for entry in entries {
        if entry.url.starts_with(&client_root)
            && let Some(folder) = entry.url.strip_suffix("index.html")
        {
            let _ = pages.insert(folder.to_owned(), entry.url.clone());
        }
    }
    Ok(pages)
}

/// The release id: 16 hex digits of the SHA-256 of the versions and every file's URL and hash.
#[must_use]
pub fn release_id(client: &str, sim: &str, assets: &str, entries: &[Entry]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("client {client}\nsim {sim}\nassets {assets}\n"));
    for entry in entries {
        hasher.update(format!("{} {} {}\n", entry.url, entry.bytes, entry.sha256));
    }
    let mut id = hex(&hasher.finalize());
    id.truncate(16);
    id
}

/// The `offline.json` document.
///
/// # Errors
///
/// Serialization failure.
pub fn manifest_text(plan: &Plan) -> Result<String, StageError> {
    let files: Vec<Value> = plan
        .entries
        .iter()
        .map(|entry| {
            let mut file = Map::new();
            let _ = file.insert("url".into(), json!(entry.url));
            let _ = file.insert("bytes".into(), json!(entry.bytes));
            let _ = file.insert("sha256".into(), json!(entry.sha256));
            if entry.part == Part::Shell {
                let _ = file.insert("shell".into(), json!(true));
            }
            if entry.mutable {
                let _ = file.insert("mutable".into(), json!(true));
            }
            Value::Object(file)
        })
        .collect();
    let document = json!({
        "format": FORMAT,
        "id": plan.id,
        "client": plan.client,
        "sim": plan.sim,
        "assets": plan.assets,
        "worker": plan.worker,
        "navigation": plan.navigation,
        "files": files,
    });
    serde_json::to_string_pretty(&document)
        .map(|text| format!("{text}\n"))
        .map_err(|error| StageError::Release(error.to_string()))
}

/// The root `sw.js`: names the release and loads the client's worker.
///
/// # Errors
///
/// Serialization failure.
pub fn worker_stub(plan: &Plan, manifest_url: &str) -> Result<String, StageError> {
    let config = json!({ "id": plan.id, "manifest": manifest_url });
    let config =
        serde_json::to_string(&config).map_err(|error| StageError::Release(error.to_string()))?;
    let worker = serde_json::to_string(&plan.worker)
        .map_err(|error| StageError::Release(error.to_string()))?;
    Ok(format!(
        "// Botzin offline worker for release {} (client {}, sim {}, assets {}). Written by pwa-stage; do not edit.\n\
         self.BOTZIN_OFFLINE = {config};\n\
         importScripts({worker});\n",
        plan.id, plan.client, plan.sim, plan.assets
    ))
}

/// Writes a file through a temporary file in the same folder, so a reader never sees half of it.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), StageError> {
    let temporary = path.with_extension("tmp");
    fs::write(&temporary, bytes).map_err(|source| io_error(&temporary, source))?;
    fs::rename(&temporary, path).map_err(|source| io_error(path, source))
}

/// The report: the release, the two parts' sizes and what to serve them with.
fn summary(plan: &Plan, options: &Options) -> String {
    let total = |part: Part| {
        plan.entries
            .iter()
            .filter(|entry| entry.part == part)
            .fold((0_usize, 0_u64), |(count, bytes), entry| {
                (count + 1, bytes + entry.bytes)
            })
    };
    let (shell_files, shell_bytes) = total(Part::Shell);
    let (content_files, content_bytes) = total(Part::Content);
    let action = if options.check { "checked" } else { "wrote" };
    format!(
        "PASS pwa-stage: release {}\n\
         - client {} · sim {} · assets {} (channel {})\n\
         - shell: {shell_files} files, {shell_bytes} bytes; content: {content_files} files, {content_bytes} bytes\n\
         - left out: {} files of other versions or host configuration\n\
         - {action} {} and {}\n\
         - serve both with Cache-Control: no-cache",
        plan.id,
        plan.client,
        plan.sim,
        plan.assets,
        options.channel,
        plan.skipped,
        options.root.join("offline.json").display(),
        options.root.join("sw.js").display(),
    )
}

#[cfg(test)]
mod tests;
