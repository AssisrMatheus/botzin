//! One tuning table per difficulty (spec "Difficulties"): every value a difficulty changes in perception, search,
//! tactics and execution, in one place, lever-tunable in development (the `cpu` lever group) and written back here.
//!
//! [`tuning`] returns the table of a difficulty: the defaults below, or a lever override set through
//! [`set_override`]. The override is per thread (one simulation per WASM instance; one test per thread), is set only
//! by the debug FFI of a local match ([`crate::ffi`], INV-LEVERS-001: a lever never changes what a networked match
//! reads), and is part of no match state, so a match with the defaults is unaffected by it.

use std::cell::Cell;

use botzin_game_schema::state::{CpuDifficulty, CpuGoal};
use serde::{Deserialize, Serialize};

/// What a difficulty changes. Lever-tunable values (spec "Difficulties"), written back here.
// spec: docs/specs/game/cpu-players.md#difficulties
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Tuning {
    /// The largest heading or elevation change per tick, radians.
    pub turn_rate: f32,
    /// The fraction of the remaining error turned per tick before the rate bound (ease-in).
    pub ease: f32,
    /// The fraction of a large turn aimed past the target before correcting (overshoot).
    pub overshoot: f32,
    /// Ticks of thinking at the start of a turn of 15 s (scaled with the room's turn length).
    pub think_ticks: u32,
    /// Extra thinking ticks drawn uniformly in `0..=think_jitter` (scaled like `think_ticks`).
    pub think_jitter: u32,
    /// The largest share of the time left a turn's thinking may take.
    pub think_share: f32,
    /// Trajectory traces per think tick (the per-tick trace budget).
    pub traces_per_tick: u32,
    /// Largest heading and elevation error of a settled shot, radians.
    pub aim_error: f32,
    /// Largest charge error of a settled shot.
    pub power_error: f32,
    /// Chance, in thousandths, of one pause before charging.
    pub hesitate_per_mille: u32,
    /// The longest such pause, ticks.
    pub hesitate_ticks: u32,
    /// Ticks a plan keeps free before the turn clock runs out (larger for lower difficulties).
    pub time_margin_ticks: u32,
    /// How much of the wind the reach table accounts for (0: ignored).
    pub wind_weight: f32,
    /// Largest relative error of the wind speed estimate, fixed for a turn.
    pub wind_speed_error: f32,
    /// Largest error of the wind direction estimate, radians, fixed for a turn.
    pub wind_angle_error: f32,
    /// Largest relative error of the distance to a target, fixed per target (a guess the bracketing corrects).
    pub range_error: f32,
    /// Reach-table power stride in steps of 5 (1: every step; 2: steps of 10).
    pub power_stride: u8,
    /// Reach-table pitches per weapon (2 or 3).
    pub pitches: u8,
    /// Refinement traces per candidate (0: read the table only).
    pub refine: u8,
    /// Read the table row whose landing moves least per step of charge (a steeper, more forgiving descent) instead of
    /// the flattest row that reaches.
    pub steady_rows: bool,
    /// Reach tables and candidates for every own bot (else the controlled bot only).
    pub every_bot: bool,
    /// The goals the difficulty lists (bit `n` for [`CpuGoal`] `n`, [`goal_bit`]).
    pub goals: u16,
    /// Only the nearest enemy is a target.
    pub nearest_only: bool,
    /// The exponent the utility choice applies to each option's share of the best score (higher: surer of the best).
    pub sharpness: u8,
    /// Score per point of damage dealt to an enemy.
    pub damage_weight: f32,
    /// Score of a kill.
    pub kill_weight: f32,
    /// Score of pushing an enemy into a fall, a kill volume or out of the mission area.
    pub knock_weight: f32,
    /// Penalty per point of damage dealt to an own or allied bot.
    pub friendly_weight: f32,
    /// Penalty per unit between the predicted impact and the wanted point.
    pub miss_weight: f32,
    /// Penalty of a plan that takes a whole turn (scaled by its share of the turn).
    pub time_weight: f32,
    /// Score of a wall before the shot, times the danger of the wounded bot.
    pub wall_weight: f32,
    /// Score of a teleport when no shot reaches or a bot is in danger.
    pub teleport_weight: f32,
    /// Score of a care package.
    pub package_weight: f32,
    /// Score of walking away from an edge, times the danger.
    pub escape_weight: f32,
    /// Score of walking toward an enemy when no shot reaches.
    pub approach_weight: f32,
    /// Score of a decoy, times the danger.
    pub decoy_weight: f32,
    /// The health share below which a bot wants a wall.
    pub wall_health: f32,
    /// The health share below which a bot wants a decoy.
    pub decoy_health: f32,
    /// The distance to a fall or the mission edge under which a bot is in danger, units.
    pub edge_margin: f32,
    /// The share of the last miss the next shot at the same target corrects.
    pub bracket_gain: f32,
    /// Chance, in thousandths, of a gesture after a kill.
    pub gesture_per_mille: u32,
}

/// The bit of `goal` in [`Tuning::goals`].
#[must_use]
pub const fn goal_bit(goal: CpuGoal) -> u16 {
    1 << goal_index(goal)
}

/// The index of `goal` in [`botzin_game_schema::state::CpuSearch::options`].
#[must_use]
pub const fn goal_index(goal: CpuGoal) -> usize {
    match goal {
        CpuGoal::Hit => 0,
        CpuGoal::Finish => 1,
        CpuGoal::KnockOff => 2,
        CpuGoal::Wall => 3,
        CpuGoal::Teleport => 4,
        CpuGoal::Package => 5,
        CpuGoal::Escape => 6,
        CpuGoal::Approach => 7,
        CpuGoal::Decoy => 8,
    }
}

/// Every goal kind, in [`goal_index`] order.
pub const GOALS: [CpuGoal; 9] = [
    CpuGoal::Hit,
    CpuGoal::Finish,
    CpuGoal::KnockOff,
    CpuGoal::Wall,
    CpuGoal::Teleport,
    CpuGoal::Package,
    CpuGoal::Escape,
    CpuGoal::Approach,
    CpuGoal::Decoy,
];

/// The defaults of the three difficulties, in [`CpuDifficulty`] order.
// spec: docs/specs/game/cpu-players.md#difficulties
pub const DEFAULTS: [Tuning; 3] = [
    // Novice: nearest enemy, basic weapons, no wind, a coarse table read without refinement, a misjudged range it
    // corrects shot by shot, long uneven thinking, large errors.
    Tuning {
        turn_rate: 0.04,
        ease: 0.25,
        overshoot: 0.15,
        think_ticks: 60,
        think_jitter: 60,
        think_share: 0.4,
        traces_per_tick: 4,
        aim_error: 0.05,
        power_error: 0.06,
        hesitate_per_mille: 500,
        hesitate_ticks: 30,
        time_margin_ticks: 60,
        wind_weight: 0.0,
        wind_speed_error: 0.0,
        wind_angle_error: 0.0,
        range_error: 0.15,
        power_stride: 2,
        pitches: 2,
        refine: 0,
        steady_rows: false,
        every_bot: false,
        goals: goal_bit(CpuGoal::Hit) | goal_bit(CpuGoal::Package) | goal_bit(CpuGoal::Approach),
        nearest_only: true,
        sharpness: 1,
        damage_weight: 1.0,
        kill_weight: 20.0,
        knock_weight: 0.0,
        friendly_weight: 0.5,
        miss_weight: 0.1,
        time_weight: 10.0,
        wall_weight: 0.0,
        teleport_weight: 0.0,
        package_weight: 25.0,
        escape_weight: 0.0,
        approach_weight: 15.0,
        decoy_weight: 0.0,
        wall_health: 0.0,
        decoy_health: 0.0,
        edge_margin: 6.0,
        bracket_gain: 0.7,
        gesture_per_mille: 800,
    },
    // Advanced: weapon choice, cover, teleport, bot switching; an estimated wind, the table at every step, one
    // refinement, medium errors.
    Tuning {
        turn_rate: 0.06,
        ease: 0.35,
        overshoot: 0.08,
        think_ticks: 35,
        think_jitter: 30,
        think_share: 0.3,
        traces_per_tick: 6,
        aim_error: 0.02,
        power_error: 0.03,
        hesitate_per_mille: 250,
        hesitate_ticks: 15,
        time_margin_ticks: 40,
        wind_weight: 1.0,
        wind_speed_error: 0.3,
        wind_angle_error: 0.35,
        range_error: 0.04,
        power_stride: 1,
        pitches: 3,
        refine: 1,
        steady_rows: true,
        every_bot: false,
        goals: goal_bit(CpuGoal::Hit)
            | goal_bit(CpuGoal::Finish)
            | goal_bit(CpuGoal::Wall)
            | goal_bit(CpuGoal::Teleport)
            | goal_bit(CpuGoal::Package)
            | goal_bit(CpuGoal::Escape)
            | goal_bit(CpuGoal::Approach),
        nearest_only: false,
        sharpness: 2,
        damage_weight: 1.0,
        kill_weight: 40.0,
        knock_weight: 20.0,
        friendly_weight: 1.5,
        miss_weight: 0.2,
        time_weight: 15.0,
        wall_weight: 25.0,
        teleport_weight: 40.0,
        package_weight: 20.0,
        escape_weight: 40.0,
        approach_weight: 25.0,
        decoy_weight: 0.0,
        wall_health: 0.35,
        decoy_health: 0.0,
        edge_margin: 6.0,
        bracket_gain: 0.5,
        gesture_per_mille: 400,
    },
    // Pro: almost a cheater: the exact wind and ranges, every goal with every weapon on every own bot, refined to
    // the exact landing, knock-offs, finishing, self-preservation and item combos, near-perfect execution.
    Tuning {
        turn_rate: 0.09,
        ease: 0.5,
        overshoot: 0.0,
        think_ticks: 20,
        think_jitter: 10,
        think_share: 0.2,
        traces_per_tick: 10,
        aim_error: 0.002,
        power_error: 0.003,
        hesitate_per_mille: 50,
        hesitate_ticks: 6,
        time_margin_ticks: 25,
        wind_weight: 1.0,
        wind_speed_error: 0.0,
        wind_angle_error: 0.0,
        range_error: 0.0,
        power_stride: 1,
        pitches: 3,
        refine: 5,
        steady_rows: true,
        every_bot: true,
        goals: 0x01FF,
        nearest_only: false,
        sharpness: 4,
        damage_weight: 1.0,
        kill_weight: 60.0,
        knock_weight: 80.0,
        friendly_weight: 2.0,
        miss_weight: 0.3,
        time_weight: 15.0,
        wall_weight: 30.0,
        teleport_weight: 40.0,
        package_weight: 20.0,
        escape_weight: 60.0,
        approach_weight: 25.0,
        decoy_weight: 25.0,
        wall_health: 0.4,
        decoy_health: 0.25,
        edge_margin: 8.0,
        bracket_gain: 0.25,
        gesture_per_mille: 300,
    },
];

thread_local! {
    /// The lever override of this thread's simulation, when one is set.
    static OVERRIDE: Cell<Option<[Tuning; 3]>> = const { Cell::new(None) };
    /// The JSON the lever group last read ([`write_json`]).
    static JSON: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Writes the tables in force as JSON ([`Tables`]) into this thread's buffer; returns its length.
#[must_use]
pub fn write_json() -> usize {
    JSON.with(|buffer| {
        let mut bytes = buffer.borrow_mut();

        bytes.clear();
        if serde_json::to_writer(&mut *bytes, &Tables::current()).is_err() {
            bytes.clear();
        }
        bytes.len()
    })
}

/// The address of the buffer [`write_json`] filled (valid until the next write).
#[must_use]
pub fn json_ptr() -> *const u8 {
    JSON.with(|buffer| buffer.borrow().as_ptr())
}

/// The index of `difficulty` in [`DEFAULTS`].
const fn index(difficulty: CpuDifficulty) -> usize {
    match difficulty {
        CpuDifficulty::Novice => 0,
        CpuDifficulty::Advanced => 1,
        CpuDifficulty::Pro => 2,
    }
}

/// The tuning of `difficulty`: the lever override when one is set, else the default.
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn tuning(difficulty: CpuDifficulty) -> Tuning {
    let tables = OVERRIDE.with(Cell::get).unwrap_or(DEFAULTS);

    tables
        .get(index(difficulty))
        .copied()
        .unwrap_or(DEFAULTS[0])
}

/// The three tables in force on this thread, in difficulty order.
#[must_use]
pub fn tables() -> [Tuning; 3] {
    OVERRIDE.with(Cell::get).unwrap_or(DEFAULTS)
}

/// Sets (or, with `None`, clears) this thread's lever override. Only the debug FFI of a local match calls it.
pub fn set_override(tables: Option<[Tuning; 3]>) {
    OVERRIDE.with(|cell| cell.set(tables));
}

/// The tables as the `cpu` lever group reads them: `{ "novice": {...}, "advanced": {...}, "pro": {...} }`.
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Tables {
    /// Novice.
    pub novice: Tuning,
    /// Advanced.
    pub advanced: Tuning,
    /// Pro.
    pub pro: Tuning,
}

impl Tables {
    /// The tables in force on this thread.
    #[must_use]
    pub fn current() -> Self {
        let [novice, advanced, pro] = tables();

        Self {
            novice,
            advanced,
            pro,
        }
    }

    /// The tables in difficulty order.
    #[must_use]
    pub const fn into_array(self) -> [Tuning; 3] {
        [self.novice, self.advanced, self.pro]
    }
}

/// Why a lever write was refused.
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// The bytes are not the tables' JSON.
    Malformed,
    /// A value is outside its meaningful range.
    OutOfRange(&'static str),
}

/// Checks that every value of `table` is in its meaningful range (the lever's range).
///
/// # Errors
///
/// [`Refusal::OutOfRange`] naming the first value outside its range.
pub fn check(table: &Tuning) -> Result<(), Refusal> {
    let unit = |value: f32| (0.0..=1.0).contains(&value);
    let non_negative = |value: f32| value.is_finite() && value >= 0.0;

    if !(table.turn_rate > 0.0 && table.turn_rate <= 0.5) {
        return Err(Refusal::OutOfRange("turnRate"));
    }
    if !unit(table.ease) || !unit(table.overshoot) || !unit(table.think_share) {
        return Err(Refusal::OutOfRange("ease, overshoot or thinkShare"));
    }
    if table.traces_per_tick == 0 || table.traces_per_tick > 64 {
        return Err(Refusal::OutOfRange("tracesPerTick"));
    }
    if !(1..=4).contains(&table.power_stride) || !(2..=3).contains(&table.pitches) {
        return Err(Refusal::OutOfRange("powerStride or pitches"));
    }
    if table.sharpness > 8
        || table.refine > 8
        || table.hesitate_per_mille > 1000
        || table.gesture_per_mille > 1000
    {
        return Err(Refusal::OutOfRange("refine or a per-mille chance"));
    }
    let weights = [
        table.aim_error,
        table.power_error,
        table.wind_weight,
        table.wind_speed_error,
        table.wind_angle_error,
        table.range_error,
        table.damage_weight,
        table.kill_weight,
        table.knock_weight,
        table.friendly_weight,
        table.miss_weight,
        table.time_weight,
        table.wall_weight,
        table.teleport_weight,
        table.package_weight,
        table.escape_weight,
        table.approach_weight,
        table.decoy_weight,
        table.edge_margin,
    ];

    if !weights.into_iter().all(non_negative) {
        return Err(Refusal::OutOfRange("a weight or an error is negative"));
    }
    if !unit(table.wall_health) || !unit(table.decoy_health) || !unit(table.bracket_gain) {
        return Err(Refusal::OutOfRange(
            "wallHealth, decoyHealth or bracketGain",
        ));
    }
    Ok(())
}

/// Parses the `cpu` lever group's JSON ([`Tables`]), checks it and sets it as this thread's override.
///
/// # Errors
///
/// [`Refusal`] when the bytes are not the tables or a value is out of range; nothing is set then.
pub fn set_from_json(bytes: &[u8]) -> Result<(), Refusal> {
    let tables: Tables = serde_json::from_slice(bytes).map_err(|_| Refusal::Malformed)?;
    let array = tables.into_array();

    for table in &array {
        check(table)?;
    }
    set_override(Some(array));
    Ok(())
}
