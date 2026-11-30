//! The shot search: a grid of candidate shots (heading offset, elevation, charge) at one target with one weapon,
//! traced with [`crate::trajectory::predict_shot`] a few per tick on the seat's think ticks (ADR 0061, Decision 6).
//! The best candidate so far is kept in the seat's [`CpuSearch`], so a snapshot or a rollback carries the search.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{CpuDifficulty, CpuSearch, CpuShot, CpuState, MatchState};

use crate::access::{bot, client};
use crate::trajectory::{ShotPrediction, ShotQuery, predict_shot};
use crate::world::WorldQuery;

/// The candidate grid of a search.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    /// Heading offsets around the direction to the target (odd counts centre on it).
    pub yaw_steps: u16,
    /// The span of the heading offsets, radians (from `-span / 2` to `+span / 2`).
    pub yaw_span: f32,
    /// Elevations.
    pub pitch_steps: u16,
    /// The lowest elevation, radians.
    pub pitch_min: f32,
    /// The highest elevation, radians.
    pub pitch_max: f32,
    /// Charges.
    pub power_steps: u16,
    /// The lowest charge (the highest is 1).
    pub power_min: f32,
}

impl Grid {
    /// Candidates in the grid.
    #[must_use]
    pub fn total(&self) -> u16 {
        self.yaw_steps
            .max(1)
            .saturating_mul(self.pitch_steps.max(1))
            .saturating_mul(self.power_steps.max(1))
    }

    /// Candidate `index`: `(heading offset, elevation, charge)`. The charge varies fastest, then the elevation, then
    /// the heading.
    #[must_use]
    pub fn candidate(&self, index: u16) -> (f32, f32, f32) {
        let powers = self.power_steps.max(1);
        let pitches = self.pitch_steps.max(1);
        let power_index = index % powers;
        let pitch_index = index / powers % pitches;
        let yaw_index = index / powers / pitches;
        let fraction = |at: u16, steps: u16| {
            if steps <= 1 {
                0.5
            } else {
                f32::from(at) / f32::from(steps - 1)
            }
        };
        let yaw = (fraction(yaw_index, self.yaw_steps.max(1)) - 0.5) * self.yaw_span;
        let pitch =
            self.pitch_min + (self.pitch_max - self.pitch_min) * fraction(pitch_index, pitches);
        let power = if powers <= 1 {
            1.0
        } else {
            self.power_min + (1.0 - self.power_min) * fraction(power_index, powers)
        };

        (yaw, pitch, power)
    }
}

/// The heading that faces from `from` towards `to` (`flight::aim_vector`: yaw 0 faces +Y, counter-clockwise).
#[must_use]
pub fn heading_to(from: Vec3, to: Vec3) -> f32 {
    crate::dmath::atan2f(-(to[0] - from[0]), to[1] - from[1])
}

/// The elevation that faces from `from` towards `to` (up positive).
#[must_use]
pub fn elevation_to(from: Vec3, to: Vec3) -> f32 {
    let horizontal = crate::dmath::hypotf(to[0] - from[0], to[1] - from[1]);

    crate::dmath::atan2f(to[2] - from[2], horizontal)
}

/// A fresh search for `target_bot` with the weapon of tray `slot`.
#[must_use]
pub fn start(target_bot: u32, slot: u8, grid: &Grid) -> CpuSearch {
    CpuSearch {
        target_bot,
        slot,
        next: 0,
        total: grid.total(),
        best: None,
    }
}

/// Weight of damage dealt to the seat's own team against damage dealt to enemies.
const FRIENDLY_WEIGHT: f32 = 1.5;
/// Score lost per unit of horizontal miss.
const MISS_WEIGHT: f32 = 0.5;

/// Traces up to `budget` more candidates of the seat's search with the wind it perceives, keeping the best (the
/// earlier on a tie). Returns the number traced. A search whose shooter, weapon or target is gone ends at once.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
pub fn step(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    grid: &Grid,
    budget: u32,
) -> u32 {
    let wind = estimated_wind(state, cpu);
    let search = &mut cpu.search;
    let shooter =
        crate::players::controlled_bot(state, cpu.client_id).and_then(|id| bot(state, id));
    let target = bot(state, search.target_bot);
    let (Some(shooter), Some(target)) = (shooter, target) else {
        search.next = search.total;
        return 0;
    };
    let Some(weapon) = crate::tray::weapon_slots(content, shooter).nth(usize::from(search.slot))
    else {
        search.next = search.total;
        return 0;
    };
    let team = client(state, cpu.client_id).map_or(0, |owner| owner.team);
    let aim_at = target_centre(content, target);
    let base_yaw = heading_to(shooter.position, aim_at);
    let mut prediction = ShotPrediction::default();
    let mut traced = 0;

    while traced < budget && search.next < search.total {
        let index = search.next;
        let (yaw_offset, pitch, power) = grid.candidate(index);
        let yaw = base_yaw + yaw_offset;

        search.next += 1;
        traced += 1;
        let query = ShotQuery {
            bot: shooter.id,
            weapon,
            yaw,
            pitch,
            power,
            wind: Some(wind),
        };
        if predict_shot(content, state, world, &query, &mut prediction).is_none() {
            continue;
        }
        let impact = prediction
            .landing
            .hit
            .map_or(prediction.landing.last, |hit| hit.point);
        let mut score = 0.0_f32;

        for effect in prediction.effects() {
            let friendly = bot(state, effect.bot)
                .and_then(|found| client(state, found.client_id))
                .is_some_and(|owner| owner.team == team);

            if friendly {
                score -= effect.damage * FRIENDLY_WEIGHT;
            } else {
                score += effect.damage;
            }
        }
        let miss = crate::dmath::hypotf(impact[0] - aim_at[0], impact[1] - aim_at[1]);

        score -= miss * MISS_WEIGHT;
        if search.best.is_none_or(|best| score > best.score) {
            search.best = Some(CpuShot {
                target_bot: target.id,
                slot: search.slot,
                yaw,
                pitch,
                power,
                score,
                impact,
            });
        }
    }
    traced
}

/// The centre of a bot's box (the point shots are aimed at).
fn target_centre(content: &ContentPack, target: &botzin_game_schema::state::BotState) -> Vec3 {
    let height = content
        .bots
        .get(&target.def_id)
        .map_or(0.0, |def| def.armor.bounding_box[2]);
    let [x, y, z] = target.position;

    [x, y, z + height * 0.5]
}

/// Key of the per-turn wind error draws (with the seat, [`super::seat_key`]).
const WIND_KEY: u64 = 0xC0C0_0000_4350_5557;

/// The largest relative error of an Advanced seat's wind speed estimate.
const WIND_SPEED_ERROR: f32 = 0.3;

/// The largest error of an Advanced seat's wind direction estimate, radians.
const WIND_ANGLE_ERROR: f32 = 0.35;

/// The wind velocity a seat's shot search accounts for (spec, "Difficulties": Novice ignores the wind's effect,
/// Advanced estimates it, Pro uses it exactly). Advanced's error is per turn (speed within ±30 %, direction within
/// ±0.35 rad), drawn from the seat's wind key and the turn number, so it is fixed for a turn and moves no counter.
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn estimated_wind(state: &MatchState, cpu: &CpuState) -> Vec3 {
    let exact = crate::flight::wind_vector(&state.wind);

    match cpu.difficulty {
        CpuDifficulty::Novice => [0.0; 3],
        CpuDifficulty::Pro => exact,
        CpuDifficulty::Advanced => {
            let key = super::seat_key(WIND_KEY, cpu.client_id);
            let counter = state.turn.turn_num.wrapping_mul(2);
            let unit = |n: u32| {
                let bits = u32::try_from(crate::rng::draw_keyed(state.rng.seed, key, n) >> 41)
                    .unwrap_or(0);

                (f32::from_bits(0x3F80_0000 | bits) - 1.0) * 2.0 - 1.0
            };
            let scale = 1.0 + unit(counter) * WIND_SPEED_ERROR;
            let (sin, cos) =
                crate::dmath::sin_cosf(unit(counter.wrapping_add(1)) * WIND_ANGLE_ERROR);
            let [x, y, z] = exact;

            [
                (x * cos - y * sin) * scale,
                (x * sin + y * cos) * scale,
                z * scale,
            ]
        }
    }
}
