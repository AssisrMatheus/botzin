//! Changelog 1.13-1.17 audit, simulation half: `world_1` (Rio Bravo, `menu_mission_world_1_name`) at its real
//! placements. Spawn seeds against the trees, bridges and moai the mission places, and a real `TeleportGun` shell
//! into the river and at the statics' faces, against the original rules: `teleportgun.cs:69` (`containerBoxEmpty`
//! of 0.9 at `pos + normal * (sc + 1.0)`, `sc` 0..3.2 step 0.4) and the `DeepWater` kill trigger
//! (`world_1.mis:903`, `game.cs:898`).
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so they run on the host only and
//! are `#[ignore]`d in a clean checkout: `cargo test -p botzin-sim --test world_1 -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]
#![expect(
    clippy::indexing_slicing,
    reason = "the probes index fixed three-axis arrays by axis, and the two seated bots by position"
)]

mod placement_support;
mod tick_support;

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::{Attributes, Vec3};
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::{Life, MatchSettings, MatchState, ProjectileState};
use botzin_sim::damage_model::WorldBox;
use botzin_sim::flight::BallisticFlight;
use botzin_sim::hazard::{kill_volume_box, killing_volume};
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;
use tick_support::tick_with;

/// The MVP content pack: `maps.world_1`.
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

/// `world_1` with its original terrain and statics, as `ffi.rs` builds it.
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let terrain = TerrainWorld::from_content(&botzin_terrain::parse(&bytes)?, map(pack)?)?;
    let mut keys: Vec<&str> = map(pack)?
        .statics
        .iter()
        .map(|s| s.shape.as_str())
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
    let library = ShapeLibrary::parse(files.iter().map(|(key, bytes)| (*key, bytes.as_slice())))?;

    Ok(StaticsWorld::from_content(terrain, map(pack)?, &library)?)
}

/// Two opposite-team clients with a teleport gun each.
fn clients() -> Vec<ClientSetup> {
    [(0_u8, 1_u8), (1, 2)]
        .into_iter()
        .map(|(id, team)| ClientSetup {
            id,
            team,
            is_admin: id == 0,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["TeleportGun".to_owned()],
            cpu: None,
        })
        .collect()
}

/// Starts the match of `seed`.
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

/// The bot box half-extents of `Bot01Shape`, from its datablock.
fn bot_box(pack: &ContentPack) -> Check<Vec3> {
    Ok(pack
        .bots
        .get("Bot01Shape")
        .ok_or("no Bot01Shape")?
        .armor
        .bounding_box)
}

/// Whether a collision surface crosses `region`: clip the mission polygons against its six faces.
fn solid_in_box(world: &dyn WorldQuery, region: &WorldBox) -> bool {
    placement_support::blocked(world, region, false)
}

/// What one real teleport shell did.
struct Teleport {
    /// Where the shell was dispatched (`hit + 0.1 * normal`, `WorldHit::impact_point`), the `%pos` the script sees.
    dispatched: Vec3,
    /// The scripted step `sc` of the landing and the normal it implies.
    landing: Option<(u8, Vec3)>,
    /// The owner's scheduled destination, or `None` for a failed teleport.
    destination: Option<Vec3>,
    /// Ammunition change.
    ammo: i64,
}

/// A teleport shell moving along `-normal` onto `point`, so the real stepper hits the surface with `normal`.
fn teleport_at(
    pack: &ContentPack,
    world: &dyn WorldQuery,
    state: &mut MatchState,
    point: Vec3,
    normal: Vec3,
) -> Check<Teleport> {
    let owner = state.bots[0].id;
    let client = state.bots[0].client_id;
    let id = botzin_sim::access::alloc_entity_id(state);
    let ammo = |state: &MatchState| {
        state.bots[0]
            .inventory
            .iter()
            .find(|e| e.item == "TeleportGunAmmo")
            .map_or(0, |e| i64::from(e.count))
    };
    // Below the cap, so a refund shows.
    for entry in &mut state.bots[0].inventory {
        if entry.item == "TeleportGunAmmo" {
            entry.count = 1;
        }
    }
    let before = ammo(state);

    state.bots[0].engineering_fade = None;
    state.projectiles.push(ProjectileState {
        id,
        weapon_id: "TeleportGun".to_owned(),
        owner_bot: owner,
        owner_client: client,
        position: [
            point[0] + normal[0] * 0.25,
            point[1] + normal[1] * 0.25,
            point[2] + normal[2] * 0.25,
        ],
        velocity: [-normal[0] * 30.0, -normal[1] * 30.0, -normal[2] * 30.0],
        spawned_at_ms: 0,
        counter: 8,
        exploded_at_ms: None,
        follow: false,
        launch_position: None,
        pending_inheritance: false,
        guided_velocity: None,
    });
    let input = TickInputs {
        tick: state.tick + 1,
        inputs: Vec::new(),
    };

    let _ = tick_with(pack, state, &input, world, &BallisticFlight)?;
    let destination = state.bots[0]
        .engineering_fade
        .as_ref()
        .and_then(|fade| fade.destination);
    let dispatched = state
        .projectiles
        .iter()
        .find(|p| p.id == id)
        .ok_or("the shell is gone")?
        .position;
    // The script lands at `%pos + normal * (sc + 0.1)`; the sim's normal is recovered from the landing, which must be
    // exactly `sc + 0.1` away for one of the nine steps.
    let landing = destination.and_then(|destination| {
        let reach: f32 = (0..3)
            .map(|axis| {
                (destination[axis] - dispatched[axis]) * (destination[axis] - dispatched[axis])
            })
            .sum::<f32>()
            .sqrt();

        (0..=8_u8).find_map(|step| {
            let offset = f32::from(step) * 0.4 + 0.1;

            ((reach - offset).abs() < 1e-3).then(|| {
                (
                    step,
                    std::array::from_fn::<f32, 3, _>(|axis| {
                        (destination[axis] - dispatched[axis]) / offset
                    }),
                )
            })
        })
    });

    Ok(Teleport {
        dispatched,
        landing,
        destination,
        ammo: ammo(state) - before,
    })
}

/// Every river-bed cell of the mission area in a 20 unit grid: the terrain lies under the `River` surface.
fn river_points(pack: &ContentPack, world: &dyn WorldQuery) -> Check<Vec<(Vec3, Vec3)>> {
    let map = map(pack)?;
    let block = map.water.first().ok_or("no river")?;
    let surface = block.position[2] + block.scale[2];
    let [x0, y0, w, h] = map.mission_area.area;
    let mut points = Vec::new();
    let mut y = y0;

    while y < y0 + h {
        let mut x = x0;

        while x < x0 + w {
            if let Some(hit) = world.cast_hit([x, y, 400.0], [x, y, -50.0])
                && hit.point[2] > 1.0
                && hit.point[2] < surface - 6.0
            {
                points.push((hit.point, hit.normal));
            }
            x += 20.0;
        }
        y += 20.0;
    }
    Ok(points)
}

/// `teleportgun.cs:99`: the box tested for step `sc` (0..=8, 0.4 each) of a landing on `point` along `normal`.
fn checked_box(point: Vec3, normal: Vec3, step: u8) -> WorldBox {
    let offset = f32::from(step) * 0.4 + 1.0;
    let centre: Vec3 = std::array::from_fn(|axis| point[axis] + normal[axis] * offset);

    WorldBox {
        min: centre.map(|v| v - 0.9),
        max: centre.map(|v| v + 0.9),
    }
}

/// Ticks until the 500 ms teleport fade delivers the bot and the container pass has run.
const DELIVERY_TICKS: u32 = 40;

/// Every bot of 300 seeds is born standing on the ground the original spawn cast found (`game.cs:1139` places it
/// 1 above), with no tree, bridge or moai face through its box and clear of the `DeepWater` trigger. Changelog
/// 1.13-1.17 lines 64-67, 77 ("spawn inside the world / palms / swamp trees", "born dead or falling", 1.12 238-240).
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn spawns_stand_on_the_ground_clear_of_every_static_and_the_river() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let size = bot_box(&pack)?;

    for n in 1..=300_u32 {
        let state = start(&pack, &world, [n, n.wrapping_mul(7) + 3])?;

        assert_eq!(state.bots.len(), 2, "seed {n}");
        for bot in &state.bots {
            let [x, y, z] = bot.position;
            let ground = world
                .cast_hit([x, y, z + 2.0], [x, y, z - 4.0])
                .ok_or_else(|| format!("seed {n}: nothing under {:?}", bot.position))?;
            let region = WorldBox::player(bot.position, size);

            assert!(
                (ground.point[2] + 1.0 - z).abs() < 1e-3,
                "seed {n}: born at {z} over ground {}",
                ground.point[2]
            );
            assert_eq!(bot.life, Life::Alive, "seed {n}");
            assert!(world.inside_mission_area(bot.position), "seed {n}");
            assert!(
                killing_volume(map(&pack)?, &region).is_none(),
                "seed {n}: born in the DeepWater trigger"
            );
            // The box sits 1 above the surface: nothing crosses it above the feet.
            let raised = WorldBox {
                min: [region.min[0], region.min[1], region.min[2] + 0.5],
                max: region.max,
            };

            assert!(
                !solid_in_box(&world, &raised),
                "seed {n}: a surface crosses the bot's box at {:?}",
                bot.position
            );
        }
    }
    Ok(())
}

/// A real `TeleportGun` shell hitting the river bed at the 25 river cells of the mission area: the landing follows
/// `teleportgun.cs:99` (first empty 0.9 box along the normal) and never refunds there, and the bot delivered into the
/// `DeepWater` trigger (z 23.06..43.06) dies of `DeepWater` exactly where the original's trigger would, while one
/// delivered on the deep bed below it does not. Changelog 1.13-1.17 line 71 ("Rio Bravo teleports in river").
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn teleports_into_the_river_follow_the_scripted_landing_and_the_kill_trigger() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let size = bot_box(&pack)?;
    let kill = kill_volume_box(map(&pack)?.kill_volumes.first().ok_or("no kill volume")?);
    let points = river_points(&pack, &world)?;
    let (mut deadly, mut safe) = (0, 0);

    assert!(points.len() >= 20, "{} river cells", points.len());
    for (point, normal) in &points {
        let mut state = start(&pack, &world, [3, 4])?;
        let shot = teleport_at(&pack, &world, &mut state, *point, *normal)?;
        let destination = shot
            .destination
            .ok_or_else(|| format!("no landing at {point:?}"))?;

        assert_eq!(shot.ammo, 0, "{point:?}: a landing keeps the ammunition");
        let (step, normal) = shot
            .landing
            .ok_or_else(|| format!("{point:?}: {destination:?} is not on the scripted ladder"))?;

        assert!(
            normal[2] > 0.0,
            "{point:?}: the river bed faces up, got {normal:?}"
        );
        assert!(!solid_in_box(
            &world,
            &checked_box(shot.dispatched, normal, step)
        ));
        assert!(
            (0..step).all(|earlier| solid_in_box(
                &world,
                &checked_box(shot.dispatched, normal, earlier)
            )),
            "{point:?}: an earlier candidate was already empty"
        );
        for _ in 0..DELIVERY_TICKS {
            let input = TickInputs {
                tick: state.tick + 1,
                inputs: Vec::new(),
            };

            let _ = tick_with(&pack, &mut state, &input, &world, &BallisticFlight)?;
        }
        let landed = WorldBox::player(destination, size);
        let owner = &state.bots[0];

        if landed.min[2] > kill.min[2] + 0.5 && landed.min[2] < kill.max[2] - 0.5 {
            deadly += 1;
            assert_eq!(owner.life, Life::Dead, "{point:?} -> {destination:?}");
            assert_eq!(
                owner.last_damage.as_ref().map(|d| d.damage_type.as_str()),
                Some("DeepWater")
            );
        } else if landed.max[2] < kill.min[2] - 0.5 && owner.position[2] < kill.min[2] - 0.5 {
            safe += 1;
            assert_eq!(owner.life, Life::Alive, "{point:?} -> {destination:?}");
        }
    }
    assert!(
        deadly > 0 && safe > 0,
        "{deadly} in the trigger, {safe} below it"
    );
    Ok(())
}

/// A real shell at the side faces of every static the mission places (trees, bridges, moai, skull, ribbons): a
/// teleport either lands in the first empty 0.9 box along the face normal, with every nearer box blocked, or fails
/// and refunds its ammunition (`teleportgun.cs:99`, `:120`). Changelog 1.13-1.17 lines 73, 76, 109-111, 118.
#[test]
#[ignore = "reads the original DTS and TER files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn teleports_at_the_statics_land_in_the_first_empty_box_or_refund() -> Check<()> {
    let pack = content()?;
    let world = world(&pack)?;
    let (mut landed, mut refunded, mut faces) = (0, 0, 0);

    for object in world.statics() {
        let centroid = object.shape().hull_centroid().ok_or("no collision mesh")?;
        // Off the hull centroid: a ray through it can run in a face's plane and report a grazing normal.
        let middle: Vec3 = {
            let at = object.to_world(centroid);

            [at[0] + 0.37, at[1] + 0.23, at[2] + 0.11]
        };

        for direction in [[1.0_f32, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0]] {
            let from: Vec3 = [
                middle[0] + direction[0] * 60.0,
                middle[1] + direction[1] * 60.0,
                middle[2],
            ];
            let Some(hit) = object.cast_ray(from, middle) else {
                continue;
            };
            let point = hit.point;

            if hit.normal[0] * direction[0] + hit.normal[1] * direction[1] < 0.5 {
                continue;
            }
            // The world's nearest surface decides what a shell strikes: only faces of this static count.
            let Some(front) = world.cast_hit(from, middle) else {
                continue;
            };
            if (front.point[0] - point[0]).abs() > 1e-2 || (front.point[1] - point[1]).abs() > 1e-2
            {
                continue;
            }
            // A grazing probe (a point on a plank's rim) is not a face the shell can strike head on.
            let from_shell: Vec3 = std::array::from_fn(|a| front.point[a] + front.normal[a] * 0.25);
            let to_shell: Vec3 = std::array::from_fn(|a| from_shell[a] - front.normal[a] * 0.96);

            if world.cast_hit(from_shell, to_shell).is_none() {
                continue;
            }
            faces += 1;
            let mut state = start(&pack, &world, [5, 6])?;
            let shot = teleport_at(&pack, &world, &mut state, front.point, front.normal)?;
            if let Some(destination) = shot.destination {
                landed += 1;
                assert_eq!(shot.ammo, 0);
                let (step, normal) = shot
                    .landing
                    .ok_or_else(|| format!("{destination:?} is not on the scripted ladder"))?;
                assert!(
                    !solid_in_box(&world, &checked_box(shot.dispatched, normal, step)),
                    "{point:?} step {step}"
                );
                assert!(
                    (0..step)
                        .all(|at| solid_in_box(&world, &checked_box(shot.dispatched, normal, at))),
                    "{point:?}: an earlier candidate was already empty"
                );
                assert!(
                    normal[0] * direction[0] + normal[1] * direction[1] > 0.0 || normal[2] > 0.5,
                    "{point:?}: the landing leaves through the face, normal {normal:?}"
                );
            } else {
                refunded += 1;
                assert_eq!(
                    shot.ammo, 1,
                    "{point:?}: a failed teleport refunds one round"
                );
            }
        }
    }
    assert!(faces >= 20, "{faces} faces probed");
    assert!(landed > 0, "{landed} landed, {refunded} refunded");
    Ok(())
}
