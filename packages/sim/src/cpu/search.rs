//! The shot search (owner, 2026-11-30; spec "Choosing a weapon and where to shoot"), spread over the seat's think
//! ticks within the per-tick trace budget (ADR 0061, Decision 6):
//!
//! 1. **Reach tables.** Once per turn and per own bot ([`super::tuning::Tuning::every_bot`]), each traceable tray
//!    weapon is traced along the heading under study at power steps of 5 for a few pitches
//!    ([`crate::trajectory::predict_shot`], with the wind the seat perceives). An uncharged weapon fires at full power,
//!    so its one row steps the pitch instead. The table is the seat's [`CpuReachTable`]s, kept for the turn.
//! 2. **Goal candidates.** For each goal the tree listed ([`CpuSearch::goals`]), each own bot's weapons whose role fits
//!    and whose table reaches the wanted point give a candidate: the table cell nearest the point, refined by
//!    [`super::tuning::Tuning::refine`] traces between two power steps, then scored ([`score_effects`]). Walks and
//!    decoys need no trace. The best candidate of each goal kind is kept in [`CpuSearch::options`] (the earlier on a
//!    tie), for the tree's one weighted choice.
//!
//! Everything lives in the seat's memory, so a snapshot or a rollback carries a search half done.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{
    BotState, CPU_GOAL_KINDS, CPU_MAX_GOALS, CPU_REACH_BOTS, CPU_REACH_CELLS, CPU_REACH_NONE,
    CpuCandidate, CpuDifficulty, CpuGoal, CpuGoalSpec, CpuReachTable, CpuSearch, CpuSearchPhase,
    CpuState, CpuSubject, Life, MatchState,
};

use super::roles::{Role, WeaponRole, classify};
use super::tuning::{Tuning, goal_index, tuning};
use crate::access::{bot, client};
use crate::trajectory::{BotEffect, ShotPrediction, ShotQuery, predict_shot};
use crate::world::WorldQuery;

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

/// The horizontal unit vector of heading `yaw`.
#[must_use]
pub fn direction(yaw: f32) -> [f32; 2] {
    let (sin, cos) = crate::dmath::sin_cosf(yaw);

    [-sin, cos]
}

/// The horizontal distance between two points.
#[must_use]
pub fn flat_distance(a: Vec3, b: Vec3) -> f32 {
    crate::dmath::hypotf(b[0] - a[0], b[1] - a[1])
}

/// Pitches of a three-pitch table: flat, medium, lobbed (radians, up positive).
const PITCHES_3: [f32; 3] = [0.15, 0.5, 0.85];

/// Pitches of a two-pitch table.
const PITCHES_2: [f32; 2] = [0.3, 0.75];

/// The pitch span an uncharged weapon's single row steps through, radians.
const UNCHARGED_PITCH: (f32, f32) = (-0.2, 1.0);

/// The power of one table step (steps of 5 on a scale of 100).
pub const POWER_STEP: f32 = 0.05;

/// The pitch of row `pitch` of a table with `pitches` rows per weapon.
#[must_use]
pub fn row_pitch(pitches: u8, pitch: usize) -> f32 {
    if pitches >= 3 {
        PITCHES_3.get(pitch).copied().unwrap_or(0.5)
    } else {
        PITCHES_2.get(pitch).copied().unwrap_or(0.5)
    }
}

/// The aim of table cell `cell` in row `pitch`: `(pitch, power)`. A charged weapon's cell is the power `cell × 5 %`;
/// an uncharged weapon's single row steps the pitch from -0.2 to 1.0 rad at full power.
#[must_use]
pub fn cell_aim(charged: bool, pitches: u8, pitch: usize, cell: usize) -> (f32, f32) {
    let fraction = f32::from(u16::try_from(cell).unwrap_or(0)) / 20.0;

    if charged {
        (row_pitch(pitches, pitch), fraction)
    } else {
        (
            UNCHARGED_PITCH.0 + (UNCHARGED_PITCH.1 - UNCHARGED_PITCH.0) * fraction,
            1.0,
        )
    }
}

/// The table cells traced at `stride` (always the last; cell 0 of a charged weapon lands at its feet and is not traced).
fn cell_traced(charged: bool, stride: u8, cell: usize) -> bool {
    let stride = usize::from(stride.max(1));

    cell == CPU_REACH_CELLS - 1 || (cell.is_multiple_of(stride) && (cell > 0 || !charged))
}

/// The rows of weapon `charged` in a table with `pitches` rows per weapon.
const fn weapon_rows(charged: bool, pitches: u8) -> usize {
    if charged { pitches as usize } else { 1 }
}

/// Cells traced per row.
fn cells_per_row(charged: bool, stride: u8) -> u16 {
    let mut count = 0;

    for cell in 0..CPU_REACH_CELLS {
        if cell_traced(charged, stride, cell) {
            count += 1;
        }
    }
    count
}

/// The perceived wind of a seat: none when its tuning ignores the wind, else the exact wind turned and scaled by an
/// error fixed for the turn (drawn from the seat's wind key and the turn number, so it moves no counter).
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn estimated_wind(table: &Tuning, state: &MatchState, cpu: &CpuState) -> Vec3 {
    let exact = crate::flight::wind_vector(&state.wind);

    if table.wind_weight <= 0.0 {
        return [0.0; 3];
    }
    let counter = state.turn.turn_num.wrapping_mul(2);
    let scale = table.wind_weight
        * (1.0 + keyed_signed(state, cpu, WIND_KEY, counter) * table.wind_speed_error);
    let (sin, cos) = crate::dmath::sin_cosf(
        keyed_signed(state, cpu, WIND_KEY, counter.wrapping_add(1)) * table.wind_angle_error,
    );
    let [x, y, z] = exact;

    [
        (x * cos - y * sin) * scale,
        (x * sin + y * cos) * scale,
        z * scale,
    ]
}

/// Key of the per-turn wind error draws (with the seat, [`super::seat_key`]).
const WIND_KEY: u64 = 0xC0C0_0000_4350_5557;

/// Key of the per-target range error draws (with the seat).
const RANGE_KEY: u64 = 0xC0C0_0000_4350_5552;

/// A value in `[-1, 1)` from `key` at `counter` for the seat: a keyed draw that moves no stream counter.
fn keyed_signed(state: &MatchState, cpu: &CpuState, key: u64, counter: u32) -> f32 {
    let key = super::seat_key(key, cpu.client_id);
    let bits =
        u32::try_from(crate::rng::draw_keyed(state.rng.seed, key, counter) >> 41).unwrap_or(0);

    (f32::from_bits(0x3F80_0000 | bits) - 1.0) * 2.0 - 1.0
}

/// The seat's misjudgement of the distance to `target_bot`, a relative error fixed for the match per target (a guess
/// the bracketing corrects shot by shot; zero for a tuning without range error).
#[must_use]
pub fn range_error(table: &Tuning, state: &MatchState, cpu: &CpuState, target_bot: u32) -> f32 {
    if table.range_error <= 0.0 || target_bot == 0 {
        return 0.0;
    }
    keyed_signed(state, cpu, RANGE_KEY, target_bot) * table.range_error
}

/// The traceable tray slots of `found` (ballistic damage, teleport and wall weapons with ammunition), the first four in
/// slot order.
fn table_slots(content: &ContentPack, found: &BotState) -> [u8; 4] {
    let mut slots = [u8::MAX; 4];
    let mut count = 0;

    for (slot, key) in crate::tray::weapon_slots(content, found).enumerate() {
        let Some(weapon) = content.weapons.get(key) else {
            continue;
        };
        let ammo_key = crate::image::ammo_item(key);
        let ammo = found
            .inventory
            .iter()
            .find(|held| held.item == ammo_key)
            .map_or(0, |held| held.count);

        if ammo == 0 || !classify(weapon).traceable() {
            continue;
        }
        if let Some(place) = slots.get_mut(count) {
            *place = u8::try_from(slot).unwrap_or(u8::MAX);
            count += 1;
        }
    }
    slots
}

/// The weapon key and role of tray `slot` of `found`.
#[must_use]
pub fn slot_weapon<'a>(
    content: &'a ContentPack,
    found: &BotState,
    slot: u8,
) -> Option<(&'a str, WeaponRole)> {
    let key = crate::tray::weapon_slots(content, found).nth(usize::from(slot))?;

    Some((key, classify(content.weapons.get(key)?)))
}

/// Whether the weapon of `slot` charges (the table's row layout).
fn slot_charged(content: &ContentPack, found: &BotState, slot: u8) -> bool {
    slot_weapon(content, found, slot).is_some_and(|(_, role)| role.charged)
}

/// A fresh reach table for `found` along `heading`, its cells counted at the tuning's stride.
#[must_use]
pub fn table_for(
    content: &ContentPack,
    found: &BotState,
    heading: f32,
    table: &Tuning,
) -> CpuReachTable {
    let slots = table_slots(content, found);
    let mut total = 0_u16;

    for slot in slots {
        if slot == u8::MAX {
            continue;
        }
        let charged = slot_charged(content, found, slot);
        let rows = u16::try_from(weapon_rows(charged, table.pitches)).unwrap_or(1);

        total =
            total.saturating_add(rows.saturating_mul(cells_per_row(charged, table.power_stride)));
    }
    CpuReachTable {
        bot: found.id,
        origin: found.position,
        heading,
        slots,
        built: 0,
        total,
        ..CpuReachTable::default()
    }
}

/// The `(weapon, pitch row, cell)` of table work item `item`.
fn table_item(
    content: &ContentPack,
    found: &BotState,
    reach: &CpuReachTable,
    table: &Tuning,
    item: u16,
) -> Option<(usize, usize, usize)> {
    let mut left = item;

    for (weapon, slot) in reach.slots.iter().enumerate() {
        if *slot == u8::MAX {
            continue;
        }
        let charged = slot_charged(content, found, *slot);

        for pitch in 0..weapon_rows(charged, table.pitches) {
            for cell in 0..CPU_REACH_CELLS {
                if !cell_traced(charged, table.power_stride, cell) {
                    continue;
                }
                if left == 0 {
                    return Some((weapon, pitch, cell));
                }
                left -= 1;
            }
        }
    }
    None
}

/// The landing distance along `heading` from `origin` of a prediction, in table units (tenths), or
/// [`CPU_REACH_NONE`] when the flight ended without an armed hit.
fn table_range(prediction: &ShotPrediction, origin: Vec3, heading: f32) -> u16 {
    let Some(hit) = prediction.landing.hit else {
        return CPU_REACH_NONE;
    };
    let [dx, dy] = direction(heading);
    let along = (hit.point[0] - origin[0]) * dx + (hit.point[1] - origin[1]) * dy;
    let tenths = (along.max(0.0) * 10.0)
        .round()
        .min(f32::from(CPU_REACH_NONE - 1));

    // A non-negative whole number below `u16::MAX` here.
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a non-negative whole number below u16::MAX"
    )]
    let whole = tenths as u16;

    whole
}

/// Traces up to `budget` cells of the seat's reach tables (in table order). Returns the cells traced.
fn step_tables(
    table: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    wind: Vec3,
    budget: u32,
) -> u32 {
    let mut prediction = ShotPrediction::default();
    let mut traced = 0;

    for reach in &mut cpu.tactics.reach {
        while traced < budget && reach.bot != 0 && reach.built < reach.total {
            let Some(found) = bot(state, reach.bot).filter(|found| found.life == Life::Alive)
            else {
                reach.built = reach.total;
                break;
            };
            let Some((weapon, pitch, cell)) = table_item(content, found, reach, table, reach.built)
            else {
                reach.built = reach.total;
                break;
            };
            let slot = reach.slots.get(weapon).copied().unwrap_or(u8::MAX);

            reach.built += 1;
            traced += 1;
            let Some((key, role)) = slot_weapon(content, found, slot) else {
                continue;
            };
            let (aim_pitch, power) = cell_aim(role.charged, table.pitches, pitch, cell);
            let query = ShotQuery {
                bot: found.id,
                weapon: key,
                yaw: reach.heading,
                pitch: aim_pitch,
                power,
                wind: Some(wind),
            };
            let range = if predict_shot(content, state, world, &query, &mut prediction).is_some() {
                table_range(&prediction, reach.origin, reach.heading)
            } else {
                CPU_REACH_NONE
            };

            if let Some(row) = reach.ranges.get_mut(weapon * 3 + pitch)
                && let Some(value) = row.get_mut(cell)
            {
                *value = range;
            }
        }
    }
    traced
}

/// A solution read from a reach table: the row, the aim and how the landing distance changes with the stepped
/// parameter (power, or pitch for an uncharged weapon).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Solution {
    /// The pitch row.
    pub pitch_row: usize,
    /// Elevation, radians.
    pub pitch: f32,
    /// Charge.
    pub power: f32,
    /// Landing distance per unit of the stepped parameter, units.
    pub slope: f32,
}

/// The aim of weapon `weapon` of `reach` that lands `distance` units along the heading: in each pitch row, the first
/// pair of traced cells whose landing distances bracket `distance`, read at the tuning's resolution and interpolated
/// between them. Of the rows that reach, the flattest, or with `steady` the one whose landing moves least per unit of
/// the stepped parameter (the earlier on a tie). `None` when no row reaches.
#[must_use]
pub fn solve(
    reach: &CpuReachTable,
    weapon: usize,
    charged: bool,
    pitches: u8,
    distance: f32,
    steady: bool,
) -> Option<Solution> {
    let mut best: Option<Solution> = None;

    for pitch_row in 0..weapon_rows(charged, pitches) {
        let Some(found) = solve_row(reach, weapon, charged, pitches, pitch_row, distance) else {
            continue;
        };

        if !steady {
            return Some(found);
        }
        if best.is_none_or(|kept| found.slope < kept.slope) {
            best = Some(found);
        }
    }
    best
}

/// [`solve`] in one pitch row.
fn solve_row(
    reach: &CpuReachTable,
    weapon: usize,
    charged: bool,
    pitches: u8,
    pitch_row: usize,
    distance: f32,
) -> Option<Solution> {
    let target = distance * 10.0;

    {
        let row = reach.ranges.get(weapon * 3 + pitch_row)?;
        let mut previous: Option<(usize, f32)> = if charged { Some((0, 0.0)) } else { None };

        for (cell, value) in row.iter().enumerate() {
            if *value == CPU_REACH_NONE {
                continue;
            }
            let range = f32::from(*value);

            if let Some((from_cell, from_range)) = previous
                && from_range <= target
                && target <= range
                && range > from_range
            {
                let t = (target - from_range) / (range - from_range);
                let (pitch_a, power_a) = cell_aim(charged, pitches, pitch_row, from_cell);
                let (pitch_b, power_b) = cell_aim(charged, pitches, pitch_row, cell);
                let span = if charged {
                    power_b - power_a
                } else {
                    pitch_b - pitch_a
                };

                return Some(Solution {
                    pitch_row,
                    pitch: pitch_a + (pitch_b - pitch_a) * t,
                    power: power_a + (power_b - power_a) * t,
                    slope: if span > 0.0 {
                        (range - from_range) / 10.0 / span
                    } else {
                        0.0
                    },
                });
            }
            previous = Some((cell, range));
        }
    }
    None
}

/// The longest landing distance of weapon `weapon` in `reach`, units (0 when nothing lands).
#[must_use]
pub fn max_reach(reach: &CpuReachTable, weapon: usize) -> f32 {
    let mut longest = 0_u16;

    for row in reach.ranges.iter().skip(weapon * 3).take(3) {
        for value in row {
            if *value != CPU_REACH_NONE {
                longest = longest.max(*value);
            }
        }
    }
    f32::from(longest) / 10.0
}

/// Whether a goal of `goal` is a shot (it needs a weapon whose role fits).
#[must_use]
pub const fn needs_weapon(goal: CpuGoal) -> Option<Role> {
    match goal {
        CpuGoal::Hit | CpuGoal::Finish | CpuGoal::KnockOff => Some(Role::Damage),
        CpuGoal::Wall => Some(Role::Wall),
        CpuGoal::Teleport => Some(Role::Teleport),
        CpuGoal::Decoy => Some(Role::Decoy),
        CpuGoal::Package | CpuGoal::Escape | CpuGoal::Approach => None,
    }
}

/// One evaluation work item: a goal, an own bot's table (or the controlled bot) and a weapon index of that table
/// (`usize::MAX` for a goal without a traced weapon).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Item {
    /// The goal's index in [`CpuSearch::goals`].
    goal: usize,
    /// The table's index in the seat's reach tables (the shooter).
    table: usize,
    /// The weapon index in that table.
    weapon: usize,
}

/// The evaluation work items in order: for each goal, each table, each weapon whose role fits; a goal without a
/// traced weapon is one item on the first table.
fn items(
    content: &ContentPack,
    state: &MatchState,
    cpu: &CpuState,
    mut visit: impl FnMut(Item) -> bool,
) {
    for (goal, spec) in cpu.search.goals.iter().enumerate() {
        let Some(spec) = spec else {
            continue;
        };
        let role = needs_weapon(spec.goal);

        if !matches!(role, Some(Role::Damage | Role::Wall | Role::Teleport)) {
            if !visit(Item {
                goal,
                table: 0,
                weapon: usize::MAX,
            }) {
                return;
            }
            continue;
        }
        for (table, reach) in cpu.tactics.reach.iter().enumerate() {
            let Some(found) = bot(state, reach.bot).filter(|found| found.life == Life::Alive)
            else {
                continue;
            };
            for (weapon, slot) in reach.slots.iter().enumerate() {
                let fits = *slot != u8::MAX
                    && slot_weapon(content, found, *slot)
                        .is_some_and(|(_, found_role)| Some(found_role.role) == role);

                if fits
                    && !visit(Item {
                        goal,
                        table,
                        weapon,
                    })
                {
                    return;
                }
            }
        }
    }
}

/// The number of evaluation work items.
fn item_count(content: &ContentPack, state: &MatchState, cpu: &CpuState) -> u16 {
    let mut count = 0_u16;

    items(content, state, cpu, |_| {
        count = count.saturating_add(1);
        true
    });
    count
}

/// Work item `index`.
fn item_at(content: &ContentPack, state: &MatchState, cpu: &CpuState, index: u16) -> Option<Item> {
    let mut left = index;
    let mut found = None;

    items(content, state, cpu, |item| {
        if left == 0 {
            found = Some(item);
            return false;
        }
        left -= 1;
        true
    });
    found
}

/// Advances the seat's search by up to `budget` traces: the reach tables first, then the goal candidates. Returns
/// the traces made. A candidate's refinement runs whole, so a tick may pass the budget by at most
/// [`Tuning::refine`] traces.
// spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
pub fn step(
    table: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    tick: u32,
    budget: u32,
) -> u32 {
    let wind = estimated_wind(table, state, cpu);
    let mut traced = 0;

    if cpu.search.phase == CpuSearchPhase::Table {
        traced += step_tables(table, content, state, world, cpu, wind, budget);
        cpu.search.next = cpu.tactics.reach.iter().map(|reach| reach.built).sum();
        if cpu
            .tactics
            .reach
            .iter()
            .all(|reach| reach.bot == 0 || reach.built >= reach.total)
        {
            cpu.search.phase = CpuSearchPhase::Goals;
            cpu.search.next = 0;
            cpu.search.total = item_count(content, state, cpu);
        }
    }
    if cpu.search.phase == CpuSearchPhase::Goals {
        let mut prediction = ShotPrediction::default();

        while traced < budget && cpu.search.next < cpu.search.total {
            let index = cpu.search.next;

            cpu.search.next += 1;
            let Some(item) = item_at(content, state, cpu, index) else {
                continue;
            };
            let (candidate, used) = evaluate(
                table,
                content,
                state,
                world,
                cpu,
                item,
                wind,
                tick,
                &mut prediction,
            );

            traced += used.max(1);
            if let Some(candidate) = candidate {
                keep(&mut cpu.search, candidate);
            }
        }
        if cpu.search.next >= cpu.search.total {
            cpu.search.phase = CpuSearchPhase::Done;
        }
    }
    traced
}

/// Keeps `candidate` when it beats the kept one of its kind (the earlier on a tie).
fn keep(search: &mut CpuSearch, candidate: CpuCandidate) {
    if let Some(slot) = search.options.get_mut(goal_index(candidate.goal.goal))
        && slot.is_none_or(|kept| candidate.score > kept.score)
    {
        *slot = Some(candidate);
    }
}

/// What the evaluation reads of one bot.
struct Seen {
    /// Hit points left.
    health: f32,
    /// On the seat's team.
    friendly: bool,
    /// Mass.
    mass: f32,
    /// Position.
    position: Vec3,
}

/// The seat's view of bot `id`.
fn seen(content: &ContentPack, state: &MatchState, team: u8, id: u32) -> Option<Seen> {
    let found = bot(state, id).filter(|found| found.life == Life::Alive)?;
    let def = content.bots.get(&found.def_id)?;

    Some(Seen {
        health: (def.max_damage - found.damage).max(0.0),
        friendly: client(state, found.client_id).is_some_and(|owner| owner.team == team),
        mass: def.armor.mass.max(1.0),
        position: found.position,
    })
}

/// How long a pushed bot keeps the push's speed, seconds: the knock-off estimate's distance is the horizontal speed
/// change times this (`HYPOTHESIS`, an estimate of the slide on the ground; a lever-free constant the knock-off test
/// pins).
pub const KNOCK_SECONDS: f32 = 0.5;

/// Where a push of `impulse` moves a bot of `mass` at `position`: `position + Δv_h × KNOCK_SECONDS`.
#[must_use]
pub fn knock_landing(position: Vec3, impulse: Vec3, mass: f32) -> Vec3 {
    let dx = impulse[0] / mass * KNOCK_SECONDS;
    let dy = impulse[1] / mass * KNOCK_SECONDS;

    [position[0] + dx, position[1] + dy, position[2]]
}

/// The score of a shot's predicted `effects` for the seat: damage to enemies (up to their health), kills, enemies
/// pushed into a hazard, minus harm to its own team (its own bots included), each by the tuning's weight.
// spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
#[must_use]
pub fn score_effects(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    team: u8,
    table: &Tuning,
    effects: &[BotEffect],
) -> f32 {
    let mut score = 0.0;

    for effect in effects {
        let Some(view) = seen(content, state, team, effect.bot) else {
            continue;
        };
        let dealt = effect.damage.min(view.health);
        let kills = effect.damage >= view.health && effect.damage > 0.0;
        let landing = knock_landing(view.position, effect.impulse, view.mass);
        let pushed = !kills
            && flat_distance(view.position, landing) > 0.5
            && super::perception::is_hazard(
                content,
                state,
                world,
                view.position,
                landing[0],
                landing[1],
            );

        if view.friendly {
            score -= table.friendly_weight * dealt;
            if kills {
                score -= table.kill_weight * 1.5;
            }
            if pushed {
                score -= table.knock_weight.max(table.kill_weight) * 1.5;
            }
        } else {
            score += table.damage_weight * dealt;
            if kills {
                score += table.kill_weight;
            } else if pushed {
                score += table.knock_weight;
            }
        }
    }
    score
}

/// The effects a seat that does not trace expects of a shot landing at `point`: its direct damage on a bot within a
/// unit of it, and the radius damage falling off linearly to the blast's edge.
fn guessed_effects(
    content: &ContentPack,
    state: &MatchState,
    harm: super::roles::Harm,
    point: Vec3,
    out: &mut ShotPrediction,
) {
    out.count = 0;
    for target in &state.bots {
        if target.life != Life::Alive {
            continue;
        }
        let height = content
            .bots
            .get(&target.def_id)
            .map_or(0.0, |def| def.armor.bounding_box[2]);
        let centre = [
            target.position[0],
            target.position[1],
            target.position[2] + height * 0.5,
        ];
        let distance = crate::fmath::length(crate::fmath::sub(centre, point));
        let direct = if flat_distance(target.position, point) < 1.0 {
            harm.direct
        } else {
            0.0
        };
        let splash = if harm.radius > 0.0 && distance < harm.radius {
            harm.splash * (1.0 - distance / harm.radius)
        } else {
            0.0
        };

        if direct + splash > 0.0
            && let Some(slot) = out.effects.get_mut(out.count)
        {
            *slot = BotEffect {
                bot: target.id,
                damage: direct + splash,
                impulse: [0.0; 3],
            };
            out.count += 1;
        }
    }
}

/// The ticks the shot of `slot` from `found` at `(yaw, pitch, power)` takes from now: the switch, the equip, the turn
/// and the charge ([`super::plan`]), plus the tuning's expected hesitation.
#[must_use]
pub fn shot_ticks(
    table: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    cpu: &CpuState,
    found: &BotState,
    slot: u8,
    aim: (f32, f32, f32),
) -> u32 {
    let tick_ms = content.ruleset.tick_ms;
    let controlled = crate::players::controlled_bot(state, cpu.client_id);
    let mut ticks = 0;

    if controlled != Some(found.id) {
        ticks += 2;
    }
    let key = crate::tray::weapon_slots(content, found).nth(usize::from(slot));
    let weapon = key.and_then(|key| content.weapons.get(key));

    if found.mounted_weapon.as_deref() != key
        && let Some(weapon) = weapon
    {
        ticks += super::plan::equip_ticks(weapon, tick_ms);
    }
    ticks += super::plan::turn_ticks((found.yaw, found.pitch), (aim.0, aim.1), table);
    if let Some(weapon) = weapon {
        ticks += if weapon.image.power_rate > 0.0 {
            super::plan::charge_ticks(aim.2, weapon, tick_ms)
        } else {
            1
        };
    }
    ticks + table.hesitate_ticks * table.hesitate_per_mille / 2000
}

/// The value an approach expects of the shot it ends with when no hit option is known yet (the enemy out of reach).
pub const EXPECTED_SHOT: f32 = 30.0;

/// The longest landing distance of `shooter`'s damage weapons in its reach table, units (0 without a table).
fn damage_reach(
    content: &ContentPack,
    shooter: &BotState,
    tables: &[CpuReachTable; CPU_REACH_BOTS],
) -> f32 {
    let Some(table) = tables.iter().find(|table| table.bot == shooter.id) else {
        return 0.0;
    };
    let mut longest = 0.0_f32;

    for (weapon, slot) in table.slots.iter().enumerate() {
        if slot_weapon(content, shooter, *slot).is_some_and(|(_, role)| role.role == Role::Damage) {
            longest = longest.max(max_reach(table, weapon));
        }
    }
    longest
}

/// The shortest walk worth starting, ticks (unless the whole walk is shorter).
pub const MIN_WALK_TICKS: u32 = 60;

/// The score a teleport costs while its ammunition is scarce (two shots or fewer): a resource a long turn saves by
/// walking.
pub const SCARCE_TELEPORT: f32 = 15.0;

/// Ticks a wall or a walk leaves for the shot after it (a short think, the tables, equip, aim, charge): what such a
/// candidate adds to its own time.
pub const FOLLOW_UP_TICKS: u32 = 190;

/// The turn's length in ticks (at least one).
fn turn_length_ticks(content: &ContentPack, state: &MatchState) -> u32 {
    (state.settings.turn_time_ms / content.ruleset.tick_ms.max(1)).max(1)
}

/// Ticks left on the turn clock at `tick` (`u32::MAX` while it does not run).
#[must_use]
pub fn ticks_left(content: &ContentPack, state: &MatchState, tick: u32) -> u32 {
    let now = tick.saturating_mul(content.ruleset.tick_ms);

    state.schedules.end_turn.map_or(u32::MAX, |at| {
        at.saturating_sub(now) / content.ruleset.tick_ms.max(1)
    })
}

/// The time penalty of a plan of `ticks`: the tuning's weight times its share of the turn.
fn time_cost(content: &ContentPack, state: &MatchState, table: &Tuning, ticks: u32) -> f32 {
    let share = f64::from(ticks) / f64::from(turn_length_ticks(content, state));

    #[expect(clippy::cast_possible_truncation, reason = "a small ratio")]
    let share = share.min(4.0) as f32;

    table.time_weight * share
}

/// What a candidate's refinement aims for.
struct Refining<'a> {
    /// The shooter.
    shooter: u32,
    /// Its weapon.
    key: &'a str,
    /// The weapon charges.
    charged: bool,
    /// The shooter's position.
    origin: Vec3,
    /// The wanted impact point.
    wanted: Vec3,
    /// The distance the seat believes the point is at.
    believed: f32,
    /// The table's landing distance per unit of the stepped parameter.
    slope: f32,
    /// The wind the seat perceives.
    wind: Vec3,
}

/// Refines `aim` (heading, elevation, charge) with up to `rounds` traces: the charge first (on the image's power
/// lattice, [`super::plan::charge_lattice`]), then the elevation by a secant on the last two traces, and the heading by
/// the miss across the line, until the landing is within 0.4 units. Returns the last landing (`None` when a trace
/// lands nowhere) and the traces made; `prediction` holds the last trace.
fn refine(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    rounds: u8,
    task: &Refining<'_>,
    aim: &mut (f32, f32, f32),
    prediction: &mut ShotPrediction,
) -> (Option<Vec3>, u8) {
    let weapon = content.weapons.get(task.key);
    let snap = |power: f32| {
        weapon.map_or(power, |found| {
            if task.charged {
                super::plan::charge_lattice(power, found, content.ruleset.tick_ms)
            } else {
                1.0
            }
        })
    };
    let (origin, wanted, believed) = (task.origin, task.wanted, task.believed);
    let mut previous: Option<(f32, f32)> = None;
    let mut traces = 0_u8;
    let mut impact = None;

    aim.2 = snap(aim.2);
    for round in 0..rounds {
        let (yaw, pitch, power) = *aim;
        let query = ShotQuery {
            bot: task.shooter,
            weapon: task.key,
            yaw,
            pitch,
            power,
            wind: Some(task.wind),
        };

        traces += 1;
        let landed = predict_shot(content, state, world, &query, prediction)
            .and(prediction.landing.hit)
            .map(|hit| hit.point);
        let Some(point) = landed else {
            return (None, traces);
        };
        impact = Some(point);
        let [dx, dy] = direction(yaw);
        let ex = point[0] - origin[0];
        let ey = point[1] - origin[1];
        let along = ex * dx + ey * dy - believed;
        let lateral =
            ex * -dy + ey * dx - ((wanted[0] - origin[0]) * -dy + (wanted[1] - origin[1]) * dx);

        if along.abs() < 0.4 && lateral.abs() < 0.4 {
            break;
        }
        if task.charged && round > 0 {
            // The charge is on its lattice now: the rest of the error is the elevation's (a secant on the last two
            // traces, else the flat-ground slope `dR/dθ = 2 R / tan 2θ`).
            let slope = match previous {
                Some((before, error)) if (pitch - before).abs() > 1e-5 => {
                    (along - error) / (pitch - before)
                }
                _ => {
                    let (sin, cos) = crate::dmath::sin_cosf(2.0 * pitch);
                    let estimate = if sin.abs() > 1e-3 {
                        2.0 * believed * cos / sin
                    } else {
                        0.0
                    };

                    if estimate.abs() < 0.3 * believed {
                        0.3 * believed * if estimate < 0.0 { -1.0 } else { 1.0 }
                    } else {
                        estimate
                    }
                }
            };

            previous = Some((pitch, along));
            if slope.abs() > 1e-3 {
                aim.1 = (pitch - (along / slope).clamp(-0.1, 0.1)).clamp(-1.3, 1.3);
            }
        } else if task.slope > 0.0 {
            let step = along / task.slope;

            if task.charged {
                aim.2 = snap((power - step).clamp(0.02, 1.0));
            } else {
                aim.1 = (pitch - step).clamp(UNCHARGED_PITCH.0, UNCHARGED_PITCH.1);
            }
        }
        aim.0 = yaw - lateral / believed.max(1.0);
    }
    (impact, traces)
}

/// A refined shot as [`goal_score`] scores it.
struct Shot<'a> {
    /// The shooter.
    found: &'a BotState,
    /// Its weapon.
    key: &'a str,
    /// The seat's team.
    team: u8,
    /// The predicted impact.
    impact: Vec3,
    /// The wanted point (for a teleport, as far as the gun reaches).
    wanted: Vec3,
}

/// The score of a shot for its goal, before its time cost; `None` when the shot cannot meet the goal (a wall landing
/// within 2.6 units of a bot, which the engineering callback refuses; a teleport into a hazard).
fn goal_score(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    table: &Tuning,
    goal: &CpuGoalSpec,
    shot: &Shot<'_>,
    prediction: &ShotPrediction,
) -> Option<f32> {
    let impact = shot.impact;

    match goal.goal {
        CpuGoal::Hit | CpuGoal::Finish | CpuGoal::KnockOff => Some(
            score_effects(
                content,
                state,
                world,
                shot.team,
                table,
                prediction.effects(),
            ) - table.miss_weight * flat_distance(impact, goal.point),
        ),
        CpuGoal::Wall => {
            let blocked = state.bots.iter().any(|other| {
                other.life != Life::Parked && flat_distance(other.position, impact) < 2.6
            });

            // The wall's projectile explodes with an empty callback (`crate::engineering::impact`): the damage the
            // trace reports for its datablock is never dealt.
            (!blocked).then(|| {
                table.wall_weight * danger(content, state, world, shot.found, table)
                    - table.miss_weight * flat_distance(impact, goal.point)
            })
        }
        CpuGoal::Teleport => {
            let ground = super::navigation::Ground::new(content, state, world, shot.found)?;
            if ground.segment(impact, impact).is_none()
                || flat_distance(impact, goal.point)
                    >= flat_distance(shot.found.position, goal.point)
            {
                return None;
            }
            let scarce = if ammo(content, shot.found, shot.key) <= 2 {
                SCARCE_TELEPORT
            } else {
                0.0
            };

            Some(
                table.teleport_weight
                    - scarce
                    - table.miss_weight * flat_distance(impact, shot.wanted),
            )
        }
        CpuGoal::Package | CpuGoal::Escape | CpuGoal::Approach | CpuGoal::Decoy => Some(0.0),
    }
}

/// The wanted point of `goal` from `origin`: a teleport toward a spot beyond the gun's reach (`limit`) goes as far as
/// it reaches along the way; every other goal keeps its point.
fn within_reach(goal: &CpuGoalSpec, origin: Vec3, wanted: Vec3, limit: f32) -> Vec3 {
    let straight = flat_distance(origin, wanted);

    if goal.goal != CpuGoal::Teleport || straight <= limit || straight <= 0.0 {
        return wanted;
    }
    let share = limit / straight;

    [
        origin[0] + (wanted[0] - origin[0]) * share,
        origin[1] + (wanted[1] - origin[1]) * share,
        wanted[2],
    ]
}

/// The bot a goal is about, or 0 when its subject is not a bot.
const fn subject_bot(goal: &CpuGoalSpec) -> u32 {
    match goal.subject {
        CpuSubject::Bot { id } => id,
        _ => 0,
    }
}

/// The ticks a goal needs after its shot: the wall is followed by the shot it protects.
fn follow_up_ticks(goal: &CpuGoalSpec) -> u32 {
    if goal.goal == CpuGoal::Wall {
        FOLLOW_UP_TICKS
    } else {
        0
    }
}

/// Where a solved shot lands and the traces spent finding out: the wanted point with guessed effects when the
/// difficulty does not refine (`refine_and_harm.0 == 0`), else the refined landing (`None` when no trace lands).
fn landing(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    refine_and_harm: (u8, super::roles::Harm),
    task: &Refining<'_>,
    aim: &mut (f32, f32, f32),
    prediction: &mut ShotPrediction,
) -> (Option<Vec3>, u8) {
    let (rounds, harm) = refine_and_harm;

    if rounds == 0 {
        guessed_effects(content, state, harm, task.wanted, prediction);
        return (Some(task.wanted), 0);
    }
    refine(content, state, world, rounds, task, aim, prediction)
}

/// Evaluates one work item: the candidate (or `None` when the goal cannot be met with it in the time left) and the
/// traces it took.
#[expect(clippy::too_many_arguments, reason = "the search's whole context")]
fn evaluate(
    table: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &CpuState,
    item: Item,
    wind: Vec3,
    tick: u32,
    prediction: &mut ShotPrediction,
) -> (Option<CpuCandidate>, u32) {
    let Some(Some(goal)) = cpu.search.goals.get(item.goal).copied() else {
        return (None, 0);
    };
    let team = client(state, cpu.client_id).map_or(0, |owner| owner.team);
    let left = ticks_left(content, state, tick);

    if item.weapon == usize::MAX {
        return (
            walk_or_decoy(content, state, world, cpu, goal, table, left),
            0,
        );
    }
    let Some(reach) = cpu.tactics.reach.get(item.table) else {
        return (None, 0);
    };
    let Some(found) = bot(state, reach.bot).filter(|found| found.life == Life::Alive) else {
        return (None, 0);
    };
    let slot = reach.slots.get(item.weapon).copied().unwrap_or(u8::MAX);
    let Some((key, role)) = slot_weapon(content, found, slot) else {
        return (None, 0);
    };
    let origin = found.position;
    let wanted = within_reach(
        &goal,
        origin,
        corrected_point(state, cpu, &goal, origin),
        max_reach(reach, item.weapon) * 0.95,
    );
    let believed =
        flat_distance(origin, wanted) * (1.0 + range_error(table, state, cpu, subject_bot(&goal)));
    let Some(solution) = solve(
        reach,
        item.weapon,
        role.charged,
        table.pitches,
        believed,
        table.steady_rows,
    ) else {
        return (None, 0);
    };
    let task = Refining {
        shooter: found.id,
        key,
        charged: role.charged,
        origin,
        wanted,
        believed,
        slope: solution.slope,
        wind,
    };
    let mut aim = (heading_to(origin, wanted), solution.pitch, solution.power);
    let (landed, traces) = landing(
        content,
        state,
        world,
        (
            table.refine.max(u8::from(role.role == Role::Teleport)),
            role.harm,
        ),
        &task,
        &mut aim,
        prediction,
    );
    let Some(impact) = landed else {
        return (None, u32::from(traces));
    };
    let (yaw, pitch, power) = aim;
    let ticks = shot_ticks(table, content, state, cpu, found, slot, aim) + follow_up_ticks(&goal);

    if ticks.saturating_add(table.time_margin_ticks) > left {
        return (None, u32::from(traces));
    }
    let scored = Shot {
        found,
        key,
        team,
        impact,
        wanted,
    };
    let Some(mut score) = goal_score(content, state, world, table, &goal, &scored, prediction)
    else {
        return (None, u32::from(traces));
    };

    score -= time_cost(content, state, table, ticks);
    if role.role == Role::Damage && ammo(content, found, key) <= 1 && score < table.kill_weight {
        score -= 5.0;
    }
    (
        Some(CpuCandidate {
            goal,
            shooter: found.id,
            slot,
            yaw,
            pitch,
            power,
            impact,
            score,
            ticks,
        }),
        u32::from(traces),
    )
}

/// Ammunition `found` holds for weapon `key`.
fn ammo(content: &ContentPack, found: &BotState, key: &str) -> u16 {
    let _ = content;
    let ammo_key = crate::image::ammo_item(key);

    found
        .inventory
        .iter()
        .find(|held| held.item == ammo_key)
        .map_or(0, |held| held.count)
}

/// The goal's wanted point moved by the seat's bracketing correction, when the correction was learnt on the same
/// target from about the same spots (within 3 units).
fn corrected_point(state: &MatchState, cpu: &CpuState, goal: &CpuGoalSpec, origin: Vec3) -> Vec3 {
    let CpuSubject::Bot { id } = goal.subject else {
        return goal.point;
    };
    let Some(adjust) = cpu.tactics.adjust else {
        return goal.point;
    };
    let target_now = bot(state, id).map_or(goal.point, |found| found.position);

    if adjust.target_bot != id
        || flat_distance(adjust.origin, origin) > 3.0
        || flat_distance(adjust.target, target_now) > 3.0
        || !matches!(
            goal.goal,
            CpuGoal::Hit | CpuGoal::Finish | CpuGoal::KnockOff
        )
    {
        return goal.point;
    }
    let [dx, dy] = direction(heading_to(origin, goal.point));

    [
        goal.point[0] + dx * adjust.along - dy * adjust.lateral,
        goal.point[1] + dy * adjust.along + dx * adjust.lateral,
        goal.point[2],
    ]
}

/// How much danger `found` is in, `0..=1`: its missing health, or how close it stands to a fall within the tuning's
/// edge margin, whichever is larger.
#[must_use]
pub fn danger(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    found: &BotState,
    table: &Tuning,
) -> f32 {
    let health = content.bots.get(&found.def_id).map_or(0.0, |def| {
        if def.max_damage > 0.0 {
            (found.damage / def.max_damage).clamp(0.0, 1.0)
        } else {
            0.0
        }
    });
    let (edge, _) = super::perception::hazard_probe(content, state, world, found.position);
    let near = if table.edge_margin > 0.0 && edge < table.edge_margin {
        1.0 - edge / table.edge_margin
    } else {
        0.0
    };

    health.max(near)
}

/// A walk (care package, escape, approach) or a decoy: no trace, scored by its value less its time.
fn walk_or_decoy(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &CpuState,
    goal: CpuGoalSpec,
    table: &Tuning,
    left: u32,
) -> Option<CpuCandidate> {
    // An escape about another own bot walks that bot (the course switches to it first); every other walk and the decoy
    // are the controlled bot's.
    let actor = match goal.subject {
        CpuSubject::Bot { id } if goal.goal == CpuGoal::Escape => Some(id),
        _ => crate::players::controlled_bot(state, cpu.client_id),
    };
    let shooter = actor
        .and_then(|id| bot(state, id))
        .filter(|found| found.life == Life::Alive && found.client_id == cpu.client_id)?;

    if goal.goal == CpuGoal::Decoy {
        let slot = crate::tray::weapon_slots(content, shooter)
            .enumerate()
            .find(|(_, key)| {
                content
                    .weapons
                    .get(*key)
                    .is_some_and(|weapon| classify(weapon).role == Role::Decoy)
                    && ammo(content, shooter, key) > 0
            })
            .map(|(slot, _)| u8::try_from(slot).unwrap_or(u8::MAX))?;
        let ticks = shot_ticks(
            table,
            content,
            state,
            cpu,
            shooter,
            slot,
            (shooter.yaw, shooter.pitch, 0.0),
        );

        if ticks.saturating_add(table.time_margin_ticks) > left {
            return None;
        }
        let health = content.bots.get(&shooter.def_id).map_or(0.0, |def| {
            if def.max_damage > 0.0 {
                (shooter.damage / def.max_damage).clamp(0.0, 1.0)
            } else {
                0.0
            }
        });

        return Some(CpuCandidate {
            goal,
            shooter: shooter.id,
            slot,
            yaw: shooter.yaw,
            pitch: shooter.pitch,
            power: 0.0,
            impact: shooter.position,
            score: table.decoy_weight * health - time_cost(content, state, table, ticks),
            ticks,
        });
    }
    let speed = super::plan::walk_speed(content, state, shooter);
    let ground = super::navigation::Ground::new(content, state, world, shooter)?;
    let (waypoint, distance) = ground.route(shooter.position, goal.point)?;
    let full = super::plan::walk_ticks(distance, speed);
    // A walk that does not end this turn walks until the margin and the time of a shot are left (an intention
    // carries it on); one that leaves too little of the walk for this turn is not worth starting.
    let reserve = table.time_margin_ticks.saturating_add(FOLLOW_UP_TICKS);
    let usable = left.saturating_sub(reserve);
    let ticks = full.min(usable);

    if ticks < MIN_WALK_TICKS.min(full) || usable == 0 {
        return None;
    }
    // A walk that ends with time for a shot is worth that shot too, a little less: the best hit option found so far
    // (or [`EXPECTED_SHOT`]); an approach only when the enemy is then within the tray's reach.
    let best_hit = [CpuGoal::Hit, CpuGoal::Finish]
        .into_iter()
        .filter_map(|kind| cpu.search.options.get(goal_index(kind)).copied().flatten())
        .map(|option| option.score)
        .fold(0.0_f32, f32::max);
    let in_reach_after = match goal.subject {
        CpuSubject::Bot { id } if goal.goal == CpuGoal::Approach => {
            bot(state, id).is_some_and(|enemy| {
                flat_distance(goal.point, enemy.position)
                    <= damage_reach(content, shooter, &cpu.tactics.reach) * 0.95
            })
        }
        _ => goal.goal == CpuGoal::Package,
    };
    let follow_up = if full <= usable && in_reach_after {
        best_hit.max(if goal.goal == CpuGoal::Approach {
            EXPECTED_SHOT
        } else {
            0.0
        }) * 0.8
    } else {
        0.0
    };
    let value = follow_up
        + match goal.goal {
            CpuGoal::Package => table.package_weight,
            CpuGoal::Escape => table.escape_weight,
            CpuGoal::Approach => table.approach_weight,
            _ => 0.0,
        };
    Some(CpuCandidate {
        goal,
        shooter: shooter.id,
        slot: u8::MAX,
        yaw: heading_to(shooter.position, goal.point),
        pitch: shooter.pitch,
        power: 0.0,
        impact: waypoint,
        score: value - time_cost(content, state, table, ticks),
        ticks,
    })
}

/// A fresh search of seat `cpu`: the reach tables of its controlled bot (and of every own bot for a tuning that
/// studies them all) along the heading to `subject`, and `goals` to evaluate once the tables are built.
#[must_use]
pub fn start(
    table: &Tuning,
    content: &ContentPack,
    state: &MatchState,
    cpu: &CpuState,
    subject: Vec3,
    target_bot: u32,
    goals: [Option<CpuGoalSpec>; CPU_MAX_GOALS],
) -> (CpuSearch, [CpuReachTable; CPU_REACH_BOTS]) {
    let controlled = crate::players::controlled_bot(state, cpu.client_id);
    let mut reach = [CpuReachTable::default(); CPU_REACH_BOTS];
    let mut next = 0;
    let others = state.bots.iter().filter(|found| {
        table.every_bot
            && found.client_id == cpu.client_id
            && Some(found.id) != controlled
            && found.decoy_source.is_none()
    });

    for found in controlled
        .and_then(|id| bot(state, id))
        .into_iter()
        .chain(others)
        .filter(|found| found.life == Life::Alive)
    {
        if let Some(slot) = reach.get_mut(next) {
            *slot = table_for(content, found, heading_to(found.position, subject), table);
            next += 1;
        }
    }
    let total = reach.iter().map(|table| table.total).sum();

    (
        CpuSearch {
            target_bot,
            phase: CpuSearchPhase::Table,
            next: 0,
            total,
            goals,
            options: [None; CPU_GOAL_KINDS],
        },
        reach,
    )
}

/// The seat's difficulty's resolution, for tests and the lever readout: power stride and pitches.
#[must_use]
pub fn resolution(difficulty: CpuDifficulty) -> (u8, u8) {
    let table = tuning(difficulty);

    (table.power_stride, table.pitches)
}
