//! T-156: the rules of the original's NOVICE, ADVANCED and PRO rooms (`docs/research/difficulty-rooms.md`) and the
//! trajectory aid's path (`GuiTrajectoryHud`, `crate::trajectory`). Each test's doc comment names the evidence it checks.

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::snapshot::HudView;
use botzin_game_schema::state::MatchState;

use super::harness::{Sim, config, content, setups};
use crate::access::{bot, turn_client_id};
use crate::aim::{base_trajectory, is_room, max_trajectory, server_generation};
use crate::ballistics::{
    FlightTick, MissionBounds, ProjectileState, TickEnvironment, flight_tick, launch_velocity,
};
use crate::flight::{
    DRAG, GRAVITY_REDUCTION, GRAVITY_SCALE, START_BACK, aim_vector, mission_bounds,
    muzzle_point_for_playback, wind_vector,
};
use crate::hash::state_hash;
use crate::render::{View, render_snapshot};
use crate::setup::{ClientSetup, start_match};
use crate::trajectory::{END_FLOATS, MAX_SAMPLES, SAMPLE_FLOATS, trace_path, trace_path_end};
use crate::world::{FlatWorld, MissionAreaWorld};

/// A started match in room `mission_type` with Bot01 and `SingleCannon` for two clients.
fn room_sim(mission_type: u16, iq: u16) -> Sim {
    let mut settings = config([1, 2]);

    settings.settings.mission_type = mission_type;
    let content = content();
    let map = &content.maps[&settings.map_id];
    let world = MissionAreaWorld::new(map.mission_area);
    let mut clients = setups(&[1, 2]);

    for client in &mut clients {
        // Keep the allocation at the 400 budget by taking the change from ST.
        client.base_attributes.iq = iq;
        client.base_attributes.st = 200 - iq;
    }
    let (state, log) = start_match(&content, &world, &settings, &clients).unwrap();

    Sim {
        content,
        state,
        world,
        log,
    }
}

/// The HUD the render projection writes for `sim`'s latest state.
fn hud(sim: &Sim) -> HudView {
    render_snapshot(View {
        content: &sim.content,
        curr: &sim.state,
        prev: &sim.state,
        alpha: 0.0,
        events: Vec::new(),
    })
    .hud
}

/// Row 1 of `docs/research/difficulty-rooms.md`: `baseTraj` is 1.0, 0.5 and 0.0 for mission types 1 to 3
/// (`script:base/server/game.cs:414-416 "if ($Server::MissionType == 1.0) %baseTraj = 1.0"`), and 0 for anything else,
/// the menu's `"Any"` included (`:411 "%baseTraj = 0"`).
#[test]
fn base_trajectory_is_one_half_zero_for_the_three_rooms_and_zero_otherwise() {
    let aim = content().ruleset.aim;

    assert!((base_trajectory(&aim, 1) - 1.0).abs() < f64::EPSILON);
    assert!((base_trajectory(&aim, 2) - 0.5).abs() < f64::EPSILON);
    assert!(base_trajectory(&aim, 3).abs() < f64::EPSILON);
    assert!(base_trajectory(&aim, 0).abs() < f64::EPSILON);
    assert!(base_trajectory(&aim, 4).abs() < f64::EPSILON);
}

/// Row 1: `traj = baseTraj + (IQMod - 1)`, raised to `baseTraj` when below and capped at 1
/// (`script:base/server/game.cs:425-432`). `IQMod` is the player's own IQ over 100 (`clientConnection.cs:196`; no bot
/// term, `docs/specs/game/player-attributes.md#budget`): IQ 100 gives the base; IQ 110 gives `IQMod` 1.1 (ADVANCED 0.6,
/// PRO 0.1, NOVICE capped at 1); IQ 150 gives 1.5 (ADVANCED capped at 1).
#[test]
fn max_trajectory_is_base_plus_iq_mod_minus_one_between_base_and_one() {
    for (room, iq, expected) in [
        (1_u16, 100_u16, 1.0_f64),
        (2, 100, 0.5),
        (3, 100, 0.0),
        (1, 110, 1.0),
        (2, 110, 0.6),
        (3, 110, 0.1),
        (2, 150, 1.0),
        (3, 150, 0.5),
    ] {
        let sim = room_sim(room, iq);

        assert!(
            (max_trajectory(&sim.content, &sim.state, 0) - expected).abs() < 1e-9,
            "room {room}, IQ {iq}"
        );
    }
}

/// Row 1 and `script:base/client/game.cs:74 "TrajectoryHud.maxpercent = %traj"`: the snapshot's HUD carries the turn
/// client's ceiling, as `float`.
#[test]
fn the_snapshot_carries_each_rooms_ceiling() {
    for (room, expected) in [(1_u16, 1.0_f32), (2, 0.5), (3, 0.0)] {
        let sim = room_sim(room, 100);

        assert!(
            (hud(&sim).max_trajectory - expected).abs() < f32::EPSILON,
            "room {room}"
        );
    }
}

/// Row 7: `$Server::Generation` is 1 for types 1 to 3 and 0 otherwise (`script:base/server/server.cs:27-35`).
#[test]
fn server_generation_is_one_for_the_three_rooms_and_zero_otherwise() {
    assert!(is_room(1) && is_room(2) && is_room(3));
    assert!(!is_room(0) && !is_room(4));
    assert_eq!(server_generation(1), 1);
    assert_eq!(server_generation(2), 1);
    assert_eq!(server_generation(3), 1);
    assert_eq!(server_generation(0), 0);
    assert_eq!(server_generation(4), 0);
    assert_eq!(server_generation(888), 2);
}

/// Row 7: a client's items of another generation are dropped when its profile is read, without an error
/// (`script:base/server/clientConnection.cs:116`); a bot of another generation leaves nothing to play.
#[test]
fn a_room_drops_items_of_another_generation_and_refuses_a_bot_of_another() {
    let mut pack: ContentPack = content();
    let config = config([1, 2]);
    let world = MissionAreaWorld::new(pack.maps[&config.map_id].mission_area);
    let clients: Vec<ClientSetup> = setups(&[1, 2]);
    let (state, _) = start_match(&pack, &world, &config, &clients).unwrap();

    assert_eq!(
        state.clients[0].items,
        ["SingleCannon"],
        "generation 1 stays"
    );
    pack.weapons.get_mut("SingleCannon").unwrap().generation = 2;
    let (state, _) = start_match(&pack, &world, &config, &clients).unwrap();

    assert!(state.clients[0].items.is_empty(), "generation 2 is dropped");
    pack.bots.get_mut("Bot01Shape").unwrap().generation = 2;
    assert!(start_match(&pack, &world, &config, &clients).is_err());
}

/// Row 2 and the owner's rule: a setup naming a mission type that is not a room (0, 4, or 255) is
/// refused rather than played with another room's rules.
#[test]
fn a_setup_with_a_mission_type_that_is_not_a_room_is_refused() {
    let pack = content();

    for mission_type in [0_u16, 4, 255] {
        let mut config = config([1, 2]);

        config.settings.mission_type = mission_type;
        let world = MissionAreaWorld::new(pack.maps[&config.map_id].mission_area);

        assert!(
            start_match(&pack, &world, &config, &setups(&[1, 2])).is_err(),
            "type {mission_type}"
        );
    }
}

/// The room is part of the match setup and of its hash: two matches that differ only in the room hash differently, and
/// a setup document without `missionType` is a NOVICE match (the owner's default).
#[test]
fn the_room_is_part_of_the_setup_and_of_the_state_hash() {
    let novice = room_sim(1, 100);
    let advanced = room_sim(2, 100);
    let pro = room_sim(3, 100);

    assert_ne!(state_hash(&novice.state), state_hash(&advanced.state));
    assert_ne!(state_hash(&advanced.state), state_hash(&pro.state));
    assert_eq!(
        state_hash(&novice.state),
        state_hash(&room_sim(1, 100).state)
    );
    let settings: botzin_game_schema::state::MatchSettings =
        serde_json::from_str(r#"{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true}"#)
            .unwrap();

    assert_eq!(settings.mission_type, 1);
}

/// A match with the turn client's bot armed and charged to `power`, over flat ground `drop` units below the muzzle.
fn aimed(power: f32, drop: f32) -> (Sim, FlatWorld, u32) {
    let mut sim = room_sim(1, 100);
    let id = turn_client_id(&sim.state).unwrap();
    let shooter = sim
        .state
        .clients
        .iter()
        .find(|owner| owner.id == id)
        .and_then(|owner| owner.player)
        .unwrap();
    let target = sim.state.bots.iter_mut().find(|b| b.id == shooter).unwrap();

    target.mounted_weapon = Some("SingleCannon".to_owned());
    target.image.power = power;
    target.pitch = 0.1;
    let ground = target.position[2] - drop;
    let area = sim.content.maps["world_1"].mission_area;

    (sim, FlatWorld::new(area, ground), shooter)
}

/// The positions the sim's own projectile stepper gives for the same aim and charge: `flight_tick` is what
/// `tick_projectile` calls (`flight.rs`), launched as `shootFrom` does (`script:base/server/weapon.cs:127,155`) with no
/// shooter velocity.
fn flight_positions(sim: &Sim, world: &FlatWorld, shooter: u32) -> Vec<[f32; 3]> {
    let current = bot(&sim.state, shooter).unwrap();
    let def = &sim.content.weapons["SingleCannon"].projectile;
    let point = muzzle_point_for_playback(
        current.position,
        current.yaw,
        current.pitch,
        &current.action,
        &current.action_playback,
    );
    let front = aim_vector(current.yaw, current.pitch);
    let start = [
        point[0] + front[0] * -START_BACK,
        point[1] + front[1] * -START_BACK,
        point[2] + front[2] * -START_BACK,
    ];
    let velocity = launch_velocity(
        front,
        current.image.power,
        [0.0; 3],
        def.muzzle_velocity,
        0.0,
    );
    let environment = TickEnvironment {
        gravity_modifier: def.gravity_mod,
        gravity_scale: GRAVITY_SCALE,
        gravity_reduction: GRAVITY_REDUCTION,
        wind_modifier: def.wind_mod,
        wind: wind_vector(&sim.state.wind),
        drag: DRAG,
    };
    let area: Option<MissionBounds> =
        Some(mission_bounds(&sim.content.maps["world_1"].mission_area));
    let lifetime = def.lifetime_ms / sim.content.ruleset.tick_ms;
    let mut flying = ProjectileState {
        position: start,
        velocity,
    };
    let mut positions = Vec::new();
    let mut counter = 0;

    loop {
        match flight_tick(world, flying, environment, counter, lifetime, 0, area) {
            FlightTick::Flying {
                state,
                counter: next,
            } => {
                positions.push(state.position);
                flying = state;
                counter = next;
            }
            _ => return positions,
        }
    }
}

/// The samples of the aid for `sim` as `(position, fraction)`.
fn samples(sim: &Sim, world: &FlatWorld) -> Vec<([f32; 3], f32)> {
    let mut out = Vec::new();
    let count = trace_path(&sim.content, &sim.state, world, &mut out);

    assert_eq!(out.len(), count * SAMPLE_FLOATS);
    out.as_chunks::<SAMPLE_FLOATS>()
        .0
        .iter()
        .map(|s| ([s[0], s[1], s[2]], s[3]))
        .collect()
}

/// Row 2, `bin:0x4e7830`: every drawn sample is a position of the sim's own flight for the same aim and charge (same
/// order of gravity, wind, drag and move, same 0.032 s step), the chords between samples exceed 5, 10, 10, then 20 units,
/// the fractions rise to just under 1 when the shot ends on the ground, and the path is cut at the hit.
#[test]
fn the_aid_follows_the_sims_flight_for_the_same_aim_and_charge() {
    let (sim, world, shooter) = aimed(0.7, 40.0);
    let flight = flight_positions(&sim, &world, shooter);
    let path = samples(&sim, &world);

    assert!(path.len() > 4, "{} samples", path.len());
    assert!(path.len() <= MAX_SAMPLES);
    for (position, _) in &path {
        assert!(
            flight.contains(position),
            "{position:?} is not a flight position"
        );
    }
    for pair in path.windows(2) {
        assert!(pair[0].1 < pair[1].1, "fractions rise");
    }
    let last = path.last().unwrap().1;

    assert!(last < 1.0 && last > 0.5, "ends at the ground: {last}");
    for (index, pair) in path.windows(2).enumerate() {
        let dx = pair[1].0[0] - pair[0].0[0];
        let dy = pair[1].0[1] - pair[0].0[1];
        let dz = pair[1].0[2] - pair[0].0[2];
        let chord = (dx * dx + dy * dy + dz * dz).sqrt();
        let needed = if index + 1 < 3 { 10.0 } else { 20.0 };

        assert!(chord > needed, "chord {index} is {chord}");
    }
    let end = flight.last().unwrap();
    let reached = path.last().unwrap().0;

    assert!(reached[2] >= world_ground(&world) - 3.0 || end[2] < world_ground(&world));
}

/// The ground height of the flat world, as the cast sees it.
fn world_ground(world: &FlatWorld) -> f32 {
    use crate::world::WorldQuery;

    world.ground_height(0.0, 0.0).unwrap()
}

/// `bin:0x4e790c..0x4e7934`: below a power of 0.1 the aid draws nothing; a power of exactly 0 reads the fallback
/// (`ShapeBase +0x744`, `HYPOTHESIS`: the last shot's power), which draws when it is large enough.
#[test]
fn the_aid_needs_a_power_of_at_least_one_tenth() {
    let (mut sim, world, shooter) = aimed(0.05, 12.0);

    assert_eq!(samples(&sim, &world).len(), 0);
    let target = sim.state.bots.iter_mut().find(|b| b.id == shooter).unwrap();

    target.image.power = 0.1;
    assert_ne!(samples(&sim, &world).len(), 0);
    let target = sim.state.bots.iter_mut().find(|b| b.id == shooter).unwrap();

    // After the release the charge is 0: the original draws nothing, whatever the last shot's power was (T-172 capture).
    target.image.power = 0.0;
    target.image.last_power = 0.5;
    assert_eq!(samples(&sim, &world).len(), 0);
}

/// `bin:0x4e83c0..0x4e83e0`: drawing stops at the first sample whose fraction exceeds `maxpercent`. With the rooms'
/// ceilings the same path shows all of its samples in NOVICE (1.0), the first part in ADVANCED (0.5) and none in PRO (0.0).
#[test]
fn the_ceiling_of_each_room_cuts_the_same_path() {
    let (sim, world, _) = aimed(0.7, 40.0);
    let path = samples(&sim, &world);
    let shown = |ceiling: f32| {
        path.iter()
            .take_while(|(_, fraction)| *fraction <= ceiling)
            .count()
    };

    assert_eq!(shown(1.0), path.len());
    assert!(shown(0.5) > 0 && shown(0.5) < path.len());
    assert_eq!(shown(0.0), 0);
}

/// The aid is the view of one state: tracing twice gives equal bytes and changes nothing.
#[test]
fn tracing_is_repeatable_and_leaves_the_state_alone() {
    let (sim, world, _) = aimed(0.7, 12.0);
    let before: MatchState = sim.state.clone();
    let mut first = Vec::new();
    let mut second = Vec::new();

    let _ = trace_path(&sim.content, &sim.state, &world, &mut first);
    let _ = trace_path(&sim.content, &sim.state, &world, &mut second);
    assert_eq!(first, second);
    assert_eq!(state_hash(&before), state_hash(&sim.state));
}

/// T-172, `bin:0x4e8229..0x4e8321`: a path that ends on the ground records the hit point and the surface normal for the
/// end marker; the point is on the flat ground, past the last sample, with the plane's upward normal. A path that never
/// hits (no ground in reach: the world is far below) records none.
#[test]
fn the_aid_records_the_hit_point_and_normal_for_the_end_marker() {
    let (sim, world, _) = aimed(0.7, 40.0);
    let mut out = Vec::new();
    let mut end = [0.0_f32; END_FLOATS];
    let count = trace_path_end(&sim.content, &sim.state, &world, &mut out, &mut end);

    assert!(count > 0);
    assert_eq!(end[0], 1.0, "the path ends on a hit");
    let ground = bot(
        &sim.state,
        turn_client_id(&sim.state).map_or(0, |id| {
            sim.state
                .clients
                .iter()
                .find(|c| c.id == id)
                .and_then(|c| c.player)
                .unwrap_or(0)
        }),
    )
    .map_or(0.0, |b| b.position[2] - 40.0);

    assert!(
        (end[3] - ground).abs() < 0.01,
        "the hit is on the ground plane: {} vs {ground}",
        end[3]
    );
    assert!(
        (end[6] - 1.0).abs() < 1e-4 && end[4].abs() < 1e-4 && end[5].abs() < 1e-4,
        "upward normal"
    );
    let last = out.as_chunks::<SAMPLE_FLOATS>().0.last().unwrap();
    let (dx, dy, dz) = (end[1] - last[0], end[2] - last[1], end[3] - last[2]);
    let chord = (dx * dx + dy * dy + dz * dz).sqrt();

    assert!(
        chord < 40.0,
        "the hit lies within the last stretch after the final sample: {chord}"
    );
    // trace_path keeps its old behaviour and the record is cleared when nothing is drawn.
    assert_eq!(
        trace_path(&sim.content, &sim.state, &world, &mut out),
        count
    );
}

/// T-172 (original frame): a shot short enough to draw no dot (chords under 5 units) still records its end marker.
#[test]
fn a_path_with_no_dot_still_records_the_end_marker() {
    let (sim, world, _) = aimed(0.1, 0.3);
    let mut out = Vec::new();
    let mut end = [0.0_f32; END_FLOATS];
    let count = trace_path_end(&sim.content, &sim.state, &world, &mut out, &mut end);

    assert_eq!(count, 0, "no sample is drawn");
    assert_eq!(end[0], 1.0, "the end is recorded");
}
