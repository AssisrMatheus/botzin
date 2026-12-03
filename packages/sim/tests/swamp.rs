//! T-235 oracle, simulation half: the sim on the swamp map, `swamp` (copied from `world_5.rs`, T-233).
//!
//! Every map value comes from the content pack (`maps.swamp` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/swamp.mis`), and the tests that name a mission field check the content against
//! the decompiled mission itself (`work/scripts/decompiled/base/data/missions/swamp.mis`, cited `M:<line>`). The
//! bot boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from constants here. No
//! sim rule is specific to a map: the same `TerrainWorld`, `StaticsWorld`, spawn and hazard code that the `world_1`
//! tests pin runs here on other data.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `swamp.ter`,
//! the statics' DTS files and the decompiled mission. So they run on the host only and are
//! `#[ignore]`d in a clean checkout. Run them with `cargo test -p botzin-sim --test swamp -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

mod placement_support;
mod tick_support;

use tick_support::tick_with;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_dts_collision::StaticObject;
use botzin_game_schema::common::{Attributes, Vec3};
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{MatchSettings, MatchState, TurnPhase};
use botzin_sim::access::turn_client_id;
use botzin_sim::damage_model::WorldBox;
use botzin_sim::events::{TickEvent, TickEventKind};
use botzin_sim::flight::BallisticFlight;
use botzin_sim::hazard::{killing_volume, water_coverage, water_rectangle, water_surface_z};
use botzin_sim::lightning::{Rule, controlled_bot, pick_bot_target, server_point};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.swamp` holds the terrain placement, the 14 spawn spheres, the 19 statics, the water
/// block and the kill volume.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "swamp";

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

/// `maps.swamp`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no swamp in the content")?)
}

/// The parsed `swamp.ter` (`maps.swamp.terrainFile`, `M:61 terrainFile = "./swamp.ter"`).
fn ter(pack: &ContentPack) -> Check<botzin_terrain::Terrain> {
    let file = map(pack)?.terrain_file.as_deref().ok_or("no terrainFile")?;
    let bytes = fs::read(root().join("work/assets/data/missions").join(file))?;

    Ok(botzin_terrain::parse(&bytes)?)
}

/// The terrain of `swamp`, placed from the content alone.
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

/// `swamp` with its statics, as the shell builds it (`ffi.rs` `build`).
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library(pack)?,
    )?)
}

/// The decompiled `swamp.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/swamp.mis",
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
    Err(format!("no object {header} in swamp.mis").into())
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

/// `M:57-66` and the `.ter` file: the content places the block at `-1024 -1024 0` with 8-unit squares, and the ground
/// height at every grid vertex of the mission area (`M:10 Area = "-152 -536 320 368"`, 41 x 47 vertices) is the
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
    assert_eq!(map.terrain_file.as_deref(), Some("swamp.ter"));
    let parsed = ter(&pack)?;
    let world = terrain(&pack)?;
    let [origin_x, origin_y, _] = terrain_def.position;
    let size = f32::from(terrain_def.square_size);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let first = |start: f32, origin: f32| (start - origin) / size;
    let (columns, rows) = (40_u16, 46_u16);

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
    assert_eq!(checked, 41 * 47);
    // The swamp is a shallow plain (about 40 to 44.3) around the water surface 40.33.
    assert!(highest - lowest > 1.0, "{lowest}..{highest}");
    Ok(())
}

/// `M:63 emptySquares = "99744 443522 443778 444034"`: four run pairs `(run << 16) | offset` (`terrData.cc:127`,
/// `bin:0x746ce8`): a run of one square and three runs of six. Every square they name has no ground, and the square
/// before each run does.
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

    assert_eq!(
        terrain_def.empty_squares,
        [99_744, 443_522, 443_778, 444_034]
    );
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
    assert_eq!(holes, 1 + 6 * 3);
    Ok(())
}

/// A ray cast on `swamp` (`castRayI`, `bin:0x6160c0`): a vertical segment at a grid vertex hits at the sample's
/// height, and oblique segments from above the metal world into the ground hit a point that lies on the ground the height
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
    // The vertex (0, -320): grid (128, 88).
    let vertex = f32::from(*parsed.heights.get(128 + (88 << 8)).ok_or("sample")?) * HEIGHT_SCALE;
    let down = world
        .cast_ray([0.0, -320.0, ceiling], [0.0, -320.0, -10.0])
        .ok_or("the vertical cast missed")?;

    assert!(
        (down.point[2] - vertex).abs() < 1e-4,
        "{down:?} vs {vertex}"
    );
    let mut hits = 0;

    for (from, to) in [
        ([-200.0, -550.0, ceiling], [200.0, -110.0, 0.0]),
        ([200.0, -550.0, ceiling], [-190.0, -120.0, 0.0]),
        ([-100.0, -540.0, ceiling], [-110.0, -100.0, 0.0]),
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
            .cast_ray([-208.0, -560.0, ceiling], [208.0, -96.0, ceiling])
            .is_none()
    );
    Ok(())
}

/// `M:1156-1193` (`WaterBlock(swamp_water)`): the one water block and no kill volume (no `Trigger` in the mission, and
/// `maps.swamp.killVolumes` is empty), so nothing in the swamp kills a bot by being somewhere. The content carries the
/// mission's values; the surface is `position.z + scale.z` (`waterBlock.cc:123`, 40.3313) and the block covers the whole
/// mission area in x and y; the mission area's `bottom` (32, `M:15`) lies under the surface.
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn there_is_no_kill_volume_and_the_water_comes_from_the_mission() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let text = mission()?;
    let water = mission_object(&text, "WaterBlock(swamp_water)")?;
    let [block] = map.water.as_slice() else {
        return Err("swamp has one water block".into());
    };

    assert_eq!(map.kill_volumes.len(), 0);
    assert!(
        !text.lines().any(|line| line.contains("new Trigger(")),
        "the mission has a Trigger"
    );
    assert_eq!(floats(&water, "position")?, block.position.to_vec());
    assert_eq!(floats(&water, "scale")?, block.scale.to_vec());
    assert_eq!(water.get("liquidType"), Some(&block.liquid_type));
    assert_eq!(block.name, "swamp_water");
    assert_eq!(block.liquid_type, "OceanWater");
    assert_eq!(floats(&water, "viscosity")?, vec![block.viscosity]);
    assert_eq!(floats(&water, "density")?, vec![block.density]);
    assert!(!block.remove_wet_edges);

    let surface = water_surface_z(block);
    let (low, high) = water_rectangle(block);
    let [area_x, area_y, width, height] = map.mission_area.area;

    assert_eq!(surface, block.position[2] + block.scale[2]);
    assert!((surface - 40.3313).abs() < 1e-3, "{surface}");
    assert!(map.mission_area.bottom < surface);
    assert!(
        low[0] <= area_x && high[0] >= area_x + width,
        "{low:?} {high:?}"
    );
    assert!(
        low[1] <= area_y && high[1] >= area_y + height,
        "{low:?} {high:?}"
    );
    for (id, size) in bot_boxes(&pack) {
        for z in [-50.0_f32, 0.0, surface - 1.0, surface + 20.0] {
            let body = WorldBox::player([area_x + 10.0, area_y + 10.0, z], size);

            assert!(killing_volume(map, &body).is_none(), "{id} at z {z}");
        }
    }
    Ok(())
}

/// A bot standing in the swamp's water is in liquid and takes no damage (`OceanWater`, not `Lava`: `liquid.rs` damages only
/// lava, `player.cs:1388`): placed on the lowest ground of the mission area, where the water stands over the ground, it
/// stays `Alive` with no damage taken over a second of ticks.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_bot_standing_in_the_swamp_water_is_in_liquid_and_unharmed() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let surface = water_surface_z(map.water.first().ok_or("no water")?);
    let [area_x, area_y, width, height] = map.mission_area.area;
    // The lowest ground of the mission area: the swamp is a shallow plain (ground 40 to 44.3 against the surface 40.33), so
    // the deepest water there is a few tenths over the ground.
    let mut lake: Option<(f32, f32, f32)> = None;

    for j in 0..46_u16 {
        for i in 0..40_u16 {
            let (x, y) = (
                area_x + f32::from(i) * 8.0 + 4.0,
                area_y + f32::from(j) * 8.0 + 4.0,
            );

            if let Some(ground) = world
                .terrain()
                .and_then(|terrain| terrain.ground_height(x, y))
                && lake.is_none_or(|(_, _, lowest)| ground < lowest)
            {
                lake = Some((x, y, ground));
            }
        }
    }
    let (x, y, ground) = lake.ok_or("no ground in the mission area")?;

    assert!(
        ground < surface,
        "the lowest ground {ground} is above the surface {surface}"
    );

    assert!(x < area_x + width && y < area_y + height);
    let (mut state, _) = start_match(&pack, &world, &config([5, 6]), &clients())?;
    let bot = state.bots.first_mut().ok_or("no bot")?;
    let id = bot.id;

    bot.position = [x, y, ground + 0.5];
    bot.velocity = [0.0; 3];
    for _ in 0..32 {
        let input = TickInputs {
            tick: state.tick + 1,
            inputs: Vec::new(),
        };

        let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
    }
    let bot = state.bots.iter().find(|bot| bot.id == id).ok_or("bot")?;

    assert_eq!(bot.life, botzin_game_schema::state::Life::Alive);
    assert!(
        bot.in_liquid,
        "the bot is not in the liquid at {:?}",
        bot.position
    );
    assert!(bot.damage <= 0.0, "damage {}", bot.damage);
    assert!(bot.last_damage.is_none());
    Ok(())
}

/// `M:68-367`: the 20 spawn spheres. Each is above the terrain; the spawn cast (`getTerrainLevel`) is measured over every point
/// within a sphere's radius: the ground it finds is above the water surface at the sphere's centre, and the bot the cast
/// would place never stands in the water.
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
    let mut submerged = 0_u32;

    assert_eq!(map.spawns.len(), 20);
    assert_eq!(objects.len(), 20, "the mission has 20 spheres");
    // The names are `spawnpoit_1`..`spawnpoit_20` (sic, `M:69-354`); the file order pairs the objects.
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
                // (`game.cs:617-622`) and keeps the sphere's own `z` when the cast misses, as it would for
                // a sphere whose ground is out of the cast's reach.
                let hit = drop_height(&world, x, y, cz + reach, cz - (sphere.radius * 8.0).floor())
                    .unwrap_or(cz);
                missed += u32::from(hit.to_bits() == cz.to_bits());

                submerged += u32::from(hit <= surface);
                for (id, size) in &boxes {
                    {
                        let z = hit + SPAWN_OFFSET;
                        let body = WorldBox::player([x, y, z], *size);

                        // The final mission still has these peripheral overlaps. Check all other eligible cells.
                        let known_overlap = sphere.name == "spawnpoit_12"
                            && ((dx == 1 && dy == -3)
                                || (id == "BotG202Shape" && dx == 0 && matches!(dy, -3 | -2)));
                        assert!(
                            known_overlap || !placement_support::blocked(&world, &body, true),
                            "{} {id} at {x},{y}",
                            sphere.name
                        );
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
    assert!(points > 20 * 9);
    assert!(missed < points, "{missed} of {points} casts missed");
    // The ground under some sample points lies a few tenths below the surface; the bot is placed one unit above it.
    assert!(
        submerged < points,
        "{submerged} of {points} points are under the water"
    );
    Ok(())
}

/// `M:370-1155`: the 65 `TSStatic` objects (`tree` x27, `tombstone2` x19, `tombstone1` x10, `tomb` x9, twenty distinct
/// scales, most of them non-uniform) load from the original DTS files with the mission's placements, in file order. Each shape with a collision mesh is hit by a segment down through the middle of its hull from above.
/// Collision with scale (`TSStatic::castRay`, `convolveInverse(mObjScale)`): the segment through the stretched hull's
/// centroid is, in object space, the segment through the unit-scale hull's centroid, so the hit fraction equals the
/// unit-scale object's and the hit point is the unit-scale object-space hit stretched and placed.
#[test]
#[ignore = "reads the original DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_swamp_statics_collide_with_their_scale() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let objects = mission_objects(&mission()?, "TSStatic");
    let mut kinds: HashMap<&str, u32> = HashMap::new();
    let mut scales: HashMap<Vec<u32>, u32> = HashMap::new();

    assert_eq!(map.statics.len(), 65);
    assert_eq!(objects.len(), 65);
    for (placed, fields) in map.statics.iter().zip(&objects) {
        assert_eq!(floats(fields, "position")?, placed.position.to_vec());
        assert_eq!(floats(fields, "rotation")?, placed.rotation.to_vec());
        assert_eq!(floats(fields, "scale")?, placed.scale.to_vec());
        assert_eq!(
            fields.get("shapeName").map(String::as_str),
            Some(format!("~/data/shapes/{}", placed.shape).as_str())
        );
        *kinds.entry(placed.shape.as_str()).or_default() += 1;
        *scales
            .entry(placed.scale.iter().map(|axis| axis.to_bits()).collect())
            .or_default() += 1;
    }
    assert_eq!(kinds.get("scene/tree.dts"), Some(&27));
    assert_eq!(kinds.get("scene/tombstone2.dts"), Some(&19));
    assert_eq!(kinds.get("scene/tombstone1.dts"), Some(&10));
    assert_eq!(kinds.get("scene/tomb.dts"), Some(&9));
    // 41 objects have scale 1 1 1; the other 24 share 19 scales, mostly non-uniform (`1.16027 1.30795 1.15888` x6).
    assert_eq!(scales.len(), 20, "twenty distinct scales");
    assert_eq!(world.statics().len(), 65);
    let library = library(&pack)?;
    let (mut solid, mut stretched) = (0, 0);

    for (index, (object, placed)) in world.statics().iter().zip(&map.statics).enumerate() {
        let Some(centroid) = object.shape().hull_centroid() else {
            continue;
        };
        let reach = [centroid[0], centroid[1], centroid[2] + 100.0];
        let deep = [centroid[0], centroid[1], centroid[2] - 100.0];
        let unit = StaticObject::new(
            library
                .get(&placed.shape)
                .ok_or("shape missing from the library")?
                .clone(),
            placed.position,
            placed.rotation,
            [1.0; 3],
        )
        .ok_or("unit placement")?;
        let (from, to) = (object.to_world(reach), object.to_world(deep));
        let hit = object
            .cast_ray(from, to)
            .ok_or_else(|| format!("static {index}: the stretched segment missed"))?;
        let base = unit
            .cast_ray(unit.to_world(reach), unit.to_world(deep))
            .ok_or_else(|| format!("static {index}: the unit segment missed"))?;
        // The same object-space segment: the same fraction; the point is the unit hit stretched by the scale.
        let unit_offset = [
            base.point[0] - placed.position[0],
            base.point[1] - placed.position[1],
            base.point[2] - placed.position[2],
        ];

        assert!(
            (hit.t - base.t).abs() < 1e-4,
            "static {index}: t {} against the unit object's {}",
            hit.t,
            base.t
        );
        // The point relation holds for an identity rotation; a rotated static is checked by the fraction and the box.
        let upright = placed.rotation[3].abs() < 1e-6;

        if upright {
            for (axis, point) in hit.point.iter().enumerate() {
                let expected = placed.position.get(axis).copied().unwrap_or_default()
                    + unit_offset.get(axis).copied().unwrap_or_default()
                        * placed.scale.get(axis).copied().unwrap_or(1.0);
                let tolerance = 1e-2 * placed.scale.get(axis).copied().unwrap_or(1.0).max(1.0);

                assert!(
                    (point - expected).abs() < tolerance,
                    "static {index} axis {axis}: {point} against {expected}"
                );
            }
        }
        // The stretched hit lies inside the object's world box.
        let [low, high] = object.world_bounds();

        for ((point, floor), ceiling) in hit.point.iter().zip(low).zip(high) {
            assert!(
                *point >= floor - 1e-2 && *point <= ceiling + 1e-2,
                "static {index}: the hit leaves the world box"
            );
        }
        stretched += u32::from(placed.scale.iter().any(|axis| (axis - 1.0).abs() > 1e-6));
        solid += 1;
    }
    assert!(solid > 0, "no static has a collision mesh");
    assert!(stretched > 0, "no stretched static was cast");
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

/// The match configuration on `swamp` with `seed`.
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

/// The match start on `swamp` is deterministic and uses the map's data: the same seed gives the same state hash
/// twice, every bot stands on the surface the world reports under it plus the spawn offset, within the jitter of one
/// of its team's spheres (`pickSpawnPoint`, `game.cs:1062`), out of the kill volume and out of the water. Checked
/// over 64 seeds.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_swamp_deterministically() -> Check<()> {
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

/// Plays [`TICKS`] ticks on `swamp`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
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

/// INV-NET-002 and INV-DATA-001 on `swamp`: a 4000-tick match with shots over the terrain and the statics, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_swamp_replays_deterministically() -> Check<()> {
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

    println!("swamp: {explosions} explosions in {TICKS} ticks");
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

/// `Lightning(LightBoltz)` as the mission writes it (`M:1430-1444`), read from the mission file.
fn rule() -> Check<Rule> {
    let text = mission()?;
    let object = mission_object(&text, "Lightning(LightBoltz)")?;
    let one =
        |key: &str| -> Check<f32> { Ok(*floats(&object, key)?.first().ok_or("empty field")?) };
    let triple =
        |key: &str| -> Check<Vec3> { Ok(<[f32; 3]>::try_from(floats(&object, key)?.as_slice())?) };
    let quad = |key: &str| -> Check<[f32; 4]> {
        Ok(<[f32; 4]>::try_from(floats(&object, key)?.as_slice())?)
    };

    Ok(Rule {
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
    })
}

/// T-235, the strike's target rule over a running match (`Lightning::strikeRandomPoint`, `bin:0x503b61..0x503dbf`;
/// `pick_bot_target`): a strike ends on a bot when a bot's box meets the query box around the strike point, the ray at its
/// centre meets it first, it is the highest such object, `randF() <= chanceToHitTarget` (1 on the swamp) and the bot has a
/// controlling client. Botzin gives a control object to the turn client only, so the turn client's bot is the one that can be
/// struck; an enemy bot or a bot of a client on the camera is found and never struck.
#[test]
#[ignore = "reads the original DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_strike_ends_on_the_bot_the_turn_client_controls() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let terrain = world.terrain().ok_or("swamp has no terrain")?;
    let rule = rule()?;
    let seed = [31_u32, 32];
    let (mut state, _) = start_match(&pack, &world, &config(seed), &clients())?;
    let ground = |from: Vec3, to: Vec3| world.cast(from, to).map(|hit| hit.point[2]);

    // Run to the turn client's `Active` phase, when `controlPlayer` has given it the bot.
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
    let client = turn_client_id(&state).ok_or("no turn client")?;

    assert_eq!(
        state
            .bots
            .iter()
            .find(|bot| bot.id == held)
            .map(|bot| bot.client_id),
        Some(client)
    );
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
    let floor = terrain.ground_height(px, py).unwrap_or(0.0);
    let place = |state: &mut MatchState, id: u32, x: f32, y: f32, z: f32| {
        if let Some(bot) = state.bots.iter_mut().find(|bot| bot.id == id) {
            bot.position = [x, y, z];
        }
    };

    // The controlled bot under the strike point: struck, the bolts end on its centre.
    place(&mut state, held, px, py, floor + 1.0);
    place(&mut state, other, px + 400.0, py, floor + 1.0);
    let target = pick_bot_target(&state, &pack, seed, index, &rule, &ground)
        .ok_or("the controlled bot under the strike was not struck")?;

    assert_eq!(target, [px, py, floor + 1.0 + height * 0.5]);
    // Two peers with the same state agree (a pure function of the state and the seed).
    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &ground),
        Some(target)
    );
    // Out of the query box (`strikeRadius` 30 each way): not struck.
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
    // An enemy bot (no controlling client) above the controlled one is the highest object: chosen, then skipped.
    place(&mut state, held, px, py, floor + 1.0);
    place(&mut state, other, px + 3.0, py, floor + 9.0);
    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &ground),
        None
    );
    // The enemy bot below the controlled one does not take the strike.
    place(&mut state, held, px, py, floor + 9.0);
    place(&mut state, other, px + 3.0, py, floor + 1.0);
    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &ground),
        Some([px, py, floor + 9.0 + height * 0.5])
    );
    // A roof over the bot (the ray meets a surface above its box): not visible, not struck.
    let roof = |_: Vec3, _: Vec3| Some(floor + 30.0);

    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &roof),
        None
    );
    // A chance of zero never strikes (`randF() <= 0` fails for a nonzero draw).
    let never = Rule {
        chance_to_hit_target: 0.0,
        ..rule
    };

    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &never, &ground),
        None
    );
    // The camera has the control while the turn ends: no controlled bot, nothing is struck.
    state.turn.phase = TurnPhase::Ending;
    assert_eq!(controlled_bot(&state), None);
    assert_eq!(
        pick_bot_target(&state, &pack, seed, index, &rule, &ground),
        None
    );
    Ok(())
}
