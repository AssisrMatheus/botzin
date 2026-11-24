//! T-145: field items (`respawnItems`, `getItemSpawnPoint`, `item.cs`), `DoubleDamage` wiring and the repair reserve.
//!
//! Drones and the decoy producer are loadout equipment, not field items: drones are pinned in `tests/drones.rs`.

use botzin_game_schema::state::{
    FieldItemState, InventoryEntry, Life, MatchState, RunStage, TurnPhase,
};

use super::harness::{Sim, TICK_MS, config, content, setups};
use crate::access::{bot, client};
use crate::damage::apply_damage_double;
use crate::field_items::{
    clear_double_damage, has_double_damage, item_opacity, pick_kind, pickup_items, repair_bots,
    respawn_items, step_items,
};
use crate::flight::{BallisticFlight, DELETE_WAIT_MS};
use crate::rng::{self, Stream};
use crate::setup::start_match;
use crate::tests::tick_with_compat as tick_with;
use crate::tick::Ctx;
use crate::world::{FlatWorld, MissionAreaWorld};

/// A field item of kind `name` at `position`, at rest.
fn item(id: u32, name: &str, position: [f32; 3]) -> FieldItemState {
    FieldItemState {
        id,
        created_at_ms: 0,
        item: name.to_owned(),
        position,
        velocity: [0.0; 3],
        at_rest: true,
        at_rest_counter: 0,
        picked: false,
        delete_at_ms: None,
    }
}

/// The entity id of client `client_id`'s first bot.
fn bot_id(sim: &Sim, client_id: u8) -> u32 {
    client(&sim.state, client_id).unwrap().bots[0]
}

/// Puts the bot of `client_id` at `position`.
fn put_bot(sim: &mut Sim, client_id: u8, position: [f32; 3]) {
    let id = bot_id(sim, client_id);
    let found = sim.state.bots.iter_mut().find(|bot| bot.id == id).unwrap();

    found.position = position;
}

/// A spot of the map far from both bots' spawns, in the open.
const AWAY: [f32; 3] = [0.0, 0.0, 300.0];

/// Runs `pickup_items` once at the state's tick.
fn touch(sim: &mut Sim) {
    let now = sim.state.tick * TICK_MS;

    sim.act(|state, ctx| pickup_items(state, ctx, now).unwrap());
}

/// One tick of the real tick function, no input.
fn tick(sim: &mut Sim) {
    sim.step(&[]);
}

/// Damage level of `id`.
fn damage_of(sim: &Sim, id: u32) -> f32 {
    bot(&sim.state, id).unwrap().damage
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The kind roll (`script:base/server/game.cs:1547 "%itemTypes[\"0\"] = \"BoobyTrap\"; %itemProb[\"0\"] = 0.2"`,
/// `:1548`, `:1549`; loop `:1555`..`:1562`): a roll up to 0.2 is a `BoobyTrap`, up to 0.4 a `DoubleDamage`, the rest
/// a `HealthPack`; the table order is the script's.
fn the_kind_roll_follows_the_script_table() {
    let content = content();
    let odds = &content.field_items.odds;
    let names: Vec<&str> = odds.iter().map(|entry| entry.item.as_str()).collect();

    assert_eq!(names, ["BoobyTrap", "DoubleDamage", "HealthPack"]);
    assert_eq!(pick_kind(odds, 0.0), 0);
    assert_eq!(pick_kind(odds, 0.1), 0);
    assert_eq!(pick_kind(odds, 0.3), 1);
    assert_eq!(pick_kind(odds, 0.5), 2);
    assert_eq!(pick_kind(odds, 0.99), 2);
    // No entry matches a roll above their sum: the kind stays the first (`%itemtype = 0`).
    assert_eq!(pick_kind(odds, 1.5), 0);
    // A fresh stream gives the same first roll to every peer.
    let mut a = sim_rng();
    let mut b = sim_rng();

    assert_eq!(
        rng::unit(&mut a, Stream::Items).to_bits(),
        rng::unit(&mut b, Stream::Items).to_bits()
    );
}

/// A random state with a fixed seed.
fn sim_rng() -> botzin_game_schema::state::RngState {
    Sim::new(&[1, 2], [5, 6]).state.rng
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `respawnItems` adds one item per call while fewer than `$Game::MaxItems` (4) exist
/// (`script:base/server/game.cs:6 "$Game::MaxItems = 4"`, `:1540 "if ($Game::NumItems >= $Game::MaxItems)"`, `:1577
/// "$Game::NumItems++"`), and does nothing unless `$Game::RunStage == 1` (`:1537`).
fn respawn_items_adds_one_item_per_call_up_to_max_items() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let mut ids = Vec::new();

    for call in 1..=6 {
        sim.act(|state, ctx| respawn_items(state, ctx, 100).unwrap());
        assert_eq!(sim.state.items.len(), call.min(4), "call {call}");
    }
    ids.extend(sim.state.items.iter().map(|found| found.id));
    ids.sort_unstable();
    ids.dedup();
    assert_eq!(ids.len(), 4, "every item has its own entity id");
    assert!(
        sim.state
            .items
            .iter()
            .all(|found| found.created_at_ms == 100
                && !found.at_rest
                && found.velocity.iter().all(|axis| axis.abs() < f32::EPSILON))
    );

    let mut over = Sim::new(&[1, 2], [5, 6]);

    over.state.run_stage = RunStage::Over;
    over.act(|state, ctx| respawn_items(state, ctx, 100).unwrap());
    assert!(over.state.items.is_empty(), "RunStage 2 spawns nothing");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `endTurn` ends with `respawnItems()` (`script:base/server/game.cs:339`): after the first turn ends there is one
/// item, and the next turns add more until four exist.
fn end_turn_calls_respawn_items() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);

    assert_eq!(sim.state.items.len(), 0);
    while sim.entered(TurnPhase::Ending).is_empty() {
        tick(&mut sim);
        assert!(sim.state.tick < 3000, "no turn ended");
    }
    assert_eq!(sim.state.items.len(), 1);
}

/// The entity the snapshot's camera follows for `sim`'s latest state.
fn camera_follow(sim: &Sim) -> Option<u32> {
    crate::render::render_snapshot(crate::render::View {
        content: &sim.content,
        curr: &sim.state,
        prev: &sim.state,
        alpha: 0.0,
        events: Vec::new(),
    })
    .camera
    .follow
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-170: `respawnItems` ends with `%item.focusAllClients()` (`script:base/server/game.cs:1572`), so from `endTurn` to
/// `nextTurn` the camera follows the new item (same id, position and datablock as its snapshot entity); `nextTurn`
/// gives the camera back to the bot (`:1040`). With four items nothing spawns and the camera does not leave the bot
/// (`:1540`). Two runs agree (determinism).
fn the_camera_follows_the_item_endturn_spawned_until_nextturn() {
    let run = || {
        let mut sim = Sim::new(&[1, 2], [5, 6]);
        let mut seen = Vec::new();

        while sim.entered(TurnPhase::Ending).is_empty() {
            tick(&mut sim);
            assert!(sim.state.tick < 3000, "no turn ended");
        }
        let spawned = sim.state.items.last().unwrap().clone();

        assert_eq!(camera_follow(&sim), Some(spawned.id));
        let snapshot = crate::render::render_snapshot(crate::render::View {
            content: &sim.content,
            curr: &sim.state,
            prev: &sim.state,
            alpha: 0.0,
            events: Vec::new(),
        });
        let entity = snapshot
            .entities
            .iter()
            .find(|candidate| candidate.id == spawned.id)
            .unwrap();

        assert_eq!(entity.def_id, spawned.item);
        assert_eq!(entity.curr.position, spawned.position);
        while sim.state.turn.phase == TurnPhase::Ending {
            assert_eq!(camera_follow(&sim), Some(spawned.id), "held to nextTurn");
            seen.push(sim.state.tick);
            tick(&mut sim);
        }
        assert_ne!(camera_follow(&sim), Some(spawned.id), "nextTurn returns it");
        (spawned.id, spawned.position.map(f32::to_bits), seen.len())
    };

    assert_eq!(run(), run());

    let mut full = Sim::new(&[1, 2], [5, 6]);

    for _ in 0..4 {
        full.act(|state, ctx| respawn_items(state, ctx, 0).unwrap());
    }
    while full.entered(TurnPhase::Ending).is_empty() {
        tick(&mut full);
        assert!(full.state.tick < 3000, "no turn ended");
    }
    assert_eq!(full.state.items.len(), 4);
    assert!(
        full.state
            .items
            .iter()
            .all(|found| camera_follow(&full) != Some(found.id)),
        "no item spawned, no focus"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `getItemSpawnPoint` (`script:base/server/game.cs:1509`): a point in one of the `PlayerDropPoints` spheres, put
/// on the ground by `getTerrainLevel(position, radius, 1.5)` (`:1523`): on a flat ground the item starts 1.5
/// above it.
fn items_spawn_in_a_drop_sphere_1_5_above_the_ground() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let map = sim.content.maps["world_1"].clone();
    let world = FlatWorld::new(map.mission_area, 60.0);

    for _ in 0..8 {
        let mut ctx = Ctx::new(&sim.content, &world, 0);

        respawn_items(&mut sim.state, &mut ctx, 0).unwrap();
        sim.state.items.truncate(1);
        let found = &sim.state.items[0];

        assert!(
            map.spawns.iter().any(|sphere| {
                (0..2).all(|axis| {
                    (found.position[axis] - sphere.position[axis]).abs() <= sphere.radius
                })
            }),
            "{:?} is in no sphere",
            found.position
        );
        assert!(
            (found.position[2] - 61.5).abs() < 1e-3,
            "{:?}",
            found.position
        );
        sim.state.items.clear();
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A dropped `Item` falls under `Item::mGravity` and rests on the ground (`item.cc:32`, `updateVelocity` `:480`,
/// the ray contact of `updatePos` `:538`..`:575`, rest below `sAtRestVelocity` `:765`): after a few seconds it
/// is at rest with its origin on the ground, and it stays put.
fn a_dropped_item_falls_and_comes_to_rest_on_the_ground() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let area = sim.content.maps["world_1"].mission_area;
    let world = FlatWorld::new(area, 60.0);
    let mut dropped = item(900, "HealthPack", [AWAY[0], AWAY[1], 61.5]);

    dropped.at_rest = false;
    sim.state.items.push(dropped);
    for _ in 0..200 {
        let ctx = Ctx::new(&sim.content, &world, 0);

        step_items(&mut sim.state, &ctx);
    }
    let rest = &sim.state.items[0];

    assert!(rest.at_rest || rest.at_rest_counter < 64, "{rest:?}");
    assert!(
        (rest.position[2] - 60.0).abs() < 0.05,
        "rests on the ground: {:?}",
        rest.position
    );
    assert_eq!(rest.position[0], AWAY[0]);
    assert_eq!(rest.position[1], AWAY[1]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A resting item wakes after `csmAtRestTimer` (64) ticks and is simulated again (`item.cc:40`, `processTick`
/// `:358`..`:365`): the counter counts the sleeping ticks.
fn a_resting_item_wakes_after_64_ticks() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let area = sim.content.maps["world_1"].mission_area;
    let world = FlatWorld::new(area, 60.0);

    sim.state
        .items
        .push(item(900, "HealthPack", [AWAY[0], AWAY[1], 60.0]));
    for tick in 1..=64 {
        let ctx = Ctx::new(&sim.content, &world, 0);

        step_items(&mut sim.state, &ctx);
        assert!(sim.state.items[0].at_rest, "asleep at tick {tick}");
        assert_eq!(sim.state.items[0].at_rest_counter, tick);
    }
    let ctx = Ctx::new(&sim.content, &world, 0);

    step_items(&mut sim.state, &ctx);
    assert_eq!(
        sim.state.items[0].at_rest_counter, 0,
        "woke and rested again or fell"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `HealthPack::onPickup` (`script:base/server/item.cs:292`..`:310`): `applyRepair("25")` and the pack is deleted
/// (`:309 "%obj.delete()"`, `ItemData::onRemove` lowers `NumItems`, `:129`). `ShapeBase::applyRepair`
/// (`shapeBase.cc:1302`) queues the amount, `processTick` takes `min(repairRate, reserve)` off the damage on the next
/// tick (`:903`..`:914`, `repairRate` 100, `script:base/server/player.cs:603`): 25 of 60 comes off.
fn a_health_pack_repairs_25_and_is_deleted() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    sim.state
        .bots
        .iter_mut()
        .find(|b| b.id == id)
        .unwrap()
        .damage = 60.0;
    sim.state
        .items
        .push(item(900, "HealthPack", [AWAY[0], AWAY[1], AWAY[2]]));
    touch(&mut sim);
    assert!(sim.state.items.is_empty(), "the pack is deleted");
    assert_eq!(bot(&sim.state, id).unwrap().repair_reserve, 25.0);
    assert_eq!(
        damage_of(&sim, id),
        60.0,
        "nothing comes off before the next processTick"
    );
    sim.act(repair_bots);
    assert_eq!(damage_of(&sim, id), 35.0);
    assert_eq!(bot(&sim.state, id).unwrap().repair_reserve, 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `applyRepair` caps the reserve at the damage (`shapeBase.cc:1305 "mRepairReserve = mDamage"`): a bot with 10 damage
/// gets 10 back, not 25, and a bot with none gets nothing; the pack is still deleted.
fn the_repair_reserve_is_capped_at_the_damage() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    sim.state
        .bots
        .iter_mut()
        .find(|b| b.id == id)
        .unwrap()
        .damage = 10.0;
    sim.state.items.push(item(900, "HealthPack", AWAY));
    touch(&mut sim);
    assert_eq!(bot(&sim.state, id).unwrap().repair_reserve, 10.0);
    sim.act(repair_bots);
    assert_eq!(damage_of(&sim, id), 0.0);

    sim.state.items.push(item(901, "HealthPack", AWAY));
    touch(&mut sim);
    assert_eq!(sim.state.items.len(), 0);
    assert_eq!(bot(&sim.state, id).unwrap().repair_reserve, 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Armor::onCollision` ignores a dead bot (`script:base/server/player.cs:1337 "if (%obj.getState() $= \"Dead\")"`):
/// a dead bot leaves the pack where it is.
fn a_dead_bot_picks_nothing_up() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    sim.state.bots.iter_mut().find(|b| b.id == id).unwrap().life = Life::Dead;
    sim.state.items.push(item(900, "HealthPack", AWAY));
    touch(&mut sim);
    assert_eq!(sim.state.items.len(), 1);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The touch is an overlap of world boxes (`player.cc:2784` `getWorldBox().isOverlapped(item->getWorldBox())`): a
/// bot 10 units away leaves the pack alone, and the pack's box is the shape's bounds (x +-0.58, y +-0.55, z 0..1.97).
fn only_an_overlapping_bot_picks_an_item_up() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, [AWAY[0] + 10.0, AWAY[1], AWAY[2]]);
    let id = bot_id(&sim, 0);

    put_bot(&mut sim, 1, [AWAY[0] + 20.0, AWAY[1], AWAY[2]]);
    sim.state
        .bots
        .iter_mut()
        .find(|b| b.id == id)
        .unwrap()
        .damage = 50.0;
    sim.state.items.push(item(900, "HealthPack", AWAY));
    touch(&mut sim);
    assert_eq!(sim.state.items.len(), 1);
    // The bot's box is 1.12 wide; the pack reaches 0.58 from its origin, so a gap of 1.0 is a touch.
    put_bot(&mut sim, 0, [AWAY[0] + 1.0, AWAY[1], AWAY[2]]);
    touch(&mut sim);
    assert_eq!(sim.state.items.len(), 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `DoubleDamage::onPickup` is `ItemData::onPickup` (`script:base/server/item.cs:258`..`:271`, `:81`..`:108`):
/// `incInventory(1)`, clamped to `maxInv[DoubleDamage] = 10` (`script:base/server/player.cs:731`); at 10
/// `ShapeBase::pickup` finds `max - held == 0` and the item stays (`script:base/server/inventory.cs:70`..`:88`).
fn double_damage_stacks_to_ten_then_stays_on_the_field() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    put_bot(&mut sim, 1, [AWAY[0] + 50.0, AWAY[1], AWAY[2]]);
    for count in 1..=10_u32 {
        sim.state
            .items
            .push(item(900 + count, "DoubleDamage", AWAY));
        touch(&mut sim);
        assert!(sim.state.items.is_empty(), "pickup {count}");
        let held = bot(&sim.state, id)
            .unwrap()
            .inventory
            .iter()
            .find(|entry| entry.item == "DoubleDamage")
            .unwrap()
            .count;

        assert_eq!(u32::from(held), count);
    }
    sim.state.items.push(item(950, "DoubleDamage", AWAY));
    touch(&mut sim);
    assert_eq!(sim.state.items.len(), 1, "the eleventh stays");
    assert!(has_double_damage(&sim.state, id));
    clear_double_damage(&mut sim.state, id);
    assert!(!has_double_damage(&sim.state, id));
}

/// Fires the shooter's shell onto the ground 5 units under it and returns the shooter's damage and `DoubleDamage`
/// count after the shell was deleted. `double` gives the shooter a `DoubleDamage` first.
fn shoot_the_ground(double: bool) -> (f32, u16) {
    let mut sim = Sim::new(&[1, 2], [1, 2]);

    sim.run_to(6000);
    let shooter = sim.turn_client();
    let shooter_bot = bot_id(&sim, shooter);
    let height = bot(&sim.state, shooter_bot).unwrap().position[2];
    let area = sim.content.maps[&sim.state.map_id].mission_area;
    let world = FlatWorld::new(area, height - 5.0);

    if double {
        let found = sim
            .state
            .bots
            .iter_mut()
            .find(|b| b.id == shooter_bot)
            .unwrap();

        found.inventory.push(InventoryEntry {
            item: "DoubleDamage".to_owned(),
            count: 1,
        });
    }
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
    while sim.state.projectiles.is_empty()
        || sim
            .state
            .projectiles
            .iter()
            .any(|p| p.exploded_at_ms.is_none())
    {
        step(&mut sim, &[]);
        assert!(sim.state.tick < 2000, "the shell never exploded");
    }
    let damage = damage_of(&sim, shooter_bot);

    for _ in 0..(DELETE_WAIT_MS / TICK_MS + 2) {
        step(&mut sim, &[]);
    }
    assert_eq!(sim.state.projectiles.len(), 0);
    let held = bot(&sim.state, shooter_bot)
        .unwrap()
        .inventory
        .iter()
        .find(|entry| entry.item == "DoubleDamage")
        .map_or(0, |entry| entry.count);

    (damage, held)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Armor::Damage` doubles a source whose `Player` holds `DoubleDamage` (`script:base/server/player.cs:1245`..`:1246`),
/// and the followed shell's `onRemove` empties it (`script:base/server/weapon.cs:220`..`:221`): the same shot does
/// twice the damage with it, and the count is 0 afterwards.
fn double_damage_doubles_the_shot_and_the_shell_removal_uses_it_up() {
    let (plain, plain_held) = shoot_the_ground(false);
    let (doubled, doubled_held) = shoot_the_ground(true);

    assert!(plain > 0.0, "the blast reaches the shooter: {plain}");
    assert!((doubled - 2.0 * plain).abs() < 0.01, "{plain} -> {doubled}");
    assert_eq!(plain_held, 0);
    assert_eq!(doubled_held, 0, "used up when the shell is removed");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `apply_damage_double` is `Armor::Damage` with the `DoubleDamage` test done by the caller; without it the call is
/// the plain one (`script:base/server/player.cs:1245`).
fn the_double_damage_flag_doubles_one_hit_only() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let id = bot_id(&sim, 1);

    for double in [false, true] {
        sim.act(|state, ctx| {
            apply_damage_double(
                state,
                ctx,
                0,
                id,
                Some(0),
                double,
                10.0,
                "SingleCannonProjectile",
                botzin_game_schema::state::DamageKind::Direct,
            )
            .unwrap();
        });
    }
    assert_eq!(damage_of(&sim, id), 30.0, "10 plain, then 10 doubled");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `BoobyTrap::onPickup` (`script:base/server/item.cs:190`..`:234`): the first touch sets `picked`, schedules the
/// delete 500 ms later (`:230 "%obj.schedule(\"500\", delete)"`) and runs `radiusDamage(%obj, position, 2, 40,
/// ..., 30 * 80)`; the bot standing on it (distance 0, `distScale` 1) takes 40 and is pushed. A second touch does
/// nothing (`:226 "if (!%obj.picked)"`), and the item is counted until its delete event.
fn a_booby_trap_explodes_once_and_is_deleted_500_ms_later() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    put_bot(&mut sim, 1, [AWAY[0] + 50.0, AWAY[1], AWAY[2]]);
    sim.state.items.push(item(900, "BoobyTrap", AWAY));
    touch(&mut sim);
    let hit = damage_of(&sim, id);

    assert!(hit > 0.0 && hit <= 40.0, "{hit}");
    assert!(
        bot(&sim.state, id)
            .unwrap()
            .velocity
            .iter()
            .any(|axis| axis.abs() > f32::EPSILON),
        "pushed by the impulse"
    );
    let trap = sim.state.items[0].clone();

    assert!(trap.picked);
    assert_eq!(trap.delete_at_ms, Some(500));
    touch(&mut sim);
    assert_eq!(damage_of(&sim, id), hit, "it goes off once");
    assert_eq!(sim.state.items.len(), 1, "still counted");
    // The delete event runs in the first tick that reaches 500 ms (tick 16 at 32 ms).
    let before = sim.state.tick;

    while !sim.state.items.is_empty() {
        tick(&mut sim);
        assert!(sim.state.tick < before + 40);
    }
    assert_eq!(sim.state.tick * TICK_MS, 512);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-142: `BoobyTrap::onPickup` destroys the item (`script:base/server/item.cs:228`), which makes its `Explosion` and
/// plays `BoobyTrapExplosionSound` (`item.cs:133`..`:145`), once and before the radius damage (`:234`): one
/// `BoobyTrapExploded` at the item's place, none for a second touch, none for the other two items.
fn a_booby_trap_reports_its_explosion_once_at_its_place() {
    use botzin_game_schema::snapshot::GameEvent;

    let mut sim = Sim::new(&[1, 2], [5, 6]);

    put_bot(&mut sim, 0, AWAY);
    put_bot(&mut sim, 1, [AWAY[0] + 50.0, AWAY[1], AWAY[2]]);
    sim.state.items.push(item(900, "BoobyTrap", AWAY));
    touch(&mut sim);
    touch(&mut sim);
    let exploded = sim.game(|event| match event {
        GameEvent::BoobyTrapExploded { position, .. } => Some(*position),
        _ => None,
    });

    assert_eq!(exploded.len(), 1, "it goes off once");
    assert_eq!(
        sim.game(|event| match event {
            GameEvent::BoobyTrapExploded { item_id, .. } => Some(*item_id),
            _ => None,
        })[0]
            .1,
        900,
        "the event names the item, so the shell draws it at the item's interpolated place (T-183)"
    );
    // T-183: the explosion is made at `mObjBox.getCenter() + getPosition()` (`ShapeBase::blowUp`, `bin:0x4cf040`).
    let def = &sim.content.field_items.defs["BoobyTrap"];
    let centre =
        [0, 1, 2].map(|axis| AWAY[axis] + f32::midpoint(def.box_min[axis], def.box_max[axis]));

    for axis in 0..3 {
        assert!(
            (exploded[0].1[axis] - centre[axis]).abs() < 1e-3,
            "axis {axis}: {:?} against {centre:?}",
            exploded[0].1
        );
    }
    let mut sim = Sim::new(&[1, 2], [5, 6]);

    put_bot(&mut sim, 0, AWAY);
    put_bot(&mut sim, 1, [AWAY[0] + 50.0, AWAY[1], AWAY[2]]);
    sim.state.items.push(item(901, "HealthPack", AWAY));
    sim.state.items.push(item(902, "DoubleDamage", AWAY));
    touch(&mut sim);
    assert!(
        sim.game(|event| matches!(event, GameEvent::BoobyTrapExploded { .. }).then_some(()))
            .is_empty(),
        "HealthPack and DoubleDamage make no explosion"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The booby trap's source is an `Item`, which has no `Player` and no `client`, so `Armor::Damage` neither scales
/// by `STMod` nor doubles (`script:base/server/player.cs:1244`): a `DoubleDamage` holder takes the same 40 as anyone.
fn a_booby_trap_damage_ignores_the_victims_double_damage_and_has_no_killer() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    put_bot(&mut sim, 1, [AWAY[0] + 50.0, AWAY[1], AWAY[2]]);
    sim.state
        .bots
        .iter_mut()
        .find(|b| b.id == id)
        .unwrap()
        .damage = 99.0;
    sim.state.items.push(item(900, "BoobyTrap", AWAY));
    touch(&mut sim);
    let found = bot(&sim.state, id).unwrap();

    assert_ne!(found.life, Life::Alive, "40 on 99 kills");
    assert_eq!(found.last_damage.as_ref().unwrap().source_client, None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A booby trap fades out over its last 500 ms and a new item fades in from 100 ms over 500
/// (`script:base/server/game.cs:1575 "%item.startFade(\"500\", \"100\", \"0\")"`, `item.cs:229`).
fn item_opacity_follows_the_two_fades() {
    let mut fresh = item(1, "HealthPack", AWAY);

    fresh.created_at_ms = 1000;
    assert_eq!(item_opacity(&fresh, 1000), 0.0);
    assert_eq!(item_opacity(&fresh, 1100), 0.0);
    assert!((item_opacity(&fresh, 1350) - 0.5).abs() < 1e-6);
    assert_eq!(item_opacity(&fresh, 1600), 1.0);
    fresh.delete_at_ms = Some(5000);
    assert_eq!(item_opacity(&fresh, 4000), 1.0);
    assert!((item_opacity(&fresh, 4750) - 0.5).abs() < 1e-6);
    assert_eq!(item_opacity(&fresh, 5000), 0.0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `endMission` deletes the mission group with its items and `NumItems` restarts at 0
/// (`script:base/server/game.cs:505`..`:506`); a bot of the new game starts with no `DoubleDamage`.
fn a_new_game_starts_without_items_or_double_damage() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let id = bot_id(&sim, 0);

    sim.state.items.push(item(900, "HealthPack", AWAY));
    sim.state
        .bots
        .iter_mut()
        .find(|b| b.id == id)
        .unwrap()
        .inventory
        .push(InventoryEntry {
            item: "DoubleDamage".to_owned(),
            count: 3,
        });
    sim.act(|state, ctx| crate::turn::end_mission(state, ctx, 0).unwrap());
    assert_eq!(sim.state.items.len(), 0);
    let new_id = bot_id(&sim, 0);

    assert!(!has_double_damage(&sim.state, new_id));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The four drones are loadout equipment outside the weapon registry: a G1 room accepts the G1 drones and drops the
/// G2 ones like any item of another generation (`script:base/server/clientConnection.cs:116`). The engineering decoy
/// is an explicit loadout choice (base/main.cs:640 and game.cs:680). The default loadout stays `SingleCannon`.
fn decoys_and_drones_are_selectable_and_drones_stay_outside_the_weapon_registry() {
    let content = content();
    let world = MissionAreaWorld::new(content.maps["world_1"].mission_area);

    for (name, kept) in [
        ("RepairDrone", true),
        ("RepairDroneG2", false),
        ("ShieldDrone", true),
        ("ShieldDroneG2", false),
    ] {
        let mut clients = setups(&[1, 2]);

        assert!(!content.weapons.contains_key(name), "{name}");
        clients[0].items = vec![name.to_owned()];
        let (state, _) = start_match(&content, &world, &config([1, 2]), &clients).unwrap();
        assert_eq!(
            client(&state, 0)
                .unwrap()
                .items
                .iter()
                .any(|item| item == name),
            kept,
            "{name}"
        );
    }
    let mut clients = setups(&[1, 2]);
    clients[0].items = vec!["DecoyProducer".to_owned()];
    assert!(start_match(&content, &world, &config([1, 2]), &clients).is_ok());
    assert!(
        setups(&[1, 2])
            .iter()
            .all(|setup| setup.items == ["SingleCannon"])
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A bot that died with a repair queued loses it (`shapeBase.cc:1371 "mRepairReserve = 0"` on a state other than
/// Enabled), so a pack taken just before the death repairs nothing after a respawn.
fn a_repair_reserve_dies_with_the_bot() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    put_bot(&mut sim, 0, AWAY);
    let id = bot_id(&sim, 0);

    sim.state
        .bots
        .iter_mut()
        .find(|b| b.id == id)
        .unwrap()
        .damage = 50.0;
    sim.state.items.push(item(900, "HealthPack", AWAY));
    touch(&mut sim);
    sim.state.bots.iter_mut().find(|b| b.id == id).unwrap().life = Life::Dead;
    sim.act(repair_bots);
    assert_eq!(bot(&sim.state, id).unwrap().repair_reserve, 0.0);
    assert_eq!(damage_of(&sim, id), 50.0);
}

/// `MatchState` is cloneable and an item list round-trips the rollback copy.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn items_are_part_of_the_hashed_state() {
    let mut sim = Sim::new(&[1, 2], [5, 6]);
    let before: MatchState = sim.state.clone();
    let hash = crate::hash::state_hash(&before);

    sim.state.items.push(item(900, "HealthPack", AWAY));
    assert_ne!(crate::hash::state_hash(&sim.state), hash);
}

/// Plays a 2 x 2 match (four bots) through `turns` turn ends. `pick_every` removes the oldest item after every
/// `pick_every`-th turn end (a pickup: `ItemData::onPickup` deletes it and `ItemData::onRemove` lowers
/// `$Game::NumItems`, `script:base/server/item.cs:105`, `:129`); `0` means no pickups. Returns the item count right
/// after each turn end and whether that end spawned one.
fn play_turn_ends(turns: usize, pick_every: usize) -> Vec<(usize, bool)> {
    let mut sim = Sim::new(&[1, 1, 2, 2], [5, 6]);
    let mut seen = Vec::new();
    let mut before = 0_usize;
    let mut ends = 0_usize;

    while seen.len() < turns {
        tick(&mut sim);
        assert!(sim.state.tick < 200_000, "turns stalled");
        if sim.entered(TurnPhase::Ending).len() == ends {
            continue;
        }
        ends += 1;
        let after = sim.state.items.len();

        seen.push((after, after > before));
        if pick_every > 0 && seen.len() % pick_every == 0 && after > 0 {
            let _gone = sim.state.items.remove(0);
        }
        before = sim.state.items.len();
    }
    seen
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-173: one item per `endTurn` while fewer than `$Game::MaxItems` (4) exist (`script:base/server/game.cs:1540`,
/// `:1577`), and nothing on the field expires: only `ItemData::onThrow` items `schedulePop` (`item.cs:41`,
/// `$Item::PopTime`), and no script throws a field item. So with no pickups the count is 1, 2, 3, 4, then 4 for the
/// rest of 20 turns (spawns on the first four ends only); with a pickup after every second end it spawns on every end
/// whose count was below 4. Values are exact and deterministic.
fn item_spawns_follow_the_cap_over_twenty_turns() {
    let none = play_turn_ends(20, 0);

    for (index, (count, spawned)) in none.iter().enumerate() {
        assert_eq!(*count, (index + 1).min(4), "turn {}", index + 1);
        assert_eq!(*spawned, index < 4, "turn {}", index + 1);
    }
    assert_eq!(none.iter().filter(|turn| turn.1).count(), 4);

    let mut model = 0_usize;

    for (index, (count, spawned)) in play_turn_ends(20, 2).iter().enumerate() {
        let wants = model < 4;

        model = if wants { model + 1 } else { model };
        assert_eq!((*count, *spawned), (model, wants), "turn {}", index + 1);
        if (index + 1) % 2 == 0 {
            model -= 1;
        }
    }
    assert_eq!(
        play_turn_ends(20, 2),
        play_turn_ends(20, 2),
        "deterministic"
    );
}
