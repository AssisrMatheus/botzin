# Handoff 2026-11-17: engine refactor (T-360), session 1

> **Status:** Session note. Orchestrator loop for T-360 (children T-361 to T-372), main loop first.

## What landed

| Commit    | What                                                                                          |
| --------- | --------------------------------------------------------------------------------------------- |
| `c184f2b` | The spec set: engine series, release versions, ADR 0031/0032, INV-RELEASE, T-360..T-373 tasks |
| `e7e0e60` | T-361 engine core: store, disposer, event bus, frame loop, ESLint purity and import zones     |
| `9c0dc3b` | T-362 scene manager, registry, params, navigation; `engine/versions/versions.ts`              |
| `a089b5b` | T-363 asset bundles: `asset-pack bundle` and `check-bundles`, index and manifest schemas v1   |
| `acbbf38` | T-372 the match feeds the sim the derived documents (dev route `/__dev/sim/dev/`)             |

Run records: T-372 `work/runs/a089b5b-81ec27eabcc2f7b0/` (MVP 7/7, 9043 tick hashes equal; Classic 10/10),
`work/runs/a089b5b-482ccf9d2d62c942/` (replay parity, 4000 ticks), `work/runs/a089b5b-3275bc31b247e595/` (fetch logs).
T-363 `work/runs/9c0dc3b-*/t363-v2-*.result` (validator's). T-361/T-362/T-364 are unit-level (no records needed).

## Test or oracle changes, and why

- None to any oracle, golden or tolerance. Spec amendments where code won (each with its reason in the spec):
  `state.md` (store options; selector helpers only from pure-named files), `file-layout.md` (the plugin is `import`,
  not `import-x`; glob zones are separate; `basePath`), `scene-management.md` (method-syntax hooks, `urlQuery`,
  outcome-valued `loadScene`, `scene:error` to the live scene's bus, guarded post-activation steps, `reportError`),
  `engine-and-scene.md` (params reach a scene as `create`'s data; the bus progress action), `asset-loading.md`,
  `asset-bundles.md`, `shell.md` (`Covers` for T-372's files; `assets/progress`).

## Main loop versus delegated

| Child | Who              | Attempts                      | First-pass validation | What the validator flipped                                            |
| ----- | ---------------- | ----------------------------- | --------------------- | --------------------------------------------------------------------- |
| T-361 | main loop        | 2                             | FAIL                  | import zones did not hold from the repo root (`basePath`)             |
| T-362 | main loop        | 3                             | FAIL                  | mutants survived (3 rules untested); a post-activation race           |
| T-364 | main loop        | 2                             | FAIL                  | abort-then-rejoin race; 3 rules untested (mutants); PASS on attempt 2 |
| T-363 | Codex re-analyst | 2 (+1 scope block)            | FAIL                  | the `dev` version rejected by the index schema                        |
| T-372 | Codex re-analyst | 1 (+1 scope block, key churn) | FAIL                  | `shell.md` `Covers` missing (docs only)                               |

So far no first-pass PASS on either side (0/3 main loop, 0/2 delegated). Main-loop failures were test strength and
races found by mutation; delegated failures were scope gaps in my briefs (`Cargo.lock`, `match-engine.ts`) and
spec-reading misses. No kind of work moves yet: too few numbers.

## Running at the end of the session

- **T-364** (main loop): attempt 2 after Validation 1 FAIL (race, untested rules); 39 tests in `engine/assets/`, 88
  in `engine/`; shell-bus `assets/progress` added; the same re-architect validator is re-checking. On PASS, commit: `apps/game/src/engine/assets/`,
  `apps/game/src/shell/game-bus.ts` and its test, and the T-364 hunks of `docs/specs/game/engine/{asset-loading,
asset-bundles,engine-and-scene}.md` and `docs/specs/game/shell.md` (all their uncommitted hunks are T-364's now).
- **T-365** (Codex `t-365-release`, resumed after a pause): `tooling/release`. Its crate did not typecheck when paused;
  the commit hook typechecks every workspace, so any commit before it compiles needs the crate parked (see below).
  Check `$S status`, `$S result t-365-release`.

- **Update after the handoff:** T-365's Codex run ended `SCOPE: DONE`, READY FOR VALIDATION. Oracle record
  `work/runs/64c247f-30d214639949ea8a/t365-oracle.result`; gates (lint, typecheck, test, format) under
  `work/runs/64c247f-95f4951718908442/`. Its own caveats: Windows and macOS runs unverified; the checked client is a
  labelled fixture (game-client integration is T-366). Next session: check its diff and those records (keys are on
  `64c247f`), then send it to a black-box validator.

## Questions and requests for the owner

1. **Run-record keys across parallel workers.** The key hashes the whole repository diff, so any concurrent edit
   (another worker's tooling, a doc) invalidates a running suite's record. T-372's passing records were invalid twice
   for that reason; I had to pause T-365 and freeze the tree for its validator. Proposal: scope the key to the inputs
   a suite reads (for browser suites: `apps/`, `packages/`, built WASM, lockfiles; not `docs/` or unrelated
   `tooling/` crates), or accept a record whose key differs only outside those paths. Your call (AGENTS.md "Jobs").
2. **The commit hook typechecks every workspace**, so an in-progress crate of another worker blocks every commit.
   I parked `tooling/release` (and its `Cargo.toml` member line) for the T-363 and T-372 commits and restored them
   exactly. Backups remain in `work/t-360/park-t365/` (a safety check blocked my delete): please remove that folder.
3. `bun lint --fix` once merged a value import into an `import type` in `asset-runtime.ts` (fixed by hand); worth a
   look if it recurs.

## Next

1. T-364: on validator PASS, commit and move to done/; on FAIL, fix (attempt 2).
2. T-365: when Codex reports, check its diff and records, validate, commit (park nothing if it compiles).
3. Chain: T-366 (client versions; needs T-362, T-365) and T-368 (render kit; needs T-364) in the main loop; then
   T-367 (Codex; needs T-366), T-369, T-370, then T-371 (Codex) and the closing suites.
4. Process: keep the main loop's work in `work/t-360/sandbox/` (its tests import only within `engine/`) whenever a
   worker runs browser suites, so `apps/` stays still.
