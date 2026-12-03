//! Real mission surroundings for the local material reviewer. Both object placement and terrain sampling use
//! the same imported mission records as the game's map-world loader.
#[path = "pbr_world/ground.rs"]
mod ground;
#[path = "pbr_world/mesh.rs"]
mod mesh;

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};

use super::Failure;
use ground::Ground;

/// Game content emitted by content-import from the original mission scripts.
#[derive(Deserialize)]
struct Content {
    /// Playable mission definitions.
    maps: BTreeMap<String, Map>,
    /// Additional per-map renderer settings.
    environments: BTreeMap<String, Environment>,
}

/// Mission detail tile, absent for missions with no detail pass.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Environment {
    /// Engine path to the detail bitmap.
    terrain_detail_texture: Option<String>,
}

/// Fields consumed by the terrain, static and interior views.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Map {
    /// Grid placement.
    terrain: Option<Grid>,
    /// Original terrain filename.
    terrain_file: Option<String>,
    /// Manually placed DTS shapes.
    #[serde(default)]
    statics: Vec<Placement>,
    /// Placed DIF interiors.
    #[serde(default)]
    interiors: Vec<Placement>,
    /// Starting points for finding visible review patches.
    #[serde(default)]
    spawns: Vec<Spawn>,
}

/// A player spawn in the imported mission.
#[derive(Deserialize)]
struct Spawn {
    /// Torque position.
    position: [f64; 3],
}

/// `TerrainBlock` placement and holes.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Grid {
    /// South-west corner in Torque space.
    position: [f64; 3],
    /// Distance between adjacent height samples.
    square_size: u16,
    /// Packed offset and length of mission holes.
    empty_squares: Vec<u32>,
}

/// Static or interior placement from the game content.
#[derive(Deserialize)]
struct Placement {
    /// DTS path below data/shapes.
    shape: Option<String>,
    /// DIF path below data/interiors.
    interior: Option<String>,
    /// Torque position.
    position: [f64; 3],
    /// Torque axis and clockwise angle in degrees.
    rotation: [f64; 4],
    /// Torque object-space scale.
    scale: [f64; 3],
}

impl Placement {
    /// Converted file assigned to this placement.
    fn path(&self) -> Option<String> {
        let (dir, file) = self
            .shape
            .as_ref()
            .map(|s| ("shapes", s))
            .or_else(|| self.interior.as_ref().map(|s| ("interiors", s)))?;
        Some(format!("data/{dir}/{}.glb", file.rsplit_once('.')?.0))
    }

    /// Column-major equivalent of static-view.ts and interior-view.ts: holder T*R*S, then model.rotation.y = π.
    fn matrix(&self) -> [f64; 16] {
        let [ax, ay, az, angle] = self.rotation;
        let length = ax.hypot(ay).hypot(az);
        let (x, y, z, sin, cos) = if length > 0. {
            let (sin, cos) = (-angle.to_radians()).sin_cos();
            (ax / length, az / length, -ay / length, sin, cos)
        } else {
            (0., 0., 0., 0., 1.)
        };
        let one_minus_cos = 1. - cos;
        let [sx, sy, sz] = self.scale;
        let [east, north, up] = self.position;
        [
            -(cos + x * x * one_minus_cos) * sx,
            -(y * x * one_minus_cos + z * sin) * sx,
            -(z * x * one_minus_cos - y * sin) * sx,
            0.,
            (x * y * one_minus_cos - z * sin) * sz,
            (cos + y * y * one_minus_cos) * sz,
            (z * y * one_minus_cos + x * sin) * sz,
            0.,
            -(x * z * one_minus_cos + y * sin) * sy,
            -(y * z * one_minus_cos - x * sin) * sy,
            -(cos + z * z * one_minus_cos) * sy,
            0.,
            east,
            up,
            -north,
            1.,
        ]
    }
}

/// Nearby placed meshes only. A limit keeps repeated large models from swamping the review.
fn neighbors(placed: &[(&Placement, String)], point: [f64; 3], omit: Option<usize>) -> Vec<Value> {
    let mut near: Vec<_> = placed
        .iter()
        .enumerate()
        .filter(|(i, _)| Some(*i) != omit)
        .map(|(_, (p, path))| {
            let [dx, dy, dz] = std::array::from_fn(|i| {
                p.position.get(i).copied().unwrap_or_default()
                    - point.get(i).copied().unwrap_or_default()
            });
            (dx * dx + dy * dy + dz * dz, p, path)
        })
        .filter(|(d, _, _)| *d <= 192. * 192.)
        .collect();
    near.sort_by(|a, b| a.0.total_cmp(&b.0));
    near.into_iter()
        .take(8)
        .map(|(_, p, path)| json!({"path":path,"matrix":p.matrix()}))
        .collect()
}

/// Lower-detail interior geometry uses the same mission placement as its level-zero model.
fn placement_path(path: &str) -> String {
    if let Some((model, _)) = path
        .strip_prefix("@world/dif-detail/")
        .and_then(|p| p.rsplit_once("-detail-"))
    {
        return format!("{}.glb", model.to_ascii_lowercase());
    }
    path.to_ascii_lowercase()
}

/// Adds terrain review patches and mission placement context to existing owner records.
pub(super) fn enrich(
    catalog: &mut [Value],
    sources: &[&str],
    converted: &Path,
    originals: &Path,
    cache: &Path,
) -> Result<(), Failure> {
    if catalog.len() != sources.len() {
        return Err("world catalog/source count mismatch".into());
    }
    let content: Content = serde_json::from_str(include_str!(
        "../../../packages/game-schema/fixtures/content.mvp.json"
    ))?;
    let sources: BTreeMap<_, _> = sources
        .iter()
        .enumerate()
        .map(|(i, s)| (s.to_ascii_lowercase(), i))
        .collect();
    let mut contexts = BTreeMap::new();
    let requested: BTreeSet<String> = catalog
        .iter()
        .filter_map(|r| r["models"].as_array())
        .flatten()
        .filter_map(|m| m["path"].as_str().map(placement_path))
        .collect();
    for (id, map) in &content.maps {
        let placed: Vec<_> = map
            .statics
            .iter()
            .chain(&map.interiors)
            .filter_map(|p| {
                let path = p.path()?;
                let path = if converted.join(&path).is_file() {
                    path
                } else {
                    path.to_ascii_lowercase()
                };
                converted.join(&path).is_file().then_some((p, path))
            })
            .collect();
        let detail = content
            .environments
            .get(id)
            .and_then(|e| e.terrain_detail_texture.as_deref());
        let ground = Ground::load(id, map, originals, detail, cache)?;
        for (i, (p, path)) in placed.iter().enumerate() {
            let key = path.to_ascii_lowercase();
            if !requested.contains(&key) || contexts.contains_key(&key) {
                continue;
            }
            let mut objects = neighbors(&placed, p.position, Some(i));
            if let Some(g) = &ground
                && let Some(background) = g.surroundings(p.position, None)?
            {
                objects.push(background);
            }
            if !objects.is_empty() {
                let _ = contexts.insert(
                    key,
                    json!({"map":id,"targetMatrix":p.matrix(),"objects":objects}),
                );
            }
        }
        if let Some(g) = ground {
            g.bind(map, &placed, &sources, catalog)?;
        }
    }
    for record in catalog {
        if let Some(models) = record.get_mut("models").and_then(Value::as_array_mut) {
            for model in models {
                if let Some(ctx) = model["path"]
                    .as_str()
                    .and_then(|s| contexts.get(&placement_path(s)))
                {
                    model["context"] = ctx.clone();
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    //! Regression checks for the conventions shared with the live game's static and interior views.
    use super::{Placement, enrich};
    use serde_json::Value;
    use std::path::Path;

    /// A 90 degree clockwise Torque Z rotation composes with the GLB half-turn after the local scale.
    #[test]
    fn holder_composes_model_half_turn() {
        let placed = Placement {
            shape: None,
            interior: None,
            position: [2., 3., 4.],
            rotation: [0., 0., 1., 90.],
            scale: [5., 6., 7.],
        };
        let expected = [
            0., 0., -5., 0., 0., 7., 0., 0., 6., 0., 0., 0., 2., 4., -3., 1.,
        ];
        for (actual, expected) in placed.matrix().into_iter().zip(expected) {
            assert!((actual - expected).abs() < 1e-10);
        }
    }

    /// Looking up world owners must preserve the catalog's null sentinel used to exclude UI textures.
    #[test]
    fn leaves_ui_rows_null() {
        let mut catalog = [Value::Null];
        let absent = Path::new("absent-review-world-fixture");
        enrich(
            &mut catalog,
            &["game/base/client/ui/cursor.png"],
            absent,
            absent,
            absent,
        )
        .unwrap();
        assert_eq!(catalog, [Value::Null]);
    }
}
