//! T-237 oracle, simulation half: the sim on `metalworld_2` (Metal World v2), copied from `world_5.rs` (T-233, the other
//! map with an `AcidWater` kill volume over an `Acid` water block) and `interiors.rs` (T-228).
//!
//! Every map value comes from the content pack (`maps.metalworld_2` of `content.mvp.json`, which `content-import` reads
//! from `script:base/data/missions/metalworld_2.mis`), and the tests that name a mission field check the content
//! against the decompiled mission itself (`work/scripts/decompiled/base/data/missions/metalworld_2.mis`, cited
//! `M:<line>`). The bot boxes come from the bots' datablocks (`content.bots.<id>.armor.boundingBox`), never from
//! constants here. No sim rule is specific to a map: the same `TerrainWorld`, `StaticsWorld`, interior, fluid mask,
//! spawn and hazard code that the other maps' tests pin runs here on other data. What is new on this map is the
//! ground the bots stand on: five `InteriorInstance`s (`platform.dif` x3, `pier.dif` x2) float 20 to 40 units above
//! a terrain that tops out at 18.25, with the kill volume's top (35.2) between them.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging): `metalworld_2.ter`,
//! the two DIF files and the decompiled mission and scripts. So they run on the host only and are `#[ignore]`d in a
//! clean checkout. Run them with `cargo test -p botzin-sim --test metalworld_2 -- --ignored --nocapture`.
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
use botzin_game_schema::state::{DamageKind, Life, MatchSettings, MatchState, TurnPhase};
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

/// The MVP content pack: `maps.metalworld_2` holds the terrain placement, the 14 spawn spheres, the five interiors, the
/// `Acid` water block and the `AcidWater` kill volume.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The map under test.
const MAP: &str = "metalworld_2";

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

/// `maps.metalworld_2`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no metalworld_2 in the content")?)
}

/// The terrain of `metalworld_2`, placed from the content alone (`M:57-68 terrainFile = "./metalworld_2.ter"`).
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

/// `metalworld_2` with its interiors, as the shell builds it (`ffi.rs` `build`): the original DIF files read from
/// `work/assets/data/interiors/`, keyed as in the content.
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    let map = map(pack)?;
    let mut keys: Vec<&str> = map.interiors.iter().map(|i| i.interior.as_str()).collect();

    keys.sort_unstable();
    keys.dedup();
    let files = keys
        .iter()
        .map(|key| {
            Ok((
                *key,
                fs::read(root().join("work/assets/data/interiors").join(key))?,
            ))
        })
        .collect::<Check<Vec<_>>>()?;
    let library = ShapeLibrary::parse(files.iter().map(|(key, bytes)| (*key, bytes.as_slice())))?;

    Ok(StaticsWorld::from_content(terrain(pack)?, map, &library)?)
}

/// The same map with its terrain alone, to tell an interior surface from the ground below it.
fn terrain_only(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::terrain_only(terrain(pack)?))
}

/// The decompiled `metalworld_2.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/metalworld_2.mis",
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
    Err(format!("no object {header} in metalworld_2.mis").into())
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

/// Every bot box of the content (`armor.boundingBox` of each bot datablock).
fn bot_boxes(pack: &ContentPack) -> Vec<(String, Vec3)> {
    pack.bots
        .iter()
        .map(|(id, def)| (id.clone(), def.armor.bounding_box))
        .collect()
}

/// `M:57-68` and `M:9-16`: the terrain block is at `-1024 -1024 0` with 8-unit squares and the four `emptySquares`
/// runs of every map of this family (`terrData.cc:127`), the mission area is `-208 -560 416 464` with `bottom 33`, and the
/// content carries those values. The map has no `TSStatic`: all its solid objects are the interiors.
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

    let terrain_def = map.terrain.as_ref().ok_or("no terrain")?;
    assert_eq!(floats(&block, "position")?, terrain_def.position.to_vec());
    assert_eq!(
        floats(&block, "squareSize")?,
        vec![f32::from(terrain_def.square_size)]
    );
    assert_eq!(
        block.get("emptySquares").map(String::as_str),
        Some("99744 443522 443778 444034")
    );
    assert_eq!(
        terrain_def.empty_squares,
        [99_744, 443_522, 443_778, 444_034]
    );
    assert_eq!(
        block.get("terrainFile").map(String::as_str),
        Some("./metalworld_2.ter")
    );
    assert_eq!(map.terrain_file.as_deref(), Some("metalworld_2.ter"));
    assert_eq!(floats(&area, "Area")?, map.mission_area.area.to_vec());
    assert_eq!(floats(&area, "bottom")?, vec![map.mission_area.bottom]);
    assert!(map.statics.is_empty(), "the mission has no TSStatic");
    assert!(
        !text.contains("new TSStatic("),
        "the mission has a TSStatic"
    );
    Ok(())
}

/// `M:563-595`: the five `InteriorInstance`s are in the content as the mission has them, in file order: the DIF key
/// (the `~/data/interiors/` prefix dropped), the position, the scale and the axis-angle rotation, and the world
/// carries five interior objects for them (`StaticsWorld::interiors`, one per instance), whose world boxes lie
/// within the interior's own bounds moved and turned.
#[test]
#[ignore = "reads the original DIF and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_five_interior_instances_come_from_the_mission() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let objects = mission_objects(&mission()?, "InteriorInstance");

    assert_eq!(objects.len(), 5);
    assert_eq!(map.interiors.len(), 5);
    assert_eq!(world.interiors().len(), 5);
    let mut platforms = 0;
    let mut piers = 0;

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
        match placed.interior.as_str() {
            "buildings/platform/platform.dif" => platforms += 1,
            "buildings/pier/pier.dif" => piers += 1,
            other => return Err(format!("unexpected interior {other}").into()),
        }
    }
    assert_eq!((platforms, piers), (3, 2));
    for object in world.interiors() {
        let [low, high] = object.world_bounds();

        assert!(
            (0..3).all(|axis| low[axis] < high[axis]),
            "{low:?} {high:?}"
        );
    }
    Ok(())
}

/// `M:70-265`: the 14 spawn spheres (`spawnpoit_1`..`14`, sic) are in the content as the mission has them, and each
/// one's cast (`game.cs:620`, `from z + floor(r)` to `z - floor(8r)`) meets an interior surface that is above the
/// terrain's own ground (the terrain tops out at 18.25) and above the kill volume's top (35.2): a spawn is on a deck.
/// The pickSpawn rules themselves (the teams, the mask) are the sim's and pinned by its own tests.
#[test]
#[ignore = "reads the original DIF and TER files and the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_spawns_are_on_the_interiors_and_above_the_kill_volume() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let ground = terrain_only(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let objects = mission_objects(&mission()?, "SpawnSphere");
    let (mut teams, mut on_interior) = ([0_u32; 2], 0_u32);

    assert_eq!(map.spawns.len(), 14);
    assert_eq!(objects.len(), 14);
    for (sphere, fields) in map.spawns.iter().zip(&objects) {
        assert_eq!(floats(fields, "position")?, sphere.position.to_vec());
        assert_eq!(floats(fields, "Radius")?, vec![sphere.radius]);
        assert_eq!(floats(fields, "team")?, vec![f32::from(sphere.team)]);
        let [x, y, z] = sphere.position;
        let from = [x, y, z + sphere.radius.floor()];
        let to = [x, y, z - (sphere.radius * 8.0).floor()];
        let hit = world
            .cast_segment(from, to)
            .ok_or_else(|| format!("{}: no hit", sphere.name))?;
        let under = ground.cast_segment(from, to);
        let inside = world.interiors().iter().any(|object| {
            let [low, high] = object.world_bounds();

            (0..3).all(|axis| hit[axis] >= low[axis] - 0.01 && hit[axis] <= high[axis] + 0.01)
        });

        assert!(inside, "{}: {hit:?} is not on an interior", sphere.name);
        assert!(
            under.is_none_or(|g| hit[2] > g[2]),
            "{}: {hit:?} is not above the terrain {under:?}",
            sphere.name
        );
        assert!(
            hit[2] > kill.max[2],
            "{}: deck {} is not above the kill volume top {}",
            sphere.name,
            hit[2],
            kill.max[2]
        );
        teams[usize::from(sphere.team - 1)] += 1;
        on_interior += 1;
    }
    assert_eq!(on_interior, 14);
    assert_eq!(teams, [7, 7]);
    Ok(())
}

/// `M:297-342` (`WaterBlock(Acid)`, `Trigger(killertrigger)`): the content carries the mission's values. The surface is
/// `position.z + scale.z` (`waterBlock.cc:123`), 33.7313; the kill volume is the box `position.x .. + scale.x`,
/// `position.y - scale.y .. position.y`, `position.z .. + scale.z` (`-390.4 39.2 -14.7981`, `700 700 50`), so its top is
/// 35.2, 1.47 units above the surface, and it covers the mission area (`M:11`) and the water rectangle. A bot box
/// 0.01 under the top is in the volume and one 0.01 over it is not, for every bot datablock. The mission area's
/// `bottom` (33) lies under the surface, the surface under the kill top.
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
    let trigger = mission_object(&text, "Trigger(killertrigger)")?;
    let water = mission_object(&text, "WaterBlock(Acid)")?;
    let [volume] = map.kill_volumes.as_slice() else {
        return Err("metalworld_2 has one kill volume".into());
    };
    let [block] = map.water.as_slice() else {
        return Err("metalworld_2 has one water block".into());
    };

    assert_eq!(floats(&trigger, "position")?, volume.position.to_vec());
    assert_eq!(floats(&trigger, "scale")?, volume.scale.to_vec());
    assert_eq!(floats(&trigger, "polyhedron")?, volume.polyhedron.concat());
    assert_eq!(
        trigger.get("damageType").map(String::as_str),
        Some("AcidWater")
    );
    assert_eq!(volume.damage_type, "AcidWater");
    assert_eq!(
        trigger.get("dataBlock").map(String::as_str),
        Some("KillTrigger")
    );
    assert_eq!(trigger.get("rotation").map(String::as_str), Some("1 0 0 0"));
    assert_eq!(floats(&water, "position")?, block.position.to_vec());
    assert_eq!(floats(&water, "scale")?, block.scale.to_vec());
    assert_eq!(water.get("liquidType"), Some(&block.liquid_type));
    assert_eq!(block.name, "Acid");
    assert_eq!(block.liquid_type, "OceanWater");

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
    assert!((surface - 33.7313).abs() < 1e-3, "{surface}");
    assert!((kill.max[2] - 35.2019).abs() < 1e-3, "{}", kill.max[2]);
    assert!(map.mission_area.bottom < surface && surface < kill.max[2]);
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
                Some("AcidWater"),
                "{id} at ({x}, {y})"
            );
            assert!(killing_volume(map, &over).is_none(), "{id}");
        }
    }
    Ok(())
}

/// What the original does with the `AcidWater` kill volume (`KillTrigger::onEnterTrigger`,
/// `script:base/server/fxdata.cs:2441`: `%obj.Damage("0", "0 0 0", "9999", %trigger.damageType)`): `Armor::Damage`
/// records `AcidWater` with no source, applies the clamped damage and calls `onDeath` (`game.cs:874`), which takes
/// the `AcidWater` branch and scores a self kill (`:979`, -2). A bot that is below the volume's top (35.2) is dead
/// after a tick, with no killer, kind environment and a loss of 2 points; and a bot standing on a deck (above 35.2,
/// the spawns) in the same x and y is alive after the same tick.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_bot_in_the_acid_kill_volume_dies_with_the_acid_type() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let (mut state, _) = start_match(&pack, &world, &config([5, 6]), &clients())?;
    let (alive_id, dying) = {
        let ids: Vec<(u32, u8)> = state.bots.iter().map(|b| (b.id, b.client_id)).collect();
        let [first, second] = ids.as_slice() else {
            return Err("two bots expected".into());
        };

        (second.0, *first)
    };
    let (id, client) = dying;
    let bot = state
        .bots
        .iter_mut()
        .find(|bot| bot.id == id)
        .ok_or("no bot")?;
    let [x, y] = [-100.0, -400.0];

    assert_eq!(bot.life, Life::Alive);
    bot.position = [x, y, kill.max[2] - 1.0];
    let input = TickInputs {
        tick: state.tick + 1,
        inputs: Vec::new(),
    };

    let _events = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
    let dead = state.bots.iter().find(|bot| bot.id == id).ok_or("bot")?;
    let last = dead.last_damage.as_ref().ok_or("no damage recorded")?;

    assert_eq!(dead.life, Life::Dead);
    assert_eq!(last.damage_type, "AcidWater");
    assert_eq!(last.kind, DamageKind::Environment);
    assert_eq!(last.source_client, None);
    let score = state
        .clients
        .iter()
        .find(|c| c.id == client)
        .ok_or("client")?
        .score;

    assert_eq!(score, -2);
    let other = state
        .bots
        .iter()
        .find(|bot| bot.id == alive_id)
        .ok_or("bot")?;

    assert_eq!(other.life, Life::Alive, "the bot on its deck lives");
    assert!(other.position[2] > kill.max[2]);
    Ok(())
}

/// `M:17-46`: the `Sky` carries exactly three fog volumes, `fogVolume1 = "100 0 20"`, `fogVolume2 = "200 20 40"`,
/// `fogVolume3 = "100 40 60"` (visible distance, minimum height, maximum height; the stock `Sky` reads three,
/// `sky.cc:132`), each with the colour `0.4 0.7 0.4 1` that the sky's own `fogColor` has, no storm
/// (`fogStorm1..3 = 0`), `visibleDistance 1200` and `fogDistance 1000`. The volumes stack without a gap or an overlap
/// (0-20, 20-40, 40-60) and sit entirely over the water surface (33.73) and the interior decks they fog (the decks'
/// heights are 40 to 64). The sim reads none of them (the fog is the renderer's: `world-fog-volumes.ts`); this pins
/// that the mission has three live volumes and which.
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_sky_has_three_fog_volumes_in_the_mission() -> Check<()> {
    let text = mission()?;
    let sky = mission_object(&text, "Sky(Sky)")?;
    let mut volumes = Vec::new();

    for n in 1..=3 {
        let volume = floats(&sky, &format!("fogVolume{n}"))?;

        assert_eq!(volume.len(), 3, "fogVolume{n}");
        assert!(volume[0] > 0.0, "fogVolume{n} is live (a distance)");
        assert_eq!(
            floats(&sky, &format!("fogVolumeColor{n}"))?,
            floats(&sky, "fogColor")?
        );
        assert_eq!(floats(&sky, &format!("fogStorm{n}"))?, vec![0.0]);
        volumes.push(volume);
    }
    assert!(!sky.contains_key("fogVolume4"));
    assert_eq!(
        volumes,
        vec![
            vec![100.0, 0.0, 20.0],
            vec![200.0, 20.0, 40.0],
            vec![100.0, 40.0, 60.0]
        ]
    );
    assert_eq!(volumes[0][2], volumes[1][1]);
    assert_eq!(volumes[1][2], volumes[2][1]);
    assert_eq!(floats(&sky, "fogColor")?, vec![0.4, 0.7, 0.4, 1.0]);
    assert_eq!(floats(&sky, "visibleDistance")?, vec![1200.0]);
    assert_eq!(floats(&sky, "fogDistance")?, vec![1000.0]);
    assert_eq!(
        sky.get("materialList").map(String::as_str),
        Some("~/data/skies/sky_greenclouds.dml")
    );
    Ok(())
}

/// The match start on `metalworld_2` is deterministic and uses the map's data: the same seed gives the same state hash
/// twice, every bot stands on the surface the world reports under it plus the spawn offset (an interior deck, not the
/// terrain 20 to 40 units lower), within the jitter of one of its team's spheres (`pickSpawn`, `game.cs:1062`), out of
/// the kill volume and out of the water. The cast starts at the bot (a deck can lie under a gantry: a cast from far above
/// would hit the roof). Checked over 64 seeds.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_match_starts_on_metalworld_2_deterministically() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let ground = terrain_only(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);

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
            let surface = world
                .cast_segment([x, y, z], [x, y, z - 50.0])
                .map(|hit| hit[2])
                .ok_or("nothing under a bot")?;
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
            let low = ground
                .cast_segment([x, y, z], [x, y, z - 80.0])
                .map(|hit| hit[2]);

            assert!(
                (surface + SPAWN_OFFSET - z).abs() < 1e-3,
                "bot at {z} over {surface}"
            );
            assert!(
                low.is_none_or(|under| surface > under),
                "seed {seed:?}: a bot at {z} stands on the terrain"
            );
            assert!(surface > kill.max[2], "seed {seed:?}: deck {surface}");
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

/// The match configuration on `metalworld_2` with `seed`.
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

/// Plays [`TICKS`] ticks on `metalworld_2`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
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

/// INV-NET-002 and INV-DATA-001 on `metalworld_2`: a 4000-tick match with shots over the interiors, replayed
/// from its recorded inputs with a rollback of one tick every tick, gives the same hash at every tick, and a second
/// run of the same inputs gives the same hashes and events. The shots explode on the map.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_metalworld_2_replays_deterministically() -> Check<()> {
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

    println!("metalworld_2: {explosions} explosions in {TICKS} ticks");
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

/// The two OUTDOOR boards (M:282-295) have no authored collision detail. A projectile segment
/// crossing either placement above its foot must be able to keep flying.
#[test]
#[ignore = "reads the original billboard DTS, mission and world geometry"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "asserts collision at the two authored placements"
)]
fn billboard_placements_do_not_obstruct_teleport_projectiles() -> Check<()> {
    let bytes = fs::read(root().join("work/assets/data/shapes/scene/outdoor.dts"))?;
    let shape = botzin_dts_collision::CollisionShape::parse(&bytes)?;
    assert_eq!(shape.plane_count(), 0);
    let world = world(&content()?)?;
    let mut boards = 0;
    for object in mission_objects(&mission()?, "StaticShape") {
        if object
            .get("dataBlock")
            .is_none_or(|name| name != "outdoorflash")
        {
            continue;
        }
        let [x, y, z]: Vec3 = floats(&object, "position")?
            .try_into()
            .map_err(|_| "invalid board position")?;
        let height = z + f32::midpoint(shape.bounds()[0][2], shape.bounds()[1][2]);
        assert!(
            world
                .cast_hit([x - 1.0, y, height], [x + 1.0, y, height])
                .is_none()
        );
        boards += 1;
    }
    assert_eq!(boards, 2);
    Ok(())
}
