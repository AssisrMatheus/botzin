//! T-164: match scenarios. A scenario is a dev override of the starting state, never a rule of the original
//! (`crate::scenario`); each test names the value it overrides, and the first checks that no scenario is today's start.

use botzin_game_schema::snapshot::GameEvent;

use super::harness::{config, content, setups};
use crate::access::{bot, client};
use crate::hash::state_hash;
use crate::scenario::Scenario;
use crate::scenario::{BotScenario, Point, ScoreScenario, WindScenario};
use crate::setup::{start_match, start_match_with};
use crate::world::{FlatWorld, MissionAreaWorld};

/// A match on the two-client setup with `scenario`, in a world that has ground at 5 m.
fn started(
    scenario: Option<&Scenario>,
    seed: [u32; 2],
) -> Result<botzin_game_schema::state::MatchState, crate::SimError> {
    let content = content();
    let config = config(seed);
    let area = content.maps[&config.map_id].mission_area;
    let world = FlatWorld::new(area, 5.0);

    start_match_with(&content, &world, &config, &setups(&[1, 2]), scenario).map(|(state, _)| state)
}

/// A scenario holding only `bots`.
fn with_bots(bots: Vec<BotScenario>) -> Scenario {
    Scenario {
        bots,
        ..Scenario::default()
    }
}

/// One bot's overrides, everything else absent.
fn bot_at(client: u8, position: Option<Point>) -> BotScenario {
    BotScenario {
        client,
        slot: 0,
        position,
        yaw: None,
        look_at: None,
        look_at_client: None,
        pitch: None,
        damage: None,
        ammo: None,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// No scenario, an empty scenario and `start_match` are the same start, bit for bit (`GOLDEN_HASH_10000` in `sync.rs`
/// depends on it).
fn no_scenario_is_the_ported_start() {
    let content = content();
    let config = config([7, 9]);
    let area = content.maps[&config.map_id].mission_area;
    let world = MissionAreaWorld::new(area);
    let clients = setups(&[1, 2]);
    let (plain, _) = start_match(&content, &world, &config, &clients).unwrap();
    let (none, _) = start_match_with(&content, &world, &config, &clients, None).unwrap();
    let (empty, _) = start_match_with(
        &content,
        &world,
        &config,
        &clients,
        Some(&Scenario::default()),
    )
    .unwrap();

    assert_eq!(state_hash(&plain), state_hash(&none));
    assert_eq!(state_hash(&plain), state_hash(&empty));
    assert_eq!(plain, empty);
    assert!(plain.scenario_wind.is_none());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Spawn and facing: two bots 40 m apart, each facing the other, by yaw and by `lookAt`/`lookAtClient`; the same
/// scenario gives the same hash, a different one does not.
fn spawn_and_facing_are_set_per_bot() {
    let mut first = bot_at(0, Some(Point::Xyz([-20.0, -300.0, 10.0])));
    let mut second = bot_at(1, Some(Point::Xy([20.0, -300.0])));

    first.yaw = Some(-std::f32::consts::FRAC_PI_2);
    second.look_at_client = Some(0);
    second.pitch = Some(0.25);
    let scenario = with_bots(vec![first, second]);
    let state = started(Some(&scenario), [1, 2]).unwrap();
    let a = bot(&state, client(&state, 0).unwrap().bots[0]).unwrap();
    let b = bot(&state, client(&state, 1).unwrap().bots[0]).unwrap();

    assert_eq!(a.position, [-20.0, -300.0, 10.0]);
    // A position without a height sits 1 m above the ground (5 m here).
    assert_eq!(b.position, [20.0, -300.0, 6.0]);
    assert!((b.position[0] - a.position[0] - 40.0).abs() < 1e-5);
    // Forward is (-sin yaw, cos yaw): yaw -pi/2 faces +x, and facing -x from the right is yaw +pi/2.
    assert_eq!(a.yaw, -std::f32::consts::FRAC_PI_2);
    assert!(
        (b.yaw - std::f32::consts::FRAC_PI_2).abs() < 1e-5,
        "{}",
        b.yaw
    );
    assert_eq!(b.pitch, 0.25);
    assert_eq!(
        state_hash(&state),
        state_hash(&started(Some(&scenario), [1, 2]).unwrap())
    );
    assert_ne!(
        state_hash(&state),
        state_hash(&started(None, [1, 2]).unwrap())
    );
    let mut look = bot_at(0, Some(Point::Xyz([0.0, -300.0, 10.0])));

    look.look_at = Some([0.0, -200.0]);
    let faced = started(Some(&with_bots(vec![look])), [1, 2]).unwrap();

    assert_eq!(
        bot(&faced, client(&faced, 0).unwrap().bots[0]).unwrap().yaw,
        0.0
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Health, ammunition, score and seed; the seed changes what the ported rules draw, and the scenario's seed is the
/// one the state holds.
fn health_ammo_score_and_seed() {
    let mut hurt = bot_at(0, None);

    hurt.damage = Some(30.0);
    hurt.ammo = Some(2);
    let scenario = Scenario {
        bots: vec![hurt],
        scores: vec![ScoreScenario {
            client: 1,
            score: Some(4),
            kills: Some(2),
        }],
        seed: Some([5, 6]),
        ..Scenario::default()
    };
    let state = started(Some(&scenario), [1, 2]).unwrap();
    let held = bot(&state, client(&state, 0).unwrap().bots[0]).unwrap();

    assert_eq!(held.damage, 30.0);
    assert!(
        held.inventory
            .iter()
            .any(|entry| entry.item == "SingleCannonAmmo" && entry.count == 2)
    );
    assert_eq!(
        (
            client(&state, 1).unwrap().score,
            client(&state, 1).unwrap().kills
        ),
        (4, 2)
    );
    assert_eq!(state.rng.seed, [5, 6]);
    // The seed override is the match with that seed.
    assert_eq!(
        started(
            Some(&Scenario {
                seed: Some([5, 6]),
                ..Scenario::default()
            }),
            [1, 2]
        )
        .unwrap(),
        started(None, [5, 6]).unwrap()
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Wind: held from the start, it is the scenario's value, normalised, and is never re-rolled.
fn wind_is_held_for_the_match() {
    let scenario = Scenario {
        wind: Some(WindScenario {
            direction: [3.0, 4.0],
            speed: 5,
            from_turn: 0,
        }),
        ..Scenario::default()
    };
    let state = started(Some(&scenario), [1, 2]).unwrap();

    assert_eq!(state.wind.speed, 5);
    assert!(
        (state.wind.direction[0] - 0.6).abs() < 1e-6
            && (state.wind.direction[1] - 0.8).abs() < 1e-6
    );
    assert!(
        state.schedules.wind_change.is_none(),
        "a held wind is not re-rolled"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Wind from a turn: the ported roll runs until the turn's `nextTurn`, which applies the scenario's wind.
fn wind_from_a_turn_waits_for_it() {
    let content = content();
    let config = config([1, 2]);
    let area = content.maps[&config.map_id].mission_area;
    let world = MissionAreaWorld::new(area);
    let scenario = Scenario {
        wind: Some(WindScenario {
            direction: [0.0, -2.0],
            speed: 7,
            from_turn: 2,
        }),
        ..Scenario::default()
    };
    let mut sim = super::harness::Sim::with(content, &[1, 2], &config);
    let (mut state, _) = start_match_with(
        &sim.content,
        &world,
        &config,
        &setups(&[1, 2]),
        Some(&scenario),
    )
    .unwrap();
    let rolled = started(None, [1, 2]).unwrap().wind;

    assert_eq!(state.wind, rolled, "the ported roll holds before turn 2");
    assert!(state.schedules.wind_change.is_some());
    sim.state = state.clone();
    sim.run_to(40_000);
    state = sim.state;
    assert_eq!(state.turn.turn_num, 2);
    assert_eq!(
        (state.wind.speed, state.wind.direction),
        (7, [0.0, -1.0, 0.0])
    );
    assert!(state.schedules.wind_change.is_none());
    let events = sim.log.iter().filter(|event| {
        matches!(
            event.kind,
            crate::TickEventKind::Game(GameEvent::WindChanged { speed: 7 })
        )
    });

    assert_eq!(events.count(), 1);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Round, turn number and turn client: the first `nextTurn` lands on the wanted values (it adds one to the client
/// index and counts a round on the wrap to 0, `script:base/server/game.cs:177`).
fn the_first_turn_is_the_wanted_one() {
    let content = content();
    let config = config([1, 2]);
    let area = content.maps[&config.map_id].mission_area;
    let world = MissionAreaWorld::new(area);
    let clients = setups(&[1, 2]);
    let (reference, _) = start_match(&content, &world, &config, &clients).unwrap();
    let order = reference.playing_order.clone();

    for (turn_client, wanted_index) in [(order[0], 0), (order[1], 1)] {
        let scenario = Scenario {
            round: Some(3),
            turn_num: Some(5),
            turn_client: Some(turn_client),
            ..Scenario::default()
        };
        let mut sim = super::harness::Sim::with(content.clone(), &[1, 2], &config);
        let (state, _) =
            start_match_with(&content, &world, &config, &clients, Some(&scenario)).unwrap();

        sim.state = state;
        sim.run_to(10_000);
        assert_eq!(sim.state.turn.round_num, 3, "turn client {turn_client}");
        assert_eq!(sim.state.turn.turn_num, 5);
        assert_eq!(
            usize::from(sim.state.turn.turn_client.unwrap()),
            wanted_index
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A scenario that names something the match does not have is refused with a reason, never clamped.
fn bad_scenarios_are_refused() {
    let off_map = bot_at(0, Some(Point::Xyz([5000.0, 0.0, 0.0])));
    let unknown = bot_at(9, None);
    let mut dead = bot_at(0, None);
    let mut full = bot_at(0, None);

    dead.damage = Some(1e9);
    full.ammo = Some(u16::MAX);
    for bots in [vec![off_map], vec![unknown], vec![dead], vec![full]] {
        assert!(started(Some(&with_bots(bots)), [1, 2]).is_err());
    }
    for scenario in [
        Scenario {
            round: Some(0),
            ..Scenario::default()
        },
        Scenario {
            turn_client: Some(9),
            ..Scenario::default()
        },
        Scenario {
            wind: Some(WindScenario {
                direction: [0.0, 0.0],
                speed: 1,
                from_turn: 0,
            }),
            ..Scenario::default()
        },
    ] {
        assert!(started(Some(&scenario), [1, 2]).is_err());
    }
    // A height-less position needs ground, which a world without a ground model does not have.
    let content = content();
    let config = config([1, 2]);
    let world = MissionAreaWorld::new(content.maps[&config.map_id].mission_area);
    let scenario = with_bots(vec![bot_at(0, Some(Point::Xy([0.0, -300.0])))]);

    assert!(
        start_match_with(&content, &world, &config, &setups(&[1, 2]), Some(&scenario)).is_err()
    );
}
