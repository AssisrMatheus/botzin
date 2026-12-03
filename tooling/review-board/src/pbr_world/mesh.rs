//! Self-contained glTF 2.0 terrain patches with the game's coordinate system, lattice normals and triangle splits.
use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use super::Failure;
use super::ground::{Ground, Region};

/// Image and coordinate convention for the single original-material slot on a patch.
#[derive(Clone, Copy)]
pub(super) enum Surface<'a> {
    /// A context albedo baked over this region.
    Baked(&'a [u8]),
    /// A repeating original tile.
    Tile {
        /// Encoded PNG or JPEG bytes.
        bytes: &'a [u8],
        /// Core glTF MIME type.
        mime: &'static str,
        /// Repeats per lattice step along each axis.
        uv: [f32; 2],
    },
}

/// One four-byte-aligned binary chunk view, with no padding counted in its length.
fn append(bin: &mut Vec<u8>, data: &[u8]) -> Value {
    bin.resize(bin.len().next_multiple_of(4), 0);
    let view = json!({"buffer":0,"byteOffset":bin.len(),"byteLength":data.len()});
    bin.extend_from_slice(data);
    view
}

/// Uncompressed vertices and faces of the review region in block-local coordinates.
#[derive(Default)]
struct Geometry {
    /// Packed float32 positions.
    positions: Vec<u8>,
    /// Packed float32 normals.
    normals: Vec<u8>,
    /// Packed float32 texture coordinates.
    coords: Vec<u8>,
    /// Packed uint16 triangle indices.
    indices: Vec<u8>,
}
impl Geometry {
    /// Replicates terrain-mesh.ts full resolution topology and terrain/lod.rs `lattice_normal`.
    fn new(
        ground: &Ground<'_>,
        region: Region,
        omit: Option<Region>,
        surface: &Surface<'_>,
    ) -> Self {
        let mut geo = Self::default();
        let [left, top] = region.start;
        let step = f32::from(ground.grid.square_size);
        let height = |x, y| {
            f32::from(
                ground
                    .data
                    .heights
                    .get(Ground::index(x, y))
                    .copied()
                    .unwrap_or_default(),
            ) / 32.
        };
        for dy in 0..=region.side {
            for dx in 0..=region.side {
                let (x, y) = (left + dx, top + dy);
                let pos = [f32::from(x) * step, height(x, y), -f32::from(y) * step];
                let nx = height(x.wrapping_sub(1), y) - height(x + 1, y);
                let nz = height(x, y + 1) - height(x, y.wrapping_sub(1));
                let ny = 2. * step;
                let len = (nx * nx + ny * ny + nz * nz).sqrt();
                let uv = match surface {
                    Surface::Baked(_) => [
                        f32::from(dx) / f32::from(region.side),
                        f32::from(dy) / f32::from(region.side),
                    ],
                    Surface::Tile { uv: [u, v], .. } => [f32::from(x) * u, f32::from(y) * v],
                };
                geo.positions
                    .extend(pos.into_iter().flat_map(f32::to_le_bytes));
                geo.normals.extend(
                    [nx / len, ny / len, nz / len]
                        .into_iter()
                        .flat_map(f32::to_le_bytes),
                );
                geo.coords.extend(uv.into_iter().flat_map(f32::to_le_bytes));
                if dy == region.side
                    || dx == region.side
                    || ground.hole(x, y)
                    || omit.is_some_and(|cut| cut.contains(x, y))
                {
                    continue;
                }
                let sw = dy * (region.side + 1) + dx;
                let se = sw + 1;
                let nw = sw + region.side + 1;
                let ne = nw + 1;
                let triangles = if (x ^ y) & 1 == 0 {
                    [sw, se, ne, sw, ne, nw]
                } else {
                    [sw, se, nw, se, ne, nw]
                };
                geo.indices
                    .extend(triangles.into_iter().flat_map(u16::to_le_bytes));
            }
        }
        geo
    }
}

/// Serializes a glTF with the required POSITION bounds and the image embedded in the binary chunk.
pub(super) fn write(
    g: &Ground<'_>,
    r: Region,
    omit: Option<Region>,
    surface: Surface<'_>,
    path: &Path,
) -> Result<(), Failure> {
    let geo = Geometry::new(g, r, omit, &surface);
    let mut min = [f32::MAX; 3];
    let mut max = [f32::MIN; 3];
    for xyz in geo.positions.as_chunks::<12>().0 {
        for ((lo, hi), bytes) in min.iter_mut().zip(&mut max).zip(xyz.as_chunks::<4>().0) {
            let p = f32::from_le_bytes(*bytes);
            *lo = lo.min(p);
            *hi = hi.max(p);
        }
    }
    let count = geo.positions.len() / 12;
    let (image, mime) = match surface {
        Surface::Baked(bytes) => (bytes, "image/jpeg"),
        Surface::Tile { bytes, mime, .. } => (bytes, mime),
    };
    let mut bin = Vec::new();
    let views = [
        append(&mut bin, &geo.positions),
        append(&mut bin, &geo.normals),
        append(&mut bin, &geo.coords),
        append(&mut bin, &geo.indices),
        append(&mut bin, image),
    ];
    let doc = json!({"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
        "meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2},"indices":3,"material":0}]}],
        "materials":[{"name":"Terrain","pbrMetallicRoughness":{"metallicFactor":0,"roughnessFactor":1,"baseColorTexture":{"index":0}}}],
        "images":[{"bufferView":4,"mimeType":mime}],"textures":[{"source":0,"sampler":0}],
        "samplers":[{"wrapS":10497,"wrapT":10497,"minFilter":9987,"magFilter":9729}],
        "buffers":[{"byteLength":bin.len()}],"bufferViews":views,"accessors":[
            {"bufferView":0,"componentType":5126,"count":count,"type":"VEC3","min":min,"max":max},
            {"bufferView":1,"componentType":5126,"count":count,"type":"VEC3"},
            {"bufferView":2,"componentType":5126,"count":count,"type":"VEC2"},
            {"bufferView":3,"componentType":5123,"count":geo.indices.len()/2,"type":"SCALAR"}]});
    let mut header = serde_json::to_vec(&doc)?;
    header.resize(header.len().next_multiple_of(4), b' ');
    bin.resize(bin.len().next_multiple_of(4), 0);
    let mut glb = b"glTF".to_vec();
    glb.extend(2u32.to_le_bytes());
    glb.extend(u32::try_from(28 + header.len() + bin.len())?.to_le_bytes());
    for (tag, bytes) in [(b"JSON", &header), (b"BIN\0", &bin)] {
        glb.extend(u32::try_from(bytes.len())?.to_le_bytes());
        glb.extend(tag);
        glb.extend(bytes);
    }
    // Another local review process can serve the same cache while this catalog is being built.
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&temporary, glb)?;
    fs::rename(temporary, path)?;
    Ok(())
}
