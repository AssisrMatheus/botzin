//! Samples reviewable terrain regions and composites their surrounding ground from original TER alpha fields.
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use botzin_terrain::Terrain;
use image::{Rgb, RgbImage, codecs::jpeg::JpegEncoder, imageops};
use serde_json::{Value, json};

use super::{Failure, Grid, Map, Placement, mesh, neighbors};

/// Region in lattice squares. The east and north edges belong to the next region.
#[derive(Clone, Copy)]
pub(super) struct Region {
    /// First sample east and north from the block corner.
    pub(super) start: [u16; 2],
    /// Number of squares on each side.
    pub(super) side: u16,
}
impl Region {
    /// Whether a square belongs to the region.
    pub(super) fn contains(self, x: u16, y: u16) -> bool {
        let [a, b] = self.start;
        (a..a + self.side).contains(&x) && (b..b + self.side).contains(&y)
    }
}

/// The original image bytes for inspection and an area-filtered tile for baking nearby ground.
struct Bitmap {
    /// Inventory path including original extension.
    source: String,
    /// Unmodified PNG or JPEG bytes.
    bytes: Vec<u8>,
    /// Original image width and height.
    size: [u32; 2],
    /// Eight lattice squares at eight baked texels per square.
    tile: RgbImage,
}
impl Bitmap {
    /// Torque resolves extensionless terrain paths to JPEG first (detail1 exists as both), then PNG.
    fn load(originals: &Path, stem: &str) -> Result<Self, Failure> {
        let stem = stem.trim_start_matches("~/").trim_start_matches("base/");
        let source = ["jpg", "png"]
            .into_iter()
            .map(|ext| format!("game/base/{stem}.{ext}"))
            .find(|p| originals.join(p).is_file())
            .ok_or_else(|| format!("missing original terrain texture {stem}"))?;
        let bytes = fs::read(originals.join(&source))?;
        let rgb = image::load_from_memory(&bytes)?.into_rgb8();
        let tile = imageops::resize(&rgb, 64, 64, imageops::FilterType::Triangle);
        Ok(Self {
            source,
            bytes,
            size: [rgb.width(), rgb.height()],
            tile,
        })
    }
    /// Multiplier for block-local lattice coordinates, in UV repeats per square.
    fn repeats(&self, detail: bool, square: u16) -> [f32; 2] {
        if !detail {
            return [0.125; 2];
        }
        self.size
            .map(|n| 62. * f32::from(square) / f32::from(u16::try_from(n).unwrap_or(u16::MAX)))
    }
}

/// Source terrain, alpha layers, detail bitmap and mission placement.
pub(super) struct Ground<'a> {
    /// Mission identifier.
    id: &'a str,
    /// Directory served through @world.
    cache: &'a Path,
    /// Mission grid parameters.
    pub(super) grid: &'a Grid,
    /// Decoded original height field.
    pub(super) data: Terrain,
    /// Mask true for holes in the mission.
    empty: Vec<bool>,
    /// TER material bitmaps in file order.
    layers: Vec<Bitmap>,
    /// Mission detail bitmap.
    detail: Option<Bitmap>,
}
impl<'a> Ground<'a> {
    /// Loads the exact TER named by the mission. A review configured with no original terrain can still show GLB owners.
    pub(super) fn load(
        id: &'a str,
        map: &'a Map,
        originals: &Path,
        detail: Option<&str>,
        cache: &'a Path,
    ) -> Result<Option<Self>, Failure> {
        let (Some(grid), Some(file)) = (&map.terrain, &map.terrain_file) else {
            return Ok(None);
        };
        let path = originals.join("game/base/data/missions").join(file);
        if !path.is_file() {
            return Ok(None);
        }
        let data = botzin_terrain::parse(&fs::read(path)?)?;
        let layers = data
            .material_names
            .iter()
            .map(|name| Bitmap::load(originals, name))
            .collect::<Result<_, _>>()?;
        let detail = detail
            .map(|name| Bitmap::load(originals, name))
            .transpose()?;
        let mut empty = vec![false; botzin_terrain::CELLS];
        for run in &grid.empty_squares {
            let offset = usize::from(u16::try_from(run & 0xffff)?);
            let end = offset + usize::from(u16::try_from(run >> 16)?);
            empty
                .get_mut(offset..end)
                .ok_or("terrain hole outside block")?
                .fill(true);
        }
        Ok(Some(Self {
            id,
            cache,
            grid,
            data,
            empty,
            layers,
            detail,
        }))
    }
    /// Row-major periodic grid index, matching `TerrainBlock::BlockMask`.
    pub(super) fn index(x: u16, y: u16) -> usize {
        usize::from(y % 256) * 256 + usize::from(x % 256)
    }
    /// Whether the mission cut this square out of the grid.
    pub(super) fn hole(&self, x: u16, y: u16) -> bool {
        self.empty.get(Self::index(x, y)) == Some(&true)
    }
    /// Three.js position of the block corner as a column-major translation.
    fn matrix(&self) -> [f64; 16] {
        let [x, y, _] = self.grid.position;
        [
            1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., x, 0., -y, 1.,
        ]
    }
    /// Square containing a point, when it lies within the terrain.
    fn cell(&self, point: [f64; 3]) -> Option<[u16; 2]> {
        let [x, y, _] = point;
        let [ox, oy, _] = self.grid.position;
        let step = f64::from(self.grid.square_size);
        let find = |v: f64| {
            (0..256u16).find(|n| v >= f64::from(*n) * step && v < f64::from(*n + 1) * step)
        };
        Some([find(x - ox)?, find(y - oy)?])
    }
    /// Blend the same repeated terrain tiles and bilinear weight fields as scene-lighting.ts. Reduced tile resolution
    /// keeps nearby scenery small; the inspected material itself always embeds the original bitmap.
    fn background(&self, r: Region) -> Result<Vec<u8>, Failure> {
        let [left, top] = r.start;
        let size = u32::from(r.side) * 8;
        let mut image = RgbImage::new(size, size);
        for py in 0..r.side * 8 {
            for px in 0..r.side * 8 {
                let x = left + px / 8;
                let y = top + py / 8;
                let fx = u32::from((px % 8) * 2 + 1);
                let fy = u32::from((py % 8) * 2 + 1);
                let corners = [
                    (x, y, (16 - fx) * (16 - fy)),
                    (x + 1, y, fx * (16 - fy)),
                    (x, y + 1, (16 - fx) * fy),
                    (x + 1, y + 1, fx * fy),
                ];
                let mut rgb = [0u32; 3];
                for (alpha, layer) in self.data.alpha_maps.iter().zip(&self.layers) {
                    let weight: u32 = corners
                        .iter()
                        .map(|&(a, b, w)| {
                            u32::from(alpha.get(Self::index(a, b)).copied().unwrap_or_default()) * w
                        })
                        .sum();
                    let texel = layer.tile.get_pixel(
                        u32::from((left * 8 + px) % 64),
                        u32::from((top * 8 + py) % 64),
                    );
                    for (sum, ch) in rgb.iter_mut().zip(texel.0) {
                        *sum += weight * u32::from(ch);
                    }
                }
                image.put_pixel(
                    u32::from(px),
                    u32::from(py),
                    Rgb(rgb.map(|v| u8::try_from((v + 32640) / 65280).unwrap_or(255))),
                );
            }
        }
        let mut out = Vec::new();
        JpegEncoder::new_with_quality(&mut out, 90).encode_image(&image)?;
        Ok(out)
    }
    /// Saves the context patch surrounding a subject, cutting a matching hole when the subject is itself terrain.
    pub(super) fn surroundings(
        &self,
        point: [f64; 3],
        omit: Option<Region>,
    ) -> Result<Option<Value>, Failure> {
        let Some([x, y]) = self.cell(point) else {
            return Ok(None);
        };
        let start = [x, y].map(|v| v.saturating_sub(16).min(224));
        let region = Region { start, side: 32 };
        let suffix = omit.map_or_else(String::new, |r| {
            format!("-cut-{}-{}", r.start[0], r.start[1])
        });
        let file = format!("{}-{}-{}{}.glb", self.id, start[0], start[1], suffix);
        let tex = self.background(region)?;
        mesh::write(
            self,
            region,
            omit,
            mesh::Surface::Baked(&tex),
            &self.cache.join(&file),
        )?;
        Ok(Some(
            json!({"path":format!("@world/{file}"),"matrix":self.matrix()}),
        ))
    }
    /// Picks four original squares to a side with the strongest total layer weight, breaking ties near a spawn.
    fn patch(&self, map: &Map, alpha: Option<&Vec<u8>>) -> Option<Region> {
        let [sx, sy] = map
            .spawns
            .iter()
            .find_map(|s| self.cell(s.position))
            .unwrap_or([128, 128]);
        let mut best = None;
        for y in (0..256u16).step_by(4) {
            for x in (0..256u16).step_by(4) {
                let mut score = 0u32;
                let mut valid = true;
                for b in y..y + 4 {
                    for a in x..x + 4 {
                        valid &= !self.hole(a, b);
                        score += u32::from(alpha.map_or(255, |weights| {
                            weights.get(Self::index(a, b)).copied().unwrap_or_default()
                        }));
                    }
                }
                let distance = (i32::from(x + 2) - i32::from(sx)).pow(2)
                    + (i32::from(y + 2) - i32::from(sy)).pow(2);
                let rank = (score, -distance);
                if valid && score > 0 && best.is_none_or(|(s, _)| rank > s) {
                    best = Some((
                        rank,
                        Region {
                            start: [x, y],
                            side: 4,
                        },
                    ));
                }
            }
        }
        best.map(|(_, r)| r)
    }
    /// Builds editable full-resolution source slots on actual mission triangles.
    pub(super) fn bind(
        &self,
        map: &Map,
        placed: &[(&Placement, String)],
        sources: &BTreeMap<String, usize>,
        catalog: &mut [Value],
    ) -> Result<(), Failure> {
        for (i, bitmap) in self.layers.iter().chain(&self.detail).enumerate() {
            let Some(row) = sources
                .get(&bitmap.source.to_ascii_lowercase())
                .and_then(|n| catalog.get_mut(*n))
            else {
                continue;
            };
            if row.is_null() {
                continue;
            }
            let detail = i == self.layers.len();
            let Some(r) = self.patch(map, self.data.alpha_maps.get(i)) else {
                continue;
            };
            let [x, y] = r.start;
            let [ox, oy, _] = self.grid.position;
            let z = self
                .data
                .heights
                .get(Self::index(x + 2, y + 2))
                .copied()
                .unwrap_or_default();
            let square = f64::from(self.grid.square_size);
            let center = [
                ox + f64::from(x + 2) * square,
                oy + f64::from(y + 2) * square,
                f64::from(z) / 32.,
            ];
            let mut objects = neighbors(placed, center, None);
            if let Some(ground) = self.surroundings(center, Some(r))? {
                objects.push(ground);
            }
            let file = format!("{}-layer-{i}.glb", self.id);
            let uv = bitmap.repeats(detail, self.grid.square_size);
            let mime = if Path::new(&bitmap.source)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
            {
                "image/png"
            } else {
                "image/jpeg"
            };
            mesh::write(
                self,
                r,
                None,
                mesh::Surface::Tile {
                    bytes: &bitmap.bytes,
                    mime,
                    uv,
                },
                &self.cache.join(&file),
            )?;
            let models = row["models"]
                .as_array_mut()
                .ok_or("non-UI catalog entry missing models")?;
            let first = models.is_empty();
            models.push(json!({"path":format!("@world/{file}"),"names":[bitmap.source],"materials":[0],"uv":0,"slot":"baseColor","triangles":32,
                "context":{"map":self.id,"targetMatrix":self.matrix(),"objects":objects}}));
            if first {
                row["kind"] = json!(if detail {
                    "terrain-detail"
                } else {
                    "terrain-layer"
                });
            }
            if let Some(fields) = row.as_object_mut() {
                let _ = fields.remove("reason");
            }
        }
        Ok(())
    }
}
