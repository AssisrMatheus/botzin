//! T-086 (d): when the wind is rolled, and what a roll is made of.

use botzin_game_schema::snapshot::GameEvent;

use super::harness::{Sim, TICK_MS, config, content};
use crate::damage_model::script_f32;

/// The `WindChanged` events of a run: `(time, speed)`.
fn rolls(sim: &Sim) -> Vec<(u32, u8)> {
    sim.game(|event| match event {
        GameEvent::WindChanged { speed } => Some(*speed),
        _ => None,
    })
    .into_iter()
    .map(|(event, speed)| (event.at_ms, speed))
    .collect()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `updateWind` runs from `onGameRunning` (`script:base/server/game.cs:389 "updateWind()"`) and reschedules itself
/// `getRandom(WindMinChangeTime * 60000, WindMaxChangeTime * 60000)` ms later
/// (`script:base/server/game.cs:1507 "$Game::WindMinChangeTime * 60000.0"`, `:11 "$Game::WindMinChangeTime = 2"`, `:12
/// "$Game::WindMaxChangeTime = 5"`); no other script calls it, so turns, shots and deaths never re-roll the wind. Each
/// roll is an integer speed 1 to 7 on a unit direction (`:1497 "getRandom(\"1\", \"7\")"`), and the vector reaches the
/// engine as `%g` strings.
fn the_wind_rolls_at_the_start_and_every_two_to_five_minutes_only() {
    let mut sim = Sim::new(&[1, 2], [3, 4]);
    let started = rolls(&sim);

    // Rolled once in the start-up (`Pending`), at time 0, with the next roll armed 2 to 5 minutes away.
    assert_eq!(started.len(), 1, "{started:?}");
    let first = sim.state.schedules.wind_change.unwrap();

    assert!((120_000..=300_000).contains(&first), "{first}");
    let mut history = vec![(0, sim.state.wind)];

    while sim.state.tick * TICK_MS < 800_000 {
        sim.step(&[]);
        let now = sim.state.tick * TICK_MS;

        if history
            .last()
            .is_some_and(|(_, wind)| *wind != sim.state.wind)
        {
            history.push((now, sim.state.wind));
        }
    }
    let all = rolls(&sim);

    // Every change of the wind is a roll, rolls are 2 to 5 minutes apart, and at least two more happened in 800 s.
    assert!(all.len() >= 3, "{all:?}");
    for pair in all.windows(2) {
        let [(before, _), (after, _)] = pair else {
            continue;
        };
        let gap = after - before;

        assert!(
            (120_000..=300_000 + TICK_MS).contains(&gap),
            "rolls {before} and {after} are {gap} ms apart"
        );
    }
    assert!(history.len() <= all.len(), "{history:?} against {all:?}");
    for (_, wind) in &history {
        assert!((1..=7).contains(&wind.speed));
        let [x, y, z] = wind.direction;

        assert_eq!(z, 0.0);
        // `%g` strings: six significant digits survive a round trip, and the length is one to within that rounding.
        for component in [x, y] {
            assert_eq!(script_f32(component), component);
        }
        assert!(
            (crate::dmath::hypotf(x, y) - 1.0).abs() < 1e-5,
            "{:?}",
            wind.direction
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// With wind off the one roll at the start sets the wind to zero and returns before it schedules itself
/// (`script:base/server/game.cs:1486 "if (Sky.noWind == 1.0 || !$Game::Wind)"`, `:1488 "Sky.setWindVelocity(\"0 0 0\")"`):
/// nothing is ever rolled again.
fn wind_off_rolls_zero_once_and_never_again() {
    let mut settings = config([3, 4]);

    settings.settings.wind_enabled = false;
    let mut sim = Sim::with(content(), &[1, 2], &settings);

    assert_eq!(rolls(&sim), vec![(0, 0)]);
    assert_eq!(sim.state.schedules.wind_change, None);
    sim.run_to(400_000);
    assert_eq!(rolls(&sim).len(), 1);
    assert_eq!(sim.state.wind.speed, 0);
}
