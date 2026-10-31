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
use crate::error::SimError;
use crate::events::{TickEvent, TickEventKind};
use crate::flight::BallisticFlight;
use crate::image::update_images;
use crate::player_move::step_players;
use crate::projectile::ProjectileStep;
use crate::respawn::{remove_player, set_destroyed};
use crate::turn::{
    end_mission, end_turn, next_turn, on_projectile_removed, start_turn, update_wind,
};
use crate::world::{MissionAreaWorld, WorldQuery};

/// The most scheduled events one tick may run; more means events keep scheduling each other with a zero
/// delay.
const MAX_EVENTS_PER_TICK: u32 = 10_000;

/// What the rules read and write during one tick besides the state: the content, the static world, the
/// events being reported and the tick being simulated.
pub struct Ctx<'a> {
    /// The content pack the match runs against.
    pub content: &'a ContentPack,
    /// Static world queries.
    pub world: &'a dyn WorldQuery,
    /// The tick being simulated.
    pub tick: u32,
    /// Events reported so far this tick.
    events: Vec<TickEvent>,
}

impl<'a> Ctx<'a> {
    /// A context for `tick`.
    #[must_use]
    pub const fn new(content: &'a ContentPack, world: &'a dyn WorldQuery, tick: u32) -> Self {
        Self {
            content,
            world,
            tick,
            events: Vec::new(),
        }
    }

    /// Reports `kind` as having happened at simulation millisecond `at_ms`.
    pub fn emit(&mut self, at_ms: SimMs, kind: TickEventKind) {
        self.events.push(TickEvent {
            at_ms,
            tick: self.tick,
            kind,
        });
    }

    /// Takes the events reported so far.
    #[must_use]
    pub fn into_events(self) -> Vec<TickEvent> {
        self.events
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
        }
    }

    /// The bot an event belongs to, for the last tie-break.
    const fn bot(self) -> u32 {
        match self {
            Self::Destroy(id) | Self::Remove(id) => id,
            _ => 0,
        }
    }
}

/// The earliest scheduled event due at or before `limit`.
fn earliest(state: &MatchState, limit: SimMs) -> Option<(SimMs, Due)> {
    let schedules = &state.schedules;
    let mut candidates: Vec<(SimMs, Due)> = Vec::new();

    if let Some(at) = schedules.wind_change {
        candidates.push((at, Due::Wind));
    }
    if let Some(at) = schedules.start_turn {
        candidates.push((at, Due::StartTurn));
    }
    if let Some(at) = schedules.end_turn {
        candidates.push((at, Due::TurnClock));
    }
    if let Some(misc) = schedules.misc {
        candidates.push((misc.at_ms, Due::Misc(misc.action)));
    }
    if let Some(at) = schedules.next_turn {
        candidates.push((at, Due::NextTurn));
    }
    if let Some(at) = schedules.end_mission {
        candidates.push((at, Due::EndMission));
    }
    for bot in &state.bots {
        if let Some(at) = bot.destroy_at_ms {
            candidates.push((at, Due::Destroy(bot.id)));
        }
        if let Some(at) = bot.remove_at_ms {
            candidates.push((at, Due::Remove(bot.id)));
        }
    }
    candidates
        .into_iter()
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
            end_mission(state, ctx, at);
            Ok(())
        }
        Due::Destroy(id) => {
            if let Some(bot) = bot_mut(state, id) {
                bot.destroy_at_ms = None;
            }
            set_destroyed(state, id);
            Ok(())
        }
        Due::Remove(id) => {
            if let Some(bot) = bot_mut(state, id) {
                bot.remove_at_ms = None;
            }
            remove_player(state, ctx, at, id)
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
) -> Result<Vec<TickEvent>, SimError> {
    let next = state.tick.checked_add(1).ok_or(SimError::TimeOverflow)?;

    if inputs.tick != next {
        return Err(SimError::InputTick {
            expected: next,
            got: inputs.tick,
        });
    }
    let now = next
        .checked_mul(content.ruleset.tick_ms)
        .ok_or(SimError::TimeOverflow)?;
    let mut ctx = Ctx::new(content, world, next);

    state.tick = next;
    let shots = update_images(state, &mut ctx, inputs, now)?;

    step_players(state, &mut ctx, inputs, now)?;

    for shot in &shots {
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
    for removed in projectiles.step(&mut ctx, state, now)? {
        on_projectile_removed(state, &mut ctx, now, &removed)?;
    }
    run_due_events(state, &mut ctx, now)?;
    crate::action::equip_inputs(state, content, inputs, now)?;
    Ok(ctx.into_events())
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
) -> Result<Vec<TickEvent>, SimError> {
    let map = content
        .maps
        .get(&state.map_id)
        .ok_or_else(|| SimError::UnknownMap(state.map_id.clone()))?;
    let world = MissionAreaWorld::new(map.mission_area);

    tick_with(content, state, inputs, &world, &BallisticFlight)
}

/// The id of the client whose turn it is, for callers that script inputs.
#[must_use]
pub fn active_client(state: &MatchState) -> Option<u8> {
    turn_client_id(state)
}
