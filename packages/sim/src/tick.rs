//! The tick: object tick, projectile tick, then the events due (ADR 0011, Decision 1; order from T-005 (d)).
//!
//! `tick(content, state, inputs)` is a function of its three arguments plus the static world and the
//! projectile stepper, both of which hold no state (INV-DATA-001, INV-NET-002). Simulation time is
//! `tick × tickMs` in integer milliseconds; no clock, no globals.

use botzin_game_schema::common::SimMs;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::{MatchState, MiscAction};

use crate::access::{bot_mut, turn_client_id};
use crate::collide::CollisionScratch;
use crate::error::SimError;
use crate::events::{TickEvent, TickEventKind};
use crate::flight::{BallisticFlight, ExplosionScratch};
use crate::image::update_images;
use crate::player_move::step_players;
use crate::projectile::{ProjectileStep, RemovedProjectile, Shot};
use crate::respawn::{remove_player, set_destroyed};
use crate::turn::{
    end_mission, end_turn, next_turn, on_projectile_removed, start_turn, update_wind,
};
use crate::world::{MissionAreaWorld, WorldQuery};

/// The most scheduled events one tick may run; more means events keep scheduling each other with a zero
/// delay.
const MAX_EVENTS_PER_TICK: u32 = 10_000;

/// Keeps a reusable string without growing a full pool.
fn recycle_string(pool: &mut Vec<String>, value: String) {
    if pool.len() < pool.capacity() {
        pool.push(value);
    }
}

/// Returns the text an event carries (a weapon key or a damage type) to the pool.
fn recycle_event_text(pool: &mut Vec<String>, kind: TickEventKind) {
    match kind {
        TickEventKind::Game(
            botzin_game_schema::snapshot::GameEvent::ShotFired { weapon_id, .. }
            | botzin_game_schema::snapshot::GameEvent::WeaponEquipped { weapon_id, .. }
            | botzin_game_schema::snapshot::GameEvent::Explosion { weapon_id, .. },
        ) => {
            recycle_string(pool, weapon_id);
        }
        TickEventKind::Game(botzin_game_schema::snapshot::GameEvent::Damaged {
            damage_type,
            ..
        }) => {
            recycle_string(pool, damage_type);
        }
        _ => {}
    }
}

/// What the rules read and write during one tick besides the state: the content, the static world, the
/// events being reported and the tick being simulated.
pub struct Ctx<'a> {
    /// The content pack the match runs against.
    pub content: &'a ContentPack,
    /// Static world queries.
    pub world: &'a dyn WorldQuery,
    /// The tick being simulated.
    pub tick: u32,
    /// Move from the active client for an object controlled in flight.
    pub(crate) projectile_move: Option<botzin_game_schema::input::ClientInput>,
    /// Events reported so far this tick.
    events: EventStorage<'a>,
    /// Reusable text buffers supplied by the tick caller.
    strings: Option<&'a mut Vec<String>>,
    /// Reusable removed-projectile buffer.
    removed: Option<&'a mut Vec<RemovedProjectile>>,
    /// Scratch flags for spawn selection.
    blocked: Option<&'a mut Vec<bool>>,
    /// Explosion query storage.
    explosion: Option<&'a mut ExplosionScratch>,
    /// Collision query workspace.
    collision: Option<&'a mut CollisionScratch>,
}

/// Storage for events, either owned by setup or supplied by a tick caller.
enum EventStorage<'a> {
    /// Setup and direct callers own this buffer.
    Owned(Vec<TickEvent>),
    /// A tick borrows its caller's buffer.
    Borrowed(&'a mut Vec<TickEvent>),
}

impl<'a> Ctx<'a> {
    /// A context for `tick`.
    #[must_use]
    pub const fn new(content: &'a ContentPack, world: &'a dyn WorldQuery, tick: u32) -> Self {
        Self {
            content,
            world,
            tick,
            projectile_move: None,
            events: EventStorage::Owned(Vec::new()),
            strings: None,
            removed: None,
            blocked: None,
            explosion: None,
            collision: None,
        }
    }

    /// Creates a context that writes into a caller-owned event buffer.
    #[expect(
        clippy::too_many_arguments,
        reason = "the context borrows distinct caller-owned buffers"
    )]
    fn with_events(
        content: &'a ContentPack,
        world: &'a dyn WorldQuery,
        tick: u32,
        events: &'a mut Vec<TickEvent>,
        strings: &'a mut Vec<String>,
        removed: &'a mut Vec<RemovedProjectile>,
        blocked: &'a mut Vec<bool>,
        explosion: &'a mut ExplosionScratch,
        collision: &'a mut CollisionScratch,
    ) -> Self {
        Self {
            content,
            world,
            tick,
            projectile_move: None,
            events: EventStorage::Borrowed(events),
            strings: Some(strings),
            removed: Some(removed),
            blocked: Some(blocked),
            explosion: Some(explosion),
            collision: Some(collision),
        }
    }

    /// Copies text into a reusable string, or allocates for contexts without scratch.
    pub fn copy_text(&mut self, value: &str) -> String {
        let mut output = self
            .strings
            .as_mut()
            .and_then(|pool| pool.pop())
            .unwrap_or_default();
        output.clear();
        output.push_str(value);
        output
    }

    /// Returns a no-longer-needed text buffer to the caller's pool.
    pub fn recycle_text(&mut self, value: String) {
        if let Some(pool) = &mut self.strings {
            recycle_string(pool, value);
        }
    }

    /// Borrows the caller's removed-projectile storage by moving it temporarily.
    pub fn take_removed(&mut self) -> Vec<RemovedProjectile> {
        self.removed
            .as_mut()
            .map_or_else(Vec::new, |buffer| std::mem::take(buffer))
    }

    /// Returns the emptied removed-projectile storage to the caller.
    pub fn return_removed(&mut self, buffer: Vec<RemovedProjectile>) {
        if let Some(target) = &mut self.removed {
            **target = buffer;
        }
    }

    /// Takes reusable flags for the spawn search.
    pub fn take_spawn_flags(&mut self, count: usize) -> Vec<bool> {
        let mut flags = self
            .blocked
            .as_mut()
            .map_or_else(Vec::new, |flags| std::mem::take(flags));
        flags.clear();
        flags.resize(count, false);
        flags
    }

    /// Returns spawn flags after the search.
    pub fn return_spawn_flags(&mut self, flags: Vec<bool>) {
        if let Some(target) = &mut self.blocked {
            **target = flags;
        }
    }

    /// Takes reusable explosion-search storage.
    pub(crate) fn take_explosion(&mut self) -> ExplosionScratch {
        self.explosion
            .as_mut()
            .map_or_else(ExplosionScratch::default, |scratch| std::mem::take(scratch))
    }

    /// Returns explosion-search storage to its owner.
    pub(crate) fn return_explosion(&mut self, scratch: ExplosionScratch) {
        if let Some(target) = &mut self.explosion {
            **target = scratch;
        }
    }

    /// Takes the caller's movement collision scratch.
    pub(crate) fn take_collision(&mut self) -> CollisionScratch {
        self.collision
            .as_mut()
            .map_or_else(CollisionScratch::default, |scratch| std::mem::take(scratch))
    }

    /// Returns movement collision scratch to its owner.
    pub(crate) fn return_collision(&mut self, scratch: CollisionScratch) {
        if let Some(target) = &mut self.collision {
            **target = scratch;
        }
    }

    /// Reports `kind` as having happened at simulation millisecond `at_ms`.
    pub fn emit(&mut self, at_ms: SimMs, kind: TickEventKind) {
        let events = match &mut self.events {
            EventStorage::Owned(events) => events,
            EventStorage::Borrowed(events) => events,
        };
        events.push(TickEvent {
            at_ms,
            tick: self.tick,
            kind,
        });
    }

    /// Takes the events reported so far.
    #[must_use]
    pub fn into_events(self) -> Vec<TickEvent> {
        match self.events {
            EventStorage::Owned(events) => events,
            EventStorage::Borrowed(events) => std::mem::take(events),
        }
    }

    /// The simulation time of the state's current tick.
    #[must_use]
    pub fn tick_ms(&self, state: &MatchState) -> SimMs {
        state.tick.saturating_mul(self.content.ruleset.tick_ms)
    }
}

/// A scheduled event.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Due {
    /// `updateWind`.
    Wind,
    /// `startTurn`.
    StartTurn,
    /// `endTurn` from the turn clock (`$Game::TurnSchedule`).
    TurnClock,
    /// `$Game::MiscSchedule`.
    Misc(MiscAction),
    /// The ordinary `nextTurn`.
    NextTurn,
    /// `endMission`.
    EndMission,
    /// `setDamageState(Destroyed)` of a bot.
    Destroy(u32),
    /// `Armor::onRemove` of a bot.
    Remove(u32),
    /// `ShapeBase::setDamageDt` of a bot in lava.
    LiquidDamage(u32),
    /// `%obj.schedule("500", delete)` of a booby trap that went off.
    ItemDelete(u32),
    /// The bot's scheduled `Player::calcDamage`.
    DamageDisplay(u32),
}

impl Due {
    /// Tie-break order for events due at the same millisecond (fixed, so every peer agrees). The original pops equal
    /// times last-posted-first (T-005 (d), `bin:0x450063`); the state has no posting order, so this stays a fixed order.
    const fn order(self) -> u8 {
        match self {
            Self::Wind => 0,
            Self::StartTurn => 1,
            Self::TurnClock => 2,
            Self::Misc(_) => 3,
            Self::NextTurn => 4,
            Self::EndMission => 5,
            Self::Destroy(_) => 6,
            Self::Remove(_) => 7,
            Self::LiquidDamage(_) => 8,
            Self::ItemDelete(_) => 9,
            Self::DamageDisplay(_) => 10,
        }
    }

    /// The bot an event belongs to, for the last tie-break.
    const fn bot(self) -> u32 {
        match self {
            Self::Destroy(id)
            | Self::Remove(id)
            | Self::LiquidDamage(id)
            | Self::ItemDelete(id)
            | Self::DamageDisplay(id) => id,
            _ => 0,
        }
    }
}

/// The earliest scheduled event due at or before `limit`.
fn earliest(state: &MatchState, limit: SimMs) -> Option<(SimMs, Due)> {
    let schedules = &state.schedules;
    let candidates = [
        schedules.wind_change.map(|at| (at, Due::Wind)),
        schedules.start_turn.map(|at| (at, Due::StartTurn)),
        schedules.end_turn.map(|at| (at, Due::TurnClock)),
        schedules
            .misc
            .map(|misc| (misc.at_ms, Due::Misc(misc.action))),
        schedules.next_turn.map(|at| (at, Due::NextTurn)),
        schedules.end_mission.map(|at| (at, Due::EndMission)),
    ];
    candidates
        .into_iter()
        .flatten()
        .chain(state.bots.iter().flat_map(|bot| {
            [
                bot.destroy_at_ms.map(|at| (at, Due::Destroy(bot.id))),
                bot.remove_at_ms.map(|at| (at, Due::Remove(bot.id))),
                bot.liquid_damage_at_ms
                    .map(|at| (at, Due::LiquidDamage(bot.id))),
                bot.damage_display
                    .map(|display| (display.due_ms, Due::DamageDisplay(bot.id))),
            ]
            .into_iter()
            .flatten()
        }))
        .chain(
            state
                .items
                .iter()
                .filter_map(|item| item.delete_at_ms.map(|at| (at, Due::ItemDelete(item.id)))),
        )
        .filter(|(at, _)| *at <= limit)
        .min_by_key(|(at, due)| (*at, due.order(), due.bot()))
}

/// Runs one scheduled event: clears its slot (the event is consumed), then the script function, with the
/// event's own deadline as the current time (`Sim::advanceToTime` sets the time to each event's time).
fn run(state: &mut MatchState, ctx: &mut Ctx<'_>, at: SimMs, due: Due) -> Result<(), SimError> {
    match due {
        Due::Wind => {
            state.schedules.wind_change = None;
            update_wind(state, ctx, at)
        }
        Due::StartTurn => {
            state.schedules.start_turn = None;
            start_turn(state, ctx, at);
            Ok(())
        }
        Due::TurnClock => {
            state.schedules.end_turn = None;
            end_turn(state, ctx, at)
        }
        Due::Misc(action) => {
            state.schedules.misc = None;
            match action {
                MiscAction::ClockWarning => {
                    ctx.emit(
                        at,
                        TickEventKind::Game(botzin_game_schema::snapshot::GameEvent::ClockWarning),
                    );
                    state.turn.clock_warning_sent = true;
                    Ok(())
                }
                MiscAction::NextTurn => next_turn(state, ctx, at),
                MiscAction::EndTurn => end_turn(state, ctx, at),
            }
        }
        Due::NextTurn => {
            state.schedules.next_turn = None;
            next_turn(state, ctx, at)
        }
        Due::EndMission => {
            state.schedules.end_mission = None;
            end_mission(state, ctx, at)
        }
        Due::Destroy(id) => {
            if let Some(bot) = bot_mut(state, id) {
                bot.destroy_at_ms = None;
            }
            set_destroyed(state, ctx, at, id);
            Ok(())
        }
        Due::Remove(id) => {
            if let Some(bot) = bot_mut(state, id) {
                bot.remove_at_ms = None;
            }
            remove_player(state, ctx, at, id)
        }
        Due::LiquidDamage(id) => crate::liquid::damage_dt(state, ctx, at, id),
        Due::DamageDisplay(id) => {
            if let Some(bot) = bot_mut(state, id) {
                crate::combat_feedback::flush(bot, ctx, at);
            }
            Ok(())
        }
        Due::ItemDelete(id) => {
            crate::field_items::delete_item(state, ctx, id);
            Ok(())
        }
    }
}

/// Runs every scheduled event due by `limit`, earliest first.
fn run_due_events(state: &mut MatchState, ctx: &mut Ctx<'_>, limit: SimMs) -> Result<(), SimError> {
    for _ in 0..MAX_EVENTS_PER_TICK {
        let Some((at, due)) = earliest(state, limit) else {
            return Ok(());
        };

        run(state, ctx, at, due)?;
    }
    Err(SimError::EventStorm(MAX_EVENTS_PER_TICK))
}

/// Reusable buffers owned by the tick caller. Events are replaced at the next tick.
#[derive(Debug)]
pub struct TickBuffers {
    /// Events emitted by the last tick.
    pub events: Vec<TickEvent>,
    /// Shots waiting for the projectile phase.
    shots: Vec<Shot>,
    /// Recycled text used by events, shots, and projectiles.
    strings: Vec<String>,
    /// Projectiles removed during a tick.
    removed: Vec<RemovedProjectile>,
    /// Spawn-selection flags.
    blocked: Vec<bool>,
    /// Explosion search workspace.
    explosion: ExplosionScratch,
    /// Movement collision workspace.
    collision: CollisionScratch,
    /// The tick's inputs with the CPU seats' own ([`crate::cpu::merge_inputs`]).
    cpu_inputs: TickInputs,
    /// Local CPU lever tables, owned by this run only.
    pub(crate) cpu_tuning: Option<Box<[crate::cpu::tuning::Tuning; 3]>>,
}

/// Room for one input per client of the largest room, so merging the CPU seats' inputs allocates nothing.
const MERGED_INPUTS: usize = 16;

impl TickBuffers {
    /// Returns the text of an event a caller moved out of [`TickBuffers::events`] to the pool, as the next tick does for
    /// the events it finds there (T-305: callers that keep a tick's events move them instead of copying them).
    pub fn recycle_event(&mut self, kind: TickEventKind) {
        recycle_event_text(&mut self.strings, kind);
    }

    /// Number of currently free text buffers, used by the match-restart pool check.
    #[cfg(test)]
    pub(crate) fn free_strings(&self) -> usize {
        self.strings.len()
    }

    /// Preallocates reusable tick storage; callers size it for their match's content and limits.
    #[must_use]
    pub fn new(capacity: usize, text_capacity: usize, spawn_count: usize) -> Self {
        Self {
            events: Vec::with_capacity(capacity),
            shots: Vec::with_capacity(capacity),
            strings: (0..capacity)
                .map(|_| String::with_capacity(text_capacity))
                .collect(),
            removed: Vec::with_capacity(capacity),
            blocked: Vec::with_capacity(spawn_count),
            explosion: ExplosionScratch::new(capacity),
            collision: CollisionScratch::new(capacity),
            cpu_tuning: None,
            cpu_inputs: TickInputs {
                tick: 0,
                inputs: Vec::with_capacity(MERGED_INPUTS),
            },
        }
    }
}

/// Applies one debug command to a local match's state after its latest tick (T-183, `crate::debug_commands`): the events it
/// reports are appended to `buffers.events`, stamped with the state's tick.
///
/// # Errors
///
/// [`SimError`] when the command names a bot or item the match lacks.
pub fn apply_debug_command(
    content: &ContentPack,
    state: &mut MatchState,
    world: &dyn WorldQuery,
    buffers: &mut TickBuffers,
    command: &botzin_game_schema::input::DebugCommand,
) -> Result<(), SimError> {
    let TickBuffers {
        events,
        strings,
        removed,
        blocked,
        explosion,
        collision,
        ..
    } = buffers;
    let now = state
        .tick
        .checked_mul(content.ruleset.tick_ms)
        .ok_or(SimError::TimeOverflow)?;
    let mut ctx = Ctx::with_events(
        content, world, state.tick, events, strings, removed, blocked, explosion, collision,
    );

    crate::debug_commands::apply(state, &mut ctx, now, command)
}

/// Removes a client that left the match on purpose (`GameConnection::onClientLeaveGame`, [`crate::respawn::leave_client`])
/// right after the tick just run, with the tick's buffers: the rollback session applies an agreed departure this way, so
/// it is part of the hashed state and of every re-simulation. Its events join that tick's.
///
/// # Errors
///
/// [`SimError`] when the state is inconsistent or the time overflows.
// spec: docs/specs/game/scenes/match.md#reconnecting
pub fn apply_leave_client(
    content: &ContentPack,
    state: &mut MatchState,
    world: &dyn WorldQuery,
    buffers: &mut TickBuffers,
    client_id: u8,
) -> Result<(), SimError> {
    let TickBuffers {
        events,
        strings,
        removed,
        blocked,
        explosion,
        collision,
        ..
    } = buffers;
    let now = state
        .tick
        .checked_mul(content.ruleset.tick_ms)
        .ok_or(SimError::TimeOverflow)?;
    let mut ctx = Ctx::with_events(
        content, world, state.tick, events, strings, removed, blocked, explosion, collision,
    );

    crate::respawn::leave_client(state, &mut ctx, now, client_id)
}

/// Advances `state` by one tick with an explicit world and projectile stepper.
///
/// Order within a tick (T-005 (d), recovered from the engine: `bin:0x4966c0` runs `serverProcess` (`ProcessList::
/// advanceServerTime` `bin:0x48df70`, one `advanceObjects` per 32 ms tick) *before* `Sim::advanceTime`
/// (`bin:0x450190`); `docs/research/sim-core.md`, "Tick order"): the image update of every bot (triggers, charge,
/// `onStartFire`, `onFire`); the movement of every bot (T-049: `updateState`, `updateMove`, `updatePos`, the physics
/// section of the original's `Player::processTick`, which runs after the weapon image update there); the projectile
/// tick, and the `onRemove` of what it removed; then the scheduled events due by the tick's time, in deadline order,
/// each with its own deadline as the current time. So an event due inside a tick is seen by the next tick's objects
/// (a `lockPlayers("0")` at 6000 ms unlocks tick 189, not tick 188).
///
/// Deviations kept, each a `HYPOTHESIS` with a task: events with equal deadlines run in the fixed order of
/// `Due::order` (the engine pops them last-posted-first, `bin:0x450063`; the state does not record posting order);
/// a shot is created in the object phase and steps in the same tick (the engine creates it in the event phase,
/// `shootFrom` is a scheduled event, so its first projectile tick is the next one: the flight goldens were fitted to
/// the current behaviour); and the process-list order of players against projectiles (a camera pointed at the shot
/// can pull the projectile ahead of the bots from 800 ms into the flight, `docs/research/sim-core.md`) is not modelled.
///
/// # Errors
///
/// [`SimError::InputTick`] when `inputs.tick` is not `state.tick + 1`, and any [`SimError`] the rules raise
/// for an inconsistent state.
pub fn tick_with(
    content: &ContentPack,
    state: &mut MatchState,
    inputs: &TickInputs,
    world: &dyn WorldQuery,
    projectiles: &dyn ProjectileStep,
    buffers: &mut TickBuffers,
) -> Result<(), SimError> {
    let TickBuffers {
        events,
        shots,
        strings,
        removed,
        blocked,
        explosion,
        collision,
        cpu_inputs,
        cpu_tuning,
    } = buffers;
    let next = state.tick.checked_add(1).ok_or(SimError::TimeOverflow)?;

    if inputs.tick != next {
        return Err(SimError::InputTick {
            expected: next,
            got: inputs.tick,
        });
    }
    // The CPU seats play from the state the tick starts with; outside inputs for them are dropped (ADR 0061).
    // spec: docs/specs/game/cpu-players.md#seat
    let inputs: &TickInputs = if state.cpus.is_empty() {
        inputs
    } else {
        crate::cpu::merge_inputs(
            cpu_tuning
                .as_deref()
                .unwrap_or(&crate::cpu::tuning::DEFAULTS),
            content,
            state,
            world,
            inputs,
            next,
            cpu_inputs,
        );
        cpu_inputs
    };
    let now = next
        .checked_mul(content.ruleset.tick_ms)
        .ok_or(SimError::TimeOverflow)?;
    for event in events.drain(..) {
        recycle_event_text(strings, event.kind);
    }
    for shot in shots.drain(..) {
        recycle_string(strings, shot.weapon_id);
    }
    let mut ctx = Ctx::with_events(
        content, world, next, events, strings, removed, blocked, explosion, collision,
    );

    state.tick = next;
    for input in &inputs.inputs {
        if !crate::input_legality::on_lattice(input) {
            ctx.emit(
                now,
                TickEventKind::InputClamped {
                    client_id: input.client_id,
                },
            );
        }
    }
    // `ShapeBase::processTick` repairs before the image and the movement of the same object (T-145).
    crate::field_items::repair_bots(state, &mut ctx);
    update_images(state, &mut ctx, inputs, now, shots)?;

    step_players(state, &mut ctx, inputs, now)?;
    crate::field_items::pickup_items(state, &mut ctx, now)?;
    crate::field_items::step_items(state, &ctx);

    for shot in shots.iter() {
        projectiles.fire(&mut ctx, state, shot, now)?;
        if shot.follows
            && let Some(id) = state
                .projectiles
                .iter()
                .rev()
                .find(|projectile| projectile.follow && projectile.owner_bot == shot.bot_id)
                .map(|projectile| projectile.id)
        {
            state.turn.followed_projectile = Some(id);
        }
    }
    ctx.projectile_move = turn_client_id(state)
        .and_then(|id| inputs.inputs.iter().find(|input| input.client_id == id))
        .copied();
    let mut removed = projectiles.step(&mut ctx, state, now)?;
    for projectile in removed.drain(..) {
        on_projectile_removed(state, &mut ctx, now, &projectile)?;
        ctx.recycle_text(projectile.weapon_id);
    }
    ctx.return_removed(removed);
    crate::engineering::step(state, now);
    run_due_events(state, &mut ctx, now)?;
    crate::action::equip_inputs(state, &mut ctx, inputs, now)?;
    Ok(())
}

/// `tick(&ContentPack, &mut MatchState, &TickInputs)` of ADR 0011: [`tick_with`] over the map's mission area
/// and the real projectile stepper ([`BallisticFlight`]); with no terrain nothing stops a shell before its
/// lifetime, so use [`tick_with`] and a terrain world for a match with hits.
///
/// # Errors
///
/// As [`tick_with`], plus [`SimError::UnknownMap`] when the state's map is not in the content.
pub fn tick(
    content: &ContentPack,
    state: &mut MatchState,
    inputs: &TickInputs,
    buffers: &mut TickBuffers,
) -> Result<(), SimError> {
    let map = content
        .maps
        .get(&state.map_id)
        .ok_or_else(|| SimError::UnknownMap(state.map_id.clone()))?;
    let world = MissionAreaWorld::new(map.mission_area);

    tick_with(content, state, inputs, &world, &BallisticFlight, buffers)
}

/// The id of the client whose turn it is, for callers that script inputs.
#[must_use]
pub fn active_client(state: &MatchState) -> Option<u8> {
    turn_client_id(state)
}
