//! T-064 oracle, simulation half: `world_1`'s 34 statics load into the world query from the original DTS files,
//! a segment through a static hits its collision hull, and the spawn placement of a seed stands on the
//! platforms instead of falling past them to the terrain.
//!
//! The test reads original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging), so it runs on
//! the host only and is `#[ignore]`d in a clean checkout. Run it with
//! `cargo test -p botzin-sim --test statics -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::{Attributes, Vec3};
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::state::{MatchSettings, MatchState};
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.world_1` holds the terrain placement, the spawn spheres and the 34 statics.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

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

/// `maps.world_1`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get("world_1").ok_or("no world_1")?)
}

/// The terrain of `world_1`, placed from the content.
fn terrain(pack: &ContentPack) -> Check<TerrainWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let parsed = botzin_terrain::parse(&bytes)?;

    Ok(TerrainWorld::from_content(&parsed, map(pack)?)?)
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

/// `world_1` with its statics.
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::from_content(
        terrain(pack)?,
        map(pack)?,
        &library(pack)?,
    )?)
}

/// Two clients on opposite teams, as the game's setup document names them.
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

/// Starts the match of `seed` in `world`.
fn start(pack: &ContentPack, world: &dyn WorldQuery, seed: [u32; 2]) -> Check<MatchState> {
    let config = MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed,
    };

    Ok(start_match(pack, world, &config, &clients())?.0)
}

/// The world's hit height straight down through `(x, y)`, from `z + 200` to `z - 200`.
fn drop_height(world: &dyn WorldQuery, x: f32, y: f32, z: f32) -> Option<f32> {
    world
        .cast_segment([x, y, z + 200.0], [x, y, z - 200.0])
        .map(|hit| hit[2])
}

/// The index of the static named `name`.
fn index_of(map: &MapDef, name: &str) -> Check<usize> {
    map.statics
        .iter()
        .position(|placed| placed.name.as_deref() == Some(name))
        .ok_or_else(|| format!("no static {name}").into())
}

/// All 34 statics load, and a vertical segment through the middle of each one's collision hull enters it from
/// above: the hit is above the middle and inside the hull's world height.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn all_34_statics_load_and_are_hit() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;

    assert_eq!(map(&pack)?.statics.len(), 34);
    assert_eq!(world.statics().len(), 34);

    for (index, object) in world.statics().iter().enumerate() {
        let name = map(&pack)?
            .statics
            .get(index)
            .and_then(|placed| placed.name.clone());
        let centroid = object.shape().hull_centroid().ok_or("no collision mesh")?;
        let middle = object.to_world(centroid);
        let hit = object
            .cast_ray(
                [middle[0], middle[1], middle[2] + 200.0],
                [middle[0], middle[1], middle[2] - 200.0],
            )
            .ok_or_else(|| format!("static {index} {name:?}: the segment missed"))?;

        assert!(
            hit.point[2] >= middle[2] - 1e-3 && hit.t > 0.0 && hit.t < 0.5 + 1e-3,
            "static {index} {name:?}: hit {:?} for the middle {middle:?}",
            hit.point
        );
    }
    Ok(())
}

/// `Platform_1` is `woodbridge2.dts` at `(35.828, -301.165, 81.9038)`, unrotated, scale 1
/// (`maps.world_1.statics[0]`). The file's collision box has its top plane at `z = 0.5449`
/// (`CollisionShape::hull_extent`), so a segment down through the middle hits the world at `81.9038 + 0.5449`.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_segment_through_a_platform_hits_its_top() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let placed = map(&pack)?.statics.first().ok_or("no statics")?;
    let top = world
        .statics()
        .first()
        .and_then(|object| object.shape().hull_extent())
        .ok_or("no hull")?[1][2];
    let hit = world
        .cast_segment(
            [
                placed.position[0],
                placed.position[1],
                placed.position[2] + 30.0,
            ],
            [
                placed.position[0],
                placed.position[1],
                placed.position[2] - 30.0,
            ],
        )
        .ok_or("the segment missed Platform_1")?;

    assert_eq!(placed.name.as_deref(), Some("Platform_1"));
    assert!(
        (hit[2] - (placed.position[2] + top)).abs() < 1e-3,
        "hit {hit:?}, top {top}"
    );
    assert!((top - 0.5449).abs() < 1e-3, "top {top}");
    // The terrain under it is lower (`TerrainWorld::ground_height`): the static answers first.
    let ground = world
        .ground_height(placed.position[0], placed.position[1])
        .ok_or("no terrain")?;

    assert!(ground < hit[2] - 1.0, "terrain {ground}, hit {hit:?}");
    Ok(())
}

/// `bridge_2` is tilted by `rotation = "-1 0 0 16.0429"` (`world_1.mis`), and Torque's matrices turn a positive
/// angle clockwise, so its +y end is the high one and meets `Platform_2`. With the opposite handedness the end
/// would sit about 4 units lower. This is the check of the rotation convention against placed geometry.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_tilted_bridge_meets_its_platform() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let statics = &map(&pack)?.statics;
    let bridge = statics
        .get(index_of(map(&pack)?, "bridge_2")?)
        .ok_or("bridge_2")?;
    let platform = statics
        .get(index_of(map(&pack)?, "Platform_2")?)
        .ok_or("Platform_2")?;
    let platform_top = world
        .statics()
        .get(index_of(map(&pack)?, "Platform_2")?)
        .and_then(|object| object.shape().hull_extent())
        .ok_or("no hull")?[1][2]
        * platform.scale[2]
        + platform.position[2];
    // Seven units from the bridge's origin toward +y, along the tilted deck.
    let (x, y) = (
        bridge.position[0],
        bridge.position[1]
            + 7.0 * botzin_sim::dmath::cosf(16.0429_f32 * (core::f32::consts::PI / 180.0)),
    );
    let deck = drop_height(&world, x, y, bridge.position[2]).ok_or("no deck")?;

    assert!(
        (deck - platform_top).abs() < 0.2,
        "deck {deck} against the platform top {platform_top}"
    );
    Ok(())
}

/// A seed (`[1, 2]` before T-005's shuffle, the seed of the T-059 observation): a bot spawns on `Platform_5`. Without statics the cast
/// finds nothing (the terrain under the platforms is at height 0, below the ray) and the bot keeps its sphere's
/// height; with them it stands on the platform's top (`59.4246 + 3 * 0.5449`, the platform's scale is
/// `2 2 3`) plus the spawn offset `1.0` (`script:base/server/game.cs:644 "%position = %x SPC %y SPC %z +
/// %offset"`). Every bot ends up on the surface the world reports under it.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_seed_spawns_a_bot_on_the_platform() -> Check<()> {
    let pack = content()?;
    let with = world(&pack)?;
    let without = StaticsWorld::terrain_only(terrain(&pack)?);
    let platform = index_of(map(&pack)?, "Platform_5")?;
    let object = with.statics().get(platform).ok_or("Platform_5")?;
    let (spec, top) = {
        let spec = map(&pack)?.statics.get(platform).ok_or("Platform_5")?;
        let hull = object.shape().hull_extent().ok_or("no hull")?[1][2];

        (spec, spec.position[2] + hull * spec.scale[2])
    };
    // T-005 (e) changed the playing order (`SimSet::shuffle` is the engine's walk), so the seed `[1, 2]` of the T-059
    // observation no longer puts a bot on the platform: the first seed `[1, n]` that does is used.
    let seed = (2..20_000_u32)
        .map(|n| [1, n])
        .find(|seed| {
            start(&pack, &with, *seed).is_ok_and(|state| {
                state
                    .bots
                    .iter()
                    .any(|bot| (bot.position[2] - 1.0 - top).abs() < 1e-3)
            })
        })
        .ok_or("no seed [1, n] spawns a bot on Platform_5")?;
    let placed = start(&pack, &with, seed)?;
    let bare = start(&pack, &without, seed)?;

    assert_eq!(placed.bots.len(), 2);
    for bot in &placed.bots {
        let [x, y, z]: Vec3 = bot.position;
        let ground = drop_height(&with, x, y, z).ok_or("nothing under a bot")?;

        assert!((ground + 1.0 - z).abs() < 1e-3, "bot at {z} over {ground}");
    }
    let on_platform = placed
        .bots
        .iter()
        .zip(&bare.bots)
        .find(|(bot, _)| (bot.position[2] - 1.0 - top).abs() < 1e-3)
        .ok_or_else(|| {
            format!(
                "no bot stands on Platform_5 (top {top}): {:?}",
                placed.bots.iter().map(|b| b.position).collect::<Vec<_>>()
            )
        })?;

    assert!(
        on_platform.1.position[2] - 1.0 > top + 1.0,
        "without statics the bot would hang at {} over the platform top {top}",
        on_platform.1.position[2]
    );
    assert!(
        object
            .cast_ray(
                [
                    on_platform.0.position[0],
                    on_platform.0.position[1],
                    top + 10.0
                ],
                [
                    on_platform.0.position[0],
                    on_platform.0.position[1],
                    top - 10.0
                ],
            )
            .is_some(),
        "the bot's x and y are over Platform_5 ({spec:?})"
    );
    Ok(())
}
