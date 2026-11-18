# Handoff 2026-11-17: engine refactor (T-360), session 3 end

> **Status:** Session note. The owner stopped the session ("Stop everything. Prepare for handoff"). Follows
> [`2026-11-17-engine-refactor-3.md`](2026-11-17-engine-refactor-3.md) (interim note of the same session: its commits,
> the r187 and overlay work, the Classic row 1 re-bless, the allocation findings). Orchestrator loop for T-360, main
> loop first.

## State at the stop

Nothing runs: the loop's wakeup is cancelled, every agent was stopped, no harness, cargo or mutation process is left,
no worktree under `work/wt/`, and no mutant is live (T-369, T-366 and T-396 snapshots verified; `tooling/mutate`
checked against `work/t397/oracle/orig.sha256`: its two differing files hold the T-397 worker's own unfinished edits,
no mutant, `cargo test -p botzin-mutate` 28 pass).

## What landed (this session, after the interim note)

| Commit    | What                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------- |
| `5d9cb67` | T-375: the frame's tick fraction stays below 1 (Sonnet; Validation 1 PASS)                              |
| `100bd87` | T-370 split into children T-376 to T-393, and T-394 (trigger queues, owner Q8)                          |
| `0a84352` | T-369 animation kit (pose state, mixer-free clip player, step keys); V65 port fix (null action)         |
| `784c634` | T-396 run-record dynamic time limits (`stats`, `--timeout auto[:f]`, `{timeout}`, grace, 124 = timeout) |
| `06c2527` | T-366 client versions, active-match record, boot check, env-file build bases (Validation 5 PASS)        |

## Uncommitted work, by task (each one's paths only)

### T-376 (main loop): match code into `scenes/match/`, attempt 2 done, closing validation not run

- Moves (51 files, `work/t-360/t368-move.py scene-match`): `apps/game/src/match/*` (all but `bot-count`,
  `difficulty`, `items`, `scenario`, `scenario-load`, `interpolation`), `src/net/*`, `src/audio/{audio,ambient}-table*`
  into `apps/game/src/scenes/match/{,sim/,net/,data/}`; `match-driver.ts` is `sim/tick-driver.ts`. Imports rewritten
  in 43 files (`audio/*`, `effects/singlecannon-effects.ts`, `renderer/{match-engine,lightning.test,trajectory-aid}.ts`,
  `e2e/audio.ts`, …). F2 test moved from `shell/hud/player-list.test.ts` into `scenes/match/controls.test.ts`.
- Validation 1 FAIL (two points), both fixed in attempt 2: `e2e/allocation-profile.{ts,test.ts}` (`moduleOf` groups
  `scenes/<name>/` as `game/scenes/<name>`; T-368's leftover `game/render-kit` expectation); stale old paths in living
  docs and comments (`work/t-360/t376-stale-paths.py`: specs, research, glossary, `.agents/skills/botzin-architecture`,
  `packages/sim/{src/ffi.rs,src/frame.rs,tests/*.rs}`, `tooling/sim-derive/src/{docs,record}.rs`); the match scene
  spec `docs/specs/game/scenes/match.md` (+ `docs/specs/game/index.md`).
- Checks passed: `tsc`, ESLint on 66 files, moved tests 165 → 166, `e2e/run.ts --only dev:match` PASS
  (`work/runs/06c2527-fdb9d8d15a3749a2/t376-validate-dev-match.result`), allocation-profile 17 pass, doc-links PASS
  (48 Covers), `cargo check -p botzin-sim -p botzin-sim-derive`.
- **Next:** a closing validator (brief as in the task's Attempt 2; it was stopped before writing anything), then
  commit T-376's paths only (not `docs/modern-rendering/`, not T-397's files).

### T-397 (Sonnet): `tooling/mutate`, the reusable mutation runner, attempt 2 interrupted

- Files: `tooling/mutate/**` (untracked), `Cargo.toml` and `Cargo.lock` (workspace member), the `pnpm-lock.yaml`
  importer `tooling/mutate`, `tooling/index.md` (its section), one bullet in `docs/architecture/validation.md`.
- Attempt 1 reproduced T-369's Validation 4 exactly through the tool (139 mutants, 114 killed, 25 survived;
  `work/t397/oracle-run/`). Validation 1 FAIL and fixed its oracle: `work/t397/oracle/` (66 mutants, `command.txt`,
  `equivalent.md`, `signal-check.sh`, `collision-check.sh`); the task's Oracle line names it. To do: a run must never
  remove a worktree it did not create (unique names); `run-record.exe` on Windows; a memory-killed check is INVALID,
  not KILLED; a `--link` copy fallback; the tool's own limit never shorter than run-record's; kill the 24 survivors
  (listed in the task's Validation 1). Attempt 2 had started (`src/lib.rs`, `src/worktree.rs` edited); resume it.

### T-395 (re-analyst): dated versions, not started in code

- Owner decisions (in the task): all three versions `year-month-day-hour.min.sec`, local time, no zero padding
  (`2026-11-17-22.4.9`), `dev` for development; a sim's `release.json` lists its exact clients. Scope widened to
  `packages/game-schema/schema/` and `tooling/asset-pack/src/bundles.rs` (Codex attempt found they reject the form);
  also handle `astro build --mode=<m>`. Brief: `work/t-360/brief-t395.md` (plus the widened paths). Codex runs died
  silently at launch three times today (`work/codex/t-395-dated*`): prefer the Sonnet re-analyst.

### Docs (orchestrator)

- `docs/architecture/validation.md` "Validator rounds (owner, 2026-11-17)"; tasks T-394 to T-397 filed (T-394 to
  T-397 untracked except T-396 committed); T-360 notes (Covers audit, `--fail-fast` follow-up); T-370 "Validation for
  the children"; `docs/progress.md`. Not mine: `docs/modern-rendering/*`, `docs/handoff/2026-11-17-modern-rendering-*`.

## Test, oracle and golden changes this session, and why

- T-369: oracle fixed at 139 mutants (Validation 3's list), V65 retired for its inverse V65i after the null-action fix
  (`bin:0x4a41d8`: the arm follows the pitch only in action 0); V60/V61 anchors re-anchored after Prettier.
- T-366: fixed oracle `work/t366-a5/mutate.ts` (196 mutants; survivors equivalent or deferred by name to T-381 (#184,
  #185, #187: record cleared on stop/over) and T-392 (#189)); `e2e/versions.ts` gained cases 1b (env-file versions),
  1c (wrong base fails the build), a dev server given a client version, `observe()` naming an unreadable `client.json`,
  and `openWith` waiting for the setup page (a race under load).
- T-376: `endpoints.test.ts` and `scripted-aim.test.ts` path roots; the F2 test moved; `moduleOf` grouping (gate).
- T-396: oracle `work/t396/oracle/` (55 mutants), M01–M09 re-anchored to `cli.rs`.

## Owner rules given this session (in memory and docs)

- At most two validator passes; the first fixes the mutation oracle under `work/<task>/oracle/`; group validations by
  batch; every run keeps logs, frames, allocation reports and timings (validation.md "Validator rounds").
- Run validators and mutants in parallel in scope-only worktrees (`work/par/worktree.py`: sparse `apps packages
tooling`, lockfiles copied, logs archived to `work/par/archive/` on removal; check each worktree against the clean
  snapshot; shift fixed ports; never `pkill -f`).
- Dynamic timeouts from measured runs (T-396 done); full Classic and test:e2e only at batch boundaries.
- CDN references: `../odinlite-game` and `ssh server:~/dev/rag-assets` before CDN work (T-392, asset bundles).

## Main loop versus delegated (this session)

| Kind      | Children            | Attempts                                            | First-pass validations |
| --------- | ------------------- | --------------------------------------------------- | ---------------------- |
| Main loop | T-369, T-366, T-376 | T-369 3 + escalation; T-366 6 + escalation; T-376 2 | 0/3                    |
| Delegated | T-375, T-396, T-397 | 1, 2, 1 (open)                                      | 1/3 (T-375)            |

Validators fail first passes mostly on test strength and leftover paths, rarely on wrong code (one real port defect
found: V65). The fixed-oracle rule cut T-396 to two passes.

## Owner questions (open)

1. T-360's DONE line "zero per-frame allocation" needs T-331, T-327, T-328 and T-340, outside T-360's children: close
   T-360 without them, or wait?
2. Read "every engine spec page has Covers" as every page whose code T-360 builds (picking and the rule pages exempt)?
3. Older, set aside by the owner: run-record keys covering only what a suite reads; deleting `work/t-360/park-t365/`.

## Next

1. T-376: closing validator, then commit its paths.
2. T-397: resume attempt 2 (same task file; oracle fixed), closing validator, commit; then validators use
   `tooling/mutate` instead of scratch scripts.
3. T-395 (Sonnet), T-367 (after T-376 commits: it writes `scenes/match/net/`), T-377 (main loop, Phase A), then B1.
4. Commit the docs above (validation.md's owner section with T-397's bullet once T-397 lands).
