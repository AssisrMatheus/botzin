//! CPU players (ADR 0061): seats of a match the simulation plays by itself, on every peer, as a pure function of the
//! match state.
//!
//! Each tick, before anything else runs, `merge_inputs` drops every input supplied from outside for a CPU seat and
//! computes the seat's own: it updates what the seat observed, ticks the seat's behaviour tree when a decision is due
//! ([`brain`], over the generic engine [`bt`] and the lazy blackboard [`perception`]), and turns the plan into one
//! `ClientInput` ([`executor`], which also runs the budgeted shot [`search`]). Everything the seat remembers is its
//! [`CpuState`] in the match state, so snapshots and rollback re-simulations carry it, and randomness comes only from
//! the seat's own counter streams, keyed by the match seed and the client id. [`loadout`] rolls the seats' bots, items
//! and attributes at match start.

pub mod brain;
pub mod bt;
pub mod executor;
pub mod intention;
pub mod loadout;
mod navigation;
pub mod perception;
pub mod plan;
pub mod roles;
pub mod search;
pub mod tuning;

#[cfg(test)]
mod behaviours;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tournament;

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{CpuAdjust, CpuPlan, CpuSearch, CpuState, MatchState};
use botzin_log::Value;

use crate::world::WorldQuery;

use self::bt::{TraceBuffer, tick as tick_tree};

/// Key of the seats' `cpu_decision` streams (with the client id, [`seat_key`]). At or above `1 << 63`, so it never
/// meets a [`crate::rng::Stream`] id.
pub(crate) const DECISION_KEY: u64 = 0xC0C0_0000_4350_5544;

/// Key of the seats' `cpu_loadout` streams (with the client id, [`seat_key`]).
pub(crate) const LOADOUT_KEY: u64 = 0xC0C0_0000_4350_554C;

/// The stream key of seat `client_id` from a base key: two seats never share a stream.
// spec: docs/specs/game/cpu-players.md#determinism
#[must_use]
pub const fn seat_key(base: u64, client_id: u8) -> u64 {
    base ^ ((client_id as u64) << 32)
}

/// Events a decision trace keeps.
const TRACE_EVENTS: usize = 128;

/// Whether `client_id` is a CPU seat of the match.
#[must_use]
pub fn is_cpu(state: &MatchState, client_id: u8) -> bool {
    state.cpus.iter().any(|cpu| cpu.client_id == client_id)
}

/// The client ids of the match's people (every client that is not a CPU seat), ascending.
#[must_use]
pub fn human_ids(state: &MatchState) -> Vec<u8> {
    let mut ids: Vec<u8> = state
        .clients
        .iter()
        .map(|client| client.id)
        .filter(|id| !is_cpu(state, *id))
        .collect();

    ids.sort_unstable();
    ids
}

/// The memory of each CPU seat of `clients` at match start, in client-id order.
#[must_use]
pub(crate) fn seats(clients: &[crate::setup::ClientSetup]) -> Vec<CpuState> {
    let mut seats: Vec<CpuState> = clients
        .iter()
        .filter_map(|client| {
            client.cpu.map(|difficulty| CpuState {
                client_id: client.id,
                difficulty,
                draws: 0,
                next_decision_tick: 0,
                turn_num: 0,
                plan: CpuPlan::Idle,
                shot: None,
                search: CpuSearch::default(),
                fired: false,
                watch: None,
                last_miss: None,
                intention: None,
                tactics: botzin_game_schema::state::CpuTactics::default(),
            })
        })
        .collect();

    seats.sort_by_key(|cpu| cpu.client_id);
    seats
}

/// Fills `out` with the inputs tick `tick` runs with: every input of `inputs` except those for a CPU seat, then the
/// input each CPU seat computes, in client-id order. Advances every seat's memory. Allocates nothing once `out` has
/// room for every client.
// spec: docs/specs/game/cpu-players.md#seat
pub(crate) fn merge_inputs(
    tables: &[tuning::Tuning; 3],
    content: &ContentPack,
    state: &mut MatchState,
    world: &dyn WorldQuery,
    inputs: &TickInputs,
    tick: u32,
    out: &mut TickInputs,
) {
    out.tick = inputs.tick;
    out.inputs.clear();
    out.inputs.extend(
        inputs
            .inputs
            .iter()
            .filter(|input| !is_cpu(state, input.client_id))
            .copied(),
    );
    for index in 0..state.cpus.len() {
        if let Some(input) = step_seat(tables, content, state, world, index, tick) {
            out.inputs.push(input);
        }
    }
    out.inputs.sort_unstable_by_key(|input| input.client_id);
}

/// One CPU seat's tick: observe, decide when due, execute. `None` when the seat has left the match.
fn step_seat(
    tables: &[tuning::Tuning; 3],
    content: &ContentPack,
    state: &mut MatchState,
    world: &dyn WorldQuery,
    index: usize,
    tick: u32,
) -> Option<ClientInput> {
    let mut cpu = state.cpus.get(index).copied()?;

    if !crate::access::client(state, cpu.client_id).is_some_and(|client| client.connected) {
        return None;
    }
    let table = tuning::select(tables, cpu.difficulty);
    observe(table, state, &mut cpu);
    if decision_due(state, &cpu, tick) {
        decide(table, content, state, world, &mut cpu, tick);
    }
    let input = executor::execute(table, content, state, world, &mut cpu, tick);

    if let Some(slot) = state.cpus.get_mut(index) {
        *slot = cpu;
    }
    Some(input)
}

/// Updates what the seat knows from the state: a new turn clears the turn's plan, shot, search, course and tables;
/// a kill of its client since the last look is one to celebrate; a watched shot that landed becomes the last miss
/// and folds into the bracketing correction ([`bracket`]).
fn observe(table: &tuning::Tuning, state: &MatchState, cpu: &mut CpuState) {
    if cpu.turn_num != state.turn.turn_num {
        cpu.turn_num = state.turn.turn_num;
        cpu.shot = None;
        cpu.search = CpuSearch::default();
        cpu.fired = false;
        cpu.tactics.course = None;
        cpu.tactics.walled = false;
        cpu.tactics.reach = Default::default();
        if !matches!(cpu.plan, CpuPlan::Wait { .. }) {
            cpu.plan = CpuPlan::Idle;
        }
    }
    let kills = crate::access::client(state, cpu.client_id).map_or(0, |owner| owner.kills);

    if kills > cpu.tactics.kills_seen {
        cpu.tactics.celebrate = true;
    }
    cpu.tactics.kills_seen = kills;
    let Some(mut watch) = cpu.watch else {
        return;
    };
    let projectile = match watch.projectile {
        Some(id) => state.projectiles.iter().find(|shot| shot.id == id),
        None => state
            .projectiles
            .iter()
            .filter(|shot| shot.owner_client == cpu.client_id)
            .max_by_key(|shot| shot.id),
    };
    let landed = match projectile {
        Some(shot) if shot.exploded_at_ms.is_none() => {
            watch.projectile = Some(shot.id);
            watch.last = shot.position;
            cpu.watch = Some(watch);
            None
        }
        Some(shot) => Some(shot.position),
        None if watch.projectile.is_some() => Some(watch.last),
        // Not launched yet: the image fires a little after the release. A turn that ends without one drops it.
        None if state.turn.fire_client.is_none() && cpu.turn_num != state.turn.turn_num => {
            cpu.watch = None;
            None
        }
        None => None,
    };

    if let Some(point) = landed {
        cpu.last_miss = Some(crate::fmath::sub(point, watch.target));
        cpu.watch = None;
        bracket(table, state, cpu, &watch, point);
    }
}

/// Folds a landed shot into the seat's bracketing correction (spec "Difficulties": a guess corrected shot by shot):
/// the miss along and across the line of fire, times the tuning's gain, moves the offset of the next shot at the same
/// target from about the same spots; a new target or a moved shooter or target starts a new correction.
// spec: docs/specs/game/cpu-players.md#difficulties
fn bracket(
    table: &tuning::Tuning,
    state: &MatchState,
    cpu: &mut CpuState,
    watch: &botzin_game_schema::state::CpuWatch,
    point: botzin_game_schema::common::Vec3,
) {
    if watch.target_bot == 0 {
        return;
    }
    let gain = table.bracket_gain;
    let target_now =
        crate::access::bot(state, watch.target_bot).map_or(watch.target, |found| found.position);
    let [dx, dy] = search::direction(search::heading_to(watch.origin, watch.target));
    let mx = point[0] - watch.target[0];
    let my = point[1] - watch.target[1];
    let along = mx * dx + my * dy;
    let lateral = mx * -dy + my * dx;
    let same = cpu.tactics.adjust.filter(|adjust| {
        adjust.target_bot == watch.target_bot
            && search::flat_distance(adjust.origin, watch.origin) <= 3.0
            && search::flat_distance(adjust.target, target_now) <= 3.0
    });
    let (base_along, base_lateral, shots) = same.map_or((0.0, 0.0, 0), |adjust| {
        (adjust.along, adjust.lateral, adjust.shots)
    });

    cpu.tactics.adjust = Some(CpuAdjust {
        target_bot: watch.target_bot,
        origin: watch.origin,
        target: target_now,
        along: base_along - along * gain,
        lateral: base_lateral - lateral * gain,
        shots: shots.saturating_add(1),
    });
}

/// Whether the seat decides this tick: its plan finished, its self-scheduled decision is due, or it is acting while
/// the turn is not its own (it must react).
// spec: docs/specs/game/cpu-players.md#decision-and-execution
fn decision_due(state: &MatchState, cpu: &CpuState, tick: u32) -> bool {
    let acting = !matches!(cpu.plan, CpuPlan::Idle | CpuPlan::Wait { .. });

    cpu.plan == CpuPlan::Idle
        || tick >= cpu.next_decision_tick
        || (acting && !perception::my_turn_active(state, cpu.client_id))
}

/// Runs one decision of the seat's tree and stores its draft. The path is traced into a fixed buffer and logged at
/// `debug` in scope `sim.cpu`; the trace never changes the outcome.
// spec: docs/specs/game/cpu-players.md#behaviour-tree-engine
fn decide(
    table: &tuning::Tuning,
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    cpu: &mut CpuState,
    tick: u32,
) {
    let tree = brain::tree(cpu.difficulty);
    let mut decision = brain::Brain::new(perception::Blackboard::new(
        content, state, world, *cpu, tick,
    ));
    decision.board.tuning = *table;
    let mut trace = TraceBuffer::<TRACE_EVENTS>::default();
    let status = tick_tree(tree, &mut decision, &mut trace);

    decision.draft.apply(cpu, tick);
    let at_ms = tick.saturating_mul(content.ruleset.tick_ms);
    crate::trace::debug("sim.cpu", at_ms, "decision", || {
        let mut fields = vec![
            ("client", Value::from(u32::from(cpu.client_id))),
            ("status", Value::from(status.as_str())),
        ];

        fields.extend(trace.describe(tree));
        fields
    });
}
