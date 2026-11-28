//! `Armor::Damage` and the death of a bot (`base/server/player.cs`).
//!
//! The pipeline is data in, data out: an event carries `{source, amount, type}` and ends as a change to the
//! target's damage level. The projectile stepper ([`crate::flight`], T-047) calls [`apply_damage`] for the
//! explosion of a shell, and `endTurn` (T-045) for the kill outside the mission area.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::content::{ContentPack, DroneEffect, DroneKind};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{LastDamage, Life, MatchState};
use botzin_log::Value;

use crate::access::{bot, bot_mut, client};
use crate::damage_model::{
    Armour, DamageState, Health, apply_damage as model_apply_damage, armour_step,
};
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::score::on_death;
use crate::tick::Ctx;
use crate::trace;
use crate::turn::deadline;

pub use botzin_game_schema::state::DamageKind;

/// `STMod` or `HTMod` of `client_id`: the client's own attribute over `statScale`, a script number (`f64`). The
/// formula is the original's (`script:base/server/clientConnection.cs:194 "%client.STMod = %client.ST / 100.0"`); the
/// attribute is the player's allocation alone, with no bot term (owner, 2026-11-28; the original added the bot's,
/// `:189 "%client.ST = %client.BaseST + %botType.ST"`). A client that is not there gives the identity.
// spec: docs/specs/game/player-attributes.md#budget
pub(crate) fn modifier(
    content: &ContentPack,
    state: &MatchState,
    client_id: u8,
    pick: fn(&botzin_game_schema::common::Attributes) -> u16,
) -> f64 {
    let Some(client) = client(state, client_id) else {
        return 1.0;
    };

    f64::from(pick(&client.base_attributes)) / f64::from(content.ruleset.stat_scale)
}

/// What the shield drone of `client_id` takes off a hit: `isItemEquipped("ShieldDrone")`, else
/// `isItemEquipped("ShieldDroneG2")` (`script:base/server/player.cs:1256 "if (%obj.client.isItemEquipped(\"ShieldDrone\"))
/// {"`), each `%damage -=` its content value; 0 for a client with neither.
pub(crate) fn shield_reduction(content: &ContentPack, state: &MatchState, client_id: u8) -> f64 {
    client(state, client_id)
        .and_then(|owner| content.equipped_drone(&owner.items, DroneKind::Shield))
        .map_or(0.0, |drone| match drone.effect {
            DroneEffect::Shield { reduction } => f64::from(reduction),
            DroneEffect::Repair { .. } => 0.0,
        })
}

/// `DXMod` of `client_id` (`script:base/server/clientConnection.cs:195 "%client.DXMod = %client.DX / 100.0"`), the
/// factor `setSpeedMod` gives the bot (`script:base/server/game.cs:689 "%player.setSpeedMod(%this.DXMod)"`).
pub(crate) fn speed_modifier(content: &ContentPack, state: &MatchState, client_id: u8) -> f64 {
    modifier(content, state, client_id, |attributes| attributes.dx)
}

/// `Armor::Damage` (`script:base/server/player.cs:1235 "function Armor::Damage"`): applies `amount` to
/// `bot_id` and, if the bot dies, runs the death (score, verdict). `amount` is a script number (`f64`).
///
/// Steps in order, each through the verified reference [`crate::damage_model`] (T-038):
/// 1. a bot that is not alive, or an amount of 0 or less, is ignored (`:1238`);
/// 2. with a source client, `x STMod` of the source (`:1249`; `DoubleDamage` is [`apply_damage_double`]);
/// 3. `/ HTMod` of the target's client (`:1253`), then the target client's shield drone (`:1256`,
///    `shield_reduction`);
/// 4. the result passes `"%g"` (six digits) on its way to the engine call, is recorded as the last hit
///    (`:1272 "%obj.lastDmg[amount] = %damage"`) and applied (`:1279 "%obj.applyDamage(%damage)"`);
/// 5. `ShapeBase::applyDamage` adds it to the level, clamps to `[0, maxDamage]` and disables a bot that reaches
///    `maxDamage` (`bin:0x4c2ec0`, `bin:0x4c29e0`, `bin:0x4a16e0`), then the client's `onDeath` runs (`:1282`).
///
/// # Errors
///
/// [`SimError`] when the bot, its client or its definition is not in the state or content.
#[expect(
    clippy::too_many_arguments,
    reason = "one cited script call: (obj, source, amount, type) plus the simulation context"
)]
pub fn apply_damage(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
    source_client: Option<u8>,
    amount: f64,
    damage_type: &str,
    kind: DamageKind,
) -> Result<(), SimError> {
    apply_damage_double(
        state,
        ctx,
        now,
        bot_id,
        source_client,
        false,
        amount,
        damage_type,
        kind,
    )
}

/// [`apply_damage`] for a source whose `Player` holds `DoubleDamage` (`script:base/server/player.cs:1245
/// "if (%player.getInventory(\"DoubleDamage\") > 0.0)"`, `:1246 "%damage *= 2.0"`): `double_damage` is that test,
/// made by the caller from the shooter's inventory ([`crate::field_items::has_double_damage`]). Only a source with
/// a `Player` and a `client` (a projectile) can have it; the booby trap's source is an `Item`, which has neither.
///
/// # Errors
///
/// [`SimError`] when the bot, its client or its definition is not in the state or content.
#[expect(
    clippy::too_many_arguments,
    reason = "one cited script call: (obj, source, amount, type) plus the simulation context and the source's inventory test"
)]
pub fn apply_damage_double(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
    source_client: Option<u8>,
    double_damage: bool,
    amount: f64,
    damage_type: &str,
    kind: DamageKind,
) -> Result<(), SimError> {
    let content = ctx.content;
    let target = bot(state, bot_id).ok_or(SimError::Dangling {
        kind: "bot",
        id: bot_id,
    })?;
    let max_damage = content
        .bots
        .get(&target.def_id)
        .ok_or_else(|| SimError::UnknownBot(target.def_id.clone()))?
        .max_damage;
    let armour = Armour {
        source_st_mod: source_client
            .map(|source| modifier(content, state, source, |attributes| attributes.st)),
        double_damage,
        target_ht_mod: modifier(content, state, target.client_id, |attributes| attributes.ht),
        shield: shield_reduction(content, state, target.client_id),
        decoy: target.decoy_source.is_some(),
    };
    let Some(amount) = armour_step(amount, target.life != Life::Alive, armour) else {
        return Ok(());
    };
    let health = Health {
        level: target.damage,
        state: if target.life == Life::Alive {
            DamageState::Enabled
        } else {
            DamageState::Disabled
        },
    };
    let outcome = model_apply_damage(health, amount, max_damage, false);
    let Some(target) = bot_mut(state, bot_id) else {
        return Ok(());
    };

    let state_damage_type = ctx.copy_text(damage_type);
    let event_damage_type = ctx.copy_text(damage_type);
    if let Some(old) = target.last_damage.take() {
        ctx.recycle_text(old.damage_type);
    }
    target.last_damage = Some(LastDamage {
        amount,
        source_client,
        damage_type: state_damage_type,
        kind,
    });
    let delta = outcome.health.level - target.damage;
    target.damage = outcome.health.level;
    if delta > 0.0 {
        crate::combat_feedback::queue_damage(target, ctx, now, delta)?;
    }
    // The engine disables the bot before it calls `onDamage`, which returns for a dead bot; a hit that leaves it enabled
    // and changed its level plays the impact animation (`player.cs:1294-1299 "if (%delta > 0.0)"`, `:1299
    // "%obj.playImpactAnimation()"`, `:1421-1424`).
    if !outcome.became_disabled && delta > 0.0 && target.life == Life::Alive {
        let _ = crate::action::play_impact(&mut target.action, &mut target.action_playback);
        crate::action::apply_moving(target);
    }
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::Damaged {
            bot_id,
            amount,
            damage_type: event_damage_type,
            damage_kind: kind,
        }),
    );
    if outcome.became_disabled {
        disable(state, ctx, now, bot_id)?;
        on_death(state, ctx, now, bot_id)?;
    }
    Ok(())
}

/// The engine's disabled state plus `Armor::onDisabled` (`script:base/server/player.cs:1361
/// "%obj.schedule(\"1000\", \"setDamageState\", \"Destroyed\")"`, `:1370 "%obj.setImageTrigger(\"0\",
/// \"0\")"`, `:1376 "%this.schedule(\"5000\", \"onRemove\", %obj)"`): the bot is dead, its trigger is off,
/// it is destroyed 1 s later and removed from its client 5 s later
/// (`respawn.destroyedAfterMs` and `respawn.removeAfterMs`).
///
/// # Errors
///
/// [`SimError::TimeOverflow`] when a deadline overflows.
pub fn disable(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
) -> Result<(), SimError> {
    let respawn = ctx.content.ruleset.respawn;
    let destroy_at = deadline(now, respawn.destroyed_after_ms)?;
    let remove_at = deadline(now, respawn.remove_after_ms)?;

    if let Some(bot) = bot_mut(state, bot_id) {
        bot.life = Life::Dead;
        bot.destroy_at_ms = Some(destroy_at);
        bot.remove_at_ms = Some(remove_at);
        bot.image.trigger_down = false;
        bot.image.charging = false;
    }
    trace::debug("sim.damage", now, "bot disabled", || {
        vec![("bot", Value::from(bot_id))]
    });
    Ok(())
}
