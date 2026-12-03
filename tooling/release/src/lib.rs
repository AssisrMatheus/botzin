//! Build, check and serve the local CDN release layout.

mod asset_snapshot;
#[cfg(not(target_arch = "wasm32"))]
mod export_cdn;
#[cfg(not(target_arch = "wasm32"))]
mod upload_r2;
mod workspaces;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// Sim release schema.
const SIM_SCHEMA: &str =
    include_str!("../../../packages/game-schema/schema/sim-release-v1.schema.json");
/// Client release schema.
const CLIENT_SCHEMA: &str =
    include_str!("../../../packages/game-schema/schema/client-release-v1.schema.json");
/// Client index schema.
const RELEASES_SCHEMA: &str =
    include_str!("../../../packages/game-schema/schema/releases-v1.schema.json");
/// Channel schema.
const CHANNEL_SCHEMA: &str =
    include_str!("../../../packages/game-schema/schema/channel-v1.schema.json");

/// Reads bytes with a path in the error.
fn read(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|e| format!("{}: {e}", path.display()))
}
/// Reads JSON and validates it before returning any fields.
fn document(path: &Path, schema: &str) -> Result<Value, String> {
    let value: Value =
        serde_json::from_slice(&read(path)?).map_err(|e| format!("{}: {e}", path.display()))?;
    let schema: Value = serde_json::from_str(schema).map_err(|e| e.to_string())?;
    jsonschema::validator_for(&schema)
        .map_err(|e| e.to_string())?
        .validate(&value)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(value)
}
/// Writes bytes and creates parent directories.
fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::create_dir_all(path.parent().ok_or("missing parent")?).map_err(|e| e.to_string())?;
    fs::write(path, bytes).map_err(|e| format!("{}: {e}", path.display()))
}
/// Writes readable JSON.
fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    write(
        path,
        serde_json::to_string_pretty(value)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )
}
/// Checks a portable, relative path without links or URL escapes.
fn relative(path: &str) -> Result<PathBuf, String> {
    if path.is_empty()
        || path.contains(['\\', ':', '?', '#', '%'])
        || path
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err(format!("unsafe path: {path}"));
    }
    let path = PathBuf::from(path);
    if !path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("unsafe path".into());
    }
    Ok(path)
}
/// Reads a regular file under its canonical root.
fn read_under(root: &Path, path: &str) -> Result<Vec<u8>, String> {
    let relative = relative(path)?;
    let base = root.canonicalize().map_err(|e| e.to_string())?;
    let requested = base.join(relative);
    let file = requested
        .canonicalize()
        .map_err(|e| format!("{}: {e}", requested.display()))?;
    if !file.starts_with(&base) {
        return Err("path escapes release".into());
    }
    read(&file)
}
/// Validates a released dated version (`year-month-day-hour.min.sec`, local time, no zero padding, `dev` refused).
// spec: docs/specs/release/versions.md#the-three-versions
fn release_id(id: &str) -> bool {
    asset_pack::bundles::is_dated_version(id)
}
/// Validates a version of any kind with an error that says what is wrong.
// spec: docs/specs/release/versions.md#the-three-versions
fn dated(kind: &str, version: &str) -> Result<(), String> {
    if release_id(version) {
        Ok(())
    } else {
        Err(format!(
            "invalid {kind} version: {version} (expected year-month-day-hour.min.sec, no zero padding)"
        ))
    }
}
/// Validates the client versions a sim accepts: at least one, each a released dated version, none twice.
// spec: docs/specs/release/versions.md#who-requires-whom
fn client_list(list: &[&str]) -> Result<(), String> {
    if list.is_empty() {
        return Err("a sim must list at least one client".into());
    }
    let mut seen = BTreeSet::new();
    for client in list {
        dated("client", client)?;
        if !seen.insert(*client) {
            return Err(format!("client listed twice: {client}"));
        }
    }
    Ok(())
}
/// Reads the `clients` member of a sim release document.
// spec: docs/specs/release/versions.md#who-requires-whom
fn listed_clients(doc: &Value) -> Result<Vec<&str>, String> {
    let list = doc
        .get("clients")
        .and_then(Value::as_array)
        .ok_or("missing clients")?
        .iter()
        .map(|client| client.as_str().ok_or("clients must be strings"))
        .collect::<Result<Vec<_>, _>>()?;
    client_list(&list)?;
    Ok(list)
}
/// Names the clients of a `--clients` value (comma separated), in numeric order.
// spec: docs/specs/release/versions.md#who-requires-whom
fn parse_clients(value: &str) -> Result<Vec<String>, String> {
    let mut list: Vec<&str> = value.split(',').collect();
    client_list(&list)?;
    list.sort_by_key(|client| asset_pack::bundles::version_fields(client));
    Ok(list.into_iter().map(str::to_owned).collect())
}
/// SHA-256 in lowercase hexadecimal.
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
/// Names all regular files under a directory; refuses symbolic links.
fn files(dir: &Path, prefix: &Path, out: &mut BTreeSet<String>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let name = prefix.join(entry.file_name());
        if ty.is_dir() {
            files(&entry.path(), &name, out)?;
        } else if ty.is_file() {
            let _ = out.insert(name.to_str().ok_or("non-UTF-8 path")?.replace('\\', "/"));
        } else {
            return Err(format!("not a regular file: {}", entry.path().display()));
        }
    }
    Ok(())
}
/// Lists all regular files in a release folder.
fn file_set(dir: &Path) -> Result<BTreeSet<String>, String> {
    let mut out = BTreeSet::new();
    files(dir, Path::new(""), &mut out)?;
    Ok(out)
}
/// Checks terrain and every shape are already simulation-only output.
// spec: docs/specs/release/versions.md#what-belongs-to-which
fn derived(terrain: &[u8], blob: &[u8], has_terrain: bool) -> Result<(), String> {
    if has_terrain {
        let reduced = sim_derive::terrain::derive_terrain(terrain).map_err(|e| e.to_string())?;
        if reduced != terrain {
            return Err("terrain contains original material data".into());
        }
    } else if !terrain.is_empty() {
        return Err("an interior-only map must have an empty terrain document".into());
    }
    let shapes = sim_derive::docs::decode_blob(blob).ok_or("invalid shapes blob")?;
    for (name, bytes) in shapes {
        let reduced = if sim_derive::docs::is_interior_key(&name) {
            botzin_sim::interior_world::InteriorCollision::decode(&bytes)
                .map_err(|e| e.to_string())?
                .encode()
        } else {
            sim_derive::dts::derive_shape(&bytes).map_err(|e| e.to_string())?
        };
        if reduced != bytes {
            return Err(format!("{name} contains original presentation data"));
        }
    }
    Ok(())
}
/// Returns one required string member after schema validation.
fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing {key}"))
}
/// Reads whether the map exists and declares a terrain block.
fn has_map_terrain(content: &Value, map: &str) -> Result<bool, String> {
    let map_def = content
        .get("maps")
        .and_then(|maps| maps.get(map))
        .and_then(Value::as_object)
        .ok_or_else(|| format!("no map named {map} in sim content"))?;
    Ok(map_def.contains_key("terrain"))
}
/// Checks a sim folder and every file hash.
// spec: docs/specs/release/versions.md#integrity
fn check_sim(dir: &Path, version: &str) -> Result<(), String> {
    dated("sim", version)?;
    let doc = document(&dir.join("release.json"), SIM_SCHEMA)?;
    if string(&doc, "sim")? != version {
        return Err("sim folder/version mismatch".into());
    }
    if let Some(assets) = doc.get("assets") {
        dated("assets", assets.as_str().ok_or("invalid sim assets pin")?)?;
    }
    let _ = listed_clients(&doc)?;
    let listed = doc
        .get("files")
        .and_then(Value::as_object)
        .ok_or("missing files")?;
    let mut expected = BTreeSet::from(["release.json".to_owned()]);
    for (name, meta) in listed {
        let bytes = read_under(dir, name)?;
        if meta.get("bytes").and_then(Value::as_u64) != u64::try_from(bytes.len()).ok()
            || meta.get("sha256").and_then(Value::as_str) != Some(hash(&bytes).as_str())
        {
            return Err(format!("sim file hash or size mismatch: {name}"));
        }
        let _ = expected.insert(name.clone());
    }
    if file_set(dir)? != expected {
        return Err("unlisted or missing sim file".into());
    }
    let wasm = read_under(dir, "botzin_sim.wasm")?;
    if !wasm.starts_with(b"\0asm\x01\0\0\0") {
        return Err("invalid wasm header".into());
    }
    let content: Value =
        serde_json::from_slice(&read_under(dir, "content.json")?).map_err(|e| e.to_string())?;
    if string(&content, "contentVersion")? != string(&doc, "contentVersion")? {
        return Err("content version mismatch".into());
    }
    let mut maps = 0;
    for name in listed.keys() {
        if let Some(map) = name
            .strip_prefix("maps/")
            .and_then(|s| s.strip_suffix("/terrain.ter"))
        {
            if map.contains('/') {
                return Err("invalid map name".into());
            }
            derived(
                &read_under(dir, name)?,
                &read_under(dir, &format!("maps/{map}/shapes.blob"))?,
                has_map_terrain(&content, map)?,
            )?;
            maps += 1;
        } else if let Some(map) = name
            .strip_prefix("maps/")
            .and_then(|s| s.strip_suffix("/shapes.blob"))
        {
            if map.contains('/') || !listed.contains_key(&format!("maps/{map}/terrain.ter")) {
                return Err(format!("unpaired shape blob: {name}"));
            }
        } else if name != "botzin_sim.wasm" && name != "content.json" {
            return Err(format!("unexpected sim file: {name}"));
        }
    }
    validate_map_count(maps, listed)
}
/// Requires at least one paired map and no other simulation files.
fn validate_map_count(maps: usize, listed: &serde_json::Map<String, Value>) -> Result<(), String> {
    if maps == 0 || listed.len() != 2 + maps * 2 {
        return Err("sim must contain only paired derived maps, content and wasm".into());
    }
    Ok(())
}
/// A temporary publication claim and staging directory, removed on failure.
struct Stage {
    /// Exclusive claim for the version.
    lock: PathBuf,
    /// Unpublished temporary directory.
    stage: PathBuf,
}
impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.stage);
        let _ = fs::remove_dir(&self.lock);
    }
}
/// Takes the workstation's content export claim. Staging stays outside the upload tree until verified.
fn export_stage(root: &Path) -> Result<Stage, String> {
    let name = root
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("export needs a named directory")?;
    let lock = root.with_file_name(format!(".{name}.export.lock"));
    fs::create_dir(&lock).map_err(|e| format!("cannot claim {}: {e}", lock.display()))?;
    Ok(Stage {
        stage: lock.join("stage"),
        lock,
    })
}
/// Atomically publishes a new immutable folder under an exclusive claim.
// spec: docs/specs/release/versions.md#serving
fn publish(
    base: &Path,
    version: &str,
    build: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let lock = base.join(format!(".{version}.lock"));
    fs::create_dir(&lock).map_err(|e| format!("cannot claim {version}: {e}"))?;
    let stage = base.join(format!(".{version}.stage"));
    let guard = Stage { lock, stage };
    if base.join(version).exists() {
        return Err(format!("version already exists: {version}"));
    }
    fs::create_dir(&guard.stage).map_err(|e| e.to_string())?;
    build(&guard.stage)?;
    if base.join(version).exists() {
        return Err(format!("version already exists: {version}"));
    }
    fs::rename(&guard.stage, base.join(version)).map_err(|e| e.to_string())?;
    Ok(())
}
/// Copies a tree without symlinks.
fn copy_tree(src: &Path, dst: &Path) -> Result<(), String> {
    for name in file_set(src)? {
        write(&dst.join(relative(&name)?), &read_under(src, &name)?)?;
    }
    Ok(())
}
/// Reads a command-line flag, with an optional default.
fn option<'a>(options: &'a BTreeMap<String, String>, key: &str) -> Result<&'a str, String> {
    options
        .get(key)
        .map(String::as_str)
        .ok_or_else(|| format!("missing --{key}"))
}
/// Reads numeric ABI options.
fn number(options: &BTreeMap<String, String>, key: &str) -> Result<u32, String> {
    option(options, key)?
        .parse()
        .map_err(|e| format!("invalid --{key}: {e}"))
}
/// One map's verified `sim-derive` documents: the content, the terrain and the shape blob.
struct DerivedMap {
    /// The map's id, one path component.
    map: String,
    /// The content pack the map was derived with.
    content: Vec<u8>,
    /// The derived terrain heights.
    terrain: Vec<u8>,
    /// The derived collision shapes.
    shapes: Vec<u8>,
}
/// Reads one map's `sim-derive` output and checks it against its manifest's hashes.
fn derived_map(map: &str, source: &Path) -> Result<DerivedMap, String> {
    let manifest = botzin_validator::docs::Manifest::parse(&read(&source.join("manifest.json"))?)?;
    let content = read(&source.join("content.json"))?;
    let terrain = read(&source.join("terrain.ter"))?;
    let shapes = read(&source.join("shapes.blob"))?;
    if hash(&content) != manifest.content.sha256
        || hash(&terrain) != manifest.terrain.sha256
        || hash(&shapes) != manifest.shapes.sha256
    {
        return Err(format!("derived document hash mismatch: {map}"));
    }
    Ok(DerivedMap {
        map: map.to_owned(),
        content,
        terrain,
        shapes,
    })
}
/// The maps a `sim` command names: `--map <id>` with `--derived` holding that map's documents, or
/// `--maps <id,id,...>` with `--derived` holding one folder per map. Every map must share one content pack.
// spec: docs/specs/release/versions.md#static-release-staging
fn derived_maps(opt: &BTreeMap<String, String>) -> Result<Vec<DerivedMap>, String> {
    let (mut names, single) = match (opt.get("map"), opt.get("maps")) {
        (Some(map), None) => (vec![map.as_str()], true),
        (None, Some(list)) => (list.split(',').collect::<Vec<_>>(), false),
        _ => return Err("give exactly one of --map or --maps".into()),
    };
    for map in &names {
        let _ = relative(map)?;
        if map.contains('/') || map.is_empty() {
            return Err("map must be one path component".into());
        }
    }
    names.sort_unstable();
    if names.windows(2).any(|pair| pair.first() == pair.get(1)) {
        return Err("--maps names a map twice".into());
    }
    let source = Path::new(option(opt, "derived")?);
    let maps = names
        .into_iter()
        .map(|map| {
            derived_map(
                map,
                &if single {
                    source.to_owned()
                } else {
                    source.join(map)
                },
            )
        })
        .collect::<Result<Vec<_>, _>>()?;
    let first = maps.first().ok_or("--maps names no map")?;
    if maps.iter().any(|map| map.content != first.content) {
        return Err("the maps were derived with different content packs".into());
    }
    Ok(maps)
}
/// Reads a comma-separated list of ABI layouts, in the order the client lists them (`--input 1,2`); none repeated.
// spec: docs/specs/release/versions.md#release-files
fn numbers(options: &BTreeMap<String, String>, key: &str) -> Result<Vec<u32>, String> {
    let list = option(options, key)?
        .split(',')
        .map(|part| part.parse().map_err(|e| format!("invalid --{key}: {e}")))
        .collect::<Result<Vec<u32>, String>>()?;
    if list.iter().collect::<BTreeSet<_>>().len() != list.len() {
        return Err(format!("--{key} lists a layout twice"));
    }
    Ok(list)
}
/// Writes a sim release from verified `sim-derive` output (one map or several) and the sim module.
// spec: docs/specs/release/versions.md#release-files
fn sim(root: &Path, opt: &BTreeMap<String, String>) -> Result<(), String> {
    let version = option(opt, "version")?;
    dated("sim", version)?;
    let clients = parse_clients(option(opt, "clients")?)?;
    let assets = option(opt, "assets")?;
    dated("assets", assets)?;
    let maps = derived_maps(opt)?;
    let content = maps.first().ok_or("no map")?.content.clone();
    let content_json: Value = serde_json::from_slice(&content).map_err(|e| e.to_string())?;
    for map in &maps {
        derived(
            &map.terrain,
            &map.shapes,
            has_map_terrain(&content_json, &map.map)?,
        )?;
    }
    let wasm = read(Path::new(option(opt, "wasm")?))?;
    let content_version = string(&content_json, "contentVersion")?;
    let mut entries = vec![
        ("botzin_sim.wasm".to_owned(), wasm),
        ("content.json".to_owned(), content),
    ];
    for map in maps {
        entries.push((format!("maps/{}/terrain.ter", map.map), map.terrain));
        entries.push((format!("maps/{}/shapes.blob", map.map), map.shapes));
    }
    publish(&root.join("sim"), version, |stage| {
        let mut metadata = serde_json::Map::new();
        for (name, bytes) in &entries {
            write(&stage.join(relative(name)?), bytes)?;
            let _ = metadata.insert(
                name.clone(),
                json!({"bytes":bytes.len(),"sha256":hash(bytes)}),
            );
        }
        write_json(
            &stage.join("release.json"),
            &json!({"sim":version,"assets":assets,"clients":clients,"abi":{"frame":number(opt,"frame")?,"input":number(opt,"input")?},"contentVersion":content_version,"files":metadata}),
        )?;
        check_sim(stage, version)
    })
}
/// Publishes a client and refreshes the client index.
// spec: docs/specs/release/versions.md#serving
fn client(root: &Path, opt: &BTreeMap<String, String>) -> Result<(), String> {
    let version = option(opt, "version")?;
    dated("client", version)?;
    let assets = option(opt, "assets")?;
    dated("assets", assets)?;
    if let Some(path) = opt.get("assets-index") {
        let index: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if index.get("assets").and_then(Value::as_str) != Some(assets)
            || index
                .get("bundles")
                .and_then(Value::as_object)
                .is_none_or(serde_json::Map::is_empty)
        {
            return Err("external assets index does not match the client pin".into());
        }
    } else {
        let _ = asset_pack::bundles::check(&root.join("assets"), Some(assets))?;
    }
    let source = Path::new(option(opt, "build")?);
    let expected = json!({"client":version,"assets":assets,"abi":{"frame":numbers(opt,"frame")?,"input":numbers(opt,"input")?}});
    let built = document(&source.join("client.json"), CLIENT_SCHEMA)?;
    if built != expected {
        return Err(
            "client build declaration does not match requested version, assets or ABI".into(),
        );
    }
    let base = root.join("client");
    publish(&base, version, |stage| {
        copy_tree(source, stage)?;
        write_json(&stage.join("client.json"), &expected)?;
        let _ = document(&stage.join("client.json"), CLIENT_SCHEMA)?;
        Ok(())
    })?;
    update_index(&base)
}
/// Enumerates valid client versions and writes the versioned index.
fn update_index(base: &Path) -> Result<(), String> {
    let mut versions = Vec::new();
    for entry in fs::read_dir(base).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| "non-UTF-8 folder")?;
            if release_id(&name) {
                versions.push(name);
            }
        }
    }
    versions.sort_by_key(|name| asset_pack::bundles::version_fields(name));
    write_json(
        &base.join("releases.json"),
        &json!({"format":1,"clients":versions}),
    )
}
/// Writes one mutable channel after verifying its target.
// spec: docs/specs/release/versions.md#serving
fn channel(root: &Path, opt: &BTreeMap<String, String>) -> Result<(), String> {
    let kind = option(opt, "kind")?;
    if !matches!(kind, "sim" | "client") {
        return Err("kind must be sim or client".into());
    }
    let name = option(opt, "name")?;
    if !name
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || name.is_empty()
    {
        return Err("invalid channel name".into());
    }
    let version = option(opt, "version")?;
    dated(kind, version)?;
    let base = root.join(kind);
    if !base.join(version).is_dir() {
        return Err("channel target missing".into());
    }
    let mut doc = serde_json::Map::new();
    let _ = doc.insert(kind.to_owned(), json!(version));
    write_json(
        &base.join("channels").join(format!("{name}.json")),
        &Value::Object(doc),
    )
}
/// Checks the immutable simulation, its asset snapshot and each retained compatible client.
/// Older immutable manifests convey the asset version through the client alone.
fn check_published_sim(root: &Path, name: &str) -> Result<(), String> {
    let folder = root.join("sim").join(name);
    check_sim(&folder, name)?;
    let manifest = document(&folder.join("release.json"), SIM_SCHEMA)?;
    let Some(pin) = manifest.get("assets").and_then(Value::as_str) else {
        return Ok(());
    };
    if !root.join("assets").join(pin).join("index.json").is_file() {
        return Err(format!("sim {name} pins missing assets {pin}"));
    }
    for client in listed_clients(&manifest)? {
        let path = root.join("client").join(client).join("client.json");
        if path.exists() {
            let doc = document(&path, CLIENT_SCHEMA)?;
            let client_pin = string(&doc, "assets")?;
            dated("assets", client_pin)?;
            if client_pin != pin {
                return Err(format!(
                    "sim {name} pins assets {pin}, client {client} pins {client_pin}"
                ));
            }
        }
    }
    Ok(())
}
/// Checks every local release and its references.
// spec: docs/specs/release/versions.md#release-files
fn check(root: &Path) -> Result<(), String> {
    let assets = root.join("assets");
    for entry in fs::read_dir(&assets).map_err(|e| format!("{}: {e}", assets.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "non-UTF-8 folder")?;
        if name.starts_with('.') {
            continue;
        }
        if !entry.file_type().map_err(|e| e.to_string())?.is_dir() || !release_id(&name) {
            return Err(format!("unexpected assets entry {name}"));
        }
        let _ = asset_pack::bundles::check(&assets, Some(&name))?;
    }
    for kind in ["sim", "client"] {
        let base = root.join(kind);
        if !base.exists() {
            continue;
        }
        let mut versions = BTreeSet::new();
        for entry in fs::read_dir(&base).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| "non-UTF-8 folder")?;
            if !entry.file_type().map_err(|e| e.to_string())?.is_dir() || name == "channels" {
                continue;
            }
            if name.starts_with('.') {
                continue;
            }
            if kind == "sim" {
                check_published_sim(root, &name)?;
            } else {
                dated("client", &name)?;
                let doc = document(&entry.path().join("client.json"), CLIENT_SCHEMA)?;
                if string(&doc, "client")? != name {
                    return Err("client folder/version mismatch".into());
                }
                let pinned = string(&doc, "assets")?;
                dated("assets", pinned)?;
                let _ = asset_pack::bundles::check(&assets, Some(pinned))?;
            }
            let _ = versions.insert(name);
        }
        if kind == "client" {
            let index = document(&base.join("releases.json"), RELEASES_SCHEMA)?;
            let listed: BTreeSet<_> = index
                .get("clients")
                .and_then(Value::as_array)
                .ok_or("missing clients")?
                .iter()
                .map(|v| v.as_str().unwrap_or_default().to_owned())
                .collect();
            if listed != versions {
                return Err("client releases index differs from folders".into());
            }
        }
        let channels = base.join("channels");
        if channels.exists() {
            for entry in fs::read_dir(channels).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let doc = document(&entry.path(), CHANNEL_SCHEMA)?;
                if !versions.contains(string(&doc, kind)?) {
                    return Err("channel target missing".into());
                }
            }
        }
    }
    Ok(())
}
/// Cache policy for mutable channels and immutable version folders.
// spec: docs/specs/release/versions.md#serving
#[cfg(not(target_arch = "wasm32"))]
fn cache(path: &str) -> &'static str {
    let mut parts = path.trim_start_matches('/').split('/');
    let base = parts.next().unwrap_or_default();
    let version = parts.next().unwrap_or_default();
    if matches!(base, "sim" | "assets" | "client") && release_id(version) {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    }
}
/// Runs the HTTP server on a local address.
#[cfg(not(target_arch = "wasm32"))]
fn serve(root: &Path, address: &str) -> Result<(), String> {
    let address: std::net::SocketAddr = address
        .parse()
        .map_err(|e| format!("invalid address: {e}"))?;
    if !address.ip().is_loopback() {
        return Err("local CDN must listen on loopback".into());
    }
    let listener = std::net::TcpListener::bind(address).map_err(|e| e.to_string())?;
    for stream in listener.incoming() {
        let _ = respond(root, &mut stream.map_err(|e| e.to_string())?);
    }
    Ok(())
}
/// Current public client selected by the stable channel.
#[cfg(not(target_arch = "wasm32"))]
fn stable_client(root: &Path) -> Option<String> {
    let channel = document(&root.join("client/channels/stable.json"), CHANNEL_SCHEMA).ok()?;
    let version = string(&channel, "client").ok()?;
    release_id(version).then(|| version.to_owned())
}
/// The locale a public game path names: `en`, `en/`, `en/game` or `en/game/` (`br` likewise), or none.
// spec: docs/specs/game/i18n.md#routes
#[cfg(not(target_arch = "wasm32"))]
fn public_locale(path: &str) -> Option<String> {
    let trimmed = path.trim_end_matches('/');
    let locale = trimmed.strip_suffix("/game").unwrap_or(trimmed);
    matches!(locale, "en" | "br").then(|| locale.to_owned())
}
/// The public game location of a locale and client, keeping every other query parameter.
// spec: docs/specs/game/i18n.md#routes
#[cfg(not(target_arch = "wasm32"))]
fn game_location(locale: &str, version: &str, query: &str) -> String {
    let mut target = format!("/{locale}/game?version={version}");
    for pair in query
        .split('&')
        .filter(|pair| !pair.is_empty() && !pair.starts_with("version="))
    {
        target.push('&');
        target.push_str(pair);
    }
    target
}
/// Adds the stable client's landing script to a public page while preserving the archived file. A client from before
/// the game route kept its game at the locale's folder.
#[cfg(not(target_arch = "wasm32"))]
fn public_page(root: &Path, version: &str, locale: &str) -> Result<Vec<u8>, String> {
    let page = read_under(root, &format!("client/{version}/{locale}/game/index.html"))
        .or_else(|_| read_under(root, &format!("client/{version}/{locale}/index.html")))?;
    let Some(stable) = stable_client(root).filter(|stable| stable != version) else {
        return Ok(page);
    };
    let Ok(fragment) = read_under(
        root,
        &format!("client/{stable}/{locale}/migration/index.html"),
    ) else {
        return Ok(page);
    };
    let mut html = String::from_utf8(page).map_err(|e| e.to_string())?;
    let landing = std::str::from_utf8(&fragment).map_err(|e| e.to_string())?;
    let head = html
        .find("<head>")
        .filter(|_| landing.trim_start().starts_with("<script"));
    if let Some(offset) = head
        .map(|start| start + "<head>".len())
        .or_else(|| html.rfind("</body>"))
    {
        html.insert_str(offset, landing);
    }
    Ok(html.into_bytes())
}
/// Recognizes dated game documents whose browser navigation uses the public locale route.
#[cfg(not(target_arch = "wasm32"))]
fn archived_game(path: &str) -> Option<(&str, &str)> {
    let mut parts = path
        .strip_prefix("/client/")?
        .trim_end_matches('/')
        .split('/');
    let version = parts.next()?;
    let locale = parts.next()?;
    (release_id(version)
        && matches!(locale, "en" | "br")
        && matches!(parts.next(), None | Some("index.html"))
        && parts.next().is_none())
    .then_some((version, locale))
}
/// Selects the public pin for an archived browser navigation, preserving its other query parameters.
#[cfg(not(target_arch = "wasm32"))]
fn archive_redirect(
    archive: Option<(&str, &str)>,
    method: &str,
    request: &str,
    query: &str,
) -> Option<String> {
    if let Some((version, locale)) = archive
        && method == "GET"
        && request.lines().any(|line| {
            line.split_once(':').is_some_and(|(name, value)| {
                name.eq_ignore_ascii_case("sec-fetch-mode")
                    && value.trim().eq_ignore_ascii_case("navigate")
            })
        })
    {
        return Some(game_location(locale, version, query));
    }
    None
}
/// MIME type served for each release file extension.
#[cfg(not(target_arch = "wasm32"))]
fn content_type(path: &str) -> &'static str {
    match Path::new(path).extension().and_then(|s| s.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("wasm") => "application/wasm",
        Some("ogg") => "audio/ogg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("glb") => "model/gltf-binary",
        Some("ktx2") => "image/ktx2",
        _ => "application/octet-stream",
    }
}
/// Responds to one local HTTP request: GET, or HEAD (GET's headers, no body); any other method gets 404.
#[cfg(not(target_arch = "wasm32"))]
fn respond(root: &Path, stream: &mut std::net::TcpStream) -> Result<(), String> {
    use std::io::{Read, Write};
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .map_err(|e| e.to_string())?;
    let mut buffer = Vec::new();
    let mut chunk = [0; 1024];
    while !buffer.ends_with(b"\r\n\r\n") {
        let count = stream.read(&mut chunk).map_err(|e| e.to_string())?;
        if count == 0 || buffer.len() + count > 8192 {
            return Err("invalid HTTP headers".into());
        }
        buffer.extend_from_slice(chunk.get(..count).ok_or("invalid HTTP read")?);
    }
    let request = std::str::from_utf8(&buffer).map_err(|e| e.to_string())?;
    let mut line = request
        .lines()
        .next()
        .unwrap_or_default()
        .split_whitespace();
    let method = line.next().unwrap_or_default();
    let url = line.next().unwrap_or_default();
    // A reload keeps the query (`?scene=…`, `?room=…`); it never names a file, nor does a fragment.
    // spec: docs/specs/release/versions.md#opening-the-game-during-a-match
    let url = url.split('#').next().unwrap_or_default();
    let (url, query) = url.split_once('?').unwrap_or((url, ""));
    // Browser bookmarks of the immutable HTML enter the public route, where the stable landing rule runs.
    let archive = archived_game(url);
    if let Some(target) = archive_redirect(archive, method, request, query) {
        return write!(stream, "HTTP/1.1 302 Found\r\nLocation: {target}\r\nVary: Sec-Fetch-Mode\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string());
    }
    let mut localized = None;
    let mut path = url.trim_start_matches('/').to_owned();
    if path.is_empty() {
        if let Some(version) = stable_client(root) {
            path = format!("client/{version}/index.html");
        }
    } else if let Some(locale) = public_locale(&path)
        && matches!(method, "GET" | "HEAD")
    {
        let version = query
            .split('&')
            .find_map(|pair| pair.strip_prefix("version="));
        if let Some(version) = version.filter(|v| release_id(v)) {
            // `/en` and `/en/` lead to the game route, keeping the pin and every other query parameter.
            if path != format!("{locale}/game") {
                return write!(stream, "HTTP/1.1 302 Found\r\nLocation: {}\r\nVary: Sec-Fetch-Mode\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", game_location(&locale, version, query)).map_err(|e| e.to_string());
            }
            localized = Some(public_page(root, version, &locale));
            path = format!("client/{version}/{locale}/game/index.html");
        } else if version.is_none()
            && let Some(version) = stable_client(root)
        {
            let suffix = if query.is_empty() {
                String::new()
            } else {
                format!("&{query}")
            };
            return write!(stream, "HTTP/1.1 302 Found\r\nLocation: /{locale}/game?version={version}{suffix}\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string());
        }
    } else if path.ends_with('/') {
        path.push_str("index.html");
    }
    let content = if matches!(method, "GET" | "HEAD") {
        localized.unwrap_or_else(|| read_under(root, &path))
    } else {
        Err("method".into())
    };
    let (status, body) = content.map_or_else(
        |_| ("404 Not Found", b"not found".to_vec()),
        |body| ("200 OK", body),
    );
    let mime = content_type(&path);
    let policy = if status == "200 OK" {
        cache(url)
    } else {
        "no-cache"
    };
    let vary = if archive.is_some() {
        "Vary: Sec-Fetch-Mode\r\n"
    } else {
        ""
    };
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\n{vary}Content-Length: {}\r\nCache-Control: {}\r\nConnection: close\r\n\r\n",
        body.len(),
        policy
    );
    // HEAD answers with GET's headers, `Content-Length` included, and no body.
    let sent = if method == "HEAD" {
        &[]
    } else {
        body.as_slice()
    };
    stream
        .write_all(header.as_bytes())
        .and_then(|()| stream.write_all(sent))
        .map_err(|e| e.to_string())
}
/// WebAssembly does not provide a local TCP listener.
#[cfg(target_arch = "wasm32")]
fn serve(_root: &Path, _address: &str) -> Result<(), String> {
    Err("serve requires a host".into())
}
/// Resolves a local CDN path against a specified repository root.
fn local_root_from(cwd: &Path, path: &Path) -> Result<PathBuf, String> {
    let work = cwd.join("work").canonicalize().map_err(|e| e.to_string())?;
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        cwd.join(path)
    };
    let suffix = absolute
        .strip_prefix(cwd.join("work"))
        .map_err(|_| "CDN root must be under work/")?;
    let mut current = work.clone();
    for component in suffix.components() {
        let Component::Normal(name) = component else {
            return Err("unsafe CDN root".into());
        };
        current.push(name);
        if current.exists() {
            current = current.canonicalize().map_err(|e| e.to_string())?;
            if !current.starts_with(&work) {
                return Err("CDN root escapes work/".into());
            }
        } else {
            fs::create_dir(&current).map_err(|e| e.to_string())?;
        }
    }
    Ok(current)
}
/// Runs a release command.
///
/// # Errors
/// Returns a diagnostic if the arguments, input, validation or publication fails.
pub fn run(args: &[String]) -> Result<String, String> {
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    run_in(&cwd, args)
}
/// Runs a release command with `cwd` as the repository root, so `--root` resolves under `<cwd>/work/`.
// spec: docs/specs/release/versions.md#local-now-cdn-later
fn run_in(cwd: &Path, args: &[String]) -> Result<String, String> {
    let (command, rest) = args
        .split_first()
        .ok_or("expected sim, client, channel, check, export-cdn or serve")?;
    if command == "preview-workspaces" {
        return match rest {
            [] => workspaces::preview(cwd, None),
            [flag, base] if flag == "--since" => workspaces::preview(cwd, Some(base)),
            _ => Err("expected preview-workspaces [--since <git ref>]".into()),
        };
    }
    if command == "version-workspaces" && rest.is_empty() {
        return workspaces::version(cwd);
    }
    if matches!(command.as_str(), "--help" | "-h" | "help") {
        return Ok("# release\n\nsnapshot-assets --candidate <dir> [--baseline <dated>] [--prior <assets-dir>] [--version <dated>]\nsim --version <dated> --assets <dated> --clients <dated,dated,...> --frame <n> --input <n> --map <id> --derived <directory> --wasm <file>\nclient --version <dated> --assets <dated> --frame <n> --input <n> --build <directory>\nchannel --kind <sim|client> --name <name> --version <version>\ncheck\nexport-cdn --out <directory> [--derived work/sim/dev]\nupload-r2 --root work/cdn-upload/botzin\nserve [--address 127.0.0.1:8765]\npreview-workspaces [--since <git ref>]\nversion-workspaces\n\nCDN commands accept --root <directory under work/>.\nPASS release help".into());
    }
    let mut options = BTreeMap::new();
    for pair in rest.chunks(2) {
        let [key, value] = pair else {
            return Err("options require values".into());
        };
        let key = key.strip_prefix("--").ok_or("expected --option")?;
        if options.insert(key.to_owned(), value.clone()).is_some() {
            return Err(format!("duplicate option {key}"));
        }
    }
    let root = local_root_from(
        cwd,
        Path::new(options.get("root").map_or("work/cdn", String::as_str)),
    )?;
    match command.as_str() {
        "snapshot-assets" => {
            return asset_snapshot::select(&root, &options, jiff::Timestamp::now());
        }
        "sim" => sim(&root, &options)?,
        "client" => client(&root, &options)?,
        "channel" => channel(&root, &options)?,
        "check" => check(&root)?,
        #[cfg(not(target_arch = "wasm32"))]
        "export-cdn" => {
            if let Some(key) = options
                .keys()
                .find(|key| !matches!(key.as_str(), "root" | "out" | "derived"))
            {
                return Err(format!("unknown export-cdn option --{key}"));
            }
            return export_cdn::export(
                &root,
                &cwd.join(option(&options, "out")?),
                &cwd.join(
                    options
                        .get("derived")
                        .map_or("work/sim/dev", String::as_str),
                ),
            );
        }
        #[cfg(not(target_arch = "wasm32"))]
        "upload-r2" => {
            if options.len() != 1 || !options.contains_key("root") {
                return Err("upload-r2 requires --root <local export directory>".into());
            }
            return upload_r2::run(cwd, &root);
        }
        "serve" => serve(
            &root,
            options
                .get("address")
                .map_or("127.0.0.1:8765", String::as_str),
        )?,
        _ => return Err("expected sim, client, channel, check, export-cdn or serve".into()),
    }
    Ok(format!("PASS release {command}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A second publication cannot alter the first version.
    // spec: docs/specs/release/versions.md#serving
    #[test]
    fn refuses_second_version_write() -> Result<(), String> {
        let root =
            std::env::temp_dir().join(format!("botzin-release-publish-{}", std::process::id()));
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        publish(&root, "2026-11-17-22.4.9", |stage| {
            write(&stage.join("test"), b"first")
        })?;
        let built_again = std::cell::Cell::new(false);
        let error = publish(&root, "2026-11-17-22.4.9", |stage| {
            built_again.set(true);
            write(&stage.join("test"), b"second")
        })
        .err()
        .ok_or("second write was accepted")?;
        if built_again.get()
            || !error.contains("version already exists: 2026-11-17-22.4.9")
            || read(&root.join("2026-11-17-22.4.9/test"))? != b"first"
        {
            return Err("a second write changed the release".into());
        }
        let collision = publish(&root, "2026-11-18-9.0.0", |stage| {
            write(&stage.join("test"), b"stage")?;
            write(&root.join("2026-11-18-9.0.0/test"), b"other publisher")
        })
        .err()
        .ok_or("collision was accepted")?;
        if !collision.contains("version already exists: 2026-11-18-9.0.0") {
            return Err(collision);
        }
        fs::remove_dir_all(root).map_err(|e| e.to_string())
    }

    /// The server returns real HTTP responses with the CDN's two cache policies.
    // spec: docs/specs/release/versions.md#serving
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn server_cache_headers() -> Result<(), String> {
        use std::io::{Read, Write};
        let root = std::env::temp_dir().join(format!("botzin-release-http-{}", std::process::id()));
        write(&root.join("sim/2026-11-17-22.4.9/release.json"), b"version")?;
        write(&root.join("sim/channels/stable.json"), b"channel")?;
        write(
            &root.join("client/2026-11-17-22.5.0/client.json"),
            b"client",
        )?;
        write(&root.join("assets/2026-11-17-22.4.9/index.json"), b"assets")?;
        write(&root.join("client/releases.json"), b"index")?;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        let server_root = root.clone();
        let server = std::thread::spawn(move || -> Result<(), String> {
            for _ in 0..6 {
                let (mut stream, _) = listener.accept().map_err(|e| e.to_string())?;
                respond(&server_root, &mut stream)?;
            }
            Ok(())
        });
        for (path, expected) in [
            (
                "/sim/2026-11-17-22.4.9/release.json",
                "public, max-age=31536000, immutable",
            ),
            ("/sim/channels/stable.json", "no-cache"),
            (
                "/client/2026-11-17-22.5.0/client.json",
                "public, max-age=31536000, immutable",
            ),
            (
                "/assets/2026-11-17-22.4.9/index.json",
                "public, max-age=31536000, immutable",
            ),
            ("/client/releases.json", "no-cache"),
            ("/", "no-cache"),
        ] {
            let mut stream = std::net::TcpStream::connect(addr).map_err(|e| e.to_string())?;
            write!(stream, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n")
                .map_err(|e| e.to_string())?;
            let mut reply = String::new();
            let _ = stream
                .read_to_string(&mut reply)
                .map_err(|e| e.to_string())?;
            let status = if path == "/" {
                "HTTP/1.1 404 Not Found"
            } else {
                "HTTP/1.1 200 OK"
            };
            if !reply.starts_with(status)
                || !reply.contains(&format!("Cache-Control: {expected}\r\n"))
            {
                return Err(format!("unexpected HTTP response: {reply}"));
            }
        }
        server.join().map_err(|_| "server thread failed")??;
        fs::remove_dir_all(root).map_err(|e| e.to_string())
    }

    /// A sim lists released dated clients, each once; anything else is refused.
    // spec: docs/specs/release/versions.md#who-requires-whom
    #[test]
    fn client_lists_hold_dated_versions_once_each() {
        assert!(client_list(&["2026-11-17-22.5.0"]).is_ok());
        assert!(client_list(&["2026-11-17-22.5.0", "2026-11-17-22.10.0"]).is_ok());
        assert!(client_list(&[]).is_err());
        assert!(client_list(&["dev"]).is_err());
        assert!(client_list(&["0.4.2"]).is_err());
        assert!(client_list(&[">=0.4.0 <0.5.0"]).is_err());
        assert!(client_list(&["2026-11-17-22.05.0"]).is_err());
        assert!(
            client_list(&["2026-11-17-22.5.0", "2026-11-17-22.5.0"])
                .is_err_and(|e| e.contains("twice"))
        );
        assert!(parse_clients("").is_err());
        assert!(parse_clients("2026-11-17-22.5.0,").is_err());
        assert_eq!(
            parse_clients("2026-11-17-22.10.0,2026-11-17-22.9.0").ok(),
            Some(vec![
                "2026-11-17-22.9.0".to_owned(),
                "2026-11-17-22.10.0".to_owned()
            ])
        );
        assert!(relative("../secret").is_err());
    }

    /// Only maps without terrain can publish an empty terrain document.
    #[test]
    fn interior_only_release_uses_empty_terrain() -> Result<(), String> {
        let originals = sim_derive::synthetic::originals().map_err(|e| e.to_string())?;
        let reduced = sim_derive::docs::derive(&originals).map_err(|e| e.to_string())?;
        let content = json!({"maps":{"withTerrain":{"terrain":{}},"interior":{}}});
        let has_terrain = has_map_terrain(&content, "interior")?;

        derived(&[], &reduced.shapes, has_terrain)?;
        if derived(&reduced.terrain, &reduced.shapes, has_terrain).is_ok() {
            return Err("interior-only map accepted a non-empty terrain document".into());
        }
        if derived(
            &[],
            &reduced.shapes,
            has_map_terrain(&content, "withTerrain")?,
        )
        .is_ok()
        {
            return Err("terrain map accepted an empty terrain document".into());
        }
        Ok(())
    }

    /// Original presentation data is rejected even when the enclosing hashes are correct.
    // spec: docs/specs/release/versions.md#what-belongs-to-which
    #[test]
    fn original_terrain_and_shapes_are_rejected() -> Result<(), String> {
        let originals = sim_derive::synthetic::originals().map_err(|e| e.to_string())?;
        let reduced = sim_derive::docs::derive(&originals).map_err(|e| e.to_string())?;
        derived(&reduced.terrain, &reduced.shapes, true)?;
        if derived(&originals.terrain, &reduced.shapes, true).is_ok()
            || derived(
                &reduced.terrain,
                &sim_derive::docs::encode_blob(&originals.shapes),
                true,
            )
            .is_ok()
        {
            return Err("original presentation data was accepted".into());
        }
        Ok(())
    }

    /// Writes one synthetic map's `sim-derive` output under `dir`.
    fn synthetic_derived(dir: &Path) -> Result<(), String> {
        let originals = sim_derive::synthetic::originals().map_err(|e| e.to_string())?;
        let data = sim_derive::docs::derive(&originals).map_err(|e| e.to_string())?;
        write(
            &dir.join("manifest.json"),
            data.manifest.to_json()?.as_bytes(),
        )?;
        write(&dir.join("content.json"), &data.content)?;
        write(&dir.join("terrain.ter"), &data.terrain)?;
        write(&dir.join("shapes.blob"), &data.shapes)
    }

    /// `--maps` reads one folder per map below `--derived`, refuses a repeated map, and publishes the same layout `--map`
    /// does; a release with both flags, or with a map whose documents do not match its manifest, is refused.
    // spec: docs/specs/release/versions.md#static-release-staging
    #[test]
    fn sim_publishes_several_maps_from_one_derived_root() -> Result<(), String> {
        let root = std::env::temp_dir().join(format!("botzin-release-maps-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        synthetic_derived(&root.join("derived/world_1"))?;
        let wasm = root.join("sim.wasm");
        write(&wasm, b"\0asm\x01\0\0\0")?;
        let options = |version: &str, maps: (&str, &str)| {
            BTreeMap::from([
                ("version".into(), version.to_owned()),
                ("assets".into(), "2026-11-17-22.4.9".into()),
                ("clients".into(), "2026-11-17-22.5.0".into()),
                ("frame".into(), "1".into()),
                ("input".into(), "1".into()),
                (maps.0.to_owned(), maps.1.to_owned()),
                (
                    "derived".into(),
                    root.join("derived").to_string_lossy().into_owned(),
                ),
                ("wasm".into(), wasm.to_string_lossy().into_owned()),
            ])
        };
        sim(&root, &options("2026-11-17-22.4.9", ("maps", "world_1")))?;
        check_sim(&root.join("sim/2026-11-17-22.4.9"), "2026-11-17-22.4.9")?;
        if sim(
            &root,
            &options("2026-11-17-22.4.10", ("maps", "world_1,world_1")),
        )
        .is_ok()
        {
            return Err("a repeated map was accepted".into());
        }
        let mut both = options("2026-11-17-22.4.11", ("maps", "world_1"));
        let _ = both.insert("map".into(), "world_1".into());
        if sim(&root, &both).is_ok() {
            return Err("--map with --maps was accepted".into());
        }
        synthetic_derived(&root.join("derived/other"))?;
        let other = root.join("derived/other/content.json");
        let mut content = read(&other)?;
        content.push(b' ');
        write(&other, &content)?;
        if sim(
            &root,
            &options("2026-11-17-22.4.12", ("maps", "other,world_1")),
        )
        .is_ok()
        {
            return Err("a map with altered content was accepted".into());
        }
        fs::remove_dir_all(root).map_err(|e| e.to_string())
    }

    /// Rehashing an original terrain does not make it a valid sim release.
    // spec: docs/specs/release/versions.md#integrity
    #[test]
    fn sim_checker_rejects_rehashed_original() -> Result<(), String> {
        let root =
            std::env::temp_dir().join(format!("botzin-release-original-{}", std::process::id()));
        let originals = sim_derive::synthetic::originals().map_err(|e| e.to_string())?;
        let data = sim_derive::docs::derive(&originals).map_err(|e| e.to_string())?;
        let source = root.join("input");
        write(
            &source.join("manifest.json"),
            data.manifest.to_json()?.as_bytes(),
        )?;
        write(&source.join("content.json"), &data.content)?;
        write(&source.join("terrain.ter"), &data.terrain)?;
        write(&source.join("shapes.blob"), &data.shapes)?;
        let wasm = root.join("sim.wasm");
        write(&wasm, b"\0asm\x01\0\0\0")?;
        let options = BTreeMap::from([
            ("version".into(), "2026-11-17-22.4.9".into()),
            ("assets".into(), "2026-11-17-22.4.9".into()),
            ("clients".into(), "2026-11-17-22.5.0".into()),
            ("frame".into(), "1".into()),
            ("input".into(), "1".into()),
            ("map".into(), "world_1".into()),
            ("derived".into(), source.to_string_lossy().into_owned()),
            ("wasm".into(), wasm.to_string_lossy().into_owned()),
        ]);
        sim(&root, &options)?;
        let dir = root.join("sim/2026-11-17-22.4.9");
        let path = "maps/world_1/terrain.ter";
        write(&dir.join(path), &originals.terrain)?;
        let mut release = document(&dir.join("release.json"), SIM_SCHEMA)?;
        let entries = release
            .get_mut("files")
            .and_then(Value::as_object_mut)
            .ok_or("missing files")?;
        let _ = entries.insert(
            path.to_owned(),
            json!({"bytes":originals.terrain.len(),"sha256":hash(&originals.terrain)}),
        );
        write_json(&dir.join("release.json"), &release)?;
        if check_sim(&dir, "2026-11-17-22.4.9").is_ok() {
            return Err("rehashed original was accepted".into());
        }
        fs::remove_dir_all(root).map_err(|e| e.to_string())
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod check_tests;
