//! How long each plan step takes, in ticks, estimated from the values the simulation itself uses (owner, 2026-11-30;
//! spec "Turn time"): the search budget for thinking, the bot's forward speed and `DXMod` for walking, the image's
//! `activate` time for equipping, the executor's own turn law for aiming, and the image's power rate for charging.
//! The behaviours that weigh these against the clock are the trees' (T-521).

use botzin_game_schema::content::{ContentPack, WeaponDef};
use botzin_game_schema::state::{BotState, CpuPlan, CpuState, MatchState};

use super::executor::{Tuning, tuning, turn_step};

/// The most ticks [`turn_ticks`] follows a turn for (a turn that never settles counts as this long).
const MAX_TURN_TICKS: u32 = 2000;

/// Ticks of thinking left for a search with `remaining` candidates at the tuning's traces per tick, and at least
/// until `until_tick` from `now`.
#[must_use]
pub fn think_ticks(remaining: u16, tuning: &Tuning, now: u32, until_tick: u32) -> u32 {
    let per_tick = tuning.traces_per_tick.max(1);

    u32::from(remaining)
        .div_ceil(per_tick)
        .max(until_tick.saturating_sub(now))
}

/// The forward speed of `found` in units per tick: `maxForwardSpeed × DXMod × TickSec`, the move `player_physics`
/// gives a full forward axis (`axis_speed`, `bin:0x4acb0e`).
#[must_use]
pub fn walk_speed(content: &ContentPack, state: &MatchState, found: &BotState) -> f32 {
    let forward = content
        .bots
        .get(&found.def_id)
        .map_or(0.0, |def| def.armor.max_forward_speed);
    let speed_mod = crate::damage::speed_modifier(content, state, found.client_id);
    let tick_seconds = f64::from(content.ruleset.tick_ms) / 1000.0;

    crate::collide::store(f64::from(forward) * speed_mod * tick_seconds)
}

/// Ticks to walk `distance` at `speed` units per tick (`u32::MAX` when the bot cannot walk).
#[must_use]
pub fn walk_ticks(distance: f32, speed: f32) -> u32 {
    if distance <= 0.0 {
        return 0;
    }
    if speed <= 0.0 || !speed.is_finite() || !distance.is_finite() {
        return u32::MAX;
    }
    let ticks = (distance / speed).ceil();

    if ticks >= 4.0e9 {
        u32::MAX
    } else {
        // The quotient is positive, finite and below `u32::MAX` here.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a positive whole number below 4e9"
        )]
        let whole = ticks as u32;

        whole
    }
}

/// Ticks to equip `weapon`: the `equip_slot` tick, then the image's `activate` time before it is ready to charge.
#[must_use]
pub fn equip_ticks(weapon: &WeaponDef, tick_ms: u32) -> u32 {
    1 + weapon.image.activate_ms.div_ceil(tick_ms.max(1))
}

/// Ticks to turn from `(yaw, pitch)` to `(to_yaw, to_pitch)` under the executor's turn law (`turn_step`): heading and
/// elevation turn together, so the longer of the two.
#[must_use]
pub fn turn_ticks(from: (f32, f32), to: (f32, f32), tuning: &Tuning) -> u32 {
    let mut longest = 0;

    for (start, target, wraps) in [(from.0, to.0, true), (from.1, to.1, false)] {
        let mut angle = start;
        let mut ticks = 0;

        while ticks < MAX_TURN_TICKS {
            let error = if wraps {
                super::executor::wrap(target - angle)
            } else {
                target - angle
            };
            let step = turn_step(error, tuning);

            if crate::input_legality::angle(step) == 0.0 {
                break;
            }
            angle += crate::input_legality::angle(step);
            ticks += 1;
        }
        longest = longest.max(ticks);
    }
    longest
}

/// Ticks of holding the trigger until the charge reaches `power` at the image's `powerRate` (per second), plus the
/// release tick.
#[must_use]
pub fn charge_ticks(power: f32, weapon: &WeaponDef, tick_ms: u32) -> u32 {
    let per_tick =
        weapon.image.power_rate * (f32::from(u16::try_from(tick_ms).unwrap_or(u16::MAX)) / 1000.0);

    walk_ticks(power.clamp(0.0, 1.0), per_tick).saturating_add(1)
}

/// The charge one tick of holding adds: `powerRate × TickSec` (`image::update`, `bin:0x4d51f0`).
#[must_use]
pub fn charge_step(weapon: &WeaponDef, tick_ms: u32) -> f32 {
    weapon.image.power_rate * (f32::from(u16::try_from(tick_ms).unwrap_or(u16::MAX)) / 1000.0)
}

/// The charge a release actually fires nearest to `power`: the image adds one step per tick held, the release tick
/// included (`image::update` adds the step before the trigger-up transition copies the charge), so a shot fires at a
/// whole number of steps, at least one.
#[must_use]
pub fn charge_lattice(power: f32, weapon: &WeaponDef, tick_ms: u32) -> f32 {
    let step = charge_step(weapon, tick_ms);

    if step <= 0.0 {
        return 1.0;
    }
    let steps = (power.clamp(0.0, 1.0) / step).round().max(1.0);

    (steps * step).min(1.0)
}

/// The estimated ticks `plan` takes for seat `cpu` from tick `now`, from the seat's controlled bot (0 when it has
/// none and the step needs one).
// spec: docs/specs/game/cpu-players.md#turn-time
#[must_use]
pub fn plan_ticks(
    content: &ContentPack,
    state: &MatchState,
    cpu: &CpuState,
    plan: CpuPlan,
    now: u32,
) -> u32 {
    let tuning = tuning(cpu.difficulty);
    let tick_ms = content.ruleset.tick_ms;
    let controlled = crate::players::controlled_bot(state, cpu.client_id)
        .and_then(|id| crate::access::bot(state, id));
    let mounted = controlled
        .and_then(|found| found.mounted_weapon.as_deref())
        .and_then(|key| content.weapons.get(key));

    match plan {
        CpuPlan::Idle => 0,
        CpuPlan::Wait { until_tick } => until_tick.saturating_sub(now),
        CpuPlan::Think { until_tick } => think_ticks(
            cpu.search.total.saturating_sub(cpu.search.next),
            &tuning,
            now,
            until_tick,
        ),
        CpuPlan::Walk { to, deadline_tick } => controlled.map_or(0, |found| {
            let distance =
                crate::dmath::hypotf(to[0] - found.position[0], to[1] - found.position[1]);

            walk_ticks(distance, walk_speed(content, state, found))
                .min(deadline_tick.saturating_sub(now))
        }),
        CpuPlan::SwitchBot | CpuPlan::Gesture { .. } => 1,
        CpuPlan::Equip { slot } => controlled
            .and_then(|found| crate::tray::weapon_slots(content, found).nth(usize::from(slot)))
            .and_then(|key| content.weapons.get(key))
            .map_or(1, |weapon| equip_ticks(weapon, tick_ms)),
        CpuPlan::Aim { yaw, pitch } => controlled.map_or(0, |found| {
            turn_ticks((found.yaw, found.pitch), (yaw, pitch), &tuning)
        }),
        CpuPlan::Charge { power } => {
            mounted.map_or(0, |weapon| charge_ticks(power, weapon, tick_ms))
        }
    }
}
