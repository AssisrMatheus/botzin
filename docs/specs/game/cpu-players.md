# CPU players

> **Status:** Planned (owner request, 2026-11-30; ADR 0061; T-518).

A CPU player is a seat of a match that the simulation plays by itself. It is not in the original
(`docs/research/game-rules.md`: no computer opponent); every rule here is the port's own, decided by ADR 0061.

## Seat

- `ClientSetup.cpu: Option<CpuDifficulty>`; `CpuDifficulty` is `novice`, `advanced` or `pro`. `None` is a person.
- A CPU seat is a full client: it has a team, bots, a tray, a turn in the playing order, a score.
- The simulation computes the seat's `ClientInput` each tick. Inputs supplied for a CPU seat from outside are ignored.
- The net session treats a CPU seat as always confirmed: it never waits for, sends, predicts or signs its inputs. A
  CPU seat is not in the session's client order at all, so replays and hand-overs carry only people's inputs and every
  peer recomputes the CPU's. A session needs one person at least; an observer can follow a match of CPUs only.
- A setup document may leave out a CPU seat's `botDef`, `items` and `attributes` (the loadout replaces them). When the
  people of a setup are named, a CPU seat without a name takes `CPU Novice`, `CPU Advanced` or `CPU Pro`.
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
- **No fog of war** (owner, 2026-11-30). The game hides nothing, so every difficulty knows every bot's position,
  health and team, the wind and the turn clock, as a person reads them on screen. Difficulty changes how well the CPU
  estimates and searches (ranges, wind effect, trajectories), never what it can see.
- **Blackboard.** Built per decision; each slot is computed at most once: own bots (health, position, tray, drones),
  enemies and allies alive (position, health, distance to the nearest fall or kill volume), wind, turn time left, the
  previous shot's miss, field items, the seat's intention, and shot candidates. Expensive work (trajectory traces, edge probes) is only behind slots.
- **Trajectory prediction.** One function traces a hypothetical shot (bot, weapon, yaw, pitch, charge) with the
  projectile's own tick, wind and drag, and reports the impact point, the damage and the impulse on each bot nearby.
  The HUD trajectory aid and the CPU share it.
- **Budget.** A fixed number of traces per tick; a search that needs more continues on the next think tick.

## Turn time

The room sets how many seconds a turn lasts (`MatchSettings.turn_time_ms`); the CPU plans against it (owner,
2026-11-30).

- The blackboard gives the turn's full length and the time left. Every plan step has an estimated duration (thinking,
  walking a distance at the bot's speed, switching bot, equipping, turning to an aim, charging to a power), computed
  from the same values the simulation uses.
- A candidate plan is eligible only if its steps fit the time left with a margin; the margin grows as difficulty
  drops.
- Time shapes the choice, not only the cut-off: with a long turn the CPU prefers what is cheap in resources and slow
  (walk to a firing spot or a care package, then shoot); with a short turn it prefers what is fast (teleport instead
  of walking, shoot from where it stands, skip the wall). The score of each option includes its time cost relative
  to the turn's length.
- When the clock runs low mid-plan, the CPU falls back to the best action that still fits, down to firing its
  current aim.
- Thinking time scales with the turn's length, so a CPU in a short-turn room does not think its turn away.

## Intentions across turns

A CPU may want something one turn cannot finish: walk to a care package, reach a firing spot, close on an enemy over
two teleports, push the same enemy toward an edge shot after shot (owner, 2026-11-30).

- **Intention.** `CpuState` holds at most one intention per seat: its kind, its subject (a bot, a field item or a
  point), the bot that carries it out, the tick it was formed, and a small record of what the world looked like then
  (the subject's position and health, the carrier's position).
- **Re-check before continuing.** At the start of each of the seat's turns, and before every decision that would
  continue it, the tree compares the record with the present: the subject still exists (the bot is alive, the package
  was not taken), it is about where it was (within a tolerance per kind, never an exact match), the carrier is alive
  and about where the plan left it, and the goal is still worth more than starting again. If so the intention
  continues and its record is refreshed; if the world moved a little, the CPU adapts the plan; otherwise it drops the
  intention and decides from scratch.
- **Giving up.** An intention also ends when it is done, after a maximum number of turns per kind, or when a better
  opportunity scores clearly higher (a kill, a knock-off). Lower difficulties hold on to a stale idea longer and
  re-check more loosely; Pro re-scores every turn.
- The intention is ordinary match state: snapshots and rollback carry it, and it follows the determinism rules.

## Care packages

A field item (care package) on the map is a blackboard fact: where it is and how far each own bot would walk to it.
A CPU may walk a bot to one, in this turn or as an intention over several, when the path is safe (no fall, no kill
volume) and the walk costs less than what it gives up. If the package is gone on a later turn, the intention is
dropped.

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

## When the game gains a feature

A CPU only uses what its trees know. A task that adds or changes something a player can use or must react to (a
weapon, an engineering item, a drone, a bot, a hazard, a turn or damage rule, a map mechanic) checks the CPU in the
same task:

1. **Loadout roll.** Can a CPU receive it? Set its generation and whether each difficulty may draw it.
2. **Blackboard.** Does the CPU need a new fact to use it or to avoid it? Add a slot; leaves never query the world.
3. **Trajectory and effect prediction.** Does the hypothetical-shot trace model it (flight, splash, impulse, a wall,
   a teleport)? A weapon the trace cannot predict is one the CPU cannot aim.
4. **Trees.** Add a leaf or subtree, or change a score, so each difficulty that should use it does; say in the task
   which difficulties use it and when. A feature a tree does not name is never used.
5. **Tests.** A unit test of the new leaf on a built state, then the tournament test and the golden CPU-match digest
   (a changed digest is expected and re-recorded in the same commit, with the reason).

If nothing needs changing, the task says so in one line ("CPU: no rule needed, because ..."). A reviewer rejects a
gameplay feature that leaves this unanswered.

## Loadout

Between the room's start and the first tick, `start_match` rolls each CPU seat's bot, items (weapons, engineering
items, drones) and attributes from the match seed and the seat, on the `cpu_loadout` stream. Attributes sum to
`ATTRIBUTE_BUDGET` within `ATTRIBUTE_MIN..=ATTRIBUTE_MAX`. Every roll has at least one weapon that damages. Novice and
Advanced draw only generation 1 bots, weapons and drones; Pro draws from generations 1 and 2. A roll is always legal
in the room: it keeps to the room's generation (`$Server::Generation`), and where the difficulty's generations and the
room's share no bot (a Novice seat in the G2 room) the room's generation alone decides. The bot's payload capacity
bounds the weapons. Each seat's stream is keyed by its client id, so two seats of one difficulty roll differently. The
shell reads the rolled loadout from the simulation for the warm-up stage (`botzin_sim_cpu_loadouts_ptr` and `_len`:
JSON, one `{clientId, difficulty, botDef, items, attributes}` per CPU seat); it never rolls one itself.

## Rooms

- The directory snapshot carries `cpus: { team, difficulty }[]`: any number per team while the team has a free slot
  (owner, 2026-11-30). Entries keep the order they were added in; an entry is addressed by its index.
- The host adds or removes one with the `cpu` operation; nobody else can. A team's CPU needs a free slot in that team
  (`ROOM_TEAM_CAPACITY` counts players and CPUs).
- The `cpu` operation adds (team and difficulty), changes (index and difficulty) or removes (index) one entry.
- A CPU seat is named `CPU <list position> (<Difficulty>)` (`CPU 1 (Pro)`, `CPU 2 (Pro)`), numbered per room in list
  order, so seats of one difficulty differ.
- A CPU is always ready, counts for the equal-teams rule of `start`, has no public key and gets no launch envelope.
- The launch roster lists CPU seats after the players, in team order and then list order, with `cpu: <difficulty>`; every peer builds the
  same client list from it.
- When the host changes, the room's CPUs stay.

## Room screen

Under each team's players, the host sees an **Add CPU** card while that team has a free slot, below its players and CPU rows; a team may hold several CPUs. Clicking it
opens a menu: **Novice**, **Advanced**, **Pro**. A CPU appears as a roster row named after its difficulty and number, always
ready; the host removes it from the row. Other players see CPU rows, never the Add CPU card.

## Covers

- `packages/sim/src/cpu/`
- `packages/ui/src/menu/room/RoomAddCpu.tsx`
