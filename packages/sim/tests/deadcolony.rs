//! T-238 oracle, simulation half: the sim on `deadcolony` (Dead Colony), after `metalworld_2.rs` (T-237), `swamp.rs`
//! (T-235, the `Lightning` target) and `replicator.rs` (T-230).
//!
//! Every map value comes from the content pack (`maps.deadcolony` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/deadcolony.mis`), and the tests that name a mission field check the content
//! against the decompiled mission itself (`work/scripts/decompiled/base/data/missions/deadcolony.mis`, cited
//! `M:<line>`). The bot boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from
//! constants here. No sim rule is specific to a map. What this map owns: eight scaled `InteriorInstance`s (`bda` x3,
//! `bdb` x2, `bdc` x2, `bdd`), two `TSStatic` cages, two `fxShapeReplicator`s (`rocks` with `Interactions 1`), a
//! `Lightning`, one live fog volume, no `WaterBlock`, no kill volume and no `emptySquares`.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `deadcolony.ter`,
//! the DIF and DTS files and the decompiled mission. So they run on the host only and are `#[ignore]`d in a clean
//! checkout. Run them with `cargo test -p botzin-sim --test deadcolony -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::{Attributes, Vec3};
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{MatchSettings, MatchState, TurnPhase};
use botzin_sim::access::turn_client_id;
use botzin_sim::damage_model::WorldBox;
use botzin_sim::events::{TickEvent, TickEventKind};
use botzin_sim::flight::BallisticFlight;
use botzin_sim::hazard::killing_volume;
use botzin_sim::lightning::{Rule, controlled_bot, pick_bot_target, server_point};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.deadcolony` holds the terrain placement, the 14 spawn spheres, the eight interiors, the two
/// statics and the two replicators.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "deadcolony";

/// `getTerrainLevel(%bestSpawn.position, %bestSpawn.Radius, "1", %ignoreCrowd)`
/// (`script:base/server/game.cs:1139`): a bot is placed 1 unit above the ground the spawn cast found.
const SPAWN_OFFSET: f32 = 1.0;

/// Ticks of the replayed match.
const TICKS: u32 = 4000;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The content pack.
fn content() -> Check<ContentPack> {
    Ok(serde_json::from_str(CONTENT)?)
}

/// `maps.deadcolony`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no deadcolony in the content")?)
}

/// The terrain of `deadcolony`, placed from the content alone (`M:57-68 terrainFile = "./deadcolony.ter"`).
fn terrain(pack: &ContentPack) -> Check<TerrainWorld> {
    let map = map(pack)?;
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

/// The shape and interior files of `deadcolony`: its statics, interiors and replicators, as the shell hands them to the sim.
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

/// `deadcolony` with its interiors, statics and the server's replicated rocks, as the shell builds it (`ffi.rs` `build`).
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    let map = map(pack)?;

    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map,
        &library(map)?,
    )?)
}

/// The decompiled `deadcolony.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/deadcolony.mis",
    ))?)
}

/// The `field = "value";` lines of the mission object whose header line is `new <header> {`, up to its `};`.
fn mission_object(text: &str, header: &str) -> Check<HashMap<String, String>> {
    let opening = format!("new {header} {{");
    let mut lines = text
        .lines()
        .skip_while(|line| line.trim() != opening)
        .skip(1);
    let mut fields = HashMap::new();

    for line in lines.by_ref() {
        let line = line.trim();

        if line == "};" {
            return Ok(fields);
        }
        if let Some((key, value)) = line.split_once(" = ") {
            let value = value.trim_end_matches(';').trim_matches('"');
            let _ = fields.insert(key.to_owned(), value.to_owned());
        }
    }
    Err(format!("no object {header} in deadcolony.mis").into())
}

/// Every object whose header line starts with `new <class>(`, in file order, as its fields (two spheres share the
/// name `spawnpoint_6`, so a lookup by name cannot tell them apart).
fn mission_objects(text: &str, class: &str) -> Vec<HashMap<String, String>> {
    let prefix = format!("new {class}(");
    let mut objects = Vec::new();
    let mut lines = text.lines();

    while let Some(line) = lines.next() {
        if !line.trim().starts_with(&prefix) {
            continue;
        }
        let mut fields = HashMap::new();

        for inner in lines.by_ref() {
            let inner = inner.trim();

            if inner == "};" {
                break;
            }
            if let Some((key, value)) = inner.split_once(" = ") {
                let value = value.trim_end_matches(';').trim_matches('"');
                let _ = fields.insert(key.to_owned(), value.to_owned());
            }
        }
        objects.push(fields);
    }
    objects
}

/// A mission field as floats.
fn floats(fields: &HashMap<String, String>, key: &str) -> Check<Vec<f32>> {
    fields
        .get(key)
        .ok_or_else(|| format!("no field {key}"))?
        .split_whitespace()
        .map(|word| Ok(word.parse::<f32>()?))
        .collect()
}

/// `M:9-15` (`MissionArea`), `M:56-66` (`TerrainBlock`): the content places the block at `-1024 -1024 0` with 8-unit
/// squares and, the mission setting no `emptySquares`, no hole (T-224's optional field); the area is `-88 -296 384 384`
/// with `bottom 0`; the mission has no `WaterBlock` and no `Trigger`, so the content carries no water and no kill volume;
/// `windVelocity` (`M:36`) is the content's `skyWind`.
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_content_places_the_terrain_and_the_area_from_the_mission() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let text = mission()?;
    let block = mission_object(&text, "TerrainBlock(Terrain)")?;
    let area = mission_object(&text, "MissionArea(MissionArea)")?;
    let sky = mission_object(&text, "Sky(Sky)")?;

    let terrain = map.terrain.as_ref().ok_or("no terrain")?;
    assert_eq!(floats(&block, "position")?, terrain.position.to_vec());
    assert_eq!(
        floats(&block, "squareSize")?,
        vec![f32::from(terrain.square_size)]
    );
    assert!(!block.contains_key("emptySquares"));
    assert_eq!(terrain.empty_squares.len(), 0);
    assert_eq!(
        block.get("terrainFile").map(String::as_str),
        Some("./deadcolony.ter")
    );
    assert_eq!(map.terrain_file.as_deref(), Some("deadcolony.ter"));
    assert_eq!(floats(&area, "Area")?, map.mission_area.area.to_vec());
    assert_eq!(floats(&area, "bottom")?, vec![map.mission_area.bottom]);
    assert_eq!(
        floats(&area, "flightCeiling")?,
        vec![map.mission_area.flight_ceiling]
    );
    assert_eq!(
        floats(&area, "hardCeiling")?,
        vec![map.mission_area.hard_ceiling]
    );
    assert!(!text.contains("new WaterBlock("));
    assert!(!text.contains("new Trigger("));
    assert!(map.water.is_empty() && map.kill_volumes.is_empty());
    assert_eq!(floats(&sky, "windVelocity")?, map.sky_wind.to_vec());
    Ok(())
}

/// `M:429-485`: the eight `InteriorInstance`s (`bda` x3 and `bdc` x2 and `bdb`, `bdd` in the `buildings` group, the second
/// `bdb` outside it at `M:479`) are in the content as the mission has them, in file order: the DIF key (the
/// `~/data/interiors/` prefix dropped), the position, the scale (0.5, 0.7 or 1) and the axis-angle rotation; the world holds
/// eight interior objects, each box inside the interior's own bounds moved, scaled and turned; the two `TSStatic`s
/// (`M:405-428`) are in the content too.
#[test]
#[ignore = "reads the original DIF, DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_eight_scaled_interior_instances_come_from_the_mission() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let text = mission()?;
    let objects = mission_objects(&text, "InteriorInstance");
    let mut counts: HashMap<&str, u32> = HashMap::new();

    assert_eq!(objects.len(), 8);
    assert_eq!(map.interiors.len(), 8);
    assert_eq!(world.interiors().len(), 8);
    for (placed, fields) in map.interiors.iter().zip(&objects) {
        let file = fields.get("interiorFile").ok_or("no interiorFile")?;

        assert_eq!(
            file.strip_prefix("~/data/interiors/"),
            Some(placed.interior.as_str())
        );
        assert_eq!(floats(fields, "position")?, placed.position.to_vec());
        assert_eq!(floats(fields, "scale")?, placed.scale.to_vec());
        assert_eq!(floats(fields, "rotation")?, placed.rotation.to_vec());
        assert_eq!(
            fields.get("showTerrainInside").map(String::as_str),
            Some("0")
        );
        *counts.entry(placed.interior.as_str()).or_default() += 1;
    }
    assert_eq!(
        counts,
        HashMap::from([
            ("buildings/building_a/bda.dif", 3),
            ("buildings/building_b/bdb.dif", 2),
            ("buildings/building_c/bdc.dif", 2),
            ("buildings/building_d/bdd.dif", 1),
        ])
    );
    let scales: Vec<f32> = map.interiors.iter().map(|placed| placed.scale[0]).collect();

    assert_eq!(scales, [0.5, 0.7, 0.5, 0.5, 0.5, 0.5, 1.0, 1.0]);
    for object in world.interiors() {
        let [low, high] = object.world_bounds();

        assert!(
            (0..3).all(|axis| low[axis] < high[axis]),
            "{low:?} {high:?}"
        );
    }
    let statics = mission_objects(&text, "TSStatic");

    assert_eq!(statics.len(), 2);
    assert_eq!(map.statics.len(), 2);
    for (placed, fields) in map.statics.iter().zip(&statics) {
        assert_eq!(floats(fields, "position")?, placed.position.to_vec());
        assert_eq!(
            fields.get("shapeName").map(String::as_str),
            Some("~/data/shapes/Rubble/ChunkOBars/chunkobars.dts")
        );
    }
    Ok(())
}

/// `M:67-278`: the 14 spawn spheres are in the content as the mission has them, seven per team, and every sphere's cast
/// (`game.cs:617-622`: from `z + floor(r)` down to `z - floor(8r)`, the sphere's own `z` kept when it misses) leaves a
/// bot on a surface of the world, not inside the terrain: the sphere centre is above the ground under it.
#[test]
#[ignore = "reads the original DIF, DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; the Result only carries setup failures; the counts are printed for the task log"
)]
fn the_spawns_come_from_the_mission_and_stand_above_the_ground() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let objects = mission_objects(&mission()?, "SpawnSphere");
    let mut teams = [0_u32; 2];
    let (mut cast_hits, mut on_interior) = (0_u32, 0_u32);

    assert_eq!(map.spawns.len(), 14);
    assert_eq!(objects.len(), 14);
    for (sphere, fields) in map.spawns.iter().zip(&objects) {
        assert_eq!(floats(fields, "position")?, sphere.position.to_vec());
        assert_eq!(floats(fields, "Radius")?, vec![sphere.radius]);
        assert_eq!(floats(fields, "team")?, vec![f32::from(sphere.team)]);
        let [x, y, z] = sphere.position;
        let ground = world.ground_height(x, y).ok_or("no ground")?;

        assert!(
            ground < z,
            "{}: centre {z} under the ground {ground}",
            sphere.name
        );
        let hit = world.cast_segment(
            [x, y, z + sphere.radius.floor()],
            [x, y, z - (sphere.radius * 8.0).floor()],
        );

        if let Some(hit) = hit {
            cast_hits += 1;
            on_interior += u32::from(hit[2] > ground + 0.01);
        }
        teams[usize::from(sphere.team - 1)] += 1;
    }
    println!("deadcolony spawns: {cast_hits} of 14 casts hit, {on_interior} on an interior");
    assert_eq!(teams, [7, 7]);
    assert!(cast_hits > 0, "no spawn cast reaches a surface");
    Ok(())
}

/// `M:339-403`, `fxShapeReplicator(rocks)` and `(LittleRocks)`: the content carries the mission's fields (seed, counts,
/// radii, scales, the slope, `Interactions`, the `Allow*` flags and `OffsetZ`); only `rocks` (`Interactions 1`) puts
/// statics into the server's container (`bin:0x4fa8e0`), after the mission's two `TSStatic`s, and each of them is solid:
/// a ray down the middle of its world box meets it and the world's own cast reaches it. A bot dropped on a rock stands on it
/// (the box and a rock polygon meet). The placement itself is pinned by `replicator.rs` (T-230).
#[test]
#[ignore = "reads the original DIF, DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; the Result only carries setup failures; the counts are printed for the task log"
)]
fn the_replicator_rocks_come_from_the_mission_and_collide() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let text = mission()?;
    let [rocks, little] = map.replicators.as_slice() else {
        return Err("deadcolony has two replicators".into());
    };

    for (placed, header) in [
        (rocks, "fxShapeReplicator(rocks)"),
        (little, "fxShapeReplicator(LittleRocks)"),
    ] {
        let fields = mission_object(&text, header)?;

        assert_eq!(floats(&fields, "position")?, placed.position.to_vec());
        assert_eq!(
            floats(&fields, "Seed")?,
            vec![placed.seed.to_string().parse::<f32>()?]
        );
        assert_eq!(
            floats(&fields, "ShapeCount")?,
            vec![placed.shape_count.to_string().parse::<f32>()?]
        );
        assert_eq!(
            floats(&fields, "ShapeRetries")?,
            vec![placed.shape_retries.to_string().parse::<f32>()?]
        );
        assert_eq!(
            floats(&fields, "OuterRadiusX")?[0],
            placed.outer_radius[0].to_string().parse::<f32>()?
        );
        assert_eq!(
            floats(&fields, "OuterRadiusY")?[0],
            placed.outer_radius[1].to_string().parse::<f32>()?
        );
        assert_eq!(
            floats(&fields, "AllowedTerrainSlope")?[0],
            placed.allowed_terrain_slope.to_string().parse::<f32>()?
        );
        assert_eq!(
            floats(&fields, "OffsetZ")?[0],
            placed.offset_z.to_string().parse::<f32>()?
        );
        assert_eq!(
            floats(&fields, "ShapeScaleMin")?,
            placed.shape_scale_min.to_vec()
        );
        assert_eq!(
            floats(&fields, "ShapeScaleMax")?,
            placed.shape_scale_max.to_vec()
        );
        assert_eq!(
            floats(&fields, "ShapeRotateMax")?,
            placed.shape_rotate_max.to_vec()
        );
        assert_eq!(
            floats(&fields, "Interactions")?[0] > 0.5,
            placed.interactions
        );
        assert_eq!(
            floats(&fields, "AlignToTerrain")?[0] > 0.5,
            placed.align_to_terrain
        );
        assert_eq!(
            floats(&fields, "AllowOnStatics")?[0] > 0.5,
            placed.allow_on_statics
        );
        assert_eq!(
            floats(&fields, "AllowOnInteriors")?[0] > 0.5,
            placed.allow_on_interiors
        );
    }
    assert!(rocks.interactions && !little.interactions);
    let server = world.statics().get(map.statics.len()..).ok_or("no rocks")?;

    assert!(
        server.len() > 90 && server.len() <= 100,
        "{} server rocks",
        server.len()
    );
    let mut solid = 0_usize;

    for rock in server {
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
        "deadcolony: {} server rocks, {solid} solid down their middle",
        server.len()
    );
    assert!(
        solid * 10 >= server.len() * 8,
        "{solid} of {}",
        server.len()
    );
    Ok(())
}

/// `M:534-548` (`Lightning(LightBoltz)`, `dataBlock "LightningStorm"`): the rule is read from the mission (5 a minute, box
/// `400 400 800` at `106.038 -101.95 320.3`, `strikeRadius 30`, `chanceToHitTarget 1`), and the strike point of every
/// index lies inside the object's box in x and y (`Lightning::strikeRandomPoint`, `bin:0x503960`). The strike ends on the
/// turn client's bot when its box is under the point and nothing roofs it (`pick_bot_target`, T-203/T-235), and the
/// same point over a building's roof (the ray meets a surface above the bot) strikes nothing.
#[test]
#[ignore = "reads the original DIF, DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_lightning_comes_from_the_mission_and_strikes_the_controlled_bot() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let object = mission_object(&mission()?, "Lightning(LightBoltz)")?;
    let one =
        |key: &str| -> Check<f32> { Ok(*floats(&object, key)?.first().ok_or("empty field")?) };
    let triple =
        |key: &str| -> Check<Vec3> { Ok(<[f32; 3]>::try_from(floats(&object, key)?.as_slice())?) };
    let quad = |key: &str| -> Check<[f32; 4]> {
        Ok(<[f32; 4]>::try_from(floats(&object, key)?.as_slice())?)
    };
    let rule = Rule {
        strikes_per_minute: 5,
        strike_width: one("strikeWidth")?,
        strike_radius: one("strikeRadius")?,
        chance_to_hit_target: one("chanceToHitTarget")?,
        bolt_start_radius: one("boltStartRadius")?,
        position: triple("position")?,
        scale: triple("scale")?,
        color: quad("color")?,
        fade_color: quad("fadeColor")?,
        ..Rule::stock()
    };

    assert_eq!(rule.position, [106.038, -101.95, 320.3]);
    assert_eq!(rule.scale, [400.0, 400.0, 800.0]);
    assert_eq!(
        object.get("dataBlock").map(String::as_str),
        Some("LightningStorm")
    );
    assert_eq!(floats(&object, "strikesPerMinute")?, vec![5.0]);
    assert_eq!(rule.chance_to_hit_target.to_bits(), 1.0_f32.to_bits());
    let seed = [31_u32, 32];

    for index in 0..200 {
        let [x, y] = server_point(seed, index, &rule);

        assert!(
            (rule.position[0] - 200.0..=rule.position[0] + 200.0).contains(&x)
                && (rule.position[1] - 200.0..=rule.position[1] + 200.0).contains(&y),
            "strike {index} at ({x}, {y}) is outside the box"
        );
    }
    let (mut state, _) = start_match(&pack, &world, &config(seed), &clients())?;
    let ground = |from: Vec3, to: Vec3| world.cast(from, to).map(|hit| hit.point[2]);

    for _ in 0..2000 {
        if state.turn.phase == TurnPhase::Active {
            break;
        }
        let input = TickInputs {
            tick: state.tick + 1,
            inputs: Vec::new(),
        };

        let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
    }
    assert_eq!(state.turn.phase, TurnPhase::Active);
    let held = controlled_bot(&state).ok_or("the turn client controls no bot")?;
    let other = state
        .bots
        .iter()
        .find(|bot| bot.id != held)
        .map(|bot| bot.id)
        .ok_or("no second bot")?;
    let height = pack
        .bots
        .get("Bot01Shape")
        .ok_or("no Bot01Shape")?
        .armor
        .bounding_box[2];
    let index = 0_u32;
    let [px, py] = server_point(seed, index, &rule);
    let floor = world.ground_height(px, py).unwrap_or(0.0);
    let place = |state: &mut MatchState, id: u32, x: f32, y: f32, z: f32| {
        if let Some(bot) = state.bots.iter_mut().find(|bot| bot.id == id) {
            bot.position = [x, y, z];
        }
    };

    place(&mut state, held, px, py, floor + 1.0);
    place(&mut state, other, px + 400.0, py, floor + 1.0);
    let target = pick_bot_target(&state, &pack, seed, index, &rule, &ground)
        .ok_or("the controlled bot under the strike was not struck")?;

    assert_eq!(target, [px, py, floor + 1.0 + height * 0.5]);
    let roof = |_: Vec3, _: Vec3| Some(floor + 30.0);

    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &roof),
        None
    );
    place(
        &mut state,
        held,
        px + rule.strike_radius + 40.0,
        py,
        floor + 1.0,
    );
    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &ground),
        None
    );
    Ok(())
}

/// `M:16-45`, the sky's fog: one live volume `700 0 700` (`fogStorm1 0`, visible distance 700 between heights 0 and 700),
/// `fogVolume2` and `3` are `0 0 0` (a visible distance of 0 ends the list, T-204), colours `0.45 0.45 0.35 1`, the sky
/// fog `fogDistance 55` of colour `0.43 0.43 0.35 1`, `visibleDistance 800`, three cloud layers (`cloudHeightPer`
/// .5/.2/.1, `cloudSpeed1..3` .011/.015/.004) and `sky_wz.dml`.
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_sky_has_one_live_fog_volume_and_three_cloud_layers_in_the_mission() -> Check<()> {
    let text = mission()?;
    let sky = mission_object(&text, "Sky(Sky)")?;

    assert_eq!(floats(&sky, "fogVolume1")?, vec![700.0, 0.0, 700.0]);
    assert_eq!(floats(&sky, "fogVolume2")?, vec![0.0, 0.0, 0.0]);
    assert_eq!(floats(&sky, "fogVolume3")?, vec![0.0, 0.0, 0.0]);
    assert_eq!(floats(&sky, "fogStorm1")?, vec![0.0]);
    assert_eq!(
        floats(&sky, "fogVolumeColor1")?,
        vec![0.45, 0.45, 0.35, 1.0]
    );
    assert!(!sky.contains_key("fogVolume4"));
    assert_eq!(floats(&sky, "fogColor")?, vec![0.43, 0.43, 0.35, 1.0]);
    assert_eq!(floats(&sky, "fogDistance")?, vec![55.0]);
    assert_eq!(floats(&sky, "visibleDistance")?, vec![800.0]);
    assert_eq!(
        [
            floats(&sky, "cloudSpeed1")?[0],
            floats(&sky, "cloudSpeed2")?[0],
            floats(&sky, "cloudSpeed3")?[0]
        ],
        [0.011, 0.015, 0.004]
    );
    assert_eq!(
        [
            floats(&sky, "cloudHeightPer[\"0\"]")?[0],
            floats(&sky, "cloudHeightPer[\"1\"]")?[0],
            floats(&sky, "cloudHeightPer[\"2\"]")?[0]
        ],
        [0.5, 0.2, 0.1]
    );
    assert_eq!(
        sky.get("materialList").map(String::as_str),
        Some("~/data/skies/deadcolony/sky_wz.dml")
    );
    Ok(())
}

/// The match start on `deadcolony` is deterministic and uses the map's data: the same seed gives the same state hash twice,
/// every bot stands on the surface the world reports under it plus the spawn offset or keeps its sphere's `z` when the
/// cast missed (`game.cs:617-622`), within the jitter of one of its team's spheres (`pickSpawn`, `game.cs:1062`), and
/// outside any kill volume (there is none). Checked over 64 seeds.
#[test]
#[ignore = "reads the original DIF, DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_deadcolony_deterministically() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;

    for n in 0..64_u32 {
        let seed = [7, n];
        let (state, events) = start_match(&pack, &world, &config(seed), &clients())?;
        let (again, again_events) = start_match(&pack, &world, &config(seed), &clients())?;

        assert_eq!(state.map_id, MAP);
        assert_eq!(state_hash(&state), state_hash(&again), "seed {seed:?}");
        assert_eq!(events, again_events);
        assert_eq!(state.bots.len(), 2);
        for bot in &state.bots {
            let [x, y, z] = bot.position;
            let own = state
                .clients
                .iter()
                .find(|client| client.id == bot.client_id)
                .ok_or("no client")?
                .team;
            // `%rndTeam = $Game::TeamMix ? %this.team == 1.0 ? 2 : 1 : %this.team` (`game.cs:1084`).
            let team = match (state.team_mix, own) {
                (false, _) => own,
                (true, 1) => 2,
                (true, _) => 1,
            };
            let size = pack
                .bots
                .get(&bot.def_id)
                .ok_or("no bot def")?
                .armor
                .bounding_box;
            let body = WorldBox::player(bot.position, size);
            let ground = world.ground_height(x, y).ok_or("no ground under a bot")?;
            let sphere = map
                .spawns
                .iter()
                .find(|sphere| {
                    sphere.team == team
                        && (x - sphere.position[0]).abs() <= sphere.radius + 1e-3
                        && (y - sphere.position[1]).abs() <= sphere.radius + 1e-3
                })
                .ok_or_else(|| format!("seed {seed:?}: ({x}, {y}) is in no team {team} sphere"))?;
            let hit = world.cast_segment(
                [x, y, z],
                [x, y, z - (sphere.radius * 8.0).floor() - SPAWN_OFFSET],
            );

            assert!(
                hit.is_none_or(|hit| (hit[2] + SPAWN_OFFSET - z).abs() < 1e-3) || z >= ground,
                "seed {seed:?}: a bot at {z} over {hit:?}"
            );
            assert!(
                z >= ground,
                "seed {seed:?}: a bot at {z} under the ground {ground}"
            );
            assert!(killing_volume(map, &body).is_none());
        }
    }
    Ok(())
}

/// Two clients on opposite teams, as the shell's hot-seat setup names them (`hotSeatSetup`,
/// `apps/game/src/scenes/match/sim/match-setup.ts`).
fn clients() -> Vec<ClientSetup> {
    [(0_u8, 1_u8, true), (1, 2, false)]
        .into_iter()
        .map(|(id, team, is_admin)| ClientSetup {
            id,
            team,
            is_admin,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: None,
        })
        .collect()
}

/// The match configuration on `deadcolony` with `seed`.
fn config(seed: [u32; 2]) -> MatchConfig {
    MatchConfig {
        map_id: MAP.to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed,
    }
}

/// One recorded run: the inputs, the hash after every tick and the events.
struct Run {
    /// The state at tick 0.
    initial: MatchState,
    /// The inputs of every tick.
    inputs: Vec<TickInputs>,
    /// The hash after every tick.
    hashes: Vec<u64>,
    /// Every event.
    events: Vec<TickEvent>,
}

/// Plays [`TICKS`] ticks on `deadcolony`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
/// ticks into its turn, and aims differently every turn (the input script of `rollback_terrain.rs`).
fn play(pack: &ContentPack, world: &StaticsWorld, seed: [u32; 2]) -> Check<Run> {
    let (initial, mut events) = start_match(pack, world, &config(seed), &clients())?;
    let mut state = initial.clone();
    let mut inputs = Vec::new();
    let mut hashes = Vec::new();
    let mut active_since: Option<u32> = None;

    for _ in 0..TICKS {
        let tick = state.tick + 1;
        let yaw = f32::from(u8::try_from(state.turn.turn_num % 7)?) * 0.9;
        let pitch = 0.2 + f32::from(u8::try_from(state.turn.turn_num % 5)?) * 0.15;
        let active = turn_client_id(&state);
        let firing = match (state.turn.phase, active_since, active) {
            (TurnPhase::Active, Some(since), Some(id))
                if (since + 2..since + 14).contains(&tick) =>
            {
                Some(id)
            }
            _ => None,
        };
        let input = TickInputs {
            tick,
            inputs: state
                .clients
                .iter()
                .map(|client| ClientInput {
                    client_id: client.id,
                    axes: [0.0; 3],
                    yaw,
                    pitch,
                    fire: firing == Some(client.id),
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: (matches!(
                        state.turn.phase,
                        TurnPhase::Starting | TurnPhase::Active
                    ) && botzin_sim::tick::active_client(&state) == Some(client.id))
                    .then_some(0),
                })
                .collect(),
        };
        let reported = tick_with(pack, &mut state, &input, world, &BallisticFlight)?;

        for event in &reported {
            if matches!(
                &event.kind,
                TickEventKind::Phase {
                    to: TurnPhase::Active,
                    ..
                }
            ) {
                active_since = Some(event.tick);
            }
        }
        events.extend(reported);
        hashes.push(state_hash(&state));
        inputs.push(input);
    }
    Ok(Run {
        initial,
        inputs,
        hashes,
        events,
    })
}

/// INV-NET-002 and INV-DATA-001 on `deadcolony`: a 4000-tick match with shots over the interiors, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_deadcolony_replays_deterministically() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let reference = play(&pack, &world, [31, 32])?;
    let explosions = reference
        .events
        .iter()
        .filter(|event| {
            matches!(
                &event.kind,
                TickEventKind::Game(GameEvent::Explosion { .. })
            )
        })
        .count();

    println!("deadcolony: {explosions} explosions in {TICKS} ticks");
    assert!(explosions >= 1, "no shot exploded");
    let report = sync_test(
        &pack,
        &reference.initial,
        &reference.inputs,
        1,
        &world,
        &BallisticFlight,
    )?;

    assert_eq!(report.resimulated_ticks, u64::from(TICKS));
    assert_eq!(report.hashes, reference.hashes, "rollback changed a hash");
    let again = play(&pack, &world, [31, 32])?;

    assert_eq!(again.hashes, reference.hashes, "two runs differ");
    assert_eq!(again.events, reference.events, "two runs' events differ");
    Ok(())
}
