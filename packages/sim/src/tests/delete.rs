//! T-086 (b): an exploded shell is deleted 500 ms after the explosion, and only then does `onRemove` arm `endTurn`.

use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{MiscAction, MiscSchedule, TurnPhase};

use super::harness::{Sim, TICK_MS};
use crate::flight::{BallisticFlight, DELETE_WAIT_MS};
use crate::tests::tick_with_compat as tick_with;
use crate::world::FlatWorld;

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Projectile::explode` (`bin:0x4b5360`) posts an `ObjectDeleteEvent` (vtable `bin:0x727b0c`, `add eax,0x1f4` at
/// `bin:0x4b548f`: 500 ms) and returns; the shell keeps ticking, hidden, until the event runs `deleteObject`, whose
/// `Projectile::onRemove` (`bin:0x4b1cf0`) calls `scriptOnRemove` (`bin:0x485b00`) and so `ProjectileData::onRemove`
/// (`script:base/server/weapon.cs:215 "%endwait = %this.endTurnTime ? %this.endTurnTime : $Game::TurnEndDelay"`), which
/// schedules `endTurn` 2000 ms later. So `endTurn` runs 2500 ms after the explosion, not 2000.
fn the_shell_is_deleted_500_ms_after_the_explosion_and_end_turn_follows_the_deletion() {
    assert_eq!(DELETE_WAIT_MS, 500);
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    sim.run_to(6000);
    let shooter = sim.turn_client();
    let height = sim
        .state
        .bots
        .iter()
        .find(|bot| bot.client_id == shooter)
        .map(|bot| bot.position[2])
        .unwrap();
    let area = sim.content.maps[&sim.state.map_id].mission_area;
    // The ground is a plane 5 units under the shooter, so a short flat shot lands on it.
    let world = FlatWorld::new(area, height - 5.0);
    let step = |sim: &mut Sim, firing: &[u8]| {
        let inputs = sim.inputs(firing);
        let events = tick_with(
            &sim.content,
            &mut sim.state,
            &inputs,
            &world,
            &BallisticFlight,
        )
        .unwrap();

        sim.log.extend(events);
    };

    for _ in 0..10 {
        step(&mut sim, &[shooter]);
    }
    step(&mut sim, &[]);
    while sim
        .game(|event| matches!(event, GameEvent::Explosion { .. }).then_some(()))
        .is_empty()
    {
        step(&mut sim, &[]);
        assert!(sim.state.tick < 2000, "the shell never exploded");
    }
    let exploded = sim.state.tick;
    // T-150: the event carries the hit surface's normal, the axis of the client's `Explosion` (`Projectile::explode`'s
    // `n`); the shell lands on a flat plane, whose normal is straight up.
    let normals = sim.game(|event| match event {
        GameEvent::Explosion { normal, .. } => Some(*normal),
        _ => None,
    });

    assert_eq!(normals.len(), 1);
    assert!(
        (normals[0].1[2] - 1.0).abs() < 1e-6 && normals[0].1[0].abs() < 1e-6,
        "{:?}",
        normals[0].1
    );
    let shell = sim
        .state
        .projectiles
        .first()
        .expect("the exploded shell stays");

    assert_eq!(shell.exploded_at_ms, Some(exploded * TICK_MS));
    // 500 ms is 15.6 ticks: the shell is still there 15 ticks later and gone in the 16th.
    let removal = exploded + DELETE_WAIT_MS.div_ceil(TICK_MS);

    while sim.state.tick + 1 < removal {
        step(&mut sim, &[]);
        assert_eq!(sim.state.projectiles.len(), 1, "tick {}", sim.state.tick);
        assert_eq!(
            sim.state.schedules.misc, None,
            "endTurn waits for the deletion"
        );
    }
    step(&mut sim, &[]);
    assert_eq!(sim.state.tick, removal);
    assert!(
        sim.state.projectiles.is_empty(),
        "deleted at tick {removal}"
    );
    let end_turn = sim.state.schedules.misc;

    assert_eq!(
        end_turn,
        Some(MiscSchedule {
            at_ms: removal * TICK_MS + 2000,
            action: MiscAction::EndTurn
        })
    );
    // The turn ends in the first tick that reaches that time: 2000 ms after the deletion, 2500 after the explosion.
    let ends_at = removal * TICK_MS + 2000;

    while sim.state.tick * TICK_MS < ends_at {
        assert_ne!(sim.state.turn.phase, TurnPhase::Ending);
        step(&mut sim, &[]);
    }
    let ending = sim.entered(TurnPhase::Ending);

    assert_eq!(ending.len(), 1);
    assert_eq!(ending[0].at_ms, ends_at);
    assert!(ends_at - exploded * TICK_MS >= DELETE_WAIT_MS + 2000);
}
