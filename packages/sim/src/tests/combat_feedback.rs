//! Server-side parity of the original's `PushDisplay` commands (T-343).

use botzin_game_schema::common::Vec3;
use botzin_game_schema::snapshot::{CombatFeedback, GameEvent};

use super::harness::{Sim, assert_at};
use crate::access::bot_mut;
use crate::damage::{DamageKind, apply_damage};

/// One confirmed command's kind, amount and fixed anchor.
fn feedback(event: &GameEvent) -> Option<(CombatFeedback, u32, Vec3)> {
    if let GameEvent::CombatFeedback {
        feedback,
        amount,
        position,
        ..
    } = *event
    {
        Some((feedback, amount, position))
    } else {
        None
    }
}

/// Deals a hit at the current time, through the same path as an explosion.
fn hit(sim: &mut Sim, id: u32, amount: f64) {
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            ctx.tick_ms(state),
            id,
            None,
            amount,
            "Test",
            DamageKind::Direct,
        )
        .unwrap();
    });
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
// spec: docs/research/damage-counters.md#the-server-command
/// The last hit re-arms the schedule, the lethal hit adds only the remaining health, and the message points to the bot
/// where the callback ran.
fn the_last_hit_delays_one_counter_including_the_clamped_fatal_hit() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let id = sim.state.bots[0].id;

    hit(&mut sim, id, 75.4);
    sim.run_to(256);
    hit(&mut sim, id, 70.25);
    sim.run_to(704);
    assert_eq!(sim.game(feedback), []);
    let position = [10.0, 12.0, 8.0];
    bot_mut(&mut sim.state, id).unwrap().position = position;
    sim.run_to(768);

    let displays = sim.game(feedback);
    assert_eq!(displays.len(), 1);
    assert_at(displays[0].0, 756);
    assert_eq!(
        displays[0].1,
        (CombatFeedback::Damage, 100, sim.state.bots[0].position)
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
// spec: docs/research/damage-counters.md#the-server-command
/// A repair reports its signed floor at once and leaves the already scheduled callback in place.
fn a_repair_replaces_the_accumulation_and_the_timer_still_fires() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let id = sim.state.bots[0].id;

    hit(&mut sim, id, 12.6);
    bot_mut(&mut sim.state, id).unwrap().repair_reserve = 1.25;
    sim.step(&[]);
    let displays = sim.game(feedback);
    assert_eq!(displays.len(), 1);
    assert_at(displays[0].0, 32);
    assert_eq!(
        (displays[0].1.0, displays[0].1.1),
        (CombatFeedback::Heal, 2)
    );
    sim.run_to(512);

    let displays = sim.game(feedback);
    assert_eq!(displays.len(), 2);
    assert_at(displays[1].0, 500);
    assert_eq!(
        (displays[1].1.0, displays[1].1.1),
        (CombatFeedback::Heal, 0)
    );
}
