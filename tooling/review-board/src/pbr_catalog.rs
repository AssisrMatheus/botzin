//! The original owners of each reviewed texture: the converted model and glTF material slots that draw it, or, for a
//! texture no mesh draws, the original objects that name it and why the review has no mesh for it.
//!
//! Every binding is read from evidence at run time, never from a hand-written table:
//!
//! * **DTS shapes.** `tooling/dts-to-gltf` writes only the materials a shape draws and records the bitmap it resolved
//!   beside the shape in `extras.dts.texture` (`gltf.ts`, `writeMaterial`). An IFL slot is followed by its other frames
//!   as consecutive, undrawn materials (`gltf.ts`, "The GLB writes these material definitions consecutively"), so a
//!   frame binds to the drawn slot and names its own frame material.
//! * **DIF interiors.** `tooling/dif-to-gltf` names each material after the interior's material and embeds the bitmap
//!   found beside the DIF, then in each parent up to the nearest `interiors` folder (`files.rs`, `load_texture`); the
//!   embedded image's MIME type picks the extension. A lightmap page binds to the materials whose triangles sample its
//!   rectangle of the stacked atlas through `TEXCOORD_1`; the atlas is `Interior::lightmap_atlas` of the original `.dif`
//!   parsed with `botzin-dif` (`packages/dif/src/lightmap.rs`). Detail level 0 uses the converted GLB; every lower
//!   detail level that has a page under review is converted here with `dif_to_gltf::convert::convert` (the level moved
//!   first, since it converts detail 0) into `<cache>/dif-detail/…`, served as `@world/dif-detail/…`.
//! * **Everything else.** Literal `~/data/…` and `base/data/…` paths in the decompiled and patch scripts, the material
//!   lists of `.ter` files and the `.dml` lists the scripts name, resolved like `GBitmap` (a name without an extension
//!   tries `.jpg`, then `.png`, `.gif`, `.bmp`: stock `gTexManager.cc:74`, Botzin's strings `.jpg` and `.png` at file
//!   offsets `0x31f944` and `0x31f94c` of `work/t-183/botzin.patch.exe`; `docs/research/asset-formats.md`, `detail1`).
//!
//! UI sources (under `client/ui/`) and GUI-only bitmaps (the mission previews the mission and server lists show, role
//! `menu-image`) are `null`. The record of every other source:
//!
//! ```json
//! {
//!   "kind": "dts-material | dif-material | dif-lightmap | <role> | null-material | unreferenced | unknown",
//!   "roles": ["particle", ...],
//!   "models": [{
//!     "path": "data/shapes/player/bot01/player.glb | @world/dif-detail/data/interiors/…/bda-detail-01.glb",
//!     "materials": [0],
//!     "names": ["player"],
//!     "slot": "baseColor | lightMap",
//!     "uv": 0,
//!     "triangles": 1234,
//!     "ifl": {"file": "wall.ifl", "frame": 3, "frameMaterial": 3},
//!     "lightmap": {"detail": 0, "page": 1, "atlas": [256, 384], "rect": [0, 256, 128, 128]}
//!   }],
//!   "references": [{"file": "scripts/decompiled/...", "line": 35, "class": "ParticleData", "object": "...",
//!                   "field": "textureName", "via": "data/skies/sky_day.dml", "entry": 4}],
//!   "notes": ["..."],
//!   "reason": "why no mesh binds it (only when models is empty)"
//! }
//! ```
//!
//! `models` lists every converted owner (shape variants such as `player_view.glb` and debris included), the largest
//! drawn area first; `*.ktx2.glb` twins and the stale top-level `interiors/` copy are skipped. `materials` are numeric
//! glTF material indices drawn by primitives; `ifl` and `lightmap` appear only where they apply.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::error::Error;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_dif::{Atlas, Interior, InteriorResource};
use dif_to_gltf::convert::convert;
use dif_to_gltf::files::load_texture;
use serde_json::{Map, Value, json};

/// The error type the review routes share.
type Failure = Box<dyn Error + Send + Sync>;

/// Extensions `GBitmap` tries for a name without one, in order (see the module notes).
const ENGINE_EXTENSIONS: [&str; 4] = ["jpg", "png", "gif", "bmp"];
/// Every extension the converters embed (`dif-to-gltf/src/files.rs`, `dts-to-gltf/src/textures.ts`).
const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "bmp", "gif", "tga"];
/// `CloudMaterialOffset` (stock `sky.h:176`, `apps/game/src/render-kit/stack/sky-cloud-rules.ts`): `.dml` entries
/// before the first cloud layer are the sky box.
const CLOUD_MATERIAL_OFFSET: usize = 7;
/// `MAX_NUM_LAYERS` (stock `sky.h`): the cloud layers a `.dml` can hold.
const MAX_CLOUD_LAYERS: usize = 3;
/// Engine-named lighting bitmaps: `(path without extension, file offset of the string in botzin.patch.exe)`. Stock
/// `Interior` loads the same three as `mWhite`, `mWhiteRGB` and `mLightFalloff` (`interior.cc:398-400`).
const ENGINE_TEXTURES: [(&str, &str); 3] = [
    ("data/lighting/whiteAlpha255", "0x33af3c"),
    ("data/lighting/whiteNoAlpha", "0x33af14"),
    ("data/lighting/lightFalloffMono", "0x33aee8"),
];
/// The patched binary the engine strings are cited from, relative to the repository.
const ENGINE_BINARY: &str = "work/t-183/botzin.patch.exe";
/// Roles of textures no mesh owns, in the order that picks `kind`, each with why the review has no mesh for it.
const ROLES: [(&str, &str); 16] = [
    (
        "terrain-material",
        "a terrain material: the mission's .ter lists it and the terrain renderer blends it over the heightfield; no converted mesh draws it",
    ),
    (
        "terrain-detail",
        "the TerrainBlock detailTexture, tiled over the terrain near the camera; no converted mesh draws it",
    ),
    (
        "sky-box",
        "a Sky box face: a .dml entry before CloudMaterialOffset 7, drawn on the generated sky box; no converted mesh",
    ),
    (
        "cloud-layer",
        "a Sky cloud layer: a .dml entry from CloudMaterialOffset 7 on, drawn on the generated cloud grid; no converted mesh",
    ),
    (
        "water",
        "a WaterBlock surface, shore, environment or specular-mask texture on the generated water grid; no converted mesh",
    ),
    (
        "precipitation",
        "a PrecipitationData drop sprite (camera-facing quads); no mesh",
    ),
    (
        "splash",
        "a splash sprite (PrecipitationData or SplashData); no mesh",
    ),
    (
        "lightning",
        "a LightningData strike texture from its .dml, drawn on generated bolt strips; no mesh",
    ),
    ("particle", "a ParticleData billboard; no mesh"),
    (
        "decal",
        "a DecalData decal projected onto the ground; no mesh",
    ),
    ("foliage", "an fxFoliageReplicator billboard; no mesh"),
    ("lens-flare", "an fxSunLight flare bitmap; no mesh"),
    ("mission-area", "the MissionArea boundary texture; no mesh"),
    (
        "engine-lighting",
        "a lighting helper the engine loads by name (blank or falloff texture), never sampled as a surface",
    ),
    (
        "menu-image",
        "a GUI bitmap (mission list or server list), not drawn in the 3D world",
    ),
    ("script-texture", "named by a script object; no mesh"),
];

/// One converted model drawing a source texture.
#[derive(Debug, Default)]
struct Owner {
    /// Drawn glTF material indices.
    materials: BTreeSet<usize>,
    /// Their names, parallel to the sorted indices.
    names: BTreeMap<usize, String>,
    /// Triangles drawn with those materials.
    triangles: u64,
    /// Further fields (`ifl`, `lightmap`).
    extra: Map<String, Value>,
}

/// What is known about one source.
#[derive(Debug, Default)]
struct Entry {
    /// Converted owners keyed by `(model path, slot, IFL frame)`.
    owners: BTreeMap<(String, &'static str, Option<usize>), Owner>,
    /// Which converter the owners come from (`dts-material`, `dif-material`, `dif-lightmap`).
    mesh_kind: Option<&'static str>,
    /// Non-mesh roles.
    roles: BTreeSet<&'static str>,
    /// Original references (scripts, `.ter`, `.dml`, engine strings).
    references: Vec<Value>,
    /// Supporting observations.
    notes: Vec<String>,
    /// Overrides the role's reason.
    reason: Option<String>,
    /// Overrides `kind` when nothing else applies.
    kind: Option<&'static str>,
}

/// The source list, indexed by lower-case `data/...` path.
struct Sources<'a> {
    /// The sources as given.
    list: &'a [&'a str],
    /// Lower-case `data/…` path of each data source to its index.
    by_file: HashMap<String, usize>,
}

impl<'a> Sources<'a> {
    /// Indexes the `game/base/data/…` sources.
    fn new(list: &'a [&'a str]) -> Self {
        let mut by_file = HashMap::new();
        for (index, source) in list.iter().enumerate() {
            if let Some(path) = data_path(source) {
                let _ = by_file.entry(path.to_ascii_lowercase()).or_insert(index);
            }
        }
        Self { list, by_file }
    }

    /// The source `name` in lower-case directory `dir` names: the file itself when it carries one of `extensions`,
    /// else the first of `name.<ext>` in `extensions` order.
    fn resolve(&self, dir: &str, name: &str, extensions: &[&str]) -> Option<usize> {
        let base = join(dir, &name.to_ascii_lowercase());
        if extension(&base).is_some_and(|ext| IMAGE_EXTENSIONS.contains(&ext))
            && let Some(&index) = self.by_file.get(&base)
        {
            return Some(index);
        }
        extensions
            .iter()
            .find_map(|ext| self.by_file.get(&format!("{base}.{ext}")).copied())
    }
}

/// Builds one record per source, in order: `null` for UI, an owner record for everything else.
///
/// `converted` is the converted-asset root (`work/converted`); `originals` is the original inventory the sources are
/// relative to (`originals/`, holding `game/base` and `scripts/`); `cache` receives the converted lower detail levels
/// of interiors (`@world/…` model paths are relative to it). When `originals/game/base/data` is missing, DTS and DIF
/// material bindings still resolve and everything else carries a reason.
///
/// # Errors
///
/// When `converted` cannot be listed, a converted model is not a readable GLB, an original `.dif` does not parse or
/// convert, an original script, `.ter` or `.ifl` cannot be read, or the cache cannot be written.
pub(super) fn catalog(
    sources: &[&str],
    converted: &Path,
    originals: &Path,
    cache: &Path,
) -> Result<Vec<Value>, Failure> {
    let index = Sources::new(sources);
    let mut entries: Vec<Entry> = sources.iter().map(|_| Entry::default()).collect();
    let originals = originals
        .join("game/base/data")
        .is_dir()
        .then_some(originals);
    let difs = interiors(originals)?;

    let mut models = Vec::new();
    glb_files(&converted.join("data"), &mut models)?;
    models.sort();
    for path in &models {
        bind_model(converted, path, &difs, &index, &mut entries)?;
    }
    if let Some(root) = originals {
        for (key, dif) in &difs {
            for level in 1..dif.resource.detail_levels.len() {
                let prefix = format!("{key}/detail-{level:02}-");
                if index.by_file.keys().any(|path| path.starts_with(&prefix)) {
                    bind_detail_level(dif, key, level, root, cache, &index, &mut entries)?;
                }
            }
        }
        scan_references(root, &index, &mut entries)?;
        note_ifl_frames(root, &index, &mut entries)?;
    }
    for (source, entry) in sources.iter().zip(&mut entries) {
        classify_leftover(source, entry, originals.is_some());
    }
    Ok(sources
        .iter()
        .zip(entries)
        .map(|(source, entry)| record(source, entry))
        .collect())
}

/// The `data/…` part of a `game/base/data/…` source.
fn data_path(source: &str) -> Option<&str> {
    source
        .strip_prefix("game/base/")
        .filter(|rest| rest.starts_with("data/"))
}

/// Whether a source is a GUI bitmap the review leaves out.
fn is_ui(source: &str) -> bool {
    source.contains("/client/ui/")
}

/// `dir/name` with `/`, or `name` at the root.
fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_owned()
    } else {
        format!("{dir}/{name}")
    }
}

/// The lower-case extension of the last path segment.
fn extension(path: &str) -> Option<&str> {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.rsplit_once('.').map(|(_, ext)| ext)
}

/// The directory part of a `/` path (empty at the root).
fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

/// Collects every `.glb` under `dir` except the KTX2 twins.
fn glb_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), Failure> {
    for item in fs::read_dir(dir)? {
        let path = item?.path();
        if path.is_dir() {
            glb_files(&path, out)?;
        } else if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("glb"))
            && !path
                .file_stem()
                .map(Path::new)
                .and_then(Path::extension)
                .is_some_and(|e| e.eq_ignore_ascii_case("ktx2"))
        {
            out.push(path);
        }
    }
    Ok(())
}

/// A parsed GLB: its JSON and binary chunk.
struct Glb {
    /// The JSON chunk.
    json: Value,
    /// The binary chunk (empty when absent).
    bin: Vec<u8>,
}

/// Reads a little-endian `u32` at `at`.
fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        bytes.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

/// Parses a binary glTF container.
fn parse_glb(bytes: &[u8]) -> Result<Glb, Failure> {
    if bytes.get(..4) != Some(b"glTF".as_slice()) {
        return Err("not a GLB".into());
    }
    let length = usize::try_from(u32_at(bytes, 12).ok_or("truncated GLB header")?)?;
    if u32_at(bytes, 16) != Some(0x4E4F_534A) {
        return Err("first GLB chunk is not JSON".into());
    }
    let end = 20_usize.checked_add(length).ok_or("GLB chunk overflow")?;
    let json = serde_json::from_slice(bytes.get(20..end).ok_or("truncated GLB JSON")?)?;
    let bin_start = end.checked_add(8).ok_or("GLB chunk overflow")?;
    let bin = match (u32_at(bytes, end), u32_at(bytes, end.saturating_add(4))) {
        (Some(size), Some(0x004E_4942)) => {
            let bin_end = bin_start
                .checked_add(usize::try_from(size)?)
                .ok_or("GLB chunk overflow")?;
            bytes
                .get(bin_start..bin_end)
                .ok_or("truncated GLB binary chunk")?
                .to_vec()
        }
        _ => Vec::new(),
    };
    Ok(Glb { json, bin })
}

/// The `/` path of `path` below `root`.
fn relative(root: &Path, path: &Path) -> Result<String, Failure> {
    let rest = path.strip_prefix(root)?;
    let parts: Option<Vec<&str>> = rest.components().map(|c| c.as_os_str().to_str()).collect();
    Ok(parts.ok_or("non UTF-8 model path")?.join("/"))
}

/// Triangles drawn per material index.
fn triangles_per_material(json: &Value) -> BTreeMap<usize, u64> {
    let mut out = BTreeMap::new();
    let accessors = json.get("accessors").and_then(Value::as_array);
    for mesh in json
        .get("meshes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        for primitive in mesh
            .get("primitives")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(material) = primitive.get("material").and_then(as_index) else {
                continue;
            };
            let accessor = primitive
                .get("indices")
                .or_else(|| primitive.pointer("/attributes/POSITION"))
                .and_then(as_index)
                .and_then(|i| accessors?.get(i));
            let count = accessor
                .and_then(|a| a.get("count"))
                .and_then(Value::as_u64)
                .unwrap_or(0);
            *out.entry(material).or_insert(0) += count / 3;
        }
    }
    out
}

/// A JSON number as an index.
fn as_index(value: &Value) -> Option<usize> {
    usize::try_from(value.as_u64()?).ok()
}

/// One original interior, parsed once.
struct Dif {
    /// Path below `originals/game/base` in its on-disk case (`data/interiors/…/x.dif`).
    rel: String,
    /// The parsed resource.
    resource: InteriorResource,
}

/// Parses every `.dif` under `originals/game/base/data`, keyed by lower-case `data/…` path.
fn interiors(originals: Option<&Path>) -> Result<BTreeMap<String, Dif>, Failure> {
    let mut out = BTreeMap::new();
    let Some(root) = originals else {
        return Ok(out);
    };
    let base = root.join("game/base");
    let mut files = Vec::new();
    files_with(&base.join("data"), &["dif"], &mut files)?;
    for file in files {
        let rel = relative(&base, &file)?;
        let resource =
            InteriorResource::parse(&fs::read(&file)?).map_err(|e| format!("{rel}: {e}"))?;
        let _ = out.insert(rel.to_ascii_lowercase(), Dif { rel, resource });
    }
    Ok(out)
}

/// Binds one converted model: its materials, then, for an interior, its detail-0 lightmap pages.
fn bind_model(
    converted: &Path,
    path: &Path,
    difs: &BTreeMap<String, Dif>,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) -> Result<(), Failure> {
    let rel = relative(converted, path)?;
    let glb = parse_glb(&fs::read(path)?).map_err(|e| format!("{rel}: {e}"))?;
    let dir = parent(&rel).to_ascii_lowercase();
    bind_materials(&rel, &dir, &glb, sources, entries);
    if glb
        .json
        .pointer("/meshes/0/extras/botzin/lightmaps")
        .is_some()
    {
        let key = format!(
            "{}.dif",
            rel.strip_suffix(".glb")
                .unwrap_or(&rel)
                .to_ascii_lowercase()
        );
        let interior = difs
            .get(&key)
            .and_then(|dif| dif.resource.detail_levels.first());
        bind_pages(&rel, &glb, &key, 0, interior, sources, entries);
    }
    Ok(())
}

/// Binds the drawn materials of a model to the sources they draw (`dir`: the original folder of the shape or DIF).
fn bind_materials(model: &str, dir: &str, glb: &Glb, sources: &Sources<'_>, entries: &mut [Entry]) {
    let materials = glb
        .json
        .get("materials")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let triangles = triangles_per_material(&glb.json);
    let mut frames_of_slots = BTreeSet::new();
    let bind = |entries: &mut [Entry],
                source: usize,
                kind: &'static str,
                slot: usize,
                frame: Option<(usize, usize, &str)>| {
        let Some(entry) = entries.get_mut(source) else {
            return;
        };
        let name = materials
            .get(slot)
            .and_then(|m| m.get("name"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let owner = entry
            .owners
            .entry((model.to_owned(), "baseColor", frame.map(|(k, _, _)| k)))
            .or_default();
        if kind == "dts-material" {
            let index = frame.map_or(slot, |(_, index, _)| index);
            let unlit = materials
                .get(index)
                .and_then(|m| m.pointer("/extensions/KHR_materials_unlit"))
                .is_some();
            let all_unlit = owner.extra.get("unlit").is_none_or(|value| value == true) && unlit;
            let _ = owner.extra.insert("unlit".into(), json!(all_unlit));
        }
        if owner.materials.insert(slot) {
            owner.triangles += triangles.get(&slot).copied().unwrap_or(0);
        }
        let _ = owner.names.insert(slot, name.to_owned());
        if let Some((frame, material, file)) = frame {
            let _ = owner.extra.insert(
                "ifl".into(),
                json!({"file": file, "frame": frame, "frameMaterial": material}),
            );
        }
        let _ = entry.mesh_kind.get_or_insert(kind);
    };
    for (slot, material) in materials.iter().enumerate() {
        // IFL frames after the first are undrawn definitions; materials no primitive uses own nothing.
        if frames_of_slots.contains(&slot) || !triangles.contains_key(&slot) {
            continue;
        }
        if let Some(dts) = material.pointer("/extras/dts") {
            let Some(texture) = dts.get("texture").and_then(Value::as_str) else {
                continue;
            };
            if let Some(ifl) = dts.get("ifl").and_then(Value::as_str) {
                let frames = dts
                    .get("iflOffTimes")
                    .and_then(Value::as_array)
                    .map_or(1, Vec::len);
                for frame in 0..frames {
                    let material_index = slot + frame;
                    let _ = frames_of_slots.insert(material_index);
                    let frame_texture = materials
                        .get(material_index)
                        .and_then(|m| m.pointer("/extras/dts/texture"))
                        .and_then(Value::as_str);
                    if let Some(source) = frame_texture.and_then(|t| sources.resolve(dir, t, &[])) {
                        bind(
                            entries,
                            source,
                            "dts-material",
                            slot,
                            Some((frame, material_index, ifl)),
                        );
                    }
                }
            } else if let Some(source) = sources.resolve(dir, texture, &[]) {
                bind(entries, source, "dts-material", slot, None);
            }
        } else if let Some(name) = material.get("name").and_then(Value::as_str) {
            // dif-to-gltf embeds the bitmap found beside the DIF, then in each parent up to the nearest `interiors`
            // folder (`main.rs`, `texture_stop`); the embedded MIME type picks the extension.
            let extensions: &[&str] = match image_mime(&glb.json, material) {
                Some("image/png") => &["png"],
                Some("image/jpeg") => &["jpg", "jpeg"],
                _ => continue,
            };
            let mut search = dir;
            loop {
                if let Some(source) = sources.resolve(search, name, extensions) {
                    bind(entries, source, "dif-material", slot, None);
                    break;
                }
                if search.is_empty() || search.rsplit('/').next() == Some("interiors") {
                    break;
                }
                search = parent(search);
            }
        }
    }
}

/// The MIME type of a material's base-colour image.
fn image_mime<'j>(json: &'j Value, material: &Value) -> Option<&'j str> {
    let texture = material
        .pointer("/pbrMetallicRoughness/baseColorTexture/index")
        .and_then(as_index)?;
    let texture = json.get("textures")?.get(texture)?;
    let image = texture
        .get("source")
        .or_else(|| texture.pointer("/extensions/EXT_texture_webp/source"))
        .and_then(as_index)?;
    json.get("images")?.get(image)?.get("mimeType")?.as_str()
}

/// Binds the lightmap pages of detail `level` (`interior`) to the materials of `model` that sample them.
fn bind_pages(
    model: &str,
    glb: &Glb,
    dif_key: &str,
    level: usize,
    interior: Option<&Interior>,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) {
    let prefix = format!("{dif_key}/detail-{level:02}-lightmap-");
    let wanted: Vec<(usize, usize)> = sources
        .by_file
        .iter()
        .filter_map(|(path, &index)| {
            let page = path.strip_prefix(&prefix)?.strip_suffix(".png")?;
            Some((page.parse().ok()?, index))
        })
        .collect();
    if wanted.is_empty() {
        return;
    }
    let result = page_layout(glb, interior);
    let triangles = triangles_per_material(&glb.json);
    for (page, source) in wanted {
        let Some(entry) = entries.get_mut(source) else {
            continue;
        };
        let _ = entry.mesh_kind.get_or_insert("dif-lightmap");
        let (atlas, per_page) = match &result {
            Ok(layout) => layout,
            Err(reason) => {
                entry.reason = Some(format!("lightmap page {page} of {model}: {reason}"));
                continue;
            }
        };
        let Some(materials) = per_page.get(page).filter(|m| !m.is_empty()) else {
            entry.notes.push(format!(
                "no triangle of {model} samples lightmap page {page}"
            ));
            continue;
        };
        let rect = atlas.pages.get(page).map(|r| [r.x, r.y, r.width, r.height]);
        let owner = entry
            .owners
            .entry((model.to_owned(), "lightMap", None))
            .or_default();
        for &material in materials {
            if owner.materials.insert(material) {
                owner.triangles += triangles.get(&material).copied().unwrap_or(0);
            }
            let name = glb
                .json
                .pointer(&format!("/materials/{material}/name"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let _ = owner.names.insert(material, name.to_owned());
        }
        let _ = owner.extra.insert(
            "lightmap".into(),
            json!({"detail": level, "page": page, "atlas": [atlas.width, atlas.height], "rect": rect}),
        );
    }
}

/// The atlas of an interior's pages (`packages/dif/src/lightmap.rs`) and the materials sampling each page.
type PageLayout = (Atlas, Vec<BTreeSet<usize>>);

/// Lays out the pages of `interior` and assigns each GLB triangle to the page its lightmap centroid lies in.
fn page_layout(glb: &Glb, interior: Option<&Interior>) -> Result<PageLayout, String> {
    let interior = interior.ok_or("the original DIF or its detail level was not found")?;
    let atlas = interior
        .lightmap_atlas()
        .map_err(|e| e.to_string())?
        .ok_or("the detail level has no lightmap pages")?;
    let declared = glb
        .json
        .pointer("/meshes/0/extras/botzin/lightmaps/atlas")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_u64).collect::<Vec<_>>());
    if declared != Some(vec![u64::from(atlas.width), u64::from(atlas.height)]) {
        return Err(format!(
            "the GLB atlas {declared:?} differs from the DIF's {} x {}",
            atlas.width, atlas.height
        ));
    }
    let rects: Vec<[u32; 4]> = atlas
        .pages
        .iter()
        .map(|r| [r.x, r.y, r.width, r.height])
        .collect();
    let per_page = page_materials(glb, &rects, atlas.height)
        .ok_or_else(|| "TEXCOORD_1 or the indices are not readable".to_owned())?;
    Ok((atlas, per_page))
}

/// Converts detail `level` of a DIF with `dif-to-gltf` (the level moved first, as `convert` reads detail 0) into
/// `cache/dif-detail/…`, and binds its materials and lightmap pages as an `@world/…` model.
fn bind_detail_level(
    dif: &Dif,
    key: &str,
    level: usize,
    originals: &Path,
    cache: &Path,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) -> Result<(), Failure> {
    let mut resource = dif.resource.clone();
    if level >= resource.detail_levels.len() {
        return Ok(());
    }
    let chosen = resource.detail_levels.remove(level);
    resource.detail_levels.insert(0, chosen);
    let dif_path = originals.join("game/base").join(&dif.rel);
    let dif_dir = dif_path.parent().unwrap_or(originals);
    let stop = dif_path
        .ancestors()
        .find(|a| {
            a.file_name()
                .is_some_and(|n| n.eq_ignore_ascii_case("interiors"))
        })
        .unwrap_or(dif_dir);
    let stem = dif.rel.strip_suffix(".dif").unwrap_or(&dif.rel);
    let name = stem.rsplit('/').next().unwrap_or(stem);
    let finder = |material: &str| load_texture(dif_dir, stop, material);
    let done = convert(&resource, name, &finder).map_err(|e| format!("{}: {e}", dif.rel))?;
    let file = format!("dif-detail/{stem}-detail-{level:02}.glb");
    let target = cache.join(&file);
    if fs::read(&target).ok().as_deref() != Some(done.glb.as_slice()) {
        if let Some(folder) = target.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::write(&target, &done.glb)?;
    }
    let glb = parse_glb(&done.glb).map_err(|e| format!("{file}: {e}"))?;
    let model = format!("@world/{file}");
    bind_materials(
        &model,
        &parent(&dif.rel).to_ascii_lowercase(),
        &glb,
        sources,
        entries,
    );
    bind_pages(
        &model,
        &glb,
        key,
        level,
        dif.resource.detail_levels.get(level),
        sources,
        entries,
    );
    Ok(())
}

/// The first offset of `needle` in `haystack`.
fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// For each page rectangle `[x, y, width, height]` of an atlas `height` texels tall, the materials with a triangle whose
/// lightmap centroid lies in its rows (pages stack top to bottom, so the row alone picks the page).
fn page_materials(glb: &Glb, rects: &[[u32; 4]], height: u32) -> Option<Vec<BTreeSet<usize>>> {
    let height = f64::from(height);
    let mut out = vec![BTreeSet::new(); rects.len()];
    for mesh in glb.json.get("meshes")?.as_array()? {
        for primitive in mesh.get("primitives")?.as_array()? {
            let Some(material) = primitive.get("material").and_then(as_index) else {
                continue;
            };
            let Some(uv) = primitive
                .pointer("/attributes/TEXCOORD_1")
                .and_then(as_index)
            else {
                continue;
            };
            let vs = read_v(glb, uv)?;
            let indices = match primitive.get("indices").and_then(as_index) {
                Some(accessor) => read_indices(glb, accessor)?,
                None => (0..u32::try_from(vs.len()).ok()?).collect(),
            };
            for triangle in indices.as_chunks::<3>().0 {
                let mut sum = 0.0_f64;
                for &vertex in triangle {
                    sum += f64::from(*vs.get(usize::try_from(vertex).ok()?)?);
                }
                let texel = sum / 3.0 * height;
                let page = rects.iter().position(|&[_, y, _, h]| {
                    texel >= f64::from(y) && texel < f64::from(y) + f64::from(h)
                });
                if let Some(set) = page.and_then(|p| out.get_mut(p)) {
                    let _ = set.insert(material);
                }
            }
        }
    }
    Some(out)
}

/// The bytes and stride of a float or integer accessor, checked against its buffer view.
fn accessor_bytes(glb: &Glb, accessor: usize, element: usize) -> Option<(&[u8], usize, usize)> {
    let a = glb.json.get("accessors")?.get(accessor)?;
    let count = as_index(a.get("count")?)?;
    let view = glb
        .json
        .get("bufferViews")?
        .get(as_index(a.get("bufferView")?)?)?;
    let offset = |v: &Value| v.get("byteOffset").map_or(Some(0), as_index);
    let start = offset(view)?.checked_add(offset(a)?)?;
    let stride = view.get("byteStride").and_then(as_index).unwrap_or(element);
    let end = start.checked_add(
        stride
            .checked_mul(count.checked_sub(1)?)?
            .checked_add(element)?,
    )?;
    Some((glb.bin.get(start..end)?, stride, count))
}

/// The `v` (second) components of a `VEC2` float accessor.
fn read_v(glb: &Glb, accessor: usize) -> Option<Vec<f32>> {
    let a = glb.json.get("accessors")?.get(accessor)?;
    if a.get("componentType")?.as_u64()? != 5126 || a.get("type")?.as_str()? != "VEC2" {
        return None;
    }
    let (bytes, stride, count) = accessor_bytes(glb, accessor, 8)?;
    (0..count)
        .map(|i| {
            let at = i.checked_mul(stride)?.checked_add(4)?;
            Some(f32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
        })
        .collect()
}

/// The values of a scalar index accessor.
fn read_indices(glb: &Glb, accessor: usize) -> Option<Vec<u32>> {
    let a = glb.json.get("accessors")?.get(accessor)?;
    let size = match a.get("componentType")?.as_u64()? {
        5121 => 1,
        5123 => 2,
        5125 => 4,
        _ => return None,
    };
    let (bytes, stride, count) = accessor_bytes(glb, accessor, size)?;
    (0..count)
        .map(|i| {
            let at = i.checked_mul(stride)?;
            Some(match *bytes.get(at..at.checked_add(size)?)? {
                [byte] => u32::from(byte),
                [low, high] => u32::from(u16::from_le_bytes([low, high])),
                [b0, b1, b2, b3] => u32::from_le_bytes([b0, b1, b2, b3]),
                _ => return None,
            })
        })
        .collect()
}

/// A literal data path named by an original file.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Reference {
    /// File relative to the originals folder.
    file: String,
    /// One-based line, for text files.
    line: Option<usize>,
    /// Class of the enclosing `datablock` or `new` object.
    class: Option<String>,
    /// Name of that object.
    object: Option<String>,
    /// Field assigned on the line.
    field: Option<String>,
    /// The `data/…` path as written (original case).
    target: String,
}

/// A string literal appended to a variable to build a bitmap name (`%x @ "_sl.png"`).
#[derive(Debug, Clone, PartialEq, Eq)]
struct Suffix {
    /// File relative to the originals folder.
    file: String,
    /// One-based line.
    line: usize,
    /// Field or variable assigned on the line.
    field: Option<String>,
    /// The literal, lower case.
    literal: String,
}

/// Collects files under `dir` whose lower-case extension is one of `extensions`.
fn files_with(dir: &Path, extensions: &[&str], out: &mut Vec<PathBuf>) -> Result<(), Failure> {
    for item in fs::read_dir(dir)? {
        let path = item?.path();
        if path.is_dir() {
            files_with(&path, extensions, out)?;
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| extensions.contains(&e.to_ascii_lowercase().as_str()))
        {
            out.push(path);
        }
    }
    Ok(())
}

/// The class and object name of a `datablock Class(Name)` or `new Class(Name)` line.
fn object_header(line: &str) -> Option<(String, String)> {
    let trimmed = line.trim_start();
    let rest = trimmed
        .strip_prefix("datablock ")
        .or_else(|| trimmed.strip_prefix("new "))?;
    let (class, rest) = rest.split_once('(')?;
    let (name, _) = rest.split_once(')')?;
    let class = class.trim();
    if class.is_empty() || !class.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return None;
    }
    let name = name.split(':').next().unwrap_or_default().trim();
    Some((class.to_owned(), name.to_owned()))
}

/// The field or variable a line assigns (`textureName`, `cloudText[0]`, `%bmpFile`).
fn assigned_field(line: &str) -> Option<String> {
    let (left, right) = line.split_once('=')?;
    if right.starts_with('=') {
        return None;
    }
    let left = left.trim();
    let ok = !left.is_empty()
        && left
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_%$:[]\" ".contains(c));
    ok.then(|| left.to_owned())
}

/// Whether a byte may be part of a data path.
const fn path_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'/' | b'-')
}

/// Every `~/data/…` or `base/data/…` path in `bytes`, as `data/…` in the original case.
fn data_paths(bytes: &[u8]) -> Vec<String> {
    let lower = bytes.to_ascii_lowercase();
    let mut out = Vec::new();
    for marker in [b"~/data/".as_slice(), b"base/data/".as_slice()] {
        let mut at = 0;
        while let Some(found) = lower.get(at..).and_then(|rest| find(rest, marker)) {
            let start = at + found;
            at = start + marker.len();
            let boundary = start
                .checked_sub(1)
                .and_then(|i| bytes.get(i))
                .is_none_or(|&b| !(b.is_ascii_alphanumeric() || b == b'_'));
            if !boundary {
                continue;
            }
            let path_start = start + marker.len() - b"data/".len();
            let path: Vec<u8> = bytes
                .get(path_start..)
                .unwrap_or_default()
                .iter()
                .copied()
                .take_while(|&b| path_byte(b))
                .collect();
            let path = String::from_utf8_lossy(&path)
                .trim_end_matches(['.', '/'])
                .to_owned();
            if path.len() > "data/".len() {
                out.push(path);
            }
        }
    }
    out
}

/// The references and bitmap-name suffixes of one script.
fn script_references(
    file: &str,
    text: &str,
    refs: &mut Vec<Reference>,
    suffixes: &mut Vec<Suffix>,
) {
    let mut stack: Vec<Option<(String, String)>> = Vec::new();
    let mut pending: Option<(String, String)> = None;
    for (number, line) in text.lines().enumerate() {
        if let Some(header) = object_header(line) {
            pending = Some(header);
        }
        let context = stack
            .iter()
            .rev()
            .find_map(Clone::clone)
            .or_else(|| pending.clone());
        let field = assigned_field(line);
        for target in data_paths(line.as_bytes()) {
            refs.push(Reference {
                file: file.to_owned(),
                line: Some(number + 1),
                class: context.as_ref().map(|(c, _)| c.clone()),
                object: context.as_ref().map(|(_, o)| o.clone()),
                field: field.clone(),
                target,
            });
        }
        // Odd segments of a quote split are string literals; one appended with `@` is a suffix.
        let segments: Vec<&str> = line.split('"').collect();
        for (index, literal) in segments.iter().enumerate().skip(1).step_by(2) {
            let appended = index
                .checked_sub(1)
                .and_then(|i| segments.get(i))
                .is_some_and(|before| before.trim_end().ends_with('@'));
            let lower = literal.to_ascii_lowercase();
            if appended
                && lower.starts_with('_')
                && extension(&lower).is_some_and(|e| IMAGE_EXTENSIONS.contains(&e))
            {
                suffixes.push(Suffix {
                    file: file.to_owned(),
                    line: number + 1,
                    field: field.clone(),
                    literal: lower,
                });
            }
        }
        for c in line.chars() {
            if c == '{' {
                stack.push(pending.take());
            } else if c == '}' {
                let _ = stack.pop();
            }
        }
    }
}

/// Resolves `rel` (a `/` path) below `root` case-insensitively, as the Windows original does.
fn find_ci(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut path = root.to_path_buf();
    for part in rel.split('/').filter(|p| !p.is_empty()) {
        let direct = path.join(part);
        if direct.exists() {
            path = direct;
            continue;
        }
        let found = fs::read_dir(&path)
            .ok()?
            .filter_map(Result::ok)
            .find(|item| {
                item.file_name()
                    .to_str()
                    .is_some_and(|n| n.eq_ignore_ascii_case(part))
            })?;
        path = found.path();
    }
    Some(path)
}

/// The non-mesh role of a texture named by `field` of a `class` object.
fn role_of(class: Option<&str>, field: Option<&str>) -> &'static str {
    let class = class.unwrap_or_default().to_ascii_lowercase();
    let field = field.unwrap_or_default().to_ascii_lowercase();
    match class.as_str() {
        "particledata" => "particle",
        "decaldata" => "decal",
        "splashdata" => "splash",
        "precipitationdata" if field.starts_with("splash") => "splash",
        "precipitationdata" => "precipitation",
        "lightningdata" => "lightning",
        "waterblock" => "water",
        "terrainblock" if field == "materials" => "terrain-material",
        "terrainblock" => "terrain-detail",
        "fxsunlight" => "lens-flare",
        "fxfoliagereplicator" => "foliage",
        "missionarea" => "mission-area",
        _ if field == "bitmap" => "menu-image",
        _ => "script-texture",
    }
}

/// Records a role and its evidence on a source.
fn add_role(entry: &mut Entry, role: &'static str, reference: Value) {
    let _ = entry.roles.insert(role);
    if !entry.references.contains(&reference) {
        entry.references.push(reference);
    }
}

/// The JSON form of a reference with its role.
fn reference_json(reference: &Reference, role: &str) -> Value {
    let mut map = Map::new();
    let _ = map.insert("file".into(), json!(reference.file));
    if let Some(line) = reference.line {
        let _ = map.insert("line".into(), json!(line));
    }
    for (key, field) in [
        ("class", &reference.class),
        ("object", &reference.object),
        ("field", &reference.field),
    ] {
        if let Some(field) = field {
            let _ = map.insert(key.into(), json!(field));
        }
    }
    let _ = map.insert("string".into(), json!(reference.target));
    let _ = map.insert("role".into(), json!(role));
    Value::Object(map)
}

/// Applies one reference: an image, a bare name resolved in `GBitmap` order, or a `.dml` list.
fn apply_reference(
    root: &Path,
    reference: &Reference,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) {
    let lower = reference.target.to_ascii_lowercase();
    let dir = parent(&lower);
    let name = lower.rsplit('/').next().unwrap_or_default();
    let role = role_of(reference.class.as_deref(), reference.field.as_deref());
    match extension(&lower) {
        Some("dml") => apply_dml(root, reference, &lower, sources, entries),
        Some(ext) if IMAGE_EXTENSIONS.contains(&ext) => {
            if let Some(entry) = sources
                .resolve(dir, name, &[])
                .and_then(|s| entries.get_mut(s))
            {
                add_role(entry, role, reference_json(reference, role));
            }
        }
        Some(_) => {}
        None => {
            let Some(found) = sources.resolve(dir, name, &ENGINE_EXTENSIONS) else {
                return;
            };
            if let Some(entry) = entries.get_mut(found) {
                add_role(entry, role, reference_json(reference, role));
            }
            // Same-named files later in the extension order are never loaded through this name.
            let winner = sources.list.get(found).copied().unwrap_or_default();
            for ext in IMAGE_EXTENSIONS {
                let Some(&other) = sources.by_file.get(&format!("{lower}.{ext}")) else {
                    continue;
                };
                let Some(entry) = entries.get_mut(other).filter(|_| other != found) else {
                    continue;
                };
                let note = format!(
                    "shadowed: {}:{} names `{}` without an extension, which resolves to {winner} first (GBitmap tries .jpg, .png, .gif, .bmp)",
                    reference.file,
                    reference.line.unwrap_or_default(),
                    reference.target
                );
                if !entry.notes.contains(&note) {
                    entry.notes.push(note);
                }
            }
        }
    }
}

/// Applies a `.dml` material list: each line is a bitmap beside the list, its role set by the naming object.
fn apply_dml(
    root: &Path,
    reference: &Reference,
    lower: &str,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) {
    let Some(bytes) =
        find_ci(&root.join("game/base"), &reference.target).and_then(|path| fs::read(path).ok())
    else {
        return;
    };
    let text = String::from_utf8_lossy(&bytes);
    let class = reference
        .class
        .as_deref()
        .unwrap_or_default()
        .to_ascii_lowercase();
    for (entry_index, line) in text.lines().enumerate() {
        let name = line.trim();
        if name.is_empty() {
            continue;
        }
        let cloud = entry_index.checked_sub(CLOUD_MATERIAL_OFFSET);
        let (role, place) = match (class.as_str(), cloud) {
            ("sky", None) => ("sky-box", json!({"slot": entry_index})),
            ("sky", Some(layer)) if layer < MAX_CLOUD_LAYERS => {
                ("cloud-layer", json!({"layer": layer}))
            }
            ("sky", Some(_)) => continue,
            ("lightningdata", _) => ("lightning", json!({"frame": entry_index})),
            _ => (
                role_of(reference.class.as_deref(), reference.field.as_deref()),
                json!({}),
            ),
        };
        let Some(entry) = sources
            .resolve(parent(lower), name, &ENGINE_EXTENSIONS)
            .and_then(|s| entries.get_mut(s))
        else {
            continue;
        };
        let mut value = reference_json(reference, role);
        if let (Some(map), Some(extra)) = (value.as_object_mut(), place.as_object()) {
            let _ = map.insert("via".into(), json!(reference.target));
            let _ = map.insert("entry".into(), json!(entry_index));
            map.extend(extra.clone());
        }
        add_role(entry, role, value);
    }
}

/// Scans the original scripts, `.ter` material lists and engine strings, and applies what they name.
fn scan_references(
    root: &Path,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) -> Result<(), Failure> {
    let mut files = Vec::new();
    for dir in ["scripts/decompiled", "scripts/patch"] {
        let dir = root.join(dir);
        if dir.is_dir() {
            files_with(&dir, &["cs", "gui", "mis"], &mut files)?;
        }
    }
    files.sort();
    let mut refs = Vec::new();
    let mut suffixes = Vec::new();
    for file in &files {
        let text = fs::read(file)?;
        script_references(
            &relative(root, file)?,
            &String::from_utf8_lossy(&text),
            &mut refs,
            &mut suffixes,
        );
    }
    let mut terrains = Vec::new();
    files_with(&root.join("game/base/data"), &["ter"], &mut terrains)?;
    terrains.sort();
    for ter in &terrains {
        let file = relative(root, ter)?;
        for target in data_paths(&fs::read(ter)?) {
            refs.push(Reference {
                file: file.clone(),
                line: None,
                class: Some("TerrainBlock".into()),
                object: None,
                field: Some("materials".into()),
                target,
            });
        }
    }
    for reference in &refs {
        apply_reference(root, reference, sources, entries);
    }
    for suffix in &suffixes {
        let role = if extension(&suffix.file).is_some_and(|e| e.eq_ignore_ascii_case("gui")) {
            "menu-image"
        } else {
            "script-texture"
        };
        for (path, &index) in &sources.by_file {
            if !path
                .rsplit('/')
                .next()
                .is_some_and(|n| n.ends_with(&suffix.literal))
            {
                continue;
            }
            if let Some(entry) = entries.get_mut(index) {
                let value = json!({
                    "file": suffix.file,
                    "line": suffix.line,
                    "field": suffix.field,
                    "string": suffix.literal,
                    "role": role,
                    "note": "HYPOTHESIS: the name is a variable followed by this literal; the directory comes from the variable",
                });
                add_role(entry, role, value);
            }
        }
    }
    for (path, offset) in ENGINE_TEXTURES {
        let lower = path.to_ascii_lowercase();
        let name = lower.rsplit('/').next().unwrap_or_default();
        if let Some(entry) = sources
            .resolve(parent(&lower), name, &ENGINE_EXTENSIONS)
            .and_then(|s| entries.get_mut(s))
        {
            let value = json!({
                "file": ENGINE_BINARY,
                "offset": offset,
                "string": format!("base/{path}"),
                "role": "engine-lighting",
            });
            add_role(entry, "engine-lighting", value);
        }
    }
    Ok(())
}

/// Notes IFL frames whose IFL no converted shape draws.
fn note_ifl_frames(
    root: &Path,
    sources: &Sources<'_>,
    entries: &mut [Entry],
) -> Result<(), Failure> {
    let base = root.join("game/base");
    let mut lists = Vec::new();
    files_with(&base.join("data"), &["ifl"], &mut lists)?;
    lists.sort();
    for list in &lists {
        let rel = relative(&base, list)?;
        let dir = parent(&rel).to_ascii_lowercase();
        let text = fs::read(list)?;
        for (frame, line) in String::from_utf8_lossy(&text).lines().enumerate() {
            let Some(name) = line.split_whitespace().next() else {
                continue;
            };
            let Some(entry) = sources
                .resolve(&dir, name, &ENGINE_EXTENSIONS)
                .and_then(|s| entries.get_mut(s))
            else {
                continue;
            };
            if entry.owners.is_empty() {
                entry.notes.push(format!(
                    "frame {frame} of {rel}, an IFL no converted shape draws (dts-to-gltf writes only drawn materials)"
                ));
            }
        }
    }
    Ok(())
}

/// Kind and reason of a source nothing bound or named.
fn classify_leftover(source: &str, entry: &mut Entry, has_originals: bool) {
    if is_ui(source)
        || !entry.owners.is_empty()
        || !entry.roles.is_empty()
        || entry.reason.is_some()
    {
        return;
    }
    let Some(path) = data_path(source) else {
        entry.kind = Some("unknown");
        entry.reason = Some("outside game/base/data; no catalog rule covers it".into());
        return;
    };
    let lower = path.to_ascii_lowercase();
    if let Some((dif, page)) = lower.split_once(".dif/") {
        entry.kind = Some("dif-lightmap");
        let parts: Vec<&str> = page.split('-').collect();
        entry.reason = Some(match parts.as_slice() {
            ["detail", level, ..] => format!(
                "detail level {level} of {dif}.dif: the converted GLB holds detail level 0 only (extras.botzin.detailLevel), so no model samples this page"
            ),
            ["subobject", level, ..] => {
                format!("sub-object {level} of {dif}.dif: interior sub-objects are not converted")
            }
            _ => format!("embedded in {dif}.dif but not a drawn lightmap page (editor preview)"),
        });
        return;
    }
    let stem = lower.rsplit('/').next().and_then(|f| f.split('.').next());
    if lower.starts_with("data/interiors/") && stem == Some("null") {
        entry.kind = Some("null-material");
        entry.reason = Some(
            "the interior material NULL is never drawn: Interior drops materials named NULL (stock interior.cc:352; the string \"NULL\" is at file offset 0x35bf1c of work/t-183/botzin.patch.exe)".into(),
        );
        return;
    }
    entry.kind = Some("unreferenced");
    entry.reason = Some(if has_originals {
        "no converted shape or interior draws it, and no decompiled or patch script, .ter material list, .dml list or engine string names it".into()
    } else {
        "no converted shape or interior draws it; the originals folder was not found, so script references were not read".into()
    });
}

/// The order a role takes when picking `kind`.
fn role_rank(role: &str) -> usize {
    ROLES
        .iter()
        .position(|(r, _)| *r == role)
        .unwrap_or(ROLES.len())
}

/// The record of one source.
fn record(source: &str, entry: Entry) -> Value {
    let gui_only = entry.owners.is_empty()
        && !entry.roles.is_empty()
        && entry.roles.iter().all(|role| *role == "menu-image");
    if is_ui(source) || gui_only {
        return Value::Null;
    }
    let mut owners: Vec<_> = entry.owners.into_iter().collect();
    owners.sort_by(|(ka, a), (kb, b)| b.triangles.cmp(&a.triangles).then_with(|| ka.cmp(kb)));
    let models: Vec<Value> = owners
        .into_iter()
        .map(|((path, slot, _), owner)| {
            let mut map = Map::new();
            let _ = map.insert("path".into(), json!(path));
            let _ = map.insert(
                "materials".into(),
                json!(owner.materials.iter().collect::<Vec<_>>()),
            );
            let _ = map.insert(
                "names".into(),
                json!(owner.names.values().collect::<Vec<_>>()),
            );
            let _ = map.insert("slot".into(), json!(slot));
            let _ = map.insert("uv".into(), json!(u8::from(slot == "lightMap")));
            let _ = map.insert("triangles".into(), json!(owner.triangles));
            map.extend(owner.extra);
            Value::Object(map)
        })
        .collect();
    let mut roles: Vec<&str> = entry.roles.into_iter().collect();
    roles.sort_by_key(|r| role_rank(r));
    let kind = if models.is_empty() {
        entry
            .kind
            .or(entry.mesh_kind)
            .or_else(|| roles.first().copied())
    } else {
        entry.mesh_kind
    }
    .unwrap_or("unreferenced");
    let mut map = Map::new();
    let _ = map.insert("kind".into(), json!(kind));
    let _ = map.insert("roles".into(), json!(roles));
    let _ = map.insert("references".into(), json!(entry.references));
    if !entry.notes.is_empty() {
        let _ = map.insert("notes".into(), json!(entry.notes));
    }
    if models.is_empty() {
        let reason = entry.reason.or_else(|| {
            roles
                .first()
                .and_then(|r| ROLES.iter().find(|(name, _)| name == r))
                .map(|(_, why)| (*why).to_owned())
        });
        let _ = map.insert("reason".into(), json!(reason));
    }
    let _ = map.insert("models".into(), Value::Array(models));
    Value::Object(map)
}

#[cfg(test)]
mod tests {
    //! Tests of the catalog on synthetic models, scripts and interiors.

    use super::*;

    /// Builds a GLB from a JSON value and a binary chunk.
    fn glb(json: &Value, bin: &[u8]) -> Vec<u8> {
        let mut text = serde_json::to_vec(json).unwrap();
        while !text.len().is_multiple_of(4) {
            text.push(b' ');
        }
        let mut bin = bin.to_vec();
        while !bin.len().is_multiple_of(4) {
            bin.push(0);
        }
        let total = 12 + 8 + text.len() + 8 + bin.len();
        let mut out = Vec::new();
        out.extend_from_slice(b"glTF");
        out.extend_from_slice(&2_u32.to_le_bytes());
        out.extend_from_slice(&u32::try_from(total).unwrap().to_le_bytes());
        out.extend_from_slice(&u32::try_from(text.len()).unwrap().to_le_bytes());
        out.extend_from_slice(&0x4E4F_534A_u32.to_le_bytes());
        out.extend_from_slice(&text);
        out.extend_from_slice(&u32::try_from(bin.len()).unwrap().to_le_bytes());
        out.extend_from_slice(&0x004E_4942_u32.to_le_bytes());
        out.extend_from_slice(&bin);
        out
    }

    /// A fresh scratch directory for one test.
    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pbr-catalog-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// An interior GLB with one triangle per material, at lightmap rows `v` (atlas fractions, three per triangle).
    fn interior_glb(v: &[f32; 6], atlas: [u32; 2]) -> Glb {
        let mut bin = Vec::new();
        for row in v {
            bin.extend_from_slice(&0.5_f32.to_le_bytes());
            bin.extend_from_slice(&row.to_le_bytes());
        }
        let json = json!({
            "materials": [{"name": "brick", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}},
                          {"name": "metal", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
            "textures": [{"source": 0}], "images": [{"mimeType": "image/png"}],
            "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 48}],
            "accessors": [{"bufferView": 0, "byteOffset": 0, "componentType": 5126, "type": "VEC2", "count": 3},
                          {"bufferView": 0, "byteOffset": 24, "componentType": 5126, "type": "VEC2", "count": 3}],
            "meshes": [{"extras": {"botzin": {"detailLevel": 0, "lightmaps": {"atlas": atlas, "pages": 2}}},
                        "primitives": [{"material": 0, "attributes": {"POSITION": 0, "TEXCOORD_1": 0}},
                                       {"material": 1, "attributes": {"POSITION": 1, "TEXCOORD_1": 1}}]}]
        });
        parse_glb(&glb(&json, &bin)).unwrap()
    }

    /// A bare name resolves in `GBitmap` order (`.jpg` before `.png`), a named file exactly.
    #[test]
    fn resolves_like_gbitmap() {
        let list = [
            "game/base/data/terrains/detail1.png",
            "game/base/data/terrains/detail1.jpg",
        ];
        let sources = Sources::new(&list);
        assert_eq!(
            sources.resolve("data/terrains", "detail1", &ENGINE_EXTENSIONS),
            Some(1)
        );
        assert_eq!(
            sources.resolve("data/terrains", "Detail1.PNG", &[]),
            Some(0)
        );
        assert_eq!(
            sources.resolve("data/terrains", "detail2", &ENGINE_EXTENSIONS),
            None
        );
    }

    /// Script lines yield the path, the enclosing object's class and the field.
    #[test]
    fn reads_script_references() {
        let text = "datablock ParticleData(Smoke : Base) {\n  textureName = \"~/data/fx/smoke01\";\n};\nnew MissionArea() {\n  Texture = \"base/data/textures/wire.png\";\n};\n%b = %name @ \"_sl.png\";\n";
        let (mut refs, mut suffixes) = (Vec::new(), Vec::new());
        script_references("a.cs", text, &mut refs, &mut suffixes);
        assert_eq!(refs.len(), 2);
        let first = &refs[0];
        assert_eq!(
            (
                first.class.as_deref(),
                first.object.as_deref(),
                first.field.as_deref(),
                first.target.as_str()
            ),
            (
                Some("ParticleData"),
                Some("Smoke"),
                Some("textureName"),
                "data/fx/smoke01"
            )
        );
        assert_eq!(refs[1].class.as_deref(), Some("MissionArea"));
        assert_eq!(
            suffixes.first().map(|s| s.literal.as_str()),
            Some("_sl.png")
        );
        assert_eq!(
            role_of(Some("ParticleData"), Some("textureName")),
            "particle"
        );
    }

    /// A triangle belongs to the page whose rows hold its lightmap centroid (pages 256 then 128 rows, atlas 384).
    #[test]
    fn assigns_triangles_to_pages() {
        let glb = interior_glb(&[0.1, 0.2, 0.3, 0.8, 0.9, 0.85], [256, 384]);
        let rects = [[0, 0, 256, 256], [0, 256, 128, 128]];
        let pages = page_materials(&glb, &rects, 384).unwrap();
        assert_eq!(pages, [BTreeSet::from([0]), BTreeSet::from([1])]);
    }

    /// End to end: a DTS material, an IFL frame, a DIF material, a lightmap page without its DIF, a particle, a
    /// shadowed file, an unconverted detail level, a menu preview, an orphan and a UI source.
    #[test]
    fn catalogs_a_tree() {
        let root = scratch("tree");
        let converted = root.join("work/converted");
        let shape = converted.join("data/shapes/thing");
        fs::create_dir_all(&shape).unwrap();
        let dts = json!({
            "materials": [
                {"name": "skin", "extras": {"dts": {"texture": "skin.png"}}},
                {"name": "wall", "extras": {"dts": {"texture": "w_01.jpg", "ifl": "w.ifl", "iflOffTimes": [0.1, 0.2]}}},
                {"name": "w_02.jpg", "extras": {"dts": {"texture": "w_02.jpg"}}}
            ],
            "accessors": [{"count": 6}, {"count": 3}],
            "meshes": [{"primitives": [{"material": 0, "indices": 0}, {"material": 1, "indices": 1}]}]
        });
        fs::write(shape.join("thing.glb"), glb(&dts, &[])).unwrap();
        fs::write(shape.join("thing.ktx2.glb"), b"ignored").unwrap();
        let interior = converted.join("data/interiors");
        fs::create_dir_all(&interior).unwrap();
        let hut = interior_glb(&[0.1, 0.2, 0.3, 0.8, 0.9, 0.85], [256, 384]);
        fs::write(interior.join("hut.glb"), glb(&hut.json, &hut.bin)).unwrap();

        let originals = root.join("originals");
        fs::create_dir_all(originals.join("game/base/data")).unwrap();
        let scripts = originals.join("scripts/decompiled/base");
        fs::create_dir_all(&scripts).unwrap();
        fs::write(
            scripts.join("fx.cs"),
            "datablock ParticleData(P) {\n  textureName = \"~/data/fx/puff\";\n};\nnew ScriptObject() {\n  bitmap = \"base/data/missions/m.png\";\n};\n",
        )
        .unwrap();

        let list = [
            "game/base/data/shapes/thing/skin.png",
            "game/base/data/shapes/thing/w_02.jpg",
            "game/base/data/interiors/brick.png",
            "game/base/data/interiors/hut.dif/detail-00-lightmap-001.png",
            "game/base/data/interiors/hut.dif/detail-01-lightmap-000.png",
            "game/base/data/fx/puff.jpg",
            "game/base/data/fx/puff.png",
            "game/base/client/ui/button.png",
            "game/base/data/fx/orphan.png",
            "game/base/data/missions/m.png",
        ];
        let out = catalog(&list, &converted, &originals, &root.join("cache")).unwrap();
        assert_eq!(out.len(), list.len());
        let get = |i: usize| &out[i];
        assert_eq!(get(0)["kind"], "dts-material");
        assert_eq!(get(0)["models"][0]["path"], "data/shapes/thing/thing.glb");
        assert_eq!(get(0)["models"][0]["materials"], json!([0]));
        assert_eq!(get(1)["models"][0]["materials"], json!([1]));
        assert_eq!(
            get(1)["models"][0]["ifl"],
            json!({"file": "w.ifl", "frame": 1, "frameMaterial": 2})
        );
        assert_eq!(get(2)["kind"], "dif-material");
        assert_eq!(get(2)["models"][0]["materials"], json!([0]));
        assert_eq!(get(3)["kind"], "dif-lightmap");
        assert!(get(3)["reason"].as_str().unwrap().contains("not found"));
        assert_eq!(get(4)["kind"], "dif-lightmap");
        assert!(
            get(4)["reason"]
                .as_str()
                .unwrap()
                .contains("detail level 01")
        );
        assert_eq!(get(5)["kind"], "particle");
        assert_eq!(get(5)["references"][0]["line"], 2);
        assert_eq!(get(6)["kind"], "unreferenced");
        assert!(get(6)["notes"][0].as_str().unwrap().starts_with("shadowed"));
        assert!(get(7).is_null());
        assert_eq!(get(8)["kind"], "unreferenced");
        assert!(get(9).is_null());
        let _ = fs::remove_dir_all(&root);
    }
}
