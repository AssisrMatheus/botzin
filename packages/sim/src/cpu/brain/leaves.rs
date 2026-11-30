//! The leaves the CPU's trees are made of: conditions read the blackboard and the draft, actions write the draft
//! (the plan, the shot, the search). Every function here is a leaf a [`Spec`](crate::cpu::bt::Spec) names.

use botzin_game_schema::state::{CpuPlan, CpuShot};

use super::Brain;
use crate::cpu::bt::Status;
use crate::cpu::executor::{overshoot_target, tuning};
use crate::cpu::search;

/// Ticks between decisions while the seat has nothing to do (off turn, after its shot).
pub const WAIT_TICKS: u32 = 8;

/// Ticks after which an aim or a charge that has not finished is decided again.
const STALL_TICKS: u32 = 300;

/// Heading and elevation error within which the bot counts as aimed, radians (a few `Move` lattice steps).
const AIMED: f32 = 5e-4;

/// The elevation of the fallback shot when the search found nothing, radians.
const FALLBACK_PITCH: f32 = 0.6;

/// The charge of the fallback shot.
const FALLBACK_POWER: f32 = 0.7;

/// `angle` wrapped into `(-pi, pi]`.
fn wrap(mut value: f32) -> f32 {
    use core::f32::consts::{PI, TAU};

    if !value.is_finite() {
        return 0.0;
    }
    while value > PI {
        value -= TAU;
    }
    while value <= -PI {
        value += TAU;
    }
    value
}

/// Condition: the seat owns the turn and may act.
pub fn is_my_turn(brain: &mut Brain<'_>) -> bool {
    brain.board.my_turn_active()
}

/// Condition: the seat released its shot this turn.
pub fn fired_this_turn(brain: &mut Brain<'_>) -> bool {
    brain.board.cpu.fired
}

/// Condition: the seat controls a living bot and an enemy is alive.
pub fn has_target(brain: &mut Brain<'_>) -> bool {
    brain.board.controlled_bot().is_some() && brain.board.nearest_enemy().is_some()
}

/// Condition: the controlled bot has a damaging weapon mounted.
pub fn has_weapon_ready(brain: &mut Brain<'_>) -> bool {
    brain.board.controlled_bot().is_some_and(|own| {
        own.mounted_slot
            .is_some_and(|slot| slot < 16 && own.damaging & (1 << slot) != 0)
    })
}

/// Condition: this turn's shot search traced every candidate.
pub fn search_done(brain: &mut Brain<'_>) -> bool {
    let search = brain.draft.search;

    search.total > 0 && search.next >= search.total
}

/// Condition: the seat settled on a shot this turn.
pub fn shot_settled(brain: &mut Brain<'_>) -> bool {
    brain.draft.shot.is_some()
}

/// Condition: the controlled bot faces the settled shot's heading and elevation.
pub fn aimed_at_shot(brain: &mut Brain<'_>) -> bool {
    let Some(shot) = brain.draft.shot else {
        return false;
    };
    let Some(own) = brain
        .board
        .controlled_bot()
        .and_then(|own| crate::access::bot(brain.board.state, own.view.id))
    else {
        return false;
    };

    wrap(shot.yaw - own.yaw).abs() <= AIMED && (shot.pitch - own.pitch).abs() <= AIMED
}

/// Condition: a settled shot, aimed, with its weapon mounted.
pub fn can_fire(brain: &mut Brain<'_>) -> bool {
    let Some(shot) = brain.draft.shot else {
        return false;
    };

    aimed_at_shot(brain)
        && brain
            .board
            .controlled_bot()
            .is_some_and(|own| own.mounted_slot == Some(shot.slot))
}

/// Action: wait [`WAIT_TICKS`] and decide again.
pub fn wait_for_turn(brain: &mut Brain<'_>) -> Status {
    let until_tick = brain.board.tick.saturating_add(WAIT_TICKS);

    brain.draft.plan = CpuPlan::Wait { until_tick };
    brain.draft.next_decision_tick = until_tick;
    Status::Success
}

/// Action: nothing to do; wait like [`wait_for_turn`].
pub fn nothing_to_do(brain: &mut Brain<'_>) -> Status {
    wait_for_turn(brain)
}

/// Action: equip the first tray slot holding a damaging weapon with ammunition.
pub fn equip_weapon(brain: &mut Brain<'_>) -> Status {
    let Some(own) = brain.board.controlled_bot() else {
        return Status::Failure;
    };
    if own.damaging == 0 {
        return Status::Failure;
    }
    let slot = u8::try_from(own.damaging.trailing_zeros()).unwrap_or(0);

    brain.draft.plan = CpuPlan::Equip { slot };
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(1);
    Status::Running
}

/// Action: start this turn's search at the nearest enemy with the mounted weapon, and think for the difficulty's
/// time. Fails when a search already started.
pub fn start_search(brain: &mut Brain<'_>) -> Status {
    if brain.draft.search.total > 0 {
        return Status::Failure;
    }
    let (Some(own), Some(target)) = (brain.board.controlled_bot(), brain.board.nearest_enemy())
    else {
        return Status::Failure;
    };
    let Some(slot) = own.mounted_slot else {
        return Status::Failure;
    };
    let tuning = tuning(brain.board.difficulty());
    let think = tuning.think_ticks + brain.up_to(tuning.think_jitter);
    let until_tick = brain.board.tick.saturating_add(think);

    brain.draft.search = search::start(target.id, slot, &tuning.grid);
    brain.draft.shot = None;
    brain.draft.plan = CpuPlan::Think { until_tick };
    brain.draft.next_decision_tick = until_tick.saturating_add(STALL_TICKS);
    Status::Running
}

/// Action: keep thinking while the search runs.
pub fn think(brain: &mut Brain<'_>) -> Status {
    if brain.draft.search.total == 0 {
        return Status::Failure;
    }
    if !matches!(brain.draft.plan, CpuPlan::Think { .. }) {
        brain.draft.plan = CpuPlan::Think {
            until_tick: brain.board.tick.saturating_add(1),
        };
    }
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
    Status::Running
}

/// Action: settle on the search's best shot with the difficulty's aim and charge error (three draws), or on a
/// plain lob at the target when the search found nothing, then aim at it.
pub fn settle_shot(brain: &mut Brain<'_>) -> Status {
    let search = brain.draft.search;

    if search.total == 0 || search.next < search.total {
        return Status::Failure;
    }
    let best = search.best.or_else(|| {
        let own = brain.board.controlled_bot()?;
        let target = crate::access::bot(brain.board.state, search.target_bot)?;

        Some(CpuShot {
            target_bot: target.id,
            slot: search.slot,
            yaw: search::heading_to(own.view.position, target.position),
            pitch: FALLBACK_PITCH,
            power: FALLBACK_POWER,
            score: f32::MIN,
            impact: target.position,
        })
    });
    let Some(best) = best else {
        return Status::Failure;
    };
    let tuning = tuning(brain.board.difficulty());
    let yaw_error = brain.signed() * tuning.aim_error;
    let pitch_error = brain.signed() * tuning.aim_error;
    let power_error = brain.signed() * tuning.power_error;
    let (min_look, max_look) = look_limits(brain);

    brain.draft.shot = Some(CpuShot {
        yaw: best.yaw + yaw_error,
        pitch: (best.pitch + pitch_error).clamp(min_look, max_look),
        power: (best.power + power_error).clamp(0.05, 1.0),
        ..best
    });
    aim_at_shot(brain)
}

/// The controlled bot's elevation limits (`minLookAngle`, `maxLookAngle`).
fn look_limits(brain: &mut Brain<'_>) -> (f32, f32) {
    brain
        .board
        .controlled_bot()
        .and_then(|own| crate::access::bot(brain.board.state, own.view.id))
        .and_then(|own| brain.board.content.bots.get(&own.def_id))
        .map_or((-1.4, 1.4), |def| {
            (def.armor.min_look_angle, def.armor.max_look_angle)
        })
}

/// Action: turn towards the settled shot (past it on a large turn, by the difficulty's overshoot).
pub fn aim_at_shot(brain: &mut Brain<'_>) -> Status {
    let Some(shot) = brain.draft.shot else {
        return Status::Failure;
    };
    let Some(own) = brain
        .board
        .controlled_bot()
        .and_then(|own| crate::access::bot(brain.board.state, own.view.id))
    else {
        return Status::Failure;
    };
    let tuning = tuning(brain.board.difficulty());

    brain.draft.plan = CpuPlan::Aim {
        yaw: overshoot_target(own.yaw, shot.yaw, &tuning),
        pitch: shot.pitch,
    };
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
    Status::Running
}

/// Action: hold the trigger to the settled shot's charge and release.
pub fn charge_shot(brain: &mut Brain<'_>) -> Status {
    let Some(shot) = brain.draft.shot else {
        return Status::Failure;
    };

    brain.draft.plan = CpuPlan::Charge { power: shot.power };
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
    Status::Running
}
