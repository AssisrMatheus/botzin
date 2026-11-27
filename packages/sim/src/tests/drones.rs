//! Passive drones of the shop (`$ItemType::Drone`, `script:base/main.cs:665-669`): a loadout holds them beside its
//! weapons, `addPlayer` gives them to no bot, `Armor::Damage` applies the shield drones and `activateRepairDrones`
//! the repair drones.

use botzin_game_schema::content::{DroneEffect, DroneKind};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{DamageKind, Life};

use super::harness::{Sim, config, content, setups};
use crate::access::{bot, bot_mut, client, client_mut};
use crate::damage::{apply_damage, apply_damage_double};
use crate::damage_model::{Armour, armour_step};
use crate::error::SimError;
use crate::field_items::{activate_repair_drones, repair_bots};
use crate::setup::start_match;
use crate::world::MissionAreaWorld;

/// The four drones of the item table.
const DRONES: [&str; 4] = [
    "RepairDrone",
    "ShieldDrone",
    "RepairDroneG2",
    "ShieldDroneG2",
];

/// The first bot of client `client_id`.
fn first_bot(sim: &Sim, client_id: u8) -> u32 {
    client(&sim.state, client_id).unwrap().bots[0]
}

/// Gives client `client_id` exactly `items`, as if its loadout had held them from the lobby.
fn loadout(sim: &mut Sim, client_id: u8, items: &[&str]) {
    client_mut(&mut sim.state, client_id).unwrap().items =
        items.iter().map(|item| (*item).to_owned()).collect();
}

/// The damage level `id` reaches after one hit of `amount` from client 0, starting undamaged.
fn after_hit(sim: &mut Sim, id: u32, amount: f64) -> f32 {
    bot_mut(&mut sim.state, id).unwrap().damage = 0.0;
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            0,
            id,
            Some(0),
            amount,
            "Test",
            DamageKind::Direct,
        )
        .unwrap();
    });
    bot(&sim.state, id).unwrap().damage
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The rows (`registerItem("15", $ItemType::Drone, "RepairDrone", ..., "0", ..., "1")`, `"16"`, `"40"`, `"41"`): each
/// drone has its id, generation and a payload of 0, takes no weapon key, and its effect is the one its script names:
/// `ShieldDrone` 2 and `ShieldDroneG2` 4 (`script:base/server/player.cs:1258 "%damage -= 2.0"`, `:1264`), both repair
/// drones the `%amount` their branch computes, 2 and 4 (`script:base/server/game.cs:252`, `:254`; owner decision
/// 2026-11-27, the shipped script passes the never-assigned `$Game::RepairDroneAmount` at `:263`).
fn the_four_drones_are_imported_from_the_item_table_and_their_scripts() {
    let content = content();
    let expected = [
        ("RepairDrone", 15, 1, 0, DroneEffect::Repair { amount: 2.0 }),
        (
            "ShieldDrone",
            16,
            1,
            0,
            DroneEffect::Shield { reduction: 2.0 },
        ),
        (
            "RepairDroneG2",
            40,
            2,
            1,
            DroneEffect::Repair { amount: 4.0 },
        ),
        (
            "ShieldDroneG2",
            41,
            2,
            1,
            DroneEffect::Shield { reduction: 4.0 },
        ),
    ];

    assert_eq!(content.drones.len(), DRONES.len());
    for (name, item_id, generation, precedence, effect) in expected {
        let drone = &content.drones[name];

        assert_eq!(
            (
                drone.item_id,
                drone.generation,
                drone.payload,
                drone.precedence,
                drone.effect
            ),
            (item_id, generation, 0, precedence, effect),
            "{name}"
        );
        assert!(
            !content.weapons.contains_key(name),
            "{name} is not a weapon"
        );
        assert!(content.is_equipment(name));
        assert_eq!(content.equipment_generation(name), Some(generation));
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A loadout may hold drones of the room's generation: the match keeps them in the client's items, but `addPlayer`
/// equips no bot with one (`script:base/server/game.cs:680-681`: no datablock carries a drone's name, so `nameToID`
/// is -1), so the bot's inventory and tray hold only its weapons. A drone of another generation is dropped like a
/// weapon (`script:base/server/clientConnection.cs:116`), and a name the content does not register is refused.
fn drones_are_passive_loadout_equipment_and_never_weapons() {
    let content = content();
    let world = MissionAreaWorld::new(content.maps["world_1"].mission_area);
    let mut clients = setups(&[1, 2]);

    clients[0].items = vec![
        "SingleCannon".to_owned(),
        "RepairDrone".to_owned(),
        "ShieldDrone".to_owned(),
        "ShieldDroneG2".to_owned(),
    ];
    let (state, _) = start_match(&content, &world, &config([1, 2]), &clients).unwrap();
    let owner = client(&state, 0).unwrap();

    assert_eq!(owner.items, ["SingleCannon", "RepairDrone", "ShieldDrone"]);
    let held: Vec<&str> = state
        .bots
        .iter()
        .filter(|found| found.client_id == 0)
        .flat_map(|found| found.inventory.iter().map(|entry| entry.item.as_str()))
        .collect();
    assert!(
        held.iter().all(|item| !content.drones.contains_key(*item)),
        "{held:?}"
    );
    assert!(held.contains(&"SingleCannon"));

    let mut unknown = setups(&[1, 2]);
    unknown[0].items = vec!["NotAnItem".to_owned()];
    assert!(matches!(
        start_match(&content, &world, &config([1, 2]), &unknown),
        Err(SimError::UnknownEquipment(name)) if name == "NotAnItem"
    ));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Armor::Damage` (`script:base/server/player.cs:1256-1266`): after `HTMod`, `ShieldDrone` takes 2 off a hit and
/// `ShieldDroneG2` 4, never below 0; the if/else chain tests `ShieldDrone` first, so a client with both gets 2; a
/// repair drone shields nothing.
fn shield_drones_take_their_reduction_off_each_hit() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let target = first_bot(&sim, 1);

    for (items, hit, expected) in [
        (&[][..], 10.0, 10.0),
        (&["ShieldDrone"][..], 10.0, 8.0),
        (&["ShieldDroneG2"][..], 10.0, 6.0),
        (&["ShieldDroneG2", "ShieldDrone"][..], 10.0, 8.0),
        (&["RepairDrone", "RepairDroneG2"][..], 10.0, 10.0),
        (&["ShieldDroneG2"][..], 3.0, 0.0),
    ] {
        loadout(&mut sim, 1, items);
        assert_eq!(
            after_hit(&mut sim, target, hit),
            expected,
            "{items:?} {hit}"
        );
        assert_eq!(bot(&sim.state, target).unwrap().life, Life::Alive);
    }
    // The shooter's own shield changes nothing.
    loadout(&mut sim, 1, &[]);
    loadout(&mut sim, 0, &["ShieldDroneG2"]);
    assert_eq!(after_hit(&mut sim, target, 10.0), 10.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `activateRepairDrones` (`script:base/server/game.cs:241-268`) runs at every `nextTurn`. The original passes the
/// unassigned `$Game::RepairDroneAmount` (0) to `applyRepair`; by owner decision (2026-11-27) the shipped content
/// carries the `%amount` the script computes: 2 for `RepairDrone`, 4 for `RepairDroneG2`, the first of the chain
/// winning when both are held, drained into `damage` at the bot's `repairRate`.
fn shipped_repair_drones_repair_their_computed_amount() {
    for (items, healed) in [
        (&["SingleCannon", "RepairDrone"][..], 2.0),
        (&["SingleCannon", "RepairDroneG2"][..], 4.0),
        (&["SingleCannon", "RepairDrone", "RepairDroneG2"][..], 2.0),
    ] {
        let mut sim = Sim::new(&[1, 2], [5, 6]);
        let id = first_bot(&sim, 0);

        loadout(&mut sim, 0, items);
        bot_mut(&mut sim.state, id).unwrap().damage = 50.0;
        sim.act(|state, ctx| activate_repair_drones(state, ctx));
        assert_eq!(
            bot(&sim.state, id).unwrap().repair_reserve,
            healed,
            "{items:?}"
        );
        sim.act(repair_bots);
        assert_eq!(
            bot(&sim.state, id).unwrap().damage,
            50.0 - healed,
            "{items:?}"
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The repair amount is content, not code: with a pack whose repair drone passes a positive amount, each living
/// player of a client holding it gets `applyRepair(amount)` once per turn start, the first drone of the chain wins,
/// dead players and other clients get nothing, and the reserve drains at the bot's `repairRate`.
fn a_positive_repair_amount_reaches_the_living_players_of_its_client() {
    let mut content = content();
    for (name, amount) in [("RepairDrone", 3.0), ("RepairDroneG2", 7.0)] {
        content.drones.get_mut(name).unwrap().effect = DroneEffect::Repair { amount };
    }
    let mut sim = Sim::with(content, &[1, 2], &config([5, 6]));
    let ours = first_bot(&sim, 0);
    let theirs = first_bot(&sim, 1);

    loadout(&mut sim, 0, &["RepairDroneG2", "RepairDrone"]);
    for id in [ours, theirs] {
        bot_mut(&mut sim.state, id).unwrap().damage = 50.0;
    }
    assert_eq!(
        sim.content
            .equipped_drone(&client(&sim.state, 0).unwrap().items, DroneKind::Repair)
            .map(|drone| drone.effect),
        Some(DroneEffect::Repair { amount: 3.0 })
    );
    sim.act(|state, ctx| activate_repair_drones(state, ctx));
    assert_eq!(bot(&sim.state, ours).unwrap().repair_reserve, 3.0);
    assert_eq!(bot(&sim.state, theirs).unwrap().repair_reserve, 0.0);
    sim.act(repair_bots);
    assert_eq!(bot(&sim.state, ours).unwrap().damage, 47.0);

    bot_mut(&mut sim.state, ours).unwrap().life = Life::Dead;
    sim.act(|state, ctx| activate_repair_drones(state, ctx));
    assert_eq!(bot(&sim.state, ours).unwrap().repair_reserve, 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Armor::Damage` runs `DoubleDamage` (`script:base/server/player.cs:1245-1246`) before the shield
/// (`:1256-1266`): a doubled 10 is 20, so the shield leaves 18 (`ShieldDrone`) or 16 (`ShieldDroneG2`); a shield taken
/// off before the doubling would leave 16 or 12.
fn the_shield_comes_after_double_damage() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let target = first_bot(&sim, 1);

    for (items, expected) in [(&["ShieldDrone"][..], 18.0), (&["ShieldDroneG2"][..], 16.0)] {
        loadout(&mut sim, 1, items);
        bot_mut(&mut sim.state, target).unwrap().damage = 0.0;
        sim.act(|state, ctx| {
            apply_damage_double(
                state,
                ctx,
                0,
                target,
                Some(0),
                true,
                10.0,
                "Test",
                DamageKind::Direct,
            )
            .unwrap();
        });
        assert_eq!(
            bot(&sim.state, target).unwrap().damage,
            expected,
            "{items:?}"
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A shield that takes the whole hit (`%damage` clamped to 0, `script:base/server/player.cs:1258-1260`) still reaches
/// `applyDamage`, which adds only an amount above 0 (`bin:0x4c2ec0`), so the bot keeps its health, shows no damage
/// number (`Armor::onDamage` runs only for a change, `:1294`) and no sound or effect marks the absorbed hit: the drones
/// have none of their own (`docs/research/match-rules.md#drone-effects-sounds-and-sequences`).
fn a_shield_that_absorbs_the_whole_hit_changes_and_shows_nothing() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let target = first_bot(&sim, 1);

    loadout(&mut sim, 1, &["ShieldDroneG2"]);
    bot_mut(&mut sim.state, target).unwrap().damage = 20.0;
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            0,
            target,
            Some(0),
            4.0,
            "Test",
            DamageKind::Direct,
        )
        .unwrap();
    });
    sim.act(|state, ctx| {
        crate::combat_feedback::flush(bot_mut(state, target).unwrap(), ctx, 600);
    });

    let found = bot(&sim.state, target).unwrap();

    assert_eq!(found.damage, 20.0);
    assert_eq!(found.life, Life::Alive);
    assert!(found.damage_display.is_none());
    let shown = sim.game(|event| match event {
        GameEvent::CombatFeedback {
            feedback, amount, ..
        } => Some((*feedback, *amount)),
        _ => None,
    });

    assert_eq!(shown.len(), 0, "{shown:?}");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A decoy takes a fixed 100 after the shield: `if (%obj.decoySource) %damage = 100` follows the shield branches
/// (`script:base/server/player.cs:1256-1270`).
fn a_decoy_takes_its_hundred_whatever_its_shield() {
    let hit = |shield, decoy| {
        armour_step(
            10.0,
            false,
            Armour {
                shield,
                decoy,
                ..Armour::NEUTRAL
            },
        )
    };

    assert_eq!(hit(4.0, true), Some(100.0));
    assert_eq!(hit(4.0, false), Some(6.0));
}
