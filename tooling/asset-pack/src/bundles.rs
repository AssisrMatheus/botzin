//! Produce and validate immutable, versioned asset bundles.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::hud::HUD_IMAGES;
use crate::paths::Kind;
use crate::{Asset, Layout, Scripts, resolve_scripts};

mod lobby;

/// The pinned index schema.
pub(crate) const INDEX_SCHEMA: &str =
    include_str!("../../../packages/game-schema/schema/assets-index-v1.schema.json");
/// The pinned manifest schema.
pub(crate) const MANIFEST_SCHEMA: &str =
    include_str!("../../../packages/game-schema/schema/asset-bundle-v1.schema.json");
/// Required logical bundles produced from the MVP roots.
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

/// The UI's atlases (`asset-pack atlas`), each an image and its manifest under [`UI_ATLAS_DIR`]: the `ui/atlases` bundle
/// (T-413). `general` and `weapons` are the icon atlases (T-416; `docs/specs/ui/design-system.md#icon-atlases`),
/// `glyphs` the original's HUD glyphs (T-424, ADR 0042; `docs/specs/ui/components.md#glyph-text`).
const UI_ATLASES: &[&str] = &["general", "weapons", "glyphs"];

/// Where the atlases are written, under the output root. Declared here, not in the native-only `atlas` module, so the
/// bundle plan also compiles for `wasm32`.
pub const UI_ATLAS_DIR: [&str; 3] = ["client", "ui", "atlas"];

/// A bundle before it is written.
#[derive(Default)]
struct Bundle {
    /// Relative file paths and the roles they fulfil.
    files: BTreeMap<String, BTreeSet<String>>,
    /// Other logical bundles required by this bundle.
    dependencies: BTreeSet<String>,
    /// Optional source aliases for a staged bundle with inputs outside the converted directory.
    sources: BTreeMap<String, PathBuf>,
    /// Root for the bundle's aliases, when present.
    source_root: Option<PathBuf>,
}

/// Adds a converted file to a bundle.
fn add(bundles: &mut BTreeMap<String, Bundle>, bundle: &str, path: &str, role: &str) {
    let _ = bundles
        .entry(bundle.to_owned())
        .or_default()
        .files
        .entry(path.to_owned())
        .or_default()
        .insert(role.to_owned());
}

/// Reads a file from its explicit staged source or from its converted path.
fn bundle_file(converted: &Path, bundle: &Bundle, file: &str) -> Result<Vec<u8>, String> {
    if let (Some(root), Some(path)) = (&bundle.source_root, bundle.sources.get(file)) {
        let _ = relative(file)?;
        return read_under(root, path);
    }
    read_under(converted, &relative(file)?)
}

/// One number of a dated version: digits only, and no zero padding (`0` alone is the only number that starts with `0`).
fn dated_number(text: &str) -> Option<u32> {
    if text.is_empty()
        || !text.bytes().all(|byte| byte.is_ascii_digit())
        || (text.len() > 1 && text.starts_with('0'))
    {
        return None;
    }
    text.parse().ok()
}

/// The last day of a month of a year in the Gregorian calendar.
const fn days_in_month(year: u32, month: u32) -> u32 {
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => 0,
    }
}

/// Parses a released dated version, `year-month-day-hour.min.sec` in local time with no zero padding
/// (`2026-11-17-22.4.9` is 2026-11-17 22:04:09), into its six numbers `[year, month, day, hour, minute, second]`.
/// Zero padding, a missing or extra field, an impossible calendar date or clock time, and `dev` give `None`.
/// Versions compare by these numbers, never as text.
// spec: docs/specs/release/versions.md#the-three-versions
#[must_use]
pub fn version_fields(version: &str) -> Option<[u32; 6]> {
    let (date, time) = version.rsplit_once('-')?;
    let mut parts = date.split('-').chain(time.split('.'));
    let mut fields = [0_u32; 6];
    for slot in &mut fields {
        *slot = dated_number(parts.next()?)?;
    }
    if parts.next().is_some() || date.split('-').count() != 3 || time.split('.').count() != 3 {
        return None;
    }
    let [year, month, day, hour, minute, second] = fields;
    let valid = (1..=9999).contains(&year)
        && (1..=12).contains(&month)
        && (1..=days_in_month(year, month)).contains(&day)
        && hour <= 23
        && minute <= 59
        && second <= 59;
    valid.then_some(fields)
}

/// Whether `version` is a released dated version ([`version_fields`]).
#[must_use]
pub fn is_dated_version(version: &str) -> bool {
    version_fields(version).is_some()
}

/// Formats six numbers as a dated version, without zero padding.
// spec: docs/specs/release/versions.md#the-three-versions
#[must_use]
pub fn format_dated_version(fields: [u32; 6]) -> String {
    let [year, month, day, hour, minute, second] = fields;
    format!("{year}-{month}-{day}-{hour}.{minute}.{second}")
}

/// The dated version of a moment in its own time zone: each of year, month, day, hour, minute and second in its place.
// spec: docs/specs/release/versions.md#the-three-versions
#[cfg(not(target_arch = "wasm32"))]
fn stamp_of(now: &jiff::Zoned) -> Result<String, String> {
    let field = |value: i64| u32::try_from(value).map_err(|e| e.to_string());
    Ok(format_dated_version([
        field(i64::from(now.year()))?,
        field(i64::from(now.month()))?,
        field(i64::from(now.day()))?,
        field(i64::from(now.hour()))?,
        field(i64::from(now.minute()))?,
        field(i64::from(now.second()))?,
    ]))
}

/// Now, in the machine's local time, as a dated version (`year-month-day-hour.min.sec`, no zero padding).
// spec: docs/specs/release/versions.md#the-three-versions
#[cfg(not(target_arch = "wasm32"))]
fn default_version() -> Result<String, String> {
    let now = jiff::Zoned::now();
    stamp_of(&now)
}

/// A browser or WebAssembly host has no local clock the tool may read: the version must be named.
#[cfg(target_arch = "wasm32")]
fn default_version() -> Result<String, String> {
    Err("name the version with --version on this target".into())
}

/// Produces a safe relative path, rejecting URL escapes and platform-specific separators.
pub(crate) fn relative(path: &str) -> Result<PathBuf, String> {
    if path.is_empty()
        || path.contains(['\\', ':', '?', '#', '%'])
        || path
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == "..")
    {
        return Err(format!("unsafe relative path: {path}"));
    }
    let p = PathBuf::from(path);
    if !p.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("unsafe path: {path}"));
    }
    Ok(p)
}

/// Reads a file only within a root, including after symlink resolution.
pub(crate) fn read_under(root: &Path, path: &Path) -> Result<Vec<u8>, String> {
    let root = root
        .canonicalize()
        .map_err(|e| format!("{}: {e}", root.display()))?;
    let full = root
        .join(path)
        .canonicalize()
        .map_err(|e| format!("{}: {e}", root.join(path).display()))?;
    if !full.starts_with(&root) {
        return Err(format!("path escapes {}", root.display()));
    }
    fs::read(&full).map_err(|e| format!("{}: {e}", full.display()))
}

/// Validates JSON before its fields are read.
pub(crate) fn validate(value: &Value, schema: &str) -> Result<(), String> {
    let schema: Value = serde_json::from_str(schema).map_err(|e| e.to_string())?;
    let validator = jsonschema::validator_for(&schema).map_err(|e| e.to_string())?;
    validator.validate(value).map_err(|e| e.to_string())
}

/// Derives the converted file name corresponding to one planned asset.
fn output(source: &str, kind: Kind, textures: &Value) -> Option<String> {
    let extension = match kind {
        Kind::Shape | Kind::Interior => "glb",
        Kind::Image => "webp",
        Kind::Sound => {
            if Path::new(source)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("wav"))
            {
                return Some(
                    Path::new(source)
                        .with_extension("ogg")
                        .to_string_lossy()
                        .replace('\\', "/"),
                );
            }
            return Some(source.to_owned());
        }
        Kind::Movie => "json",
        Kind::Animation | Kind::Terrain | Kind::List => return None,
    };
    let path = Path::new(source)
        .with_extension(extension)
        .to_string_lossy()
        .replace('\\', "/");
    if kind == Kind::Image {
        return Some(
            textures
                .get(&path)
                .and_then(Value::as_str)
                .unwrap_or(&path)
                .to_owned(),
        );
    }
    if kind == Kind::Shape {
        let ktx = path.replace(".glb", ".ktx2.glb");
        return Some(ktx);
    }
    Some(path)
}

/// Chooses a role from the source's use and format.
fn role(path: &str, kind: Kind) -> &'static str {
    if path.contains("/skies/") {
        "sky"
    } else if path.contains("/terrains/") {
        "terrain"
    } else if path.contains("/textures/water") {
        "water"
    } else if path.contains("/particles/") {
        "effects"
    } else {
        match kind {
            Kind::Shape => "shapes",
            Kind::Interior => "interiors",
            Kind::Image => "textures",
            Kind::Sound => "audio",
            Kind::Movie => "animation",
            _ => "data",
        }
    }
}

/// A bot shape's presentation role, resolved from the lobby call or effective `PlayerData` property.
fn bot_shape_role(scripts: &Scripts, class: &str, asset: &Asset) -> Option<&'static str> {
    if asset.kind != Kind::Shape {
        return None;
    }
    if asset.cites.iter().any(|cite| {
        cite.file == "base/client/gamelobby.cs"
            && cite.token.contains("GameLobbyObjView.setObject(")
    }) {
        return Some("preview");
    }
    [("shapeFile", "player"), ("debrisShapeName", "debris")]
        .into_iter()
        .find_map(|(field, role)| {
            scripts
                .bot_property(class, field)
                .and_then(|(block, prop)| {
                    crate::paths::expand(&prop.value, &block.file)
                        .eq_ignore_ascii_case(&asset.install_path)
                        .then_some(role)
                })
        })
}

/// The drone slots a bot's effective `PlayerData` names, with each slot's shape path
/// (`droneShapeName["n"]`, `script:base/server/player.cs:737-740`, `830-831`).
fn bot_drone_slots(scripts: &Scripts, class: &str) -> Vec<(u8, String)> {
    (0..=u8::MAX)
        .map_while(|slot| {
            let key = format!("droneShapeName[\"{slot}\"]");
            scripts
                .bot_property(class, &key)
                .map(|(block, prop)| (slot, crate::paths::expand(&prop.value, &block.file)))
        })
        .collect()
}

/// The role (`drone_<slot>`) a shape plays when the bot's `droneShapeName[slot]` names it.
fn bot_drone_roles(scripts: &Scripts, class: &str, asset: &Asset) -> Vec<String> {
    if asset.kind != Kind::Shape {
        return Vec::new();
    }
    bot_drone_slots(scripts, class)
        .into_iter()
        .filter(|(_, shape)| shape.eq_ignore_ascii_case(&asset.install_path))
        .map(|(slot, _)| format!("drone_{slot}"))
        .collect()
}

/// Verify each drone slot of a bot resolves to exactly one shape in its bundle, so the renderer asks for a role and
/// composes no path.
fn check_drone_roles(
    scripts: &Scripts,
    class: &str,
    bundle: Option<&Bundle>,
    name: &str,
) -> Result<(), String> {
    for (slot, shape) in bot_drone_slots(scripts, class) {
        let role = format!("drone_{slot}");
        let found = bundle.map_or(0, |b| {
            b.files
                .values()
                .filter(|roles| roles.contains(&role))
                .count()
        });
        if found != 1 {
            return Err(format!(
                "{name} requires exactly one {role} model for {shape}, found {found}"
            ));
        }
    }
    Ok(())
}

/// Verify both required models are present before publishing any registered bot.
fn check_bot_roles(bundle: Option<&Bundle>, name: &str) -> Result<(), String> {
    for role in ["player", "preview"] {
        if !bundle.is_some_and(|b| {
            b.files
                .values()
                .filter(|roles| roles.contains(role))
                .count()
                == 1
        }) {
            return Err(format!("{name} requires exactly one {role} model"));
        }
    }
    Ok(())
}

/// Bundle names by registered player class, using the directory supplied by the item table.
fn bot_bundles(scripts: &Scripts) -> BTreeMap<String, String> {
    scripts
        .registered_items()
        .into_iter()
        .filter_map(|(class, dir)| {
            let directory = dir?;
            let slug = directory.trim_end_matches('/').rsplit('/').next()?;
            Some((class, format!("bots/{slug}")))
        })
        .collect()
}

/// Resolves the MVP's bundle membership from the asset plan and existing converted outputs.
fn plan(root: &Path) -> Result<BTreeMap<String, Bundle>, String> {
    let layout = Layout::new(root, None)
        .map_err(|e| e.to_string())?
        .with_mvp_only(true);
    let scripts = Scripts::load(&layout.scripts).map_err(|e| e.to_string())?;
    let bots = bot_bundles(&scripts);
    let layout = layout.with_weapons(bots.keys().cloned().collect());
    let resolved = resolve_scripts(&layout, &scripts).map_err(|e| e.to_string())?;
    let ktx: Value =
        serde_json::from_slice(&read_under(&layout.out, Path::new("ktx2-manifest.json"))?)
            .map_err(|e| e.to_string())?;
    let textures = ktx.get("textures").ok_or("missing KTX texture mapping")?;
    let mut bundles = BTreeMap::new();
    for asset in resolved.plan.assets {
        let Some(source) = asset.source.as_deref() else {
            continue;
        };
        let Some(mut path) = output(source, asset.kind, textures) else {
            continue;
        };
        if asset.kind == Kind::Shape && !layout.out.join(&path).is_file() {
            path = path.replace(".ktx2.glb", ".glb");
        }
        let purpose = role(source, asset.kind);
        for root_name in &asset.roots {
            let name = match root_name.as_str() {
                "world_1" if source.contains("/sound/bgm/") => "music/world_1",
                "world_1" => "maps/world_1",

                "SingleCannon" => "weapons/singlecannon",
                "BoobyTrap" => "items/boobytrap",
                "DoubleDamage" => "items/doubledamage",
                "HealthPack" => "items/healthpack",
                "AudioClockEnding" => "hud/classic",
                bot => {
                    let Some(bundle) = bots.get(bot) else {
                        continue;
                    };
                    if let Some(role) = bot_shape_role(&scripts, bot, &asset) {
                        add(&mut bundles, bundle, &path, role);
                    }
                    for drone_role in bot_drone_roles(&scripts, bot, &asset) {
                        add(&mut bundles, bundle, &path, &drone_role);
                    }
                    bundle
                }
            };
            add(&mut bundles, name, &path, purpose);
        }
        if purpose == "effects" {
            add(&mut bundles, "effects/common", &path, purpose);
        }
    }
    for (class, name) in &bots {
        check_bot_roles(bundles.get(name), name)?;
        check_drone_roles(&scripts, class, bundles.get(name), name)?;
    }
    for image in HUD_IMAGES {
        add(
            &mut bundles,
            "hud/classic",
            &format!("client/ui/hud/{}", image.output),
            "images",
        );
    }
    // spec: docs/specs/game/engine/asset-bundles.md#ui-icon-atlases-t-416
    // spec: docs/specs/ui/components.md#glyph-text
    // The HUD's icon and glyph atlases, image and manifest, one bundle for every screen that draws icons (T-413, T-424).
    let atlas_dir = UI_ATLAS_DIR.join("/");
    for atlas in UI_ATLASES {
        for extension in ["webp", "json"] {
            add(
                &mut bundles,
                "ui/atlases",
                &format!("{atlas_dir}/{atlas}.{extension}"),
                "atlas",
            );
        }
    }
    add(
        &mut bundles,
        "maps/world_1",
        "data/terrains/world_1_light.webp",
        "terrain_lightmap",
    );
    for name in bots
        .values()
        .map(String::as_str)
        .chain(["weapons/singlecannon"])
    {
        let _ = bundles
            .entry(name.to_owned())
            .or_default()
            .dependencies
            .insert("effects/common".to_owned());
    }
    for name in REQUIRED {
        if !bundles.contains_key(*name) {
            return Err(format!("MVP bundle {name} has no files"));
        }
    }
    Ok(bundles)
}

/// Identifies the delivered file format.
fn kind(path: &str) -> Result<&'static str, String> {
    match Path::new(path).extension().and_then(|s| s.to_str()) {
        Some("glb") => Ok("gltf"),
        // `dif` interiors and `fnf` print fonts are read raw by their loaders (the static release's `game/files`).
        Some("bin" | "dif" | "dts" | "fnf" | "ter" | "wasm") => Ok("binary"),
        Some("ktx2") => Ok("ktx2"),
        Some("webp" | "png" | "avif") => Ok("image"),
        Some("ogg" | "wav") => Ok("audio"),
        Some("json") => Ok("json"),
        _ => Err(format!("unknown asset format: {path}")),
    }
}

/// Builds a manifest from source bytes and their roles.
fn manifest(root: &Path, name: &str, bundle: &Bundle) -> Result<Value, String> {
    let mut files = serde_json::Map::new();
    let mut roles: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for (path, purposes) in &bundle.files {
        let bytes = bundle_file(root, bundle, path)?;
        let _ = files.insert(path.clone(), json!({"kind": kind(path)?, "bytes": bytes.len(), "sha256": format!("{:x}", Sha256::digest(&bytes))}));
        for purpose in purposes {
            roles.entry(purpose).or_default().push(path);
        }
    }
    Ok(json!({"bundle": name, "dependencies": bundle.dependencies, "files": files, "roles": roles}))
}

/// Writes JSON consistently, preserving stable manifests for reuse.
fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    fs::write(path, bytes).map_err(|e| format!("{}: {e}", path.display()))
}

/// Lists version directories in descending order.
pub(crate) fn versions(base: &Path) -> Result<Vec<String>, String> {
    let mut result = Vec::new();
    for entry in fs::read_dir(base).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name != "dev"
                && is_dated_version(&name)
                && validate(&json!({"assets":name,"bundles":{"x/y":"x"}}), INDEX_SCHEMA).is_ok()
            {
                result.push(name);
            }
        }
    }
    result.sort_by_key(|name| version_fields(name));
    result.reverse();
    Ok(result)
}

/// Resolves a local manifest URL, allowing exactly one parent version folder.
pub(crate) fn manifest_path(version: &str, url: &str) -> Result<PathBuf, String> {
    if let Some(rest) = url.strip_prefix("../") {
        let (older, path) = rest.split_once('/').ok_or("bad older version URL")?;
        if version == "dev" || older == "dev" {
            return Err("development and released versions cannot reference each other".into());
        }
        // A name that is not a dated version never counts as older.
        if version_fields(older)
            .zip(version_fields(version))
            .is_none_or(|(older, newer)| older >= newer)
        {
            return Err("bundle reference must point to an older version".into());
        }
        let _ = relative(older)?;
        Ok(Path::new(older).join(relative(path)?))
    } else {
        Ok(Path::new(version).join(relative(url)?))
    }
}

/// Reads and validates an index and all of its manifests and files.
///
/// # Errors
///
/// If a document, path, dependency, role, size or hash fails validation.
// spec: docs/specs/game/engine/asset-bundles.md#validation
pub fn check(base: &Path, selected: Option<&str>) -> Result<String, String> {
    check_version(base, selected, REQUIRED)
}

/// Validates the private lobby pack through the same size, hash and index checks as a release.
///
/// # Errors
///
/// If the index, its lobby bundle, or a staged file fails validation.
// spec: docs/specs/game/scenes/lobby.md#private-release-assets
pub fn check_lobby(base: &Path, selected: Option<&str>) -> Result<String, String> {
    check_version(base, selected, &[lobby::NAME])
}

/// Checks the selected version or the latest one for its expected bundle set.
fn check_version(base: &Path, selected: Option<&str>, required: &[&str]) -> Result<String, String> {
    let version = selected.map(str::to_owned).map_or_else(
        || {
            versions(base)?
                .into_iter()
                .next()
                .ok_or("no asset versions".to_owned())
        },
        Ok,
    )?;
    check_folder(base, &version, &version, required)
}

/// Checks a version in its own folder or in its unpublished staging folder.
fn check_folder(
    base: &Path,
    version: &str,
    folder: &str,
    required: &[&str],
) -> Result<String, String> {
    let index: Value =
        serde_json::from_slice(&read_under(base, &Path::new(folder).join("index.json"))?)
            .map_err(|e| e.to_string())?;
    validate(&index, INDEX_SCHEMA)?;
    if index.get("assets").and_then(Value::as_str) != Some(version) {
        return Err("index version differs from its folder".into());
    }
    let bundles = index
        .get("bundles")
        .and_then(Value::as_object)
        .ok_or("missing bundles")?;
    for name in required {
        if !bundles.contains_key(*name) {
            return Err(format!("missing required bundle {name}"));
        }
    }
    for (name, url) in bundles {
        let path = manifest_path(version, url.as_str().ok_or("bad manifest URL")?)?;
        let path = match path.strip_prefix(version) {
            Ok(local) => Path::new(folder).join(local),
            Err(_) => path,
        };
        let doc: Value =
            serde_json::from_slice(&read_under(base, &path)?).map_err(|e| e.to_string())?;
        validate(&doc, MANIFEST_SCHEMA)?;
        if doc.get("bundle").and_then(Value::as_str) != Some(name) {
            return Err(format!("wrong bundle name in {}", path.display()));
        }
        for dependency in doc
            .get("dependencies")
            .and_then(Value::as_array)
            .ok_or("bad dependencies")?
        {
            let dep = dependency.as_str().ok_or("bad dependency")?;
            if !bundles.contains_key(dep) {
                return Err(format!("{name}: unknown dependency {dep}"));
            }
        }
        let files = doc
            .get("files")
            .and_then(Value::as_object)
            .ok_or("bad files")?;
        for (file, metadata) in files {
            let target = path
                .parent()
                .ok_or("manifest has no parent")?
                .join(relative(file)?);
            let bytes = read_under(base, &target)?;
            if metadata["bytes"].as_u64() != u64::try_from(bytes.len()).ok()
                || metadata["sha256"] != format!("{:x}", Sha256::digest(&bytes))
                || metadata["kind"] != kind(file)?
            {
                return Err(format!("{name}: size, hash or kind mismatch for {file}"));
            }
        }
        for entries in doc
            .get("roles")
            .and_then(Value::as_object)
            .ok_or("bad roles")?
            .values()
        {
            for file in entries.as_array().ok_or("bad role")? {
                if !files.contains_key(file.as_str().ok_or("bad role file")?) {
                    return Err(format!("{name}: role references missing file"));
                }
            }
        }
    }
    Ok(format!(
        "version {version}: {} bundles checked",
        bundles.len()
    ))
}

/// Removes an unpublished temporary directory or a release claim on every return path.
struct TemporaryDirectory(PathBuf);

impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Stages a release in a sibling and publishes it by one rename after validation.
// spec: docs/specs/game/engine/asset-bundles.md#producing-bundles
fn publish(
    base: &Path,
    version: &str,
    write: impl FnOnce(&Path, &str) -> Result<String, String>,
) -> Result<String, String> {
    let lock = base.join(format!(".{version}.lock"));
    fs::create_dir(&lock).map_err(|e| format!("cannot claim version {version}: {e}"))?;
    let _claim = TemporaryDirectory(lock);
    let target = base.join(version);
    if target.exists() {
        return Err(format!("version already exists: {version}"));
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let folder = format!(".{version}.tmp-{}-{nonce}", std::process::id());
    let stage = base.join(&folder);
    fs::create_dir(&stage).map_err(|e| format!("cannot stage version {version}: {e}"))?;
    let _stage = TemporaryDirectory(stage.clone());
    let result = write(&stage, &folder)?;
    if target.exists() {
        return Err(format!("version already exists: {version}"));
    }
    fs::rename(&stage, &target).map_err(|e| format!("cannot publish version {version}: {e}"))?;
    Ok(result)
}

/// The version a bundle run writes: the one asked for, else the clock's stamp; never `dev`, always a real dated version.
// spec: docs/specs/release/versions.md#the-three-versions
fn pick_version(
    selected: Option<&str>,
    now: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    let version = selected.map(str::to_owned).map_or_else(now, Ok)?;
    if version == "dev" {
        return Err("dev is reserved for the development server, not releases".into());
    }
    validate(
        &json!({"assets":version,"bundles":{"x/y":"x"}}),
        INDEX_SCHEMA,
    )?;
    if !is_dated_version(&version) {
        return Err(format!("not a dated release version: {version}"));
    }
    Ok(version)
}

/// Writes one immutable assets version, reusing verified identical older manifests.
///
/// # Errors
///
/// If the version exists, or an input, output or validation fails.
// spec: docs/specs/game/engine/asset-bundles.md#producing-bundles
pub fn bundle(root: &Path, base: &Path, selected: Option<&str>) -> Result<String, String> {
    produce_version(root, base, selected, false)
}

/// Writes a versioned lobby-only pack under the private staging root.
///
/// # Errors
///
/// If the version exists, the staging path leaves `work/`, or a lobby input is unavailable.
// spec: docs/specs/game/scenes/lobby.md#private-release-assets
pub fn bundle_lobby(root: &Path, base: &Path, selected: Option<&str>) -> Result<String, String> {
    produce_version(root, base, selected, true)
}

/// Prepares and writes one version within the repository's ignored work directory.
fn produce_version(
    root: &Path,
    base: &Path,
    selected: Option<&str>,
    private_lobby: bool,
) -> Result<String, String> {
    let version = pick_version(selected, default_version)?;
    let work = root
        .join("work")
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let relative_base = base
        .strip_prefix(root.join("work"))
        .map_err(|_| "output must be under work/")?;
    let mut base = work.clone();
    for component in relative_base.components() {
        let Component::Normal(part) = component else {
            return Err("unsafe output path".into());
        };
        base.push(part);
        if !base.exists() {
            fs::create_dir(&base).map_err(|e| e.to_string())?;
        }
        base = base.canonicalize().map_err(|e| e.to_string())?;
        if !base.starts_with(&work) {
            return Err("output escapes work/".into());
        }
    }
    let target = base.join(&version);
    if target.exists() {
        return Err(format!("version already exists: {version}"));
    }
    let bundles = if private_lobby {
        lobby::plan(root)?
    } else {
        plan(root)?
    };
    write_version(&base, &root.join("work/converted"), &version, &bundles)
}

/// Writes the planned bundles as one new version folder under `base`, pointing each bundle that is unchanged since an
/// older published version at that version's manifest.
fn write_version(
    base: &Path,
    converted: &Path,
    version: &str,
    bundles: &BTreeMap<String, Bundle>,
) -> Result<String, String> {
    let (base, converted, version) = (
        base.to_path_buf(),
        converted.to_path_buf(),
        version.to_owned(),
    );
    let mut manifests = BTreeMap::new();
    for (name, contents) in bundles {
        let doc = manifest(&converted, name, contents)?;
        validate(&doc, MANIFEST_SCHEMA)?;
        let _ = manifests.insert(name, doc);
    }
    let required: &[&str] = if bundles.contains_key(lobby::NAME) {
        &[lobby::NAME]
    } else {
        REQUIRED
    };
    let older = versions(&base)?;
    let mut entries = serde_json::Map::new();
    let mut copies = Vec::new();
    for (name, doc) in &manifests {
        let mut found = None;
        for prior in &older {
            if version_fields(prior) >= version_fields(&version)
                || check_version(&base, Some(prior), required).is_err()
            {
                continue;
            }
            let index: Value =
                serde_json::from_slice(&read_under(&base, &Path::new(prior).join("index.json"))?)
                    .map_err(|e| e.to_string())?;
            let Some(url) = index
                .get("bundles")
                .and_then(|value| value.get(*name))
                .and_then(Value::as_str)
            else {
                continue;
            };
            let path = manifest_path(prior, url)?;
            let existing: Value =
                serde_json::from_slice(&read_under(&base, &path)?).map_err(|e| e.to_string())?;
            if existing == *doc {
                found = Some(format!("../{}", path.to_string_lossy().replace('\\', "/")));
                break;
            }
        }
        let url = found.unwrap_or_else(|| {
            copies.push(*name);
            format!("{name}/manifest.json")
        });
        let _ = entries.insert((*name).clone(), json!(url));
    }
    publish(&base, &version, |target, folder| {
        for name in copies {
            let doc = manifests.get(name).ok_or("missing manifest")?;
            let bundle = bundles.get(name).ok_or("missing bundle")?;
            for file in bundle.files.keys() {
                let path = relative(file)?;
                let bytes = bundle_file(&converted, bundle, file)?;
                let destination = target.join(name).join(path);
                fs::create_dir_all(destination.parent().ok_or("no output parent")?)
                    .map_err(|e| e.to_string())?;
                fs::write(destination, bytes).map_err(|e| e.to_string())?;
            }
            write_json(&target.join(name).join("manifest.json"), doc)?;
        }
        write_json(
            &target.join("index.json"),
            &json!({"assets":version,"bundles":entries}),
        )?;
        check_folder(&base, &version, folder, required)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // spec: docs/specs/release/versions.md#when-versions-do-not-fit
    #[test]
    fn development_index_validates_but_never_mixes_with_releases() {
        let dir = std::env::temp_dir().join(format!("botzin-bundles-dev-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let version = "dev";
        let mut index = serde_json::Map::new();
        for name in REQUIRED {
            let folder = dir.join(version).join(name);
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join("test.ogg"), b"test").unwrap();
            let doc = json!({"bundle":name,"dependencies":[],"files":{"test.ogg":{"kind":"audio","bytes":4,"sha256":format!("{:x}",Sha256::digest(b"test"))}},"roles":{"audio":["test.ogg"]}});
            write_json(&folder.join("manifest.json"), &doc).unwrap();
            let _ = index.insert((*name).to_owned(), json!(format!("{name}/manifest.json")));
        }
        write_json(
            &dir.join(version).join("index.json"),
            &json!({"assets":version,"bundles":index}),
        )
        .unwrap();
        assert!(check(&dir, Some("dev")).is_ok());
        assert_eq!(versions(&dir).unwrap(), Vec::<String>::new());
        assert!(check(&dir, None).is_err());
        assert!(manifest_path("2026-11-17-22.4.9", "../dev/maps/world_1/manifest.json").is_err());
        assert!(manifest_path("dev", "../2026-11-17-22.4.9/maps/world_1/manifest.json").is_err());
        assert!(bundle(&dir, &dir, Some("dev")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    // spec: docs/specs/game/engine/asset-bundles.md#producing-bundles
    #[test]
    fn failed_staging_is_never_published_or_selected() {
        let dir =
            std::env::temp_dir().join(format!("botzin-bundles-atomic-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let version = "2026-11-17-22.4.9";
        let failed = publish(&dir, version, |stage, _| {
            fs::write(stage.join("partial"), b"partial").unwrap();
            Err("injected write failure".into())
        });
        assert!(failed.is_err());
        assert!(!dir.join(version).exists());
        assert_eq!(versions(&dir).unwrap(), Vec::<String>::new());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        let result = publish(&dir, version, |stage, _| {
            fs::write(stage.join("complete"), b"complete").unwrap();
            Ok("complete".into())
        })
        .unwrap();
        assert_eq!(result, "complete");
        assert_eq!(
            fs::read(dir.join(version).join("complete")).unwrap(),
            b"complete"
        );
        assert!(publish(&dir, version, |_, _| Ok("overwritten".into())).is_err());
        assert_eq!(
            fs::read(dir.join(version).join("complete")).unwrap(),
            b"complete"
        );
        fs::remove_dir_all(dir).unwrap();
    }

    // spec: docs/specs/release/versions.md#the-three-versions
    #[test]
    fn dated_versions_parse_into_numbers_and_refuse_padding() {
        assert_eq!(
            version_fields("2026-11-17-22.4.9"),
            Some([2026, 11, 17, 22, 4, 9])
        );
        assert_eq!(
            version_fields("2026-1-2-0.0.0"),
            Some([2026, 1, 2, 0, 0, 0])
        );
        for padded in [
            "2026-11-17-22.04.9",
            "2026-11-17-22.4.09",
            "2026-11-17-02.4.9",
            "2026-11-07-22.4.9",
            "2026-01-17-22.4.9",
            "2026-11-17-00.4.9",
            "02026-11-17-22.4.9",
        ] {
            assert_eq!(version_fields(padded), None, "{padded}");
        }
        for bad in [
            "",
            "dev",
            "2026.11.17.1",
            "2026-11-17-22.4",
            "2026-11-17-22.4.9.1",
            "2026-11-17-22-4.9",
            "2026-11-17.22.4.9",
            "2026-13-17-22.4.9",
            "2026-0-17-22.4.9",
            "2026-11-0-22.4.9",
            "2026-11-31-22.4.9",
            "2026-2-29-22.4.9",
            "2026-11-17-24.4.9",
            "2026-11-17-22.60.9",
            "2026-11-17-22.4.60",
            "2026-11-17-+2.4.9",
            "2026-11-17-22.4.9 ",
            "10000-11-17-22.4.9",
        ] {
            assert_eq!(version_fields(bad), None, "{bad}");
        }
        assert!(is_dated_version("2024-2-29-0.0.0"));
        assert!(is_dated_version("2000-2-29-0.0.0"));
        assert!(!is_dated_version("1900-2-29-0.0.0"));
        assert_eq!(
            format_dated_version([2026, 11, 17, 22, 4, 9]),
            "2026-11-17-22.4.9"
        );
    }

    // spec: docs/specs/release/versions.md#the-three-versions
    #[test]
    fn dated_versions_compare_by_number_never_as_text() {
        let key = |text: &str| version_fields(text);
        assert!(key("2026-11-17-22.10.0") > key("2026-11-17-22.9.0"));
        assert!(key("2026-11-17-10.0.0") > key("2026-11-17-9.0.0"));
        assert!(key("2026-12-1-0.0.0") > key("2026-11-30-0.0.0"));
        assert!(key("2027-1-1-0.0.0") > key("2026-12-31-23.59.59"));
        assert!(key("2026-11-17-22.4.9") < key("2026-11-17-22.4.10"));
        assert_eq!(key("2026-11-17-22.4.9"), key("2026-11-17-22.4.9"));
    }

    // spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
    #[test]
    fn versions_sort_numerically_and_paths_cannot_escape() {
        let dir = std::env::temp_dir().join(format!("botzin-bundles-sort-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        for name in [
            "2026-11-17-22.9.0",
            "2026-11-17-22.10.0",
            "2026-11-17-9.0.0",
            "2026-11-17-22.04.0",
            "2026-2-31-0.0.0",
            "dev",
            "not-a-version",
        ] {
            fs::create_dir_all(dir.join(name)).unwrap();
        }
        assert_eq!(
            versions(&dir).unwrap(),
            [
                "2026-11-17-22.10.0",
                "2026-11-17-22.9.0",
                "2026-11-17-9.0.0"
            ]
        );
        fs::remove_dir_all(dir).unwrap();
        assert!(relative("../secret").is_err());
        assert!(relative("a/%2e%2e/b").is_err());
        assert!(
            manifest_path("2026-11-17-22.9.0", "../2026-11-17-22.10.0/a/manifest.json").is_err()
        );
        assert!(
            manifest_path("2026-11-17-22.9.0", "../2026-11-17-22.9.0/a/manifest.json").is_err()
        );
        assert!(manifest_path("2026-11-17-22.9.0", "../nonsense/a/manifest.json").is_err());
        assert!(
            manifest_path("2026-11-17-22.10.0", "../2026-11-17-22.9.0/a/manifest.json").is_ok()
        );
    }

    // spec: docs/specs/release/versions.md#the-three-versions
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn the_default_stamp_is_a_dated_version_without_padding() {
        let stamp = default_version().unwrap();
        assert!(is_dated_version(&stamp), "{stamp}");
        assert!(
            stamp
                .split(['-', '.'])
                .all(|n| n == "0" || !n.starts_with('0')),
            "{stamp}"
        );
    }

    // spec: docs/specs/game/engine/asset-bundles.md#validation
    #[test]
    fn checker_rejects_tampering_and_dangling_roles() {
        let dir = std::env::temp_dir().join(format!("botzin-bundles-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let version = "2026-11-17-22.4.9";
        let mut index = serde_json::Map::new();
        for name in REQUIRED {
            let folder = dir.join(version).join(name);
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join("test.ogg"), b"test").unwrap();
            let doc = json!({"bundle":name,"dependencies":[],"files":{"test.ogg":{"kind":"audio","bytes":4,"sha256":format!("{:x}",Sha256::digest(b"test"))}},"roles":{"audio":["test.ogg"]}});
            write_json(&folder.join("manifest.json"), &doc).unwrap();
            let _ = index.insert((*name).to_owned(), json!(format!("{name}/manifest.json")));
        }
        write_json(
            &dir.join(version).join("index.json"),
            &json!({"assets":version,"bundles":index}),
        )
        .unwrap();
        assert!(check(&dir, Some(version)).is_ok());
        fs::write(
            dir.join(version).join(REQUIRED[0]).join("test.ogg"),
            b"oops",
        )
        .unwrap();
        assert!(check(&dir, Some(version)).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    /// A fixed moment in a fixed zone, for the injected clock.
    #[cfg(not(target_arch = "wasm32"))]
    fn moment(hour: i8, minute: i8, second: i8) -> jiff::Zoned {
        jiff::civil::date(2026, 11, 18)
            .at(hour, minute, second, 0)
            .to_zoned(jiff::tz::TimeZone::fixed(jiff::tz::offset(-5)))
            .unwrap()
    }

    // spec: docs/specs/release/versions.md#the-three-versions
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn the_stamp_puts_each_field_in_place_in_the_clocks_own_zone() {
        // 13:10:13 UTC is 8:10:13 at UTC-5: a UTC stamp, or minute and second swapped, would differ.
        let utc = "2026-11-18T13:10:13Z".parse::<jiff::Timestamp>().unwrap();
        let local = utc.to_zoned(jiff::tz::TimeZone::fixed(jiff::tz::offset(-5)));
        assert_eq!(stamp_of(&local).unwrap(), "2026-11-18-8.10.13");
        assert_eq!(stamp_of(&moment(0, 0, 0)).unwrap(), "2026-11-18-0.0.0");
        assert_eq!(
            stamp_of(&moment(23, 59, 58)).unwrap(),
            "2026-11-18-23.59.58"
        );
    }

    // spec: docs/specs/release/versions.md#the-three-versions
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn the_default_stamp_is_the_hosts_local_time() {
        // The host's zone is whatever it is; the stamp must read the same fields as `Zoned::now()` (a second may pass).
        let before = stamp_of(&jiff::Zoned::now()).unwrap();
        let stamp = default_version().unwrap();
        let after = stamp_of(&jiff::Zoned::now()).unwrap();
        assert!(
            stamp == before || stamp == after,
            "{stamp} vs {before} / {after}"
        );
    }

    // spec: docs/specs/release/versions.md#serving
    #[test]
    fn the_clock_stamp_is_taken_as_read_and_a_named_version_replaces_it() {
        // No ordering check: the stamp is the clock's, even when it repeats or goes back.
        for stamp in ["2026-11-1-1.45.0", "2026-11-1-1.45.0", "2026-11-1-1.15.0"] {
            assert_eq!(pick_version(None, || Ok(stamp.into())).unwrap(), stamp);
        }
        // A named version replaces the clock; the clock is not read.
        assert_eq!(
            pick_version(Some("2026-11-2-0.0.0"), || Err("clock read".into())).unwrap(),
            "2026-11-2-0.0.0"
        );
    }

    // spec: docs/specs/release/versions.md#the-three-versions
    #[test]
    fn a_bundle_version_must_be_a_real_dated_version() {
        for bad in [
            "2026-2-31-0.0.0",
            "2026-11-17-22.04.9",
            "2026.11.17.1",
            "0.4.2",
            "dev",
        ] {
            let error = pick_version(Some(bad), || Err("clock read".into())).unwrap_err();
            assert!(!error.contains("clock read"), "{error}");
        }
        // Through `bundle` itself: the date is refused before any path or input is read.
        let dir = std::env::temp_dir().join(format!("botzin-bundles-date-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let error = bundle(&dir, &dir, Some("2026-2-31-0.0.0")).unwrap_err();
        assert!(error.contains("not a dated release version"), "{error}");
        fs::remove_dir_all(dir).unwrap();
    }

    /// T-486: every shop row has its own textured body and preview, its generation's sound bank and any assigned debris.
    #[test]
    #[ignore = "reads the shipped scripts and the converted pack under work/"]
    fn each_registered_bot_has_its_original_models_and_sounds() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let bundles = plan(&root).unwrap();
        let content: Value =
            serde_json::from_slice(&fs::read(root.join(crate::FIXTURE)).unwrap()).unwrap();
        let registry = content["bots"].as_object().unwrap();
        assert_eq!(
            registry.len(),
            11,
            "ten shipped rows and the Bot07 port extension"
        );
        assert_eq!(registry["Bot07Shape"]["shapePath"], "player/bot07/");
        for bot in registry.values() {
            let shape = bot["shapePath"].as_str().unwrap().trim_end_matches('/');
            let slug = shape.rsplit('/').next().unwrap();
            let bundle = &bundles[&format!("bots/{slug}")];
            let files = |role| {
                bundle
                    .files
                    .iter()
                    .filter_map(|(file, roles)| roles.contains(role).then_some(file.as_str()))
                    .collect::<Vec<_>>()
            };
            for (role, stem) in [("player", "player"), ("preview", "player_view")] {
                let expected = format!("data/shapes/{shape}/{stem}.ktx2.glb");
                assert_eq!(files(role), [expected.as_str()], "{slug}/{role}");
            }
            let sounds = files("audio");
            assert_eq!(sounds.len(), 10, "{slug}");
            let g2 = bot["generation"] == 2;
            assert!(sounds.contains(&if g2 {
                "data/sound/player/grg205.ogg"
            } else {
                "data/sound/player/gr5.ogg"
            }));
            assert_eq!(files("debris").len(), usize::from(g2));
            // The content pack's drone mounts and the bundle's drone roles name the same shapes, each slot once.
            let mounts = bot["droneMounts"].as_array().unwrap();
            assert_eq!(mounts.len(), 2, "{slug}: repair and shield slots");
            for mount in mounts {
                let shape = mount["shape"]
                    .as_str()
                    .unwrap()
                    .replace("~/", "")
                    .replace(".dts", ".ktx2.glb");
                let role = format!("drone_{}", mount["slot"]);
                let found: Vec<&str> = bundle
                    .files
                    .iter()
                    .filter_map(|(file, roles)| roles.contains(&role).then_some(file.as_str()))
                    .collect();
                assert_eq!(found, [shape.as_str()], "{slug}");
            }
        }
    }

    // spec: docs/specs/game/engine/asset-bundles.md#producing-bundles
    #[test]
    fn an_unchanged_bundle_points_at_the_older_version_and_a_changed_one_is_copied() {
        let dir = std::env::temp_dir().join(format!("botzin-bundles-reuse-{}", std::process::id()));
        let converted = dir.join("converted");
        let base = dir.join("cdn");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&base).unwrap();
        let mut bundles = BTreeMap::new();
        for name in REQUIRED {
            let path = format!("{}.ogg", name.replace('/', "_"));
            fs::create_dir_all(&converted).unwrap();
            fs::write(converted.join(&path), b"test").unwrap();
            add(&mut bundles, name, &path, "audio");
        }
        let (v1, v2, v3) = ("2026-11-17-22.4.9", "2026-11-18-9.0.0", "2026-11-18-9.0.1");
        let _ = write_version(&base, &converted, v1, &bundles).unwrap();
        // Every bundle is copied into the first version.
        assert!(
            base.join(v1)
                .join(REQUIRED[0])
                .join("manifest.json")
                .is_file()
        );
        let _ = write_version(&base, &converted, v2, &bundles).unwrap();
        let index: Value =
            serde_json::from_slice(&fs::read(base.join(v2).join("index.json")).unwrap()).unwrap();
        for name in REQUIRED {
            assert_eq!(
                index["bundles"][name],
                json!(format!("../{v1}/{name}/manifest.json")),
                "{name}"
            );
        }
        assert!(!base.join(v2).join(REQUIRED[0]).exists());
        // One changed bundle is written into the new version; the others still point at the first.
        fs::write(converted.join("maps_world_1.ogg"), b"other").unwrap();
        let _ = write_version(&base, &converted, v3, &bundles).unwrap();
        let index: Value =
            serde_json::from_slice(&fs::read(base.join(v3).join("index.json")).unwrap()).unwrap();
        assert_eq!(
            index["bundles"]["maps/world_1"],
            json!("maps/world_1/manifest.json")
        );
        assert!(base.join(v3).join("maps/world_1/manifest.json").is_file());
        assert_eq!(
            index["bundles"]["bots/bot01"],
            json!(format!("../{v1}/bots/bot01/manifest.json"))
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
