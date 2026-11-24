//! Local sandbox commands use real player slots, weapons and turn schedules (INV-LEVERS-001).

use botzin_game_schema::input::DebugCommand;
use botzin_game_schema::state::{Life, TurnPhase};

use super::harness::{Sim, TICK_MS};
use crate::access::{bot, client, turn_client_id};

/// Applies the JSON command the local session queues, at the current simulation time.
fn apply(sim: &mut Sim, json: &str) -> Result<(), Box<dyn std::error::Error>> {
    let command: DebugCommand = serde_json::from_str(json)?;
    sim.act(|state, ctx| crate::debug_commands::apply(state, ctx, state.tick * TICK_MS, &command))?;
    Ok(())
}

/// An extra bot gets a selectable player slot and its own definition, weapon, ammunition and death.
#[test]
fn sandbox_bot_is_owned_selectable_and_equipped_individually() {
    let mut sim = Sim::new(&[1, 2], [10, 4]);
    apply(
        &mut sim,
        r#"{"kind":"addBot","team":2,"botDef":"BotG201Shape"}"#,
    )
    .unwrap();
    let owner = client(&sim.state, 1).unwrap();
    let main = owner.bots[0];
    let extra = owner.bots[1];
    assert_eq!(bot(&sim.state, extra).unwrap().def_id, "BotG201Shape");
    assert!(crate::players::tab_players(&mut sim.state, 1));
    assert_eq!(client(&sim.state, 1).unwrap().player, Some(extra));

    let give = format!(r#"{{"kind":"giveWeapon","botId":{extra},"weapon":"GuidedMissile"}}"#);
    apply(&mut sim, &give).unwrap();
    apply(&mut sim, &give).unwrap();
    let tray = crate::tray::tray(&sim.content, bot(&sim.state, extra).unwrap());
    assert_eq!(tray.len(), 2);
    assert_eq!(tray[1].item, "GuidedMissile");
    assert!(tray[1].ammo > 0);
    assert_eq!(
        crate::tray::tray(&sim.content, bot(&sim.state, main).unwrap()).len(),
        1
    );
    let kill = |team| format!(r#"{{"kind":"killBot","team":{team},"botId":{extra}}}"#);
    assert!(apply(&mut sim, &kill(1)).is_err());
    assert_eq!(bot(&sim.state, extra).unwrap().life, Life::Alive);
    apply(&mut sim, &kill(2)).unwrap();
    assert_eq!(bot(&sim.state, extra).unwrap().life, Life::Dead);
}

/// A loop takes the selected client's turn, survives an ordinary timeout, and yields to a one-shot override.
#[test]
fn sandbox_turn_override_controls_real_turn_progression() {
    let mut sim = Sim::new(&[1, 2], [10, 4]);
    let select = |kind, id| format!(r#"{{"kind":"{kind}","clientId":{id}}}"#);
    apply(&mut sim, &select("forceTurn", 1)).unwrap();
    sim.run_to(sim.state.schedules.start_turn.unwrap());
    assert!(
        !bot(&sim.state, client(&sim.state, 1).unwrap().bots[0])
            .unwrap()
            .move_locked
    );
    apply(&mut sim, &select("loopTurn", 0)).unwrap();
    assert_eq!(turn_client_id(&sim.state), Some(0));
    assert!(
        bot(&sim.state, client(&sim.state, 1).unwrap().bots[0])
            .unwrap()
            .move_locked
    );
    let turn = sim.state.turn.turn_num;
    sim.run_to(sim.state.schedules.end_turn.unwrap());
    sim.run_to(sim.state.schedules.next_turn.unwrap());
    sim.run_to(sim.state.schedules.start_turn.unwrap());
    assert_eq!(sim.state.turn.phase, TurnPhase::Active);
    assert_eq!(sim.state.turn.turn_num, turn + 1);
    assert_eq!(turn_client_id(&sim.state), Some(0));
    assert!(apply(&mut sim, &select("forceTurn", 42)).is_err());
    assert_eq!(sim.state.loop_turn_client, Some(0));
    apply(&mut sim, &select("forceTurn", 1)).unwrap();
    assert_eq!(turn_client_id(&sim.state), Some(1));
    assert_eq!(sim.state.loop_turn_client, None);
    apply(&mut sim, &select("loopTurn", 1)).unwrap();
    apply(&mut sim, r#"{"kind":"loopTurn","clientId":null}"#).unwrap();
    assert_eq!(sim.state.loop_turn_client, None);
    assert!(
        serde_json::to_value(&sim.state)
            .unwrap()
            .get("loopTurnClient")
            .is_none()
    );
}

/// Replacing a parked player with a different model retires its render identity.
#[test]
fn sandbox_replacing_a_parked_shape_allocates_a_new_entity() {
    let mut sim = Sim::new(&[1, 2], [10, 4]);
    apply(&mut sim, r#"{"kind":"forceTurn","clientId":0}"#).unwrap();
    let old = client(&sim.state, 1).unwrap().bots[0];
    sim.act(|state, ctx| crate::respawn::remove_player(state, ctx, 0, old))
        .unwrap();
    assert_eq!(client(&sim.state, 1).unwrap().parked_bots, [old]);
    apply(
        &mut sim,
        r#"{"kind":"addBot","team":2,"botDef":"BotG201Shape"}"#,
    )
    .unwrap();
    let owner = client(&sim.state, 1).unwrap();
    let new = owner.bots[0];
    assert_ne!(new, old);
    assert_eq!(owner.player, Some(new));
    assert_eq!(owner.parked_bots, Vec::<u32>::new());
    assert!(bot(&sim.state, old).is_none());
    assert_eq!(bot(&sim.state, new).unwrap().def_id, "BotG201Shape");
}

/// A field pickup and a granted weapon survive the existing pairwise restart refill in the right order.
#[test]
fn sandbox_granted_weapon_refills_at_mission_restart() {
    let mut sim = Sim::new(&[1, 2], [10, 4]);
    let id = client(&sim.state, 0).unwrap().bots[0];
    let target = crate::access::bot_mut(&mut sim.state, id).unwrap();
    target
        .inventory
        .push(botzin_game_schema::state::InventoryEntry {
            item: "DoubleDamage".to_owned(),
            count: 1,
        });
    let give = format!(r#"{{"kind":"giveWeapon","botId":{id},"weapon":"GuidedMissile"}}"#);
    apply(&mut sim, &give).unwrap();
    let inventory = &mut crate::access::bot_mut(&mut sim.state, id)
        .unwrap()
        .inventory;
    inventory
        .iter_mut()
        .find(|entry| entry.item == "GuidedMissileAmmo")
        .unwrap()
        .count = 0;
    apply(
        &mut sim,
        r#"{"kind":"addBot","team":1,"botDef":"Bot01Shape"}"#,
    )
    .unwrap();
    sim.act(|state, ctx| crate::turn::end_mission(state, ctx, 0))
        .unwrap();
    let owner = client(&sim.state, 0).unwrap();
    assert_eq!(owner.bots.len(), 1);
    assert_eq!(sim.state.bots.len(), 2);
    let tray = crate::tray::tray(&sim.content, bot(&sim.state, owner.bots[0]).unwrap());
    assert_eq!(tray.len(), 2);
    assert_eq!(tray[1].item, "GuidedMissile");
    assert_eq!(
        tray[1].ammo,
        sim.content.weapons["GuidedMissile"].ammo.initial
    );
}
