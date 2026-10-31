# T-027: Spike — state save/restore cost for rollback

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** on the one-module build, the state hash after restore plus replay equals the uninterrupted run's hash for 1 000 rollbacks; it prints snapshot bytes, save ms p95 (must be ≤ 1 ms) and one full-depth rollback, restore + 8 × (advance one tick + save), ms p95 (must be ≤ 16 ms) against the 32 ms tick (ADR 0006 Decision 4, gate B)
- **Attempts:** 3/3
- **Depends on:** T-026

## Objective

Measure ADR 0007 hypothesis H4 and the INV-NET-002 gate "if Torque allows us to": snapshot linear memory plus mutable globals, mutate, restore, and re-simulate N ticks. Feeds T-019.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** inspected the T-026 Emscripten module with emsdk 6.0.13 `wasm-dis` and started a target-neutral deterministic Rust workload.
- **Oracle:** not run: the C++ workload, browser harness, snapshot/restore, mutable-global access and replay comparison are not implemented. No snapshot size or latency is measured; gate B remains unknown.
- **Learned:** the inspected `packages/one-module-spike/dist/spike.wasm` has three mutable i32 globals and exports `__indirect_function_table`; the globals are not exported. A memory-only copy is insufficient to test H4. This observation is specific to that build, not the final engine.
- **Checks:** `pnpm --filter @botzin/rust-gate start negative packages/rollback-snapshot-spike` → PASS, 9/9 faults caught. `pnpm lint && pnpm format && pnpm typecheck && pnpm test` stopped at seven lint errors in `tooling/dso-decompile`; subsequent commands did not run.
- **Next:** implement and validate access to every mutable global and the table, C++ and Rust tick workload, browser snapshot and replay, and the specified measurements; choose and justify a heap-size assumption.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** linked deterministic sparse Rust and C++ state updates into one Emscripten module; instrumented all mutable globals, copied memory and the table, restored and replayed in headless Chromium. Exercised global/table mutation and rejected restoration after memory growth.
- **Oracle:** FAIL gate B: 16,908,288 linear-memory bytes; save 2.1 ms p95; full-depth rollback 22.5 ms p95. All 1,000 replay hashes matched for each of 8, 16 and 32 MiB synthetic live state. 2×: 2.0/14.0 ms, 16,908,288 bytes; 4×: 3.2/25.8 ms, 33,685,504 bytes. Chromium 156.0.8078.4, Ryzen 7 7800X3D; further method and limits in `docs/research/wasm-linkage.md`.
- **Learned:** full-copy snapshot misses gate B on the baseline; the 8 MiB heap assumption is provisional, not a measured Torque heap. The build has one mutable global and a one-slot table; actual engine state and other browsers remain unverified. Growth is rejected, not reversed.
- **Checks:** `pnpm --filter @botzin/rust-gate start negative packages/rollback-snapshot-spike` PASS (9/9); `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS.
- **Next:** investigate a structured or incremental snapshot and measure real Torque heap/workload before concluding rollback is infeasible. This task remains open after a threshold failure.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** FAIL confirmed, re-run: `FAIL T-027: snapshot bytes=16908288, save ms p95=1.70, full-depth rollback ms
p95=13.40; 1000 matching replays` (worker's run: 2.1 / 22.5 ms). Correctness holds; full-memory copy misses the
  1 ms save limit even on a fast desktop (Ryzen 7 7800X3D), and timings vary run to run. Attempt 3: a structured or
  incremental snapshot (see `docs/mail/T-027.md`). If attempt 3 fails, the task goes to `blocked/` and `re-architect`.

### Attempt 3: 2026-10-30, re-analyst (Sonnet)

- **Tried:** four strategies on the same synthetic 8 MiB workload, each with the 1 000-replay hash check and mutable globals plus table kept in JS: `full-copy-js` (attempt 2, as reference), `used-heap-js-ring` (copy `[1024, sbrk(0))` into preallocated buffers), `in-wasm-ring` (the same region by `memory.copy` into a nine-slot ring in linear memory) and `dirty-block-undo` (software write barrier on 256-byte blocks, per-tick undo log; barrier-dependent, so excluded from the verdict). Added a hot-block stride to the workload and a sweep over state size 1-32 MiB and over stride 8 and 64. COOP/COEP headers give a 5 us timer (attempt 2: 100 us). Seven runs per strategy, two sessions; the harness serves a private copy of `dist/` because another worker's build replaced `spike.wasm` mid-run once.
- **Oracle:** PASS verdict (two sessions). Session 2: `used-heap-js-ring` save 0.22/0.30/1.10 ms p50/p95/max, rollback 2.51/3.00/4.55 ms; `in-wasm-ring` 0.22/0.30/1.04 and 2.51/2.94/3.66; `full-copy-js` still FAIL, 1.52/2.12/6.63 and 13.36/15.38/21.67. Session 1 (busier machine) `in-wasm-ring` p95 0.36 and 3.66. 1 000 hashes matched in every run. Ryzen 7 7800X3D, Chromium 156.0.8078.4, 5 us timer. Full tables in `docs/research/wasm-linkage.md` ("Snapshot cost").
- **Learned:** most of attempt 2's cost was allocating 16 MiB per save and copying the 8 MiB of unused memory; the JS-to-wasm crossing is not a cost. Copy cost is linear: 0.22 ms per 8.5 MB cache-warm (38 GB/s), 26 GB/s out of cache. Incremental logging cuts bytes 8-60x for sparse writes but needs a barrier stock Torque lacks. Mid-range phone estimate (`HYPOTHESIS`, from cited peak bandwidth 17-34 GB/s and an assumed 40-60% efficiency, 3-8x slower): 8 MiB state saves in 0.9-2.5 ms and rolls back in 9-23 ms, so it is borderline; a 2 MiB simulation region is comfortably inside. The verdict holds for a synthetic state on a desktop with 96 MiB of L3 only; real Torque state size is unmeasured.
- **Checks:** `pnpm --filter @botzin/rust-gate start negative packages/rollback-snapshot-spike` PASS (9/9). Task-completion line: see Review.
- **Next:** T-019 sizes Botzin's real simulation state and decides the arena layout; a phone measurement should replace the estimate; the task still needs a reviewer re-run of the oracle.

### Review: 2026-10-30, orchestrator (attempt 3)

- **Oracle:** PASS, re-run (7 runs × 1 000 matching replays per strategy, 8 MiB synthetic state, Ryzen 7 7800X3D,
  Chromium 156): `used-heap-js-ring` save p95 0.270 ms, full-depth rollback p95 2.695 ms; `in-wasm-ring` 0.270 /
  2.635 ms; `full-copy-js` still FAIL (save p95 1.765 ms). Verdict line `PASS T-027 verdict: gate B ... met by complete
strategies: used-heap-js-ring, in-wasm-ring`; `rust-gate negative` 9/9. Caveats kept: synthetic state, cache-warm
  desktop; mid-range phone estimate 3–8× slower (`HYPOTHESIS`): 8 MiB would be borderline, a ~2 MiB simulation
  region comfortable. Gate D (T-030) measures the real engine. Note: the package's `build` calls `cargo` directly and
  fails when it is not on `PATH` (T-025).
