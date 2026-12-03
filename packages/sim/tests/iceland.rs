//! T-191 oracle, simulation half: the sim on the snow map, `iceland`.
//!
//! Every map value comes from the content pack (`maps.iceland` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/iceland.mis`), and the tests that name a mission field check the content against
//! the decompiled mission itself (`work/scripts/decompiled/base/data/missions/iceland.mis`, cited `I:<line>`). The
//! bot boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from constants here. No
//! sim rule is specific to a map: the same `TerrainWorld`, `StaticsWorld`, spawn and hazard code that the `world_1`
//! tests pin runs here on other data.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `iceland.ter`,
//! `scene/woodbridge.dts`, `scene/woodbridge2.dts` and the decompiled mission. So they run on the host only and are
//! `#[ignore]`d in a clean checkout. Run them with `cargo test -p botzin-sim --test iceland -- --ignored --nocapture`.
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
    MIN_WATER_COVERAGE, kill_volume_box, killing_volume, update_container, water_coverage,
    water_rectangle, water_surface_z,
};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::state_hash;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.iceland` holds the terrain placement, the 20 spawn spheres, the 3 statics, the water
/// block and the kill volume.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "iceland";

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

/// `maps.iceland`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no iceland in the content")?)
}

/// The parsed `iceland.ter` (`maps.iceland.terrainFile`, `I:63 terrainFile = "./iceland.ter"`).
fn ter(pack: &ContentPack) -> Check<botzin_terrain::Terrain> {
    let file = map(pack)?.terrain_file.as_deref().ok_or("no terrainFile")?;
    let bytes = fs::read(root().join("work/assets/data/missions").join(file))?;

    Ok(botzin_terrain::parse(&bytes)?)
}

/// The terrain of `iceland`, placed from the content alone.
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

/// `iceland` with its statics, as the shell builds it (`ffi.rs` `build`).
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library(pack)?,
    )?)
}

/// The decompiled `iceland.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/iceland.mis",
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
    Err(format!("no object {header} in iceland.mis").into())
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

/// `I:63-71` and the `.ter` file: the content places the block at `-1024 -1024 0` with 8-unit squares, and the ground
/// height at every grid vertex of the mission area (`I:10 Area = "-176 -408 320 320"`, 41 x 41 vertices) is the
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
    assert_eq!(map.terrain_file.as_deref(), Some("iceland.ter"));
    let parsed = ter(&pack)?;
    let world = terrain(&pack)?;
    let [origin_x, origin_y, _] = terrain_def.position;
    let size = f32::from(terrain_def.square_size);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let first = |start: f32, origin: f32| (start - origin) / size;
    let (mut checked, mut lowest, mut highest) = (0, f32::MAX, f32::MIN);

    for j in 0..=40_u16 {
        for i in 0..=40_u16 {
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
    assert_eq!(checked, 41 * 41);
    // The field has water floor (0) and hills (above 80) inside the area: the comparison is not of a flat field.
    assert!(lowest < 1.0 && highest > 80.0, "{lowest}..{highest}");
    Ok(())
}

/// `I:65 emptySquares = "99744 443522 443778 444034"`: run pairs `(run << 16) | offset` (`terrData.cc:127`,
/// `bin:0x746ce8`). Every square they name has no ground, and its neighbours do.
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_empty_squares_are_holes() -> Check<()> {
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
            assert!(world.cast_ray([x, y, 200.0], [x, y, -10.0]).is_none());
            holes += 1;
        }
        // The square before the run is solid.
        let before = offset - 1;
        let (x, y) = (
            origin_x + (f32::from(u16::try_from(before & 255)?) + 0.5) * size,
            origin_y + (f32::from(u16::try_from(before >> 8)?) + 0.5) * size,
        );

        assert!(world.ground_height(x, y).is_some(), "square {before}");
    }
    assert_eq!(holes, 1 + 6 + 6 + 6);
    Ok(())
}

/// A ray cast on `iceland` (`castRayI`, `bin:0x6160c0`): a vertical segment at a grid vertex hits at the sample's
/// height, and a long oblique segment from above the bridges toward the far side of the area hits a point that lies
/// on the ground the height query reports, with a unit normal that points up. A segment that stays above the
/// highest sample misses.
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
    // The vertex (16, -184): grid (130, 105).
    let vertex = f32::from(*parsed.heights.get(130 + (105 << 8)).ok_or("sample")?) * HEIGHT_SCALE;
    let down = world
        .cast_ray([16.0, -184.0, ceiling], [16.0, -184.0, -10.0])
        .ok_or("the vertical cast missed")?;

    assert!(
        (down.point[2] - vertex).abs() < 1e-4,
        "{down:?} vs {vertex}"
    );
    let mut hits = 0;

    for (from, to) in [
        ([-16.0, -187.0, 150.0], [120.0, -400.0, -20.0]),
        ([-170.0, -100.0, 120.0], [140.0, -400.0, -5.0]),
        ([100.0, -100.0, 110.0], [-170.0, -390.0, 0.0]),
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
            .cast_ray([-176.0, -408.0, ceiling], [144.0, -88.0, ceiling])
            .is_none()
    );
    Ok(())
}

/// `I:511-518` (`Trigger(KillTrigger)`) and `I:473-509` (`WaterBlock(ocean)`): the content carries the mission's
/// values, and the hazard code reads them as it reads `world_1`'s (T-083). The kill box spans
/// `position + scale * polyhedron`; it covers the whole mission area in x and y, so any bot whose box reaches below
/// its top dies with `DeepWater`, for every bot datablock. The water surface is `position.z + scale.z`
/// (`waterBlock.cc:123`) and the block's rectangle covers the mission area.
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
    let ocean = mission_object(&text, "WaterBlock(ocean)")?;
    let [volume] = map.kill_volumes.as_slice() else {
        return Err("iceland has one kill volume".into());
    };
    let [block] = map.water.as_slice() else {
        return Err("iceland has one water block".into());
    };

    assert_eq!(floats(&trigger, "position")?, volume.position.to_vec());
    assert_eq!(floats(&trigger, "scale")?, volume.scale.to_vec());
    assert_eq!(floats(&trigger, "polyhedron")?, volume.polyhedron.concat());
    assert_eq!(trigger.get("damageType"), Some(&volume.damage_type));
    assert_eq!(trigger.get("rotation").map(String::as_str), Some("1 0 0 0"));
    assert_eq!(floats(&ocean, "position")?, block.position.to_vec());
    assert_eq!(floats(&ocean, "scale")?, block.scale.to_vec());
    assert_eq!(ocean.get("liquidType"), Some(&block.liquid_type));
    assert_eq!(block.name, "ocean");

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
                Some("DeepWater"),
                "{id} at ({x}, {y})"
            );
            assert!(killing_volume(map, &over).is_none(), "{id}");
        }
    }
    Ok(())
}

/// A finding, pinned: on `iceland` the water surface (`59.2075`) is `1.0718` above the kill volume's top
/// (`58.1357`), where `world_1`'s is `0.1448` (`hazards.rs`). So a bot standing between the two is alive and
/// covered by more than the `0.1` at which `updateContainer` starts the water drag and buoyancy (`bin:0x4c2d30`), and
/// the mission area has ground in that band. Found by T-191; T-198 ports the water drag and buoyancy (the two tests
/// after this one). `HYPOTHESIS`: the block's fluid mask (`bin:0x60abc0`, not recovered) covers that ground;
/// `point_in_water_region` is its upper bound.
#[test]
#[ignore = "reads the original TER file from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stderr,
    reason = "the assertions are the test and the count is the finding"
)]
fn iceland_has_ground_where_the_water_physics_acts() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = terrain(&pack)?;
    let block = map.water.first().ok_or("no water")?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let surface = water_surface_z(block);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let mut band = Vec::new();
    let mut x = area_x;

    while x < area_x + width {
        let mut y = area_y;

        while y < area_y + height {
            let ground = world.ground_height(x, y).ok_or("a hole")?;

            if ground > kill.max[2] && ground < surface {
                band.push([x, y, ground]);
            }
            y += 1.0;
        }
        x += 1.0;
    }
    eprintln!(
        "{} of {} one-unit samples of the mission area stand between the kill top {} and the surface {surface}",
        band.len(),
        width * height,
        kill.max[2]
    );
    // The lowest ground of the band, just above the kill volume's top: the deepest a bot can stand alive.
    let [x, y, ground] = band
        .iter()
        .copied()
        .min_by(|a, b| a[2].total_cmp(&b[2]))
        .ok_or("band")?;

    for (id, size) in bot_boxes(&pack) {
        let standing = WorldBox::player([x, y, ground], size);
        let coverage = water_coverage(block, world.fluid_masks().first(), &standing)
            .ok_or("not in the water")?;

        assert!(killing_volume(map, &standing).is_none(), "{id}");
        assert!(coverage >= MIN_WATER_COVERAGE, "{id}: {coverage}");
    }
    Ok(())
}

/// `I:72-372`: the 20 spawn spheres of the content are the mission's, and every point `getTerrainLevel` can pick in
/// each (`script:base/server/game.cs:613-620`: `x + mFloor(getRandom(rad * 2) - rad)`, the same for y, so the 81
/// whole offsets in `-4..=4` for radius 4; the ray from `z + mFloor(rad)` to `z - mFloor(rad * 8)` against terrain and
/// statics) finds ground below the sphere's centre; the bot placed there (1 unit up, `game.cs:1139`) and the bot at
/// rest on that ground are out of the kill volume and out of the water (`isPointValid` refuses only lava and acid,
/// `game.cs:596`, so the port must keep the sphere layout honest itself), for every bot datablock.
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
    let mut points = 0;

    assert_eq!(map.spawns.len(), 20);
    assert_eq!(
        text.matches("new SpawnSphere(").count(),
        20,
        "the mission has 20 spheres"
    );
    for sphere in &map.spawns {
        let fields = mission_object(&text, &format!("SpawnSphere({})", sphere.name))?;

        assert_eq!(floats(&fields, "position")?, sphere.position.to_vec());
        assert_eq!(floats(&fields, "Radius")?, vec![sphere.radius]);
        assert_eq!(floats(&fields, "team")?, vec![f32::from(sphere.team)]);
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
            reason = "the radius is a whole number of units (4)"
        )]
        let whole = reach as i16;

        for dx in -whole..=whole {
            for dy in -whole..=whole {
                let (x, y) = (cx + f32::from(dx), cy + f32::from(dy));
                let hit = drop_height(&world, x, y, cz + reach, cz - (sphere.radius * 8.0).floor())
                    .ok_or_else(|| format!("{}: no ground at ({x}, {y})", sphere.name))?;

                assert!(
                    hit > surface,
                    "{}: ground {hit} under the water",
                    sphere.name
                );
                for (id, size) in &boxes {
                    for z in [hit, hit + SPAWN_OFFSET] {
                        let body = WorldBox::player([x, y, z], *size);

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
    assert_eq!(points, 20 * 81);
    Ok(())
}

/// `I:376-414`: the 3 statics are `Platform_3` (`woodbridge2.dts`, unrotated) and `bridge_6`, `bridge_5`
/// (`woodbridge.dts`, turned about 91 degrees about a near-vertical axis), with the mission's placements. All three
/// load from the original DTS, a segment down through the middle of each one's collision hull enters it from above,
/// the platform's top is its hull's top plane (`0.5449`, the same file as `world_1`'s `Platform_1`) over its
/// position, and the bridges join it: walking the line `y = -187.5` (the three objects' `y`, `I:377`, `:390`, `:403`)
/// from one bridge to the other, the world answers with a static above the terrain everywhere, and no step between
/// samples `0.25` apart, nor between the platform's top and either deck half a unit off its edges, is taller than any
/// bot's `maxStepHeight` (`content.bots.<id>.armor`, the ledge `Player::step` climbs, `player_sweep.rs`).
#[test]
#[ignore = "reads the original DTS and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_woodbridge_statics_collide() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let ground = terrain(&pack)?;
    let text = mission()?;
    let names: Vec<_> = map
        .statics
        .iter()
        .map(|placed| (placed.name.as_deref(), placed.shape.as_str()))
        .collect();

    assert_eq!(
        names,
        [
            (Some("Platform_3"), "scene/woodbridge2.dts"),
            (Some("bridge_6"), "scene/woodbridge.dts"),
            (Some("bridge_5"), "scene/woodbridge.dts"),
        ]
    );
    assert_eq!(world.statics().len(), 3);
    for placed in &map.statics {
        let fields = mission_object(
            &text,
            &format!("TSStatic({})", placed.name.as_deref().unwrap_or("")),
        )?;

        assert_eq!(floats(&fields, "position")?, placed.position.to_vec());
        assert_eq!(floats(&fields, "rotation")?, placed.rotation.to_vec());
        assert_eq!(floats(&fields, "scale")?, placed.scale.to_vec());
        assert_eq!(
            fields.get("shapeName").map(String::as_str),
            Some(format!("~/data/shapes/{}", placed.shape).as_str())
        );
    }
    for (index, object) in world.statics().iter().enumerate() {
        let centroid = object.shape().hull_centroid().ok_or("no collision mesh")?;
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
    }
    let platform = map.statics.first().ok_or("no statics")?;
    let [low, high] = world
        .statics()
        .first()
        .and_then(|object| object.shape().hull_extent())
        .ok_or("no hull")?;
    let top = platform.position[2] + high[2] * platform.scale[2];
    let [px, py, pz] = platform.position;

    assert!((high[2] - 0.5449).abs() < 1e-3, "hull top {}", high[2]);
    let on_top = drop_height(&world, px, py, pz + 30.0, pz - 30.0).ok_or("missed the platform")?;

    assert!((on_top - top).abs() < 1e-3, "{on_top} vs {top}");
    let step = pack
        .bots
        .values()
        .map(|def| def.armor.max_step_height)
        .fold(f32::INFINITY, f32::min);

    assert!(step.is_finite() && step > 0.0, "{step}");
    // Both bridge decks, half a unit off the platform's x edges.
    for x in [px + low[0] - 0.5, px + high[0] + 0.5] {
        let deck = drop_height(&world, x, -187.5, top + 10.0, top - 10.0).ok_or("no deck")?;
        let bare = ground.ground_height(x, -187.5).ok_or("no ground")?;

        assert!(deck > bare + 1.0, "x {x}: {deck} is the terrain {bare}");
        assert!(
            (deck - top).abs() < step,
            "deck {deck} at x {x}, platform {top}"
        );
    }
    let mut previous: Option<f32> = None;
    let mut x = -35.0_f32;

    while x <= -1.0 {
        let deck = drop_height(&world, x, -187.5, 120.0, 0.0).ok_or("no surface")?;
        let bare = ground.ground_height(x, -187.5).ok_or("no ground")?;

        assert!(deck > bare + 0.01, "x {x}: {deck} is the terrain {bare}");
        if let Some(before) = previous {
            assert!(
                (deck - before).abs() < step,
                "x {x}: step {before} -> {deck}"
            );
        }
        previous = Some(deck);
        x += 0.25;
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

/// The match configuration on `iceland` with `seed`.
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

/// The match start on `iceland` is deterministic and uses the map's data: the same seed gives the same state hash
/// twice, every bot stands on the surface the world reports under it plus the spawn offset, within the jitter of one
/// of its team's spheres (`pickSpawnPoint`, `game.cs:1062`), out of the kill volume and out of the water. Checked
/// over 64 seeds.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_iceland_deterministically() -> Check<()> {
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

/// Plays [`TICKS`] ticks on `iceland`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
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

/// INV-NET-002 and INV-DATA-001 on `iceland`: a 4000-tick match with shots over the terrain and the statics, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_iceland_replays_deterministically() -> Check<()> {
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

    println!("iceland: {explosions} explosions in {TICKS} ticks");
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

/// `TickSec` (`bin:0x721020`).
const DT: f64 = 0.032;

/// `Player::mGravity` (`bin:0x8fbab8`).
const GRAVITY: f64 = -20.0;

/// The lowest ground of the shore band (between the kill volume's top and the water surface) in one-unit samples of
/// the mission area: the deepest a bot can stand alive ([`iceland_has_ground_where_the_water_physics_acts`]).
fn deepest_band_ground(pack: &ContentPack, world: &dyn WorldQuery) -> Check<Vec3> {
    let map = map(pack)?;
    let block = map.water.first().ok_or("no water")?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let surface = water_surface_z(block);
    let [area_x, area_y, width, height] = map.mission_area.area;
    let mut best: Option<Vec3> = None;
    let mut x = area_x;

    while x < area_x + width {
        let mut y = area_y;

        while y < area_y + height {
            let ground = world.ground_height(x, y).ok_or("a hole")?;

            if ground > kill.max[2] && ground < surface && best.is_none_or(|b| ground < b[2]) {
                best = Some([x, y, ground]);
            }
            y += 1.0;
        }
        x += 1.0;
    }
    Ok(best.ok_or("no band")?)
}

/// `updateContainer` (`bin:0x4c2d30`) as written in the rule, in `f64`: the coverage of a box from `bottom` of height
/// `height` under a surface at `surface`, then the drag and buoyancy from a coverage of 0.1 (`[coverage, drag,
/// buoyancy]`).
fn container_rule(drag: f64, density: f64, water: [f64; 3], bottom: f64, height: f64) -> [f64; 3] {
    let [surface, viscosity, water_density] = water;

    if bottom > surface {
        return [0.0, drag, 0.0];
    }
    let coverage = ((surface - bottom) / height).clamp(0.0, 1.0);

    if coverage < f64::from(MIN_WATER_COVERAGE) {
        return [coverage, drag, 0.0];
    }
    [
        coverage,
        drag * viscosity * coverage,
        water_density / density * coverage,
    ]
}

/// T-198 on `iceland`: the water block's `density` and `viscosity` in the content are the mission's (`I:481 density =
/// "1"`, `I:482 viscosity = "8"`), and a bot of every datablock standing on the deepest ground of the shore band gets
/// the container of the rule (`ShapeBase::updateContainer`, `bin:0x4c2d30`): coverage above 0.1, the drag `drag x 8 x
/// coverage` and the buoyancy `1 / density x coverage` of its datablock (`player.cs:598` drag 0.3, `:600` density 10).
#[test]
#[ignore = "reads the original TER file and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_bot_in_the_shore_band_gets_the_water_container() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let block = map.water.first().ok_or("no water")?;
    let ocean = mission_object(&mission()?, "WaterBlock(ocean)")?;

    assert_eq!(floats(&ocean, "density")?, vec![block.density]);
    assert_eq!(floats(&ocean, "viscosity")?, vec![block.viscosity]);
    let world = terrain(&pack)?;
    let ground = deepest_band_ground(&pack, &world)?;
    let water = [
        f64::from(water_surface_z(block)),
        f64::from(block.viscosity),
        f64::from(block.density),
    ];

    for (id, def) in &pack.bots {
        let armor = def.armor;
        let shape = WorldBox::player(ground, armor.bounding_box);
        let (container, liquid) = update_container(map, world.fluid_masks(), &armor, &shape);
        // The world box is `f32` (`+0x140..+0x154`): its top is the feet plus the box height, rounded.
        let top = ground[2] + armor.bounding_box[2];
        let [coverage, drag, buoyancy] = container_rule(
            f64::from(armor.drag),
            f64::from(armor.density),
            water,
            f64::from(ground[2]),
            f64::from(top) - f64::from(ground[2]),
        );

        assert!((0.1..0.9).contains(&coverage), "{id}: {coverage}");
        assert!(
            (f64::from(container.coverage) - coverage).abs() < 1e-6,
            "{id}"
        );
        assert!(
            (f64::from(container.drag) - drag).abs() < 1e-6,
            "{id}: {} against {drag}",
            container.drag
        );
        assert!(
            (f64::from(container.buoyancy) - buoyancy).abs() < 1e-6,
            "{id}"
        );
        assert!(container.drag > armor.drag, "{id}");
        assert_eq!(liquid, Some(block.liquid_type.as_str()));
    }
    Ok(())
}

/// T-198 on `iceland`, tick by tick: a bot dropped 1.5 units over the deepest ground of the shore band falls with gravity,
/// then, once its box is covered by 0.1, with the buoyancy `-buoyancy x gravity x TickSec` and the water's drag of the
/// coverage at the tick's start (`bin:0x4ac670`, `bin:0x4c2d30`); every tick's vertical speed and height equal that
/// rule in `f64` until the bot nears the ground. It lands alive (the kill volume is below the band), and standing in
/// the water it does not float: its height holds for 100 ticks (`bin:0x4ad540`, no buoyancy at rest on a run
/// surface).
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_bot_dropped_into_the_shore_band_falls_and_stands_by_the_water_rule() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let block = map.water.first().ok_or("no water")?;
    let world = world(&pack)?;
    let ground = deepest_band_ground(&pack, &world)?;
    let (mut state, _events) = start_match(&pack, &world, &config([7, 1]), &clients())?;
    let index = state
        .bots
        .iter()
        .position(|bot| bot.client_id == 0)
        .ok_or("no bot")?;
    let armor = pack
        .bots
        .get(&state.bots.get(index).ok_or("no bot")?.def_id)
        .ok_or("no def")?
        .armor;
    let start = [ground[0], ground[1], ground[2] + 1.5];
    // The highest ground under the box: the comparison stops before the traction box can reach it.
    let [half_x, half_y, _] = armor.bounding_box.map(|side| side * 0.5);
    let highest = [
        (-1.0, -1.0),
        (-1.0, 1.0),
        (1.0, -1.0),
        (1.0, 1.0),
        (0.0, 0.0),
    ]
    .into_iter()
    .filter_map(|(sx, sy)| world.ground_height(ground[0] + sx * half_x, ground[1] + sy * half_y))
    .fold(ground[2], f32::max);

    for bot in &mut state.bots {
        bot.velocity = [0.0; 3];
        if bot.client_id == 0 {
            bot.position = start;
        }
    }
    let water = [
        f64::from(water_surface_z(block)),
        f64::from(block.viscosity),
        f64::from(block.density),
    ];
    let idle = |state: &MatchState| TickInputs {
        tick: state.tick + 1,
        inputs: Vec::new(),
    };
    let (mut vz, mut z) = (0.0_f64, f64::from(start[2]));
    let mut wet = 0;

    loop {
        let [coverage, drag, buoyancy] = container_rule(
            f64::from(armor.drag),
            f64::from(armor.density),
            water,
            z,
            f64::from(armor.bounding_box[2]),
        );

        vz += GRAVITY * DT;
        if buoyancy != 0.0 {
            vz -= buoyancy * GRAVITY * DT;
        }
        vz -= vz * drag * DT;
        z += vz * DT;
        // Stop before the traction box (0.03 under the feet) can touch the ground.
        if z < f64::from(highest) + 0.05 {
            break;
        }
        let inputs = idle(&state);
        let _ = tick_with(&pack, &mut state, &inputs, &world, &BallisticFlight)?;
        let bot = state.bots.get(index).ok_or("no bot")?;

        assert!(
            (f64::from(bot.velocity[2]) - vz).abs() < 1e-4,
            "tick {}: {} against {vz} (coverage {coverage})",
            state.tick,
            bot.velocity[2]
        );
        assert!((f64::from(bot.position[2]) - z).abs() < 1e-4);
        if coverage >= 0.1 {
            wet += 1;
        }
    }
    assert!(wet >= 2, "{wet} ticks in the water");
    for _ in 0..60 {
        let inputs = idle(&state);
        let _ = tick_with(&pack, &mut state, &inputs, &world, &BallisticFlight)?;
    }
    let rest = state.bots.get(index).ok_or("no bot")?.position;
    let resting = WorldBox::player(rest, armor.bounding_box);
    let (container, _) = update_container(map, world.fluid_masks(), &armor, &resting);

    assert!(container.coverage >= MIN_WATER_COVERAGE, "{container:?}");
    for _ in 0..100 {
        let inputs = idle(&state);
        let _ = tick_with(&pack, &mut state, &inputs, &world, &BallisticFlight)?;
        let bot = state.bots.get(index).ok_or("no bot")?;

        assert!(
            (bot.position[2] - rest[2]).abs() < 1e-4,
            "{:?}",
            bot.position
        );
        assert_eq!(bot.life, botzin_game_schema::state::Life::Alive);
    }
    Ok(())
}
