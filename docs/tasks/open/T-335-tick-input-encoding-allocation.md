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
- **Attempts:** 0/3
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

## Attempt log
