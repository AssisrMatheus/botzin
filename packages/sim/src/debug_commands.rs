//! Debug commands (T-183, INV-LEVERS-001): `DebugCommand` of the schema applied to a local match's state. Dev and debug only
//! (the shell's console commands are the only sender and a production build has none); not a rule of the original.
//! Each command goes through the rule code that the original's own path uses, so the same events fire.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::input::DebugCommand;
use botzin_game_schema::state::{
    DamageKind, FieldItemState, InventoryEntry, Life, MatchState, RunStage, TurnPhase,
};

use crate::access::{alloc_entity_id, bot, bot_mut, client, turn_client_id};
use crate::damage::apply_damage;
use crate::error::SimError;
use crate::tick::Ctx;

/// The damage a `Kill` deals: far above any `maxDamage`.
const KILL_DAMAGE: f64 = 1_000_000.0;

/// Applies `command` at `now`.
///
/// # Errors
///
/// Returns a [`SimError`] when an entity, content key, team, turn or available slot cannot satisfy the command.
pub fn apply(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    command: &DebugCommand,
) -> Result<(), SimError> {
    match command {
        DebugCommand::PlaceBot { bot_id, position } => {
            let bot = bot_mut(state, *bot_id).ok_or(SimError::Dangling {
                kind: "debug place bot",
                id: *bot_id,
            })?;

            bot.position = *position;
            bot.velocity = [0.0; 3];
            Ok(())
        }
        DebugCommand::SpawnItem { item, position } => {
            if !ctx.content.field_items.defs.contains_key(item) {
                return Err(SimError::Unsupported("debug: unknown field item key"));
            }
            let id = alloc_entity_id(state);

            state.items.push(FieldItemState {
                id,
                created_at_ms: now,
                item: item.clone(),
                position: *position,
                velocity: [0.0; 3],
                at_rest: true,
                at_rest_counter: 0,
                picked: false,
                delete_at_ms: None,
            });
            Ok(())
        }
        DebugCommand::Kill { bot_id, destroy } => kill(state, ctx, now, *bot_id, *destroy),
        DebugCommand::KillBot { team, bot_id } => {
            let owner = bot(state, *bot_id).and_then(|target| client(state, target.client_id));
            if !owner.is_some_and(|owner| owner.team == *team && owner.bots.contains(bot_id)) {
                return Err(SimError::Unsupported("debug: bot does not belong to team"));
            }
            kill(state, ctx, now, *bot_id, false)
        }
        DebugCommand::AddBot { team, bot_def } => add_bot(state, ctx, now, *team, bot_def),
        DebugCommand::GiveWeapon { bot_id, weapon } => give_weapon(state, ctx, *bot_id, weapon),
        DebugCommand::ForceTurn { client_id } => {
            check_turn_client(state, *client_id)?;
            force_turn(state, ctx, now, *client_id)?;
            state.loop_turn_client = None;
            Ok(())
        }
        DebugCommand::LoopTurn { client_id } => {
            if let Some(id) = client_id {
                check_turn_client(state, *id)?;
                if turn_client_id(state) != Some(*id)
                    || !matches!(state.turn.phase, TurnPhase::Starting | TurnPhase::Active)
                {
                    force_turn(state, ctx, now, *id)?;
                }
            }
            state.loop_turn_client = *client_id;
            Ok(())
        }
    }
}

/// Routes both kill commands through the match's damage rules.
fn kill(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
    destroy: bool,
) -> Result<(), SimError> {
    let alive = bot(state, bot_id)
        .ok_or(SimError::Dangling {
            kind: "debug kill",
            id: bot_id,
        })?
        .life
        == Life::Alive;

    if alive {
        apply_damage(
            state,
            ctx,
            now,
            bot_id,
            None,
            KILL_DAMAGE,
            "Debug",
            DamageKind::Environment,
        )?;
    }
    if destroy
        && let Some(bot) = bot_mut(state, bot_id)
        && bot.life == Life::Dead
    {
        bot.destroy_at_ms = Some(now);
    }
    Ok(())
}

/// Uses the normal spawn placement, player slots and ownership for an extra sandbox bot.
fn add_bot(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    team: u8,
    definition: &str,
) -> Result<(), SimError> {
    if !ctx.content.bots.contains_key(definition) {
        return Err(SimError::UnknownBot(definition.to_owned()));
    }
    let owner = state
        .playing_order
        .iter()
        .copied()
        .find(|&id| {
            client(state, id).is_some_and(|entry| entry.connected && entry.team == team)
                && crate::respawn::free_slot(state, id).is_some()
        })
        .ok_or(SimError::Unsupported(
            "debug: team has no available bot slot",
        ))?;
    let id = crate::respawn::add_player_with_def(state, ctx, now, owner, Some(definition))?
        .ok_or(SimError::Unsupported("debug: bot spawn failed"))?;
    let locked = turn_client_id(state) != Some(owner) || state.turn.phase != TurnPhase::Active;
    if let Some(spawned) = bot_mut(state, id) {
        spawned.move_locked = locked;
    }
    Ok(())
}

/// Restores starting ammunition or inserts the weapon and its ammo into the target's tray.
fn give_weapon(
    state: &mut MatchState,
    ctx: &Ctx<'_>,
    id: u32,
    weapon: &str,
) -> Result<(), SimError> {
    let def = ctx
        .content
        .weapons
        .get(weapon)
        .ok_or_else(|| SimError::UnknownWeapon(weapon.to_owned()))?;
    let target = bot_mut(state, id)
        .filter(|entry| entry.life == Life::Alive)
        .ok_or(SimError::Dangling {
            kind: "live bot",
            id,
        })?;
    let count = def.ammo.initial.min(def.ammo.max);
    let ammo = crate::image::ammo_item(weapon);
    if let Some(entry) = target.inventory.iter_mut().find(|entry| entry.item == ammo) {
        entry.count = entry.count.max(count);
        return Ok(());
    }
    if crate::tray::weapon_slots(ctx.content, target).count() == crate::tray::MAX_TRAY {
        return Err(SimError::Unsupported("debug: bot tray is full"));
    }
    // Keep the weapon/ammo pairs together before any field pickup (restart_bot refills these pairs).
    let at = target
        .inventory
        .iter()
        .rposition(|entry| ctx.content.weapons.contains_key(&entry.item))
        .map_or(0, |index| (index + 2).min(target.inventory.len()));
    target.inventory.insert(
        at,
        InventoryEntry {
            item: weapon.to_owned(),
            count: 1,
        },
    );
    target
        .inventory
        .insert(at + 1, InventoryEntry { item: ammo, count });
    Ok(())
}

/// Ensures a turn override names a participant in the running match.
fn check_turn_client(state: &MatchState, id: u8) -> Result<(), SimError> {
    if state.run_stage != RunStage::Running
        || !state.playing_order.contains(&id)
        || !client(state, id).is_some_and(|owner| owner.connected)
    {
        return Err(SimError::Unsupported(
            "debug: client has no turn in this match",
        ));
    }
    Ok(())
}

/// Ends the current action and enters the normal turn countdown. Abandoned projectiles cannot schedule
/// an endTurn callback into the new turn.
fn force_turn(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    id: u8,
) -> Result<(), SimError> {
    crate::turn::process_stage_end(state);
    for projectile in state.projectiles.drain(..) {
        ctx.recycle_text(projectile.weapon_id);
    }
    state.turn.followed_projectile = None;
    crate::turn::next_turn_for(state, ctx, now, Some(id))
}
