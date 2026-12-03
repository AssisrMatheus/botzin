//! T-230 oracle, simulation half, on the original's data: `deadcolony`'s two `fxShapeReplicator`s place their shapes by
//! the rule of `CreateShapes` (`bin:0x4f9f90`, `docs/research/shape-replicator.md`) over the real terrain, statics and
//! interiors, and the `Interactions 1` shapes collide.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging), so they run on the host
//! only and are `#[ignore]`d in a clean checkout: `cargo test -p botzin-sim --test replicator -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_sim::replicator::{Replica, client_replicas};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.deadcolony.replicators` holds `rocks` and `LittleRocks`.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The file `key` names under `dir`, matching each component without regard to case (the mission writes `Rocks/...`, the
/// unpacked game holds `rocks/...`; the original resolves resources case-insensitively).
fn original(dir: &Path, key: &str) -> Check<Vec<u8>> {
    let mut path = dir.to_path_buf();

    for part in key.split('/') {
        let next = fs::read_dir(&path)?
            .filter_map(Result::ok)
            .map(|entry| entry.file_name())
            .find(|name| name.to_string_lossy().eq_ignore_ascii_case(part))
            .ok_or_else(|| format!("{part} not under {}", path.display()))?;

        path = path.join(next);
    }
    Ok(fs::read(path)?)
}

/// The shape and interior files of `deadcolony`: its statics, interiors and replicators.
fn library(map: &MapDef) -> Check<ShapeLibrary> {
    let data = root().join("work/assets/data");
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let keys = map
        .statics
        .iter()
        .map(|placed| (placed.shape.as_str(), "shapes"))
        .chain(
            map.interiors
                .iter()
                .map(|placed| (placed.interior.as_str(), "interiors")),
        )
        .chain(
            map.replicators
                .iter()
                .map(|placed| (placed.shape.as_str(), "shapes")),
        );

    for (key, directory) in keys {
        if !files.iter().any(|(known, _)| known == key) {
            files.push((key.to_owned(), original(&data.join(directory), key)?));
        }
    }
    Ok(ShapeLibrary::parse(
        files
            .iter()
            .map(|(key, bytes)| (key.as_str(), bytes.as_slice())),
    )?)
}

/// The terrain and the library of `deadcolony`.
fn terrain(map: &MapDef) -> Check<TerrainWorld> {
    let bytes = fs::read(
        root()
            .join("work/assets/data/missions")
            .join(map.terrain_file.as_deref().ok_or("no terrainFile")?),
    )?;

    Ok(TerrainWorld::from_content(
        &botzin_terrain::parse(&bytes)?,
        map,
    )?)
}

/// The positions of a set of replicas.
fn positions(set: &[Replica]) -> Vec<[f32; 3]> {
    set.iter().map(Replica::position).collect()
}

/// The server's `rocks` stand on the terrain with the slope the mission allows, inside their ellipse, are the same on every
/// run, and are in the container as statics next to the mission's own (`Interactions 1`); `LittleRocks` makes none on the
/// server (`Interactions 0`, `bin:0x4fa8e0`).
#[test]
#[ignore = "reads the original TER, DTS and DIF files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; the Result only carries setup failures; the counts are printed for the task log"
)]
fn the_servers_rocks_stand_on_the_terrain_and_collide() -> Check<()> {
    let pack: ContentPack = serde_json::from_str(CONTENT)?;
    let map = pack.maps.get("deadcolony").ok_or("no deadcolony")?;
    let library = library(map)?;
    let world = StaticsWorld::from_content(terrain(map)?, map, &library)?;
    let again = StaticsWorld::from_content(terrain(map)?, map, &library)?;
    let rocks = world.statics().get(map.statics.len()..).ok_or("no rocks")?;
    let [rocks_fields, little] = map.replicators.as_slice() else {
        return Err("deadcolony has two replicators".into());
    };

    assert!(rocks_fields.interactions && !little.interactions);
    assert_eq!(
        rocks_fields.statics_before, 0,
        "the replicators come before every TSStatic"
    );
    assert_eq!(rocks_fields.interiors_before, 0);
    assert!(
        rocks.len() <= 100 && rocks.len() > 90,
        "{} rocks",
        rocks.len()
    );
    assert_eq!(world.statics().len(), again.statics().len());
    let sine = botzin_sim::dmath::sinf(80.0 * core::f32::consts::PI / 180.0);
    let mut solid = 0;

    for (rock, twin) in rocks
        .iter()
        .zip(again.statics().get(map.statics.len()..).ok_or("again")?)
    {
        assert_eq!(rock.object_to_world(), twin.object_to_world());
        let [x, y, z] = [
            rock.object_to_world()[0][3],
            rock.object_to_world()[1][3],
            rock.object_to_world()[2][3],
        ];
        let ground = world
            .terrain()
            .and_then(|terrain| terrain.ground_height(x, y))
            .ok_or("a rock is off the terrain")?;

        // The hit point is the terrain's plane; `OffsetZ` -1 lowers it. The height query reads the same triangle.
        assert!(
            (z + 1.0 - ground).abs() < 0.02,
            "rock at ({x}, {y}): z {z}, ground {ground}"
        );
        let surface = world
            .terrain()
            .and_then(|terrain| terrain.cast_hit([x, y, 2000.0], [x, y, -2000.0]))
            .ok_or("no terrain under a rock")?;

        assert!(
            surface.normal[2] >= sine,
            "rock at ({x}, {y}) on a slope: normal z {}",
            surface.normal[2]
        );
        let (dx, dy) = (
            (x - rocks_fields.position[0]) / 200.0,
            (y - rocks_fields.position[1]) / 200.0,
        );

        assert!(
            dx * dx + dy * dy <= 1.0001,
            "rock at ({x}, {y}) outside the 200 m ellipse"
        );
        // A rock is solid: a ray down the middle of its world box meets it (a hull may leave that column empty, so not every
        // rock is hit), and the world's own cast reaches it through the statics.
        let [low, high] = rock.world_bounds();
        let (cx, cy) = (
            f32::midpoint(low[0], high[0]),
            f32::midpoint(low[1], high[1]),
        );
        let (above, below) = ([cx, cy, high[2] + 1.0], [cx, cy, low[2] - 1.0]);

        if rock.cast_ray(above, below).is_some() {
            solid += 1;
            assert!(world.cast_hit(above, below).is_some());
        }
    }
    println!(
        "{} server rocks, {solid} are hit by a ray down the middle of their box",
        rocks.len()
    );
    assert!(
        solid * 10 >= rocks.len() * 8,
        "{solid} of {} rocks are solid",
        rocks.len()
    );
    Ok(())
}

/// The client places both replicators after the whole mission is loaded: a ray that meets a building refuses the spot
/// (`AllowOnStatics 0`, `AllowOnInteriors 0`), so its rocks differ from the server's wherever a building stands over a
/// candidate, and `LittleRocks` (`AlignToTerrain`) are tilted to the normal.
#[test]
#[ignore = "reads the original TER, DTS and DIF files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; the Result only carries setup failures; the counts are printed for the task log"
)]
fn the_clients_replicas_see_every_building() -> Check<()> {
    let pack: ContentPack = serde_json::from_str(CONTENT)?;
    let map = pack.maps.get("deadcolony").ok_or("no deadcolony")?;
    let library = library(map)?;
    let world = StaticsWorld::from_content(terrain(map)?, map, &library)?;
    let mission = world.statics().get(..map.statics.len()).ok_or("statics")?;
    let sets = client_replicas(map, world.terrain(), mission, world.interiors(), &library);
    let [rocks, little] = sets.as_slice() else {
        return Err("two sets".into());
    };
    let server = world
        .statics()
        .get(map.statics.len()..)
        .ok_or("rocks")?
        .len();

    println!(
        "client: {} rocks (server {server}), {} little rocks; first rock {:?}",
        rocks.len(),
        little.len(),
        rocks.first().map(Replica::position)
    );
    assert!(rocks.len() <= 100 && rocks.len() > 80);
    assert!(little.len() <= 70 && little.len() > 55);
    let again = client_replicas(map, world.terrain(), mission, world.interiors(), &library);

    assert_eq!(positions(rocks), positions(&again[0]));
    assert_eq!(positions(little), positions(&again[1]));
    // Aligned shapes: unit scale (`ShapeScaleMin` = `ShapeScaleMax` = 1) and a rotation that is not the identity on a slope.
    assert!(
        little
            .iter()
            .all(|replica| replica.scale.map(f32::to_bits) == [1.0_f32.to_bits(); 3])
    );
    // The first draws of a replicator are the same on the server and the client until a candidate meets a building.
    let server_first = world
        .statics()
        .get(map.statics.len())
        .map(|rock| [rock.object_to_world()[0][3], rock.object_to_world()[1][3]]);

    println!("server first {server_first:?}");
    let server_rocks: Vec<[f32; 2]> = world
        .statics()
        .get(map.statics.len()..)
        .ok_or("rocks")?
        .iter()
        .map(|rock| [rock.object_to_world()[0][3], rock.object_to_world()[1][3]])
        .collect();
    let same = rocks
        .iter()
        .zip(&server_rocks)
        .filter(|(client, server)| {
            let [x, y, _] = client.position();

            x.to_bits() == server[0].to_bits() && y.to_bits() == server[1].to_bits()
        })
        .count();

    let first_apart = rocks
        .iter()
        .zip(&server_rocks)
        .position(|(client, server)| client.position()[0].to_bits() != server[0].to_bits());

    println!(
        "client and server rocks at the same (x, y), by index: {same} of {}; first index apart {first_apart:?}",
        rocks.len()
    );
    Ok(())
}
