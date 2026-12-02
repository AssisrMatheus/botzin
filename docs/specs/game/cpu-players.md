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
- Nothing requires a person in a match. A room always has its host, so an all-CPU match does not arise from a room,
  but no layer refuses one (owner, 2026-11-30): the simulation, a local match and the tests run rosters of CPU seats
  only.

## In the match shell

- **Link seats are people.** The launch roster lists the people first, then the CPU seats, and a client's id is its
  roster index, so the people hold client ids `0..people-1` and a person's link slot is its client id. The link's seat
  count, the driver's peers, hand-overs, departures and the "everyone joined" gate count and address people only; no
  link ever names a CPU's id. Every peer builds the same list from the same roster, so they agree with the simulation.
  When every other person has left, the opponent left, whatever CPU seats remain.
- **A lone person plays locally.** A room with one person and CPU seats launches a local match (no slot, no room
  fragment). The keyboard drives the people's seats only (`clientIdsOf`), and the camera treats the lone person as the
  local client. A roster of CPU seats only is a local match that the page watches.
- **The local seats on the bus.** A local match with CPU seats puts its people's client ids on the bus
  (`GameState.localSeats`; none for CPUs only, null for a hot seat or a network match, whose `net.client` names the
  seat). `botHudShown` reads them, so during a CPU's turn the tray, the angle boxes, the crosshair and the touch FIRE
  stay hidden as on a remote player's turn, and the turn owner's power and score stay visible; on a person's turn
  they show. The same rule holds in a network match through `net.client`. A spectator following the action, including a local CPU-only audience, sees the active tray and aim read-only.
- **Kits come from the simulation.** Before the world loads, the shell reads `cpuLoadouts()` from a throwaway session
  of the launch setup and draws each CPU seat with that loadout (bot models, the warm-up stage, the blow-up table). It
  never assumes a CPU's loadout from the room's generation or the roster's placeholder. The simulation still gets the
  launch setup.

## Determinism

The CPU is a pure function of the match state. These rules have no exceptions:

- It reads only `MatchState`, the content pack and the world. No clock, no host data, no I/O, no shell state.
- Randomness comes only from the sim's counter RNG on the CPU's own streams, keyed by the match seed and the seat.
  A branch the tree rejects restores the counters it advanced.
- Everything it remembers lives in the match state (`CpuState` per CPU seat) and is part of snapshots and rollback.
- Transcendental math goes through `dmath`; no iteration over an unordered collection; ties break by a stated order
  (lowest client id, then lowest bot index, then lowest candidate index).
- Tracing and profiling never change an outcome: a run with tracing on is byte-identical to one with it off.
- The `cpu` lever override is the one input outside the match state; it exists only in a local debug match, never in
  a rollback session (INV-LEVERS-001). Its owner is the local run's `TickBuffers`, not the thread or module.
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

## Choosing a weapon and where to shoot

The CPU knows every weapon in its tray: what it is for and where it can land (owner, 2026-11-30).

- **Weapon role, from the datablock.** Each tray weapon gets a role derived from its content values, never from its
  name: damage (direct, splash radius, impulse), or engineering (teleport, wall, decoy, repair), plus ammo, whether it
  is guided and what it deploys. A new weapon with the same fields is classified with no code change.
- **Reach table.** Once per turn and per own bot, for each tray weapon, the CPU traces the shot toward the heading
  under study at power steps of 5 (0, 5, ... 100) for a few pitches, with the real wind and drag. The table says
  where each weapon lands at each power: which enemies, edges, packages and spots it can reach, and how flat or
  lobbed the shot is. It is built within the per-tick trace budget over the think ticks and kept for the turn.
- **Goals first, then shots.** The tree does not score every table cell. It lists the goals the situation offers,
  each with a wanted impact point: hit this enemy, finish that weak one, land beside one so the blast pushes it into
  a fall, put a wall between a threat and a wounded bot, teleport to that spot, reach a package. For each goal it
  takes the weapons whose role fits and whose table reaches the point, refines the nearest table cell to the point
  (a few extra traces between two power steps), and predicts the result: damage, impulse on every bot near the
  impact, own and team harm, time cost.
- **One choice.** The eligible (goal, weapon, shot) candidates are scored against the match state (who is ahead,
  who is close to dying or falling, ammo left, turn time) and the utility selector makes one weighted draw.
- **By difficulty.** Novice reads the table at coarse steps, skips the refinement and ignores wind in it, so its
  first shot is a guess it corrects next turn. Advanced uses the table as specified and one refinement. Pro refines
  to the exact landing and scores every goal with every fitting weapon on every own bot.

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

### As built (T-521)

- **One tuning table per difficulty** (`packages/sim/src/cpu/tuning.rs`): execution (turn rate, ease, overshoot,
  thinking, aim and power error, hesitation, time margin), perception (wind weight and error, a range misjudgement
  fixed per target), search (power stride, pitches, refinement traces, steady rows, every own bot) and tactics (the
  goal families, the utility sharpness, every score weight). The `cpu` lever group
  (`apps/game/src/debug/cpu-levers.ts`) reads and writes them through the debug exports `botzin_sim_cpu_tuning_session_len(handle)`,
  `botzin_sim_cpu_tuning_ptr` and `botzin_sim_cpu_tuning_set`. The older length export reads the defaults;
  a transient thread-local JSON buffer is only ABI scratch. The override belongs to that run's tick buffers,
  outside match state; fresh runs start with defaults, and conversion to an observer clears the override. The
  setter refuses rollback sessions, which always read the source values (INV-LEVERS-001). The match scene binds the
  group in a local match only, over its session, in development and debug builds; a networked match has no `cpu`
  group (binding it there would stop the match from starting).
- **Three trees from shared subtrees** (`cpu/brain/trees.rs`): off turn (a gesture after a kill), after the shot, no
  target, low clock, a finished walk or wall, the turn's plan (re-check the intention, list the goals, start the
  search), thinking, the one weighted choice over the difficulty's goal families, and carrying out the course
  (switch bot, walk, equip, settle, aim, hesitate, charge and release). The families each tree offers:

  | Family    | Novice | Advanced | Pro | Wanted point                                                                      |
  | --------- | ------ | -------- | --- | --------------------------------------------------------------------------------- |
  | hit       | yes    | yes      | yes | the enemy (Novice: the nearest only)                                              |
  | finish    |        | yes      | yes | an enemy one shot of the tray can kill                                            |
  | knock-off |        |          | yes | 4 units beyond an enemy within 20 of a fall, away from it                         |
  | wall      |        | yes      | yes | 5.5 units in front of a wounded bot, toward the primary enemy                     |
  | teleport  | yes    | yes      | yes | 30 units short of the enemy (as far as the gun reaches), or 20 away from a hazard |
  | package   | yes    | yes      | yes | the two nearest packages within 80 units on a safe path                           |
  | escape    |        | yes      | yes | inland from a hazard within the edge margin                                       |
  | approach  | yes    | yes      | yes | up to 70 units toward an enemy farther than 25                                    |
  | decoy     |        |          | yes | (none: the decoy producer, when the bot is nearly dead)                           |

- **Danger is probed, not measured horizontally.** A bot's distance to a fall is the nearest of eight headings at 1.5
  to 36 units where the point is outside the mission area, over ground inside a kill volume's box, or more than 15
  units below the bot. Missing ground also counts as a fall. Walking uses the collision checks below.
- **Reach tables.** Three pitches (0.15, 0.5, 0.85 rad; Novice two, 0.3 and 0.75, and powers in steps of 10) and
  powers 5 to 100 per traceable weapon (ballistic damage, teleport and wall weapons with ammunition; the first four of
  the tray); an uncharged weapon fires at full power, so its one row steps the pitch from -0.2 to 1.0. Novice's table
  ignores the wind, Advanced's uses its estimate, Pro's the exact wind. Guided and direct-fire weapons are never aimed.
- **Refinement.** A shot fires at a whole number of charge steps (the release tick adds one, `plan::charge_lattice`), so
  the search snaps powers to that lattice and the executor releases on the step nearest the wanted charge. Advanced
  traces once and corrects the charge and heading from it; Pro corrects the charge first, then the elevation, until the
  landing is within 0.4 units (at most 5 traces). Advanced and Pro read the row whose landing moves least per step of
  charge (a steeper descent forgives aim error); Novice the flattest.
- **Scores.** Damage to enemies (up to their health), a kill, an enemy pushed into a hazard (the impulse over the bot's
  mass for 0.5 s), minus the same for the own team, the distance from the wanted point and the time share of the turn.
  A wall adds the shot after it; a teleport costs 15 while its ammunition is two or fewer; a walk that leaves time for a
  shot (and, for an approach, ends in reach) adds 0.8 of that shot. Teleport and approach are offered only when no shot
  scores 8 or more (a teleport also when the bot is in danger). The utility weight is each family's share of the best
  family's score raised to the tuning's sharpness (1, 2, 4).
- **Bracketing.** A landed shot at a bot folds its miss, along and across the line of fire, times the tuning's gain
  (0.7, 0.5, 0.25), into a correction of the wanted point of the next shot at the same target from about the same
  spots.

## Ground navigation

Novice, Advanced and Pro check each approach, escape and package route against the collision world. They try the direct
walk first. When a gap or obstruction blocks it, a bounded A* search explores four neighbouring points at four-unit
intervals, up to 96 points. Each step needs supporting ground within the bot's step height, a runnable surface,
clearance above the step and room for its body outside kill triggers. An unreachable walk receives no score.
Scores use the route length. At each waypoint the bot steers from its actual position. Before pressing forward it
checks the ground in its heading, allowing for current velocity.

Every difficulty can choose a loaded ballistic teleport gun to approach an enemy or move away from danger. Even
Novice traces the landing. Before charging, the bot checks its actual aim and power against the live wind and the
teleporter's placement rule. The destination needs walkable support and must bring it closer to the intended spot.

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
Advanced draw only generation 1 bots, weapons and drones; Pro draws from generations 1 and 2. The difficulty's
rule holds in every room (owner, 2026-11-30): in the G2 room a Novice or Advanced seat still rolls generation 1
equipment only and plays at that disadvantage; the room's generation narrows a Pro seat's draw (generation 2 in the
G2 room), never widens anyone's. The bot's payload capacity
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
turns the card itself into three rows, **Novice**, **Advanced** and **Pro**, inside the same rectangle: the card keeps its
frame, colour and height, and its caption and the art's own captions and icons give way to the rows. The row under the
pointer or the keyboard is lit with the original's lit list face (`lobby/inv01_h`); a click or Enter chooses, Escape
or leaving the card puts the caption back. The caption sits where a player's name does, one size down and as dim as
the empty slot. A CPU appears as a roster row named after its difficulty and number, always
ready; the host removes it from the row. Other players see CPU rows, never the Add CPU card.

## Covers

- `packages/sim/src/cpu/`
- `apps/game/src/debug/cpu-levers.ts`
- `apps/game/src/scenes/match/cpu-seats.ts`
- `apps/game/src/shell/hud/classic-text.ts`
- `packages/ui/src/menu/room/RoomAddCpu.tsx`
