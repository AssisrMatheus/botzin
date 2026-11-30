//! Live match state: everything that changes during play, and nothing else (INV-DATA-001).
//!
//! A state refers to content by id and never copies a definition's values. It is what the rollback ring
//! saves each tick (ADR 0006), so it holds no derived values (`STMod`, the trajectory ceiling) and no
//! presentation state. Every scheduled event of the original scripts is a deadline in simulation
//! milliseconds here (`schedule(...)` becomes an `Option<SimMs>`).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::common::{Attributes, SimMs, Vec3};

/// Implements `Clone` for a state struct field by field, with a `clone_from` that copies into the fields already there,
/// so every `String`, `Vec` and `Option` keeps its allocation (T-305: the rollback ring and the shell's tick copy a whole
/// state every tick). `copy` lists the `Copy` fields and `clone` the others. Both methods name every field without
/// `..`, so a field added to the struct and left out here does not compile instead of being skipped.
///
/// ```ignore
/// state_clone!(InventoryEntry { copy: [count], clone: [item] });
/// ```
macro_rules! state_clone {
    ($ty:ident { copy: [$($copy:ident),* $(,)?], clone: [$($clone:ident),* $(,)?] $(,)? }) => {
        impl Clone for $ty {
            /// A field-by-field copy.
            fn clone(&self) -> Self {
                Self {
                    $($copy: self.$copy,)*
                    $($clone: self.$clone.clone(),)*
                }
            }

            /// Copies `source` into `self` field by field, reusing the storage `self` already holds.
            fn clone_from(&mut self, source: &Self) {
                let Self {
                    $($copy,)*
                    $($clone,)*
                } = self;

                $(*$copy = source.$copy;)*
                $($clone.clone_from(&source.$clone);)*
            }
        }
    };
}

/// One match.
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MatchState {
    /// Version of this schema.
    pub schema_version: u32,
    /// The content pack this state runs against.
    pub content_version: String,
    /// Map key in `ContentPack.maps`.
    pub map_id: String,
    /// Ticks since mission load. Simulation time is `tick × ruleset.tickMs`.
    pub tick: u32,
    /// Seeded random streams.
    pub rng: RngState,
    /// Lobby options, fixed once the match runs.
    pub settings: MatchSettings,
    /// `$Game::RunStage`.
    pub run_stage: RunStage,
    /// The turn loop.
    pub turn: TurnState,
    /// Pending scheduled events.
    pub schedules: Schedules,
    /// Limits computed at mission load.
    pub limits: MatchLimits,
    /// Spawn on any team's sphere (`$Game::TeamMix`), rolled once per match.
    pub team_mix: bool,
    /// Winning team once the verdict is reached.
    pub winner_team: Option<u8>,
    /// Current wind.
    pub wind: WindState,
    /// `PlayingClients`: client ids in turn order, built once per match.
    pub playing_order: Vec<u8>,
    /// Every client that joined the match, dropped ones included (their score still counts).
    pub clients: Vec<ClientState>,
    /// Per spawn sphere (map order): times any client spawned there.
    pub spawn_use: Vec<u32>,
    /// Every bot entity, parked ones included.
    pub bots: Vec<BotState>,
    /// Projectiles in flight.
    pub projectiles: Vec<ProjectileState>,
    /// Field items on the map; `$Game::NumItems` is the length (T-145).
    #[serde(default)]
    pub items: Vec<FieldItemState>,
    /// Persistent `StaticShape` instances created by engineering callbacks.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub walls: Vec<DeployedWall>,
    /// Next entity id to assign; ids are never reused within a match.
    pub next_entity_id: u32,
    /// A dev scenario's held wind (T-164). Absent in every match without a scenario, and then neither serialised nor
    /// hashed, so the state and its hash are the ported rules' own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario_wind: Option<WindHold>,
    /// Sandbox client selected on subsequent turns. Ordinary matches omit this field from their state hash.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loop_turn_client: Option<u8>,
    /// What each CPU seat remembers between ticks (ADR 0061), one entry per CPU client in client-id order. Empty, and
    /// then neither serialised nor hashed, in a match without one.
    // spec: docs/specs/game/cpu-players.md#determinism
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cpus: Vec<CpuState>,
}

/// A scenario's wind (T-164): not a rule of the original. From turn `from_turn` on (`0`: from the match start) the wind
/// is `direction` at `speed` and `updateWind` re-rolls nothing.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WindHold {
    /// Unit direction in the XY plane.
    pub direction: Vec3,
    /// Speed, `0..=255`.
    pub speed: u8,
    /// The first `$Game::TurnNum` the wind holds at; before it the ported rolls run.
    pub from_turn: u32,
}

/// Counter-based random streams: draw `n` of stream `s` is a pure function of `(seed, s, n)`, so a
/// rollback restores the counters and replays the same draws.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RngState {
    /// Match seed, high and low 32 bits, agreed by the peers before tick 0.
    pub seed: [u32; 2],
    /// Draws taken by wind rolls.
    pub wind: u32,
    /// Draws taken by spawn choice and placement.
    pub spawn: u32,
    /// Draws taken by the team shuffle.
    pub turn_order: u32,
    /// Draws taken by the team-mix roll.
    pub team_mix: u32,
    /// Draws taken by the tie verdict.
    pub verdict: u32,
    /// Draws taken by `respawnItems` and `getItemSpawnPoint` (T-145).
    #[serde(default)]
    pub items: u32,
}

/// Lobby options.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MatchSettings {
    /// Turn clock (`$Game::TurnTime`).
    pub turn_time_ms: u32,
    /// Bots per client (`$Game::PlayersPerClient`).
    pub players_per_client: u8,
    /// Wind on (`$Game::Wind`).
    pub wind_enabled: bool,
    /// The room the match is played in, `$Server::MissionType` (T-156): 1 NOVICE, 2 ADVANCED, 3 PRO, 888 G2
    /// (`script:base/client/ui/mainMenuGui.gui:30,47,64`, `base/main.cs:436-438`). It sets the trajectory-aid ceiling and the
    /// content generation (`script:base/server/game.cs:414-416`, `server/server.cs:27-35`). A setup without it is a
    /// NOVICE match (owner decision 2026-11-07).
    #[serde(default = "default_mission_type", serialize_with = "serialize_room")]
    pub mission_type: u16,
}

/// Preserve the original single-byte room encoding used by replay hashes. The G2 room
/// (base/main.cs:5) requires the extended numeric representation.
fn serialize_room<S: serde::Serializer>(
    value: impl std::borrow::Borrow<u16>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    let value = *value.borrow();
    if let Ok(room) = u8::try_from(value) {
        serializer.serialize_u8(room)
    } else {
        serializer.serialize_u16(value)
    }
}

/// NOVICE, the room a setup without `missionType` plays in.
const fn default_mission_type() -> u16 {
    1
}

/// `$Game::RunStage`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RunStage {
    /// 0: lobby or loading.
    Lobby,
    /// 1: every client ready; turns run.
    Running,
    /// 2: verdict reached; waiting for `endMission`.
    Over,
}

/// The turn loop.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TurnState {
    /// Current phase (`research/game-rules.md`, "One turn as phases and transitions").
    pub phase: TurnPhase,
    /// `$Game::TurnNum`.
    pub turn_num: u32,
    /// `$Game::RoundNum`.
    pub round_num: u32,
    /// `$Game::TurnClient` as an index into `playingOrder`.
    pub turn_client: Option<u8>,
    /// `$Game::FireClient` as a client id.
    pub fire_client: Option<u8>,
    /// The projectile the turn waits for (`follow`).
    pub followed_projectile: Option<u32>,
    /// The camera's bot target when the turn client's selected bot changed without changing its control object.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spectated_bot: Option<u32>,
    /// The client whose Player control survives the verdict until the mission ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verdict_player_client: Option<u8>,
    /// The clock-ending warning was sent this turn.
    pub clock_warning_sent: bool,
}

/// Turn phases. Charging is not a phase: it is the active bot's image in `power`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TurnPhase {
    /// Mission loaded, waiting `delaysMs.start`.
    Pending,
    /// `nextTurn` ran; bots locked for `delaysMs.turnStart`.
    Starting,
    /// `startTurn` ran; the clock runs and the active client moves, aims and charges.
    Active,
    /// `onStartFire` ran; clock cancelled, waiting for the image's `StartFire` timeout.
    Releasing,
    /// `onFire` ran; projectiles in flight.
    Flying,
    /// `endTurn` ran; waiting `delaysMs.turnEnd`.
    Ending,
    /// Verdict reached.
    Over,
}

/// Pending scheduled events, as deadlines in simulation milliseconds.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Schedules {
    /// `$Game::StartSchedule` (`startTurn`).
    pub start_turn: Option<SimMs>,
    /// `$Game::TurnSchedule` (`endTurn` when the clock expires).
    pub end_turn: Option<SimMs>,
    /// `$Game::MiscSchedule`: the clock warning, the fallback `nextTurn` armed by `onStartFire`, or the `endTurn`
    /// armed when the followed projectile is removed (`ProjectileData::onRemove`).
    pub misc: Option<MiscSchedule>,
    /// `nextTurn` after the start delay or after `endTurn`. The original keeps it in `$Game::MiscSchedule`, so
    /// every cancel of that variable clears this deadline and `endMission` too (`packages/sim`).
    pub next_turn: Option<SimMs>,
    /// `$Game::WindSchedule` (`updateWind`).
    pub wind_change: Option<SimMs>,
    /// `endMission` after the verdict (also cleared by every cancel of `$Game::MiscSchedule`).
    pub end_mission: Option<SimMs>,
}

/// What `$Game::MiscSchedule` will run.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MiscSchedule {
    /// Deadline.
    pub at_ms: SimMs,
    /// Action.
    pub action: MiscAction,
}

/// Actions of `$Game::MiscSchedule`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MiscAction {
    /// `sendClockEnding`.
    ClockWarning,
    /// `nextTurn` (fallback when a shot never fires).
    NextTurn,
    /// `endTurn`, armed `endTurnTime` (default `delaysMs.turnEnd`) after the followed projectile is removed.
    EndTurn,
}

/// Limits computed at mission load.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MatchLimits {
    /// `$Game::InitialNumClients`.
    pub initial_num_clients: u8,
    /// `$Game::ScoreLimit`.
    pub score_limit: i32,
    /// `$Game::RoundLimit`.
    pub round_limit: u32,
}

/// Wind: a horizontal unit direction times an integer speed (0 when off).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WindState {
    /// Unit direction in the XY plane.
    pub direction: Vec3,
    /// Speed, 0 or `wind.minSpeed..=wind.maxSpeed`; the wind velocity is `direction × speed`.
    pub speed: u8,
}

/// How well a CPU seat plays (ADR 0061). The room and the setup document name it `novice`, `advanced` or `pro`.
// spec: docs/specs/game/cpu-players.md#seat
#[derive(
    Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize,
)]
#[serde(rename_all = "camelCase")]
pub enum CpuDifficulty {
    /// Generation 1 equipment, no wind, a rough guess corrected shot by shot.
    Novice,
    /// Generation 1 equipment, an estimated wind, a coarse simulated search.
    Advanced,
    /// Generation 1 or 2 equipment, the exact wind, a fine simulated search.
    Pro,
}

/// The memory of one CPU seat (ADR 0061): everything it keeps between ticks, so a snapshot and a rollback carry it.
/// The decision tree writes [`CpuState::plan`] and [`CpuState::shot`]; the executor turns the plan into one input
/// per tick and reports progress here.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuState {
    /// The client the seat plays.
    pub client_id: u8,
    /// Its difficulty.
    pub difficulty: CpuDifficulty,
    /// Draws taken from the seat's decision stream (`cpu_decision`, keyed by the match seed and the seat).
    pub draws: u32,
    /// The tick at which the current plan is decided again even if it has not finished.
    pub next_decision_tick: u32,
    /// The `$Game::TurnNum` the plan, the shot and the search belong to; a new turn clears them.
    pub turn_num: u32,
    /// What the seat is doing.
    pub plan: CpuPlan,
    /// The shot the seat settled on this turn, once the search found one.
    pub shot: Option<CpuShot>,
    /// The shot search in progress, spread over the think ticks.
    pub search: CpuSearch,
    /// The seat released a shot this turn.
    pub fired: bool,
    /// The shot in flight the seat watches to learn its miss.
    pub watch: Option<CpuWatch>,
    /// Where the previous shot landed relative to its target (impact minus target), when it is known.
    pub last_miss: Option<Vec3>,
    /// What the seat means to do over several turns, when anything (owner, 2026-11-30).
    // spec: docs/specs/game/cpu-players.md#intentions-across-turns
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intention: Option<CpuIntention>,
    /// What the seat's trees keep for the turn and between turns beyond the plan (T-521): the reach tables, the
    /// chosen course, the bracketing correction and the kill count it reacts to.
    // spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
    #[serde(default, skip_serializing_if = "CpuTactics::is_empty")]
    pub tactics: CpuTactics,
}

/// The most own bots a CPU seat keeps a reach table for.
pub const CPU_REACH_BOTS: usize = 2;

/// Rows of a reach table: four weapons of three pitches each.
pub const CPU_REACH_ROWS: usize = 12;

/// Cells of a reach-table row: power steps of 5, `0, 5, ... 100` (owner, 2026-11-30).
pub const CPU_REACH_CELLS: usize = 21;

/// A reach-table cell no shot reaches (the flight ended without an armed hit).
pub const CPU_REACH_NONE: u16 = u16::MAX;

/// The most goals a CPU seat lists for one evaluation.
pub const CPU_MAX_GOALS: usize = 12;

/// The goal kinds ([`CpuGoal`]), the length of [`CpuSearch::options`].
pub const CPU_GOAL_KINDS: usize = 9;

/// What a CPU seat remembers for its trees beyond the plan (T-521; ADR 0061).
// spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuTactics {
    /// The turn's reach tables, one per own bot.
    #[serde(default)]
    pub reach: [CpuReachTable; CPU_REACH_BOTS],
    /// The candidate the seat chose this turn and is carrying out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub course: Option<CpuCourse>,
    /// The bracketing correction learnt from the last shots at one target.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adjust: Option<CpuAdjust>,
    /// The client's kills the seat has already reacted to.
    #[serde(default)]
    pub kills_seen: u32,
    /// The seat made a kill it has not celebrated yet (a gesture after a kill).
    #[serde(default)]
    pub celebrate: bool,
    /// The seat placed a wall this turn.
    #[serde(default)]
    pub walled: bool,
}

impl CpuTactics {
    /// Whether nothing is kept (the field is then left out of the serialised state).
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// Where each tray weapon of one own bot lands, at power steps of 5 for a few pitches, along one heading (owner,
/// 2026-11-30; spec "Choosing a weapon and where to shoot").
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuReachTable {
    /// The bot the table is for (0: unused).
    pub bot: u32,
    /// Its position when the table was built.
    pub origin: Vec3,
    /// The heading under study, radians, as `BotState::yaw` stores it.
    pub heading: f32,
    /// The tray slot of each weapon's rows (`u8::MAX`: no weapon); rows `3 w .. 3 w + 3` are weapon `w`.
    pub slots: [u8; 4],
    /// Cells traced so far, in row-major order.
    pub built: u16,
    /// Cells to trace.
    pub total: u16,
    /// The landing distance along the heading of each cell, tenths of a unit ([`CPU_REACH_NONE`]: no landing).
    pub ranges: [[u16; CPU_REACH_CELLS]; CPU_REACH_ROWS],
}

impl Default for CpuReachTable {
    fn default() -> Self {
        Self {
            bot: 0,
            origin: [0.0; 3],
            heading: 0.0,
            slots: [u8::MAX; 4],
            built: 0,
            total: 0,
            ranges: [[CPU_REACH_NONE; CPU_REACH_CELLS]; CPU_REACH_ROWS],
        }
    }
}

/// What a CPU goal is for (spec "Choosing a weapon and where to shoot").
#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CpuGoal {
    /// Damage an enemy.
    #[default]
    Hit,
    /// Kill a weak enemy.
    Finish,
    /// Land beside an enemy so the blast pushes it into a fall, a kill volume or out of the mission area.
    KnockOff,
    /// Put a wall between a threat and a wounded own bot (the turn goes on).
    Wall,
    /// Teleport an own bot to a spot (closer to the enemy, or out of danger).
    Teleport,
    /// Walk to a field item (a care package).
    Package,
    /// Walk away from an edge or a kill volume.
    Escape,
    /// Walk toward an enemy for a line of fire.
    Approach,
    /// Leave a decoy.
    Decoy,
}

/// A goal the situation offers: its kind, what it is about and the impact point it wants.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuGoalSpec {
    /// The kind.
    pub goal: CpuGoal,
    /// What it is about.
    pub subject: CpuSubject,
    /// The wanted impact point (or the walk's destination).
    pub point: Vec3,
}

/// A scored (goal, weapon, shot) candidate, or a walk.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuCandidate {
    /// The goal.
    pub goal: CpuGoalSpec,
    /// The own bot that acts.
    pub shooter: u32,
    /// The tray slot of the weapon (`u8::MAX`: a walk).
    pub slot: u8,
    /// Heading, radians.
    pub yaw: f32,
    /// Elevation, radians.
    pub pitch: f32,
    /// Charge, `0..=1`.
    pub power: f32,
    /// The predicted impact point (a walk's destination).
    pub impact: Vec3,
    /// The score (higher is better).
    pub score: f32,
    /// The estimated ticks to carry it out.
    pub ticks: u32,
}

/// The candidate a CPU seat chose and how far it carried it out.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuCourse {
    /// The chosen candidate.
    pub pick: CpuCandidate,
    /// The last tick of its walk, or of the whole course.
    pub deadline_tick: u32,
    /// The seat already paused once before charging.
    pub hesitated: bool,
    /// The course's walk started.
    pub walking: bool,
}

/// A bracketing correction: where the seat's last shots at one target landed, folded into an offset of the wanted
/// impact point (spec "Difficulties": a guess corrected shot by shot).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuAdjust {
    /// The target.
    pub target_bot: u32,
    /// The shooter's position when the correction was learnt.
    pub origin: Vec3,
    /// The target's position then.
    pub target: Vec3,
    /// The offset along the line of fire to add to the wanted distance (negative: shorter).
    pub along: f32,
    /// The offset across the line of fire, to the shooter's left positive.
    pub lateral: f32,
    /// Shots folded in.
    pub shots: u8,
}

/// How far a CPU seat's evaluation went.
#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CpuSearchPhase {
    /// Nothing started this turn.
    #[default]
    Idle,
    /// Building the reach tables.
    Table,
    /// Evaluating the goals' candidates.
    Goals,
    /// Every candidate evaluated.
    Done,
}

/// A CPU seat's goal that one turn cannot finish (owner, 2026-11-30): reach a care package or a firing spot, close on an
/// enemy, push one toward an edge. It persists across turns and is re-checked against the present before it continues.
// spec: docs/specs/game/cpu-players.md#intentions-across-turns
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuIntention {
    /// What kind of goal it is.
    pub kind: CpuIntentionKind,
    /// What it is about.
    pub subject: CpuSubject,
    /// The bot that carries it out.
    pub carrier: u32,
    /// The tick it was formed.
    pub formed_tick: u32,
    /// The `$Game::TurnNum` it was formed in.
    pub formed_turn: u32,
    /// The world as it was when the intention was formed or last refreshed.
    pub record: CpuIntentionRecord,
}

/// The kinds of [`CpuIntention`].
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CpuIntentionKind {
    /// Walk the carrier to a field item (a care package).
    ReachItem,
    /// Walk the carrier to a point (a firing spot).
    ReachPoint,
    /// Bring the carrier closer to an enemy bot (walking or teleporting).
    CloseOnEnemy,
    /// Push an enemy bot toward a fall or a kill volume, shot after shot.
    PushEnemy,
}

/// What a [`CpuIntention`] is about.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(
    deny_unknown_fields,
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum CpuSubject {
    /// A bot, by entity id.
    Bot {
        /// The bot's entity id.
        id: u32,
    },
    /// A field item, by entity id.
    Item {
        /// The item's entity id.
        id: u32,
    },
    /// A point in the world.
    Point {
        /// The point.
        position: Vec3,
    },
}

/// What the world looked like when a [`CpuIntention`] was formed or last refreshed.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuIntentionRecord {
    /// The subject's position.
    pub subject_position: Vec3,
    /// The subject's hit points (a bot's; 0 for an item or a point).
    pub subject_health: f32,
    /// The carrier's position.
    pub carrier_position: Vec3,
}

/// A CPU seat's plan: the decision tree's output, executed one tick at a time (ADR 0061, Decision 4).
// spec: docs/specs/game/cpu-players.md#decision-and-execution
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(
    deny_unknown_fields,
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum CpuPlan {
    /// Nothing planned: the next tick decides.
    Idle,
    /// Think until `until_tick`, running the shot search on each tick.
    Think {
        /// The first tick at which thinking may end.
        until_tick: u32,
    },
    /// Walk towards a point on the ground, giving up at `deadline_tick`.
    Walk {
        /// The destination, world `x, y`.
        to: [f32; 2],
        /// The last tick of the walk.
        deadline_tick: u32,
    },
    /// Switch to the next bot (`tabPlayers`).
    SwitchBot,
    /// Equip a tray slot.
    Equip {
        /// The tray slot.
        slot: u8,
    },
    /// Turn the bot to a heading and an elevation, at the difficulty's turn rate.
    Aim {
        /// Target heading, radians, as `BotState::yaw` stores it.
        yaw: f32,
        /// Target elevation, radians, as `BotState::pitch` stores it.
        pitch: f32,
    },
    /// Hold the trigger until the charge reaches `power`, then release it.
    Charge {
        /// Target charge, `0..=1`.
        power: f32,
    },
    /// Play a gesture.
    Gesture {
        /// Gesture number, 1 to 10.
        number: u8,
    },
    /// Do nothing until `until_tick`.
    Wait {
        /// The tick the wait ends.
        until_tick: u32,
    },
}

/// A shot a CPU seat can take: the weapon slot, the aim, the charge and what the trace predicted.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuShot {
    /// The bot aimed at.
    pub target_bot: u32,
    /// The tray slot of the weapon.
    pub slot: u8,
    /// Heading, radians.
    pub yaw: f32,
    /// Elevation, radians.
    pub pitch: f32,
    /// Charge, `0..=1`.
    pub power: f32,
    /// The search's score of the shot (higher is better).
    pub score: f32,
    /// The predicted impact point.
    pub impact: Vec3,
}

/// The shot search of the current turn: which candidate comes next and the best one so far.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuSearch {
    /// The bot whose heading the reach tables study, or 0 before a search starts.
    pub target_bot: u32,
    /// The phase.
    #[serde(default)]
    pub phase: CpuSearchPhase,
    /// Work items done in the phase (table cells traced, or goal candidates evaluated).
    pub next: u16,
    /// Work items of the phase.
    pub total: u16,
    /// The goals listed for the evaluation, in order.
    #[serde(default)]
    pub goals: [Option<CpuGoalSpec>; CPU_MAX_GOALS],
    /// The best candidate of each goal kind ([`CpuGoal`] order).
    #[serde(default)]
    pub options: [Option<CpuCandidate>; CPU_GOAL_KINDS],
}

/// A projectile a CPU seat watches until it lands, to learn its miss.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CpuWatch {
    /// The projectile's entity id, once it is known.
    pub projectile: Option<u32>,
    /// The target's position when the shot was released.
    pub target: Vec3,
    /// The projectile's last position seen.
    pub last: Vec3,
    /// The bot aimed at (0: unknown).
    #[serde(default)]
    pub target_bot: u32,
    /// The shooter's position at the release.
    #[serde(default)]
    pub origin: Vec3,
}

/// One client (a player's connection).
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ClientState {
    /// Client id, unique in the match.
    pub id: u8,
    /// Team (1 or 2).
    pub team: u8,
    /// First client to join; may start the match.
    pub is_admin: bool,
    /// Still connected. A dropped client's score still counts for its team.
    pub connected: bool,
    /// Ready in the lobby (`lobbyReady`); cleared when the match ends.
    pub ready: bool,
    /// Account attributes added to the bot's (`BaseST` and so on; 0 offline).
    pub base_attributes: Attributes,
    /// The client's player name, `nameBase` (`GameConnection::setPlayerName`,
    /// `script:base/server/clientConnection.cs:199`): unique among the match's clients, at least 3 characters.
    /// Every bot of the client is named from it (`BotState.name`). Empty in a state written before T-114.
    #[serde(default)]
    pub name_base: String,
    /// Selected bot, a key in `ContentPack.bots`.
    pub bot_def: String,
    /// Enabled items, keys in `ContentPack.weapons` (equipped at spawn) or `ContentPack.drones` (passive).
    pub items: Vec<String>,
    /// Score.
    pub score: i32,
    /// Enemy kills (`numKills`).
    pub kills: u32,
    /// `numSpawns`: the per-client divisor of the spawn score. The original never raises it (`%this.numSpaws++`,
    /// `game.cs:1142`, is a typo of this field), so `packages/sim` keeps it 0 and the per-client term of the
    /// score is never added.
    pub num_spawns: u32,
    /// Per spawn sphere (map order): times this client spawned there.
    pub spawn_history: Vec<u32>,
    /// Live bot entity ids of this client (`numPlayers` is the length).
    pub bots: Vec<u32>,
    /// Parked bot entity ids, reused on respawn (`removedPlayers`).
    pub parked_bots: Vec<u32>,
    /// `%client.Player`: the bot this client controls (`script:base/server/game.cs:1032 "%this.Player = %player"`).
    /// It can name a parked bot: `removePlayer` keeps the pointer when `tabPlayers` fails. T-144.
    #[serde(default)]
    pub player: Option<u32>,
    /// `%client.playerNum`: the slot `tabPlayers` last chose (`script:base/server/game.cs:1033`). T-144.
    #[serde(default)]
    pub player_num: u8,
}

/// One bot entity.
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the original player and controller flags vary independently in rollback state"
)]
pub struct BotState {
    /// Entity id.
    pub id: u32,
    /// Owning client id.
    pub client_id: u8,
    /// `%player.num`, the client's slot the bot sits in (`script:base/server/game.cs:724 "%player.num = %i"`); a parked
    /// bot keeps it, because `removedPlayers[i]` is indexed by slot (`:766`). T-144.
    #[serde(default)]
    pub slot: u8,
    /// Key in `ContentPack.bots`.
    pub def_id: String,
    /// The shape name the nameplate shows, `nameBase @ " (" @ (slot + 1) @ ")"`, set when the client takes the bot
    /// (`GameConnection::addPlayer`, `script:base/server/game.cs:719`). Empty in a state written before T-114.
    #[serde(default)]
    pub name: String,
    /// Damage state.
    pub life: Life,
    /// Damage level, `0..=maxDamage`.
    pub damage: f32,
    /// Damage accumulated by `Armor::onDamage` and the pending `Player::calcDamage` deadline (T-343).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage_display: Option<DamageDisplay>,
    /// Original player cloned by `createDecoy`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decoy_source: Option<u32>,
    /// Scripted teleport or deletion fade, including its scheduled transform.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engineering_fade: Option<EngineeringFade>,
    /// Position.
    pub position: Vec3,
    /// Velocity.
    pub velocity: Vec3,
    /// Body heading, radians.
    pub yaw: f32,
    /// Aim elevation, radians.
    pub pitch: f32,
    /// Relative head heading and absolute head elevation in simulation signs (Player+0x83c/+0x840).
    /// Omitted at rest when the head follows the weapon exactly.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eye_angles: Option<[f32; 2]>,
    /// Camera position is zero for the controlled player's first-person Move (bin:0x4cd906).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub first_person: bool,
    /// Movement disabled (`disableMove`, from `lockPlayers`).
    pub move_locked: bool,
    /// Mounted weapon, a key in `ContentPack.weapons`, or `null`.
    pub mounted_weapon: Option<String>,
    /// Inventory counts.
    pub inventory: Vec<InventoryEntry>,
    /// The mounted weapon's image.
    pub image: ImageState,
    /// Last damage taken, for kill credit and messages.
    pub last_damage: Option<LastDamage>,
    /// Client that last pushed this bot (`lastImpulse[client]`).
    pub last_impulse_client: Option<u8>,
    /// Deadline of the switch to `destroyed`.
    pub destroy_at_ms: Option<SimMs>,
    /// Deadline of removal from the client (`onRemove`).
    pub remove_at_ms: Option<SimMs>,
    /// End of the respawn fade-in.
    pub fade_until_ms: Option<SimMs>,
    /// `Player::inLiquid`: the box was in a liquid at the last `updateMove` (`player.cc:1661`). T-144.
    #[serde(default)]
    pub in_liquid: bool,
    /// Deadline of the next `setDamageDt` call of a bot in lava (`%obj.damageSchedule`, `script:base/server/shapeBase.cs:36`).
    #[serde(default)]
    pub liquid_damage_at_ms: Option<SimMs>,
    /// `Player::mState == RecoverState`, the hard-landing recovery (T-049, `bin:0x4a1100`, `bin:0x4adc80`).
    pub recovering: bool,
    /// `Player::mRecoverTicks` (`+0x8d8`): ticks left in the recovery state.
    pub recover_ticks: u32,
    /// `Player::mReversePending` (`+0x8dc`): ticks of the reverse recovery that follows `recoverTicks`.
    pub reverse_pending: u32,
    /// `ShapeBase::mRepairReserve`: damage `applyRepair` queued and `processTick` has not yet taken off (T-145).
    #[serde(default)]
    pub repair_reserve: f32,
    /// `Player::mJumpDelay` (`+0x878`): ticks until the next jump is allowed.
    pub jump_delay: u32,
    /// `Player::mJumpSurfaceLastContact` (`+0x88c`): ticks since the bot last touched a jump surface.
    pub jump_surface_last_contact: u32,
    /// `Player::mJumpSurfaceNormal` (`+0x880`): the normal of the last jump surface touched.
    pub jump_surface_normal: Vec3,
    /// The player's action thread: which sequence it plays and how many server ticks it has run since it was last set
    /// (T-086 (a), `Player::setActionThread` `bin:0x4a4de0`, `Player::processTick` `bin:0x4b0120`).
    pub action: ActionThread,
    /// Engine action-thread playback and selection state (T-101).
    #[serde(default)]
    pub action_playback: ActionPlayback,
}

/// Which `root` and `look` sequence pair a bot's action thread plays (T-086 (a)).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ActionPose {
    /// `root` (a cyclic 150-key idle loop of 10.0333 s) and `look`: the pose after spawn and after
    /// `Player::setNormalAnim` (`script:base/server/player.cs:1517`).
    Root,
    /// `shotrifleroot` (every key equal: a static pose) and `shotriflelook`: the pose after `Player::setItemAnim("rifle")`
    /// (`script:base/server/player.cs:1506`, run by `Player::equipItem`, `player.cs:1445`).
    ShotRifle,
    /// `shotbackpackroot` and `shotbackpacklook`, Bot01 DSQ sequence indices 12/13.
    ShotBackpack,
    /// `shotpistolroot` and `shotpistollook`, Bot01 DSQ sequence indices 14/15.
    ShotPistol,
    /// `shotlauncherroot` and `shotlauncherlook`, Bot01 DSQ sequence indices 16/17.
    ShotLauncher,
}

/// A player's action thread, as far as the muzzle point needs it (T-086 (a)).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionThread {
    /// The sequence pair it plays.
    pub pose: ActionPose,
    /// Player updates since the last action change (`bin:0x4a4f1c`, `bin:0x4b054a`). This counter is
    /// not the shape thread's position: root changes and transitions have their own starting positions.
    pub ticks: u32,
}

/// The server action thread and the state used to select its next sequence (`bin:0x4a4ff0`).
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent original engine flags are rollback state"
)]
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ActionPlayback {
    /// The current action index (`Player+0x8a8`); 511 is the null action.
    pub action: u16,
    /// The active shape sequence index.
    pub sequence: u16,
    /// Position of the active sequence, excluding any transition position.
    pub position: f32,
    /// Transition progress returned by `getPos` while a transition is active.
    pub transition_position: f32,
    /// Transition duration in seconds.
    pub transition_duration: f32,
    /// Whether a transition is active.
    pub transitioning: bool,
    /// Signed thread playback rate.
    pub time_scale: f32,
    /// Object updates before another action may be picked.
    pub delay: i32,
    /// Whether the server advances the action thread.
    pub animate: bool,
    /// Whether the current action runs forward.
    pub forward: bool,
    /// The action waits until it reaches its endpoint.
    pub wait: bool,
    /// The action is held at its endpoint.
    pub hold: bool,
    /// Consecutive updates without traction contact.
    pub contact_ticks: u32,
    /// Falling flag from `updateMove`.
    pub falling: bool,
    /// Jumping flag from `updateMove`.
    pub jumping: bool,
    /// Updates left before the player counts as idle (`Player+0x82c`, set to 4 by the stop-moving callback `bin:0x4a2e60`,
    /// counted down once per update by `Player::processTick` `bin:0x4b0712..0x4b0725`, cleared by `bin:0x4a2df0`).
    #[serde(default)]
    pub idle_countdown: u32,
    /// The last `setImageMovingState(slot, flag)` call of this update (`bin:0x4d1e10`), not yet applied to the mounted
    /// image: `Some(true)` from `bin:0x4a2df0`, `Some(false)` when the idle countdown ends.
    #[serde(default)]
    pub pending_moving: Option<bool>,
}

impl Default for ActionPlayback {
    /// A newly constructed thread before the first action is selected.
    fn default() -> Self {
        Self {
            action: 511,
            sequence: 0,
            position: 0.0,
            transition_position: 0.0,
            transition_duration: 0.25,
            transitioning: false,
            time_scale: 1.0,
            delay: 0,
            animate: false,
            forward: true,
            wait: false,
            hold: false,
            contact_ticks: 0,
            falling: false,
            jumping: false,
            idle_countdown: 0,
            pending_moving: None,
        }
    }
}

/// Damage state of a bot.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Life {
    /// `Enabled`.
    Alive,
    /// `Dead` / `Disabled`, before `Destroyed`.
    Dead,
    /// `Destroyed`.
    Destroyed,
    /// Removed from its client and parked for reuse (`Hide`).
    Parked,
}

/// One inventory slot.
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct InventoryEntry {
    /// Item: a weapon key, or `<weapon>Ammo`.
    pub item: String,
    /// Count, clamped to the item's maximum.
    pub count: u16,
}

/// A weapon image's state machine and charge.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the moving, trigger, charging and held animation flags vary independently"
)]
pub struct ImageState {
    /// Current state.
    pub state: ImageStateName,
    /// Deadline of the state's timeout, if it has one.
    pub timeout_at_ms: Option<SimMs>,
    /// The held image clip ended at a distinct reload socket (bin:0x4d530c..0x4d5314).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub at_reload_socket: bool,
    /// Current power, `0..=1`.
    pub power: f32,
    /// Power copied when the shot fires (`getImageLastPower`).
    pub last_power: f32,
    /// Power is accumulating.
    pub charging: bool,
    /// Trigger held.
    pub trigger_down: bool,
    /// The slot's moving flag (`image + 0x2c`, set by `setImageMovingState` `bin:0x4d1e10`): the player's action is not
    /// the root action. `stateTransitionOnMoving` and `stateTransitionOnIdle` read it (`bin:0x4d51f0`).
    #[serde(default)]
    pub moving: bool,
    /// Muzzle point and vector sampled on entry to `StartFire` (`script:base/server/weapon.cs:88 "%obj.getMuzzlePoint"`).
    #[serde(default)]
    pub muzzle_sample: Option<MuzzleSample>,
}

/// The muzzle data retained by `WeaponImage::onStartFire` until the later `onFire` callback.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MuzzleSample {
    /// World-space muzzle point.
    pub point: Vec3,
    /// World-space muzzle direction.
    pub vector: Vec3,
}

/// Image states used by the MVP weapons.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImageStateName {
    /// `Preactivate`.
    Preactivate,
    /// `Activate`.
    Activate,
    /// `Ready`.
    Ready,
    /// `Power`: charging.
    Power,
    /// `StartFire`: released, waiting to fire.
    StartFire,
    /// `Fire`.
    Fire,
    /// `Reload`.
    Reload,
    /// `NoAmmo`.
    NoAmmo,
    /// `DryFire`.
    DryFire,
    /// `Moving`: entered while the player's action is not the root action (`stateTransitionOnMoving`), left on idle
    /// (`script:base/server/weapons/singlecannon.cs:289-292`). Appended last so the earlier codes keep their value.
    Moving,
}

/// The last hit recorded by `Armor::Damage`.
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LastDamage {
    /// Amount applied.
    pub amount: f32,
    /// Client of the source, if any.
    pub source_client: Option<u8>,
    /// Damage type (`SingleCannonProjectile`, `DeepWater`, `MissionArea`, `Impact`).
    pub damage_type: String,
    /// How it was dealt.
    pub kind: DamageKind,
}

/// How damage was dealt.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DamageKind {
    /// Projectile touched the shape.
    Direct,
    /// Explosion.
    Radius,
    /// Falling impact.
    Impact,
    /// Kill volume or mission edge.
    Environment,
}

/// One projectile in flight.
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ProjectileState {
    /// Entity id.
    pub id: u32,
    /// Key in `ContentPack.weapons`.
    pub weapon_id: String,
    /// Shooter's client id.
    pub owner_client: u8,
    /// Shooter's bot entity id.
    pub owner_bot: u32,
    /// Position.
    pub position: Vec3,
    /// Initial position for the first interpolated render frame. Simulation and replay hashes do not read it.
    #[serde(skip)]
    pub launch_position: Option<Vec3>,
    /// Velocity.
    pub velocity: Vec3,
    /// Launch time. A projectile of a volley whose time has not come yet is pending and does not move.
    pub spawned_at_ms: SimMs,
    /// Object ticks run since launch (`Projectile` `+0x79c`, `bin:0x4b5a90`): raised by one at each tick entry and
    /// by the `MissionArea` clamp; the projectile is deleted when it reaches the lifetime in ticks.
    pub counter: u32,
    /// When the projectile hit something and exploded (`Projectile::explode`): it stops moving, stays hidden and
    /// is deleted `DeleteWaitTime` later (`HYPOTHESIS`, T-047). `null` while it flies.
    pub exploded_at_ms: Option<SimMs>,
    /// The turn waits for this projectile.
    pub follow: bool,
    /// Scheduled volley round awaiting the source velocity read in `WeaponImage::shootFrom`.
    /// Older saves already include the velocity inherited at fire time.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pending_inheritance: bool,
    /// `GuidedProjectile`’s commanded velocity (+0x864), which actual velocity approaches each controlled tick.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guided_velocity: Option<Vec3>,
}

/// A field item: an `Item` object created by `respawnItems` (`script:base/server/game.cs:1564`), non-static, so it
/// falls to the ground and is deleted when picked up (T-145).
#[derive(Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FieldItemState {
    /// Entity id.
    pub id: u32,
    /// When `respawnItems` made it: its fade-in (`startFade("500", "100", "0")`) counts from here.
    pub created_at_ms: SimMs,
    /// Key in `ContentPack.field_items.defs`.
    pub item: String,
    /// Position of the shape's origin (the bottom of its box).
    pub position: Vec3,
    /// Velocity.
    pub velocity: Vec3,
    /// `Item::mAtRest`: the engine skips resting items.
    pub at_rest: bool,
    /// `Item::mAtRestCounter`.
    pub at_rest_counter: u32,
    /// `%obj.picked` of a `BoobyTrap`: it has gone off and cannot be picked again.
    pub picked: bool,
    /// When the item is deleted (`%obj.schedule("500", delete)`), or `null`.
    pub delete_at_ms: Option<SimMs>,
}

/// A static wall placed by `WallPistolProjectile::onCollision`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DeployedWall {
    /// Stable entity ID.
    pub id: u32,
    /// Registered item that supplied its model and collision faces.
    pub item_id: u32,
    /// Impact position.
    pub position: Vec3,
    /// Shooter heading at impact.
    pub yaw: f32,
}

/// The 500 ms fade-out, 100 ms delay and 500 ms fade-in of the engineering scripts.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EngineeringFade {
    /// Simulation time of the initial `startFade` call.
    pub start_ms: SimMs,
    /// A new decoy begins fully hidden.
    pub hidden: bool,
    /// Source removal deletes the decoy when fade-out completes.
    pub delete: bool,
    /// Position to apply after fade-out; cleared immediately on delivery.
    pub destination: Option<Vec3>,
    /// `setTransform` replaces yaw; `setPosition` preserves it.
    pub yaw: Option<f32>,
}

state_clone!(MatchState {
    copy: [
        schema_version,
        tick,
        rng,
        settings,
        run_stage,
        turn,
        schedules,
        limits,
        team_mix,
        winner_team,
        wind,
        next_entity_id,
        scenario_wind,
        loop_turn_client
    ],
    clone: [
        content_version,
        map_id,
        playing_order,
        clients,
        spawn_use,
        bots,
        projectiles,
        items,
        walls,
        cpus
    ],
});

state_clone!(ClientState {
    copy: [
        id,
        team,
        is_admin,
        connected,
        ready,
        base_attributes,
        score,
        kills,
        num_spawns,
        player,
        player_num
    ],
    clone: [name_base, bot_def, items, spawn_history, bots, parked_bots],
});

/// Server-side state of the bot's damage text schedule.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DamageDisplay {
    /// Sum of the signed damage callbacks since the last display.
    pub accumulated: f64,
    /// Millisecond at which the scheduled display is due.
    pub due_ms: SimMs,
}

state_clone!(BotState {
    copy: [
        id,
        client_id,
        slot,
        life,
        damage,
        damage_display,
        decoy_source,
        engineering_fade,
        position,
        velocity,
        yaw,
        pitch,
        eye_angles,
        first_person,
        move_locked,
        image,
        last_impulse_client,
        destroy_at_ms,
        remove_at_ms,
        fade_until_ms,
        in_liquid,
        liquid_damage_at_ms,
        recovering,
        recover_ticks,
        reverse_pending,
        repair_reserve,
        jump_delay,
        jump_surface_last_contact,
        jump_surface_normal,
        action,
        action_playback
    ],
    clone: [def_id, name, mounted_weapon, inventory, last_damage],
});

state_clone!(InventoryEntry {
    copy: [count],
    clone: [item],
});

state_clone!(LastDamage {
    copy: [amount, source_client, kind],
    clone: [damage_type],
});

state_clone!(ProjectileState {
    copy: [
        id,
        owner_client,
        owner_bot,
        position,
        velocity,
        spawned_at_ms,
        launch_position,
        pending_inheritance,
        guided_velocity,
        counter,
        exploded_at_ms,
        follow
    ],
    clone: [weapon_id],
});

state_clone!(FieldItemState {
    copy: [
        id,
        created_at_ms,
        position,
        velocity,
        at_rest,
        at_rest_counter,
        picked,
        delete_at_ms
    ],
    clone: [item],
});
