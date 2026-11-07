//! Liquids that hurt: lava (`Armor::onEnterLiquid`, `ShapeBase::setDamageDt`; T-144 row 24).
//!
//! `Player::updateMove` calls `onEnterLiquid` once when the box's water coverage leaves 0 and `onLeaveLiquid` once
//! when it returns to 0 (stock `vendor/tge14/$HWNDPARENT/engine/game/player.cc:1661`..`:1667`; `HYPOTHESIS` that
//! Botzin's `bin` matches stock: its liquid names `Water OceanWater RiverWater StagnantWater Lava HotLava CrustyLava
//! Quicksand` are the stock table, strings at `bin:` file order 20043..20050, `work/unpacked/botzin.patch.exe`). The
//! script maps the numeric type: 0 to 3 and 7 do nothing, 4 to 6 start `setDamageDt(200, "Lava")`
//! (`script:base/server/player.cs:1388 "%obj.setDamageDt($DamageLava, \"Lava\")"`), which damages now and again every
//! 50 ms until the bot is `Dead` (`script:base/server/shapeBase.cs:36 "setDamageDt"`), and `onLeaveLiquid` cancels it
//! (`script:base/server/shapeBase.cs:41 "function ShapeBase::clearDamageDt"`).
//!
//! `Acid` is not a liquid type of the engine's table, so the `Acid` test of `isPointValid`
//! (`script:base/server/game.cs:596`) never matches and no liquid but the lava types hurts. Only `world_4` has lava
//! (`script:base/data/missions/world_4.mis:523 "liquidType = \"Lava\""`), which the MVP content does not carry.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::state::{DamageKind, Life, MatchState};

use crate::access::{bot, bot_mut};
use crate::damage::apply_damage;
use crate::error::SimError;
use crate::tick::Ctx;
use crate::turn::deadline;

/// `$DamageLava`, `$DamageHotLava`, `$DamageCrustyLava` (`script:base/server/player.cs:108 "$DamageLava = 200"`).
pub const LAVA_DAMAGE: f64 = 200.0;

/// The `schedule("50", "setDamageDt", ...)` period (`script:base/server/shapeBase.cs:36`).
pub const DAMAGE_DT_MS: u32 = 50;

/// Whether the liquid type name is one of the three lava types (numeric types 4, 5 and 6 of
/// `Armor::onEnterLiquid`).
#[must_use]
pub fn is_lava(liquid_type: &str) -> bool {
    matches!(liquid_type, "Lava" | "HotLava" | "CrustyLava")
}

/// `ShapeBase::setDamageDt` for lava: damages a bot that is not `Dead` and schedules the next call.
fn set_damage_dt(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
) -> Result<(), SimError> {
    if let Some(bot) = bot_mut(state, bot_id) {
        bot.liquid_damage_at_ms = None;
    }
    if bot(state, bot_id).is_none_or(|target| target.life != Life::Alive) {
        return Ok(());
    }
    apply_damage(
        state,
        ctx,
        now,
        bot_id,
        None,
        LAVA_DAMAGE,
        "Lava",
        DamageKind::Environment,
    )?;
    let next = deadline(now, DAMAGE_DT_MS)?;

    if let Some(bot) = bot_mut(state, bot_id) {
        bot.liquid_damage_at_ms = Some(next);
    }
    Ok(())
}

/// The scheduled `setDamageDt` call of `bot_id` (`Due::LiquidDamage`).
///
/// # Errors
///
/// [`SimError`] from the damage rules.
pub fn damage_dt(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
) -> Result<(), SimError> {
    set_damage_dt(state, ctx, now, bot_id)
}

/// The enter and leave callbacks of one `updateMove`: `liquid` is the type of the water block the bot's box is in
/// with a coverage other than 0, if any.
///
/// # Errors
///
/// [`SimError`] from the damage rules.
pub fn update_liquid(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
    liquid: Option<&str>,
) -> Result<(), SimError> {
    let Some(in_liquid) = bot(state, bot_id).map(|target| target.in_liquid) else {
        return Ok(());
    };

    match (in_liquid, liquid) {
        (false, Some(kind)) => {
            if let Some(target) = bot_mut(state, bot_id) {
                target.in_liquid = true;
            }
            if is_lava(kind) {
                set_damage_dt(state, ctx, now, bot_id)?;
            }
        }
        (true, None) => {
            if let Some(target) = bot_mut(state, bot_id) {
                target.in_liquid = false;
                target.liquid_damage_at_ms = None;
            }
        }
        _ => {}
    }
    Ok(())
}
