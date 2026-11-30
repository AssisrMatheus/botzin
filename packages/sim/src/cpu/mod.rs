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
pub mod perception;
pub mod plan;
pub mod search;

#[cfg(test)]
mod tests;

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{CpuPlan, CpuSearch, CpuState, MatchState};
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
        if let Some(input) = step_seat(content, state, world, index, tick) {
            out.inputs.push(input);
        }
    }
    out.inputs.sort_unstable_by_key(|input| input.client_id);
}

/// One CPU seat's tick: observe, decide when due, execute. `None` when the seat has left the match.
fn step_seat(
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
    observe(state, &mut cpu);
    if decision_due(state, &cpu, tick) {
        decide(content, state, world, &mut cpu, tick);
    }
    let input = executor::execute(content, state, world, &mut cpu, tick);

    if let Some(slot) = state.cpus.get_mut(index) {
        *slot = cpu;
    }
    Some(input)
}

/// Updates what the seat knows from the state: a new turn clears the turn's plan, shot and search, and a watched shot
/// that landed becomes the last miss.
fn observe(state: &MatchState, cpu: &mut CpuState) {
    if cpu.turn_num != state.turn.turn_num {
        cpu.turn_num = state.turn.turn_num;
        cpu.shot = None;
        cpu.search = CpuSearch::default();
        cpu.fired = false;
        if !matches!(cpu.plan, CpuPlan::Wait { .. }) {
            cpu.plan = CpuPlan::Idle;
        }
    }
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

    match projectile {
        Some(shot) if shot.exploded_at_ms.is_none() => {
            watch.projectile = Some(shot.id);
            watch.last = shot.position;
            cpu.watch = Some(watch);
        }
        Some(shot) => {
            cpu.last_miss = Some(crate::fmath::sub(shot.position, watch.target));
            cpu.watch = None;
        }
        None if watch.projectile.is_some() => {
            cpu.last_miss = Some(crate::fmath::sub(watch.last, watch.target));
            cpu.watch = None;
        }
        // Not launched yet: the image fires a little after the release. A turn that ends without one drops it.
        None if state.turn.fire_client.is_none() && cpu.turn_num != state.turn.turn_num => {
            cpu.watch = None;
        }
        None => {}
    }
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
