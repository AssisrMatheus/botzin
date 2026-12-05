# 0006. P2P model: rollback netcode first, a host peer as the fallback

- **Status:** Accepted 2026-10-30, independent review (T-019), with changes (see Review). Conditional on gates:
  rollback is the mode only if gates A–D pass (T-026, T-027, T-029, T-030); otherwise the host-peer fallback
  applies, by the rule in Decision 4. **Superseded in part by [0010](0010-adaptive-input-delay.md)** (Accepted
  2026-10-30, T-031 review): the input-delay rule on `D` in Decision 1 (**Input**) and "No input delay by default"
  in Why, after INV-NET-005. **Superseded in part by [0011](0011-mvp-simulation-in-rust-content-state-snapshot.md)**
  (Accepted 2026-10-30, T-044 review), for the MVP: the match simulation is Rust, not Torque's server-side objects
  (Decision 1); the Decision 3 rows on the Torque simulation and on state save; gate D runs on the Rust module.
  The rest of this ADR is unchanged.
- **Date:** 2026-10-30

The file name is kept from the first draft (listen server first) because the append-only `docs/mail/T-007.md`
links to it.

## Context

INV-NET-002 (owner rule, 2026-10-30): the simulation runs at a locked fixed tick and rendering runs unlocked and
interpolates; multiplayer is peer-to-peer and uses rollback netcode first (local inputs at once, remote inputs
predicted, a late input rolls back and re-simulates); if Torque cannot support rollback, a player hosts, still
peer-to-peer, with client-side prediction and reconciliation; whether rollback works is decided from evidence on
this game and engine. `requirements.md` G1 and G4 say the same about interpolation and prediction.

Other constraints: ADR 0003 (WebAssembly simulates, JavaScript renders from a per-frame snapshot), ADR 0008 (which superseded 0004) and
INV-NET-003 (transport and security), INV-NET-004 (every network message is MessagePack with odinlite's codec),
INV-STRUCTURE-005 (TypeScript is only the shell: renderer, UI, I/O and the WebAssembly bridge; everything else is
WebAssembly, new code in Rust), ADR 0007 (Proposed: Rust and Torque's C++ in one Emscripten module),
INV-DATA-001 (rewritten game state is plain data), INV-PLATFORM-004 (no long-running server we operate).

Evidence:

- **T-015** ([`../research/netcode-models.md`](../research/netcode-models.md)) recommends bounded P2P input
  prediction and rollback with a small configurable input delay, render interpolation independent of the tick,
  and irreversible effects only on confirmed ticks. Its toy (`node work/t-015/sim.mjs`, two peers, 32 ms tick,
  100 ms one way ±30 ms jitter) printed `PASS ticks=10000 confirmed_hashes=10000 ... rollbacks=8439,8468
max_depth=5,5`, re-run by the orchestrator. It proves the algorithm on integer state only, not Torque, WebAssembly
  or browsers.
- **Stock Torque is client-server with prediction and interpolation** (stock TGE 1.4,
  `vendor/tge14/$HWNDPARENT/engine/`; Botzin's build is `HYPOTHESIS` until checked in the dump). The tick is 32 ms
  (`core/iTickable.cc:15-16`, `smTickShift = 5`). `ProcessList::advanceClientTime` (`game/gameProcess.cc:101`) runs
  whole ticks, then `interpolateTick(dt)` with the remainder (`game/gameProcess.cc:184-189`). Clients apply their
  own moves at once and keep unacknowledged ones (`game/gameConnectionMoves.cc:214-242,302-364`); acked moves are
  popped (`game/gameConnection.cc:757`); the server's control-object state arrives in `readPacketData`
  (`game/gameConnection.cc:787-808`); `Player` smooths a correction over up to 3 ticks (`game/player.cc:78-79`,
  `3602-3608`).
- **Sources of nondeterminism already visible in stock Torque:** one global LCG, `gRandGen`
  (`math/mRandom.cc:11,26`), used by game objects such as `game/debris.cc:369-371`; wall-clock reads
  (`Platform::getRealMilliseconds`, `game/main.cc:203`) next to virtual time (`game/main.cc:672`,
  `game/gameConnection.cc:895`). Rollback needs both to be per-match, tick-driven and inside the saved state.
- **The original most likely ran player-hosted Torque servers** (OpenMASE packet IDs 2, 6, 10, 14, 18, 22 in
  `src/protocol/defs.go`; [`../research/openmase.md`](../research/openmase.md)). `HYPOTHESIS` until T-002/T-003
  confirm it.

## Decision

### 1. Rollback is the target model

Every peer runs the whole match simulation (Torque's server-side objects and Botzin's game code) in its own
WebAssembly module. Peers exchange only inputs. There is no host and no ghosting between peers in this mode;
Torque's `NetConnection`, ghosting and move packets are not on the wire.

- **Tick:** Torque's fixed tick, 32 ms in stock Torque (`HYPOTHESIS` for Botzin until T-002/T-006), counted as an
  integer. Simulation time is `tick × 32 ms`; no simulation code reads the wall clock.
- **Input:** each peer samples its devices, turns them into one input per tick (a Torque `Move`, plus game actions
  such as fire, weapon or item choice), and stamps it for tick `now + D`, where `D` is the **input delay**. `D` is
  **0** by default and in every match, so local input takes effect on the next tick, as INV-NET-002 ("local inputs
  are applied at once") reads literally. The session supports `D` of 1–2 ticks for tests and measurements only; it
  becomes a match option only if the owner confirms that a fixed input delay is compatible with that rule (asked in
  `docs/mail/orchestrator.md`, 2026-10-30, T-019 review). The input is encoded as a
  MessagePack message (INV-NET-004) and sent on the `unreliable` channel to every peer. Each message repeats the
  sender's inputs since the last tick each peer acknowledged, so a lost frame costs nothing unless several in a
  row are lost.
- **Prediction (remote peers):** a missing remote input for a tick is predicted as that peer's last confirmed input
  (GGPO's rule; T-015's toy predicted a neutral input, the session code may use either). Local input is applied at
  its stamped tick without waiting.
- **Rollback:** the simulation state is saved after each tick into a ring buffer of `W` slots (default 8, 256 ms;
  GGRS's default `max_prediction` is also 8). When a remote input arrives that differs from the prediction for
  tick `t`, the session restores the state saved before `t`, applies the real input and re-simulates every tick up
  to the present within the same frame, saving each re-simulated tick again, as GGPO (`Sync::IncrementFrame` calls
  `SaveCurrentFrame`) and GGRS do. With `D = 0`, `W = 8` covers about 256 ms of one-way delay plus jitter before a
  stall; T-015's toy needed a depth of 5 at 100 ms ±30 ms. Inputs
  older than the window are impossible by construction: if the oldest unconfirmed tick would leave the window, the
  local peer stops advancing (a stall) until inputs arrive, and peers that run ahead slow down slightly (GGPO-style
  time sync from the frame-advantage each peer reports). Inputs are never dropped, except a departed peer's inputs
  after its agreed departure tick (below).
- **Departure:** a peer from which nothing arrives for 2 s is departed (GGRS defaults: `disconnect_timeout`
  2 000 ms, a warning from 500 ms); a closed connection departs it at once. Every input message carries, for each
  peer, the last tick received from it. The departed peer's input is neutral from the tick after the lowest such
  value among the remaining peers, so they all agree on it; a peer that already simulated past that tick rolls
  back. With two peers the remaining one decides alone. Game rules (removing the bot, ending the round) then run on
  confirmed ticks.
- **Confirmed versus speculative:** a tick is confirmed once every peer's real input for it is known. Irreversible
  effects (damage numbers, kill and round-end messages, awards, scores sent anywhere, sounds that must not
  repeat) are emitted only for confirmed ticks, or are emitted speculatively with the tick id and cancelled if a
  rollback changes them. Turn and round decisions (Q6) are taken on confirmed ticks only.
- **Desync check:** every 30 ticks (0.96 s) each peer sends a hash of the confirmed state (`unreliable` channel,
  same MessagePack input stream; a lost hash only skips one check). A mismatch is a bug: in the MVP the match stops
  with a diagnostic (both hashes, the tick, the input log) for the golden-trace tooling. Resync by full state
  transfer is a later task.
- **Sync test:** the session has a single-player mode that rolls back one tick on every tick and compares the
  hash with the uninterrupted run (GGPO's `SyncTestBackend`). It runs in tests and CI to find state that the save
  misses, without a second peer.

### 2. The host peer is the fallback

If a gate in Decision 4 fails, matches use one host peer, still peer-to-peer and with no server we operate:

- The peer that created the room URL runs Torque's server inside its module; the others are Torque clients
  connected to it over the `Transport`. Torque's notify protocol, ghosting, events and datablock transfer stay;
  each Torque `BitStream` packet travels in one binary field of a MessagePack frame (`architecture/index.md`,
  "Torque packets inside MessagePack"). The topology is a star; no host migration in the MVP.
- **Prediction and reconciliation (clients):** a client applies its local input as a Torque move on its next tick
  and keeps the move until the host acknowledges it. When the host's control-object state arrives, the client
  takes it as truth, replays its unacknowledged moves on top and smooths the remaining error over a few ticks, as
  `Player`'s warp does. This is Torque's own move protocol (cited above); the port adds the replay step in game
  code only if Botzin's build lacks it (`HYPOTHESIS`).
- **Interpolation:** remote entities are not predicted; they are shown between the last two ghost updates. Projectiles
  whose path follows from their launch may be simulated locally from the launch event, as Torque's `Projectile`
  does (confirm for Botzin's weapons in T-005).
- **The host** is server and local client at zero latency; it predicts nothing and renders through the same
  interpolation path. Host advantage and host trust are accepted for the MVP (ADR 0008 security notes).

### 3. Where each part runs

Both modes present the same shell API, so the TypeScript shell, the renderer and the transport do not change when
the mode changes.

| Part                                                                                                                            | Runs in                                    | Why                                    |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------- |
| Fixed-tick accumulator: how many ticks to run for the elapsed time, stall and time sync                                         | Rust, WebAssembly                          | Simulation timing (INV-STRUCTURE-005)  |
| Rollback session: input queues, prediction, ring buffer of saved states, restore and re-simulation, confirmed tick, desync hash | Rust, WebAssembly                          | New game code is Rust                  |
| State save and restore (Decision 4, gate B)                                                                                     | Rust and Emscripten, one module (ADR 0007) | Must see Torque's and Rust's memory    |
| Torque simulation (`processTick`), and in the fallback the move protocol, ghosting and its reconciliation                       | Torque C++, WebAssembly                    | Kept engine code (INV-PLATFORM-002)    |
| Encoding and decoding input, hash and Torque-packet messages                                                                    | Rust codec crate, WebAssembly (T-024)      | Game-message encoding is WebAssembly   |
| Sampling keyboard, mouse and gamepad; passing events and elapsed time into the module                                           | TypeScript shell                           | Input devices are I/O                  |
| Moving the module's outgoing frames to peers and received frames back, as opaque bytes                                          | TypeScript, `@botzin/transport`            | Network transport is I/O               |
| Render interpolation and visual correction smoothing                                                                            | TypeScript, three.js                       | Rendering (ADR 0003, INV-PLATFORM-003) |

Per frame the shell calls the module once with the elapsed real time, the input events and the received frames.
The module runs zero or more ticks (including any re-simulation), returns the frames to send, and fills the ADR 0003
snapshot.

- **Render interpolation:** the snapshot carries, for each entity, its state at the previous and the latest tick
  and the tick fraction `alpha` (time left in the accumulator ÷ 32 ms). three.js draws `lerp(prev, latest, alpha)`
  (slerp for rotations) at any frame rate. In rollback mode "latest" is the predicted present, so the local player
  appears at once. When a rollback moves an entity, the snapshot flags it with the corrected position; the
  renderer keeps a visual offset from what it last drew and decays it over about 100 ms, so corrections do not
  snap. That offset is presentation only and never feeds back into the simulation. In the fallback the same path
  draws host ghosts between the last two updates and the client's predicted control object.
- **Effects** come from the module as events tagged with their tick and `confirmed` or `speculative`; the shell
  plays audio and UI for a speculative event only if the module has not cancelled it.

### 4. Gates: "if Torque allows"

These four tasks are the gates for INV-NET-002's "if Torque cannot support rollback". Rollback is the mode when all
four pass. A gate fails when its oracle reports FAIL against the pass rule below and the task reaches 3 failed
attempts (`docs/tasks/blocked/`), so the `re-architect` who takes the blocked task confirms that no smaller scope or
stronger harness fixes it. Then the host-peer fallback applies. When every gate has reported, a new ADR records
the outcome (the mode, each gate's output) and supersedes this one; the choice it records is the one this rule
gives.

| Gate | Task  | Question                                                                                                | Measured by (oracle)                                                                                                                      | Pass rule for rollback                                                                                                                                                                                                        |
| ---- | ----- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | T-026 | Rust and Torque's C++ share one module, so one save covers all state                                    | Cross-calls and a panic in one `emcc` module, read from the shell                                                                         | T-026 PASS. If it fails, ADR 0007's two-module fallback applies and gate B must save both memories at the same tick                                                                                                           |
| B    | T-027 | Saving and restoring the whole state is cheap enough, and restore plus replay reproduces the same state | 1 000 rollbacks; hash after restore and replay equals the uninterrupted run; prints snapshot bytes and p50/p95                            | T-027 PASS, and at p95 on the slowest machine measured: one save ≤ 1 ms; one full-depth rollback, meaning one restore plus 8 × (advance one tick + save), ≤ 16 ms. Snapshot bytes × 9 (ring plus the live state) are reported |
| C    | T-029 | The same build gives bit-identical state in every supported browser and CPU                             | One input log replayed for 10 000 ticks in Chromium, Firefox and Safari (WebGPU-capable), x86-64 and ARM64; hashes compared at every tick | Every tick's hash equal across all of them; no JS `Math` imports                                                                                                                                                              |
| D    | T-030 | Botzin's real Torque simulation (not a synthetic module) can be saved, restored and kept deterministic  | Gate B's harness and gate C's replay on the WASM Torque build with a recorded match input log                                             | Gate B's and gate C's pass rules, on the real engine, plus the sync test (Decision 1) passing for the whole log                                                                                                               |

Why these numbers: a full-depth rollback re-simulates and re-saves 8 ticks, so with a 2 ms save the saves alone
would fill a 16 ms budget; 1 ms per save leaves about 1 ms per re-simulated tick. 16 ms is half the 32 ms tick: if
every tick needed a full-depth rollback, the other half is left for rendering the two frames a 60 Hz display shows
per tick. A snapshot that copies tens of MiB of linear memory fails the 1 ms rule, which sends the work to ADR 0007's
fallback of saving only simulation state; it does not by itself fail rollback.

Until gates A–D report, all networking work targets the shared shell API and the input/hash messages, which both
modes need; no work starts on host-peer-only code unless a gate fails.

## Why

- **Rollback first** is the owner's rule (INV-NET-002), and the evidence supports trying it: T-015's toy converged
  over 10 000 ticks at 100 ms ±30 ms; peers exchange a few bytes of input per tick instead of ghost updates; there
  is no host advantage; and a determinism requirement already exists for golden traces (`validation.md`).
- **Host peer as the fallback, not lockstep:** lockstep waits a round trip before showing local input, which
  INV-NET-002 forbids. The host peer keeps Torque's model and its existing move prediction, and is likely what the
  original did.
- **No input delay by default:** a tick of delay would hide 32 ms of one-way latency from prediction and cut
  rollback depth, but INV-NET-002 says local input is applied at once, and Torque's own client applies its moves
  with no delay (`gameConnectionMoves.cc:214-242`). One Torque tick is 32 ms, already two 60 Hz frames; GGPO's guide
  says most intermediate players notice more than one frame (16.7 ms) of delay in a fighting game, and GGRS's
  default delay is 0. The 8-tick window absorbs the latency instead, and gate B budgets for the full depth. That an
  artillery game tolerates more delay stays a `HYPOTHESIS` (netcode-models.md) until T-005, and turning it on is
  the owner's call (Decision 1).
- **Remote prediction by repeating the last input:** held keys and aim persist across ticks, so this is right more
  often than a neutral input; it is GGPO's default.
- **Session logic in Rust, not TypeScript:** INV-STRUCTURE-005 puts simulation and game-message encoding in
  WebAssembly, and restore plus re-simulation must not cross the JS boundary each tick (ADR 0007). GGRS (Rust,
  MIT or Apache-2.0, v0.12.0) is a candidate for the session; its messages would go through our Rust codec
  (T-024), so whether it can be used is decided by the implementation task, not here (`HYPOTHESIS`: GGRS lets the
  socket choose the encoding).
- **Interpolation in the renderer, not in WebAssembly:** interpolating transforms is drawing; the module stays
  free of frame-rate work, and re-simulation never has to touch presentation state.
- **Fixed gate thresholds** turn "if Torque allows" into a PASS/FAIL result instead of a later judgment
  (`validation.md`).

## Consequences

- If rollback is adopted, Torque's ghosting, move packets and `NetConnection` are unused in matches; the
  "Torque packets inside MessagePack" rule in `architecture/index.md` then applies to the fallback only. G4's "keep
  Torque's net model where practical" yields to INV-NET-002.
- The whole simulation must be deterministic: `gRandGen` and any other generator seeded per match and saved with
  the state; no wall-clock reads in simulation; no relaxed SIMD, fast-math or JS `Math` imports in simulation
  code; one build for every peer. Gates C and D check it.
- **Presentation must not draw from the simulation's generator.** In stock Torque, client-only effects use the
  same global `gRandGen` as server objects: `Debris::onAdd` returns early on the server and then calls
  `gRandGen.randF` (`game/debris.cc:441-447`), and shell casings are ejected only on ghosts
  (`game/shapeImage.cc:1480-1481`) with `gRandGen` (`:1903-1905`). With rollback, effects spawned or replayed at
  frame rate would change the simulation's draw sequence. The simulation gets its own per-match generator; effects
  use another. Botzin's own uses are `HYPOTHESIS` until T-006 lists them.
- **Torque's scheduled events are simulation state.** `Sim::advanceToTime` runs the event queue (TorqueScript
  `schedule`, `Sim::postEvent`) on millisecond `SimTime` (`console/simManager.cc:210-235`), not on ticks. In
  rollback mode that time must advance only as `tick × 32 ms`, and the queue, script globals and object ids must be
  in the saved state. A full-memory snapshot covers them; ADR 0007's fallback (save only simulation state) must
  add them explicitly. Gate D and the sync test check it.
- Every peer runs every object, so the CPU cost per peer is a full server's plus re-simulation; T-027 and gate D
  measure it.
- Any peer can still cheat locally (aim help, seeing hidden state); it cannot forge another peer's input, since
  each pair of peers has its own DTLS channel. A modified simulation, or a peer that sends different inputs to
  different peers, shows up as a desync. Ranked or economy features still need the serverless-authoritative
  mode (ADR 0008).
- A peer that leaves: in rollback mode its input becomes neutral from the agreed departure tick (Decision 1) and
  the match goes on; in the fallback, if the host leaves, the match ends.
- T-030's oracle repeats gate B's numbers, and T-027's oracle must print the full-depth rollback figure (restore
  plus 8 × (advance + save)); both are updated through the orchestrator to the numbers above.
- The snapshot format (ADR 0003) must carry previous and latest tick state, `alpha`, correction flags and tick-tagged
  effect events.
- `architecture/index.md` "Simulation is deterministic … so peers stay in sync" holds in rollback mode as written.

## Review

Independent review, 2026-10-30, T-019 (`re-architect`, not the author). Checked against INV-NET-002, -003, -004,
INV-STRUCTURE-005, INV-DATA-001, INV-PLATFORM-004, -005; ADRs 0003 and 0007; `research/netcode-models.md`; T-015,
T-016 and T-017 in `tasks/done/`; the stock Torque lines cited above, each opened in
`vendor/tge14/$HWNDPARENT/engine/` and found as cited (`iTickable.cc:15-16`, `gameProcess.cc:101,184-189`,
`gameConnectionMoves.cc:214-242,302-364`, `gameConnection.cc:757,787-808,895`, `player.cc:78-79,3602-3608`,
`mRandom.cc:11,26`, `debris.cc:369-371`, `main.cc:203,672`; Marble Blast's `gameConnection*` files exist). Rollback
mechanics checked against GGPO's `DeveloperGuide.md` and `src/lib/ggpo/sync.cpp`, and GGRS's
`src/sessions/builder.rs` defaults (`max_prediction` 8, input delay 0, `disconnect_timeout` 2 000 ms, notify
500 ms, desync detection off by default with a caller-chosen interval).

| #   | Finding                                                                                                                                                                                                   | Resolution                                                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Default input delay of 2 ticks (64 ms) delays local input; INV-NET-002 says local inputs are applied at once. The justification was a `HYPOTHESIS` about artillery pace                                   | Default `D = 0`. Values 1–2 for tests only, until the owner rules on the reading (orchestrator mail)                             |
| R2  | Gate B was inconsistent: a re-simulated tick is saved again (GGPO, GGRS), so 8 saves at the 2 ms limit fill the whole 16 ms rollback budget, and the 16 ms figure did not say whether saves were included | Save ≤ 1 ms p95; a full-depth rollback is defined as restore + 8 × (advance + save) ≤ 16 ms p95, on the slowest machine measured |
| R3  | Rollback window 8 ticks: matches GGRS's default; with `D = 0` it covers ~256 ms one-way, against T-015's measured depth 5 at 100 ms ±30 ms                                                                | Kept                                                                                                                             |
| R4  | "Pause rather than drop inputs" is right (GGPO stalls at its prediction limit; netcode-models.md), but nothing ended a stall when a peer vanished                                                         | Added a 2 s departure timeout (GGRS default) and a closed connection as departure                                                |
| R5  | "Input turns neutral from the last confirmed tick" can desync with three or more peers, which may have received different last ticks from the leaver                                                      | Departure tick agreed as the lowest last-received tick among remaining peers, carried in every input message (GGPO-style)        |
| R6  | Hash every 30 ticks: reasonable (0.96 s to detect; GGRS leaves the interval to the caller). It finds desyncs between peers, not state the save misses                                                     | Kept, and added a single-peer sync test (GGPO `SyncTestBackend`) used by gate D and CI                                           |
| R7  | Client-only effects in stock Torque draw from the simulation's `gRandGen` (`debris.cc:441-447`, `shapeImage.cc:1480-1481,1903-1905`); the cited `debris.cc` use is presentation, not simulation           | Consequence added: separate generators for simulation and presentation                                                           |
| R8  | `Sim::advanceToTime` runs scheduled events on millisecond time (`simManager.cc:210-235`); the ADR did not put the event queue or script state in the save                                                 | Consequence added; gate D's pass rule includes the sync test                                                                     |
| R9  | Gates C and D were "proposed in mail"; T-029 and T-030 now exist with oracles. The rule for "a gate fails" was a judgment ("a reason a further spike cannot fix")                                         | Gates named T-026, T-027, T-029, T-030; failure is a FAIL plus the task blocked after 3 attempts; the outcome goes in a new ADR  |
| R10 | Gate thresholds said "the owner may change them"; under the 2026-10-30 acceptance rule the review settles them                                                                                            | Wording removed; thresholds above are settled                                                                                    |
| R11 | ADRs 0004 and 0005 were amended in place after acceptance                                                                                                                                                 | Superseded by 0008 and 0009; references here point to them                                                                       |
| R12 | INV-STRUCTURE-005 (session, codec, save in Rust/WASM; shell only samples input, moves bytes, renders), INV-DATA-001, INV-PLATFORM-004 and INV-NET-003/-004 are respected                                  | None needed                                                                                                                      |

Verdict: **Accepted with changes** (R1, R2, R4, R5, R6, R7, R8, R9), conditional on gates A–D. Not checked:
whether Botzin's binary matches stock 1.4 on any cited line (T-002, T-006).

## Amendment, 2026-12-04

The owner requires an uninterrupted match on disconnect and quit, including loss of the host. Missing human input becomes neutral as soon as the loss is detected. The player keeps their seat for 150 seconds. The current host publishes a single expiry tick for the surviving peers, which apply the usual bot removal and victory checks. The directory reassigns the host role without changing launch slots. A returning player re-simulates the surviving group's history. [Match recovery](../specs/game/scenes/match.md#reconnecting)
