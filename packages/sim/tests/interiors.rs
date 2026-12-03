//! T-228 oracle, simulation half: the sim collides with the original's interiors (`InteriorInstance`) through the
//! DIF's own collision data (the BSP tree, the convex hulls and their poly-list strings, the coordinate bins), at the
//! mission's position, rotation and scale.
//!
//! The rules come from the binary (`bin:0x588c30` `InteriorInstance::castRay`, `0x580730` `Interior::castRay`,
//! `0x580070` `castRay_r`, `0x58ad70` `buildConvex`, `0x5809e0` `getIntersectingHulls`, `0x5a7810` `mTransformPlane`; see
//! `docs/research/interior-collision.md`). The expected values come from the *parsed DIF*, by a second route that
//! shares no code with the BSP: a brute-force intersection of the ray with the stored surfaces' polygons.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging), so they run on the
//! host only and are `#[ignore]`d in a clean checkout. Run them with
//! `cargo test -p botzin-sim --test interiors -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use botzin_dif::{Interior, InteriorResource};
use botzin_game_schema::common::{Attributes, Vec3};
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::MatchSettings;
use botzin_sim::flight::BallisticFlight;
use botzin_sim::interior_world::{InteriorCollision, InteriorObject};
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::tick::{TickBuffers, tick_with};
use botzin_sim::world::WorldQuery;

/// The MVP content pack: `maps.metalworld_2` and `maps.deadcolony` hold the `interiors`.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Every DIF the missions place (`research/all-maps.md`, "DIF inventory"), under `work/assets/data/interiors/`.
const FILES: [&str; 7] = [
    "buildings/platform/platform.dif",
    "buildings/pier/pier.dif",
    "spacemap.dif",
    "buildings/building_a/bda.dif",
    "buildings/building_b/bdb.dif",
    "buildings/building_c/bdc.dif",
    "buildings/building_d/bdd.dif",
];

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

/// `maps.<id>`.
fn map<'a>(pack: &'a ContentPack, id: &str) -> Check<&'a MapDef> {
    Ok(pack.maps.get(id).ok_or("map not in the content")?)
}

/// The original bytes of an interior.
fn bytes(key: &str) -> Check<Vec<u8>> {
    Ok(fs::read(
        root().join("work/assets/data/interiors").join(key),
    )?)
}

/// A parsed interior (the reader fails on any unread byte).
fn resource(key: &str) -> Check<InteriorResource> {
    Ok(InteriorResource::parse(&bytes(key)?)?)
}

/// The sim's collision tables of an interior.
fn collision(key: &str) -> Check<Arc<InteriorCollision>> {
    Ok(Arc::new(InteriorCollision::from_resource(&resource(key)?)?))
}

/// An interior placed at the origin, unrotated and unscaled.
fn identity(key: &str) -> Check<InteriorObject> {
    InteriorObject::new(collision(key)?, [0.0; 3], [1.0, 0.0, 0.0, 0.0], [1.0; 3])
        .ok_or_else(|| "unusable placement".into())
}

/// The world of `id` with its terrain and interiors, from the content alone.
fn world(pack: &ContentPack, id: &str) -> Check<(StaticsWorld, StaticsWorld)> {
    let map = map(pack, id)?;
    let ter = botzin_terrain::parse(&fs::read(
        root()
            .join("work/assets/data/missions")
            .join(map.terrain_file.as_deref().ok_or("no terrainFile")?),
    )?)?;
    let terrain = TerrainWorld::from_content(&ter, map)?;
    let mut keys: Vec<String> = map.interiors.iter().map(|i| i.interior.clone()).collect();

    keys.sort_unstable();
    keys.dedup();
    let mut files: Vec<(String, Vec<u8>)> = keys
        .iter()
        .map(|key| Ok((key.clone(), bytes(key)?)))
        .collect::<Check<_>>()?;
    let mut shapes: Vec<String> = map.statics.iter().map(|s| s.shape.clone()).collect();

    shapes.sort_unstable();
    shapes.dedup();
    for key in shapes {
        let file = fs::read(root().join("work/assets/data/shapes").join(&key))?;

        files.push((key, file));
    }
    let library = ShapeLibrary::parse(files.iter().map(|(k, b)| (k.as_str(), b.as_slice())))?;

    Ok((
        StaticsWorld::from_content(terrain.clone(), map, &library)?,
        StaticsWorld::terrain_only(terrain),
    ))
}

/// The surface polygons of a detail level, as corner lists with their (flipped) planes.
fn surfaces(interior: &Interior) -> Check<Vec<(Vec<Vec3>, [f32; 4])>> {
    (0..interior.surfaces.len())
        .map(|index| {
            let polygon = interior.polygon(index)?;
            let corners = polygon
                .points
                .iter()
                .map(|point| -> Check<Vec3> {
                    Ok(interior
                        .points
                        .get(usize::try_from(*point)?)
                        .copied()
                        .ok_or("point")?)
                })
                .collect::<Check<Vec<_>>>()?;

            Ok((corners, polygon.plane))
        })
        .collect()
}

/// The highest upward-facing surface the vertical line through `(x, y)` meets, by brute force over the polygons: the
/// first surface a ray from above enters (object space).
fn brute_top(polys: &[(Vec<Vec3>, [f32; 4])], x: f32, y: f32) -> Option<f32> {
    let mut best: Option<f32> = None;

    for (corners, plane) in polys {
        if plane[2] <= 1e-4 {
            continue;
        }
        let z = -(plane[0] * x + plane[1] * y + plane[3]) / plane[2];
        let point = [x, y, z];
        let (mut left, mut right) = (true, true);

        for (at, from) in corners.iter().enumerate() {
            let Some(to) = corners.get((at + 1) % corners.len()) else {
                continue;
            };
            let edge = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
            let rel = [point[0] - from[0], point[1] - from[1], point[2] - from[2]];
            let cross = [
                rel[1] * edge[2] - rel[2] * edge[1],
                rel[2] * edge[0] - rel[0] * edge[2],
                rel[0] * edge[1] - rel[1] * edge[0],
            ];
            let side = cross[0] * plane[0] + cross[1] * plane[1] + cross[2] * plane[2];

            left &= side >= -1e-3;
            right &= side <= 1e-3;
        }
        if (left || right) && best.is_none_or(|current| z > current) {
            best = Some(z);
        }
    }
    best
}

/// `Interior::processHullPolyLists` puts every surface of the detail level in exactly one hull: the decoded polygons
/// number the surfaces, every one is planar on its own plane and the plane is a unit plane. A hull query for a box
/// the size of a player stays inside the 256 hulls the query remembers.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn every_dif_hull_decodes_to_its_surfaces() -> Check<()> {
    for key in FILES {
        let parsed = resource(key)?;
        let detail = parsed.detail_levels.first().ok_or("no detail level")?;
        let tables = InteriorCollision::from_resource(&parsed)?;
        let mut count = 0;

        for hull in 0..tables.hull_count() {
            for poly in tables.hull_polys(hull)? {
                let length = (poly.plane[0] * poly.plane[0]
                    + poly.plane[1] * poly.plane[1]
                    + poly.plane[2] * poly.plane[2])
                    .sqrt();

                assert!(
                    (length - 1.0).abs() < 1e-3,
                    "{key} hull {hull}: plane {:?}",
                    poly.plane
                );
                for corner in &poly.points {
                    let off = poly.plane[0] * corner[0]
                        + poly.plane[1] * corner[1]
                        + poly.plane[2] * corner[2]
                        + poly.plane[3];

                    assert!(
                        off.abs() < 0.01,
                        "{key} hull {hull}: corner {corner:?} is {off} off its plane"
                    );
                }
                count += 1;
            }
        }
        assert_eq!(
            count,
            detail.surfaces.len(),
            "{key}: polygons against surfaces"
        );

        let [low, high] = tables.bounds();
        let mut most = 0;

        for i in 0..24_u8 {
            for j in 0..24_u8 {
                let x = low[0] + (high[0] - low[0]) * (f32::from(i) + 0.5) / 24.0;
                let y = low[1] + (high[1] - low[1]) * (f32::from(j) + 0.5) / 24.0;

                most = most.max(
                    tables
                        .hulls_in([x - 1.0, y - 1.0, low[2]], [x + 1.0, y + 1.0, high[2]])
                        .len(),
                );
            }
        }
        assert!(
            most <= 256,
            "{key}: a player-sized column meets {most} hulls"
        );
    }
    Ok(())
}

/// The BSP cast against the surfaces: 1600 vertical rays over each interior's box agree with the first upward surface
/// of the parsed polygons (0.02 apart at most) on at least 99% of them (a ray that grazes a seam is the rest), and
/// `platform.dif` agrees on every one to a millionth.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_bsp_cast_agrees_with_the_parsed_surfaces() -> Check<()> {
    for key in FILES {
        let parsed = resource(key)?;
        let detail = parsed.detail_levels.first().ok_or("no detail level")?;
        let polys = surfaces(detail)?;
        let object = identity(key)?;
        let [low, high] = object.world_bounds();
        let (mut agree, mut total, mut worst) = (0_u32, 0_u32, 0.0_f32);

        for i in 0..40_u8 {
            for j in 0..40_u8 {
                let x = low[0] + (high[0] - low[0]) * (f32::from(i) + 0.37) / 40.0;
                let y = low[1] + (high[1] - low[1]) * (f32::from(j) + 0.61) / 40.0;
                let hit = object
                    .cast_ray([x, y, high[2] + 1.0], [x, y, low[2] - 1.0])
                    .map(|hit| hit.point[2]);

                total += 1;
                match (hit, brute_top(&polys, x, y)) {
                    (Some(a), Some(b)) if (a - b).abs() < 0.02 => {
                        worst = worst.max((a - b).abs());
                        agree += 1;
                    }
                    (None, None) => agree += 1,
                    _ => {}
                }
            }
        }
        assert!(
            agree * 100 >= total * 99,
            "{key}: {agree} of {total} rays agree"
        );
        if key.ends_with("platform.dif") {
            assert_eq!(agree, total, "{key}");
            assert!(worst < 1e-5, "{key}: worst {worst}");
        }
    }
    Ok(())
}

/// Named casts on `platform.dif` at `metalworld_2`'s first instance, `(54.5683, -310.631, 50.4813)` unrotated
/// (`metalworld_2.mis:563-569`): the highest upward surface over the instance's axis in the parsed polygons is the
/// plane `z = 5.75`, so a cast down the axis meets it at `50.4813 + 5.75`, with the normal straight up; a cast sideways
/// at `z + 0.5` from outside the box meets a wall whose normal is horizontal.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn platform_casts_at_the_first_instance() -> Check<()> {
    let pack = content()?;
    let placed = map(&pack, "metalworld_2")?
        .interiors
        .first()
        .ok_or("no interior")?;

    assert_eq!(placed.interior, "buildings/platform/platform.dif");
    assert_eq!(placed.position, [54.5683, -310.631, 50.4813]);
    let parsed = resource(&placed.interior)?;
    let detail = parsed.detail_levels.first().ok_or("no detail level")?;
    let polys = surfaces(detail)?;
    // The parsed surfaces: an upward plane covers the instance's axis.
    let deck = brute_top(&polys, 0.0, 0.0).ok_or("no surface under the axis")?;

    assert!((deck - 5.75).abs() < 1e-5, "deck at {deck}");
    let object = InteriorObject::new(
        collision(&placed.interior)?,
        placed.position,
        placed.rotation,
        placed.scale,
    )
    .ok_or("placement")?;
    let [x, y, z] = placed.position;
    let hit = object
        .cast_ray([x, y, z + 20.0], [x, y, z - 20.0])
        .ok_or("no hit")?;

    assert!((hit.point[2] - (z + deck)).abs() < 1e-3, "{hit:?}");
    assert_eq!(hit.normal, [0.0, 0.0, 1.0]);
    assert!((hit.t - (20.0 - deck) / 40.0).abs() < 1e-4);
    // Sideways at deck height from outside the box: a wall, horizontal normal.
    let [low, _] = object.world_bounds();
    let wall = object
        .cast_ray([low[0] - 5.0, y, z + 0.5], [x, y, z + 0.5])
        .ok_or("no wall")?;

    assert!(
        wall.normal[2].abs() < 1e-3,
        "a wall's normal is horizontal: {:?}",
        wall.normal
    );
    assert!(wall.point[0] > low[0] && wall.point[0] < x, "{wall:?}");
    Ok(())
}

/// The spawn placement of `metalworld_2` (`game.cs:620`: the mask names `InteriorObjectType`): the 14 spawn spheres
/// stand on interiors (the terrain tops out at 18.25), so every sphere's cast (`from z + floor(r)` to
/// `z - floor(8r)`) hits an interior, at a height inside the cast, and the hit is on or above what the terrain
/// alone gives. The three spheres over the terrain's slope (`z` 51 to 53 against the terrain's 13 to 17) land on the
/// interiors' decks.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn metalworld_2_spawns_stand_on_interiors() -> Check<()> {
    let pack = content()?;
    let map = map(&pack, "metalworld_2")?;
    let (world, terrain_only) = world(&pack, "metalworld_2")?;
    let mut on_interior = 0;

    assert_eq!(map.spawns.len(), 14);
    for sphere in &map.spawns {
        let [x, y, z] = sphere.position;
        let from = [x, y, z + sphere.radius.floor()];
        let to = [x, y, z - (sphere.radius * 8.0).floor()];
        let hit = world
            .cast_segment(from, to)
            .ok_or_else(|| format!("{}: no hit", sphere.name))?;

        assert!(
            hit[2] <= from[2] && hit[2] >= to[2],
            "{}: {hit:?}",
            sphere.name
        );
        let inside = world.interiors().iter().any(|object| {
            let [low, high] = object.world_bounds();

            (0..3).all(|axis| hit[axis] >= low[axis] - 0.01 && hit[axis] <= high[axis] + 0.01)
        });

        assert!(inside, "{}: {hit:?} is not on an interior", sphere.name);
        if terrain_only
            .cast_segment(from, to)
            .is_none_or(|ground| hit[2] > ground[2])
        {
            on_interior += 1;
        }
    }
    assert_eq!(on_interior, 14);
    // A bot's box on the first deck: the polygons a player-sized box meets include the deck, a static polygon facing up.
    let [x, y, _] = map.spawns.first().ok_or("no spawn")?.position;
    let deck = world
        .cast_segment([x, y, 58.0], [x, y, 40.0])
        .ok_or("no deck")?[2];
    let polys = world
        .collision_polygons(
            [x - 1.0, y - 1.0, deck - 0.5],
            [x + 1.0, y + 1.0, deck + 3.0],
        )
        .ok_or("no collision model")?;

    assert!(
        polys
            .iter()
            .any(|poly| poly.is_static && poly.normal[2] > 0.99 && (poly.d + deck).abs() < 0.01),
        "no deck polygon at {deck}"
    );
    // The flight seam's ground height is the higher of the terrain and the interior.
    assert!((world.ground_height(x, y).ok_or("no ground")? - deck).abs() < 0.01);
    Ok(())
}

/// Scale (`deadcolony`'s `bda.dif` at `(38.4081, -254.096, 130.175)`, scale 0.5, `deadcolony.mis:429-435`): the
/// world box is the parsed bounds `(-72.25, -40.25, -12)..(48.25, 32.25, 28.75)` scaled and moved, and a cast through
/// the scaled building meets the surface the unscaled one meets at the matching point, at `position + 0.5 * z`.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn deadcolony_scaled_interior_collides_at_half_size() -> Check<()> {
    let pack = content()?;
    let placed = map(&pack, "deadcolony")?
        .interiors
        .first()
        .ok_or("no interior")?;

    assert_eq!(placed.interior, "buildings/building_a/bda.dif");
    assert_eq!(placed.scale, [0.5; 3]);
    let shared = collision(&placed.interior)?;
    let scaled = InteriorObject::new(
        shared.clone(),
        placed.position,
        placed.rotation,
        placed.scale,
    )
    .ok_or("scaled placement")?;
    let unit =
        InteriorObject::new(shared, [0.0; 3], [1.0, 0.0, 0.0, 0.0], [1.0; 3]).ok_or("placement")?;
    let [low, high] = scaled.world_bounds();
    let [px, py, pz] = placed.position;
    let expected = [
        [px - 36.125, py - 20.125, pz - 6.0],
        [px + 24.125, py + 16.125, pz + 14.375],
    ];

    for axis in 0..3 {
        assert!(
            (low[axis] - expected[0][axis]).abs() < 1e-3,
            "{low:?} {expected:?}"
        );
        assert!(
            (high[axis] - expected[1][axis]).abs() < 1e-3,
            "{high:?} {expected:?}"
        );
    }
    let (mut checked, mut matched) = (0_u32, 0_u32);

    for i in 0..30_u8 {
        for j in 0..30_u8 {
            let ox = -72.25 + 120.5 * (f32::from(i) + 0.43) / 30.0;
            let oy = -40.25 + 72.5 * (f32::from(j) + 0.29) / 30.0;
            let world_top = scaled.cast_ray(
                [px + ox * 0.5, py + oy * 0.5, pz + 20.0],
                [px + ox * 0.5, py + oy * 0.5, pz - 20.0],
            );
            let object_top = unit.cast_ray([ox, oy, 40.0], [ox, oy, -40.0]);

            checked += 1;
            match (world_top, object_top) {
                (Some(scaled_hit), Some(unit_hit))
                    if (scaled_hit.point[2] - (pz + 0.5 * unit_hit.point[2])).abs() < 0.01 =>
                {
                    matched += 1;
                }
                (None, None) => matched += 1,
                _ => {}
            }
        }
    }
    assert!(matched * 100 >= checked * 99, "{matched} of {checked}");
    Ok(())
}

/// The mission's axis-angle is turned the way Torque's quaternion matrix turns it: the transpose of the column-vector
/// rotation (`QuatF::setMatrix`, `math/mQuat.cc`), so `v' = v cos + (k x v) sin + k (k . v)(1 - cos)` with the angle
/// negated, worked here in `f64` independently of the placement's matrix. `pier.dif` at `metalworld_2`'s first pier,
/// `(26.8192, -324.26, 34.9519)` turned `89.9544` degrees about `+Z` (`metalworld_2.mis:570-576`): its box corners land
/// where that formula puts them.
#[test]
#[ignore = "reads the original DIF files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_rotated_interior_is_turned_as_torque_turns_it() -> Check<()> {
    let pack = content()?;
    let placed = map(&pack, "metalworld_2")?
        .interiors
        .iter()
        .find(|placed| placed.interior.ends_with("pier.dif"))
        .ok_or("no pier")?;
    let tables = collision(&placed.interior)?;
    let object = InteriorObject::new(
        tables.clone(),
        placed.position,
        placed.rotation,
        placed.scale,
    )
    .ok_or("placement")?;
    let [ax, ay, az, degrees] = placed.rotation.map(f64::from);
    let norm = (ax * ax + ay * ay + az * az).sqrt();
    let k = [ax / norm, ay / norm, az / norm];
    let (sin, cos) = botzin_sim::dmath::sin_cos(-degrees * core::f64::consts::PI / 180.0);
    let [low, high] = tables.bounds();

    for corner in [
        low,
        high,
        [low[0], high[1], low[2]],
        [high[0], low[1], high[2]],
    ] {
        let v = corner.map(f64::from);
        let dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
        let cross = [
            k[1] * v[2] - k[2] * v[1],
            k[2] * v[0] - k[0] * v[2],
            k[0] * v[1] - k[1] * v[0],
        ];
        let world = object.to_world(corner);

        for axis in 0..3 {
            let expected = v[axis] * cos
                + cross[axis] * sin
                + k[axis] * dot * (1.0 - cos)
                + f64::from(placed.position[axis]);

            assert!(
                (f64::from(world[axis]) - expected).abs() < 2e-3,
                "corner {corner:?} axis {axis}: {} vs {expected}",
                world[axis]
            );
        }
    }
    Ok(())
}

/// Bots placed on `metalworld_2` stand on the interiors and stay there: over 16 seeds every bot starts on an interior
/// surface (not the terrain, which is 20 to 40 units lower) and after 200 idle ticks it is still on one, at the same
/// height to within a unit. The world is the one the shell builds (`ffi.rs` `build`): terrain, statics, interiors.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn bots_stand_on_the_interiors_of_metalworld_2() -> Check<()> {
    let pack = content()?;
    let (world, terrain_only) = world(&pack, "metalworld_2")?;
    let clients: Vec<ClientSetup> = [(0_u8, 1_u8, true), (1, 2, false)]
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
        .collect();

    for seed in 0..16_u32 {
        let config = MatchConfig {
            map_id: "metalworld_2".to_owned(),
            settings: MatchSettings {
                turn_time_ms: 15_000,
                players_per_client: 1,
                wind_enabled: true,
                mission_type: 1,
            },
            seed: [seed, 7],
        };
        let (mut state, _) = start_match(&pack, &world, &config, &clients)?;
        let start: Vec<Vec3> = state.bots.iter().map(|bot| bot.position).collect();

        for _ in 0..200 {
            let input = TickInputs {
                tick: state.tick + 1,
                inputs: state
                    .clients
                    .iter()
                    .map(|client| ClientInput {
                        client_id: client.id,
                        axes: [0.0; 3],
                        yaw: 0.0,
                        pitch: 0.0,
                        fire: false,
                        jump: false,
                        first_person: false,
                        free_look: false,
                        equip_slot: None,
                    })
                    .collect(),
            };
            let mut buffers = TickBuffers::new(0, 0, 0);

            tick_with(
                &pack,
                &mut state,
                &input,
                &world,
                &BallisticFlight,
                &mut buffers,
            )?;
        }
        assert_eq!(start.len(), 2);
        for (before, bot) in start.iter().zip(&state.bots) {
            let ground = |at: Vec3| {
                let from = [at[0], at[1], at[2] + 2.0];
                let to = [at[0], at[1], at[2] - 8.0];

                (world.cast_hit(from, to), terrain_only.cast_hit(from, to))
            };
            let (surface, terrain) = ground(*before);

            assert!(
                surface
                    .is_some_and(|hit| terrain.is_none_or(|ground| hit.point[2] > ground.point[2])),
                "seed {seed}: a bot starts at {before:?} with no interior under it"
            );
            assert!(
                (bot.position[2] - before[2]).abs() < 1.0,
                "seed {seed}: a bot moved from {before:?} to {:?}",
                bot.position
            );
        }
    }
    Ok(())
}
