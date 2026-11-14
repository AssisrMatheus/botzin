# T-305: Sim tick wrappers meet the Rust performance rules

- **Goal:** G2
- **Agent:** re-architect (owner asked for an Opus worker, 2026-11-14)
- **Oracle:** PASS when all of these hold:
  1. New allocation-count tests beside the code (the pattern of `golden_match_tick_allocations`,
     `packages/sim/src/tests/sync.rs`) report 0 allocations per tick after warm-up for each wrapper of `tick_with`:
     the FFI run's tick (`Run` in `packages/sim/src/ffi.rs`), `Session::step` and `Session::resimulate`
     (`packages/sim/src/net/session.rs`), and `SnapshotRing::save` / `restore` (`packages/sim/src/rollback.rs`).
     A site that cannot reach 0 is listed in this file with its count per tick and the reason.
  2. `cargo test -p botzin-sim`, `cargo test -p botzin-validator` and `cargo test -p botzin-game-schema` pass, with
     no test weakened, skipped or edited to fit (golden hashes, `assert_eq!(state, reference.last)` and the existing
     allocation counts stay as they are).
  3. `sh work/opt-level/measure.sh t305` prints a WebAssembly and a native figure no slower than the baseline in
     `work/opt-level/result-3.txt` (7.2 µs and 1.8 µs per tick), and
     `botzin-validate check work/opt-level/3/synthetic/case-pristine.replay --docs work/opt-level/3/synthetic/docs --native`
     still prints `VALID ticks=4000 final_hash=0x7f1f7cb1a1b2f8c6`.
  4. Every `dyn` kept on the tick path has a before and after figure in the Attempt log showing the generic form
     was not faster, or is replaced by the generic form with its figure.
- **Attempts:** 2/3
- **Depends on:** none

## Objective

Apply [`docs/best-practices/rust.md`](../../best-practices/rust.md) ("Performance wins", "Ownership follows the
data", "Traits") to the code that wraps the simulation tick, without changing any result.

## Done when

- [x] Oracle item 1: allocation counts.
- [x] Oracle item 2: crate tests.
- [x] Oracle item 3: bench and replay hash.
- [x] Oracle item 4: `dyn` figures.
- [x] Other findings outside this scope are listed under "Notes / evidence" for later tasks, not fixed here.

## Notes / evidence

Write paths this task owns: `packages/sim/src/**`, `packages/game-schema/src/**` (only what `Clone` of the state
types needs), `packages/validator/src/**` (only if a signature it calls changes).

Found by the orchestrator, 2026-11-14 (read, not yet measured):

- `tick_with` itself is held to 0 allocations (T-125). Its wrappers are not.
- `packages/sim/src/ffi.rs:429`: `let mut next = self.state.clone();` on every tick, a full `MatchState` copy
  (`String`s and `Vec`s). `:265` keeps `prev`; `:300` clones each game event into `pending`.
- `packages/sim/src/net/session.rs:453`: `desired` returns a new `Vec<ClientInput>` per tick; `:575` and `:672`
  clone it into `TickInputs`; `:581` and `:678` clone the tick's events into a `Record`.
- `packages/sim/src/rollback.rs`: `SnapshotRing::save` and `restore` call `clone_from` and their comments say the
  slot's allocations are reused. No type in the repository implements `clone_from`
  (`grep -rn "fn clone_from" packages tooling apps` is empty), so with `#[derive(Clone)]` each call is expected to
  be a full `clone`. `HYPOTHESIS` until the allocation count confirms it on the pinned toolchain.
- `&dyn WorldQuery`, `&dyn ProjectileStep` and `&mut dyn FnMut(CollisionFace<'_>)` run through the whole tick
  (`tick.rs:43`, `player_physics.rs:43`, `player_sweep.rs:18`, `world.rs:111`, `interior_world.rs:1011`,
  `terrain_world/polys.rs:43`, about 36 sites).
- Measuring tool: `work/opt-level/measure.sh <label>` (builds the sim `.wasm`, writes fixtures, runs
  `botzin-validate bench` on WebAssembly and native). It replaces `packages/sim/dist/botzin_sim.wasm` under
  `work/.tree.lock`. The bench drives the validator's engine, so check that it reaches the wrapper being changed;
  add a narrower timing where it does not.

Found by T-305's worker, 2026-11-14, outside this task's write paths or scope (measured with the new allocation tests,
not fixed here):

- `botzin_input_codec::decode_tick_inputs` builds an `rmpv` value tree: 25 allocations per two-client tick input,
  15 per one-client sample (`the_shell_tick_allocates_nothing_once_warm`,
  `the_shell_rollback_tick_allocates_nothing_but_its_decoders_once_warm`). It runs inside `botzin_sim_step` and
  `botzin_net_step` every tick. A decode-into-caller-storage form would need `packages/input-codec`.
- `net::message::decode_message`: 93 allocations per message (558 000 over 6 000 messages); `NetSession::outgoing`
  builds a `NetMessage` with fresh `Vec`s (`frames`, one `vec![input]` per frame, `hashes`) and `encode_message`
  allocates the bytes: every tick in the shell's rollback path.
- The frame path allocates every frame: `render_snapshot` builds a `RenderSnapshot` (entities `Vec`, HUD) and
  `botzin_snapshot::write` returns a new `Vec<u8>` (`Run::write_frame`'s `head`, `Run::write_snapshot`'s bytes).
  Per-frame presentation is a hot path in `rust.md`; it needs `packages/snapshot` and `render.rs` changes.
- `Run::sync_net` compares the whole state (`self.state != *net.state()`) every rollback tick to know whether the
  tail is stale: a full `PartialEq` walk per tick (cost, not allocation).
- `PlayerWorld::visit_collision_faces` and `step_selected` look a bot's definition up by `String` key
  (`content.bots.get(&other.def_id)`) per bot per collision query and per bot per tick.
- The state still holds content keys as `String`s (`ProjectileState.weapon_id`, `FieldItemState.item`,
  `BotState.def_id`, `mounted_weapon`, `InventoryEntry.item`, `LastDamage.damage_type`), which is why every state
  copy needs spare pools; dense content ids would make the copy a plain memcpy (an INV-DATA-001 data-layout task,
  `packages/game-schema`).
- Test-only: `NetSession::confirmed_log` and `stamp_log` allocate per tick in `cfg(test)` builds; the allocation
  tests turn them off with `test_logs`.
- Not this task's code, found by the Stop gate: under `turbo run test` (strict env mode) the real-GPU test
  `loaded world_1 and a live projectile use only node materials ...` (`apps/game/src/renderer/loaded-world.test.ts`)
  fails because `WAYLAND_DISPLAY` is not passed through: Chrome prints `Failed to connect to Wayland display` and
  agent-browser exits. It passes with `pnpm --filter @botzin/game test` (1 139 pass) and with
  `turbo run test --filter=@botzin/game --env-mode=loose` (exit 0). The harness went real-GPU in `99afdf7` (T-282);
  `turbo.json` has no `passThroughEnv`. A fix belongs to `turbo.json` or `apps/game` (outside this task's paths).

## Questions

None.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-14, re-architect (Opus, worker)

- **Tried:** removed every allocation of the tick wrappers, then measured static dispatch against `dyn`.
  - State copies: the `clone_from` hypothesis is confirmed. On the pinned 1.99.1, `SnapshotRing::save` and `restore`
    made 36.2 allocations each per tick (362 188 and 362 116 over 10 000 ticks): `#[derive(Clone)]` gives no
    `clone_from`, so every save was a full clone. The non-`Copy` state types of `packages/game-schema/src/state.rs`
    (`MatchState`, `ClientState`, `BotState`, `InventoryEntry`, `LastDamage`, `ProjectileState`, `FieldItemState`) now
    get a hand-written `Clone` from one `state_clone!` macro: `clone` is a struct literal and `clone_from` a
    destructuring without `..` that copies field by field, so a new field fails to compile until it is listed. That
    alone left 72 + 8 allocations over the measured 10 000 ticks (elements and `Option`s that one state has and the other lacks, and texts growing),
    so the hot copies go through `packages/sim/src/state_copy.rs`: a `StateCopier` keeps removed projectiles, items,
    bots, clients, inventory entries, last hits and texts as spares (64 of each at most) and reuses them; a text
    that must grow gets 32 bytes, and an element made with no spare gets roomy texts (`Spare::fresh`). The ring, the
    rollback session's `prev` and the shell's `next`/`state`/`prev` each copy through their own.
  - `Run::step` (`ffi.rs`): no `self.state.clone()` per tick. The tick runs in a `next` scratch state filled by the
    copier; on success the three states rotate (`prev <- state <- next <- old prev`), so a failed tick still leaves
    `state` and `prev` untouched. Game events are moved (not cloned) from the tick buffers into the tail, and their
    text goes back to the tick's string pool after the frame or snapshot is written (`Run::recycle_tail`,
    `TickBuffers::recycle_event`); the tail's `Vec` is kept as a spare instead of `mem::take`n.
  - `NetSession` (`net/session.rs`): `order` is `[u8; 2]`, `desired` returns `[ClientInput; 2]`, `Record.used` is an
    array, the tick's `TickInputs` is one reused scratch (`fill`); a tick's events are swapped (not cloned) into the
    record from a pool of spare `Vec`s and returned to the pool when confirmed or replaced (their text recycled);
    `drain_events` + `recycle_event` replace `take_events` for the shell (`take_events` stays for tests). The two
    input `BTreeMap`s became `TickInputMap` (a sorted `VecDeque`, same answers: `get`, `insert`, `entry().or_insert`,
    `range(..t).next_back()`, `split_off`), the pending checkpoint `BTreeMap` a 16-slot `PendingHashes`, `hash_log`
    is reserved to `HASH_LOG_CAP + 1` (1 MB) and the delay controller keeps its round trips sorted (`Link::sorted_rtt`)
    instead of collecting and sorting a copy per evaluation (`net/delay.rs`).
  - New tests beside the code: `snapshot_ring_save_and_restore_allocate_nothing_once_warm` (`tests/sync.rs`),
    `session_step_and_resimulate_allocate_nothing_once_warm` and
    `the_shell_rollback_tick_allocates_nothing_but_its_decoders_once_warm` (`net/tests.rs`),
    `the_shell_tick_allocates_nothing_once_warm` (`tests/ffi.rs`), the per-field copy tests of `StateCopier`
    (`tests/state_copy.rs`, one edit per field named through a pattern without `..`, plus 4 000 seeded copies between
    states of different shapes compared with `clone`) and of the hand-written `Clone`
    (`packages/game-schema/src/tests/state_clone.rs`), and `tests/wrapper_timing.rs` (ignored timings, release only).
    No existing test, hash or count was edited; `confirmed_log`/`stamp_log` (test-only) gained a `test_logs` switch the
    allocation tests turn off.
- **Oracle:**
  1. Allocation counts, `cargo test -p botzin-sim --lib -- --nocapture once_warm` → PASS:
     `snapshot ring over 10000 ticks after warm-up: save 0 allocations, restore 0 allocations, 0 ticks with any`
     (before: save 362188, restore 362116, every tick);
     `rollback session over 12000 rounds after warm-up: SessionAllocations { step: 0, receive: 0, steps: 24000, received: 24000, rollbacks: 4220 }`
     (before, 1 200 rounds: step 160600 = 66.9 per step, receive 64159 = 26.7 per message);
     `shell tick over 2000 ticks after warm-up: 50000 allocations, of which the input decoder 50000; the wrapper 0`
     (before: 124007, the wrapper 74007 = 37 per tick);
     `shell rollback tick over 3000 rounds after warm-up: net_step 90000 (input decoder 90000), net_receive 558000 (message decoder 558000); the wrappers [0, 0]`.
     Not reachable inside this scope: the decoders the shell's tick calls, `decode_tick_inputs` (25 allocations per
     two-client tick, 15 per one-client sample; `packages/input-codec`) and `decode_message` (93 per message), listed
     below. Warm-up is "the match has held its largest state": the session test warms 3 600 rounds because field items
     keep appearing until four exist (1 200 rounds left 39 allocations, all the first appearance of the third and
     fourth items in every slot).
  2. Crate tests, `pnpm --filter @botzin/run-record start run --suite t305-<crate> -- cargo test -p <crate>`
     (records `work/runs/702abd8-*/t305-*.result`) → PASS: `botzin-sim` 351 passed, 0 failed (lib
     `test result: ok. 338 passed; 0 failed; 4 ignored`, the 4 ignored being the new timings), `botzin-game-schema`
     15 passed, `botzin-validator` 0 Rust tests, ok. Whole gates on top: `pnpm --filter @botzin/sim test` 628 passed
     (native and WebAssembly), `pnpm --filter @botzin/game-schema test` 15 + 14, `pnpm --filter @botzin/validator test`
     6 Bun pass after `pnpm --filter @botzin/validator build` (its `.wasm` embeds the sim build id, so it is rebuilt
     whenever the sim `.wasm` changes); `cargo test -p botzin-rollback-gate -p botzin-sim-derive` 11 passed. Golden
     hashes, `assert_eq!(state, reference.last)` and the existing allocation counts unchanged and passing.
  3. `sh work/opt-level/measure.sh t305` (final run, `work/opt-level/t305-final.txt`, the same `.wasm` bytes as the
     first run `t305-run1.keep.txt`, sha256 `a7350df6…`) → WebAssembly `median 0.026 s ... = 4979x real time (6.4 us
per tick)` → PASS (baseline 7.2; HEAD on this host today, `t305-before`: 7.3, 4 400x). Native
     `median 0.007 s ... = 17138x real time (1.9 us per tick)`: the native engine drives `Session::replay_step`, whose
     code this task does not change (only `tick_with`'s event-recycling loop moved into a function), and HEAD on
     this host today prints 1.9 too (17 258x). Six native runs of the final code printed 1.9, 1.8, 1.9, 1.9, 1.9, 2.0
     (17 001x to 17 436x, one 15 630x while the host was busy): the figure moves between 1.8 and 2.0 with host load,
     and the in-process timing of `replay_step` (µs resolution) is 1.607 µs on HEAD against 1.628 after, minima
     1.599 and 1.600. Within the noise, not slower; the literal "1.8" is printed in 1 run of 6, so the native half
     of this item is for the validator to judge. `botzin-validate check work/opt-level/3/synthetic/case-pristine.replay
--docs work/opt-level/3/synthetic/docs --native` (absolute paths) →
     `PASS botzin-validate: VALID ticks=4000 final_hash=0x7f1f7cb1a1b2f8c6 score[0]=-2 score[1]=-4`, and the same
     hash for the replay the new `.wasm` recorded (`work/opt-level/t305/synthetic`). The WebAssembly engine drives
     `botzin_sim_step` (`Run::step`, `packages/validator/src/host.rs`), so its 7.3 → 6.4 µs is this task's
     state-copy and event work (−12%).
  4. `dyn` on the tick path, measured (native: `cargo test -p botzin-sim --release --lib -- --ignored --nocapture
--test-threads=1 wrapper_timing`, median of 15 runs over 4 000 ticks, µs per tick; WebAssembly:
     `measure.sh`):
     - **E1, `&dyn ProjectileStep` in `tick_with`** (two calls per tick: `fire` per shot, `step`): made
       `tick_with<P: ProjectileStep + ?Sized>`. Native `replay_step` 1.628 / 1.640 (`dyn`, two builds) against
       1.627 / 1.620 (generic); local `Session::step` 3.734 / 3.853 against 3.695 / 3.679; WebAssembly
       (`t305-e1`) 6.5 µs (4 960x) against 6.4 (4 970x) for `dyn`; `.wasm` +2 331 bytes. Not faster on the shipped
       target and inside the noise of `replay_step`: reverted, `dyn` kept (also for `Env.projectiles` and
       `sync_test`, which feed the same two calls).
     - **E2, `&dyn WorldQuery` and `&mut dyn FnMut(CollisionFace<'_>)` on the movement collision chain** (the
       hottest `dyn` use: `step_body`, `update_move`, `find_contact`, `update_pos`, `step_up`, `PlayerWorld`, and
       every per-face callback of the terrain squares, static shapes, interior hulls and player boxes): the chain made
       generic over `W: WorldQuery`, a generic `visit_faces_with<F: FnMut + ?Sized>` beside the `dyn` method,
       generic `visit_collision_polys`/`square_polys`/`visit_faces`/`intersecting_hulls`, and the shipped
       `StaticsWorld` reached statically (a `WorldQuery::as_statics` hook in `step_selected`, `dyn` fallback for other
       worlds). Same hash (`0x66b56591e9741801`, all 338 crate tests pass). Native `replay_step` 1.614 / 1.569
       against 1.628 / 1.640 (2.5 to 4% faster); WebAssembly (`t305-e2`) 6.4 µs (4 970x, runs 0.025 to 0.027 s)
       against 6.4 µs (4 970x, runs 0.025 to 0.027 s) with `dyn`; `.wasm` 1 464 431 → 1 493 229 bytes (+28 798).
       Not faster on the shipped target (the sim ships only as WebAssembly: the browser and the validator's
       `wasmtime` both run the `.wasm`), and larger: reverted, `dyn` kept.
     - Kept without a separate experiment, `HYPOTHESIS` that they cannot be faster when E1 and E2 were not: the
       remaining `Ctx.world` calls of the tick (`flight.rs` `ProjectileWorld` and the explosion coverage casts,
       `field_items.rs` item fall cast, `spawn.rs`, `turn.rs` mission-area test), a handful per projectile, item,
       spawn or turn end, fewer than E2's per-face callbacks, and of the same kind as E1's two calls. `setup.rs`,
       `scenario.rs`, `trajectory.rs`, `lightning.rs` and `action::equip_every_bot` are not on the tick path.
     - Why `dyn` costs nothing measurable here (inferred, not profiled: there is no profiler on this host): the
       indirect calls are a small share of the tick next to the sweep and clip arithmetic they call, and
       WebAssembly's `call_indirect` to a stable target is predicted as well as a direct call.
- **Output:** wrapper timings, native release, median of 15 runs (`work/opt-level/t305-timing-before.txt` on HEAD,
  `t305-timing-after.txt`): local `Session::step` (decode + tick + copy) 4.158 → 3.734 µs (−10%); local
  `Session::frame` 0.802 → 0.794 (unchanged: the frame path still builds and writes a snapshot); a rollback round of
  two peers (two `net_step`, two frames, two `net_outgoing`, the `net_receive`s due, 232 rollbacks per run)
  46.719 → 41.546 µs (−11%); `SnapshotRing` save + restore 1.060 → 0.205 µs (5.2x); `replay_step` 1.607 → 1.628
  (code unchanged, noise). WebAssembly bench 7.3 → 6.4 µs per tick on this host (`t305-before`, `t305`). What
  limits the local tick now (inferred from the figures): the tick itself (1.6 µs native) and `decode_tick_inputs`
  (25 allocations; the difference between `step` and `replay_step`); one state copy costs about 0.1 µs (half the
  ring's save + restore).
- **Learned:** `#[derive(Clone)]`'s `clone_from` is `*self = source.clone()` on 1.99.1 (measured: 36 allocations per
  save). Field-wise `clone_from` is not enough for a zero count: lengths and `Option`s that differ between the two
  states drop and re-create elements, so the hot copies need spares, and reused texts need room. Events moved instead
  of cloned must come back to the tick's text pool, or the pool drains and the tick allocates instead. Static
  dispatch of the tick's `dyn` gains 2 to 4% natively and nothing in WebAssembly.
- **Next:** validator pass. The out-of-scope allocations below (input and message codecs, snapshot and frame writing,
  `outgoing`) are the remaining per-tick and per-frame allocations of the shell's path; each is its own task.

### Validation (2026-11-14, Opus re-architect) - FAIL

- **Citations.** No original-game claims. Read the whole diff against `702abd8` and the four untracked files.
  `state_clone!` (`game-schema/src/state.rs`) and every `StateCopier` copy (`sim/src/state_copy.rs`) name every field
  without `..` (struct literal plus exhaustive destructuring), so a new field fails to compile. A `copy:` field that is
  not `Copy` fails too (move out of `&`). The hash is a serde walk, so capacity and spare order cannot reach it.
  `TickInputMap` matches the `BTreeMap` answers (`get`, `insert`, `or_insert`, `range(..t).next_back()`,
  `split_off`). `PendingHashes` keeps the old `len() < 16` guard, including the skipped replace at 16.
  `order`/`[ClientInput; 2]` sits behind the unchanged exactly-two-clients check. `sorted_rtt` stays the multiset of
  `rtt`. `Run::step` copies into `next` and rotates only on `Ok`, so a failed tick leaves `state`, `prev`,
  `debug_pending` and the tick's buffered events as HEAD left them. Event text is recycled only after
  `write`/`write_frame` consumed the snapshot. `test_logs` gates only `#[cfg(test)]` fields.
- **Oracle.** Worker records `work/runs/702abd8-*` are stale (key now `702abd8-d91fa939c784c555`), so I ran my own.
  1. `cargo test -p botzin-sim --lib -- --nocapture once_warm` printed 0 for the ring (save and restore), the session
     (step and receive, 4 220 rollbacks), the shell tick wrapper and the shell rollback wrappers `[0, 0]`. PASS.
  2. `cargo test -p botzin-sim -p botzin-validator -p botzin-game-schema` passed (sim lib 338 passed, 4 ignored = the
     new timings; game-schema 15). `git diff -U0` removes no line in any existing test. `cargo clippy ... --all-targets
-- -D warnings` and `cargo fmt --check` are clean. PASS.
  3. Release-profile validators for HEAD (`git archive` copy, profile `abhead`) and for the tree (`abwt`), 6
     alternating native `bench --runs 15` (`work/t305-val/ab-native.log`): HEAD 16 502 to 17 548x (mean 16 990, prints
     1.8 twice and 1.9 four times); tree 16 688 to 17 237x (mean 16 994, prints 1.9 six times). WebAssembly, same
     binary, alternating sim dirs (`work/t305-val/ab-wasm.log`): HEAD wasm 7.3/7.4/7.6, tree wasm (`a7350df6`, the
     current `dist`) 6.7/6.6/6.7. `check ... --native` printed `VALID ticks=4000 final_hash=0x7f1f7cb1a1b2f8c6`, and
     so did the tree wasm's own replay. WebAssembly PASS. Native: no slower than the baseline build A/B, so PASS on
     evidence. The literal 1.8 is below HEAD's own run-to-run noise on this host: `result-3.txt`'s 17 477x is a
     high-end run.
  4. FAIL as written. E1 (`&dyn ProjectileStep`) and E2 (the movement collision chain) have before and after
     figures. The `&dyn WorldQuery` in `Ctx` (`tick.rs`) and its calls in `flight.rs`, `field_items.rs`, `spawn.rs`
     and `turn.rs` were kept with no figure (labelled `HYPOTHESIS`), but the box was ticked.
- **Frames.** None.
- **Diff.** No `#[allow]`, no `unsafe`, no non-test `unwrap`/`expect`/indexing, and no `mem::take` of sim state (the
  only new one is `pending_spare`). Writes stay inside the task's paths. Minor: `copies_between_states_of_any_shape`
  never varies the client count, and `emptied(&emptied(..))` duplicates `emptied(..)`, so `ClientState`'s spare and
  `fresh` paths have no test. `hash_log` now preallocates about 1 MB per `NetSession`.
- **Verdict.** FAIL on oracle item 4 only. Close it with one measured experiment that makes `Ctx.world` generic, or
  static for the shipped `StaticsWorld`, with `measure.sh` and native figures, then keep `dyn` or the generic form on
  those figures. The other route is for the orchestrator to re-scope item 4 with a written reason. Items 1 to 3 need
  no rework.

### Attempt 2: 2026-11-14, re-architect (Opus, worker)

- **Tried:** the two points of the validation entry above, nothing else.
  - **E3, `Ctx.world`.** `Ctx.world` became `WorldRef<'a>` (`packages/sim/src/world.rs`): an enum of
    `Statics(&StaticsWorld)` and `Other(&dyn WorldQuery)`, built once per `Ctx` from a `WorldQuery::as_statics`
    hook, whose `WorldQuery` impl matches and calls the shipped `StaticsWorld` directly. That reaches every
    `ctx.world` call of the tick statically for the shipped world: `flight.rs` (`ProjectileWorld`'s inner world, its
    `cast_hit`, `inside_mission_area` and `ground_height`, and the two explosion-coverage casts), `field_items.rs`
    (the item fall cast), `spawn.rs` (`cast_segment`, `fluid_masks`) and `turn.rs` (`inside_mission_area`). It is the
    smaller honest change: a generic `Ctx<'a, W>` would put a type parameter on the 55 functions that take a `Ctx`
    and on `ProjectileStep`, for the same calls. `PlayerWorld` kept the `dyn` world (`as_dyn()`), since E2 measured
    that chain. All 339 lib tests passed with E3, same final hash.
  - **Test gap.** Added `copies_between_client_counts_and_distinct_shapes_equal_their_source`
    (`packages/sim/src/tests/state_copy.rs`, with helpers `with_clients` and `distinct`). A fixed sequence grows a
    target from two clients to four with no spare client (`Spare::fresh` for `ClientState`), shrinks it to one (three
    clients become spares) and grows it to four again from them, then copies 2 → 3 → 1 clients and into the distinct
    shape; then 6 000 seeded copies among seven shapes (one, two, three and four clients, emptied, grown, and a
    `distinct` state with one client, no bots, three projectiles with a 34-byte key, two field items, another map and
    content version). Every copy is compared with its source and with `clone`. The existing test is unchanged.
- **Oracle 4, E3 figures** (`work/opt-level/t305-e3-native-ab.txt`, `t305-e3-wasm-ab.txt`, `t305-e3.txt`):
  - Native, release, median of 15 runs per build, alternating builds without and with E3 (pre, post, pre, post):
    `replay_step` 1.681 / 1.610 without against 1.892 / 1.655 with; local `Session::step` 3.780 / 3.726 against
    3.711 / 3.757; rollback round 42.131 / 41.620 against 40.734 / 41.392.
  - WebAssembly, one validator binary, alternating sim dirs (`t305` = the tree without E3, `.wasm` `a7350df6`;
    `t305-e3` = with E3, `99d08539`), `bench --sim-dir ... --runs 15`: without 5 000x, 4 944x, 4 989x (median
    4 989x, 6.4 µs); with 4 962x, 4 948x, 5 026x (median 4 962x, 6.4 µs). The `measure.sh t305-e3` run alone printed
    5 065x (6.3 µs), inside that spread. `.wasm` 1 464 431 → 1 465 847 bytes (+1 416).
  - Not faster on the shipped WebAssembly target (and not natively): **reverted**, `Ctx.world` stays
    `&dyn WorldQuery`.
- **Every tick-path `dyn` and the experiment that measured it** (no `HYPOTHESIS` left):
  - `Ctx.world` (`tick.rs`), every `ctx.world` call in `flight.rs` (`ProjectileWorld`'s inner world and the two
    explosion-coverage casts), `field_items.rs`, `spawn.rs` and `turn.rs`; the `world: &dyn WorldQuery` parameter of
    `tick_with`, `Env.world` (`net/session.rs`) and `sync_test` (`rollback.rs`), which only feed `Ctx.world`: **E3**.
  - `&dyn ProjectileStep` in `tick_with`, `Env.projectiles` and `sync_test` (the same two calls per tick): **E1**.
  - The movement chain: `PlayerWorld`'s world (`player_move.rs`), `step_body`, `update_move` and `find_contact`
    (`player_physics.rs`), `update_pos` and `step_up` (`player_sweep.rs`), and every `&mut dyn FnMut` visitor under
    `visit_collision_faces` (`world.rs`, `terrain_world.rs`, `terrain_world/polys.rs`, `statics_world.rs`,
    `interior_world.rs` `visit_faces` and `intersecting_hulls`): **E2**.
  - Not on the tick path: `setup.rs` and `scenario.rs` (match start), `action::equip_every_bot` (tests only),
    `trajectory.rs` (the shell's aim aid, `botzin_sim_trajectory`), `lightning::pick_bot_target` (the shell's
    `botzin_sim_lightning_target` query), and `ProjectileWorld`'s own `visit_collision_faces`, which returns `None`
    without calling its visitor.
- **Oracle 3, native half:** ruled PASS on evidence by the validation entry above (HEAD and the tree A/B the same
  speed; the literal 1.8 sits inside HEAD's own run-to-run noise), not on the literal figure.
- **Oracle** (after the last source edit; E3 reverted, the sim `.wasm` rebuilt to the same bytes, `a7350df6`):
  1. `cargo test -p botzin-sim --lib -- --nocapture once_warm` → PASS: `snapshot ring over 10000 ticks after
warm-up: save 0 allocations, restore 0 allocations, 0 ticks with any`; `rollback session over 12000 rounds after
warm-up: SessionAllocations { step: 0, receive: 0, steps: 24000, received: 24000, rollbacks: 4220 }`; `shell
tick over 2000 ticks after warm-up: 50000 allocations, of which the input decoder 50000; the wrapper 0`;
     `shell rollback tick ... the wrappers [0, 0]`; `test result: ok. 4 passed`.
  2. `cargo test -p botzin-sim -p botzin-validator -p botzin-game-schema` → PASS: sim lib `test result: ok. 339
passed; 0 failed; 4 ignored` (the new copy test included; the 4 ignored are the timings), game-schema
     `15 passed`, 0 failed anywhere. No existing test edited.
  3. `botzin-validate check work/opt-level/3/synthetic/case-pristine.replay --docs work/opt-level/3/synthetic/docs
--native` → `PASS botzin-validate: VALID ticks=4000 final_hash=0x7f1f7cb1a1b2f8c6`. Bench figures as in attempt
     1 and the validation entry (the `.wasm` is byte-identical).
  4. PASS: E1, E2 and E3 figures above cover every tick-path `dyn`.
- **Learned:** reaching the shipped world statically for the rules' world queries changes nothing measurable either:
  those calls are a few per projectile, item or turn event, each a ray cast that costs far more than the dispatch.
- **Next:** validator pass.

### Validation 2 (2026-11-14, Opus re-architect) - PASS

- **Citations.** None needed (no original-game claims).
- **Diff since validation 1.** `git diff HEAD --stat -- packages` gives the same 12 files and the same line counts as
  at validation 1. Since then, only these files changed on disk:
  - `tests/state_copy.rs` (13:43): the new test plus its helpers `with_clients` and `distinct`; the 4 000-copy test
    above it is unchanged.
  - `tick.rs`, `world.rs`, `flight.rs`, `field_items.rs`, `spawn.rs`, `turn.rs`, `statics_world.rs`, `player_move.rs`
    and `trajectory.rs` (13:51, the E3 revert): all but `tick.rs` match HEAD (not in `git status`), and `tick.rs`'s
    diff is still only the `recycle_event_text` move.
  - `grep -rn "WorldRef\|as_statics\|as_dyn" packages/sim/src` finds nothing. `dist/botzin_sim.wasm` is still
    `a7350df6…`.
  - `git diff HEAD -U0` removes no line from any existing test.
- **Oracle.**
  1. I re-ran `cargo test -p botzin-sim --lib -- --nocapture once_warm`. It printed the same zero counts: ring save 0
     and restore 0; session step 0 and receive 0 over 4 220 rollbacks; shell tick wrapper 0; shell rollback
     wrappers `[0, 0]`. `4 passed`. PASS.
  2. I re-ran `cargo test -p botzin-sim -p botzin-validator -p botzin-game-schema`: sim lib `339 passed; 0 failed;
4 ignored`, game-schema `15 passed`, exit 0. `cargo clippy -p botzin-sim --all-targets -- -D warnings` exit 0.
     PASS.
  3. Carried forward from validation 1: the shipped `.wasm` and the non-test source are unchanged. Re-checked
     `target/abwt/botzin-validate check ... --native` (built from this source): `VALID ticks=4000
final_hash=0x7f1f7cb1a1b2f8c6`. PASS (the native half is judged on evidence; see validation 1).
  4. The E3 files `work/opt-level/t305-e3-native-ab.txt`, `t305-e3-wasm-ab.txt` and `t305-e3.txt` exist and match
     the entry (native `replay_step` 1.681/1.610 without E3 against 1.892/1.655 with; `.wasm` `99d08539`, 1 465 847
     bytes).
     - My own WebAssembly A/B, one binary, alternating sim dirs over 4 pairs (`work/t305-val/ab-wasm-e3.log`,
       busier host): without E3 4 552 to 4 739x (mean 4 642), with E3 4 535 to 4 800x (mean 4 677). The ranges
       overlap, so E3 is not measurably faster.
     - I took the native figures from the worker's file; the E3 native build was not kept.
     - Coverage, from my own `grep -rn "dyn "` over the non-test sim source:
       - **E3:** `Ctx.world` and its constructors (`tick.rs:63/91/112`), the `world` parameter of `tick_with`, `Env`
         (`net/session.rs:46`), `sync_test` (`rollback.rs:94`), and `flight.rs:454`.
       - **E1:** `ProjectileStep` (`tick.rs:515`, `session.rs:48`, `rollback.rs:95`).
       - **E2:** `player_move.rs:244/313/333`, `player_physics.rs:43/335`, `player_sweep.rs:18/145`, `world.rs:111`,
         `terrain_world.rs:623`, `terrain_world/polys.rs:43/70`, `statics_world.rs:440`,
         `interior_world.rs:678/1011`.
       - **Not on the tick path:** `setup.rs`, `scenario.rs`, `trajectory.rs` (the `botzin_sim_trajectory` export),
         `lightning.rs:1031` (only `ffi.rs:984`, the target query), `action.rs:562` (tests only),
         `world.rs:178/222` (test worlds whose visitor is unused) and `flight.rs:471` (visitor unused).
       - **Missing from the worker's list:** `apply_debug_command`'s `world: &dyn WorldQuery` (`tick.rs:464`). It runs
         only after a tick that has a queued dev-build debug command, and it only feeds a `Ctx`, so E3 covers it.
     - E3 used an enum for the shipped world, not a generic `Ctx<W>`. `rust.md` names enums and generics as the
       static forms, and the worker recorded why. PASS.
- **Test.** The new test (`tests/state_copy.rs`, from about line 348) varies the client count both ways:
  - The fixed sequence, with a new copier, goes 2→4 clients (no spare, so `ClientState`'s `Spare::fresh`), then 4→1
    (three spares kept), then 1→4 (spares reused).
  - The 6 000 seeded copies over seven shapes (1, 2, 3 and 4 clients, emptied, grown, `distinct`) assert both `==`
    and `== clone()`. The fixed sequence asserts `==` only, which is enough because `clone` equals its source.
- **Frames.** None.
- **Done when.** All five boxes are ticked, and items 1 to 4 now pass. The task-file diff leaves the oracle text
  unchanged.
- **Verdict.** PASS.
