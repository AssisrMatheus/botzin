# 0011. The MVP simulation is Rust over JSON content and state; schemas and the render snapshot

- **Status:** Accepted 2026-10-30, independent review (T-044), with changes (see [Review](#review)). The owner
  answered the INV-PLATFORM-002 question the same day (clarification under the invariant). **Supersedes in part**
  [0006](0006-p2p-model-listen-server.md) (Decision 1's "Torque's server-side objects" in the match simulation, the
  Decision 3 rows on the Torque simulation and on state save, and the subject of gate D, all for the MVP) and
  [0003](0003-wasm-sim-js-render-split.md) (the word "scripts" and the snapshot's contents in its Decision, for the
  MVP). **Refined** 2026-10-30 by T-055 (snapshot byte layout v2, mapping figures after T-046; see
  [Refinement note](#refinement-note-2026-10-30-t-055)); **refined** 2026-10-30 by T-073 (snapshot byte layout v3,
  per-bot health; see [Refinement note](#refinement-note-2026-10-30-t-073)); **refined** 2026-10-31 by T-114 (snapshot byte layout v4,
  per-bot shape name; see [Refinement note](#refinement-note-2026-10-31-t-114)). **Superseded in part** by [0024](0024-fixed-binary-frame-at-the-wasm-boundary.md) (T-165, 2026-11-09): the shell's
  per-frame read takes the HUD, events and cancellations as fixed records, not the MessagePack tail.
- **Date:** 2026-10-30

## Context

Every vertical-slice task needs three answers: what the MVP simulation runs, what data it runs on, and what the
renderer receives. The MVP is one map (`world_1`), one bot (`Bot01Shape`) and one weapon (`SingleCannon`, with
`AssaultRifle` as the fallback), two clients, one bot each (`research/game-rules.md`, "MVP content").

Constraints:

- INV-DATA-001: rewritten game code is data-oriented; content is stateless JSON, live state a separate JSON object
  that refers to it; behaviour is code that reads both. INV-STRUCTURE-005: everything outside the TypeScript shell,
  simulation, rules and physics included, comes from WebAssembly, and code we write is Rust. INV-PLATFORM-002: the
  Torque engine and the recovered game code run as WebAssembly. INV-PLATFORM-003: WebAssembly never renders.
  INV-NET-002/-005: fixed tick, rollback first, adaptive input delay (ADR 0006, 0010). INV-NET-004: network
  messages are MessagePack (ADR 0009). INV-PLATFORM-005: every piece builds on Windows, Linux and macOS.
- Owner rule (2026-10-30, `docs/mail/T-044.md`): rules, values and behaviour come only from the original's
  scripts, data and engine code, cited as `script:`/`bin:` evidence. `research/gameplay-owner.md` is context only;
  no field or rule here is derived from it. Fields without code evidence are `HYPOTHESIS` and name the task that
  recovers them.

Evidence:

- **The rules are scripts, not engine code.** The server scripts hold the whole rule set: turn loop, timers,
  damage pipeline, score, limits, verdict, respawn (`research/game-rules.md`: 247 distinct citations in MVP scope). They
  are decompiled and round-trip byte-identical (T-003, `research/scripts.md`).
- **The engine-side mechanics are Botzin-specific, not stock Torque.** The charge accumulator (power at object
  offset `0x344 + slot × 0xcc`, update `bin:0x4d51f0`), the wind term and the drag/gravity fields at `0x68c`,
  `0x690`, `0x6ac` in the projectile tick `bin:0x4b5a90` have no counterpart in stock TGE 1.4 or Marble Blast Gold
  (`research/physics.md`; `research/game-rules.md`, "Not recovered", `getImageLastPower` not in either tree). Any
  route has to reconstruct them from the binary.
- **Tick.** Both the image update and the projectile tick use `dt = 0.032` (`bin:0x72132c`, `bin:0x721020`), and
  gravity is `−9.81` (`bin:0x7228a8`) (`research/physics.md`).
- **Snapshot cost (T-027).** A full-memory ring copy is linear in bytes: 0.03 ms save p50 at 1 MiB, 0.22 ms at
  8 MiB on the desktop; the phone estimate puts 8 MiB at 0.9–2.5 ms per save, over the 1 ms gate, and calls the
  simulation's size "a T-019 question (unmeasured)". Torque's real heap and its event queue, script globals and
  object ids would all be in the save (ADR 0006, Consequences).
- **Determinism (T-029).** A Rust plus C (Emscripten) module hashed equal per tick for 10 000 ticks in Chrome,
  Firefox, WebKit and wasmtime, with no JS `Math` imports. Stock Torque has a global `gRandGen` that presentation
  also draws from and millisecond `SimTime` events (ADR 0006); no real Torque build exists yet (T-008: 0 attempts;
  T-022 and T-030 depend on it).
- **The MVP state is small.** The MVP state fixture (`packages/game-schema/fixtures/state.mvp.json`: two clients,
  two bots, one projectile, all timers) is 2 512 bytes as compact JSON; `MatchState` is 320 bytes inline plus its
  vectors and strings. Cloning it into a nine-slot ring took 0.36 µs per save (native x86-64 release build,
  `clone_from`, 10⁶ saves; a throwaway bench, not a gate). That is about 2 700 times under gate B's 1 ms, before any
  WebAssembly slow-down (not measured).
- **The odinlite precedent** (`../odinlite-game/docs/specs/game/simulation/state-structure.md`, read for
  comparison, no code copied): static content pinned once by version and referenced by id, dynamic state holding
  only what changes, derived values never stored, counter-based seeded randomness per domain, the event log kept
  out of the hot state, a separate presentation projection.

## Decision

### 1. The MVP simulation is Rust: pure tick functions over content and state

- The MVP match simulation is a Rust crate compiled to WebAssembly:
  `tick(&ContentPack, &mut MatchState, &TickInputs) -> Result<Vec<GameEvent>, SimError>`, called once per fixed tick
  of `ruleset.tickMs` (32 ms). The function reads nothing else: no clock, no globals, no host imports. Mutating
  the state in place is the hot-path exception of `best-practices/rust.md`; observably it is a function of its
  three arguments.
- **No Torque C++ and no TorqueScript run in the MVP tick.** The rules are rewritten in Rust from the cited
  scripts. The engine-side mechanics (charge, projectile flight, explosion coverage, damage clamp, player
  movement) are rewritten in Rust from the decompiled engine functions, as T-037 and T-038 already do
  (`packages/ballistics-ref`). Each rule is accepted only when its oracle against golden traces from the original
  passes (T-042 traces; T-037, T-038 and the tasks proposed with this ADR).
- **World geometry is a seam.** Collision and ground queries go through one Rust trait (`WorldQuery`: segment
  cast, ground height, inside the mission area). Its first implementation reads `world_1`'s original terrain and
  shapes in Rust (INV-ASSETS-001 lets WebAssembly read original formats; T-014 for `.ter`). Static geometry is
  content: it never changes during a match, so it is never in the rollback state.
- **Time.** Simulation time is `tick × tickMs`, integer milliseconds. Every `schedule(...)` of the scripts becomes a
  deadline in `MatchState.schedules` (or a per-bot deadline); content keeps the original millisecond values. An
  event runs in the first tick whose time reaches its deadline. `HYPOTHESIS`: that is when Torque's
  `Sim::advanceToTime` runs it relative to the object tick; T-042 traces confirm the order.
- **Randomness.** Counter-based: draw `n` of stream `s` is a pure function of `(seed, s, n)`; the counters are in
  `MatchState.rng` (streams `wind`, `spawn`, `turnOrder`, `teamMix`, `verdict`). The seed is agreed by the peers
  before tick 0. Parity with Torque's `gRandGen` sequence is not a goal: traces supply the original's random
  outcomes (wind, spawn) as test inputs.
- **Numbers.** Physics and damage values are `f32`, as Torque's `F32`; tick code uses only `+ − × ÷` and `sqrt`
  (correctly rounded in WebAssembly); any trigonometry comes from Rust code compiled into the module, never from a
  host import. No fast-math, no relaxed SIMD (ADR 0006). The x87 80-bit intermediates of the 2007 binary are not
  reproduced: parity oracles use tolerances (T-037: 0.5 units; T-038: nearest hit point).
- **Rollback state is `MatchState`, nothing else.** Save is a `clone_from` into a preallocated ring of `W + 1`
  slots (ADR 0006); restore is the reverse. The desync hash is over a canonical encoding of `MatchState` (field
  order of the Rust types, `f32` bit patterns). ADR 0007 decision 4's "save only simulation state" option is the
  primary mode, with no Torque memory to save.
- **Revisit trigger.** If a parity task for collision or player movement is blocked after 3 attempts and its
  `re-architect` confirms that a Rust rewrite cannot pass, a new ADR may move that one piece behind `WorldQuery`
  (or an equivalent seam) onto Torque C++ in the same module (ADR 0007). The state schema does not change:
  positions and velocities are already fields. Torque's role outside the MVP tick (T-008, T-022) is not decided
  here.

### 2. Content and state are four JSON documents with generated JSON Schemas

The Rust types in `packages/game-schema` (`botzin-game-schema`) are the single source. `serde` gives the JSON form
(camelCase, unknown fields rejected) and `schemars` generates JSON Schema (draft 2020-12) into
`packages/game-schema/schema/`:

| Document        | Rust type        | Schema                 | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | ---------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content pack    | `ContentPack`    | `content.schema.json`  | `ruleset` (tick, gravity, delays, turn-clock options, players per client, teams, score deltas, score and round limits, stat scale, respawn timing, spawn scoring, hazards, radius falloff, wind rolls, trajectory aid, camera hand-off), `bots` (item id, name, generation, payload, ST/DX/IQ/HT, `maxDamage`, `PlayerData` movement values), `weapons` (item fields, `ProjectileData`, image states and power rate, ammo), `maps` (mission area, terrain, sky wind, spawns, kill volumes, water, `statics`: the `TSStatic` shapes, content v2) |
| Match state     | `MatchState`     | `state.schema.json`    | tick, RNG counters, lobby settings, run stage, turn (phase, turn and round numbers, active and firing client, followed projectile), schedules, limits, team mix, winner, wind, turn order, clients (team, admin, ready, base attributes, bot and items, score, kills, spawn history, bots, parked bots), spawn use, bots (life, damage, position, velocity, yaw, pitch, lock, weapon, inventory, image state and power, last damage and pusher, death timers), projectiles, next entity id                                                      |
| Tick inputs     | `TickInputs`     | `input.schema.json`    | per client: move axes, yaw and pitch deltas, fire, jump, equip slot (`HYPOTHESIS`: stock Torque `Move`; T-005)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Render snapshot | `RenderSnapshot` | `snapshot.schema.json` | Decision 3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Rules for these documents:

- Content is keyed by the original names (`Bot01Shape`, `SingleCannon`, `world_1`) and pinned by
  `contentVersion`; a state names the pack it runs against and refers to content only by key.
- State holds no derived value (`STMod`, the trajectory ceiling, team scores) and no presentation value.
- `schemaVersion` is bumped on any incompatible change; the committed schema files are regenerated from the types
  (`BOTZIN_UPDATE_SCHEMAS=1 cargo test -p botzin-game-schema`) and a test fails when they drift.
- Cross-document checks a JSON Schema cannot express (references resolve, damage within `0..=maxDamage`, ids
  unique) are `validate_content`, `validate_state` and `validate_snapshot` in the crate.
- **Every MVP rule maps to a field, as data.** `packages/game-schema/mapping/game-rules.json` maps each citation of
  `research/game-rules.md` to the fields that hold it, with the cited value where there is one. Each section of the
  research file is in MVP scope or excluded with a reason; an in-scope citation is either mapped or excluded one by
  one with a reason from a closed list (`provenance`, `replaced`, `postMvp`). The test
  `every_mvp_rule_maps_to_a_field` lists unmapped citations (0 allowed), stale entries, pointers that do not
  resolve in the fixtures and values that disagree. Today (after T-046): 260 in-scope citations, 231 mapped (211 recovered,
  20 `HYPOTHESIS`: 9 → T-037, 7 → T-038, 4 → T-005), 29 excluded (9 provenance, 9 replaced, 11 post-MVP); whole
  sections out: "Items on the field", the other 28 weapon and sub-projectile rows of "Per-weapon values", "Reading the citations".

### 3. The render snapshot

The snapshot is a projection the module writes after the ticks of a frame; the renderer only reads it (ADR 0003,
INV-PLATFORM-003). Its logical content is `RenderSnapshot`:

- `tick`, `simMs`, `confirmedTick`, and `alpha` (time left in the accumulator ÷ `tickMs`, ADR 0006).
- `entities`: per bot and projectile, `id`, `kind`, content key, `prev` and `curr` poses (position, yaw, pitch) for
  `lerp(prev, curr, alpha)`, `corrected` (a rollback moved it; the renderer decays the offset, ADR 0006), `life`,
  `opacity` (respawn fade), `team`. Animation sequences are chosen by the renderer from `life` and the pose delta.
- `camera.follow`: the active bot, then the followed projectile after `shot.cameraFollowDelayMs`.
- `hud`: phase, turn and round numbers, limits, active client, clock remaining, wind speed and direction, the
  active bot's power, the trajectory-aid ceiling, ammo, per-client and team scores, winner.
- `events`: tick-tagged effects (`turnStarted`, `clockWarning`, `shotFired`, `explosion`, `damaged`, `killed`,
  `spawned`, `windChanged`, `gameOver`) with `confirmed`, and `cancelledEvents` for speculative ones a rollback
  withdrew (ADR 0006).
- Schema v2 (T-050, kept by T-055): per bot, `mountedWeapon` (a `weapons` key or null) and `imageState` (the
  mounted image's state name or null), so the renderer mounts the weapon model and picks its sequence.
- Schema v3 (T-063, kept by T-073): per entity, `health` (a bot's `maxDamage − damage`, clamped to
  `0..=maxHealth`) and `maxHealth` (its definition's `maxDamage`); both 0 for a projectile. The simulation computes
  them; the shell only copies them to the HUD.

**Byte layout v4** (v3 plus a name reference at entity offset 64 and a name pool, T-114; v3 was v2 plus two `f32` at entity offset 56; little-endian, in linear memory; the module exports its pointer and length; the shell reads it
through typed-array views before its next call into the module, with no copy). It is a memory layout, not a
message (ADR 0009 Decision 1):

| Offset | Type  | Header field (48 bytes)                                |
| -----: | ----- | ------------------------------------------------------ |
|      0 | `u32` | magic `0x4E535A42` (`BZSN`)                            |
|      4 | `u16` | `schemaVersion` (4)                                    |
|      6 | `u16` | entity count                                           |
|      8 | `u32` | `tick`                                                 |
|     12 | `u32` | `simMs`                                                |
|     16 | `f32` | `alpha`                                                |
|     20 | `u32` | `confirmedTick`                                        |
|     24 | `u32` | entity table offset                                    |
|     28 | `u32` | entity stride (72)                                     |
|     32 | `u32` | tail offset                                            |
|     36 | `u32` | tail length (0: unchanged since the previous snapshot) |
|     40 | `i32` | `camera.follow` (−1 for none)                          |
|     44 | `u32` | v4: name pool offset (just after the entity table)     |

| Offset | Type      | Entity record (72 bytes)                                                     |
| -----: | --------- | ---------------------------------------------------------------------------- |
|      0 | `u32`     | `id`                                                                         |
|      4 | `u8`      | `kind` (0 bot, 1 projectile)                                                 |
|      5 | `u8`      | `life` (0 alive, 1 dead, 2 destroyed, 3 parked)                              |
|      6 | `u8`      | flags (bit 0 `corrected`)                                                    |
|      7 | `u8`      | `team` (0 none)                                                              |
|      8 | `u16`     | content index: position of `defId` in the sorted keys of `bots` or `weapons` |
|     10 | `u8`      | v2: mounted weapon, position in the sorted `weapons` keys; `0xFF` none       |
|     11 | `u8`      | v2: image state, position in `ImageStateName`; `0xFF` none                   |
|     12 | `f32`     | `opacity`                                                                    |
|     16 | `f32` × 5 | `prev`: position x, y, z, yaw, pitch                                         |
|     36 | `f32` × 5 | `curr`: position x, y, z, yaw, pitch                                         |
|     56 | `f32`     | v3: `health`, a bot's `maxDamage − damage` in `0..=maxHealth`; 0 projectile  |
|     60 | `f32`     | v3: `maxHealth`, the bot definition's `maxDamage`; 0 projectile              |
|     64 | `u32`     | v4: `nameOffset`, bytes from the name pool's start to this entity's name     |
|     68 | `u32`     | v4: `nameLength`, bytes of the UTF-8 name (0 for a projectile)               |

The name pool is the UTF-8 bytes of every entity's name, back to back, between the entity table and the tail
(`tailOffset = poolOffset + pool length`).

The tail holds `{hud, events, cancelledEvents}` encoded by the Rust codec (`botzin-codec-rs`, MessagePack, the
same field names as the JSON form); it changes a few times per turn, so it is skipped when unchanged. The bridge
task's oracle: the Rust writer and the TypeScript reader round-trip `fixtures/snapshot.mvp.json`.

## Why

Options for what the MVP tick runs, judged on the task's criteria:

| Criterion                       | A. Torque C++ and TorqueScript in WebAssembly (ADR 0003/0007 path)                                                                                                                                                         | B. Rust rules, Torque C++ physics and collision                                                         | C. Rust rules and physics (chosen)                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Rollback state size (T-027)     | Torque's whole simulation heap plus event queue, script globals and object ids; unmeasured. T-027: 8 MiB is over the phone save budget; the full copy also needs a dedicated arena (T-027 "region ends where ring starts") | Rust state plus Torque's `Player` and `Projectile` objects; two kinds of state to save at the same tick | `MatchState`: ~2.5 KB JSON, 0.36 µs per native save; no memory-region tricks                     |
| Determinism (T-029)             | Unproven: global `gRandGen` shared with presentation, millisecond `SimTime` events, a script interpreter; gate D (T-030) has no build to run on                                                                            | Partly unproven: the Torque half as in A                                                                | The T-029 setting exactly: Rust compiled to WebAssembly, no host math, seeded counters           |
| Fidelity                        | High for stock code, but the Botzin-specific charge, wind and drag are not in any stock tree and must be reconstructed anyway                                                                                              | As C for rules; Torque collision and movement for free if the base matches Botzin                       | Each rule rebuilt from cited code and proven against traces; collision and movement are the risk |
| INV-DATA-001, INV-STRUCTURE-005 | Torque objects are not JSON: a translation layer every tick for state, hash and snapshot; reconstructed engine deltas are "code we write", so Rust anyway                                                                  | A sync layer between Rust state and Torque objects each tick                                            | Native: the state is the JSON document                                                           |
| Dependencies                    | T-008 (0 attempts), T-022, T-002, T-030                                                                                                                                                                                    | T-008, T-022 for the physics half                                                                       | T-037, T-038, T-042 (running); T-014 for terrain                                                 |

- **A loses** on every measured criterion and on schedule: none of its gates can run until an engine base exists,
  and its fidelity advantage does not cover the Botzin-specific mechanics, which T-037 shows differ from stock.
- **B loses for the MVP** because it splits rollback state across two worlds and keeps A's determinism unknowns,
  for a gain (collision and movement) that may not need Torque at all. It stays the fallback for one piece through
  the revisit trigger.
- **TypeScript simulation** is excluded by INV-STRUCTURE-005.
- **Schemas as Rust types with generated JSON Schema, not hand-written JSON Schema plus a Rust validator:** the
  simulation consumes the Rust types, so one source cannot drift from the code that reads it; the JSON Schema files
  are still committed for the TypeScript shell and tools, and the drift test keeps them equal. The fixtures are
  also validated against the committed schemas by an independent validator (`jsonschema`, native tests only).
- **String keys from the original, not numeric ids:** the citations and traces name datablocks; the snapshot's byte
  layout converts keys to indices where speed matters.
- **A snapshot table plus a MessagePack tail, not all-MessagePack or all-binary:** the per-frame part (poses) is
  read every frame without allocation; the rarely changing part reuses the one codec instead of a second hand
  layout.

## Invariants

Checked: INV-DATA-001 (content and state separate, behaviour in code), INV-DATA-002 (no persistence here),
INV-STRUCTURE-005/-006 (Rust in the app; no new tooling), INV-PLATFORM-003 (the snapshot is data; WebAssembly
never renders), INV-PLATFORM-005 (pure Rust crates; no platform-specific code), INV-NET-002/-004/-005 (fixed tick,
rollback state defined, inputs are the messages, no input-delay change), INV-ASSETS-001 (WebAssembly reads
original terrain), INV-ORIGINALS-002 (fixtures hold values and names, no original files).

**INV-PLATFORM-002: answered by the owner (2026-10-30).** The clarification under the invariant says recovered
game logic and engine behaviour may be re-implemented in Rust compiled to WebAssembly, and Torque's own C++ is
compiled in only where a piece cannot be reproduced. This ADR is that reading; the revisit trigger is the "cannot be
reproduced" path.

## Consequences

- The vertical slices are Rust tasks over this crate's types, each with a trace oracle; T-008/T-022 no longer
  block the MVP. The proposed tasks are in `docs/mail/orchestrator.md` (2026-10-30, T-044).
- Gate D of ADR 0006 must be restated for the MVP: T-027's harness, T-029's replay and the sync test run on the
  Rust simulation built to WebAssembly with a recorded input log. T-030 as written applies only if Torque code
  enters the tick (revisit trigger).
- Collision and player movement must be rebuilt and proven; they are the main fidelity risk. `HYPOTHESIS` fields
  in the mapping name their tasks; a player-physics task is proposed.
- Map content needs `world_1`'s static shapes (34 `TSStatic` objects and no interiors in `world_1.mis`) for collision
  and rendering: done by T-046 as content schema v2, `MapDef.statics` (shape, position, axis-angle rotation, scale).
- Every change to `research/game-rules.md` that adds a citation fails the mapping test until the citation is
  mapped or excluded, so new rules cannot be silently dropped. Turbo reruns the crate's tests when that file
  changes.
- `research/bridge-protocol.md` (ADR 0003) points at Decision 3 and the crate instead of restating them.
- The schema crate is target-neutral and has no `ffi.rs`; the simulation crate adds the exports.

## Review

Independent review, 2026-10-30, T-044 (`re-architect`, not the author). Read the crate (types, generated schemas,
fixtures, `mapping/game-rules.json`, `rule_map.rs`, tests), the invariants, ADRs 0003, 0006, 0007, 0009, 0010,
`research/game-rules.md`, `physics.md`, `wasm-linkage.md`; spot-checked fixture values against the decompiled
scripts in `work/scripts/decompiled/` (the copy the citations' line numbers use).

Commands: `pnpm --filter @botzin/game-schema test` (native 10/10, wasm32 9/9 after the changes below) and
`pnpm --filter @botzin/rust-gate start negative packages/game-schema` (`PASS rust-gate negative: 9/9 fault checks
caught, baseline clean`).

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Resolution                                                                                                                                                                                                                                                                                                                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Invariants. INV-PLATFORM-002 is satisfied by the owner's clarification. INV-DATA-001: content and state are separate documents, state refers to content by key only, no derived values found in `MatchState` (the round limit is fixed at match start, as `$Game::RoundLimit` is). INV-DATA-002: nothing persisted. INV-STRUCTURE-005/-006: Rust in `packages/`, no new tooling. INV-PLATFORM-003: the snapshot is data. INV-PLATFORM-005: pure Rust, `rust-gate` scripts. INV-NET-002/-004/-005: fixed tick, rollback state defined, the snapshot tail is a memory layout, not a network message. No `HashMap` in any state or content type (iteration order is deterministic). No conflict. | None                                                                                                                                                                                                                                                                                                                                         |
| 2   | Mapping test honesty. Mutations run by the reviewer: a fixture value changed (`delaysMs.turnStart` 2000 → 2001), a mapping entry removed, a pointer renamed, a section rescoped to `postMvp`; each failed `every_mvp_rule_maps_to_a_field`. **One did not:** turning an in-scope entry into an exclusion (`excluded: postMvp` plus any note) passed silently, so a later worker could drop a rule by editing data only.                                                                                                                                                                                                                                                                       | Fixed: new test `mapping_totals_are_pinned` pins mapped 218, hypotheses 20 and the exclusion counts per reason (Example 2, PostMvp 161 = 150 by section + 11 single, Provenance 9, Replaced 9). The same mutation now fails it. Any later change to the counts is a visible test edit.                                                       |
| 3   | Value checks are partial: 128 of 334 mapped fields carry a `value`; the rest are checked for existence only, and fixture fields that no citation names (PlayerData movement values, projectile flags, image timings) are not checked at all.                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Accepted as the oracle's stated scope ("maps to a field"). Spot check of 30 unmapped values against the scripts found one error (#4); the rest match (`player.cs` `DefaultShape`, `singlecannon.cs:241-242`, `stateTimeoutValue[1,4,5,10]`). Content-importer task should generate these from the scripts, not by hand (mail, T-044 review). |
| 4   | **Data error:** `Bot01Shape.armor.boundingBox` was `DefaultShape`'s `1.12 1.12 1.12`; `Bot01Shape : DefaultShape` overrides it (`script:base/server/player.cs:757 "boundingBox = \"0.935 0.656 1.532\""`). It feeds direct hits and the radius-damage centre.                                                                                                                                                                                                                                                                                                                                                                                                                                 | Fixed in `fixtures/content.mvp.json`.                                                                                                                                                                                                                                                                                                        |
| 5   | No field derives from `research/gameplay-owner.md`: no reference in the crate, and every value spot-checked traces to a script line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | None                                                                                                                                                                                                                                                                                                                                         |
| 6   | Snapshot vs ADR 0003/0006/0010. Header (48 bytes) and entity stride (56 = 4+4+2+2+4+20+20) add up. `prev`/`curr` at `tick − 1`/`tick` with `alpha` is what ADR 0006's render interpolation needs; `corrected` plus `cancelledEvents` cover rollback smoothing and withdrawn effects; input delay (0010) does not touch the snapshot. Gaps: a bot entity does not say which weapon it holds or the image state (needed to mount and animate the cannon once `AssaultRifle` or a second weapon is drawn), and yaw interpolation must take the short arc.                                                                                                                                        | Not blocking for one weapon. Snapshot v2 adds the mounted weapon (the reserved `u16` at entity offset 10 fits a content index) when the renderer slice needs it; the renderer's reader wraps yaw. Sent to the orchestrator.                                                                                                                  |
| 7   | Rollback-state size claim (2.5 KB JSON, 0.36 µs native `clone_from`, nine slots): plausible for the types (fixed small vectors, short strings whose capacity `clone_from` reuses); it is native, not WebAssembly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Kept as stated; Consequences already move gate B/D to the Rust module. The size must stay bounded: no event log or history may grow inside `MatchState`.                                                                                                                                                                                     |
| 8   | `WorldQuery` fallback. Sound for collision and ground queries: they are stateless reads of static content, so Torque C++ behind the trait adds nothing to the rollback state. **Not exact for player movement:** Torque's `Player` keeps per-object state between ticks (contact, jump delay, move-state timers), so "the state schema does not change" is too strong.                                                                                                                                                                                                                                                                                                                        | Read the revisit trigger as: a Torque piece behind the seam is called as a step function, and any per-object state it needs becomes `MatchState` fields under a `schemaVersion` bump. Torque memory never joins the save.                                                                                                                    |
| 9   | Hypothesis labelling: 20 mapped entries are `hypothesis` with a task (T-037, T-038, T-005); `calcExplosionCoverage` defaults to 1 pending T-038; the input layout is `HYPOTHESIS` pending T-005. Correctly labelled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | None                                                                                                                                                                                                                                                                                                                                         |

Verdict: **Accept with changes** (#2 and #4 applied in the crate; #6 and #8 recorded here and sent to the
orchestrator).

## Refinement note (2026-10-30, T-055)

Independent review by `re-architect` (not T-050's worker, not this ADR's author) of T-050's snapshot v2 layout.
Question: keep `u8` mounted weapon plus `u8` image state at entity offset 10 (`0xFF` none, stride 56), or require a
wider weapon field, as Review #6 had suggested ("the reserved `u16` at entity offset 10 fits a content index").

Read: this ADR and its Review, `docs/tasks/done/T-050-snapshot-bridge.md`, `packages/snapshot/src/layout.rs`,
`write.rs`, `index.rs`, `tests.rs`, `packages/game-schema/src/snapshot.rs`, ADR 0001, 0006, 0010.

Evidence:

- **Content size.** The original ships 29 weapons (`research/scripts.md`, T-003 script index: "29 weapons"). A `u8`
  addresses 255 (codes 0–254), 8.8 times the full game. ADR 0001 keeps extra content out of the MVP; growth beyond
  the original would have to multiply the weapon list ninefold before the field binds.
- **One mounted image per bot.** The scripts mount and unmount weapons only in image slot 0
  (`script:base/server/weapon.cs:53 "%obj.mountImage(%data.image, \"0\")"`,
  `script:base/server/player.cs:1457 "%this.unmountImage(\"0\")"`); no other `mountImage` call exists in
  `work/scripts/decompiled/`. One weapon field and one image-state field per bot match the original. Stock TGE allows
  4 slots (`vendor/tge14/…/engine/game/shapeBase.h:553`, `MaxMountedImages = 4`); a second slot would need a new
  field whatever this one's width.
- **Image states.** The 29 scripts under `base/server/weapons/` declare at most 11 states each (`stateName[0]` in
  29 files, `stateName[10]` in 20, none higher), with 11 distinct names across them:
  `Preactivate`, `Activate`, `Deactivate`, `Ready`, `Power`, `StartFire`, `Fire`, `Reload`, `NoAmmo`, `DryFire`,
  `Moving`. Stock TGE caps an image at 31 states (`shapeBase.h:111`, `MaxStates = 31`). A `u8` holds either.
  `ImageStateName` lists 9 today; adding `Deactivate` and `Moving` for later weapons extends the enum and
  `layout::IMAGE_STATES`, not the record.
- **Failure mode.** The writer refuses a weapon position that does not fit: `write.rs` returns
  `WriteError::Limit("weapon count")` for positions ≥ `0xFF` instead of wrapping, so overflow fails loudly, never as a
  wrong model.
- **Stride and cache.** Widening the weapon to `u16` and keeping the image state needs two more bytes: no free
  bytes remain in the 56-byte record, so the stride becomes 60 (or 64 with padding) and every reader changes for no
  present gain. At MVP scale (two bots, a few projectiles) the table is under 400 bytes; at the full game's
  scale (a few dozen entities) it stays a few KB, read once per frame. Neither stride is a cache concern.
- **Interpolation (ADR 0006, 0010).** Both new fields are discrete per tick; the renderer takes them from `curr`, so
  they add nothing to `lerp(prev, curr, alpha)`. The `f32` pose blocks keep their 4-byte-aligned offsets (16, 36)
  under a 56-byte stride, so `Float32Array` views still work. Input delay does not touch the snapshot.

Decision: **keep T-050's v2 layout.** Entity offset 10 is `u8` mounted weapon (position in the sorted `weapons`
keys), offset 11 `u8` image state (position in `ImageStateName`), `0xFF` none, stride 56, header unchanged,
`schemaVersion` 2. Decision 3 above now shows it. This is a refinement within Decision 3: v1 reserved those two
bytes for this purpose, no v1 offset moves, and the version field records the change as the Decision 2 rules
require.

Rejected:

- **`u16` weapon at offset 10, image state elsewhere.** No free byte in the record; costs a stride change (60/64)
  for headroom no planned content needs.
- **`u16` weapon and drop the image state from the record (send it in the tail).** The image state changes within
  a shot (`Power` → `StartFire` → `Fire` → `Reload`), every few ticks; the tail is for data that changes a few times
  per turn and is skipped when unchanged. Moving it there defeats the skip.
- **Mixed widths as a defect.** The projectile's content index at offset 8 is `u16` over the same `weapons` keys;
  the bot's mounted weapon is `u8`. Accepted: offset 8 also indexes `bots`, and both are bounded by the same sorted
  key list in the same `ContentIndex`.

Revisit trigger: a content pack with more than 254 weapons, or a bot that mounts an image in a slot other than 0.
Either is a schema v3 (`schemaVersion` bump, new ADR or note), with the stride free to change then.

Mapping figures after T-046 (pinned by `mapping_totals_are_pinned`): 231 mapped, 20 hypotheses, exclusions
unchanged (Example 2, PostMvp 161, Provenance 9, Replaced 9); 13 citations added (movement values, tick and gravity,
the `StaticShapes` group). Content schema v2 adds `MapDef.statics` (34 `TSStatic` shapes of `world_1`). Review #2's
"pins mapped 218" is the figure at T-044; Decision 2 and Consequences show the current ones.

No invariant is touched (INV-PLATFORM-003: still data; INV-NET-004: memory layout, not a message). No code changed.

## Refinement note (2026-10-30, T-073)

Independent review by `re-architect` (not T-063's worker, not this ADR's author) of T-063's snapshot v3: entity
record plus `f32 health` at offset 56 and `f32 maxHealth` at 60, stride 64, projectiles 0/0, header unchanged but
`schemaVersion` 3, the `botzin_sim_health_ptr/len` side channel removed, the HUD keyed by bot entity id.

Read: this ADR, its Review and the T-055 note, `docs/tasks/done/T-063-snapshot-v3-health.md`, T-063's proposal,
`packages/snapshot/src/layout.rs`, `write.rs`, `snapshot.ts`, `packages/game-schema/src/snapshot.rs`, `validate.rs`,
`packages/sim/src/render.rs`, `respawn.rs`, `apps/game/src/match/match-hud.ts`, `shell/PureHud.tsx`, ADR 0006, 0010.

Evidence:

- **Health comes from the simulation.** `packages/sim/src/render.rs` `health()` computes
  `(maxDamage − damage).clamp(0, maxDamage)` and `maxDamage` from `ContentPack.bots[defId]`; the Rust writer puts
  both at 56/60 (`write.rs`, `debug_assert` on the 64-byte record). `apps/game/src/match/match-hud.ts` copies
  `entity.health` and `entity.maxHealth` and derives nothing; the shell holds no definitions. INV-STRUCTURE-005 holds.
- **The clamp matches the engine.** Stock Torque keeps damage in `0..=maxDamage`
  (`vendor/tge14/…/engine/game/shapeBase.cc:1205` `mDamage = mClampF(damage, 0.f, mDataBlock->maxDamage)`, same in
  Marble Blast Gold `shapeBase.cc:1171`), and sends clients the ratio `mDamage / maxDamage` (`shapeBase.cc:2943`), so
  a client needs both values or the ratio. `HYPOTHESIS` that Botzin's binary does the same; damage's own parity is
  T-038's and T-047's, not this layout's. `validate_snapshot` checks `health ∈ 0..=maxHealth`.
- **Rules of Decisions 2 and 3.** No v1 or v2 offset moves; the fields are appended and the reader takes the stride
  from header offset 28 (`snapshot.ts` reads it and refuses a stride under 64), so a later append stays readable.
  `schemaVersion` records the change. Both `f32` are 4-byte aligned, so `Float32Array` views work. Health is a
  projection value, not state: `MatchState` still holds only `damage` (Decision 2's "no derived value" is about the
  state; the snapshot's `hud` already carries derived values such as the trajectory ceiling).
- **Stride and cache.** T-055 already judged 60 or 64 no cache concern: two bots and a few projectiles are under
  500 bytes (`test:e2e`: 591 bytes with header and tail); a few dozen entities are a few KB read once per frame. 64
  also puts each record on a cache-line boundary when the table starts on one.
- **Interpolation (ADR 0006, 0010).** Health changes on a hit, a discrete per-tick value read from `curr`; it adds
  nothing to `lerp(prev, curr, alpha)`. A rollback that undoes a hit rewrites `health` in the next snapshot; the
  `damaged` event is the one that `cancelledEvents` withdraws. Input delay does not touch the snapshot.
- **Why the record, not the tail.** The tail is skipped when unchanged (`ffi.rs` `tail_tick`/`tail_stale`); health
  in the HUD would force a tail rewrite on every hit, and `ClientScoreView` names clients, not bots.
- **HUD key.** The snapshot carries no client id per bot, so the HUD lists one row per bot entity (`hud-hp-<id>`).
  A bot's id is stable while it lives and when a parked bot is reused (`respawn.rs` `add_player`), but a bot made by
  `create_bot` on respawn gets a new id, so its row key changes. Accepted for the MVP: the row follows the entity the
  renderer draws.

Decision: **keep T-063's v3 layout.** Decision 3 above now shows it. This is a refinement within Decision 3:
appended fields, no offset moved, version bumped.

Rejected:

- **`damage` only, `maxDamage` from the content in the shell:** the shell has only `ContentKeys`, not definitions,
  and would derive a rule (INV-STRUCTURE-005).
- **One `f32` ratio:** saves 4 bytes, but the HUD shows remaining and maximum, and a ratio loses the numbers.
- **Health in the MessagePack tail:** defeats the tail skip (above).
- **A separate health section:** a second table and offset for two floats per bot.
- **Packing health into a narrower type (`u16`):** damage is `f32` in the original and in `MatchState`; a narrower
  copy would round the HUD.

Revisit trigger: a HUD that must show health per client across respawns (needs a client id per bot: a v4 field or a
bot-to-client map in the tail), or a full-game entity count where the 8 bytes per projectile matter.

No invariant is touched (INV-STRUCTURE-005: health is computed in Rust; INV-PLATFORM-003: still data;
INV-NET-004: memory layout, not a message). No code changed.

## Refinement note (2026-10-31, T-114)

Not an independent review: `re-analyst` made this change inside the task and flags it for one.

- **State.** `ClientState.nameBase` (`GameConnection::setPlayerName`, `script:base/server/clientConnection.cs:199`:
  `stripTrailingSpaces(strToPlayerName(name))`, `Tanga(guid)` under 3 characters, suffix `.1`, `.2`, ... until
  `isNameUnique` accepts it, then `%client.nameBase = %name` at `:225`) and `BotState.name`
  (`%player.setShapeName(%this.nameBase @ " (" @ %i + 1.0 @ ")")`, `script:base/server/game.cs:719`, `%i` the first free
  slot of `players[0..10]`). Both are live state (INV-DATA-001) and are hashed; both are `#[serde(default)]`, so a state
  without them reads as empty. Until a lobby supplies names, `start_match` names every client `Player`
  (`$Pref::Player::Name = $Str::MsgPlayerName`, `script:base/client/defaults.cs:5`; `MsgPlayerName=Player`,
  `lang/en-us.lng:247`), made unique by the same suffix rule, in connection order.
- **Snapshot v4.** `EntityView.name`, written as an `(offset, length)` pair at entity offset 64 (stride 64 to 72) into a
  name pool after the entity table; header offset 44 (reserved in v1 to v3) holds the pool offset. No earlier offset
  moves; `schemaVersion` is 4.
- **Why a pool and not the tail or a fixed field.** The tail is skipped when unchanged (`ffi.rs` `tail_tick`), but the
  entity list changes without the tail changing (a new bot after a respawn brings a name), so a name in the tail could
  be stale. A fixed-width field wastes bytes on every projectile and caps the length; names are the first
  variable-length value in the record, and `strToPlayerName`'s limit is not recovered.
- **Hash.** `GOLDEN_HASH_10000` moved from `0xe592_d88a_0c8e_9601` to `0xf308_ce6d_f568_66f1`. Running the scripted match
  with the two new fields `skip_serializing` reproduced the old hash, so the move is the two hashed strings alone.

Revisit trigger: a lobby with real names (the `strToPlayerName` filter and the length limit are then needed), or
`playersPerClient` 2 in the sim (the slot is derived from the live bots' names today; `%player.num` would become a field).
