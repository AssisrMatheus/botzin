//! Adding, removing and respawning bots (`GameConnection::addPlayer` and `removePlayer`,
//! `script:base/server/game.cs:648` and `:743`).

use botzin_game_schema::common::SimMs;
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{
    ActionPose, ActionThread, BotState, ImageState, ImageStateName, InventoryEntry, Life,
    MatchState, RunStage,
};
use botzin_log::Value;

use crate::access::{alloc_entity_id, bot, bot_mut, client, client_mut, turn_client_id};
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::image::ammo_item;
use crate::players::{MAX_PLAYERS_PER_CLIENT, tab_players};
use crate::score::check_game_state;
use crate::spawn::{pick_spawn_point, place};
use crate::tick::Ctx;
use crate::trace;
use crate::turn::{deadline, next_turn};

/// A new bot for `client_id`: `createPlayer` plus `equipPlayer` for every enabled item
/// (`script:base/server/game.cs:675 "createPlayer"`, `:680 "%this.items[%j].type != $ItemType::Bot &&
/// %this.itemsEnabled[%j]"`). Each weapon is given with its ammo, clamped to the datablock maximum
/// (`script:base/server/inventory.cs:165 "%value = %max"`).
///
/// Nothing is mounted at spawn: the only script that mounts slot 0 is `Weapon::onUse`, reached from the player's
/// `EquipItem` command (`script:base/server/weapon.cs:53 "%obj.mountImage(%data.image, \"0\")"`, trace evidence in
/// `docs/research/sim-core.md`, "First weapon mount"; T-144 row 58). [`crate::action::equip_inputs`] mounts.
pub(crate) fn create_bot(
    state: &mut MatchState,
    ctx: &Ctx<'_>,
    client_id: u8,
    slot: usize,
) -> Result<u32, SimError> {
    let content = ctx.content;
    let owner = client(state, client_id).ok_or(SimError::Dangling {
        kind: "client",
        id: u32::from(client_id),
    })?;
    let def_id = owner.bot_def.clone();
    let items = owner.items.clone();
    // One more entry than the weapons and their ammo: a picked-up `DoubleDamage` (T-145) joins without allocating.
    let mut inventory = Vec::with_capacity(items.len() * 2 + 1);

    for item in &items {
        // A drone has no datablock of its class name, so `nameToID` gives -1 and `equipPlayer` is skipped
        // (`script:base/server/game.cs:681 "if (%class != -1.0)"`); it acts through its own scripts instead.
        if content.drones.contains_key(item) {
            continue;
        }
        let weapon = content
            .weapons
            .get(item)
            .ok_or_else(|| SimError::UnknownWeapon(item.clone()))?;

        inventory.push(InventoryEntry {
            item: item.clone(),
            count: 1,
        });
        inventory.push(InventoryEntry {
            item: ammo_item(item),
            count: weapon.ammo.initial.min(weapon.ammo.max),
        });
    }
    let image = ImageState {
        state: ImageStateName::Activate,
        at_reload_socket: false,
        timeout_at_ms: None,
        power: 0.0,
        last_power: 0.0,
        charging: false,
        trigger_down: false,
        moving: false,
        muzzle_sample: None,
    };
    let id = alloc_entity_id(state);

    state.bots.push(BotState {
        id,
        client_id,
        slot: u8::try_from(slot).unwrap_or(0),
        def_id,
        name: String::new(),
        life: Life::Alive,
        damage: 0.0,
        damage_display: None,
        decoy_source: None,
        engineering_fade: None,
        position: [0.0; 3],
        velocity: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        eye_angles: None,
        first_person: false,
        move_locked: false,
        mounted_weapon: None,
        inventory,
        image,
        last_damage: None,
        last_impulse_client: None,
        destroy_at_ms: None,
        remove_at_ms: None,
        fade_until_ms: None,
        in_liquid: false,
        liquid_damage_at_ms: None,
        recovering: false,
        recover_ticks: 0,
        reverse_pending: 0,
        repair_reserve: 0.0,
        jump_delay: 0,
        jump_surface_last_contact: 0,
        jump_surface_normal: [0.0, 0.0, 1.0],
        action: ActionThread {
            pose: ActionPose::Root,
            ticks: 0,
        },
        action_playback: botzin_game_schema::state::ActionPlayback::default(),
    });
    Ok(id)
}

/// `reset()` on a parked bot, which `addPlayer` calls before reuse
/// (`script:base/server/game.cs:669 "%player.reset()"`).
///
/// `Player::reset` (`bin:0x4a2ec0`, T-038) calls `setDamageLevel(0.0)` and `setDamageState(Enabled)` and writes two
/// unidentified fields; it does **not** clear the velocity, the last-hit and last-push records or the weapon
/// image, and the engine does not refill the ammunition (`docs/research/physics.md`, "Damage level and the dead
/// threshold"). The death timers are the scripts' own schedules and were cancelled when the bot was parked
/// (`remove_player`), so nothing else changes here.
fn reset_bot(bot: &mut BotState) {
    bot.life = Life::Alive;
    bot.damage = 0.0;
    bot.damage_display = None;
}

/// A bot's shape name, `%this.nameBase @ " (" @ %i + 1.0 @ ")"` (`script:base/server/game.cs:719
/// "%player.setShapeName(%this.nameBase @ \" (\" @ %i + 1.0 @ \")\")"`): `TorqueScript` prints the sum `i + 1` as a
/// whole number, and `@` binds looser than `+`, so slot 0 of `Player` is `Player (1)`. `slot` is the loop variable
/// A bot's shape name, `%this.nameBase @ " (" @ %i + 1.0 @ ")"` (`script:base/server/game.cs:719
/// "%player.setShapeName(%this.nameBase @ \" (\" @ %i + 1.0 @ \")\")"`): `TorqueScript` prints the sum `i + 1` as a
/// whole number, and `@` binds looser than `+`, so slot 0 of `Player` is `Player (1)`. `slot` is the loop variable
/// `%i` of `addPlayer`, the first of `players[0..MaxPlayersPerClient]` that is not an object (`game.cs:657`..`:659`).
#[must_use]
pub fn shape_name(name_base: &str, slot: usize) -> String {
    format!("{name_base} ({})", slot + 1)
}

/// `%i` of `addPlayer`: the first slot of `client_id` that holds no bot (`players[i]` is not an object,
/// `script:base/server/game.cs:657`..`:659`). `None` when all ten slots are taken.
pub(crate) fn free_slot(state: &MatchState, client_id: u8) -> Option<usize> {
    let owner = client(state, client_id)?;

    (0..MAX_PLAYERS_PER_CLIENT).find(|slot| {
        !owner
            .bots
            .iter()
            .filter_map(|id| bot(state, *id))
            .any(|live| usize::from(live.slot) == *slot)
    })
}

/// `GameConnection::addPlayer` (`script:base/server/game.cs:648 "function GameConnection::addPlayer"`): gives
/// `client_id` a bot, reusing a parked one when the respawn mode is `Hide`, fades it in, and places it at the
/// spawn point `pickSpawnPoint` chooses.
///
/// # Errors
///
/// [`SimError`] when the client, its bot definition or its items are not in the state or content.
pub fn add_player(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    client_id: u8,
) -> Result<(), SimError> {
    add_player_with_def(state, ctx, now, client_id, None).map(|_| ())
}

/// Takes the parked player for a slot. A different sandbox datablock needs a fresh entity
/// because entity ids also identify the renderer's shape and weapon rig.
fn take_parked(
    state: &mut MatchState,
    client_id: u8,
    slot: usize,
    definition: Option<&str>,
) -> Result<Option<u32>, SimError> {
    let Some((index, id)) = client(state, client_id).and_then(|owner| {
        owner
            .parked_bots
            .iter()
            .copied()
            .enumerate()
            .find(|(_, id)| bot(state, *id).is_some_and(|parked| usize::from(parked.slot) == slot))
    }) else {
        return Ok(None);
    };
    let replace =
        definition.is_some_and(|def| bot(state, id).is_some_and(|parked| parked.def_id != def));
    if replace
        && state
            .projectiles
            .iter()
            .any(|projectile| projectile.owner_bot == id)
    {
        return Err(SimError::Unsupported(
            "debug: parked bot still owns a projectile",
        ));
    }
    if let Some(owner) = client_mut(state, client_id) {
        let _removed = owner.parked_bots.remove(index);
        if replace && owner.player == Some(id) {
            owner.player = None;
        }
    }
    if replace {
        state.bots.retain(|entry| entry.id != id);
        if state.turn.spectated_bot == Some(id) {
            state.turn.spectated_bot = None;
        }
        return Ok(None);
    }
    Ok(Some(id))
}

/// Runs addPlayer with an optional sandbox datablock override. Returns the new or reactivated entity.
pub(crate) fn add_player_with_def(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    client_id: u8,
    definition: Option<&str>,
) -> Result<Option<u32>, SimError> {
    let content = ctx.content;
    let Some(slot) = free_slot(state, client_id) else {
        // `addPlayer` falls out of its loop and returns 0 (`script:base/server/game.cs:741 "return \"0\""`).
        return Ok(None);
    };
    // `removedPlayers[%i]`: the parked bot of this very slot (`script:base/server/game.cs:662`).
    let parked = take_parked(state, client_id, slot, definition)?;
    let id = if let Some(id) = parked {
        let fade = deadline(now, content.ruleset.respawn.fade_in_ms)?;

        if let Some(bot) = bot_mut(state, id) {
            reset_bot(bot);
            bot.fade_until_ms = Some(fade);
        }
        id
    } else {
        create_bot(state, ctx, client_id, slot)?
    };
    if let Some(definition) = definition
        && let Some(spawned) = bot_mut(state, id)
    {
        definition.clone_into(&mut spawned.def_id);
    }
    let position = pick_spawn_point(state, ctx, client_id)?;
    let existing_name = client(state, client_id)
        .and_then(|owner| {
            bot(state, id).map(|bot| {
                let number = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]
                    .get(slot)
                    .copied();
                bot.name
                    .strip_prefix(&owner.name_base)
                    .and_then(|name| name.strip_prefix(" ("))
                    .and_then(|name| name.strip_suffix(')'))
                    == number
            })
        })
        .unwrap_or(false);
    let name = if existing_name {
        None
    } else {
        client(state, client_id).map(|owner| shape_name(&owner.name_base, slot))
    };
    if let Some(bot) = bot_mut(state, id) {
        bot.slot = u8::try_from(slot).unwrap_or(0);
        place(bot, position);
        if let Some(name) = name {
            bot.name = name;
        }
    }
    if let Some(client) = client_mut(state, client_id) {
        // `if (%this.numPlayers == 0) { %this.Player = %this.players["0"]; %this.playerNum = "0"; }`
        // (`script:base/server/game.cs:732 "%this.playerNum = \"0\""`).
        if client.bots.is_empty() || client.player.is_none() {
            client.player = Some(id);
            client.player_num = u8::try_from(slot).unwrap_or(0);
        }
        client.bots.push(id);
    }
    trace::debug("sim.respawn", now, "spawned", || {
        vec![
            ("client", Value::from(u32::from(client_id))),
            ("bot", Value::from(id)),
        ]
    });
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::Spawned {
            bot_id: id,
            position,
        }),
    );
    Ok(Some(id))
}

/// `setDamageState(Destroyed)` (`script:base/server/player.cs:1361`): a dead bot becomes destroyed. The client's
/// `ShapeBase::blowUp` (`bin:0x4cf040`, stock `shapeBase.cc:1414`, run when the damage state turns to `Destroyed`,
/// `unpackUpdate` `:3060`) makes the datablock's `Explosion` at the centre of the object box moved to the position
/// (`mObjBox.getCenter() + getPosition()`): the [`GameEvent::Destroyed`] event says where (T-183). A bot that is not
/// `Dead` (already destroyed, parked, or alive again) emits nothing: `prevState != Destroyed` is the engine's test.
pub fn set_destroyed(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs, bot_id: u32) {
    let Some(bot) = bot_mut(state, bot_id) else {
        return;
    };
    if bot.life != Life::Dead {
        return;
    }
    bot.life = Life::Destroyed;

    let [x, y, z] = bot.position;
    // Player: x and y centred, z from the position up (`WorldBox::player`), so the box centre is half the height up.
    let height = ctx
        .content
        .bots
        .get(&bot.def_id)
        .map_or(0.0, |def| def.armor.bounding_box[2]);

    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::Destroyed {
            bot_id,
            position: [x, y, z + height * 0.5],
        }),
    );
}

/// `Armor::onRemove` then `GameConnection::removePlayer` (`script:base/server/player.cs:1232
/// "%obj.client.removePlayer(%obj)"`, `script:base/server/game.cs:743`): 5 s after death the bot leaves its
/// client and is parked for reuse (`Hide`). When it was the client's `Player` the client tries `tabPlayers`; when
/// that fails and it is that client's own turn, a bot is added at once and controlled
/// (`:774 "if (!%this.tabPlayers() && $Game::TurnClient == %this)"`); then `checkGameState` runs. Nothing happens
/// once the match is no longer running (`:749 "if ($Game::RunStage != 1.0 || $Exiting)"`).
///
/// `controlPlayer()` after the add only re-sends the control object and the inventory (`:1021`..`:1038`); the
/// simulation keeps no control object, so there is nothing to do for it (`Player` is set by `add_player`).
///
/// # Errors
///
/// [`SimError`] when the state is inconsistent.
pub fn remove_player(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
) -> Result<(), SimError> {
    if state.run_stage != RunStage::Running {
        return Ok(());
    }
    let Some(client_id) = bot(state, bot_id).map(|bot| bot.client_id) else {
        return Ok(());
    };
    let decoy = bot(state, bot_id).is_some_and(|bot| bot.decoy_source.is_some());
    if !decoy {
        // Armor::onRemove detaches source-linked decoys before removing their source (player.cs:1216–1231).
        for slot in 0..MAX_PLAYERS_PER_CLIENT {
            let child = state
                .bots
                .iter()
                .find(|bot| bot.decoy_source == Some(bot_id) && usize::from(bot.slot) == slot)
                .map(|bot| bot.id);
            if let Some(id) = child {
                if let Some(owner) = client_mut(state, client_id) {
                    owner.bots.retain(|&bot| bot != id);
                }
                if let Some(child) = bot_mut(state, id) {
                    child.decoy_source = None;
                    child.engineering_fade = Some(botzin_game_schema::state::EngineeringFade {
                        start_ms: now,
                        hidden: false,
                        delete: true,
                        destination: None,
                        yaw: None,
                    });
                    child.name.clear();
                    child.remove_at_ms = None;
                }
                if client(state, client_id).is_some_and(|owner| owner.player == Some(id)) {
                    let _changed = tab_players(state, client_id);
                }
            }
        }
    }
    let Some(owner) = client_mut(state, client_id) else {
        return Ok(());
    };
    if !owner.bots.contains(&bot_id) {
        return Ok(());
    }
    owner.bots.retain(|id| *id != bot_id);
    if !decoy {
        owner.parked_bots.push(bot_id);
    }
    let was_player = owner.player == Some(bot_id);

    if let Some(bot) = bot_mut(state, bot_id) {
        bot.life = Life::Parked;
        bot.damage_display = None;
        bot.remove_at_ms = None;
        bot.destroy_at_ms = None;
    }
    if was_player && !tab_players(state, client_id) && turn_client_id(state) == Some(client_id) {
        add_player(state, ctx, now, client_id)?;
    }
    if decoy {
        state.bots.retain(|bot| bot.id != bot_id);
    }
    check_game_state(state, ctx, now)
}

/// `GameConnection::onClientLeaveGame` (`script:base/server/game.cs:794`): a client that leaves a running match
/// passes the turn on when it holds it (`:804 "if ($Game::TurnClient == %this)"`, then `nextTurn()`), is
/// dropped from `PlayingClients` but keeps its score for its team (`DroppedClients`, `:816`..`:818`), loses its
/// bots, and `checkGameState` runs (`:835`). An empty team ends the match when it started with more than one
/// client.
///
/// # Errors
///
/// [`SimError`] when the state is inconsistent or a deadline overflows.
pub fn leave_client(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    client_id: u8,
) -> Result<(), SimError> {
    let Some(position) = state.playing_order.iter().position(|id| *id == client_id) else {
        return Ok(());
    };

    if state.loop_turn_client == Some(client_id) {
        state.loop_turn_client = None;
    }
    if turn_client_id(state) == Some(client_id) {
        next_turn(state, ctx, now)?;
    }
    let _left = state.playing_order.remove(position);
    state.turn.turn_client = match state.turn.turn_client.map(usize::from) {
        Some(index) if index > position => u8::try_from(index - 1).ok(),
        Some(index) if index == position => None,
        other => other.and_then(|index| u8::try_from(index).ok()),
    };
    state.bots.retain(|bot| bot.client_id != client_id);
    if let Some(client) = client_mut(state, client_id) {
        client.connected = false;
        client.bots.clear();
        client.parked_bots.clear();
        client.player = None;
        client.player_num = 0;
    }
    check_game_state(state, ctx, now)
}
