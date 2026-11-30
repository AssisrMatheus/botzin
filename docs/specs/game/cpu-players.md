# CPU players

> **Status:** Planned (owner request, 2026-11-30; ADR 0061; T-518).

A CPU player is a seat of a match that the simulation plays by itself. It is not in the original
(`docs/research/game-rules.md`: no computer opponent); every rule here is the port's own, decided by ADR 0061.

## Seat

- `ClientSetup.cpu: Option<CpuDifficulty>`; `CpuDifficulty` is `novice`, `advanced` or `pro`. `None` is a person.
- A CPU seat is a full client: it has a team, bots, a tray, a turn in the playing order, a score.
- The simulation computes the seat's `ClientInput` each tick. Inputs supplied for a CPU seat from outside are ignored.
- The net session treats a CPU seat as always confirmed: it never waits for, sends, predicts or signs its inputs.
- A match with a CPU seat is never ranked.

## Determinism

The CPU is a pure function of the match state. These rules have no exceptions:

- It reads only `MatchState`, the content pack and the world. No clock, no host data, no I/O, no shell state.
- Randomness comes only from the sim's counter RNG on the CPU's own streams, keyed by the match seed and the seat.
  A branch the tree rejects restores the counters it advanced.
- Everything it remembers lives in the match state (`CpuState` per CPU seat) and is part of snapshots and rollback.
- Transcendental math goes through `dmath`; no iteration over an unordered collection; ties break by a stated order
  (lowest client id, then lowest bot index, then lowest candidate index).
- Tracing and profiling never change an outcome: a run with tracing on is byte-identical to one with it off.
- The CPU acts only through `ClientInput`, reduced by the same legality rules as a person's (INV-NET-008).

## Behaviour-tree engine

`packages/sim/src/cpu/bt/` is generic over a context type and knows nothing of Botzin's rules.

| Node                               | Returns                                                                                   | May not                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| Condition                          | Success or Failure from a predicate over the context                                      | Return Running, write the draft, draw RNG  |
| Action                             | Any status; writes the decision draft                                                     | Read a clock, touch anything but the draft |
| Sequence                           | Fails or runs at the first child that does; succeeds when all do                          | Keep a running child between decisions     |
| Selector                           | Succeeds or runs at the first child that does; each child starts from the entry draft     | Leak a rejected branch's draft or draws    |
| Utility selector                   | Scores every child, makes one weighted draw among the eligible, falls back in score order | Roll each option on its own                |
| Inverter, Guard, Succeeder, Chance | Decorate one child                                                                        | Do work themselves                         |

- Statuses are exactly `Success`, `Failure`, `Running`.
- A tree is a flat arena of nodes with child index ranges, built once per difficulty; leaves are function pointers.
  Ticking a tree allocates nothing.
- Composites are reactive and stateless: every decision starts at the root. What must persist is in the plan.
- The draft is small and `Copy`; a selector checkpoints and restores it.
- Each node has a stable id; a debug trace sink records the path, status and draws of a decision.

## Decision and execution

- **Decision.** The tree runs when the seat owns the turn (or must react) and its plan is finished, invalid, or its
  `next_decision_tick` is due. Every self-scheduled decision is strictly later than the current tick.
- **Plan.** The tree's output: think (until a tick, running the shot search), walk (to a point, with a deadline),
  switch bot, equip a tray slot, aim (target yaw and pitch), charge and release (target power), gesture, wait.
- **Executor.** Turns the plan into one `ClientInput` per tick: bounded turn rate, ease-in and overshoot by
  difficulty, fire held for the charge and released at the target. It is the only writer of the seat's input.
- **Blackboard.** Built per decision; each slot is computed at most once: own bots (health, position, tray, drones),
  enemies and allies alive (position, health, distance to the nearest fall or kill volume), wind, turn time left, the
  previous shot's miss, and shot candidates. Expensive work (trajectory traces, edge probes) is only behind slots.
- **Trajectory prediction.** One function traces a hypothetical shot (bot, weapon, yaw, pitch, charge) with the
  projectile's own tick, wind and drag, and reports the impact point, the damage and the impulse on each bot nearby.
  The HUD trajectory aid and the CPU share it.
- **Budget.** A fixed number of traces per tick; a search that needs more continues on the next think tick.

## Difficulties

|                     | Novice                                | Advanced                                      | Pro                                                   |
| ------------------- | ------------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| Equipment           | Generation 1                          | Generation 1                                  | Generation 1 or 2                                     |
| Wind                | Ignored                               | Estimated, with error                         | Exact                                                 |
| Shot search         | A rough guess, corrected shot by shot | Simulated, coarse                             | Simulated, fine, every weapon and bot                 |
| Aim and power error | Large                                 | Medium                                        | Small                                                 |
| Tactics             | Nearest enemy, basic weapons          | Weapon choice, cover, teleport, bot switching | Knock-offs, finishing, self-preservation, item combos |
| Thinking time       | Long, uneven                          | Medium                                        | Short                                                 |

The values are lever-tunable in development (`cpu` lever group) and written back to source.

## Loadout

Between the room's start and the first tick, `start_match` rolls each CPU seat's bot, items (weapons, engineering
items, drones) and attributes from the match seed and the seat, on the `cpu_loadout` stream. Attributes sum to
`ATTRIBUTE_BUDGET` within `ATTRIBUTE_MIN..=ATTRIBUTE_MAX`. Every roll has at least one weapon that damages. Novice and
Advanced draw only generation 1 bots, weapons and drones; Pro draws from generations 1 and 2. The shell reads the rolled
loadout from the simulation for the warm-up stage; it never rolls one itself.

## Rooms

- The directory snapshot carries `cpus: { team, difficulty }[]`, at most one per team.
- The host adds or removes one with the `cpu` operation; nobody else can. A team's CPU needs a free slot in that team
  (`ROOM_TEAM_CAPACITY` counts players and CPUs).
- A CPU is always ready, counts for the equal-teams rule of `start`, has no public key and gets no launch envelope.
- The launch roster lists CPU seats after the players, in team order, with `cpu: <difficulty>`; every peer builds the
  same client list from it.
- When the host changes, the room's CPUs stay.

## Room screen

Under each team's players, the host sees an **Add CPU** card when that team has no CPU and a free slot. Clicking it
opens a menu: **Novice**, **Advanced**, **Pro**. A CPU appears as a roster row named after its difficulty, always
ready; the host removes it from the row. Other players see CPU rows, never the Add CPU card.

## Covers

- `packages/sim/src/cpu/`
