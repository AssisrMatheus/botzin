//! The world-space messages of `Armor::onDamage`, `Player::calcDamage` and field item pickups (T-343).

use botzin_game_schema::common::SimMs;
use botzin_game_schema::snapshot::{CombatFeedback, GameEvent};
use botzin_game_schema::state::{BotState, DamageDisplay};

use crate::error::SimError;
use crate::events::TickEventKind;
use crate::tick::Ctx;
use crate::turn::deadline;

/// The delay restarted by every positive damage callback (`script:base/server/player.cs:1301-1303`).
const DAMAGE_DELAY_MS: u32 = 500;

/// The engine passes `onDamage` a `%f` string (six fractional places, `bin:0x4c29e0`).
fn script_delta(delta: f32) -> f64 {
    (f64::from(delta) * 1_000_000.0).round_ties_even() / 1_000_000.0
}

/// Accumulates the actual health loss, including a fatal delta before the engine disables the bot.
// spec: docs/research/damage-counters.md#the-server-command
pub(crate) fn queue_damage(
    bot: &mut BotState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    delta: f32,
) -> Result<(), SimError> {
    let parsed = script_delta(delta);
    if parsed > 0.0 {
        bot.damage_display = Some(DamageDisplay {
            due_ms: deadline(now, DAMAGE_DELAY_MS)?,
            accumulated: bot
                .damage_display
                .map_or(0.0, |display| display.accumulated)
                + parsed,
        });
    } else {
        repair(bot, ctx, now, delta);
    }
    Ok(())
}

/// Formats the floored magnitude at emit time (`player.cs:1318-1322`).
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "floor and abs give the nonnegative whole magnitude of a health delta"
)]
fn display_health(bot: &BotState, ctx: &mut Ctx<'_>, now: SimMs, signed: f64) {
    let delta = signed.floor();
    let feedback = if delta > 0.0 {
        CombatFeedback::Damage
    } else {
        CombatFeedback::Heal
    };

    emit(bot, ctx, now, feedback, delta.abs() as u32);
}

/// Sends the delayed command at the bot's current transform.
pub(crate) fn flush(bot: &mut BotState, ctx: &mut Ctx<'_>, now: SimMs) {
    if let Some(display) = bot.damage_display.take() {
        display_health(bot, ctx, now, display.accumulated);
    }
}

/// A repair replaces the accumulated amount and displays immediately. The scheduled callback still runs.
pub(crate) fn repair(bot: &mut BotState, ctx: &mut Ctx<'_>, now: SimMs, delta: f32) {
    if let Some(display) = &mut bot.damage_display {
        display.accumulated = 0.0;
    }
    display_health(bot, ctx, now, script_delta(delta));
}

/// Sends a display at the bot's fixed world position, as in the original's `PushDisplay` command.
pub(crate) fn emit(
    bot: &BotState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    feedback: CombatFeedback,
    amount: u32,
) {
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::CombatFeedback {
            bot_id: bot.id,
            position: bot.position,
            feedback,
            amount,
        }),
    );
}
