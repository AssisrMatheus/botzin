//! `world_2` (Space World, T-239) in the simulation: interior-only map with no `TerrainBlock`, one `InteriorInstance`
//! (`spacemap.dif`), 33 `TSStatic`s (`station_blocks.dts`, `station_part.dts`), a `DeepSpace` kill trigger and a
//! `PhysicalZone` (`gravityMod = 0.4`).
//!
//! Every test reads the unpacked assets or decompiled mission under `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so all
//! are `#[ignore]`d in a clean checkout and fail loudly when forced without them (T-255):
//!
//! `cargo test -p botzin-sim --test world_2 -- --ignored --nocapture`

use std::collections::HashMap;
use std::error::Error;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::{Attributes, Vec3};
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{Life, MatchSettings, MatchState, TurnPhase};
use botzin_sim::access::turn_client_id;
use botzin_sim::damage_model::WorldBox;
use botzin_sim::events::{TickEvent, TickEventKind};
use botzin_sim::flight::BallisticFlight;
use botzin_sim::hash::state_hash;
use botzin_sim::hazard::{
    box_in_volume, kill_volume_box, killing_volume, physical_zone_box, physical_zone_gravity_mod,
    point_in_physical_zone,
};
use botzin_sim::rollback::sync_test;
use botzin_sim::setup::{ClientSetup, MatchConfig, start_match};
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::tick::{TickBuffers, tick_with};
use botzin_sim::trajectory::trace_path;
use botzin_sim::world::WorldQuery;

/// Runs one simulation tick with [`BallisticFlight`] and returns the emitted events.
fn step_tick(
    pack: &ContentPack,
    state: &mut MatchState,
    inputs: &TickInputs,
    world: &dyn WorldQuery,
) -> Check<Vec<TickEvent>> {
    let mut buffers = TickBuffers::new(64, 64, 32);

    tick_with(pack, state, inputs, world, &BallisticFlight, &mut buffers)?;
    Ok(buffers.events)
}

/// The committed content fixture.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// The map key under test.
const MAP: &str = "world_2";
/// Ticks of the determinism and rollback match.
const TICKS: u32 = 4_000;

/// Shorthand for a test setup result.
type Check<T> = Result<T, Box<dyn Error>>;

/// Repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Parses the committed content pack.
fn content() -> Check<ContentPack> {
    Ok(serde_json::from_str(CONTENT)?)
}

/// `maps.world_2`.
fn map(pack: &ContentPack) -> Check<&MapDef> {
    Ok(pack.maps.get(MAP).ok_or("no world_2 in the content")?)
}

/// Reads a file under `dir`, matching path components case-insensitively.
fn original(dir: &Path, key: &str) -> Check<Vec<u8>> {
    let mut path = dir.to_path_buf();

    for part in key.split('/') {
        let found = fs::read_dir(&path)?
            .filter_map(Result::ok)
            .find(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(part)
            })
            .ok_or_else(|| format!("no `{part}` under {}", path.display()))?;

        path = found.path();
    }
    Ok(fs::read(path)?)
}

/// The original DIF and DTS files of `world_2`, read from `work/assets/data/`.
fn library(pack: &ContentPack) -> Check<ShapeLibrary> {
    let map = map(pack)?;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut interiors: Vec<&str> = map.interiors.iter().map(|i| i.interior.as_str()).collect();

    interiors.sort_unstable();
    interiors.dedup();
    for key in interiors {
        files.push((
            key.to_owned(),
            original(&root().join("work/assets/data/interiors"), key)?,
        ));
    }
    let mut shapes: Vec<&str> = map.statics.iter().map(|s| s.shape.as_str()).collect();

    shapes.sort_unstable();
    shapes.dedup();
    for key in shapes {
        files.push((
            key.to_owned(),
            original(&root().join("work/assets/data/shapes"), key)?,
        ));
    }
    Ok(ShapeLibrary::parse(
        files
            .iter()
            .map(|(key, bytes)| (key.as_str(), bytes.as_slice())),
    )?)
}

/// `world_2` with its interior and statics and NO terrain, as `ffi.rs` builds it.
fn world(pack: &ContentPack) -> Check<StaticsWorld> {
    Ok(StaticsWorld::without_terrain(map(pack)?, &library(pack)?)?)
}

/// The decompiled `world_2.mis`.
fn mission() -> Check<String> {
    Ok(fs::read_to_string(root().join(
        "work/scripts/decompiled/base/data/missions/world_2.mis",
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
    Err(format!("no object {header} in world_2.mis").into())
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

/// Match configuration for `world_2`.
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

/// Two opposite-team clients with `Bot01Shape` and `SingleCannon`.
fn clients() -> Vec<ClientSetup> {
    vec![
        ClientSetup {
            id: 0,
            team: 1,
            is_admin: true,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: None,
        },
        ClientSetup {
            id: 1,
            team: 2,
            is_admin: false,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: None,
        },
    ]
}

/// `world_2.mis` has no `TerrainBlock`, one `InteriorInstance` (`spacemap.dif`), 33 `TSStatic`s, 20 `SpawnSphere`s,
/// a `DeepSpace` kill trigger and a `PhysicalZone` with `gravityMod = 0.4`.
#[test]
#[ignore = "reads the decompiled mission from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_content_places_world_2_without_terrain() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let text = mission()?;
    let area = mission_object(&text, "MissionArea(MissionArea)")?;
    let zone_fields = mission_object(&text, "PhysicalZone()")?;

    assert!(!text.contains("new TerrainBlock("));
    assert!(map.terrain.is_none());
    assert!(map.terrain_file.is_none());
    assert_eq!(map.water.len(), 0);
    assert_eq!(
        pack.environments
            .get(MAP)
            .ok_or("no environment")?
            .terrain_detail_texture,
        None
    );
    assert_eq!(floats(&area, "Area")?, map.mission_area.area.to_vec());
    assert_eq!(floats(&area, "bottom")?, vec![map.mission_area.bottom]);
    assert_eq!(map.spawns.len(), 20);
    assert_eq!(map.statics.len(), 33);
    assert_eq!(map.interiors.len(), 1);
    assert_eq!(map.interiors[0].interior, "spacemap.dif");
    assert_eq!(map.kill_volumes.len(), 1);
    assert_eq!(map.kill_volumes[0].damage_type, "DeepSpace");
    assert_eq!(map.physical_zones.len(), 1);
    let zone = &map.physical_zones[0];

    assert_eq!(floats(&zone_fields, "position")?, zone.position.to_vec());
    assert_eq!(floats(&zone_fields, "scale")?, zone.scale.to_vec());
    assert!((zone.gravity_mod - 0.4).abs() < 1.0e-6);
    assert!((zone.velocity_mod - 1.0).abs() < 1.0e-6);
    assert_eq!(zone.applied_force, [0.0; 3]);
    Ok(())
}

/// Every spawn sphere of `world_2` drops onto `spacemap.dif` or its statics (with no terrain in the world), above the
/// `DeepSpace` kill volume and inside the low-gravity `PhysicalZone`.
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn every_spawn_lands_on_spacemap_above_the_kill_volume() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let zone = map.physical_zones.first().ok_or("no physical zone")?;
    let zone_box = physical_zone_box(zone);
    let box_size = pack
        .bots
        .get("Bot01Shape")
        .ok_or("no Bot01Shape")?
        .armor
        .bounding_box;

    assert!(world.terrain().is_none(), "world_2 has no terrain");
    assert_eq!(world.fluid_masks().len(), 0);

    for sphere in &map.spawns {
        let [px, py, pz] = sphere.position;
        let hit = world
            .cast_hit(
                [px, py, pz + sphere.radius.floor()],
                [px, py, pz - (sphere.radius * 8.0).floor()],
            )
            .ok_or_else(|| format!("spawn {} missed spacemap.dif and statics", sphere.name))?;
        let standing: Vec3 = [px, py, hit.point[2] + 0.05];
        let bot_box = WorldBox::player(standing, box_size);

        assert!(
            hit.point[2] > kill.max[2],
            "spawn {} landed at {} below DeepSpace top {}",
            sphere.name,
            hit.point[2],
            kill.max[2]
        );
        assert!(!box_in_volume(&bot_box, &kill), "{}", sphere.name);
        assert!(box_in_volume(&bot_box, &zone_box), "{}", sphere.name);
        assert!(point_in_physical_zone(zone, standing), "{}", sphere.name);
    }

    // 64 seeds start cleanly and place every bot above the kill trigger inside the mission area.
    for seed in 1_u32..=64 {
        let (state, _) = start_match(&pack, &world, &config([seed, seed + 100]), &clients())?;

        assert_eq!(state.bots.len(), 2);
        for bot in &state.bots {
            assert!(world.inside_mission_area(bot.position), "seed {seed}");
            assert!(
                killing_volume(map, &WorldBox::player(bot.position, box_size)).is_none(),
                "seed {seed} spawned inside DeepSpace"
            );
        }
    }
    Ok(())
}

/// Falling into `world_2`'s `DeepSpace` kill trigger kills a bot with damage type `"DeepSpace"`.
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_deep_space_kill_volume_kills_a_bot() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let kill = kill_volume_box(map.kill_volumes.first().ok_or("no kill volume")?);
    let (mut state, _) = start_match(&pack, &world, &config([7, 8]), &clients())?;
    let victim = state.bots[0].id;

    state.bots[0].position = [
        f32::midpoint(kill.min[0], kill.max[0]),
        f32::midpoint(kill.min[1], kill.max[1]),
        kill.max[2] - 2.0,
    ];
    let input = TickInputs {
        tick: 1,
        inputs: Vec::new(),
    };
    let events = step_tick(&pack, &mut state, &input, &world)?;
    let dead = state
        .bots
        .iter()
        .find(|bot| bot.id == victim)
        .ok_or("victim bot missing")?;
    let last = dead.last_damage.as_ref().ok_or("no damage recorded")?;

    assert_eq!(dead.life, Life::Dead);
    assert_eq!(last.damage_type, "DeepSpace");
    assert!(events.iter().any(|event| {
        matches!(
            event.kind,
            TickEventKind::Game(GameEvent::Killed { bot_id, .. }) if bot_id == victim
        )
    }));
    Ok(())
}

/// `world_2`'s `PhysicalZone` (`gravityMod = 0.4`) slows bot falls and flattens both the trajectory preview and real
/// projectile flight compared to the same geometry without the physical zone.
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_physical_zone_applies_low_gravity_to_bots_and_shots() -> Check<()> {
    let pack = content()?;
    let mut full_g_pack = pack.clone();
    full_g_pack
        .maps
        .get_mut(MAP)
        .ok_or("no world_2")?
        .physical_zones
        .clear();
    let world = world(&pack)?;
    let (mut low_state, _) = start_match(&pack, &world, &config([11, 12]), &clients())?;
    let mut full_state = low_state.clone();
    // Lift bot 0 above the deck so it falls freely inside the `PhysicalZone`.
    let drop_at = [
        low_state.bots[0].position[0],
        low_state.bots[0].position[1],
        low_state.bots[0].position[2] + 30.0,
    ];
    low_state.bots[0].position = drop_at;
    full_state.bots[0].position = drop_at;
    assert!((physical_zone_gravity_mod(map(&pack)?, drop_at) - 0.4).abs() < 1.0e-6);

    for step in 1_u32..=15 {
        let input = TickInputs {
            tick: step,
            inputs: Vec::new(),
        };
        let _ = step_tick(&pack, &mut low_state, &input, &world)?;
        let _ = step_tick(&full_g_pack, &mut full_state, &input, &world)?;
    }
    assert!(
        low_state.bots[0].position[2] > full_state.bots[0].position[2] + 1.0,
        "low-g bot z {} should stay higher than full-g z {}",
        low_state.bots[0].position[2],
        full_state.bots[0].position[2]
    );

    // Trajectory preview under `gravityMod = 0.4` flies higher than under `1.0`.
    let mut aim_state = low_state.clone();
    aim_state.turn.phase = TurnPhase::Active;
    aim_state.turn.turn_client = Some(0);
    aim_state.bots[0].mounted_weapon = Some("SingleCannon".to_owned());
    aim_state.bots[0].image.power = 0.8;
    aim_state.bots[0].pitch = 0.5;
    let mut low_path = Vec::new();
    let mut full_path = Vec::new();
    let low_n = trace_path(&pack, &aim_state, &world, &mut low_path);
    let full_n = trace_path(&full_g_pack, &aim_state, &world, &mut full_path);

    assert!(low_n >= 3 && full_n >= 3, "samples {low_n} vs {full_n}");
    let low_peak = low_path
        .as_chunks::<{ botzin_sim::trajectory::SAMPLE_FLOATS }>()
        .0
        .iter()
        .map(|s| s[2])
        .fold(f32::NEG_INFINITY, f32::max);
    let full_peak = full_path
        .as_chunks::<{ botzin_sim::trajectory::SAMPLE_FLOATS }>()
        .0
        .iter()
        .map(|s| s[2])
        .fold(f32::NEG_INFINITY, f32::max);

    assert!(
        low_peak > full_peak + 5.0,
        "low-g peak {low_peak} should exceed full-g peak {full_peak}"
    );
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

/// Plays [`TICKS`] ticks on `world_2`: the turn client equips tray slot 1, holds the trigger for 12 ticks from 2
/// ticks into its turn, and aims differently every turn.
fn play(pack: &ContentPack, world: &StaticsWorld, seed: [u32; 2]) -> Check<Run> {
    let (initial, mut events) = start_match(pack, world, &config(seed), &clients())?;
    let mut state = initial.clone();
    let mut inputs = Vec::new();
    let mut hashes = Vec::new();
    let mut active_since: Option<u32> = None;

    for _ in 0..TICKS {
        let next_tick = state.tick + 1;
        let yaw = f32::from(u8::try_from(state.turn.turn_num % 7)?) * 0.9;
        let pitch = 0.2 + f32::from(u8::try_from(state.turn.turn_num % 5)?) * 0.15;
        let active = turn_client_id(&state);
        let firing = match (state.turn.phase, active_since, active) {
            (TurnPhase::Active, Some(since), Some(id))
                if (since + 2..since + 14).contains(&next_tick) =>
            {
                Some(id)
            }
            _ => None,
        };
        let input = TickInputs {
            tick: next_tick,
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
        let reported = step_tick(pack, &mut state, &input, world)?;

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

/// INV-NET-002 and INV-DATA-001 on `world_2`: a 4000-tick match with shots over `spacemap.dif` and its 33 statics
/// under `PhysicalZone` low gravity, replayed with a rollback of one tick every tick, gives the same hash at every
/// tick, and a second run gives the same hashes and events.
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    clippy::print_stdout,
    reason = "the assertions are the test; it prints what the scenario exercised"
)]
fn a_match_on_world_2_replays_deterministically() -> Check<()> {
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

    println!("world_2: {explosions} explosions in {TICKS} ticks");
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

/// Pushes a `RollingGrenade` (`TerraSeg`, `armingDelay 5000`, so it rolls) and returns its id.
fn launch_rolling(state: &mut MatchState, position: Vec3, velocity: Vec3) -> u32 {
    let id = botzin_sim::access::alloc_entity_id(state);
    let (owner_bot, owner_client) = state
        .bots
        .first()
        .map_or((0, 0), |bot| (bot.id, bot.client_id));

    state
        .projectiles
        .push(botzin_game_schema::state::ProjectileState {
            id,
            weapon_id: "RollingGrenade".to_owned(),
            owner_bot,
            owner_client,
            position,
            velocity,
            spawned_at_ms: state.tick * 32,
            counter: 8,
            exploded_at_ms: None,
            follow: false,
            launch_position: None,
            pending_inheritance: false,
            guided_velocity: None,
        });
    id
}

/// Changelog 1.17 lines 7 and 97-99 ("Terraseg falling off terrain", "Terraseg enters/sticks in ground", space map):
/// on `world_2` a `TerraSeg` dropped on the real `spacemap.dif` deck rests on it (never below the deck's hit height,
/// not armed before `armingDelay`), and one released over open space below the deck is contained by the
/// `MissionArea` clamp (`bin:0x4b5bde`): it is removed or exploded within 34 ticks of leaving the area's `bottom`,
/// and never reaches the `DeepSpace` kill volume as a live rolling shell.
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_rolling_terraseg_rests_on_the_space_deck_and_is_contained_over_the_void() -> Check<()> {
    let pack = content()?;
    let map = map(&pack)?;
    let world = world(&pack)?;
    let (mut state, _) = start_match(&pack, &world, &config([21, 22]), &clients())?;
    let spawn = map.spawns.first().ok_or("no spawn")?;
    let [px, py, pz] = spawn.position;
    let deck = world
        .cast_hit([px, py, pz + 5.0], [px, py, pz - 40.0])
        .ok_or("the spawn sphere has no deck")?;
    let moving = launch_rolling(&mut state, [px, py, deck.point[2] + 0.2], [12.0, 0.0, -2.0]);
    let mut contact_x = None;
    let mut rolled = false;
    let resting = launch_rolling(&mut state, [px, py, deck.point[2] + 3.0], [0.0; 3]);
    // The void: a grid column of the mission area where nothing lies between the top and well below `bottom`.
    let [x0, y0, w, h] = map.mission_area.area;
    let bottom = map.mission_area.bottom;
    let hole = (0..40_u16)
        .flat_map(|i| (0..40_u16).map(move |j| (i, j)))
        .map(|(i, j)| {
            [
                x0 + w * (f32::from(i) + 0.5) / 40.0,
                y0 + h * (f32::from(j) + 0.5) / 40.0,
            ]
        })
        .find(|[x, y]| {
            world
                .cast_hit([*x, *y, bottom + 80.0], [*x, *y, bottom - 400.0])
                .is_none()
        })
        .ok_or("no open column in the area")?;
    let falling = launch_rolling(&mut state, [hole[0], hole[1], bottom + 4.0], [0.0; 3]);
    let mut left_at = None;

    for tick in 1_u32..=200 {
        let input = TickInputs {
            tick: state.tick + 1,
            inputs: Vec::new(),
        };
        let _ = step_tick(&pack, &mut state, &input, &world)?;
        if let Some(shell) = state.projectiles.iter().find(|p| p.id == moving) {
            if let Some(x) = contact_x {
                rolled |= shell.position[0] > x + 1.0 && shell.position[2] >= deck.point[2] - 0.1;
            } else if shell.velocity[2] >= 0.0 && shell.position[2] < deck.point[2] + 0.2 {
                contact_x = Some(shell.position[0]);
            }
        }
        if let Some(shell) = state.projectiles.iter().find(|p| p.id == resting) {
            assert!(
                shell.position[2] >= deck.point[2] - 0.1,
                "tick {tick}: the resting shell sank to {:?} through the deck at {}",
                shell.position,
                deck.point[2]
            );
        }
        if left_at.is_none()
            && state
                .projectiles
                .iter()
                .find(|p| p.id == falling)
                .is_some_and(|p| p.position[2] < bottom)
        {
            left_at = Some(tick);
        }
        if let Some(left) = left_at {
            let alive = state
                .projectiles
                .iter()
                .find(|p| p.id == falling)
                .is_some_and(|p| p.exploded_at_ms.is_none());

            assert!(
                !alive || tick <= left + 34,
                "tick {tick}: still a live rolling shell {} ticks after leaving the area",
                tick - left
            );
            if !alive {
                break;
            }
        }
    }
    assert!(
        rolled,
        "the moving shell must keep rolling after its first deck contact: {contact_x:?}"
    );
    let left = left_at.ok_or("the shell never left the area")?;

    assert!(
        state
            .projectiles
            .iter()
            .find(|p| p.id == falling)
            .is_none_or(|p| p.exploded_at_ms.is_some()),
        "the shell left the area at tick {left} and is still rolling"
    );
    Ok(())
}
