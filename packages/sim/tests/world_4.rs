//! T-234 oracle, simulation half: the sim on `world_4` (Vulcanic World), copied from `islands.rs` (T-232).
//!
//! Every map value comes from the content pack (`maps.world_4` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/world_4.mis`), and the tests that name a mission field check the content against
//! the decompiled mission itself (`work/scripts/decompiled/base/data/missions/world_4.mis`, cited `M:<line>`). The bot
//! boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from constants here. No sim rule
//! is specific to a map: the same `TerrainWorld`, `StaticsWorld`, fluid mask, spawn and hazard code that the `world_1`
//! and `Islands` tests pin runs here on other data. What is new on this map is lava: two `Lava` water blocks and no
//! kill volume, so death is by lava (`liquid.rs`) or by shots.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `world_4.ter`,
//! the statics' DTS files and the decompiled mission and scripts. So they run on the host only and are
//! `#[ignore]`d in a clean checkout. Run them with `cargo test -p botzin-sim --test world_4 -- --ignored --nocapture`.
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
    killing_volume, point_in_water_region, point_submerged, water_coverage, water_rectangle,
    water_surface_z,
};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.world_4` holds the terrain placement, the 16 spawn spheres, the 12 statics, the two lava
/// blocks (no kill volume).
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "world_4";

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

/// `maps.world_4`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no world_4 in the content")?)
}

/// The parsed `world_4.ter` (`maps.world_4.terrainFile`, `M:62 terrainFile = "./world_4.ter"`).
fn ter(pack: &ContentPack) -> Check<botzin_terrain::Terrain> {
    let file = map(pack)?.terrain_file.as_deref().ok_or("no terrainFile")?;
    let bytes = fs::read(root().join("work/assets/data/missions").join(file))?;

    Ok(botzin_terrain::parse(&bytes)?)
}

/// The terrain of `world_4`, placed from the content alone.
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

/// `world_4` with its statics, as the shell builds it (`ffi.rs` `build`).
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library(pack)?,
    )?)
}

/// The decompiled `world_4.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/world_4.mis",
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
    Err(format!("no object {header} in world_4.mis").into())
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
/// The decompiled script `base/<path>`.
fn script(path: &str) -> Check<String> {
    Ok(fs::read_to_string(
        root().join("work/scripts/decompiled/base").join(path),
    )?)
}

/// `M:58-70` and the `.ter` file: the content places the block at `-1024 -1024 0` with 8-unit squares, and the ground
/// height at every grid vertex of the mission area (`M:11 Area = "-144 -560 432 464"`, 55 x 59 vertices) is the
/// file's sample there times `1/32`, read through the periodic grid (`x + (y << 8)`, both masked to 8 bits). The
/// height query is `TerrainBlock::getHeight` (`bin:0x6173a0`), already pinned on `world_1` (T-048).
#[test]
#[ignore = "reads the original TER file and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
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
    assert_eq!(floats(&area, "bottom")?, vec![map.mission_area.bottom]);
    assert_eq!(map.terrain_file.as_deref(), Some("world_4.ter"));
    let parsed = ter(&pack)?;
    let world = terrain(&pack)?;
    let [origin_x, origin_y, _] = terrain_def.position;
    let size = f32::from(terrain_def.square_size);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let first = |start: f32, origin: f32| (start - origin) / size;
    let (columns, rows) = (54_u16, 58_u16);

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
            lowest = lowest.min(ground);
            highest = highest.max(ground);
            checked += 1;
        }
    }
    assert_eq!(checked, 55 * 59);
    // The crater walls and the lava lake: the comparison is not of a flat field.
    assert!(highest - lowest > 50.0, "{lowest}..{highest}");
    Ok(())
}

/// `M:66 emptySquares = "99744 443522 443778 444034"`: four run pairs `(run << 16) | offset` (`terrData.cc:127`,
/// `bin:0x746ce8`), runs of 1, 6, 6 and 6 squares in a row. Each square they name has no ground, and the square before
/// each run does. None lies in the mission area (they are the terrain's far rows: y 48 and y 544 and 552).
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_empty_squares_are_holes_outside_the_mission_area() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = terrain(&pack)?;
    let terrain_def = map.terrain.as_ref().ok_or("no terrain")?;
    let [origin_x, origin_y, _] = terrain_def.position;
    let size = f32::from(terrain_def.square_size);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let centre = |square: u32| -> Check<(f32, f32)> {
        Ok((
            origin_x + (f32::from(u16::try_from(square & 255)?) + 0.5) * size,
            origin_y + (f32::from(u16::try_from(square >> 8)?) + 0.5) * size,
        ))
    };
    let mut holes = 0;

    assert_eq!(
        terrain_def.empty_squares,
        [99_744, 443_522, 443_778, 444_034]
    );
    for run in &terrain_def.empty_squares {
        let (offset, count) = (run & 0xffff, run >> 16);

        for square in offset..offset + count {
            let (x, y) = centre(square)?;

            assert_eq!(world.ground_height(x, y), None, "square {square}");
            assert!(world.cast_ray([x, y, 400.0], [x, y, -10.0]).is_none());
            assert!(
                !(x > area_x && x < area_x + width && y > area_y && y < area_y + height),
                "square {square} is inside the mission area"
            );
            holes += 1;
        }
        let (x, y) = centre(offset - 1)?;

        assert!(world.ground_height(x, y).is_some(), "square {}", offset - 1);
    }
    assert_eq!(holes, 1 + 6 + 6 + 6);
    Ok(())
}

/// A ray cast on `world_4` (`castRayI`, `bin:0x6160c0`): a vertical segment at a grid vertex hits at the sample's
/// height, and oblique segments from above the terrain into the ground hit a point that lies on the ground the height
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
    // The vertex (24, -272): grid (131, 94).
    let vertex = f32::from(*parsed.heights.get(131 + (94 << 8)).ok_or("sample")?) * HEIGHT_SCALE;
    let down = world
        .cast_ray([24.0, -272.0, ceiling], [24.0, -272.0, -10.0])
        .ok_or("the vertical cast missed")?;

    assert!(
        (down.point[2] - vertex).abs() < 1e-4,
        "{down:?} vs {vertex}"
    );
    let mut hits = 0;

    for (from, to) in [
        ([-100.0, -500.0, ceiling], [200.0, -150.0, 0.0]),
        ([200.0, -300.0, ceiling], [-100.0, -250.0, 0.0]),
        ([20.0, -250.0, ceiling], [40.0, -280.0, 0.0]),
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
            .cast_ray([-144.0, -560.0, ceiling], [288.0, -96.0, ceiling])
            .is_none()
    );
    Ok(())
}

/// `M:515-576` (`WaterBlock(Magma_1)`, `WaterBlock(Magma_2)`) and the missing kill volume: the content carries the
/// mission's values, both blocks are `Lava`, and the surface is `position.z + scale.z` (`waterBlock.cc:123`): 192 and
/// 261.504. `Magma_1`'s rectangle (x and y -512 to 1536) covers the mission area except its first 48 units of y; `Magma_2`'s lies inside it (x 0 to 128, y -288 to -160) with
/// `removeWetEdges 1` (`M:573`). The mission has no `Trigger`, so death is by lava only (`M:` has no `new Trigger`).
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_lava_blocks_come_from_the_mission_and_there_is_no_kill_volume() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let text = mission()?;
    let [one, two] = map.water.as_slice() else {
        return Err("world_4 has two water blocks".into());
    };

    assert_eq!(map.kill_volumes.len(), 0);
    assert!(
        !text.contains("new Trigger("),
        "world_4.mis has no Trigger object"
    );
    for (block, header, surface, wet_edges) in [
        (one, "WaterBlock(Magma_1)", 192.0_f32, "0"),
        (two, "WaterBlock(Magma_2)", 261.504, "1"),
    ] {
        let fields = mission_object(&text, header)?;

        assert_eq!(floats(&fields, "position")?, block.position.to_vec());
        assert_eq!(floats(&fields, "scale")?, block.scale.to_vec());
        assert_eq!(fields.get("liquidType"), Some(&block.liquid_type));
        assert_eq!(block.liquid_type, "Lava");
        assert_eq!(floats(&fields, "viscosity")?, vec![block.viscosity]);
        assert_eq!(
            floats(&fields, "waveMagnitude")?,
            vec![block.wave_magnitude]
        );
        assert_eq!(
            fields.get("removeWetEdges").map(String::as_str),
            Some(wet_edges)
        );
        assert_eq!(block.remove_wet_edges, wet_edges == "1");
        assert!(
            (water_surface_z(block) - surface).abs() < 1e-3,
            "{}: surface {}",
            block.name,
            water_surface_z(block)
        );
    }
    let [area_x, area_y, width, height] = map.mission_area.area;
    let (low, high) = water_rectangle(one);

    // `Magma_1` covers the mission area in x and its far y edge; its near y edge, -512, is 48 units inside the area
    // (`M:11` starts at -560), so the fluid mask, not the rectangle, decides there.
    assert_eq!((low, high), ([-512.0, -512.0], [1536.0, 1536.0]));
    assert!(low[0] <= area_x && high[0] >= area_x + width);
    assert!(high[1] >= area_y + height && low[1] > area_y);
    let (low, high) = water_rectangle(two);

    assert_eq!((low, high), ([0.0, -288.0], [128.0, -160.0]));
    Ok(())
}

/// `raiseLevelAmount = "50"` (`M:544`, `Magma_1`; the only `raiseLevelAmount` in any mission) is read by one function
/// only: `updateCataclism` (`script:base/server/game.cs:279`, the reads at `:309` and `:312`), whose first statement
/// returns when `$Game::Mission.useCataclism == 0.0` (`:282`). `world_4`'s mission-list entry sets `useCataclism = "0"`
/// (`missionList.cs:41`, the content's `useCataclysm` is false), so the level never rises. The sim's `WaterBlock` has
/// no such field: the surface (`water_surface_z`) is the same after a 4000-tick match.
#[test]
#[ignore = "reads the decompiled scripts and mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn raise_level_amount_is_read_only_by_the_cataclysm_that_is_off() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let missions = root().join("work/scripts/decompiled/base/data/missions");
    let mut users = Vec::new();

    for entry in fs::read_dir(&missions)? {
        let path = entry?.path();

        if path.extension().is_some_and(|extension| extension == "mis") {
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or("name")?
                .to_owned();

            for line in fs::read_to_string(&path)?.lines() {
                if line.contains("raiseLevelAmount") {
                    users.push((name.clone(), line.trim().to_owned()));
                }
            }
        }
    }
    assert_eq!(
        users,
        [(
            "world_4.mis".to_owned(),
            "raiseLevelAmount = \"50\";".to_owned()
        )]
    );
    // Scripts: the only reads are inside `updateCataclism`.
    let mut readers = Vec::new();
    let mut stack = vec![root().join("work/scripts/decompiled")];

    while let Some(directory) = stack.pop() {
        for entry in fs::read_dir(&directory)? {
            let path = entry?.path();

            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|extension| extension == "cs") {
                let mut function = String::new();

                for (number, line) in fs::read_to_string(&path)?.lines().enumerate() {
                    if let Some(name) = line.strip_prefix("function ") {
                        function = name.split('(').next().unwrap_or_default().to_owned();
                    }
                    if line.contains("raiseLevelAmount") || line.contains("raiseLevelMinTime") {
                        readers.push((
                            path.file_name()
                                .and_then(|name| name.to_str())
                                .ok_or("name")?
                                .to_owned(),
                            number + 1,
                            function.clone(),
                        ));
                    }
                }
            }
        }
    }
    assert_ne!(readers.len(), 0);
    assert!(
        readers
            .iter()
            .all(|(file, _, function)| file == "game.cs" && function == "updateCataclism"),
        "{readers:?}"
    );
    let game = script("server/game.cs")?;
    let body = game
        .split("function updateCataclism() {")
        .nth(1)
        .ok_or("no updateCataclism")?;
    let guard = body
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .ok_or("empty body")?;
    let after = body
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .nth(1)
        .ok_or("no statement")?;

    assert_eq!(guard, "if ($Game::Mission.useCataclism == 0.0)");
    assert_eq!(after, "return;");
    let list = script("../missionList.cs").or_else(|_| script("missionList.cs"))?;
    let entry = list
        .split("file = \"base/data/missions/world_4.mis\";")
        .nth(1)
        .and_then(|rest| rest.split("};").next())
        .ok_or("no world_4 entry")?;

    assert!(entry.contains("useCataclism = \"0\";"));
    assert!(!map.use_cataclysm);
    // The content carries no raise-level field.
    let json = serde_json::to_string(&map.water)?;

    assert!(!json.to_ascii_lowercase().contains("raise"), "{json}");
    Ok(())
}

/// `M:71-310`: the 16 spawn spheres, two of them named `spawnpoint_9` (`M:191`, `M:296`; radius 5, at
/// `20.6971 -188.13 249.504` and `59.7791 -194.464 239.498`). Both lie in `Magma_2`'s rectangle and under its surface
/// 261.504, so the rectangle alone would put them in lava. The fluid accept mask (T-227, `bin:0x60abc0`, only the
/// 64 x 64 crater block of the rectangle is accepted) decides: no point of any sphere is submerged in either block,
/// for every bot box, at the cast ground and 1 unit above it, so `isPointValid` (`game.cs:596`) accepts them and a
/// bot placed there is not in lava.
#[test]
#[ignore = "reads the original TER and DTS files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn every_spawn_is_above_the_terrain_and_out_of_the_lava() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let text = mission()?;
    let boxes = bot_boxes(&pack);
    let objects = mission_objects(&text, "SpawnSphere");
    let two = map.water.get(1).ok_or("Magma_2")?;
    let mut points = 0_u32;
    let mut missed = 0_u32;
    let mut in_rectangle = 0_u32;

    assert_eq!(map.spawns.len(), 16);
    assert_eq!(objects.len(), 16, "the mission has 16 spheres");
    assert_eq!(
        map.spawns
            .iter()
            .filter(|sphere| sphere.name == "spawnpoint_9")
            .count(),
        2
    );
    // The file order tells the two `spawnpoint_9` spheres apart.
    for (sphere, fields) in map.spawns.iter().zip(&objects) {
        assert_eq!(floats(fields, "position")?, sphere.position.to_vec());
        assert_eq!(floats(fields, "Radius")?, vec![sphere.radius]);
        assert_eq!(floats(fields, "team")?, vec![f32::from(sphere.team)]);
        let [cx, cy, cz] = sphere.position;
        let ground = world.ground_height(cx, cy).ok_or("no ground")?;

        assert!(
            ground < cz + 17.0,
            "{}: centre {cz} far under the ground {ground}",
            sphere.name
        );
        let reach = sphere.radius.floor();

        #[expect(
            clippy::cast_possible_truncation,
            reason = "the radius is a whole number of units (5 to 20)"
        )]
        let whole = reach as i16;

        for dx in (-whole..=whole).step_by(3) {
            for dy in (-whole..=whole).step_by(3) {
                let (x, y) = (cx + f32::from(dx), cy + f32::from(dy));
                // `getTerrainLevel` casts from `z + floor(radius)` down to `z - floor(radius * 8)`
                // (`game.cs:617-622`) and keeps the sphere's own `z` when the cast misses.
                let hit = drop_height(&world, x, y, cz + reach, cz - (sphere.radius * 8.0).floor())
                    .unwrap_or(cz);
                missed += u32::from(hit.to_bits() == cz.to_bits());
                in_rectangle += u32::from(point_in_water_region(two, [x, y, hit]));

                for (id, size) in &boxes {
                    for z in [hit, hit + SPAWN_OFFSET] {
                        let body = WorldBox::player([x, y, z], *size);

                        assert!(killing_volume(map, &body).is_none(), "{} {id}", sphere.name);
                        for (index, block) in map.water.iter().enumerate() {
                            assert_eq!(
                                water_coverage(block, world.fluid_masks().get(index), &body),
                                None,
                                "{} {id}: ({x}, {y}, {z}) in {}",
                                sphere.name,
                                block.name
                            );
                        }
                    }
                }
                points += 1;
            }
        }
    }
    assert!(points > 16 * 4);
    assert!(missed < points, "{missed} of {points} casts missed");
    // The pin is not empty: the `spawnpoint_9` points do lie in `Magma_2`'s rectangle (under the surface).
    assert!(in_rectangle > 0, "no spawn point in Magma_2's rectangle");
    Ok(())
}

/// `M:370-514`: the 12 `ironbridge` `TSStatic` objects load from the original DTS file with the mission's placements,
/// in file order, scales from `1 1 1` to `1 2 1.5` (non-uniform). The world position of the hull's centroid equals the
/// position plus the rotation of the scaled centroid, worked here independently with the mission's axis-angle
/// (`StaticObject::to_world`, `mObjScale` then `mObjToWorld`), and a segment down through it from above hits the
/// static, not under it.
#[test]
#[ignore = "reads the original DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_ironbridges_collide_with_their_non_uniform_scales() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let objects = mission_objects(&mission()?, "TSStatic");
    let mut scaled = 0;
    let mut solid = 0;

    assert_eq!(map.statics.len(), 12);
    assert_eq!(objects.len(), 12);
    assert_eq!(world.statics().len(), 12);
    for (index, (placed, fields)) in map.statics.iter().zip(&objects).enumerate() {
        assert_eq!(floats(fields, "position")?, placed.position.to_vec());
        assert_eq!(floats(fields, "rotation")?, placed.rotation.to_vec());
        assert_eq!(floats(fields, "scale")?, placed.scale.to_vec());
        assert_eq!(placed.shape, "scene/ironbridge.dts");
        assert_eq!(
            fields.get("shapeName").map(String::as_str),
            Some("~/data/shapes/scene/ironbridge.dts")
        );
        scaled += u32::from(
            placed
                .scale
                .iter()
                .any(|axis| (axis - 1.0).abs() > f32::EPSILON),
        );
        let object = world.statics().get(index).ok_or("static")?;
        let Some(centroid) = object.shape().hull_centroid() else {
            continue;
        };
        // The mission's axis-angle, worked in `f64`: v' = v cos + (k x v) sin + k (k . v) (1 - cos).
        let [ax, ay, az, degrees] = placed.rotation.map(f64::from);
        let norm = (ax * ax + ay * ay + az * az).sqrt();
        let (kx, ky, kz) = (ax / norm, ay / norm, az / norm);
        // Torque's quaternion matrix is the transpose of the column-vector rotation (`QuatF::setMatrix`, `math/mQuat.cc`),
        // so the same axis-angle turns the other way.
        let angle = -degrees * core::f64::consts::PI / 180.0;
        let (sin, cos) = botzin_sim::dmath::sin_cos(angle);
        let local = [
            f64::from(centroid[0] * placed.scale[0]),
            f64::from(centroid[1] * placed.scale[1]),
            f64::from(centroid[2] * placed.scale[2]),
        ];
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

        assert!(
            hit.point[2] >= middle[2] - 1e-3 && hit.t > 0.0 && hit.t < 0.5 + 1e-3,
            "static {index}: hit {:?} for the middle {middle:?}",
            hit.point
        );
        solid += 1;
    }
    assert_eq!(scaled, 9, "nine statics are scaled, three are 1 1 1");
    assert!(solid > 0, "no static has a collision mesh");
    Ok(())
}

/// Lava damage (T-144 row 24). `Armor::onEnterLiquid` (`script:base/server/player.cs:1379`) starts
/// `setDamageDt($DamageLava = 200, "Lava")` for liquid type 4 (`Lava`) and `setDamageDt` damages at once and every 50 ms
/// until the bot is dead (`shapeBase.cs:36`); `Armor::Damage` records the type, `onDeath` (`game.cs:874`) matches
/// `"Lava"` (`:898`) and sends the lava message, and the kill is a death with no source. A bot standing in `Magma_2`'s
/// crater (mask-accepted block, x 0 to 64, y -288 to -224, under 261.504) is in lava and dies with `damage_type` `Lava`,
/// kind environment, no source client; a bot on a `spawnpoint_9` sphere (same rectangle, outside the accepted block) is
/// not in lava and stays alive; a bot under `Magma_1`'s surface (192) at a point its mask accepts dies the same way.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_bot_in_lava_dies_with_the_lava_type_and_a_bot_outside_the_mask_does_not() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let (one, two) = (
        map.water.first().ok_or("one")?,
        map.water.get(1).ok_or("two")?,
    );
    // A point under `Magma_1`'s surface that its mask accepts, and no other block does.
    let mut magma_1 = None;

    'search: for j in 0..120_u16 {
        for i in 0..120_u16 {
            let (x, y) = (-144.0 + f32::from(i) * 4.0, -560.0 + f32::from(j) * 4.0);

            if let Some(ground) = world.ground_height(x, y)
                && ground + 3.0 < water_surface_z(one)
                && world
                    .fluid_masks()
                    .first()
                    .is_some_and(|mask| mask.accepts([x, y, ground]))
            {
                magma_1 = Some([x, y, ground + 1.0]);
                break 'search;
            }
        }
    }
    let magma_1 = magma_1.ok_or("no point under Magma_1's surface in the mission area")?;
    let crater = [30.0_f32, -260.0, 255.0];
    let sphere = [20.6971_f32, -188.13, 249.504];

    assert!(point_submerged(two, world.fluid_masks().get(1), crater));
    assert!(!point_submerged(two, world.fluid_masks().get(1), sphere));
    assert!(point_submerged(one, world.fluid_masks().first(), magma_1));

    for (label, position, dies) in [
        ("Magma_2 crater", crater, true),
        ("spawnpoint_9", sphere, false),
        ("Magma_1", magma_1, true),
    ] {
        let (mut state, _) = start_match(&pack, &world, &config([5, 6]), &clients())?;
        let bot = state.bots.first_mut().ok_or("no bot")?;
        let (id, client) = (bot.id, bot.client_id);

        bot.position = position;
        let mut last = None;

        for _ in 0..3 {
            let input = TickInputs {
                tick: state.tick + 1,
                inputs: Vec::new(),
            };

            let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
            last = state.bots.iter().find(|bot| bot.id == id).cloned();
        }
        let after = last.ok_or("bot")?;

        if dies {
            let damage = after
                .last_damage
                .as_ref()
                .ok_or_else(|| format!("{label}: no damage recorded"))?;

            assert_eq!(after.life, botzin_game_schema::state::Life::Dead, "{label}");
            assert_eq!(damage.damage_type, "Lava", "{label}");
            assert_eq!(
                damage.kind,
                botzin_game_schema::state::DamageKind::Environment,
                "{label}"
            );
            assert_eq!(damage.source_client, None, "{label}");
            let score = state
                .clients
                .iter()
                .find(|c| c.id == client)
                .ok_or("client")?
                .score;

            assert_eq!(score, -2, "{label}: a self kill");
        } else {
            assert_eq!(
                after.life,
                botzin_game_schema::state::Life::Alive,
                "{label}"
            );
            assert!(after.last_damage.is_none(), "{label}");
            assert!(!after.in_liquid, "{label}");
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

/// The match configuration on `world_4` with `seed`.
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

/// The match start on `world_4` is deterministic and uses the map's data: the same seed gives the same state hash
/// twice, every bot stands on the surface the world reports under it plus the spawn offset, within the jitter of one
/// of its team's spheres (`pickSpawnPoint`, `game.cs:1062`), out of the kill volume and out of the water. Checked
/// over 64 seeds.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_world_4_deterministically() -> Check<()> {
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
            for (index, block) in map.water.iter().enumerate() {
                assert_eq!(
                    water_coverage(block, world.fluid_masks().get(index), &body),
                    None,
                    "seed {seed:?}: a bot starts in {}",
                    block.name
                );
            }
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

/// Plays [`TICKS`] ticks on `world_4`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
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

/// INV-NET-002 and INV-DATA-001 on `world_4`: a 4000-tick match with shots over the terrain and the statics, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_world_4_replays_deterministically() -> Check<()> {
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

    println!("world_4: {explosions} explosions in {TICKS} ticks");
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
