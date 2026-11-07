# T-135: Headless re-simulator and validator entry

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** ADR 0020, Decision 7, row C, every item, verbatim (`docs/adr/0020-match-integrity.md`).
- **Attempts:** 1/3
- **Depends on:** T-134 (done: `packages/sim/src/net/replay.rs`, `docs/research/replay-format.md`)

## Objective

A Rust crate, CLI and `.wasm` validator entry that re-simulates a replay with the shipped sim by hash, using only derived simulation data (INV-NET-010). After the MVP.

## Done when

- [ ] ADR 0020 Decision 7 row C passes

## Notes / evidence

Use only derived simulation data on the validator side, never original or converted files (INV-NET-010,
INV-ORIGINALS-002): if the re-simulator needs terrain heights or hulls, derive them with a tool under `tooling/`.

## Questions

1. **A broken signature cannot be tested.** Row C lists "one signature broken", but ADR 0020 row E (Ed25519 signatures)
   is not built: replays carry `signatures: nil` and empty chunk slots. The validator rejects any replay that carries a
   signature (`SignaturesUnverifiable`, tick 0) so it never accepts an unchecked one. Which task adds row E, and should
   this task's oracle wait for it, or row C be split so the signature item moves to E? (Only the orchestrator or user
   can change the Oracle line.)
2. **Windows and macOS.** Row C asks for 100x real time "on Windows, Linux and macOS". Only Linux was run (8 000x
   natively, 2 700x under `wasmtime`, 5 400x under Bun). T-036 owns the other hosts; the code uses only `std` paths and
   `wasmtime`.
3. **The content pack is held by the validator.** It is `content.mvp.json`, which `content-import` generates from the
   decompiled scripts and the unpacked executable, so it is converted data. The ADR says the validator loads the content
   set by hash, and INV-NET-010 says "no original or converted game files". Treating the content pack as simulation
   data (rules, not assets) is my reading; the owner should confirm before anything is deployed.
4. **Native and `.wasm` sim differ in the last bit on the real world** (tick 3 980, a shot in the `Releasing` phase;
   `HYPOTHESIS`: platform libm `sin`, `cos`, `acos`). Decision needed: the ADR 0020 observer and any native re-simulator
   must run the `.wasm`, or the sim must stop using the platform libm. See `docs/research/headless-resimulator.md`.
5. **Ticks after the last whole checkpoint are unattested** (up to 29). Should the recorder end a ranked replay on a
   checkpoint, or should row E sign a final partial chunk?

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Sonnet)

- **Built:** `packages/validator` (`botzin-validator`: `validate()`, strict replay decoder, verdicts, `NativeEngine`,
  `WasmEngine` over `wasmtime`, `botzin-validate check|bench`, the `.wasm` entry `botzin_validator_validate`);
  `tooling/sim-derive` (`derive`: height-only terrain and collision-only DTS plus a manifest, checked against the
  originals; `fixtures`: two-peer match, T-134 replays, tamper set); `botzin_sim_state_hash`, `Session::state_hash`,
  `Session::replay_step` (in-place tick) and `Session::net_start_replay`/`net_export_replay` in `packages/sim/src/ffi.rs`.
  Both crates are in the root `Cargo.toml`; pnpm workspaces `@botzin/validator`, `@botzin/sim-derive`.
- **Oracle, row C item by item** (details and numbers: `docs/research/headless-resimulator.md`):
  - _Accepts the replays from B:_ PASS. `row_c_accepts_both_peers_replays` (native), `row_c_runs_the_shipped_sim_wasm_by_hash`
    (`.wasm` peers, shipped sim `.wasm` under `wasmtime`), the Bun test (`botzin_validator.wasm`), and
    `botzin-validate check` on the real world: 18 750 ticks valid, both peers' replays byte-equal.
  - _Tamper set, exact verdict and tick:_ PASS for one input changed (digest mismatch at the first checkpoint, 2 250;
    forged digests: state hash mismatch at 2 250), one hash flipped (9 390), one digest flipped, one byte of each of
    content, terrain and shapes (corrupt document, 0), plus header hash, sim build, seed, truncation. Rust
    `row_c_rejects_the_tamper_set_with_the_exact_verdict_and_tick` (and the `.wasm` twin), Bun test on cases.json.
    **FAIL (not testable): one signature broken**, there is no row E (Question 1).
  - _100x real time as WebAssembly under Bun:_ PASS, 5 401x on the real match (0.111 s per 600 s), 5 451x synthetic.
    Native 9 079x, shipped sim under `wasmtime` 2 694x.
  - _Windows, Linux and macOS:_ Linux only (Question 2).
- **Derived data (INV-NET-010):** `sim-derive derive` real world: terrain 394 581 -> 196 625 B, shapes 89 905 -> 11 993 B,
  heights equal, 100 hull planes bit-equal, casts equal. The validator reads only these (and the content pack).
- **MEMORY:** the validator's own loop makes 0 allocations over 4 000 ticks; with the native sim, 1.
- **Dependency comparison:** `wasmtime` `=50.0.1` (already pinned by `rollback-gate` and `determinism-spike`, JIT) chosen over
  `wasmi` (interpreter, one to two orders of magnitude slower). No other new library: `sha2`, `rmpv`, `serde_json`,
  `allocation-counter` (dev) were already in the workspace.
- **Same sim:** `GOLDEN_HASH_10000` test untouched and passing; the new sim code only reads the state, or ticks it in place.
- **Finding:** native and `.wasm` sim diverge on the real world at tick 3 980 (Question 4); replays for the `.wasm`
  validator are recorded by `.wasm` peers.
- **Status:** PARTIAL. Row C is not complete (signature item, other OSes). Task stays open, Oracle line unchanged.

### Attempt 1 addendum: 2026-11-07, orchestrator answers applied

- Q1 to Q4 answered in `docs/mail/T-135.md` (signature case to row E, Linux only, content pack allowed, native vs `.wasm` is T-139). Q5 done: final checkpoint in `net/replay.rs`, validator shape check, tamper case `tail-input-added`. T-134 tests and `GOLDEN_HASH_10000` pass; sim-derive 9 and Bun 6 tests pass, lint passes.

### 2026-11-07 orchestrator: closed

PASS (row C, with the broken-signature case moved to row E by the orchestrator). `cargo test -p botzin-sim-derive`:
9 passed (`row_c_accepts_both_peers_replays`, `row_c_rejects_the_tamper_set_with_the_exact_verdict_and_tick`,
`row_c_runs_the_shipped_sim_wasm_by_hash`, `the_resimulation_loop_allocates_nothing`, the tail case); `cargo test -p
botzin-sim`: 178 passed; `packages/validator` Bun tests: 6 pass. Speed-up: 9 079x native, 2 694x shipped sim `.wasm`
under wasmtime, about 5 400x `botzin_validator.wasm` under Bun. Linux only (T-036 deferred). The validator reads only
derived data (heights, hulls, content pack; INV-NET-010). Native and `.wasm` diverge at tick 3 980: T-139.
