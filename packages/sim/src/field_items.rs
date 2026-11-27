//! Field items: `respawnItems`, the `Item` objects it creates and their pickup effects (T-145).
//!
//! Script side: `script:base/server/game.cs:1534 "function respawnItems"` (called last in `endTurn`,
//! `game.cs:339`), `game.cs:1509 "function getItemSpawnPoint"`, and `script:base/server/item.cs` (`ItemData::onPickup`,
//! `BoobyTrap::onPickup`, `DoubleDamage::onPickup`, `HealthPack::onPickup`). Engine side: `Item::processTick`,
//! `updateVelocity` and `updatePos` (stock `vendor/tge14/.../engine/game/item.cc`; `HYPOTHESIS`: the shipped engine
//! matches, its `Item` code is not decompiled), `Player::findContact` (the item/player world-box overlap that queues
//! the collision) and `Armor::onCollision` (`script:base/server/player.cs:1333`) which calls `ShapeBase::pickup`
//! (`script:base/server/inventory.cs:70`).
//!
//! Deviations kept, each a `HYPOTHESIS`:
//!
//! - `Item::updatePos` also sweeps the item's box against the terrain and statics (the "tough collision" loop).
//!   The ray cast from the top of the box to the bottom, which runs first, already turns the velocity at a contact
//!   so the item cannot sink; the sweep only matters on slopes and against a wall, and is not ported.
//! - Water buoyancy and drag (`ShapeBase::mBuoyancy`) are not applied: a spawn point is on the ground.
//! - A player is not a ray target of `updatePos` (the engine mask includes players); bots take items through the
//!   box overlap below.
//! - The camera focus (`focusAllClients`), the pulsing light and sounds of the original are
//!   presentation and not in the state.
//! - Order inside a tick: pickups after the bots move, then the items fall. The engine's process list order of `Item`
//!   against `Player` is not recovered.

use botzin_game_schema::common::{SimMs, Vec3};
use botzin_game_schema::content::{DroneEffect, DroneKind, FieldItemEffect, FieldItems};
use botzin_game_schema::snapshot::{CombatFeedback, GameEvent};
use botzin_game_schema::state::{
    BotState, FieldItemState, InventoryEntry, Life, MatchState, RunStage, TurnPhase,
};

use crate::access::{alloc_entity_id, bot, bot_mut, client, ms_to_seconds};
use crate::damage_model::{Explosion, WorldBox};
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::players::MAX_PLAYERS_PER_CLIENT;
use crate::rng::{self, Stream};
use crate::spawn::terrain_level_on;
use crate::tick::Ctx;
use crate::turn::deadline;

/// The inventory name `DoubleDamage` is counted under (`script:base/server/player.cs:731 "maxInv[DoubleDamage]"`).
const DOUBLE_DAMAGE: &str = "DoubleDamage";

/// The offset of `Item::setTransform`'s extra distance the ray test adds to a contact (`item.cc` `bd + 0.002`).
const CONTACT_PUSH: f32 = 0.002;

/// Whether `bot_id`'s inventory holds `DoubleDamage` (`script:base/server/player.cs:1245 "if
/// (%player.getInventory(\"DoubleDamage\") > 0.0)"`).
#[must_use]
pub fn has_double_damage(state: &MatchState, bot_id: u32) -> bool {
    bot(state, bot_id).is_some_and(|found| {
        found
            .inventory
            .iter()
            .any(|entry| entry.item == DOUBLE_DAMAGE && entry.count > 0)
    })
}

/// `setInventory("DoubleDamage", "0")` on `bot` (`script:base/server/weapon.cs:221`).
pub fn clear_double_damage_of(bot: &mut BotState) {
    for entry in &mut bot.inventory {
        if entry.item == DOUBLE_DAMAGE {
            entry.count = 0;
        }
    }
}

/// `setInventory("DoubleDamage", "0")` on `bot_id`, when it is still an object
/// (`script:base/server/weapon.cs:220 "if (isObject(%obj.Player))"`).
pub fn clear_double_damage(state: &mut MatchState, bot_id: u32) {
    if let Some(found) = bot_mut(state, bot_id) {
        clear_double_damage_of(found);
    }
}

/// `getItemSpawnPoint` (`script:base/server/game.cs:1509`): up to `spawnRetries` tries, each a random drop sphere
/// (`getRandom(0, count - 1)`) put through `getTerrainLevel(position, radius, 1.5)` with no crowd check
/// (`%checkEmpty` is not passed); the last resort is `"0 0 300 1 0 0 0"`.
///
/// # Errors
///
/// [`SimError::UnknownMap`] when the state's map is not in the content.
fn item_spawn_point(state: &mut MatchState, ctx: &Ctx<'_>) -> Result<Vec3, SimError> {
    let content = ctx.content;
    let rules = &content.field_items;
    let map = content
        .maps
        .get(&state.map_id)
        .ok_or_else(|| SimError::UnknownMap(state.map_id.clone()))?;
    let count = i64::try_from(map.spawns.len()).unwrap_or(i64::MAX);

    if count > 0 {
        for _ in 0..rules.spawn_retries {
            let pick = rng::range(&mut state.rng, Stream::Items, 0, count - 1);
            let Some(sphere) = usize::try_from(pick)
                .ok()
                .and_then(|index| map.spawns.get(index))
            else {
                continue;
            };

            if let Some(point) = terrain_level_on(
                state,
                ctx,
                map,
                sphere.position,
                sphere.radius,
                rules.spawn_offset,
                false,
                Stream::Items,
            ) {
                return Ok(point);
            }
        }
    }
    Ok(content.ruleset.spawn.fallback_position)
}

/// The kind roll of `respawnItems` (`script:base/server/game.cs:1555 "for (%i = 0; %i < %numItems; %i++)"`): the
/// first entry whose probability is at least the remaining roll wins (`:1556 "if (%prob <= %itemProb[%i])"`), each
/// miss subtracts its own (`:1561 "%prob -= %itemProb[%i]"`); with no hit the kind stays 0 (`:1553 "%itemtype = 0"`).
#[must_use]
pub(crate) fn pick_kind(odds: &[botzin_game_schema::content::FieldItemOdds], roll: f32) -> usize {
    let mut remaining = f64::from(roll);

    for (index, entry) in odds.iter().enumerate() {
        if remaining <= f64::from(entry.probability) {
            return index;
        }
        remaining -= f64::from(entry.probability);
    }
    0
}

/// `respawnItems` (`script:base/server/game.cs:1534`): while the match runs (`:1537`) and fewer than `maxItems`
/// exist (`:1540`), one item of a random kind appears at `getItemSpawnPoint` (`:1569 "new Item()"`, `static = 0`,
/// `rotate = 0`). The kind is the first entry of the table whose probability is at least the remaining
/// `getRandom()` roll, each miss subtracting its own (`:1555`..`:1562`); with no hit it stays the first.
///
/// # Errors
///
/// [`SimError::UnknownMap`] when the state's map is not in the content.
pub fn respawn_items(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
) -> Result<(), SimError> {
    let rules = &ctx.content.field_items;

    if state.run_stage != RunStage::Running {
        return Ok(());
    }
    if u32::try_from(state.items.len()).map_or(true, |count| count >= rules.max_items) {
        return Ok(());
    }
    let position = item_spawn_point(state, ctx)?;
    let roll = rng::unit(&mut state.rng, Stream::Items);
    let kind = pick_kind(&rules.odds, roll);
    let Some(name) = rules.odds.get(kind).map(|entry| entry.item.as_str()) else {
        return Ok(());
    };
    let id = alloc_entity_id(state);
    let item = ctx.copy_text(name);

    // `Item::setTransform` with the identity rotation of the spawn point, and `mAtRest` cleared by it
    // (`item.cc` `if (!mStatic) { mAtRest = false; ... }`).
    state.items.push(FieldItemState {
        id,
        created_at_ms: now,
        item,
        position,
        velocity: [0.0; 3],
        at_rest: false,
        at_rest_counter: 0,
        picked: false,
        delete_at_ms: None,
    });
    Ok(())
}

/// The item every client's camera orbits from `endTurn` to `nextTurn` (T-170): the one `respawnItems` created in this
/// `endTurn`, which calls `%item.focusAllClients()` on it (`script:base/server/game.cs:1572`; `focusOnObject` at
/// `:837-848` is `setOrbitMode(item, ...)` and `setControlObject(Camera)`), and `nextTurn`'s `controlObject` takes
/// the camera back (`:1040`). `None` when no item spawned (`:1540` stopped at `maxItems`), when the turn is not
/// `Ending`, or after the item is gone.
///
/// `endTurn` stamps the item with its own time and schedules `nextTurn` `delaysMs.turnEnd` later (`game.cs:338`), so the
/// item is the one whose creation time is that deadline minus the delay. Derived, so the state and its hashes are
/// unchanged and every peer reads the same id.
#[must_use]
pub fn end_turn_focus(state: &MatchState, turn_end_delay_ms: u32) -> Option<u32> {
    if state.turn.phase != TurnPhase::Ending {
        return None;
    }
    let ended_at = state.schedules.next_turn?.checked_sub(turn_end_delay_ms)?;

    state
        .items
        .iter()
        .find(|found| found.created_at_ms == ended_at && !found.picked)
        .map(|found| found.id)
}

/// The repair half of `ShapeBase::processTick` (`item.cc` neighbours: `shapeBase.cc:903 "// Repair management"`): a
/// reserve above the damage is cut to it, then `min(repairRate, reserve)` comes off the damage and the reserve.
/// `setDamageState` to anything but Enabled empties the reserve (`shapeBase.cc:1371`).
pub fn repair_bots(state: &mut MatchState, ctx: &mut Ctx<'_>) {
    let now = ctx.tick_ms(state);
    let content = ctx.content;

    for found in &mut state.bots {
        if found.life != Life::Alive {
            found.repair_reserve = 0.0;
            continue;
        }
        if found.repair_reserve <= 0.0 {
            continue;
        }
        let rate = content
            .bots
            .get(&found.def_id)
            .map_or(0.0, |def| def.armor.repair_rate);

        if found.repair_reserve > found.damage {
            found.repair_reserve = found.damage;
        }
        if found.repair_reserve > 0.0 {
            let step = rate.min(found.repair_reserve);

            let before = found.damage;
            found.damage -= step;
            found.repair_reserve -= step;
            if found.damage < before {
                crate::combat_feedback::repair(found, ctx, now, found.damage - before);
            }
        }
    }
}

/// `activateRepairDrones` (`script:base/server/game.cs:241`), the last step of `nextTurn` (`:239`): for every playing
/// client whose loadout holds a repair drone (`isItemEquipped("RepairDrone")`, else `"RepairDroneG2"`, `:251`), each
/// of its players that is not dead gets `applyRepair` of the drone's content amount (`:263`). The shipped script
/// passes the unassigned `$Game::RepairDroneAmount` (0); by owner decision (2026-11-27) the content carries the
/// `%amount` the script computes instead (2, 4, `:252`, `:254`), so a repair drone repairs as intended.
pub fn activate_repair_drones(state: &mut MatchState, ctx: &Ctx<'_>) {
    let content = ctx.content;

    for index in 0..state.playing_order.len() {
        let Some(owner) = state
            .playing_order
            .get(index)
            .and_then(|&client_id| client(state, client_id))
        else {
            continue;
        };
        let Some(DroneEffect::Repair { amount }) = content
            .equipped_drone(&owner.items, DroneKind::Repair)
            .map(|drone| drone.effect)
        else {
            continue;
        };
        if amount <= 0.0 {
            continue;
        }
        let client_id = owner.id;
        let players = owner.bots.len().min(MAX_PLAYERS_PER_CLIENT);

        for slot in 0..players {
            let Some(id) = client(state, client_id).and_then(|found| found.bots.get(slot).copied())
            else {
                continue;
            };
            // `%player.getState() !$= "Dead"`: `Player::getStateName` is "Dead" for every state but Enabled.
            if let Some(found) = bot_mut(state, id)
                && found.life == Life::Alive
            {
                apply_repair(found, amount);
            }
        }
    }
}

/// `ShapeBase::applyRepair` (`shapeBase.cc:1302`): the amount joins the reserve, which is capped at the damage.
fn apply_repair(found: &mut BotState, amount: f32) {
    if amount > 0.0 {
        found.repair_reserve += amount;
        if found.repair_reserve > found.damage {
            found.repair_reserve = found.damage;
        }
    }
}

/// Whether the boxes of a bot and an item touch (`Box3F::isOverlapped`: touching counts), the test of
/// `Player::findContact` (`player.cc:2784`..`:2788`).
pub(crate) fn overlaps(bot_box: &WorldBox, low: Vec3, high: Vec3) -> bool {
    (0..3).all(|axis| {
        bot_box.min.get(axis).copied().unwrap_or(0.0) <= high.get(axis).copied().unwrap_or(0.0)
            && bot_box.max.get(axis).copied().unwrap_or(0.0)
                >= low.get(axis).copied().unwrap_or(0.0)
    })
}

/// The world box of an item: its shape's box moved to its position (an item keeps the identity rotation).
pub(crate) fn item_box(rules: &FieldItems, item: &FieldItemState) -> Option<(Vec3, Vec3)> {
    let def = rules.defs.get(&item.item)?;
    let low = [0, 1, 2].map(|axis| {
        item.position.get(axis).copied().unwrap_or(0.0)
            + def.box_min.get(axis).copied().unwrap_or(0.0)
    });
    let high = [0, 1, 2].map(|axis| {
        item.position.get(axis).copied().unwrap_or(0.0)
            + def.box_max.get(axis).copied().unwrap_or(0.0)
    });

    Some((low, high))
}

/// What a bot's contact with one item does, after `ShapeBase::pickup`'s amount test
/// (`script:base/server/inventory.cs:70`: `maxInv - held`, and nothing when it is 0).
///
/// `maxInv[HealthPack]` and `maxInv[BoobyTrap]` are 1 and neither `onPickup` raises the held count
/// (`script:base/server/player.cs:730`, `:732`; `item.cs:292`..`:310`, `:190`..`:234`), so those two always run;
/// `DoubleDamage` runs only below `maxInv[DoubleDamage]`.
fn pickup(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
    item_index: usize,
) -> Result<bool, SimError> {
    let rules = &ctx.content.field_items;
    let Some(item) = state.items.get(item_index) else {
        return Ok(false);
    };
    let Some(effect) = rules.defs.get(&item.item).map(|def| def.effect) else {
        return Ok(false);
    };

    match effect {
        FieldItemEffect::BoobyTrap => {
            // `if (!%obj.picked)`: the first touch sets it, schedules the delete and goes off.
            if item.picked {
                return Ok(true);
            }
            let position = item.position;
            let item_id = item.id;
            let centre = item_box(rules, item).map_or(position, |(low, high)| {
                [0, 1, 2].map(|axis| {
                    f32::midpoint(
                        low.get(axis).copied().unwrap_or(0.0),
                        high.get(axis).copied().unwrap_or(0.0),
                    )
                })
            });
            let at = deadline(now, rules.booby_trap.delete_after_ms)?;

            if let Some(item) = state.items.get_mut(item_index) {
                item.picked = true;
                item.delete_at_ms = Some(at);
            }
            // `%obj.setDamageState("Destroyed")` (`item.cs:228`) comes first and `blowUp` makes the `Explosion` with
            // its sound there; `radiusDamage` follows (`:234`), so the event precedes the damage.
            // The explosion's point is `mObjBox.getCenter() + getPosition()` (`ShapeBase::blowUp`, `bin:0x4cf040`, T-183):
            // the shape's box centre, unrotated, added to the item's position.
            ctx.emit(
                now,
                TickEventKind::Game(GameEvent::BoobyTrapExploded {
                    item_id,
                    position: centre,
                }),
            );
            crate::flight::radius_damage_at(
                ctx,
                state,
                now,
                &Explosion {
                    position,
                    radius: f64::from(rules.booby_trap.radius),
                    damage: f64::from(rules.booby_trap.damage),
                    impulse: f64::from(rules.booby_trap.impulse),
                },
                "BoobyTrap",
            )?;
            if let Some(found) = bot(state, bot_id) {
                crate::combat_feedback::emit(found, ctx, now, CombatFeedback::BoobyTrap, 0);
            }
            Ok(true)
        }
        FieldItemEffect::DoubleDamage => {
            let held = bot(state, bot_id).map_or(0, |found| {
                found
                    .inventory
                    .iter()
                    .find(|entry| entry.item == DOUBLE_DAMAGE)
                    .map_or(0, |entry| entry.count)
            });

            // `ShapeBase::pickup`: `%amount = max - held`; 0 means no `onPickup` and the item stays.
            if held >= rules.double_damage_max {
                return Ok(false);
            }
            let name = ctx.copy_text(DOUBLE_DAMAGE);
            let mut unused = Some(name);

            if let Some(found) = bot_mut(state, bot_id) {
                crate::combat_feedback::emit(found, ctx, now, CombatFeedback::DoubleDamage, 0);
                // `incInventory(%this, 1)`: one more, under `maxInv`.
                if let Some(entry) = found
                    .inventory
                    .iter_mut()
                    .find(|entry| entry.item == DOUBLE_DAMAGE)
                {
                    entry.count = entry.count.saturating_add(1);
                } else if let Some(name) = unused.take() {
                    found.inventory.push(InventoryEntry {
                        item: name,
                        count: 1,
                    });
                }
            }
            if let Some(name) = unused {
                ctx.recycle_text(name);
            }
            remove_item(state, ctx, item_index);
            Ok(true)
        }
        FieldItemEffect::HealthPack => {
            // `if (%user.getState() !$= "Dead")`: `applyRepair("25")`; the pack is deleted either way.
            let amount = rules.health_pack_repair;

            if let Some(found) = bot_mut(state, bot_id)
                && found.life == Life::Alive
            {
                apply_repair(found, amount);
                crate::combat_feedback::emit(found, ctx, now, CombatFeedback::HealthPack, 0);
            }
            remove_item(state, ctx, item_index);
            Ok(true)
        }
    }
}

/// Deletes the item at `index`: `ItemData::onRemove` lowers `$Game::NumItems`, which is the length of the list
/// (`script:base/server/item.cs:129 "$Game::NumItems--"`).
fn remove_item(state: &mut MatchState, ctx: &mut Ctx<'_>, index: usize) {
    if index < state.items.len() {
        let removed = state.items.remove(index);

        ctx.recycle_text(removed.item);
    }
}

/// Deletes the item `id` when its delete event comes due (`%obj.schedule("500", delete)`).
pub fn delete_item(state: &mut MatchState, ctx: &mut Ctx<'_>, id: u32) {
    if let Some(index) = state.items.iter().position(|item| item.id == id) {
        remove_item(state, ctx, index);
    }
}

/// `Armor::onCollision` for every live bot against every item its world box touches, bots in list order, items in
/// list order (`script:base/server/player.cs:1333`; the box test is `Player::findContact`, `player.cc:2784`).
/// A dead bot picks nothing up (`:1337 "if (%obj.getState() $= \"Dead\")"`), and a booby trap that has gone off has
/// its collision disabled (`item.cs:232 "%obj.disableCollision()"`).
///
/// # Errors
///
/// [`SimError`] when an effect's damage rules fail.
pub fn pickup_items(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs) -> Result<(), SimError> {
    let content = ctx.content;
    let rules = &content.field_items;

    for bot_index in 0..state.bots.len() {
        let mut item_index = 0;

        while item_index < state.items.len() {
            let Some(found) = state.bots.get(bot_index) else {
                break;
            };
            let Some(size) = content
                .bots
                .get(&found.def_id)
                .map(|def| def.armor.bounding_box)
            else {
                break;
            };
            if found.life != Life::Alive {
                break;
            }
            let bot_id = found.id;
            let bot_box = WorldBox::player_yawed(found.position, size, found.yaw);
            let Some(item) = state.items.get(item_index) else {
                break;
            };
            let touching = !item.picked
                && item_box(rules, item).is_some_and(|(low, high)| overlaps(&bot_box, low, high));

            if !touching {
                item_index += 1;
                continue;
            }
            let before = state.items.len();

            if !pickup(state, ctx, now, bot_id, item_index)? || state.items.len() == before {
                item_index += 1;
            }
        }
    }
    Ok(())
}

/// `Item::processTick` for every item (stock `item.cc:331`): a resting item sleeps `at_rest_ticks` ticks and then
/// wakes; an awake one gets gravity and drag (`updateVelocity`, `:480`) and a move (`updatePos`, `:499`).
pub fn step_items(state: &mut MatchState, ctx: &Ctx<'_>) {
    let content = ctx.content;
    let rules = &content.field_items;
    let dt = ms_to_seconds(content.ruleset.tick_ms);

    for item in &mut state.items {
        let Some(def) = rules.defs.get(&item.item) else {
            continue;
        };

        if item.at_rest {
            item.at_rest_counter = item.at_rest_counter.saturating_add(1);
            if item.at_rest_counter > rules.physics.at_rest_ticks {
                item.at_rest = false;
                item.at_rest_counter = 0;
            }
        }
        if item.at_rest {
            continue;
        }
        // `updateVelocity`: gravity, then drag (no buoyancy, see the module notes).
        let [vx, vy, vz] = item.velocity;
        let vz = vz + rules.physics.gravity * dt;
        let drag = |axis: f32| axis - axis * rules.physics.drag * dt;
        let mut velocity = [drag(vx), drag(vy), drag(vz)];
        let at = item.position;
        let step = velocity.map(|axis| axis * dt);
        let [min_x, min_y, min_z] = def.box_min;
        let [max_x, max_y, max_z] = def.box_max;
        let centre_x = min_x.midpoint(max_x);
        let centre_y = min_y.midpoint(max_y);
        let [at_x, at_y, at_z] = at;
        let [step_x, step_y, step_z] = step;
        let start = [at_x + centre_x, at_y + centre_y, at_z + max_z];
        let end = [
            at_x + step_x + centre_x,
            at_y + step_y + centre_y,
            at_z + step_z + min_z,
        ];
        let mut contact = false;

        if let Some(hit) = ctx.world.cast_hit(start, end) {
            let normal = hit.normal;
            let mut push = -dot(velocity, normal);

            if push >= 0.0 {
                let mut slide = zip3(velocity, normal, |v, n| v + n * push);
                let slide_len = dot(slide, slide).sqrt();

                if slide_len != 0.0 {
                    let friction = push * def.friction;

                    if friction < slide_len {
                        let scale = friction / slide_len;

                        slide = slide.map(|axis| axis * scale);
                    }
                }
                push *= 1.0 + def.elasticity;
                let pushed = zip3(velocity, normal, |v, n| v + n * (push + CONTACT_PUSH));

                velocity = zip3(pushed, slide, |p, f| p - f);
                contact = true;
            }
        }
        item.velocity = velocity;
        item.position = zip3(at, velocity, |p, v| p + v * dt);
        // The terrain and statics are `StaticObjectType`, so `nonStatic` stays false: rest below `sAtRestVelocity`.
        if contact && dot(velocity, velocity).sqrt() < rules.physics.at_rest_velocity {
            item.velocity = [0.0; 3];
            item.at_rest = true;
            item.at_rest_counter = 0;
        }
    }
}

/// `f` of each pair of components.
fn zip3(a: Vec3, b: Vec3, f: impl Fn(f32, f32) -> f32) -> Vec3 {
    let [ax, ay, az] = a;
    let [bx, by, bz] = b;

    [f(ax, bx), f(ay, by), f(az, bz)]
}

/// Dot product.
fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// The opacity of an item at `now_ms`: `startFade("500", "100", "0")` after creation fades it in from `100 ms` over
/// `500 ms`; a booby trap's `startFade("500", "0", "1")` fades it out over its last `500 ms`
/// (`script:base/server/game.cs:1575`, `item.cs:229`). Presentation only.
#[must_use]
pub fn item_opacity(item: &FieldItemState, now_ms: SimMs) -> f32 {
    const FADE_IN_DELAY_MS: f32 = 100.0;
    const FADE_MS: f32 = 500.0;

    let age = ms_to_f32(now_ms.saturating_sub(item.created_at_ms));
    let faded_in = ((age - FADE_IN_DELAY_MS) / FADE_MS).clamp(0.0, 1.0);

    item.delete_at_ms.map_or(faded_in, |end| {
        let left = ms_to_f32(end.saturating_sub(now_ms));

        faded_in.min((left / FADE_MS).clamp(0.0, 1.0))
    })
}

/// Milliseconds as an `f32`, exact for the few seconds a fade lasts.
#[expect(
    clippy::cast_precision_loss,
    reason = "a fade runs for under a second; the value is far below 2^24"
)]
const fn ms_to_f32(ms: u32) -> f32 {
    ms as f32
}
