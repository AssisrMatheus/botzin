//! Debug commands (T-183, INV-LEVERS-001): `DebugCommand` of the schema applied to a local match's state. Dev and debug only
//! (the shell's console commands are the only sender and a production build has none); not a rule of the original.
//! Each command goes through the rule code that the original's own path uses, so the same events fire.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::input::DebugCommand;
use botzin_game_schema::state::{DamageKind, FieldItemState, Life, MatchState};

use crate::access::{alloc_entity_id, bot_mut};
use crate::damage::apply_damage;
use crate::error::SimError;
use crate::tick::Ctx;

/// The damage a `Kill` deals: far above any `maxDamage`.
const KILL_DAMAGE: f64 = 1_000_000.0;

/// Applies `command` at `now`.
///
/// # Errors
///
/// [`SimError::Dangling`] for a bot that does not exist, [`SimError::Unsupported`] for an item key the content lacks.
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
        DebugCommand::Kill { bot_id, destroy } => {
            let alive = bot_mut(state, *bot_id)
                .ok_or(SimError::Dangling {
                    kind: "debug kill",
                    id: *bot_id,
                })?
                .life
                == Life::Alive;

            if alive {
                apply_damage(
                    state,
                    ctx,
                    now,
                    *bot_id,
                    None,
                    KILL_DAMAGE,
                    "Debug",
                    DamageKind::Environment,
                )?;
            }
            if *destroy
                && let Some(bot) = bot_mut(state, *bot_id)
                && bot.life == Life::Dead
            {
                bot.destroy_at_ms = Some(now);
            }
            Ok(())
        }
    }
}
