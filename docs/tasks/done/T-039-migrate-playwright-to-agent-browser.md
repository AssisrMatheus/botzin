# T-039: Migrate Playwright browser tests to agent-browser

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** every browser test (`packages/transport` e2e, `hello-wasm`, `one-module-spike`, `rollback-snapshot-spike`, `determinism-spike` if still on Playwright, `work/t-009` oracle) runs through agent-browser and prints the same PASS line and figures as before; no workspace depends on `playwright`, `puppeteer` or `selenium`
- **Attempts:** 1/3
- **Depends on:** T-027 (done), T-029 (done); T-037 has no browser tests

## Objective

INV-PLATFORM-006: existing Playwright tests move to agent-browser. Owner, 2026-10-30: the orchestrator schedules it once the currently running tasks finish; every new task uses agent-browser from the start.

## Questions

## Attempt log

### Attempt 1 — 2026-10-30

Migrated the scoped runners to agent-browser and pinned the dependency; the transport, wrong-secret, hello-wasm and T-026 PASS lines matched, with transport timings varying. The original T-027 baseline was interrupted by a four-minute capture timeout, and the migrated run was interrupted after six minutes while still computing, so no PASS figures were obtained. The original T-009 baseline failed because port 5199 was already occupied. The required search still finds references in `work/t-009/debug.mjs` and `work/t-009/package-lock.json`, outside the permitted write scope. See `work/t-039/before/` and `work/t-039/after/` for captures. One completion-line run passed; a later rerun stopped in `tooling/dts-to-gltf/dump-tmp.mts` (an out-of-scope file) during lint. The T-009 migrated run was stopped when the Vite process grew to about 3 GB. Oracle: not yet passed.

**Follow-up, same attempt:** Recovered and reran the original T-027 and T-009 runners; both baselines and their migrated runners passed. T-027 ran all 7 main and 3 sweep repetitions: the same two complete strategies met the gate, with identical snapshot byte counts and 1,000 matching replays per run; timing figures vary between captures. The first migrated run reported PASS but exited nonzero on a missing favicon; serving a 204 for that request fixed it, and the full retry passed with exit code 0. T-009 WebGPU counts match (30 nodes, 8 meshes, 8 skinned meshes, 16.700002670288086 s); Vite excludes Wine and screenshots, and agent-browser uses a private X display on Linux. T-029 matched 10,000 ticks before and after pinning the existing dependency. The full Playwright search returned no matches. `pnpm lint && pnpm format && pnpm typecheck && pnpm test` passed with Cargo on PATH. Captures and PASS-line diff are under `work/t-039/`. Oracle: PASS.

A later completion-line rerun stopped at `tooling/trace-capture` lint with Rust compilation errors in the concurrent worker's out-of-scope workspace; the earlier full completion line passed. No changes were made there.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. Re-run after migration: hello-wasm, one-module-spike, transport (`sent=1000 echoed=1000
loss(rt)=0.00%`) and the T-009 oracle all print their PASS lines through agent-browser; the worker's before/after
  captures in `work/t-039/` match for all seven tests (incl. wrong-secret, determinism, snapshot). No `playwright` in any
  `package.json`; root `pnpm lint` exit 0.
