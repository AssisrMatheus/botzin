# T-030: Gate D — rollback on the real Torque WebAssembly build

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** on the Rust simulation (ADR 0011) with a recorded match input log: ADR 0006 gate B numbers (save ≤ 1 ms p95, full-depth rollback ≤ 16 ms p95) on the slowest machine measured using `MatchState`, the T-029 Chrome-versus-wasmtime per-tick replay, and the single-peer sync test, all PASS
- **Attempts:** 2/3
- **Depends on:** T-045, T-047, T-027 (done), T-029 (done)

## Objective

ADR 0006 gate D: decide whether rollback works on the real engine, or the host-peer fallback applies (INV-NET-002).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Native release reference in `packages/sim/tests/rollback_gate.rs`: real `MatchState`, `SnapshotRing`,
  `BallisticFlight` and a flat world, with a fixed 10,000-tick scripted stream. One-tick sync test and 9,993
  full-depth restores and replays matched; native save p95 0.000580 ms, rollback p95 0.007169 ms on Linux
  x86-64 Ryzen 7 7800X3D. This stream is scripted, not a recorded player match.
- **Oracle:** NOT MET. The recorded match log, Chrome timing, and Chrome-versus-wasmtime replay have not been
  implemented or run. Native measurements are not browser measurements and do not decide the gate.
- **Next:** Capture or create an actual match input log, implement the browser and wasmtime replay and browser
  timing harness, then run the complete oracle. The shipped `packages/sim/dist/botzin_sim.wasm` has no imports
  according to `WebAssembly.Module.imports`; do not assume wasmtime cannot run it based on the old Emscripten spike.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** Recorded 10,000 confirmed ticks from two automated `NetSession` peers with a three-tick message delay;
  every recorded tick reproduces both peers' confirmed hashes. Real `MatchState`, `BallisticFlight`, MVP content
  and flat ground, with actual firing and 150/152 session rollbacks; not a human or two-browser match. The new
  `packages/rollback-gate` runs sync, native and Chrome timings, and a Chrome-versus-wasmtime replay.
- **Oracle:** PASS for the restated T-030 check on Linux x86-64 Ryzen 7 7800X3D. Chrome save p95 0.005 ms and
  eight-tick restore/replay/save p95 0.020 ms; native p95 0.000380/0.004890 ms. All 9,993 full-depth checks,
  10,000 Chrome/wasmtime hashes and the whole-log single-peer sync in Chrome and native passed. Chrome timer
  resolution is roughly 0.005 ms. The module has zero imports; it links the real Rust sim in a separate harness
  module rather than reusing the shipped app binary. More evidence and limits: `docs/research/wasm-linkage.md`,
  “Gate D on the Rust sim”.
- **Checks:** `pnpm format`, `pnpm typecheck` and `pnpm test` PASS. `pnpm lint` initially passed workspace gates but
  root lint failed on an extra H1 in concurrent `docs/mail/T-072.md:9`. The latest lint also fails on
  `packages/damage-ref/tests/golden3.rs:273` (`get().unwrap()`); both are outside this task. The new crate
  isolates its test target directory after parallel builds overwrote a shared WASM dependency.
- **Next:** Orchestrator review. The full original gate-C browser/CPU matrix and slower devices remain unmeasured;
  the task remains open as explicitly requested.

## Notes

- 2026-10-30 (T-029 review): T-029 proved Chrome = wasmtime per tick on a `no_std` spike; wasmtime cannot run
  Emscripten's legacy exception instructions that `std` brings in (T-026). Gate D must cover the real build's
  configuration.
- 2026-10-30, orchestrator: restated for the Rust simulation after ADR 0011 (Oracle changed before any attempt).

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run `pnpm --filter @botzin/rollback-gate gate`: Chrome save p95 0.005 ms, full-depth rollback
  p95 0.015 ms (limits 1 ms and 16 ms); Chrome = wasmtime for 10 000 ticks; sync PASS in Chrome and natively. Ryzen 7
  7800X3D, headless Chrome 156. Gap: the recorded match uses a flat ground plane, not `world_1`'s terrain and statics,
  so terrain collision math is outside the cross-engine replay: T-075.
