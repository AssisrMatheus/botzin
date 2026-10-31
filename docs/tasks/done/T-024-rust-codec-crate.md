# T-024: Rust MessagePack codec crate

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `cargo test` in the crate encodes and decodes every case of `packages/codec/fixtures/odinlite.json` byte-identically (ext types 1 bigint, 2 Map, 3 Set, 4 ArrayBuffer), and the same test passes when built to WebAssembly
- **Attempts:** 2/3
- **Depends on:** T-023, T-016

## Objective

Game messages are encoded inside WebAssembly (INV-STRUCTURE-005), so the Rust side needs odinlite's extension codec on the best Rust MessagePack crate (compare at least 2, e.g. `rmp-serde`, `rmpv`), sharing the fixture with `@botzin/codec` (INV-NET-004, ADR 0009, superseding 0005). The TypeScript codec stays for the I/O layer's own messages (transport handshake).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Implemented `packages/codec-rs` with `rmp-serde` and `rmpv`, an ordered value representation and shared fixture tests. Native `cargo test` and the same tests under `wasm32-unknown-unknown` both pass (one test covering all ten vectors).
- **Library comparison:** [crates.io rmp-serde](https://crates.io/api/v1/crates/rmp-serde) and [rmpv](https://crates.io/api/v1/crates/rmpv) are MIT, 1.3.1 released 2025-12-23, with 30,256,554 and 9,354,874 recent downloads respectively (registry API, 2026-10-30). They provide Serde and dynamic extension values; ADR 0009 selects the pair. [rmpx](https://crates.io/api/v1/crates/rmpx) is MIT, 1.0.0 released 2026-10-06, with 169 recent downloads; its dynamic values and extensions fit, but its much smaller usage and new release make the ADR pair the better established choice. Recent downloads are the registry's 90-day count.
- **Oracle:** FAIL: `FAIL rust-gate negative: 5/9 fault checks caught, baseline NOT clean (packages/codec-rs)`.
- **Output:** The negative harness copies only this crate, so the external shared fixture is missing. Its faults also assume hello-wasm's `add` function, formatting anchor, and lack of `[dependencies]`; the copied crate cannot satisfy those assumptions. The harness is outside this worker's allowed scope.
- **Learned:** The implementation is preliminary: it lacks the decoding resource limits from ADR 0008 and timestamp support, and needs additional differential testing for JavaScript numeric and other edge cases before use with untrusted network input. `pnpm lint && pnpm format && pnpm typecheck && pnpm test` stopped at lint: rust-gate licences threw a JSON parse error in multiple Rust packages (including hello-wasm); subsequent commands did not run. Standalone host clippy passed before the final dependency change.
- **Next:** Fix the generic negative harness and fixture copying in its owning scope; implement and test limits and remaining wire cases, then rerun all checks. Do not consider the crate ready for network traffic.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** Kept the ADR 0009 `rmp-serde`/`rmpv` pair and the comparison in attempt 1. Added a 1 MiB frame cap, structural preflight with a 100-level depth limit across embedded extensions, reserved marker rejection, JavaScript Date timestamps, and integral floating-point number normalization. Added native and WASM tests for timestamps, numeric boundaries, malformed and oversized frames.
- **Oracle:** PASS: native `cargo test` and `pnpm --filter @botzin/codec-rs test` (native and wasm32) each pass both tests, including every shared fixture; `pnpm --filter @botzin/rust-gate start negative packages/codec-rs` passes 9/9 with a clean baseline.
- **Output:** The task-completion line passed lint, format and typecheck, but `pnpm test` failed in the unrelated `rollback-snapshot-spike` build: `cargo: command not found` under Turbo.
- **Learned:** The wire preflight bounds declared lengths before rmpv allocation and rejects `0xc1`, which rmpv otherwise decodes as nil. Frame size bounds individual strings, arrays and maps; a transport may impose a smaller frame limit. Timestamp and numeric tests cover selected reference vectors, not the 4,000-case differential run performed for T-016. Map/Set duplicate normalization and broader JavaScript value semantics have not been differentially verified; do not claim full compatibility beyond tested cases.
- **Next:** Independent review and expanded differential testing, including duplicate Map/Set entries and JS numeric edge cases, before network use.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/codec-rs test` → native and `wasm32-unknown-unknown` (via
  `wasm-bindgen-test-runner`) `test result: ok. 2 passed`; `shared_fixture` walks every entry of
  `packages/codec/fixtures/odinlite.json` against independently built values and fails on unknown names;
  `rust-gate negative packages/codec-rs` → `PASS ... 9/9`. Oracle line unchanged. Open before network use:
  broader differential testing against odinlite (duplicate Map keys, Set semantics), as the worker noted.
