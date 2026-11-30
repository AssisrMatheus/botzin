//! The executor: turns a CPU seat's plan into one [`ClientInput`] per tick (ADR 0061, Decision 4). It is the only
//! writer of the seat's input and reports progress in the seat's [`CpuState`] (a finished plan becomes `Idle`).
//!
//! It acts only as a keyboard would: axes, heading and elevation deltas on the `Move` lattice, the trigger, and one
//! `equip_slot` command. The turn rate is bounded per tick and eases into the target.

use core::f32::consts::{PI, TAU};

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::ClientInput;
use botzin_game_schema::state::{
    CpuDifficulty, CpuPlan, CpuState, CpuWatch, ImageStateName, MatchState,
};

use crate::access::bot;
use crate::input_legality::angle;
use crate::world::WorldQuery;

use super::search::Grid;

/// What a difficulty changes in the executor and the search. Lever-tunable values (spec, "Difficulties"), written
/// back here.
// spec: docs/specs/game/cpu-players.md#difficulties
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tuning {
    /// The largest heading or elevation change per tick, radians.
    pub turn_rate: f32,
    /// The fraction of the remaining error turned per tick before the rate bound (ease-in).
    pub ease: f32,
    /// The fraction of a large turn aimed past the target before correcting (overshoot).
    pub overshoot: f32,
    /// Ticks of thinking before the first shot of a turn.
    pub think_ticks: u32,
    /// Extra thinking ticks drawn uniformly in `0..=think_jitter`.
    pub think_jitter: u32,
    /// Trajectory traces per think tick.
    pub traces_per_tick: u32,
    /// Largest heading and elevation error of a settled shot, radians.
    pub aim_error: f32,
    /// Largest charge error of a settled shot.
    pub power_error: f32,
    /// The shot search's grid.
    pub grid: Grid,
}

/// The tuning of `difficulty`.
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub const fn tuning(difficulty: CpuDifficulty) -> Tuning {
    match difficulty {
        CpuDifficulty::Novice => Tuning {
            turn_rate: 0.04,
            ease: 0.25,
            overshoot: 0.15,
            think_ticks: 60,
            think_jitter: 60,
            traces_per_tick: 4,
            aim_error: 0.06,
            power_error: 0.08,
            grid: Grid {
                yaw_steps: 1,
                yaw_span: 0.0,
                pitch_steps: 5,
                pitch_min: 0.25,
                pitch_max: 1.05,
                power_steps: 6,
                power_min: 0.35,
            },
        },
        CpuDifficulty::Advanced => Tuning {
            turn_rate: 0.06,
            ease: 0.35,
            overshoot: 0.08,
            think_ticks: 35,
            think_jitter: 30,
            traces_per_tick: 6,
            aim_error: 0.025,
            power_error: 0.035,
            grid: Grid {
                yaw_steps: 3,
                yaw_span: 0.12,
                pitch_steps: 7,
                pitch_min: 0.2,
                pitch_max: 1.1,
                power_steps: 7,
                power_min: 0.3,
            },
        },
        CpuDifficulty::Pro => Tuning {
            turn_rate: 0.09,
            ease: 0.5,
            overshoot: 0.0,
            think_ticks: 20,
            think_jitter: 10,
            traces_per_tick: 10,
            aim_error: 0.008,
            power_error: 0.012,
            grid: Grid {
                yaw_steps: 3,
                yaw_span: 0.08,
                pitch_steps: 9,
                pitch_min: 0.15,
                pitch_max: 1.15,
                power_steps: 8,
                power_min: 0.25,
            },
        },
    }
}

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

/// The input of seat `cpu` for `tick`, advancing its plan. Runs the shot search on think ticks.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
pub(crate) fn execute(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    tick: u32,
) -> ClientInput {
    let tuning = tuning(cpu.difficulty);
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
                content,
                state,
                world,
                cpu,
                &tuning.grid,
                tuning.traces_per_tick,
            );
            if tick >= until_tick && cpu.search.next >= cpu.search.total {
                cpu.plan = CpuPlan::Idle;
            }
        }
        CpuPlan::Walk { to, deadline_tick } => {
            let Some(own) = controlled else {
                cpu.plan = CpuPlan::Idle;
                return input;
            };
            let dx = to[0] - own.position[0];
            let dy = to[1] - own.position[1];

            if tick >= deadline_tick || crate::dmath::hypotf(dx, dy) < 1.0 {
                cpu.plan = CpuPlan::Idle;
            } else {
                let error = wrap(crate::dmath::atan2f(-dx, dy) - own.yaw);

                // The stored heading turns by minus the `Move` yaw (`player_physics::look`).
                input.yaw = -turn_step(error, &tuning);
                input.axes[1] = if error.abs() < 0.5 { 1.0 } else { 0.0 };
            }
        }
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
            let yaw_step = turn_step(wrap(yaw - own.yaw), &tuning);
            let pitch_step = turn_step(pitch - own.pitch, &tuning);

            // Both stored angles turn by minus the `Move` deltas (`player_physics::look`).
            input.yaw = -yaw_step;
            input.pitch = -pitch_step;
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
            match own.image.state {
                ImageStateName::Power if own.image.power >= power => {
                    // The release: `Power -> StartFire` on a trigger up.
                    cpu.plan = CpuPlan::Idle;
                    cpu.fired = true;
                    cpu.watch = cpu.shot.and_then(|shot| {
                        bot(state, shot.target_bot).map(|target| CpuWatch {
                            projectile: None,
                            target: target.position,
                            last: target.position,
                        })
                    });
                }
                ImageStateName::Preactivate
                | ImageStateName::Activate
                | ImageStateName::Ready
                | ImageStateName::Power
                | ImageStateName::Moving => input.fire = true,
                ImageStateName::StartFire
                | ImageStateName::Fire
                | ImageStateName::Reload
                | ImageStateName::NoAmmo
                | ImageStateName::DryFire => cpu.plan = CpuPlan::Idle,
            }
        }
    }
    input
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
