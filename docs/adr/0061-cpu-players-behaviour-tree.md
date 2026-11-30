# 0061. CPU players: a deterministic behaviour tree inside the simulation

- **Status:** Accepted (owner request, 2026-11-30: CPU-controlled players in rooms, three difficulties, behaviour tree
  after odinlite's, deterministic; T-518..T-521)
- **Date:** 2026-11-30

## Context

The original has no computer opponent (`docs/research/game-rules.md`, "no computer opponent"). The owner wants seats a
room host can add, as many per team as it has free slots, that play by themselves at three difficulties, visibly, "as if there was another real
player, just controlled by the simulation", and asked for a behaviour-tree architecture after the one in the sibling
project odinlite (`../odinlite-game/docs/specs/game/simulation/actors-and-behavior-trees.md`), deterministic.

Constraints already in force:

- Matches are rollback netcode with no authority: every peer runs the same simulation and sends only its own seat's
  inputs (INV-NET-002, ADR 0006). A peer re-simulates past ticks on a late input.
- Only a player can author that player's inputs (INV-NET-007); the simulation reduces every input to its legal range
  (INV-NET-008).
- New game code is Rust in the WASM simulation; TypeScript is the shell (INV-STRUCTURE-005).
- The sim uses `f32`/`f64` with `dmath`/`fmath` for cross-platform equality, and counter-based RNG streams
  (`packages/sim/src/rng.rs`).

Research read for the decision: odinlite's tree (reactive and stateless composites, a lazy per-decision blackboard,
counter RNG whose draws a rejected branch rolls back, event-driven decisions, one weighted choice over the complete
eligible set); Colledanchise and Ögren, _Behavior Trees in Robotics and AI_ (arXiv:1709.00084: tick, Sequence,
Fallback, reactive and memory variants); Ghiorzi et al. (arXiv:2408.00090, the six composite subclasses); Unreal's
observer aborts and blackboard; Merrill's utility selectors in _Game AI Pro_; the tactics-game pattern of a tree that
sorts the situation and utility scoring that picks among actions (Heralds of the Order devlog, XCOM at GDC 2013);
Worms' CPU, which traces shots with a rougher model than the real one (worms2d.info, "CPU shot misprediction"); Halo's
difficulty as an error scale on firing; Isaksen et al. (CIG 2017) on modelling dexterity as normally distributed error.

## Decision

1. **The CPU runs inside the simulation, on every peer.** A CPU seat is an ordinary client of the match whose
   `ClientInput` the simulation computes from match state each tick. No peer sends, signs or predicts inputs for it,
   and inputs received for a CPU seat are dropped. Equal state gives equal CPU input on every peer and in every
   re-simulation, so there is nothing to synchronise, no host to migrate and INV-NET-007 holds: nobody authors those
   inputs. The owner's "controlled by the simulation that runs on the room host" is met by the host's simulation, and
   by every other peer's identical one.
2. **Same input path as a person.** The CPU acts only through `ClientInput` (axes, yaw and pitch deltas, fire, jump,
   `equip_slot`), reduced by the same legality rules. It cannot do anything a keyboard cannot, and every peer sees its
   turn as it would see a person's.
3. **A generic behaviour-tree engine** (`packages/sim/src/cpu/bt/`), independent of Botzin's rules: a flat node arena
   built once, function-pointer leaves, three statuses, and reactive stateless composites (Sequence, Selector), a
   utility selector (score every eligible child, one weighted draw), and decorators (Inverter, Guard, Succeeder,
   Chance). No node keeps state between decisions. A selector checkpoints the decision draft and restores it when a
   branch fails, so a rejected branch leaks no RNG draw and no partial plan.
4. **Decisions are events, execution is per tick.** The tree runs only when the seat needs a new decision; it writes
   a **plan** (think, walk, switch bot, equip, aim, charge and release, wait). A separate executor turns the plan into
   one `ClientInput` per tick with bounded turn rates. Everything the CPU remembers (plan, RNG counter, last shot's
   miss, next decision tick) is a field of the match state, so snapshots and rollback carry it.
5. **A lazy blackboard is the CPU's perception.** Each slot is computed at most once per decision. Difficulty limits
   what the slots return (wind, exact ranges, simulated trajectories); leaves never query the world directly.
6. **Bounded cost.** Trajectory search is budgeted per tick and spread over the plan's "think" ticks, which doubles
   as human-like thinking time and bounds the cost of a rollback re-simulation.
7. **Loadouts are rolled by the simulation at match start** from the match seed on their own RNG streams, so every
   peer derives the same bot, items and attributes between "start" and the first tick. Novice and Advanced get
   generation 1 equipment only; Pro may get generation 2.
8. **Rooms carry CPU seats beside players** (`cpus` in the directory snapshot, any number per team while a slot is free, host-only), not
   as fake players: a CPU has no public key, is always ready, counts for capacity and team balance, and gets no launch
   key envelope.

## Alternatives rejected

- **The host generates CPU inputs and sends them like a player's.** Needs a second local seat per session, host
  migration when the host leaves, and lets one peer author another seat's inputs (INV-NET-007); input delay and loss
  would make the CPU stutter.
- **AI in the TypeScript shell** (extending the debug `scripted-aim.ts`). Breaks INV-STRUCTURE-005 and determinism.
- **A behaviour-tree crate** (`bonsai-bt`, `behavior-tree-lite`, `bevy_behave`). They keep running-node state in the
  nodes, allocate, or own their scheduling; none offers draft rollback or snapshot-safe state. The engine is small.
- **Pure utility AI or GOAP.** Utility alone is diffuse and hard to read; GOAP is hard to keep bit-reproducible. The
  tree sorts the situation, utility scoring picks among equivalent actions at one node.
- **Fixed-point AI math.** The sim is already float with `dmath`; the CPU uses the same functions.

## Consequences

- CPU matches are never ranked (INV-NET-006 to 009 assume players).
- A change to any tree, score or RNG use changes CPU play for a given seed: trees are versioned with the sim build
  (INV-RELEASE-001), and a golden CPU-match digest pins it.
- The room directory protocol grows a `cpu` operation and a `cpus` field; the deployed directory worker must be
  updated with the client.
