//! T-236 oracle, simulation half: the sim on `world_3` (Water World), copied from `world_5.rs` (T-233).
//!
//! Every map value comes from the content pack (`maps.world_3` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/world_3.mis`), and the tests that name a mission field check the content against
//! the decompiled mission itself (`work/scripts/decompiled/base/data/missions/world_3.mis`, cited `M:<line>`). The bot
//! boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from constants here. No sim rule
//! is specific to a map: the same `TerrainWorld`, `StaticsWorld`, fluid mask, spawn, container and hazard code that the
//! `world_1` and `Islands` tests pin runs here on other data. What is new on this map is that every spawn lies under
//! the surface of the one `OceanWater` block (surface 291.8, spawns about 135 to 147), so the whole match is played
//! at water coverage 1, and that its `DeepWater` kill volume lies far below the seabed of the mission area.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `world_3.ter`,
//! the statics' DTS files and the decompiled mission. So they run on the host only and are
//! `#[ignore]`d in a clean checkout. Run them with `cargo test -p botzin-sim --test world_3 -- --ignored --nocapture`.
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
use botzin_sim::hazard::{
    kill_volume_box, killing_volume, point_submerged, update_container, water_coverage,
    water_rectangle, water_surface_z,
};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.world_3` holds the terrain placement, the 20 spawn spheres, the 14 statics, the water
/// block and the kill volume.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "world_3";

/// `fixedToFloat`: a raw `.ter` height is 11.5 fixed point (stock `terrData.h:430`, `bin:0x7232d0` reads the
/// double `0.03125`; the same constant `TerrainWorld` uses).
const HEIGHT_SCALE: f32 = 0.031_25;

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

/// `maps.world_3`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no world_3 in the content")?)
}

/// The parsed `world_3.ter` (`maps.world_3.terrainFile`, `M:61 terrainFile = "./world_3.ter"`).
fn ter(pack: &ContentPack) -> Check<botzin_terrain::Terrain> {
    let file = map(pack)?.terrain_file.as_deref().ok_or("no terrainFile")?;
    let bytes = fs::read(root().join("work/assets/data/missions").join(file))?;

    Ok(botzin_terrain::parse(&bytes)?)
}

/// The terrain of `world_3`, placed from the content alone.
fn terrain(pack: &ContentPack) -> Check<TerrainWorld> {
    Ok(TerrainWorld::from_content(&ter(pack)?, map(pack)?)?)
}

/// The original DTS files of the map's statics, read from `work/assets/data/shapes/`.
fn library(pack: &ContentPack) -> Check<ShapeLibrary> {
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

    Ok(ShapeLibrary::parse(
        files.iter().map(|(key, bytes)| (*key, bytes.as_slice())),
    )?)
}

/// `world_3` with its statics, as the shell builds it (`ffi.rs` `build`).
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library(pack)?,
    )?)
}

/// The decompiled `world_3.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/world_3.mis",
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
    Err(format!("no object {header} in world_3.mis").into())
}

/// Every object whose header line starts with `new <class>(`, in file order, as its fields (two spheres share the
/// name, so a lookup by name cannot tell them apart).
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

/// The world's hit height straight down through `(x, y)` from `top` to `bottom`.
fn drop_height(world: &dyn WorldQuery, x: f32, y: f32, top: f32, bottom: f32) -> Option<f32> {
    world
        .cast_segment([x, y, top], [x, y, bottom])
        .map(|hit| hit[2])
}

/// Every bot box of the content (`armor.boundingBox` of each bot datablock).
fn bot_boxes(pack: &ContentPack) -> Vec<(String, Vec3)> {
    pack.bots
        .iter()
        .map(|(id, def)| (id.clone(), def.armor.bounding_box))
        .collect()
}

/// `M:57-69` and the `.ter` file: the content places the block at `-1024 -1024 0` with 8-unit squares, and the ground
/// height at every grid vertex of the mission area (`M:10 Area = "-208 -560 416 464"`, 53 x 59 vertices) is the
/// file's sample there times `1/32`, read through the periodic grid (`x + (y << 8)`, both masked to 8 bits). The
/// height query is `TerrainBlock::getHeight` (`bin:0x6173a0`), already pinned on `world_1` (T-048).
#[test]
#[ignore = "reads the original TER file and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints the seabed range it measured"
)]
fn ground_heights_are_the_ter_samples_over_the_mission_area() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let block = mission_object(&mission()?, "TerrainBlock(Terrain)")?;
    let area = mission_object(&mission()?, "MissionArea(MissionArea)")?;

    let terrain_def = map.terrain.as_ref().ok_or("no terrain")?;
    assert_eq!(floats(&block, "position")?, terrain_def.position.to_vec());
    assert_eq!(
        floats(&block, "squareSize")?,
        vec![f32::from(terrain_def.square_size)]
    );
    assert_eq!(floats(&area, "Area")?, map.mission_area.area.to_vec());
    assert_eq!(map.terrain_file.as_deref(), Some("world_3.ter"));
    let parsed = ter(&pack)?;
    let world = terrain(&pack)?;
    let [origin_x, origin_y, _] = terrain_def.position;
    let size = f32::from(terrain_def.square_size);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let first = |start: f32, origin: f32| (start - origin) / size;
    let (columns, rows) = (50_u16, 44_u16);

    assert_eq!(
        (width, height),
        (f32::from(columns) * size, f32::from(rows) * size)
    );
    let (mut checked, mut lowest, mut highest) = (0_u32, f32::MAX, f32::MIN);

    for j in 0..=rows {
        for i in 0..=columns {
            let (gx, gy) = (
                first(area_x, origin_x) + f32::from(i),
                first(area_y, origin_y) + f32::from(j),
            );
            let (x, y) = (origin_x + gx * size, origin_y + gy * size);
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "whole, positive grid indices below 256"
            )]
            let index = (gx as usize & 255) + ((gy as usize & 255) << 8);
            let sample = f32::from(*parsed.heights.get(index).ok_or("sample")?) * HEIGHT_SCALE;
            let ground = world
                .ground_height(x, y)
                .ok_or("a hole in the mission area")?;

            assert!(
                (ground - sample).abs() < 1e-4,
                "({x}, {y}): ground {ground}, sample {sample}"
            );
            assert!(x <= area_x + width && y <= area_y + height);
            lowest = lowest.min(ground);
            highest = highest.max(ground);
            checked += 1;
        }
    }
    assert_eq!(checked, 51 * 45);
    // The seabed is not a flat field, and all of it lies under the water surface 291.8 (`M:371-400`). Part of it dips
    // into the `DeepWater` kill volume's z range, 4..54 (`M:682-689`, read in its own test): the trench is deadly.
    assert!(highest - lowest > 5.0, "{lowest}..{highest}");
    assert!(highest < 291.8, "ground {highest} above the water surface");
    assert!(
        lowest < 54.0,
        "the lowest ground {lowest} never reaches the kill volume"
    );
    println!("world_3 mission-area ground {lowest}..{highest}");
    Ok(())
}

/// `M:63 emptySquares = "99744"`: one run pair `(run << 16) | offset` (`terrData.cc:127`,
/// `bin:0x746ce8`): a run of one square (square 34208, grid 160 x 133, world x 256..264, outside the mission area). Every square they name has no ground, and the square
/// before each run does.
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_empty_square_is_a_hole_outside_the_mission_area() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = terrain(&pack)?;
    let terrain_def = map.terrain.as_ref().ok_or("no terrain")?;
    let [origin_x, origin_y, _] = terrain_def.position;
    let size = f32::from(terrain_def.square_size);
    let mut holes = 0;

    assert_eq!(terrain_def.empty_squares, [99_744]);
    for run in &terrain_def.empty_squares {
        let (offset, count) = (run & 0xffff, run >> 16);

        for square in offset..offset + count {
            let (sx, sy) = (
                f32::from(u16::try_from(square & 255)?),
                f32::from(u16::try_from(square >> 8)?),
            );
            let (x, y) = (origin_x + (sx + 0.5) * size, origin_y + (sy + 0.5) * size);

            assert_eq!(world.ground_height(x, y), None, "square {square}");
            assert!(world.cast_ray([x, y, 400.0], [x, y, -10.0]).is_none());
            holes += 1;
        }
        let before = offset - 1;
        let (x, y) = (
            origin_x + (f32::from(u16::try_from(before & 255)?) + 0.5) * size,
            origin_y + (f32::from(u16::try_from(before >> 8)?) + 0.5) * size,
        );

        assert!(world.ground_height(x, y).is_some(), "square {before}");
    }
    assert_eq!(holes, 1);
    Ok(())
}

/// A ray cast on `world_3` (`castRayI`, `bin:0x6160c0`): a vertical segment at a grid vertex hits at the sample's
/// height, and oblique segments from above the sea floor into the ground hit a point that lies on the ground the height
/// query reports, with a unit normal that points up. A segment that stays above the highest sample misses.
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_ray_cast_hits_the_ground() -> Check<()> {
    let pack = content()?;
    let world = terrain(&pack)?;
    let parsed = ter(&pack)?;
    let (_, top) = parsed.height_range();
    let ceiling = f32::from(top) * HEIGHT_SCALE + 1.0;
    // The vertex (-224, 424): grid ((-224 + 1024) / 8, (424 + 1024) / 8) = (100, 181).
    let vertex = f32::from(*parsed.heights.get(100 + (181 << 8)).ok_or("sample")?) * HEIGHT_SCALE;
    let down = world
        .cast_ray([-224.0, 424.0, ceiling], [-224.0, 424.0, -10.0])
        .ok_or("the vertical cast missed")?;

    assert!(
        (down.point[2] - vertex).abs() < 1e-4,
        "{down:?} vs {vertex}"
    );
    let mut hits = 0;

    for (from, to) in [
        ([-410.0, 260.0, ceiling], [-40.0, 590.0, 0.0]),
        ([-40.0, 260.0, ceiling], [-410.0, 590.0, 0.0]),
        ([-300.0, 250.0, ceiling], [-310.0, 590.0, 0.0]),
    ] {
        let hit = world.cast_ray(from, to).ok_or("the oblique cast missed")?;
        let ground = world
            .ground_height(hit.point[0], hit.point[1])
            .ok_or("no ground under the hit")?;
        let length = hit
            .normal
            .iter()
            .map(|axis| axis * axis)
            .sum::<f32>()
            .sqrt();

        assert!(
            (ground - hit.point[2]).abs() < 0.01,
            "{hit:?} over {ground}"
        );
        assert!(
            (length - 1.0).abs() < 1e-4 && hit.normal[2] > 0.0,
            "{hit:?}"
        );
        assert!(hit.t > 0.0 && hit.t < 1.0);
        hits += 1;
    }
    assert_eq!(hits, 3);
    assert!(
        world
            .cast_ray([-424.0, 248.0, ceiling], [-24.0, 600.0, ceiling])
            .is_none()
    );
    Ok(())
}

/// `M:682-689` (the unnamed `Trigger`, `dataBlock "KillTrigger"`, `damageType "DeepWater"`) and `M:371-400`
/// (`WaterBlock(Water)`, `liquidType "OceanWater"`): the content carries the mission's values and the hazard code reads
/// them as it reads `world_1`'s (T-083). The kill box spans `position + scale * polyhedron` (stock
/// `Trigger::setTransform`; the polyhedron's y edge is `-1`): x -540.698..159.302, y 133.491..833.491 and z 4..54. It
/// covers the whole mission area in x and y, and the seabed dips into its z range in places (the lowest ground is read
/// in `ground_heights_are_the_ter_samples_over_the_mission_area`), so a bot that falls or is pushed into a trench is
/// killed, while no spawn is (`every_spawn_is_above_the_terrain_and_fully_under_the_water`). The surface is `position.z + scale.z` (`waterBlock.cc:123`, `-508.2 + 800 = 291.8`).
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_kill_volume_and_the_water_come_from_the_mission() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let text = mission()?;
    let trigger = mission_object(&text, "Trigger()")?;
    let water = mission_object(&text, "WaterBlock(Water)")?;
    let [volume] = map.kill_volumes.as_slice() else {
        return Err("world_3 has one kill volume".into());
    };
    let [block] = map.water.as_slice() else {
        return Err("world_3 has one water block".into());
    };

    assert_eq!(floats(&trigger, "position")?, volume.position.to_vec());
    assert_eq!(floats(&trigger, "scale")?, volume.scale.to_vec());
    assert_eq!(floats(&trigger, "polyhedron")?, volume.polyhedron.concat());
    assert_eq!(
        trigger.get("damageType").map(String::as_str),
        Some("DeepWater")
    );
    assert_eq!(volume.damage_type, "DeepWater");
    assert_eq!(
        trigger.get("dataBlock").map(String::as_str),
        Some("KillTrigger")
    );
    assert_eq!(trigger.get("rotation").map(String::as_str), Some("1 0 0 0"));
    assert_eq!(floats(&water, "position")?, block.position.to_vec());
    assert_eq!(floats(&water, "scale")?, block.scale.to_vec());
    assert_eq!(water.get("liquidType"), Some(&block.liquid_type));
    assert_eq!(floats(&water, "viscosity")?, vec![block.viscosity]);
    assert_eq!(floats(&water, "density")?, vec![block.density]);
    assert_eq!(floats(&water, "waveMagnitude")?, vec![block.wave_magnitude]);
    assert_eq!(
        water.get("removeWetEdges").map(String::as_str),
        Some("0"),
        "removeWetEdges"
    );
    assert!(!block.remove_wet_edges);
    assert_eq!(block.name, "Water");
    assert_eq!(block.liquid_type, "OceanWater");

    let kill = kill_volume_box(volume);
    let [px, py, pz] = volume.position;
    let [sx, sy, sz] = volume.scale;

    assert_eq!(kill.min, [px, py - sy, pz]);
    assert_eq!(kill.max, [px + sx, py, pz + sz]);
    assert!((kill.min[2] - 4.0).abs() < 1e-4 && (kill.max[2] - 54.0).abs() < 1e-4);
    let [area_x, area_y, width, height] = map.mission_area.area;

    assert!(kill.min[0] <= area_x && kill.max[0] >= area_x + width);
    assert!(kill.min[1] <= area_y && kill.max[1] >= area_y + height);
    let surface = water_surface_z(block);
    let (low, high) = water_rectangle(block);

    assert_eq!(surface, block.position[2] + block.scale[2]);
    assert!((surface - 291.8).abs() < 1e-3, "{surface}");
    assert!(
        low[0] <= area_x && high[0] >= area_x + width,
        "{low:?} {high:?}"
    );
    assert!(
        low[1] <= area_y && high[1] >= area_y + height,
        "{low:?} {high:?}"
    );
    for (id, size) in bot_boxes(&pack) {
        for (x, y) in [
            (area_x, area_y),
            (area_x + width - 1.0, area_y + height - 1.0),
        ] {
            let into = WorldBox::player([x, y, kill.max[2] - 0.01], size);
            let over = WorldBox::player([x, y, kill.max[2] + 0.01], size);

            assert_eq!(
                killing_volume(map, &into).map(|hit| hit.damage_type.as_str()),
                Some("DeepWater"),
                "{id} at ({x}, {y})"
            );
            // A bot whose feet are above the top is clear of it: the box (`WorldBox::player` is centred on x and y,
            // its feet at z) has no point at or under the top.
            assert!(killing_volume(map, &over).is_none(), "{id}");
        }
    }
    Ok(())
}

/// What the original does with the `DeepWater` kill volume (`KillTrigger::onEnterTrigger`,
/// `script:base/server/fxdata.cs:2446`: `%obj.Damage("0", "0 0 0", "9999", %trigger.damageType)`): `Armor::Damage`
/// (`player.cs:1235`) records the type with no source and calls `onDeath` (`game.cs:874`), which scores a self kill
/// (`-2`). The `world_1` test pins the same rule with this damage type (`tests/hazards.rs`); here a bot stands on the
/// seabed of the mission area where its box reaches the volume (ground below the volume's top, 54, and its box above the
/// floor, 4), and dies in the next tick
/// with no killer, type `DeepWater`, kind environment and a loss of 2 points, while the other bot, at its spawn
/// (135 and up), is under water and unhurt after the same tick.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what it measured"
)]
fn a_bot_in_a_trench_dies_of_deep_water_and_one_at_a_spawn_does_not() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let size = pack
        .bots
        .get("Bot01Shape")
        .ok_or("no bot def")?
        .armor
        .bounding_box;
    // The first vertex of the mission area whose ground puts a bot's box into the volume (the volume starts at z 4, so
    // a vertex of ground 0 to 3 lies under it), and how many vertices do.
    let mut trench: Option<[f32; 3]> = None;
    let (mut inside, mut below) = (0_u32, 0_u32);

    for j in 0..=44_u16 {
        for i in 0..=50_u16 {
            let (x, y) = (area_x + f32::from(i) * 8.0, area_y + f32::from(j) * 8.0);
            let ground = world.ground_height(x, y).ok_or("a hole in the area")?;
            let body = WorldBox::player([x, y, ground + SPAWN_OFFSET], size);

            if killing_volume(map, &body).is_some() {
                inside += 1;
                trench = trench.or(Some([x, y, ground]));
            } else if ground < kill.min[2] {
                below += 1;
            }
        }
    }
    let [x, y, ground] = trench.ok_or("no vertex of the area is in the volume")?;

    assert!(ground < kill.max[2], "the ground {ground}");
    assert!(x >= area_x && x <= area_x + width && y >= area_y && y <= area_y + height);
    println!(
        "world_3: {inside} vertices put a bot in the volume, {below} lie under it, first ({x}, {y}, {ground})"
    );
    let (mut state, _) = start_match(&pack, &world, &config([5, 6]), &clients())?;
    let bot = state.bots.first_mut().ok_or("no bot")?;
    let (id, client) = (bot.id, bot.client_id);

    assert_eq!(bot.life, botzin_game_schema::state::Life::Alive);
    bot.position = [x, y, ground + SPAWN_OFFSET];
    assert!(
        killing_volume(map, &WorldBox::player(bot.position, size)).is_some(),
        "the trench bot is not in the volume"
    );
    let input = TickInputs {
        tick: state.tick + 1,
        inputs: Vec::new(),
    };

    let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
    let dead = state.bots.iter().find(|bot| bot.id == id).ok_or("bot")?;
    let last = dead.last_damage.as_ref().ok_or("no damage recorded")?;

    assert_eq!(dead.life, botzin_game_schema::state::Life::Dead);
    assert_eq!(last.damage_type, "DeepWater");
    assert_eq!(
        last.kind,
        botzin_game_schema::state::DamageKind::Environment
    );
    assert_eq!(last.source_client, None);
    let score = state
        .clients
        .iter()
        .find(|c| c.id == client)
        .ok_or("client")?
        .score;

    assert_eq!(score, -2);
    // The other bot, at its spawn under the surface, took no damage in the same tick.
    let other = state.bots.iter().find(|bot| bot.id != id).ok_or("other")?;

    assert_eq!(other.life, botzin_game_schema::state::Life::Alive);
    assert!(other.last_damage.is_none());
    Ok(())
}

/// `M:70-360`: the 20 spawn spheres. Each lies above the terrain, and every point within a sphere's radius has ground
/// above the kill volume and under the water surface: the bot body there has water coverage 1 in the block's accept
/// mask (`waterFind`, `bin:0x4c2b20`: the box top is at or below the surface), liquid type `OceanWater`, and no kill
/// volume holds it. So the whole match is played under water (T-198's drag and buoyancy), and a spawn never lands in a
/// dry or half-wet position.
#[test]
#[ignore = "reads the original TER and DTS files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn every_spawn_is_above_the_terrain_and_fully_under_the_water() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let text = mission()?;
    let block = map.water.first().ok_or("no water")?;
    let surface = water_surface_z(block);
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let boxes = bot_boxes(&pack);
    let objects = mission_objects(&text, "SpawnSphere");
    let mut points = 0_u32;
    let mut missed = 0_u32;

    assert_eq!(map.spawns.len(), 20);
    assert_eq!(objects.len(), 20, "the mission has 20 spheres");
    for (sphere, fields) in map.spawns.iter().zip(&objects) {
        assert_eq!(floats(fields, "position")?, sphere.position.to_vec());
        assert_eq!(floats(fields, "Radius")?, vec![sphere.radius]);
        assert_eq!(floats(fields, "team")?, vec![f32::from(sphere.team)]);
        let [cx, cy, cz] = sphere.position;
        let ground = world.ground_height(cx, cy).ok_or("no ground")?;

        assert!(
            ground < cz,
            "{}: centre {cz} under the ground {ground}",
            sphere.name
        );
        assert!(cz < surface - 100.0, "{}: centre {cz}", sphere.name);
        let reach = sphere.radius.floor();

        #[expect(
            clippy::cast_possible_truncation,
            reason = "the radius is a whole number of units (2 to 4)"
        )]
        let whole = reach as i16;

        for dx in -whole..=whole {
            for dy in -whole..=whole {
                let (x, y) = (cx + f32::from(dx), cy + f32::from(dy));
                // `getTerrainLevel` casts from `z + floor(radius)` down to `z - floor(radius * 8)`
                // (`game.cs:617-622`) and keeps the sphere's own `z` when the cast misses.
                let hit = drop_height(&world, x, y, cz + reach, cz - (sphere.radius * 8.0).floor())
                    .unwrap_or(cz);
                missed += u32::from(hit.to_bits() == cz.to_bits());

                assert!(
                    hit > kill.max[2] && hit < surface,
                    "{}: ground {hit} is not between the kill top and the surface",
                    sphere.name
                );
                for (id, size) in &boxes {
                    for z in [hit, hit + SPAWN_OFFSET] {
                        let body = WorldBox::player([x, y, z], *size);

                        assert!(killing_volume(map, &body).is_none(), "{} {id}", sphere.name);
                        assert_eq!(
                            water_coverage(block, world.fluid_masks().first(), &body),
                            Some(1.0),
                            "{} {id}: ({x}, {y}, {z})",
                            sphere.name
                        );
                    }
                }
                points += 1;
            }
        }
    }
    assert!(points > 20 * 9);
    assert!(missed < points, "{missed} of {points} casts missed");
    Ok(())
}

/// The accept mask of the one water block (`fluid::RebuildMasks`, `bin:0x60a140`: a grid point is wet where the terrain
/// is below `surface + waveMagnitude / 2`, here `291.8 + 1`): every vertex of the mission area is under that level
/// (the ground there is below the surface, see the heights test), so the mask accepts every vertex, at ground height
/// and at the surface, and refuses a point above the surface (`isPointSubmerged`, `bin:0x628a00`).
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_accept_mask_covers_the_whole_mission_area() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let block = map.water.first().ok_or("no water")?;
    let mask = world.fluid_masks().first().ok_or("no mask")?;
    let surface = water_surface_z(block);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let mut vertices = 0_u32;

    for j in 0..=44_u16 {
        for i in 0..=50_u16 {
            let (x, y) = (area_x + f32::from(i) * 8.0, area_y + f32::from(j) * 8.0);
            let ground = world.ground_height(x, y).ok_or("a hole in the area")?;

            assert!(ground < surface, "({x}, {y}): ground {ground}");
            assert!(
                point_submerged(block, Some(mask), [x, y, ground]),
                "({x}, {y}) not accepted"
            );
            assert!(point_submerged(block, Some(mask), [x, y, surface]));
            assert!(!point_submerged(block, Some(mask), [x, y, surface + 0.5]));
            vertices += 1;
        }
    }
    assert_eq!(vertices, 51 * 45);
    assert!(width > 0.0 && height > 0.0);
    Ok(())
}

/// Every bot placed by `start_match` is fully under water, so `ShapeBase::updateContainer` (`bin:0x4c2d30`) gives it
/// coverage 1 with the block's viscosity and density: `mDrag = drag x viscosity x coverage` and `mBuoyancy = (density /
/// datablock density) x coverage` (`update_container`), in liquid type `OceanWater`. Checked over 64 seeds for every bot
/// the match places, and the bots are alive and unhurt after 120 idle ticks under water (no drowning rule exists in the
/// scripts: `grep -ri drown script:base` is empty).
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn every_bot_of_a_match_stands_at_coverage_one_and_lives_underwater() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let block = map.water.first().ok_or("no water")?;

    for n in 0..64_u32 {
        let (state, _) = start_match(&pack, &world, &config([9, n]), &clients())?;

        for bot in &state.bots {
            let armor = &pack.bots.get(&bot.def_id).ok_or("no bot def")?.armor;
            let body = WorldBox::player(bot.position, armor.bounding_box);
            let (container, liquid) = update_container(map, world.fluid_masks(), armor, &body);

            assert!(
                (container.coverage - 1.0).abs() < f32::EPSILON,
                "seed {n}: coverage {}",
                container.coverage
            );
            assert_eq!(liquid, Some("OceanWater"));
            assert!(container.drag > 0.0 && container.buoyancy > 0.0);
            assert!(
                (container.drag - armor.drag * block.viscosity).abs() < 1e-4,
                "drag {} for {} x {}",
                container.drag,
                armor.drag,
                block.viscosity
            );
        }
    }
    let (mut state, _) = start_match(&pack, &world, &config([9, 1]), &clients())?;

    for _ in 0..120 {
        let input = TickInputs {
            tick: state.tick + 1,
            inputs: Vec::new(),
        };

        let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
    }
    for bot in &state.bots {
        assert_eq!(bot.life, botzin_game_schema::state::Life::Alive);
        assert!(bot.last_damage.is_none());
        assert!(bot.in_liquid, "a bot at a spawn is in the water");
    }
    Ok(())
}

/// `M:403-570`: the 14 `TSStatic` objects (`column` x11, `ruin` x1, `steelship` x1, `steelship2` x1, every scale
/// `1 1 1`; the two ships and one column carry a rotation) load from the original DTS files with the mission's
/// placements, in file order. The world position of each collision shape's hull centroid equals the position plus the
/// rotation of the centroid, worked independently with the mission's axis-angle (Torque's quaternion matrix is the
/// transpose of the column-vector rotation, `QuatF::setMatrix`), and a segment down through its x and y hits the static inside its world box.
#[test]
#[ignore = "reads the original DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn the_ruins_and_ships_collide_where_the_mission_places_them() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let objects = mission_objects(&mission()?, "TSStatic");
    let mut kinds: HashMap<&str, u32> = HashMap::new();
    let (mut solid, mut rotated) = (0, 0);

    assert_eq!(map.statics.len(), 14);
    assert_eq!(objects.len(), 14);
    assert_eq!(world.statics().len(), 14);
    for (index, (placed, fields)) in map.statics.iter().zip(&objects).enumerate() {
        assert_eq!(floats(fields, "position")?, placed.position.to_vec());
        assert_eq!(floats(fields, "rotation")?, placed.rotation.to_vec());
        assert_eq!(floats(fields, "scale")?, placed.scale.to_vec());
        assert_eq!(placed.scale, [1.0; 3]);
        assert_eq!(
            fields.get("shapeName").map(String::as_str),
            Some(format!("~/data/shapes/{}", placed.shape).as_str())
        );
        *kinds.entry(placed.shape.as_str()).or_default() += 1;
        let object = world.statics().get(index).ok_or("static")?;
        let Some(centroid) = object.shape().hull_centroid() else {
            continue;
        };
        let [ax, ay, az, degrees] = placed.rotation.map(f64::from);
        let norm = (ax * ax + ay * ay + az * az).sqrt();
        let (kx, ky, kz) = (ax / norm, ay / norm, az / norm);
        let angle = -degrees * core::f64::consts::PI / 180.0;
        let (sin, cos) = botzin_sim::dmath::sin_cos(angle);
        let local = centroid.map(f64::from);
        let dot = kx * local[0] + ky * local[1] + kz * local[2];
        let cross = [
            ky * local[2] - kz * local[1],
            kz * local[0] - kx * local[2],
            kx * local[1] - ky * local[0],
        ];
        let k = [kx, ky, kz];
        let middle = object.to_world(centroid);

        for axis in 0..3 {
            let expected = local[axis] * cos
                + cross[axis] * sin
                + k[axis] * dot * (1.0 - cos)
                + f64::from(placed.position[axis]);

            assert!(
                (f64::from(middle[axis]) - expected).abs() < 2e-2,
                "static {index} axis {axis}: {} vs {expected}",
                middle[axis]
            );
        }
        let hit = object
            .cast_ray(
                [middle[0], middle[1], middle[2] + 200.0],
                [middle[0], middle[1], middle[2] - 200.0],
            )
            .ok_or_else(|| format!("static {index}: the segment missed"))?;

        // The segment is vertical through the hull centroid's x and y; the hull is not convex and the ships are tilted,
        // so the hit may lie above or below the centroid, but it lies on that line, inside the object's world box.
        let [low, high] = object.world_bounds();

        assert!(hit.t > 0.0 && hit.t < 1.0, "static {index}: t {}", hit.t);
        for axis in 0..3 {
            assert!(
                hit.point[axis] >= low[axis] - 1e-2 && hit.point[axis] <= high[axis] + 1e-2,
                "static {index}: the hit {:?} leaves the world box",
                hit.point
            );
        }
        assert!(
            (hit.point[0] - middle[0]).abs() < 1e-2 && (hit.point[1] - middle[1]).abs() < 1e-2,
            "static {index}: hit {:?} off the line through {middle:?}",
            hit.point
        );
        rotated += u32::from(placed.rotation[3].abs() > 1e-6);
        solid += 1;
    }
    assert_eq!(kinds.get("scene/column.dts"), Some(&11));
    assert_eq!(kinds.get("scene/ruin.dts"), Some(&1));
    assert_eq!(kinds.get("scene/steelship.dts"), Some(&1));
    assert_eq!(kinds.get("scene/steelship2.dts"), Some(&1));
    assert!(solid > 0, "no static has a collision mesh");
    println!("world_3: {solid} collision statics, {rotated} rotated");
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

/// The match configuration on `world_3` with `seed`.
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

/// The match start on `world_3` is deterministic and uses the map's data: the same seed gives the same state hash
/// twice, every bot stands on the surface the world reports under it plus the spawn offset, within the jitter of one
/// of its team's spheres (`pickSpawnPoint`, `game.cs:1062`), out of the kill volume and fully under the water. Checked
/// over 64 seeds.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_world_3_deterministically() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let block = map.water.first().ok_or("no water")?;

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
            let surface =
                drop_height(&world, x, y, z + 10.0, z - 50.0).ok_or("nothing under a bot")?;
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

            assert!(
                (surface + SPAWN_OFFSET - z).abs() < 1e-3,
                "bot at {z} over {surface}"
            );
            assert!(
                map.spawns.iter().any(|sphere| sphere.team == team
                    && (x - sphere.position[0]).abs() <= sphere.radius + 1e-3
                    && (y - sphere.position[1]).abs() <= sphere.radius + 1e-3),
                "seed {seed:?}: ({x}, {y}) is in no team {team} sphere"
            );
            assert!(killing_volume(map, &body).is_none());
            assert_eq!(
                water_coverage(block, world.fluid_masks().first(), &body),
                Some(1.0),
                "seed {seed:?}: a bot on world_3 is fully under the surface"
            );
        }
    }
    Ok(())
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

/// Plays [`TICKS`] ticks on `world_3`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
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

/// INV-NET-002 and INV-DATA-001 on `world_3`: a 4000-tick match with shots over the terrain and the statics, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_world_3_replays_deterministically() -> Check<()> {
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

    println!("world_3: {explosions} explosions in {TICKS} ticks");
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
