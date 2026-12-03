//! T-071 oracle: `WorldQuery::cast_hit` plus `WorldHit::impact_point` reproduce the dispatched impact position
//! and normal of all eight recorded shots: T-042 golden-1a shots 1-3 (`work/traces/t-042-golden-1a/`) and T-054
//! golden-2 shots 1-5 (`work/traces/t-054-golden-2/`, used as evidence per `docs/research/physics.md` "Golden
//! traces"). Every recorded impact object is the terrain (vtable `0x746dbc`, object `0x768`).
//!
//! Replay, as in `terrain_golden.rs`: the last recorded `tick` of the server projectile holds the position and
//! velocity the final tick began with; one ballistic step (`botzin-ballistics-ref`) gives the end of the segment
//! `bin:0x4b5a90` casts with mask `0x801400d` (`bin:0x4b5f45`); the dispatched position is the hit moved by
//! `0.1 * normal` (`bin:0x4b5fbf..0x4b5feb`). Shots 1-4 of golden-2 hit on their first tick (one `tick` record).
//!
//! Needs `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so it runs on the host only and is `#[ignore]`d in a clean
//! checkout: `cargo test -p botzin-sim --test impact_golden -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_ballistics_ref::{ProjectileState, TickEnvironment, ballistic_tick};
use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack, whose `maps.world_1` carries the terrain placement and the statics.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Impact position tolerance in world units (the task oracle).
const POSITION_TOLERANCE: f32 = 0.001;

/// Normal tolerance per component (the task oracle).
const NORMAL_TOLERANCE: f32 = 1e-4;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A `0x...` word as an `f32`.
fn float(word: &str) -> Check<f32> {
    Ok(f32::from_bits(u32::from_str_radix(
        word.trim_start_matches("0x"),
        16,
    )?))
}

/// The three floats at `words[at..at + 3]`.
fn vec3(words: &[&str], at: usize) -> Check<Vec3> {
    let word = |i: usize| words.get(i).copied().ok_or("short trace record");

    Ok([
        float(word(at)?)?,
        float(word(at + 1)?)?,
        float(word(at + 2)?)?,
    ])
}

/// One shot's replay inputs and the recorded impact.
struct Shot {
    /// Position and velocity of the server projectile's last recorded tick.
    last: ProjectileState,
    /// The dispatched impact position.
    impact: Vec3,
    /// The dispatched impact normal.
    normal: Vec3,
    /// The tick environment recorded for the run.
    environment: TickEnvironment,
}

/// Parses `<dir>/shot-<n>.txt`: the `impact` record names the server projectile, whose last `tick` record starts
/// the replay (a ghost companion's ticks are skipped).
fn shot(dir: &str, n: u32) -> Check<Shot> {
    let path = root().join(format!("work/traces/{dir}/shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let mut ticks: Vec<(String, ProjectileState)> = Vec::new();
    let mut impact = None;
    let mut wind = [0.0; 3];
    let mut fields = HashMap::new();

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        let object = words.get(1).copied().unwrap_or_default().to_owned();

        match words.first().copied() {
            Some("tick") => ticks.push((
                object,
                ProjectileState {
                    position: vec3(&words, 3)?,
                    velocity: vec3(&words, 6)?,
                },
            )),
            Some("impact") => impact = Some((object, vec3(&words, 3)?, vec3(&words, 6)?)),
            Some("wind") => wind = vec3(&words, 1)?,
            Some("field") => {
                let name = words.get(1).ok_or("field without a name")?;
                let value = float(words.get(2).ok_or("field without a value")?)?;
                let _ = fields.insert((*name).to_owned(), value);
            }
            _ => {}
        }
    }
    let (object, impact, normal) = impact.ok_or("no impact record")?;
    let last = ticks
        .iter()
        .rev()
        .find(|(owner, _)| *owner == object)
        .map(|(_, state)| *state)
        .ok_or("no tick record of the impact's projectile")?;
    let field = |name: &str| fields.get(name).copied().ok_or(format!("no field {name}"));
    // Field names and offsets: `docs/research/physics.md` "Golden traces".
    let environment = TickEnvironment {
        gravity_modifier: field("gravityMod")?,
        gravity_scale: field("param6ac")?,
        gravity_reduction: field("param690")?,
        wind_modifier: field("windMod")?,
        wind,
        drag: field("drag")?,
    };

    Ok(Shot {
        last,
        impact,
        normal,
        environment,
    })
}

/// `maps.world_1`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get("world_1").ok_or("no world_1 in content")?)
}

/// `world_1`'s terrain, placed from the content alone.
fn terrain(pack: &ContentPack) -> Check<TerrainWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let parsed = botzin_terrain::parse(&bytes)?;

    Ok(TerrainWorld::from_content(&parsed, map(pack)?)?)
}

/// `world_1` with its 34 statics, from the original DTS files under `work/`.
fn full_world(pack: &ContentPack) -> Check<StaticsWorld> {
    let mut keys: Vec<&str> = map(pack)?
        .statics
        .iter()
        .map(|placed| placed.shape.as_str())
        .collect();

    keys.sort_unstable();
    keys.dedup();
    let files = keys
        .iter()
        .map(|key| {
            Ok((
                *key,
                fs::read(root().join("work/assets/data/shapes").join(key))?,
            ))
        })
        .collect::<Check<Vec<_>>>()?;
    let library = ShapeLibrary::parse(files.iter().map(|(key, bytes)| (*key, bytes.as_slice())))?;

    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library,
    )?)
}

/// Euclidean distance.
fn distance(a: Vec3, b: Vec3) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q) * (p - q))
        .sum::<f32>()
        .sqrt()
}

/// The largest per-component difference.
fn max_component(a: Vec3, b: Vec3) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q).abs())
        .fold(0.0, f32::max)
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
#[expect(
    clippy::print_stderr,
    reason = "the per-impact errors are the oracle's measurement; `cargo test -- --nocapture` shows them"
)]
/// T-071 oracle: all eight impacts land within 0.001 units and their normals within 1e-4 per component, both in
/// the terrain alone and in the world with the 34 statics (no static intercepts any of the shots).
fn golden_impacts_replay_with_the_normal_offset() {
    let pack: ContentPack = serde_json::from_str(CONTENT).unwrap();
    let terrain_only = terrain(&pack).unwrap();
    let full = full_world(&pack).unwrap();
    let shots = [("t-042-golden-1a", 1..=3), ("t-054-golden-2", 1..=5)];

    for (dir, range) in shots {
        for n in range {
            let shot = shot(dir, n).unwrap();
            let end = ballistic_tick(shot.last, shot.environment).position;
            let worlds: [(&str, &dyn WorldQuery); 2] =
                [("terrain", &terrain_only), ("with statics", &full)];

            for (label, world) in worlds {
                let hit = world
                    .cast_hit(shot.last.position, end)
                    .unwrap_or_else(|| panic!("{dir} shot {n} ({label}): no hit"));
                let placed = hit.impact_point();
                let error = distance(placed, shot.impact);
                let normal_error = max_component(hit.normal, shot.normal);

                eprintln!(
                    "{dir} shot {n} ({label}): t={:.4} raw error {:.5}, impact error {error:.6}, \
                     normal error {normal_error:.7}",
                    hit.t,
                    distance(hit.point, shot.impact)
                );
                assert!(
                    error <= POSITION_TOLERANCE,
                    "{dir} shot {n} ({label}): {error}"
                );
                assert!(
                    normal_error <= NORMAL_TOLERANCE,
                    "{dir} shot {n} ({label}) normal: {normal_error}"
                );
            }
        }
    }
}
