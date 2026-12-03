//! T-232 oracle, simulation half: the sim on the islands map, `Islands` (copied from `iceland.rs`, T-191).
//!
//! Every map value comes from the content pack (`maps.Islands` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/Islands.mis`), and the tests that name a mission field check the content against
//! the decompiled mission itself (`work/scripts/decompiled/base/data/missions/Islands.mis`, cited `M:<line>`). The
//! bot boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from constants here. No
//! sim rule is specific to a map: the same `TerrainWorld`, `StaticsWorld`, spawn and hazard code that the `world_1`
//! tests pin runs here on other data.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `Islands.ter`,
//! the statics' DTS files and the decompiled mission. So they run on the host only and are
//! `#[ignore]`d in a clean checkout. Run them with `cargo test -p botzin-sim --test islands -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

mod placement_support;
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
    kill_volume_box, killing_volume, water_coverage, water_rectangle, water_surface_z,
};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.Islands` holds the terrain placement, the 16 spawn spheres, the 36 statics, the water
/// block and the kill volume.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "Islands";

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

/// `maps.Islands`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no Islands in the content")?)
}

/// The parsed `Islands.ter` (`maps.Islands.terrainFile`, `M:62 terrainFile = "./Islands.ter"`).
fn ter(pack: &ContentPack) -> Check<botzin_terrain::Terrain> {
    let file = map(pack)?.terrain_file.as_deref().ok_or("no terrainFile")?;
    let bytes = fs::read(root().join("work/assets/data/missions").join(file))?;

    Ok(botzin_terrain::parse(&bytes)?)
}

/// The terrain of `Islands`, placed from the content alone.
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

/// `Islands` with its statics, as the shell builds it (`ffi.rs` `build`).
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library(pack)?,
    )?)
}

/// The decompiled `Islands.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/Islands.mis",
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
    Err(format!("no object {header} in Islands.mis").into())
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

/// `M:62-67` and the `.ter` file: the content places the block at `-1024 -1024 0` with 8-unit squares, and the ground
/// height at every grid vertex of the mission area (`M:10 Area = "-424 248 400 352"`, 51 x 45 vertices) is the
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
    assert_eq!(map.terrain_file.as_deref(), Some("Islands.ter"));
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
    // The islands rise out of the sea: the comparison is not of a flat field.
    assert!(highest - lowest > 5.0, "{lowest}..{highest}");
    Ok(())
}

/// `M:63 emptySquares = "99744"`: one run pair `(run << 16) | offset` (`terrData.cc:127`, `bin:0x746ce8`), a run of one
/// square. The square it names has no ground, and its neighbour before does.
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_empty_square_is_a_hole() -> Check<()> {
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

/// A ray cast on `Islands` (`castRayI`, `bin:0x6160c0`): a vertical segment at a grid vertex hits at the sample's
/// height, and oblique segments from above the islands into the ground hit a point that lies on the ground the height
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
    // The vertex (-224, 424): grid (100, 181).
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
        ([-400.0, 260.0, ceiling], [-40.0, 590.0, 0.0]),
        ([-30.0, 300.0, ceiling], [-410.0, 580.0, 0.0]),
        ([-200.0, 250.0, ceiling], [-210.0, 590.0, 0.0]),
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

/// `M:836-841` (`Trigger(KillTrigger)`, no `damageType`) and `M:311-340` (`WaterBlock(Water)`): the content carries the
/// mission's values and the hazard code reads them as it reads `world_1`'s (T-083). The trigger sets no `damageType`,
/// so `%trigger.damageType` in `KillTrigger::onEnterTrigger` (`script:base/server/fxdata.cs:2446`) is the empty
/// string (an absent dynamic field, `SimObject::getDataField`), and the volume's type is `""`. The kill box spans
/// `position + scale * polyhedron` and covers the whole mission area in x and y; every bot whose box reaches below its
/// top (`z 230.6`, under the water surface `240.6` and above the mission area's `bottom` 191) is killed by it. The
/// water surface is `position.z + scale.z` (`waterBlock.cc:123`).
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
    let trigger = mission_object(&text, "Trigger(KillTrigger)")?;
    let water = mission_object(&text, "WaterBlock(Water)")?;
    let [volume] = map.kill_volumes.as_slice() else {
        return Err("Islands has one kill volume".into());
    };
    let [block] = map.water.as_slice() else {
        return Err("Islands has one water block".into());
    };

    assert_eq!(floats(&trigger, "position")?, volume.position.to_vec());
    assert_eq!(floats(&trigger, "scale")?, volume.scale.to_vec());
    assert_eq!(floats(&trigger, "polyhedron")?, volume.polyhedron.concat());
    assert_eq!(
        trigger.get("damageType"),
        None,
        "M:836-841 sets no damageType"
    );
    assert_eq!(volume.damage_type, "");
    assert_eq!(trigger.get("rotation").map(String::as_str), Some("1 0 0 0"));
    assert_eq!(floats(&water, "position")?, block.position.to_vec());
    assert_eq!(floats(&water, "scale")?, block.scale.to_vec());
    assert_eq!(water.get("liquidType"), Some(&block.liquid_type));
    assert_eq!(block.name, "Water");

    let kill = kill_volume_box(volume);
    let [px, py, pz] = volume.position;
    let [sx, sy, sz] = volume.scale;

    assert_eq!(kill.min, [px, py - sy, pz]);
    assert_eq!(kill.max, [px + sx, py, pz + sz]);
    let [area_x, area_y, width, height] = map.mission_area.area;

    assert!(kill.min[0] <= area_x && kill.max[0] >= area_x + width);
    assert!(kill.min[1] <= area_y && kill.max[1] >= area_y + height);
    let surface = water_surface_z(block);
    let (low, high) = water_rectangle(block);

    assert_eq!(surface, block.position[2] + block.scale[2]);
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
                Some(""),
                "{id} at ({x}, {y})"
            );
            assert!(killing_volume(map, &over).is_none(), "{id}");
        }
    }
    Ok(())
}

/// What the original does with the empty damage type (`KillTrigger::onEnterTrigger`,
/// `script:base/server/fxdata.cs:2446`: `%obj.Damage("0", "0 0 0", "9999", %trigger.damageType)`): `Armor::Damage`
/// (`player.cs:1235`) takes it like any type, records `lastDmg[type] = ""` (`:1276`) with no source (`:1273-1275`
/// give `0`), applies the clamped damage and calls `onDeath` (`:1281`). `onDeath` (`game.cs:874`) matches none of the
/// hazard names (`DeepSpace`, `Lava`, `DeepWater`, `AcidWater`, `MissionArea`, `BoobyTrap`, `:888-912`), finds no
/// `%dmgClient` (`isObject("0")` is false, `:914`) and sends the suicide line (`:937-946`), then scores a self kill
/// (`:979 "%this.incScore(-2.0)"`). So a bot that falls under the kill volume's top dies, with no killer, an
/// empty damage type and a loss of 2 points.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_bot_in_the_kill_volume_without_a_damage_type_dies_with_an_empty_type() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let (mut state, _) = start_match(&pack, &world, &config([5, 6]), &clients())?;
    let bot = state.bots.first_mut().ok_or("no bot")?;
    let (id, client) = (bot.id, bot.client_id);
    let [x, y] = [-224.0, 424.0];

    assert_eq!(bot.life, botzin_game_schema::state::Life::Alive);
    bot.position = [x, y, kill.max[2] - 1.0];
    let input = TickInputs {
        tick: state.tick + 1,
        inputs: Vec::new(),
    };

    let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
    let dead = state.bots.iter().find(|bot| bot.id == id).ok_or("bot")?;
    let last = dead.last_damage.as_ref().ok_or("no damage recorded")?;

    assert_eq!(dead.life, botzin_game_schema::state::Life::Dead);
    assert_eq!(last.damage_type, "");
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
    Ok(())
}

/// `M:70-310`: the 16 spawn spheres. Each is above the terrain, and every point within a sphere's radius has ground
/// above the water surface and outside the kill volume, for every bot datablock, so a spawn never lands in the sea.
#[test]
#[ignore = "reads the original TER and DTS files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn every_spawn_is_above_the_terrain_and_clear_of_the_water() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let text = mission()?;
    let block = map.water.first().ok_or("no water")?;
    let surface = water_surface_z(block);
    let boxes = bot_boxes(&pack);
    let objects = mission_objects(&text, "SpawnSphere");
    let mut points = 0_u32;
    let mut missed = 0_u32;

    assert_eq!(map.spawns.len(), 16);
    assert_eq!(objects.len(), 16, "the mission has 16 spheres");
    // Two spheres are named `spawnpoint_6` (`M:145`, `M:295`): the file order tells them apart.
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
                // (`game.cs:617-622`) and keeps the sphere's own `z` when the cast misses, as it does for the
                // radius-2 spheres 1 and 3 (the ground is 16 to 17 units below their centre).
                let hit = drop_height(&world, x, y, cz + reach, cz - (sphere.radius * 8.0).floor())
                    .unwrap_or(cz);
                missed += u32::from(hit.to_bits() == cz.to_bits());

                assert!(
                    hit > surface,
                    "{}: ground {hit} under the water",
                    sphere.name
                );
                for (id, size) in &boxes {
                    for z in [hit, hit + SPAWN_OFFSET] {
                        let body = WorldBox::player([x, y, z], *size);

                        if z > hit {
                            // The final mission still has these peripheral overlaps. Check all other eligible cells.
                            let known_overlap = sphere.name == "spawnpoint_7"
                                && id == "BotG202Shape"
                                && dx == -4
                                && matches!(dy, 3 | 4);
                            assert!(
                                known_overlap || !placement_support::blocked(&world, &body, true),
                                "{} {id} at {x},{y}",
                                sphere.name
                            );
                        }
                        assert!(killing_volume(map, &body).is_none(), "{} {id}", sphere.name);
                        assert_eq!(
                            water_coverage(block, world.fluid_masks().first(), &body),
                            None,
                            "{} {id}",
                            sphere.name
                        );
                    }
                }
                points += 1;
            }
        }
    }
    assert!(points > 16 * 9);
    assert!(
        missed > 0 && missed < points,
        "{missed} of {points} casts missed"
    );
    Ok(())
}

/// `M:343-831`: the 36 `TSStatic` objects (palmtree x21, column x11, moai x2, ruin, tomb) load from the original DTS
/// files with the mission's placements, in file order. Each shape with a collision mesh is hit by a segment down
/// through the middle of its hull from above, and a ray from above the highest static's hull down onto its centre
/// stops on the static, not under it.
#[test]
#[ignore = "reads the original DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_island_statics_collide() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let objects = mission_objects(&mission()?, "TSStatic");
    let mut kinds: HashMap<&str, u32> = HashMap::new();

    assert_eq!(map.statics.len(), 36);
    assert_eq!(objects.len(), 36);
    for (placed, fields) in map.statics.iter().zip(&objects) {
        assert_eq!(floats(fields, "position")?, placed.position.to_vec());
        assert_eq!(floats(fields, "rotation")?, placed.rotation.to_vec());
        assert_eq!(floats(fields, "scale")?, placed.scale.to_vec());
        assert_eq!(
            fields.get("shapeName").map(String::as_str),
            Some(format!("~/data/shapes/{}", placed.shape).as_str())
        );
        *kinds.entry(placed.shape.as_str()).or_default() += 1;
    }
    assert_eq!(kinds.get("scene/palmtree.dts"), Some(&21));
    assert_eq!(kinds.get("scene/column.dts"), Some(&11));
    assert_eq!(kinds.get("scene/moai.dts"), Some(&2));
    assert_eq!(kinds.get("scene/ruin.dts"), Some(&1));
    assert_eq!(kinds.get("scene/tomb.dts"), Some(&1));
    assert_eq!(world.statics().len(), 36);
    let mut solid = 0;

    for (index, object) in world.statics().iter().enumerate() {
        let Some(centroid) = object.shape().hull_centroid() else {
            continue;
        };
        let middle = object.to_world(centroid);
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
    assert!(solid > 0, "no static has a collision mesh");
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

/// The match configuration on `Islands` with `seed`.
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

/// The match start on `Islands` is deterministic and uses the map's data: the same seed gives the same state hash
/// twice, every bot stands on the surface the world reports under it plus the spawn offset, within the jitter of one
/// of its team's spheres (`pickSpawnPoint`, `game.cs:1062`), out of the kill volume and out of the water. Checked
/// over 64 seeds.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_islands_deterministically() -> Check<()> {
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
                None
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

/// Plays [`TICKS`] ticks on `Islands`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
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

/// INV-NET-002 and INV-DATA-001 on `Islands`: a 4000-tick match with shots over the terrain and the statics, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_islands_replays_deterministically() -> Check<()> {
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

    println!("Islands: {explosions} explosions in {TICKS} ticks");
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
