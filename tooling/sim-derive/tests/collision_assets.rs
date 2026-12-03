//! T-540: projectile collision through the original and runtime-derived scenery of every mission.
//! Uses the original DTS collision hulls and DIF BSP (not visual triangles) as the content-pipeline reference.
//! spec: docs/research/physics.md#static-collision
//! spec: docs/research/interior-collision.md
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_sim::ballistics::{
    FlightTick, ProjectileState, TICK_SECONDS, TickEnvironment, flight_tick,
};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// Fallible asset loading without hiding a missing original or runtime document.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// Repository-local inputs; originals never leave the private checkout.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Reads every collision asset named by a map, including server replicas and interiors.
fn original_library(content: &[u8], map_id: &str) -> Check<ShapeLibrary> {
    let data = root().join("work/assets/data");
    let mut files = Vec::new();
    for key in sim_derive::docs::blob_keys(content, map_id)? {
        let directory = if sim_derive::docs::is_interior_key(&key) {
            "interiors"
        } else {
            "shapes"
        };
        let path = sim_derive::cli::original_path(&data.join(directory), &key);
        files.push((key, fs::read(path)?));
    }
    Ok(ShapeLibrary::parse(
        files
            .iter()
            .map(|(key, bytes)| (key.as_str(), bytes.as_slice())),
    )?)
}

/// Places the source or reduced terrain using the same mission data.
fn world(map: &MapDef, terrain: &[u8], library: &ShapeLibrary) -> Check<StaticsWorld> {
    let terrain = if map.terrain.is_some() {
        Some(TerrainWorld::from_content(
            &botzin_terrain::parse(terrain)?,
            map,
        )?)
    } else {
        None
    };
    Ok(StaticsWorld::from_content_optional(terrain, map, library)?)
}

/// Deterministic rays in both directions across a bounding box, including off-centre paths.
fn segments(bounds: [Vec3; 2], mut visit: impl FnMut(Vec3, Vec3)) {
    let [mut low, mut high] = bounds;
    for axis in 0..3 {
        for u in [0.25, 0.5, 0.75] {
            for v in [0.25, 0.5, 0.75] {
                let y = low[1] + (high[1] - low[1]) * u;
                let z = low[2] + (high[2] - low[2]) * v;
                let mut from = [low[0] - 1.0, y, z];
                let mut to = [high[0] + 1.0, y, z];
                from.rotate_right(axis);
                to.rotate_right(axis);
                visit(from, to);
                visit(to, from);
            }
        }
        low.rotate_left(1);
        high.rotate_left(1);
    }
}

/// A tick whose only motion is the supplied velocity; gravity, drag and wind do not affect the collision probe.
const ENVIRONMENT: TickEnvironment = TickEnvironment {
    gravity_modifier: 0.0,
    gravity_scale: 1.0,
    gravity_reduction: 0.0,
    wind_modifier: 0.0,
    wind: [0.0; 3],
    drag: 0.0,
};

/// Crosses a known surface in one short projectile tick, checking both armed impacts and unarmed collisions.
fn projectile_crossing(world: &StaticsWorld, from: Vec3, to: Vec3, t: f32) {
    // Include the placement broad phase: the sampled ray starts one unit beyond the box,
    // and a mesh plane can extend outside that box.
    let half_span = 1.25;
    let delta = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    let direction = delta.map(|distance| {
        if distance == 0.0 {
            0.0
        } else {
            distance.signum()
        }
    });
    let mut position = from;
    for ((coordinate, distance), unit) in position.iter_mut().zip(delta).zip(direction) {
        *coordinate += distance * t;
        *coordinate -= unit * half_span;
    }
    let state = ProjectileState {
        position,
        velocity: direction.map(|unit| unit * (2.0 * half_span) / TICK_SECONDS),
    };
    let endpoint = botzin_sim::ballistics::ballistic_tick(state, ENVIRONMENT).position;
    let expected = world.cast_hit(state.position, endpoint);
    assert!(
        expected.is_some(),
        "short entering segment must hit: {from:?} -> {to:?} t={t}, {position:?} -> {endpoint:?}"
    );
    let actual = flight_tick(world, state, ENVIRONMENT, 1, 1000, 0, None);
    assert!(
        matches!(
            actual, FlightTick::Impact { point, normal, .. }
            if Some((point, normal)) == expected.map(|hit| (hit.impact_point(), hit.normal))
        ),
        "projectile impact disagrees with world query: {actual:?}"
    );
    assert!(matches!(
        flight_tick(world, state, ENVIRONMENT, 1, 1000, 100, None),
        FlightTick::UnarmedCollision { .. }
    ));
}

/// All collision-bearing mission statics, interiors and server replicas retain their geometry through derivation;
/// short projectile ticks collide instead of tunnelling. Maps and placements come from content, never a hand-picked list.
#[test]
#[ignore = "reads original assets and runtime-derived documents from work/"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "assertions are the oracle; Result propagates missing asset errors"
)]
fn every_maps_scenery_blocks_projectiles_like_its_source() -> Check<()> {
    let content = fs::read(root().join("packages/game-schema/fixtures/content.mvp.json"))?;
    let pack: ContentPack = serde_json::from_slice(&content)?;
    for (id, map) in &pack.maps {
        let runtime = root().join("work/sim/dev").join(id);
        let terrain = map
            .terrain_file
            .as_ref()
            .map(|file| fs::read(root().join("work/assets/data/missions").join(file)))
            .transpose()?
            .unwrap_or_default();
        let source = world(map, &terrain, &original_library(&content, id)?)?;
        let reduced = world(
            map,
            &fs::read(runtime.join("terrain.ter"))?,
            &ShapeLibrary::from_blob(&fs::read(runtime.join("shapes.blob"))?)?,
        )?;
        assert_eq!(
            source.statics().len(),
            reduced.statics().len(),
            "{id}: statics and server replicas"
        );
        assert_eq!(
            source.interiors().len(),
            reduced.interiors().len(),
            "{id}: interiors"
        );
        let mut collisions = 0;
        for (index, (original, derived)) in
            source.statics().iter().zip(reduced.statics()).enumerate()
        {
            assert_eq!(
                original.shape().slots(),
                derived.shape().slots(),
                "{id}: static {index}"
            );
            assert_eq!(
                original.shape().plane_count(),
                derived.shape().plane_count(),
                "{id}: static {index}"
            );
            let mut hits = 0;
            segments(original.world_bounds(), |from, to| {
                let hit = original.cast_ray(from, to);
                assert_eq!(
                    hit,
                    derived.cast_ray(from, to),
                    "{id}: static {index}, {from:?} -> {to:?}"
                );
                if let Some(hit) = hit {
                    hits += 1;
                    projectile_crossing(&source, from, to, hit.t);
                    projectile_crossing(&reduced, from, to, hit.t);
                }
            });
            if original.shape().plane_count() > 0 {
                assert!(
                    hits > 0,
                    "{id}: static {index} has planes but no entering hit"
                );
                collisions += 1;
            }
        }
        for (index, (original, derived)) in source
            .interiors()
            .iter()
            .zip(reduced.interiors())
            .enumerate()
        {
            let mut hits = 0;
            segments(original.world_bounds(), |from, to| {
                let hit = original.cast_ray(from, to);
                assert_eq!(
                    hit,
                    derived.cast_ray(from, to),
                    "{id}: interior {index}, {from:?} -> {to:?}"
                );
                if let Some(hit) = hit {
                    hits += 1;
                    projectile_crossing(&source, from, to, hit.t);
                    projectile_crossing(&reduced, from, to, hit.t);
                }
            });
            assert!(hits > 0, "{id}: interior {index} has no entering hit");
            collisions += 1;
        }
        writeln!(
            std::io::stdout().lock(),
            "PASS {id}: {collisions} collision-bearing scenery objects; {} statics/replicas, {} interiors",
            source.statics().len(),
            source.interiors().len()
        )?;
    }
    Ok(())
}
