//! The executor: turns a CPU seat's plan into one [`ClientInput`] per tick (ADR 0061, Decision 4). It is the only
//! writer of the seat's input and reports progress in the seat's [`CpuState`] (a finished plan becomes `Idle`).
//!
//! It acts only as a keyboard would: axes, heading and elevation deltas on the `Move` lattice, the trigger, and one
//! `equip_slot` command. The turn rate is bounded per tick and eases into the target.

use core::f32::consts::{PI, TAU};

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::ClientInput;
use botzin_game_schema::state::{
    CpuPlan, CpuSearchPhase, CpuState, CpuWatch, ImageStateName, MatchState,
};

use crate::access::bot;
use crate::input_legality::angle;
use crate::world::WorldQuery;

pub use super::tuning::{Tuning, tuning};

/// A neutral input for `client_id`.
#[must_use]
pub const fn neutral(client_id: u8) -> ClientInput {
    ClientInput {
        client_id,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire: false,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    }
}

/// `angle` wrapped into `(-pi, pi]`.
pub(crate) fn wrap(mut value: f32) -> f32 {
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

/// One tick's turn towards an error: eased, bounded by `rate`, then quantised to the `Move` lattice.
pub(crate) fn turn_step(error: f32, tuning: &Tuning) -> f32 {
    let eased = (error * tuning.ease).abs().max(tuning.turn_rate * 0.25);
    let step = error.clamp(-eased.min(tuning.turn_rate), eased.min(tuning.turn_rate));

    angle(step)
}

/// Steers the current walk to its next waypoint and brakes when the projected step loses support.
fn walk_input(
    tuning: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    tick: u32,
    input: &mut ClientInput,
) {
    let CpuPlan::Walk { to, deadline_tick } = cpu.plan else {
        return;
    };
    let Some(own) =
        crate::players::controlled_bot(state, cpu.client_id).and_then(|id| bot(state, id))
    else {
        cpu.plan = CpuPlan::Idle;
        return;
    };
    let Some(ground) = super::navigation::Ground::new(content, state, world, own) else {
        cpu.plan = CpuPlan::Idle;
        return;
    };
    let mut waypoint = [to[0], to[1], own.position[2]];
    if tick >= deadline_tick {
        cpu.plan = CpuPlan::Idle;
        return;
    }
    if super::search::flat_distance(own.position, waypoint) < 1.0 {
        let destination = cpu.tactics.course.map(|course| course.pick.goal.point);
        let next = destination
            .filter(|goal| super::search::flat_distance(waypoint, *goal) >= 1.0)
            .and_then(|goal| ground.route(own.position, goal));
        let Some((next, _)) = next else {
            cpu.plan = CpuPlan::Idle;
            return;
        };
        waypoint = next;
        cpu.plan = CpuPlan::Walk {
            to: [next[0], next[1]],
            deadline_tick,
        };
    }
    let error = wrap(super::search::heading_to(own.position, waypoint) - own.yaw);
    input.yaw = -turn_step(error, tuning);
    if error.abs() < 0.5 {
        let [dx, dy] = super::search::direction(own.yaw - input.yaw);
        let dt = crate::collide::store(f64::from(content.ruleset.tick_ms) / 1000.0);
        let ahead = super::plan::walk_speed(content, state, own) + 1.0;
        let probe = [
            own.position[0] + own.velocity[0] * dt + dx * ahead,
            own.position[1] + own.velocity[1] * dt + dy * ahead,
            own.position[2],
        ];
        if ground.segment(own.position, probe).is_some() {
            input.axes[1] = 1.0;
        } else {
            cpu.plan = CpuPlan::Idle;
        }
    }
}

/// The input of seat `cpu` for `tick`, advancing its plan. Runs the shot search on think ticks.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
pub(crate) fn execute(
    tuning: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    tick: u32,
) -> ClientInput {
    let mut input = neutral(cpu.client_id);
    let controlled =
        crate::players::controlled_bot(state, cpu.client_id).and_then(|id| bot(state, id));

    match cpu.plan {
        CpuPlan::Idle => {}
        CpuPlan::Wait { until_tick } => {
            if tick >= until_tick {
                cpu.plan = CpuPlan::Idle;
            }
        }
        CpuPlan::Think { until_tick } => {
            let _traced = super::search::step(
                tuning,
                content,
                state,
                world,
                cpu,
                tick,
                tuning.traces_per_tick,
            );
            let searching = matches!(
                cpu.search.phase,
                CpuSearchPhase::Table | CpuSearchPhase::Goals
            );

            if tick >= until_tick && !searching {
                cpu.plan = CpuPlan::Idle;
            }
        }
        CpuPlan::Walk { .. } => walk_input(tuning, content, state, world, cpu, tick, &mut input),
        CpuPlan::SwitchBot => {
            input.equip_slot = Some(crate::players::TAB_PLAYERS_SLOT);
            cpu.plan = CpuPlan::Idle;
        }
        CpuPlan::Equip { slot } => {
            input.equip_slot = Some(slot);
            cpu.plan = CpuPlan::Idle;
        }
        CpuPlan::Gesture { number } => {
            input.equip_slot = Some(crate::players::GESTURE_SLOT_BASE.saturating_add(number));
            cpu.plan = CpuPlan::Idle;
        }
        CpuPlan::Aim { yaw, pitch } => {
            let Some(own) = controlled else {
                cpu.plan = CpuPlan::Idle;
                return input;
            };

            // Both stored angles turn by minus the `Move` deltas (`player_physics::look`).
            input.yaw = -turn_step(wrap(yaw - own.yaw), tuning);
            input.pitch = -turn_step(pitch - own.pitch, tuning);
            // The movement decodes the deltas once more (`player_move::move_of`); when that leaves nothing to turn,
            // the bot is as close as the lattice allows.
            if angle(input.yaw) == 0.0 && angle(input.pitch) == 0.0 {
                cpu.plan = CpuPlan::Idle;
            }
        }
        CpuPlan::Charge { power } => {
            let Some(own) = controlled else {
                cpu.plan = CpuPlan::Idle;
                return input;
            };
            // The release tick adds one more step before the charge is copied ([`super::plan::charge_lattice`]):
            // release when that step lands nearest the wanted charge.
            let step = own
                .mounted_weapon
                .as_deref()
                .and_then(|key| content.weapons.get(key))
                .map_or(0.0, |weapon| {
                    super::plan::charge_step(weapon, content.ruleset.tick_ms)
                });

            match own.image.state {
                ImageStateName::Power
                    if own.image.power + step * 1.5 >= power || own.image.power >= 1.0 =>
                {
                    // The release: `Power -> StartFire` on a trigger up.
                    released(content, state, cpu, own);
                }
                ImageStateName::Preactivate
                | ImageStateName::Activate
                | ImageStateName::Ready
                | ImageStateName::Power
                | ImageStateName::Moving => input.fire = true,
                // An uncharged image goes from `Ready` to the fire states while the trigger is held: that was the
                // release.
                ImageStateName::StartFire | ImageStateName::Fire => {
                    released(content, state, cpu, own);
                }
                ImageStateName::Reload | ImageStateName::NoAmmo | ImageStateName::DryFire => {
                    cpu.plan = CpuPlan::Idle;
                }
            }
        }
    }
    input
}

/// Records a release of the mounted weapon: the plan is done; a weapon that ends the turn marks the turn fired, a
/// wall marks it walled; a shot at a bot is watched to learn its miss.
fn released(
    content: &ContentPack,
    state: &MatchState,
    cpu: &mut CpuState,
    own: &botzin_game_schema::state::BotState,
) {
    let weapon = own
        .mounted_weapon
        .as_deref()
        .and_then(|key| content.weapons.get(key));
    let role = weapon.map(super::roles::classify);

    cpu.plan = CpuPlan::Idle;
    if role.is_some_and(|found| found.keeps_turn) {
        if role.is_some_and(|found| found.role == super::roles::Role::Wall) {
            cpu.tactics.walled = true;
        }
    } else {
        cpu.fired = true;
    }
    cpu.watch = cpu
        .shot
        .filter(|shot| shot.target_bot != 0)
        .and_then(|shot| {
            bot(state, shot.target_bot).map(|target| CpuWatch {
                projectile: None,
                target: shot.impact,
                last: target.position,
                target_bot: target.id,
                origin: own.position,
            })
        });
}

/// The overshoot target of a turn from `from` to `to`: a large turn aims `overshoot` of it past the target, a small
/// one aims at it.
#[must_use]
pub fn overshoot_target(from: f32, to: f32, tuning: &Tuning) -> f32 {
    let error = wrap(to - from);

    if error.abs() > 0.2 {
        to + error * tuning.overshoot
    } else {
        to
    }
}
