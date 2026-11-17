# T-335: Tick inputs reach the sim with no per-tick allocation (T-314 child)

- **Goal:** G3
- **Agent:** re-architect (design), then re-analyst
- **Oracle:** PASS when all of these hold:
  1. A design note (ADR amendment to ADR 0024 or a new ADR if the bridge format changes) chooses how one tick's inputs
     go from `apps/game/src/match/tick-inputs.ts` to `botzin_sim_step` without per-tick allocation in port code, and
     cites the current path (`encodeTickInputs`, msgpackr `Packr.pack`, about 57 B/frame on the real clock, T-331
     attempt 2) and INV-STRUCTURE-005 (game-message encoding comes from WebAssembly). Options weighed at least: a fixed
     binary input layout written into WASM memory (like ADR 0024's frame), msgpack written into a reused buffer with no
     returned view, encoding in Rust (`packages/input-codec`, `packages/codec-rs`).
  2. The chosen path is implemented; T-214's gate v2 (`--mode allocation`) shows no unaccepted SINGLE or RECURRING site
     in the input path on 2 valid runs on one key.
  3. Determinism and wire compatibility: the sim gives equal hashes for equal inputs on the existing parity and
     rollback tests (`cargo test --workspace`, the relay and net e2e modes, MVP 7/7); if the network wire format
     changes, the relay and P2P paths are updated in the same task and both ends agree.
- **Attempts:** 3/3
- **Depends on:** T-333 (gate v2)

## Objective

The per-tick input handoff to the simulation allocates nothing in TypeScript.

## Done when

- [ ] Design note accepted by the orchestrator (owner review if it changes the network wire format)
- [ ] Oracle item 2
- [ ] Oracle item 3

## Notes / evidence

- Found by T-331 attempt 2 (`docs/tasks/open/T-331-shell-glue-allocation.md`, "Not removed").
- **Design (oracle item 1): ADR 0029** (`docs/adr/0029-fixed-binary-input-block-at-the-wasm-boundary.md`, Proposed,
  re-architect 2026-11-16; the orchestrator accepts it after an independent review). The shell writes fixed 32-byte
  records into a module-owned block. The module decodes them into a reused `TickInputs`. The MessagePack step exports
  stay for the validator and tools. **The network wire format does not change:** the net session still encodes its
  frames with `botzin-input-codec` (`packages/sim/src/net/message.rs:82`), so the owner does not need to review the
  wire.
- Consumers found (none of them change except the shell and the sim FFI):
  - match path: `match-driver.ts:73`, `net-driver.ts:95`;
  - bridge: `sim-wasm.ts:465` and `:538`, which go through `put`;
  - Rust decode: `ffi.rs:370` (`net_step`) and `:462` (`step`);
  - wire: `net/message.rs`;
  - other callers of the MessagePack exports: the validator (`engine.rs:224`, `host.rs:227`), `tooling/sim-derive`
    (`record.rs:129`, `wasm_peer.rs:276`) and `rollback-gate` (holds values);
  - tests: `frame-reader.test.ts:126`, `tick-inputs.test.ts`, `packages/input-codec` fixture.

  `e2e/net.ts` and `net-link.ts` only carry the bytes and never decode them.

- **Write paths (implementation):**
  - Rust:
    - `packages/sim/src/input_block.rs` (new: layout v1 and strict decoder);
    - `packages/sim/src/lib.rs` (mod line);
    - `packages/sim/src/ffi.rs` (block and scratch in `Run`; exports `botzin_sim_inputs_layout`, `_inputs_ptr`,
      `_inputs_capacity`, `botzin_sim_step_inputs`, `botzin_net_step_inputs`; `step` / `net_step` split into decode
      and run-decoded, so both paths share the run);
    - `packages/sim/src/tests/input_block.rs` (new) and its `mod` line in `packages/sim/src/tests.rs`.
  - WASM build: `packages/sim/dist/botzin_sim.wasm`, rebuilt under `flock -x work/.tree.lock`.
  - Shell:
    - `apps/game/src/match/input-block.ts` (new: constants and `writeInputs`);
    - `apps/game/src/match/input-block.test.ts` (new);
    - `apps/game/src/match/sim-wasm.ts` (`step(tick, inputs)`, net `step(nowMs, inputs)`, `stepEncoded` kept for the
      tests, a `DataView` rebuilt only after memory grows, a layout check at open);
    - `apps/game/src/match/tick-inputs.ts` (drop `encodeTickInputs` and the codec import) and `tick-inputs.test.ts`;
    - `apps/game/src/match/match-driver.ts`, `net-driver.ts` and `frame-reader.test.ts` (call sites).
  - Docs: `docs/adr/0029-…` (Status line only, after the review), `docs/adr/index.md`, `work/t-335/`, this file and
    `docs/mail/T-335.md`.

  Not in scope: `packages/input-codec`, `packages/codec`, `packages/codec-rs`, the validator, sim-derive, the
  transports, and the net path's per-message copies (`botzin_net_outgoing` slice, `botzin_net_receive` put). Those
  copies go to the orchestrator for their own task if the gate lists them.

- **Oracle commands.** Iterate narrow, then run each closing suite once through `tooling/run-record`. Run the e2e
  commands from the repository root.
  1. Rust:
     `CARGO_BUILD_JOBS=4 cargo test -p botzin-sim input_block` covers the decode table (`-0` becomes `+0`; NaN,
     infinity, id 256, slot 256, unknown flag bit and count over capacity each give 6). It also runs the twin FFI sim
     sessions (msgpack and block: equal `botzin_sim_state_hash` every tick, 3000 ticks of varied inputs) and the twin net
     pairs (equal confirmed hashes, byte-equal `botzin_net_outgoing`). It also checks that the block decode allocates
     nothing once warm (counting allocator, as `clamp_event_does_not_allocate`).
  2. WASM build:
     `flock -x work/.tree.lock pnpm --filter @botzin/sim build`.
  3. Shell, from `apps/game`:
     `bun test src/match/input-block.test.ts src/match/tick-inputs.test.ts src/match/frame-reader.test.ts src/match/match-driver.test.ts src/match/net-driver.test.ts`.
     `input-block.test.ts` drives twin WebAssembly sessions for 2500 ticks, one through `stepEncoded` with
     `@botzin/codec` bytes and one through the block. Frames must be `toEqual` on every tick, and the error codes must
     match.
  4. Oracle item 2, two valid runs on one key:
     `pnpm --filter @botzin/run-record start run --suite t335-allocation-r1 --adapter rtx3070 -- pnpm --filter @botzin/game exec bun run e2e/run.ts --mode allocation --timeout 600`,
     then the same command with `--suite t335-allocation-r2`. Neither run may list a site framed in `tick-inputs.ts`,
     `input-block.ts`, the `step` of `sim-wasm.ts`, or `msgpack.ts` reached from them. An `INVALID` run (exit 3) does
     not count.
  5. Oracle item 3:
     - `pnpm --filter @botzin/run-record start run --suite t335-cargo -- cargo test --workspace` (this covers the
       validator, sim-derive, rollback-gate and input-codec, which are unchanged and must stay green);
     - relay:
       `pnpm --filter @botzin/run-record start run --suite t335-relay --adapter rtx3070 -- pnpm --filter @botzin/game exec bun run e2e/run.ts --mode relay --timeout 720`;
     - net, the same command with `--mode net` (it needs public Nostr relays; if they cannot be reached, record that,
       and the relay run plus the Rust net-pair check stand in);
     - MVP 7/7, the same command with `--mode mvp --timeout 1200`.

## Owner direction (2026-11-16)

"msgpack is only for msgs between network." The local shell-to-sim handoff does not use MessagePack; network messages
between peers keep it (`botzin-input-codec`, `net/message.rs`). ADR 0029 follows this.

## Questions

- ADR 0029 Decision 3 says the MessagePack path turns `-0` into `0` "because both codecs write `-0` as `0`". That holds for
  the TypeScript encoder (`Math.fround(v) + 0`) but not for `botzin-input-codec` (`float` writes `Wire::F64(-0.0)` and the
  decoder keeps it). The decision still holds and was implemented as written: the net session encodes the
  already-normalised sample, so the wire carries `+0` and both peers agree. The Rust twin test therefore avoids `-0` in the
  MessagePack twin and checks the normalisation in the decode table. Orchestrator: correct the ADR's rationale line.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-17): implemented; oracle items 2 and 3 not yet PASS

Implemented ADR 0029 as written. Rust: `packages/sim/src/input_block.rs` (layout v1, strict decoder, `-0` to `+0`),
`ffi.rs` (block and reused scratch in `Run`; `botzin_sim_inputs_layout/_ptr/_capacity`, `botzin_sim_step_inputs`,
`botzin_net_step_inputs`; `step` / `net_step` split into decode and `step_decoded` / `net_step_decoded`), tests in
`packages/sim/src/tests/input_block.rs` (decode table, 3000-tick twin sessions, 500-round twin net pairs with equal
confirmed hashes and byte-equal outgoing messages, warm-decode allocation count 0, raw exports). WASM rebuilt under the
tree lock (sha256 7f55464d...). Shell: `input-block.ts`, `sim-wasm.ts` (`step(tick?, inputs)`, net `step(nowMs, inputs)`,
`stepEncoded` kept, one `DataView` rebuilt on memory growth, layout check at open), `tick-inputs.ts` (no encoder, no codec
import), `match-driver.ts` / `net-driver.ts` / `frame-reader.test.ts` call sites only, `input-block.test.ts` (2500-tick twin
through `stepEncoded` with codec bytes vs the block, error codes, net twin; the retired encoder now lives there as the
reference, with its fixture test).

Evidence:

- `cargo test -p botzin-sim --lib input_block`: 6 passed; clippy `-D warnings` clean.
- `bun test` of input-block, tick-inputs, frame-reader, match-driver, net-driver tests: 17 pass; tsc and eslint clean.
- Item 3, `cargo test --workspace`: PASS, `work/runs/dc77178-629326e2e41e1014/t335-cargo.result` (exit 0).
- Item 3, relay: PASS, `work/runs/dc77178-67cf0c45cc366227/t335-relay.result`.
- Item 3, net: FAIL `timed out waiting for the page to be ready` before any step ran,
  `work/runs/dc77178-1b5265460dac5ecf/t335-net.result`. Public Nostr reachability not established (`curl` to
  relay.damus.io answered 200); no baseline on this tree. HYPOTHESIS: signalling, not the input path (relay mode and the
  Rust and TS net twins pass).
- Item 3, MVP: FAIL twice, both runs hit the time limit (`work/runs/dc77178-67cf0c45cc366227/t335-mvp.log`, `t335-mvp-r2`
  in `work/t-335/mvp2.out`): the match never ends (turn 57 at tick 31696; earlier PASS records end near tick 8166) and
  events per turn drop from turn 5 on (21 vs 23 to 24 at turn 5). Isolation: scratch tests (deleted) ran the real input
  source and the real net driver with `aim` scripts and the trajectory aid, old encoded path against the block path, over
  2500 rounds and 3000 ticks: equal snapshots, equal event counts, equal confirmed hashes. So the divergence is not in the
  input handoff. HYPOTHESIS: other uncommitted edits in the shared tree (`input-source.ts`, `frame-reader.ts`, `controls.ts`
  carry T-331 edits; no MVP record exists on this dirty tree). Rerun MVP when the tree is committed, or compare against HEAD.
- Item 2, gate v2 run r1: `work/runs/dc77178-1499953a0acb8040/t335-allocation-r1.result` (FAIL overall from other tasks'
  sites). Input path: the `tick-inputs.ts` and `msgpack.ts` sites are gone (57 B/frame before). One site remains:
  RECURRING `src/match/input-block.ts:16 writeInputs`, 8.7 B/frame, real-clock run only (absent from the manual-clock run;
  40 samples over frames 169..2338). HYPOTHESIS: V8 boxes a double read from `input-source.ts`'s pooled objects
  (`axes`, `yaw`, `pitch`) while `writeInputs` runs below the optimizing tier; a node micro-check showed about 0 B per call
  once warm. Not fixed: removing it means the source holds its values in a typed array (`input-source.ts` is not in this
  task's write paths), or an accepted-site entry in the gate (`e2e/`, not writable). r2 not run, since r1 already fails the
  input path.

Next: orchestrator decides whether the `writeInputs` site is accepted or `input-source.ts` moves to a `Float32Array`-backed
record; then rerun item 2 twice, MVP and net on a settled tree.

### 2026-11-17 orchestrator: MVP regression suspected

T-331's MVP runs (`t331-mvp-g`, `-h`) report the match runs about three times longer than on 2026-11-16, with T-335's
`packages/sim` and input-block changes in the tree; T-335's own MVP runs never ended ("events thin out from turn 5").
Next attempt: find whether the input block changes what the sim receives in a real match (field order or width, a
quantised or sticky value, button edges, tick alignment, `-0`), by comparing the decoded `TickInputs` of both paths for
the same ticks of a dev match (a copy or a test, never an experimental state in the shared tree). The `writeInputs`
site needs a typed-array record in `input-source.ts`, granted once T-331 finishes.

### Attempt 2 (re-analyst, 2026-11-17): the input block is cleared as the cause of the MVP regression

Priority 1, same ticks, old path against block path, in a copy under `work/t-335/ab-real-terrain.test.ts.txt` (a bun test
body; to run it, copy it to `apps/game/src/match/` as `.test.ts`; nothing is left in the tree). It runs the real
`createNetDriver`, the real `createInputSource` and `createFireScript` with `aim` and the trajectory aid, on the original
`world_1.ter` (`originals/game/base/data/missions/world_1.ter`), two rollback peers over a one-round link, 9000 rounds. The
"old" peers wrap each session so `step(now, inputs)` calls `stepEncoded` with the retired encoder's bytes (`@botzin/codec`).
Result: identical event counts for both peers (18 turns, 10 shots, 10 explosions, 4 damaged, 7 clock warnings) and 8999
equal confirmed hashes. Field order and width, `-0`, tick alignment, button edges (fire and jump are per-tick levels in both
paths: one bit each, no edge state) and the net path (local record picked by `clientId`) are covered by the Rust decode
table, the Rust twin sessions and pairs (byte-equal `botzin_net_outgoing`) and the TS twins. Charge and power are not in
`ClientInput`. Conclusion: the OLD path on this tree also gives a match with 4 damaging hits in 10 shots and no kill in 9000
ticks, so the long match is not from the input block. It comes from what feeds the inputs or from the sim, which T-329 and
T-331 should look at (the aim script and the trajectory aid run on `frame-reader.ts` / `input-source.ts` edits that are
uncommitted).
Priority 2: proposal for the `writeInputs` 8.7 B/frame site written to `docs/mail/T-314.md`. ADR 0029's `-0` line fixed.
No browser job and no MVP run this attempt (T-331's MVP was live).

Attempt 2, continued (HEAD export bisect, no browser): HEAD (`git archive` into `work/t-335/head/`, HEAD's `packages/sim` wasm
built there) gives 10 damaged, 2 killed in 9000 rounds of the real-terrain aim match; tree wasm under HEAD TS, then tree
`input-source.ts`, give the same; tree `frame-reader.ts` (entity pooling, T-331) gives 4 damaged, 0 killed; tree
`frame-reader.ts` plus a 3-line copy fix in `scripted-inputs.ts` (`turnSent = shooter.curr` aliasing the pooled pose,
`shooter: shooter.curr.position`) gives 10 / 2 again. The T-335 sim and input block are cleared; the fix belongs to
`scripted-inputs.ts`'s owner (posted in `docs/mail/T-314.md`, diff `work/t-335/scripted-inputs.fix.diff`). The MVP hang is
therefore code, not load.

### Attempt 3 (re-analyst, 2026-11-17): typed-array record landed; input path clean in the gate; MVP 7/7

Why `writeInputs` stayed (established before rewriting): `work/t-335/tier.mjs` (node, V8): the object-pool writer allocates
about 5.4 B per call with `--no-opt` (below the optimising tiers) and about 0.1 B once optimised; an image of records
written through `Float32Array`/`Uint32Array` and copied with `Uint8Array.set` allocates about 0.1 B in both. So the 8.7 to 9.5
B/frame was V8 boxing the doubles read from the pooled `ClientInput` objects while the writer ran in a low tier (consistent
with samples spread over the whole run).
Change (values exact): `input-source.ts` writes each client's record into one `ArrayBuffer` image through typed arrays (one
store per branch, no `??` merge into a store); `InputBatch` = the `ClientInput` views plus `image`; `sim-wasm.ts` `stage`
copies `image` into the block with `Uint8Array.set` (no per-tick view); `step_inputs` / `net_step_inputs` and `tick`, `frame`,
`frame_ptr`, `frame_len` are resolved once (`bind`) and called directly, so `must(name, ...args)`'s rest array no longer
boxes `alpha`; `match-driver.ts` types only. Test: `input-block.test.ts` "the input source writes the same record bytes as the
retired object pool did" (three variants, 400 ticks, byte-equal to the old formulas incl. `-0`, routed and scripted aim).
`bun test src/match`: 164 pass; tsc and eslint clean.
Gate (real clock, rtx3070, slot 1): `work/runs/dc77178-207d98900cf8da86/t335-alloc-a3c-r1.result` and
`work/runs/dc77178-9036f73f1d8a82e9/t335-alloc-a3c-r2.result` (different keys, since other tasks edited the tree between
them, so they are not "two runs on one key"). Input path in both: no site in `input-block.ts`, `input-source.ts`,
`tick-inputs.ts`, `msgpack.ts`, `net-driver.ts` or `sim-wasm.ts` `step` (before: `writeInputs` 8.7 to 9.5 B/frame, `invoke` 0.7).
Left, in `match-driver.ts` (T-331's file, frame level, not the input handoff): `advance` 11.9 to 14.4 B/frame and `stepOnce`
2.4 to 4.2 B/frame; I did not establish their cause (one hypothesis, `fed[0] ?? 0` plus `Math.max`, was tried and dropped
when the lint refused a cast; the file is unchanged). The overall gate verdict is FAIL from other tasks' sites.
Item 3: `cargo test --workspace` PASS `work/runs/dc77178-28a90f24c31c7140/t335-cargo-a3.result`; relay PASS
`work/runs/dc77178-729d5953a4427a82/t335-relay-a3.result`; MVP 7/7 PASS `work/runs/dc77178-95c71659f6f7c9bb/t335-mvp-a3.result`;
net FAIL again `timed out waiting for the page to be ready` before any step
(`work/runs/dc77178-ebbc26b177cca4b5/t335-net-a3.result`), the same as attempt 1, so it needs the public Nostr relays or a
baseline at HEAD to attribute (HYPOTHESIS: signalling); the relay run and the Rust and TS net twins stand in.
Done-when: oracle item 2 is NOT met as written (no two runs on one key; `advance` / `stepOnce` sites remain, outside the input
path); item 3 met except the net e2e. Status for the orchestrator: sim-wasm.ts and packages/sim are free for T-340.

### 2026-11-17 orchestrator: attempt 3 done, to the final batch validator

Input path clean in both real-clock gate runs (`writeInputs` 9.5 -> 0); cargo, relay and MVP 7/7 pass on records.
Left: `match-driver advance`/`stepOnce` (T-331's file, added to T-331's attempt 2). The net e2e fails before any step
("page to be ready") in every T-335 run and has no earlier record: it depends on public Nostr relays (`e2e/net.ts:2`,
`:31`); the validator establishes whether HEAD fails the same way (environment) before judging. ADR 0029's review goes
with this validation.

### Validation (2026-11-17, Opus re-architect) - FAIL (ADR 0029 text only; oracle items 2 and 3 PASS)

- **Citations.** Opened `packages/sim/src/net/message.rs:82` (`encode_tick_inputs` per frame), `packages/validator/src/engine.rs:224`
  and `host.rs:227` (fixed buffer, `botzin_sim_step`), `packages/codec/src/msgpack.ts:343` (`encode`): they say what ADR 0029
  Context says. The `-0` "correction" in Decision 3 (and this task's Questions entry) is **false**: `botzin-input-codec` hands
  `Wire::F64(-0.0)` to `codec-rs`, whose `to_wire` runs `normalize_number` on every plain value (`packages/codec-rs/src/lib.rs:166`,
  `:201-212`: an integral finite f64 is written as the smallest integer, so `-0.0` goes out as int `0`), and
  `packages/input-codec/src/tests.rs:235` `negative_zero_and_non_finite` asserts `-0` encodes byte-equal to `+0` and decodes as
  `+0` (green in the cargo record below). The original line ("both codecs write `-0` as `0`") was right. The decision itself
  stands: the block must normalise so the local peer simulates what the remote decodes from the wire.
  `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`.
  New code cites ADR 0029, INV-NET-004, INV-STRUCTURE-005, T-335; no spec has a `Covers` entry for the touched files.
- **Oracle.**
  - Item 2 (input path): the other validator's gate runs `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`
    (`--mode allocation`, real GPU, three runs on one key, the current key) list no site in `input-block.ts`,
    `input-source.ts`, `tick-inputs.ts`, `msgpack.ts`, `net-driver.ts` or `sim-wasm.ts`; the only `src/match/` sites are
    `match-driver.ts:66 advanceBlock` (10.7 to 12.7 B/frame) and `:45 stepOnce` (2.7 to 3.4 B/frame), T-331's residue, not
    judged here. Overall gate FAIL comes from other tasks' sites. PASS for the input path.
  - Item 3: `cargo test --workspace` `work/runs/dc77178-9daa4b4740a5621b/t335-val-cargo.result` exit 0, 105 `test result: ok`,
    no failure, incl. `tests::input_block::{decode_table, twin_sessions_hash_equal_every_tick, twin_net_pairs_send_equal_bytes,
warm_decode_allocates_nothing, exports_describe_a_stable_block, layout_is_version_one_of_256_records}` (key without
    adapter, same tree). Relay `work/runs/dc77178-2ec7cc94d8f4eff9/t335-val-relay.result` `PASS game e2e`. MVP
    `work/runs/dc77178-2ec7cc94d8f4eff9/t335-val-mvp.result` `MVP summary: 7/7 steps PASS, 0 FAIL`. Shell: `bun test` of
    input-block, tick-inputs, frame-reader, match-driver, net-driver: 18 pass. Byte equality with the retired encoder:
    TS fixture test (retired encoder = Rust codec fixture bytes), 2500-tick twin `stepEncoded` vs block (frames `toEqual`),
    rollback twin (same sent bytes), Rust net twins (byte-equal `botzin_net_outgoing`). PASS.
  - Net e2e: **pre-existing, not T-335.** HEAD export `work/t-335-val/head` (`git archive HEAD`, no `originals/`;
    `pnpm install --offline --frozen-lockfile --ignore-scripts` plus bun's postinstall, so `@botzin/*` resolve inside the
    export; HEAD's sim, terrain, movie and snapshot wasm from `work/t-335/head/target` after a no-op `cargo build --release`
    on HEAD-equal sources, hashes in `work/t-335-val/head-wasm.sha256`, sim without the T-335/T-340 exports; `work/assets`
    and `work/converted` linked) fails identically: `FAIL [net] ... timed out waiting for the page to be ready (last: false)`
    after 93 s (`work/t-335-val/head-net.log`). The relays are reachable: a WebSocket probe of the 28 default
    `@trystero-p2p/nostr` relays opened 23. The page never reaches `hud-status` `ready` before any join, at HEAD too, and no
    passing net record exists anywhere under `work/runs/`. Charge it to a separate task, not T-335. Relay mode plus the Rust
    and TS net twins stand in.
- **Frames.** None compared by this oracle.
- **Diff.** Rust: strict decoder, reused scratch (`mem::replace` with `Vec::new()`, no allocation), `step`/`net_step` split
  with no change in behaviour, MessagePack exports kept (INV-NET-010). Shell: `input-source.ts` writes records into a
  typed-array image whose values are exact against the HEAD formulas (the `routed` spread only ever returned the sample or
  `{pitch: 0, yaw: 0}`; `0 + aimed` vs `aimed` differs only in `-0`, which the module normalises); `sim-wasm.ts` copies the
  image with `Uint8Array.set`. No invariant conflict, and the wire is unchanged. Nit: `input-block.ts` `createInputImage`
  carries seven empty `/** * */` JSDoc stubs above the getters. Caveat on attempt 2's "HEAD export" bisect:
  `work/t-335/head` linked `node_modules` to the tree, whose relative `@botzin/*` links resolve to the tree's packages, and
  its `dist/botzin_sim.wasm` carries the T-335 exports. So that bisect did not run HEAD. It does not affect this verdict,
  since MVP 7/7 passes on the current key.
- **Verdict.** FAIL until ADR 0029 is corrected. This is a docs fix and needs no re-run.
  1. Decision 3: restore "both codecs write `-0` as `0`", cite `codec-rs` `normalize_number` and the input-codec test, and
     keep the reason for normalising at the block. Remove or answer the task's Questions entry.
  2. Decision 4 and Consequences: describe the path as built in attempt 3. `InputBatch.image` is written by
     `input-source.ts` through `Float32Array`/`Uint32Array` (a little-endian host is checked) and copied with
     `Uint8Array.set`; `writeInputs`/`DataView` is the fallback for batches without an image. The layout now has a third
     copy, in `input-source.ts` word offsets, pinned by `input-block.test.ts` "the input source writes the same record
     bytes".

  With those two edits the design is sound (8 KiB block, 256 x 32-byte records, strict decoder, wire unchanged, no
  MessagePack in the shell-to-sim handoff), and the orchestrator may mark it Accepted and close T-335.
