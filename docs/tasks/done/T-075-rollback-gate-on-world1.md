# T-075: Rollback gate on world_1's real terrain and statics

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/rollback-gate gate` (or a `--world work/...` mode) runs the recorded match on `world_1`'s terrain and 34 statics loaded from `work/` in dev, with real projectile impacts on terrain and a static; it prints PASS for Chrome timing (same limits), Chrome = wasmtime for every tick, and sync in Chrome and natively
- **Attempts:** 1/3
- **Depends on:** T-030 (done)

## Objective

T-030 measured a flat ground plane; the extended-precision terrain and static collision math must also replay identically across engines.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Runtime-loaded `world_1` terrain and 34 statics, recorded two automated `NetSession` peers for
  10,000 confirmed ticks, and checked the recording against both peers. The replay matched eight terrain and two
  static projectile impacts to actual explosion positions; the asset bundle stays in `work/`.
- **Oracle:** PASS, `pnpm --filter @botzin/rollback-gate gate --world` on Ryzen 7 7800X3D / Chrome 156: Chrome
  save p95 0.005 ms, eight-tick rollback p95 0.015 ms; Chrome equals wasmtime for all 10,000 hashes; sync PASS in
  Chrome and native. Native save/rollback p95 0.000530/0.006960 ms. One automated match and one machine only.
- **Checks:** Flat gate PASS; `pnpm format`, `pnpm typecheck` and `pnpm test` PASS. The requested completion
  line stopped at `pnpm lint`: concurrent `packages/damage-ref/tests/golden3.rs:291` has a Clippy `get_unwrap`
  error; the remaining checks were run separately. Rollback-gate workspace lint PASS.
- **Next:** Orchestrator review; the task remains open as requested.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run `pnpm --filter @botzin/rollback-gate gate --world`: world_1 terrain and 34 statics from
  `work/` (8 terrain and 2 static impacts per the worker); Chrome save p95 0.005 ms, rollback p95 0.015 ms; Chrome =
  wasmtime for 10 000 ticks; sync PASS in Chrome and natively. Flat mode still passes.
