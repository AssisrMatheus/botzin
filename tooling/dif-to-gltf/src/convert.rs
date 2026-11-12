//! Builds the `.glb` bytes for one interior.

use std::collections::BTreeMap;

use botzin_dif::{DifError, Interior, InteriorResource};
use serde_json::{Value, json};
use thiserror::Error;

/// Why a conversion failed.
#[derive(Debug, Error)]
pub enum ConvertError {
    /// The resource has no detail level to convert.
    #[error("the interior has no detail levels")]
    NoDetailLevel,
    /// A table index in the DIF was out of range.
    #[error(transparent)]
    Dif(#[from] DifError),
    /// The geometry is too large for a 32-bit glTF buffer.
    #[error("geometry exceeds the 4 GiB glb limit")]
    TooLarge,
}

/// A texture file found for a material: its MIME type and bytes (PNG or JPEG, embedded unchanged).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Texture {
    /// `image/png` or `image/jpeg`.
    pub mime: &'static str,
    /// The encoded image.
    pub bytes: Vec<u8>,
}

/// What the conversion produced, with the figures the oracle compares.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Converted {
    /// The `.glb` file.
    pub glb: Vec<u8>,
    /// Surfaces in detail level 0 (the parsed count).
    pub surfaces: usize,
    /// Surfaces with fewer than three vertices, which draw nothing and are not in the `.glb`.
    pub degenerate: usize,
    /// Triangles written.
    pub triangles: usize,
    /// Polygons whose stored order contradicts the rule every other polygon follows (see [`convert`]).
    pub exceptions: usize,
    /// Materials in the interior's list, with whether a texture was embedded.
    pub materials: Vec<(String, bool)>,
}

/// Per-material vertex data under construction.
#[derive(Default)]
struct Batch {
    /// Positions, glTF axes.
    positions: Vec<[f32; 3]>,
    /// Normals, glTF axes.
    normals: Vec<[f32; 3]>,
    /// Texture coordinates.
    uvs: Vec<[f32; 2]>,
    /// Lightmap atlas coordinates (T-270), empty when the detail level has no lightmap page.
    lightmap_uvs: Vec<[f32; 2]>,
    /// Source surface index per vertex, as `f32`.
    surface: Vec<f32>,
    /// Winding-list index per vertex, as `f32` (T-288): the index of the per-vertex light the original reads.
    winding: Vec<f32>,
    /// Triangle indices.
    indices: Vec<u32>,
}

/// Maps a Torque vector to glTF axes (`tooling/dts-to-gltf/src/axes.ts`, `toYUp`).
const fn to_y_up(v: [f32; 3]) -> [f32; 3] {
    [-v[0], v[2], v[1]]
}

/// Appends `values` as little-endian `f32` words.
fn push_f32s(out: &mut Vec<u8>, values: impl IntoIterator<Item = f32>) {
    for v in values {
        out.extend_from_slice(&v.to_le_bytes());
    }
}

/// Pads `out` with zero bytes to a multiple of four.
fn pad4(out: &mut Vec<u8>) {
    while !out.len().is_multiple_of(4) {
        out.push(0);
    }
}

/// Registers a buffer view over the bytes appended since `start` and returns its index.
fn view(
    views: &mut Vec<Value>,
    start: usize,
    end: usize,
    target: Option<u32>,
) -> Result<usize, ConvertError> {
    let mut v = json!({
        "buffer": 0,
        "byteOffset": u32::try_from(start).map_err(|_| ConvertError::TooLarge)?,
        "byteLength": u32::try_from(end - start).map_err(|_| ConvertError::TooLarge)?,
    });
    if let (Some(t), Some(map)) = (target, v.as_object_mut()) {
        let _previous = map.insert("target".to_owned(), json!(t));
    }
    views.push(v);
    Ok(views.len() - 1)
}

/// Smallest and largest value per component.
fn bounds<const N: usize>(rows: &[[f32; N]]) -> ([f32; N], [f32; N]) {
    let mut lo = [f32::INFINITY; N];
    let mut hi = [f32::NEG_INFINITY; N];
    for row in rows {
        for (i, v) in row.iter().enumerate() {
            if let (Some(l), Some(h)) = (lo.get_mut(i), hi.get_mut(i)) {
                *l = l.min(*v);
                *h = h.max(*v);
            }
        }
    }
    (lo, hi)
}

/// The dot of the polygon's area vector (Newell's method) with the plane normal.
fn newell_dot(level: &Interior, points: &[u32], plane: &[f32; 4]) -> f32 {
    let at = |i: u32| {
        level
            .points
            .get(usize::try_from(i).unwrap_or(usize::MAX))
            .copied()
            .unwrap_or_default()
    };
    let mut area = [0.0_f32; 3];
    for (k, &a) in points.iter().enumerate() {
        let p = at(a);
        let q = at(points.get((k + 1) % points.len()).copied().unwrap_or(a));
        area[0] += (p[1] - q[1]) * (p[2] + q[2]);
        area[1] += (p[2] - q[2]) * (p[0] + q[0]);
        area[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    area[0] * plane[0] + area[1] * plane[1] + area[2] * plane[2]
}

/// Fills one batch from the interior's surfaces, fanning each polygon from its first vertex.
fn build_batches(level: &Interior) -> Result<(BTreeMap<usize, Batch>, usize, usize), ConvertError> {
    let mut batches: BTreeMap<usize, Batch> = BTreeMap::new();
    let mut degenerate = 0;
    let mut exceptions = 0;
    let atlas = level.lightmap_atlas()?;
    for surface in 0..level.surfaces.len() {
        let polygon = level.polygon(surface)?;
        if polygon.points.len() < 3 {
            degenerate += 1;
            continue;
        }
        // Stored polygons run clockwise seen from the plane normal (1174 of 1188 measurable polygons of
        // `platform.dif`, 977 of 1002 of `spacemap.dif`); glTF front faces are counter-clockwise, so the order is
        // reversed. The area vector (Newell) decides the few that run the other way.
        let mut order = polygon.points.clone();
        let mut reversed = false;
        if newell_dot(level, &order, &polygon.plane) > 0.0 {
            exceptions += 1;
        } else {
            reversed = true;
            order.reverse();
        }
        let batch = batches.entry(polygon.material).or_default();
        let base = u32::try_from(batch.positions.len()).map_err(|_| ConvertError::TooLarge)?;
        let normal = to_y_up([polygon.plane[0], polygon.plane[1], polygon.plane[2]]);
        // `order` is the polygon order, reversed unless the polygon is an exception: the slots follow the same order.
        let mut slots = polygon.winding_slots.clone();
        if reversed {
            slots.reverse();
        }
        for (&point, &slot) in order.iter().zip(&slots) {
            let p = level
                .points
                .get(usize::try_from(point).unwrap_or(usize::MAX))
                .copied()
                .unwrap_or_default();
            batch.positions.push(to_y_up(p));
            batch.normals.push(normal);
            batch.uvs.push(level.texture_coordinate(surface, point)?);
            if let Some(atlas) = &atlas {
                batch
                    .lightmap_uvs
                    .push(level.lightmap_coordinate(atlas, surface, point)?);
            }
            #[expect(
                clippy::cast_precision_loss,
                reason = "surface indices stay below 2^24 (checked by the tests)"
            )]
            batch.surface.push(surface as f32);
            #[expect(
                clippy::cast_precision_loss,
                reason = "winding indices stay below 2^24 (checked by the tests)"
            )]
            batch.winding.push(slot as f32);
        }
        let count = u32::try_from(order.len()).map_err(|_| ConvertError::TooLarge)?;
        for i in 1..count - 1 {
            batch
                .indices
                .extend_from_slice(&[base, base + i, base + i + 1]);
        }
    }
    Ok((batches, degenerate, exceptions))
}

/// Converts detail level 0 of `resource` to a `.glb`.
///
/// `texture` resolves a material name (path prefix already stripped) to an image file, or `None`.
///
/// # Errors
/// [`ConvertError`] when there is no detail level, a table index is out of range, or the data is too large.
#[expect(
    clippy::too_many_lines,
    reason = "one linear pass that appends each batch's accessors to the shared binary buffer, then assembles the JSON"
)]
pub fn convert(
    resource: &InteriorResource,
    name: &str,
    texture: &dyn Fn(&str) -> Option<Texture>,
) -> Result<Converted, ConvertError> {
    let level = resource
        .detail_levels
        .first()
        .ok_or(ConvertError::NoDetailLevel)?;
    let (batches, degenerate, exceptions) = build_batches(level)?;
    let mut bin: Vec<u8> = Vec::new();
    let mut views: Vec<Value> = Vec::new();
    let mut accessors: Vec<Value> = Vec::new();
    let mut materials: Vec<Value> = Vec::new();
    let mut images: Vec<Value> = Vec::new();
    let mut textures: Vec<Value> = Vec::new();
    let mut primitives: Vec<Value> = Vec::new();
    let mut report: Vec<(String, bool)> = Vec::new();
    let mut triangles = 0;

    for (material_index, batch) in &batches {
        let material_name = level
            .materials
            .get(*material_index)
            .map_or("", String::as_str);
        let found = texture(material_name);
        report.push((material_name.to_owned(), found.is_some()));
        let mut material = json!({
            "name": material_name,
            "pbrMetallicRoughness": { "metallicFactor": 0.0, "roughnessFactor": 1.0 },
        });
        if let Some(tex) = found {
            let start = bin.len();
            bin.extend_from_slice(&tex.bytes);
            let image_view = view(&mut views, start, bin.len(), None)?;
            pad4(&mut bin);
            images.push(
                json!({ "bufferView": image_view, "mimeType": tex.mime, "name": material_name }),
            );
            textures.push(json!({ "sampler": 0, "source": images.len() - 1 }));
            if let Some(pbr) = material
                .get_mut("pbrMetallicRoughness")
                .and_then(Value::as_object_mut)
            {
                let _previous = pbr.insert(
                    "baseColorTexture".to_owned(),
                    json!({ "index": textures.len() - 1 }),
                );
            }
        }
        materials.push(material);

        let count = batch.positions.len();
        let mut add = |bytes_from: &mut dyn FnMut(&mut Vec<u8>),
                       target: u32,
                       component: u32,
                       kind: &str,
                       range: Option<(Vec<f32>, Vec<f32>)>|
         -> Result<usize, ConvertError> {
            let start = bin.len();
            bytes_from(&mut bin);
            let v = view(&mut views, start, bin.len(), Some(target))?;
            let mut a = json!({ "bufferView": v, "componentType": component, "count": count, "type": kind });
            if let (Some((lo, hi)), Some(map)) = (range, a.as_object_mut()) {
                let _p = map.insert("min".to_owned(), json!(lo));
                let _q = map.insert("max".to_owned(), json!(hi));
            }
            accessors.push(a);
            Ok(accessors.len() - 1)
        };
        let (lo, hi) = bounds(&batch.positions);
        let position = add(
            &mut |b| push_f32s(b, batch.positions.iter().flatten().copied()),
            34962,
            5126,
            "VEC3",
            Some((lo.to_vec(), hi.to_vec())),
        )?;
        let normal = add(
            &mut |b| push_f32s(b, batch.normals.iter().flatten().copied()),
            34962,
            5126,
            "VEC3",
            None,
        )?;
        let uv = add(
            &mut |b| push_f32s(b, batch.uvs.iter().flatten().copied()),
            34962,
            5126,
            "VEC2",
            None,
        )?;
        let lightmap_uv = if batch.lightmap_uvs.is_empty() {
            None
        } else {
            Some(add(
                &mut |b| push_f32s(b, batch.lightmap_uvs.iter().flatten().copied()),
                34962,
                5126,
                "VEC2",
                None,
            )?)
        };
        let surface = add(
            &mut |b| push_f32s(b, batch.surface.iter().copied()),
            34962,
            5126,
            "SCALAR",
            None,
        )?;
        let winding = add(
            &mut |b| push_f32s(b, batch.winding.iter().copied()),
            34962,
            5126,
            "SCALAR",
            None,
        )?;
        let index_start = bin.len();
        for i in &batch.indices {
            bin.extend_from_slice(&i.to_le_bytes());
        }
        let index_view = view(&mut views, index_start, bin.len(), Some(34963))?;
        accessors.push(json!({
            "bufferView": index_view, "componentType": 5125, "count": batch.indices.len(), "type": "SCALAR",
        }));
        let indices = accessors.len() - 1;
        triangles += batch.indices.len() / 3;
        let mut attributes = json!({ "POSITION": position, "NORMAL": normal, "TEXCOORD_0": uv, "_SURFACE": surface, "_WINDING": winding });
        if let (Some(index), Some(map)) = (lightmap_uv, attributes.as_object_mut()) {
            let _previous = map.insert("TEXCOORD_1".to_owned(), json!(index));
        }
        primitives.push(json!({
            "attributes": attributes,
            "indices": indices,
            "material": materials.len() - 1,
            "mode": 4,
        }));
    }

    let surfaces = level.surfaces.len();
    // T-270: `TEXCOORD_1` is the lightmap atlas coordinate; the atlas itself is per instance (`.ml` cache).
    let lightmap_extra = level.lightmap_atlas()?.map_or_else(
        || json!("none"),
        |atlas| json!({ "atlas": [atlas.width, atlas.height], "pages": atlas.pages.len() }),
    );
    let mut root = json!({
        "asset": { "version": "2.0", "generator": "botzin dif-to-gltf (T-012)" },
        "scene": 0,
        "scenes": [{ "nodes": [0] }],
        "nodes": [{ "name": name, "mesh": 0 }],
        "meshes": [{
            "name": name,
            "primitives": primitives,
            "extras": { "botzin": {
                "source": "dif v44",
                "detailLevel": level.detail_level,
                "minPixels": level.min_pixels,
                "surfaces": surfaces,
                "degenerateSurfaces": degenerate,
                "lightmaps": lightmap_extra,
            } },
        }],
        "materials": materials,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{ "byteLength": u32::try_from(bin.len()).map_err(|_| ConvertError::TooLarge)? }],
    });
    if let (Some(map), false) = (root.as_object_mut(), images.is_empty()) {
        let _a = map.insert("images".to_owned(), json!(images));
        let _b = map.insert("textures".to_owned(), json!(textures));
        let _c = map.insert(
            "samplers".to_owned(),
            json!([{ "magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497 }]),
        );
    }
    Ok(Converted {
        glb: pack_glb(&root, &bin)?,
        surfaces,
        degenerate,
        triangles,
        exceptions,
        materials: report,
    })
}

/// Wraps the JSON and binary chunks in the 12-byte glb header.
fn pack_glb(root: &Value, bin: &[u8]) -> Result<Vec<u8>, ConvertError> {
    let mut json_bytes = serde_json::to_vec(root).map_err(|_| ConvertError::TooLarge)?;
    while !json_bytes.len().is_multiple_of(4) {
        json_bytes.push(b' ');
    }
    let mut bin = bin.to_vec();
    pad4(&mut bin);
    let total = 12 + 8 + json_bytes.len() + 8 + bin.len();
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2_u32.to_le_bytes());
    out.extend_from_slice(
        &u32::try_from(total)
            .map_err(|_| ConvertError::TooLarge)?
            .to_le_bytes(),
    );
    out.extend_from_slice(
        &u32::try_from(json_bytes.len())
            .map_err(|_| ConvertError::TooLarge)?
            .to_le_bytes(),
    );
    out.extend_from_slice(b"JSON");
    out.extend_from_slice(&json_bytes);
    out.extend_from_slice(
        &u32::try_from(bin.len())
            .map_err(|_| ConvertError::TooLarge)?
            .to_le_bytes(),
    );
    out.extend_from_slice(b"BIN\0");
    out.extend_from_slice(&bin);
    Ok(out)
}
