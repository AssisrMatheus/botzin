# Handoff 2026-11-19: engine refactor (T-360), session 9

> **Status:** Session note, final. Follows [`2026-11-18-engine-refactor-8.md`](2026-11-18-engine-refactor-8.md).
> Orchestrator loop: close T-360, then T-394, T-398, T-401, T-371 (wave 1) and T-400 (wave 2).

## Checklist

- [x] 1. Leak fix landed (`195b13d`, T-374); worktrees `bisp-7178a46`, `bisp-e0ca1e9`, `t374leak` removed
- [x] 2. Why e2e ran at 4 fps (below)
- [x] 3. T-360 done (`004ebf2`): closing suites on one key `195b13d-621d61a1fa6992ea`, records copied to `work/runs/`
- [x] 4. Wave 1 validated: T-371 V9 PASS, T-398 and T-401 V10 PASS (done in `a090ae9`); T-394 V11 PASS (closes with the
      wave-2 merge)
- [x] 5. Wave 2: T-394 done; T-400 done (V13, V14 PASS; owner's allocation rule; gate PASS twice on `13578bd`)
- [x] 6. Final boundary on `a677794-22c36367338c4c5c` (and `351a8d8`), test:e2e fully green, allocation gate twice; push

## Why the closing e2e ran at 4 fps (session 8's last runs)

Not GPU load and not the adapter. B4's e2e at 22:06 EST drew 60 fps (603 frames in 10 s; Inspector Idle 7 ms per
frame). Every closing run from 22:14 EST on drew 4 to 5 fps, with CPU plus GPU about 3 ms per frame and Inspector
"Miscellaneous & Idle" about 450 ms: the page was idle, waiting for frames the compositor did not give. The host was
rebooted before this session, so the journal of that night is gone; the cause is `HYPOTHESIS`: the session was locked
or the display off (powerdevil turns the display off 120 s after a lock). Those runs are invalid, not FAILs.
Guard: `work/orch-1119/cl-chain.sh` checks before every suite that the screensaver is inactive and an output's DPMS is
on, and skips the suite otherwise.

## Closing suites for T-360 (step 3)

Clean worktrees `work/wt/cl-a` and `cl-b` at `195b13d`, real GPU (RTX 3070), `work/orch-1119/cl-chain.sh`; records
under each worktree's own `work/runs/`. `pnpm test` in `cl-a` rebuilt the three spike WASMs `cl-b` lacked, which moved
the key from `195b13d-3fa94df04a91c130` to `195b13d-621d61a1fa6992ea` (the game's WASMs were byte-identical); the
spikes were copied into `cl-b`, and every suite that ran on the first key is rerun on the second.

Results on `195b13d-621d61a1fa6992ea` so far: levers PASS, `--mode preview` PASS, `--mode restart --reload --strict`
1/1 PASS, test:e2e 232 ok with FAIL only on the two `[dev] allocation` checks (adapter `[real] nvidia/ampere`).
On the first key (identical game WASMs, rerun on the second): Classic 10/10, presets PASS, waiting camera PASS.
`pnpm test` in the sparse worktree failed twice for worktree reasons: `game-schema` reads `docs/research/` (now in the
sparse cone), and two snapshot tests run `cargo run` of the native writer, whose first compile in a fresh worktree
passes Bun's 5 s default (fixed on main in `4a491f9`; the boundary run builds the example first, no code change).

## Landed outside the plan

- `2dc306d` wasmtime 50.0.1 to 50.0.2: `cargo deny` failed every Rust commit on RUSTSEC-2026-0566 to 0573, all fixed
  in the patch release; the four crates' tests pass on it.
- `4a491f9` the snapshot tests that run cargo get a 120 s limit.
- `c847aaa` T-398 (validator checks the replay's sim release), awaiting the batch validator.

## Workers

- Wave 1 started on Codex (coin flips): T-398 finished (`c847aaa`); T-394, T-401, T-371 and the T-400 shell worker
  died at 12:18 UTC when the Codex workspace ran out of credits, each with partial work in its worktree. All four
  continue as Sonnet re-analysts in the same worktrees (briefs `work/<task>/brief.md`, `work/t400/brief-shell.md`).
- T-400's shell area started early (it shares no path with wave 1); its other areas wait for T-394's merge.

## Validations (first pass)

| Task  | Validator | Verdict | Mutants | Cause                                                                                                                 |
| ----- | --------- | ------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| T-398 | V7 (Opus) | FAIL    | 17/28   | CLI release loading untested; prefix names; new verdict codes and printed reason unpinned                             |
| T-401 | V7 (Opus) | FAIL    | 21/29   | dev shape manifest untested; dev-or-released default; which detail level a headerless template keeps                  |
| T-371 | V8 (Opus) | FAIL    | 21/30   | `match-wiring.test.ts` broken by the `engine.ts` edit; loop subscription leak unpinned; autoplay-warning reader blind |

Each went to one fix worker (Sonnet): T-371 to its own agent, T-398 and T-401 to new agents in `work/wt/t398fix`,
`t401fix` at `e571469`. Verdicts: `work/par/val-v7/verdict.md`, `work/par/val-v8/verdict.md`.

- `e571469` `tooling/mutate`: an equivalent list keeps a dashed id (`R2-05`), from V8's side note.
- T-394: the worker's first report put a new `startTrigger` site up for acceptance; the cause is `slot[i] ?? 0` on the
  queue's `Float64Array` slots (`research/hud-allocation.md`), so the slots become plain records; back with its worker.
- **Owner, 2026-11-19: HUD work parked** until the HUD update after the refactor. T-331's partial diff is kept unmerged
  (`work/t400/shell/t400-shell.patch`); T-400 closes without the shell area.

## Validations (second pass)

| Task  | Validator  | Verdict | Mutants                         | Commits                          |
| ----- | ---------- | ------- | ------------------------------- | -------------------------------- |
| T-371 | V9 (Opus)  | PASS    | 28/30 (R2-05, W4-01 equivalent) | `79f54ce`, console fix `e1ae805` |
| T-398 | V10 (Opus) | PASS    | 26/28 (R5b, R6b)                | `c847aaa`, `7838e5a`             |
| T-401 | V10 (Opus) | PASS    | 27/28 (E1)                      | `092d937`, `83df83b`             |
| T-394 | V11 (Opus) | PASS    | 45/47 (Q3f, Q9b)                | `c385659`, `08594ee`             |

- `e1ae805`: T-371's two dev `console.info` lines failed the e2e "console empty" rows (`dev:effects`, `dev:audio`); the
  measurement now logs only with `?warmupmetrics`. Missed because T-371's checks ran Classic, preview and restart but not
  test:e2e: a change that logs in dev needs the e2e console rows.
- Closing suites at `004ebf2` and `a090ae9` (hook): every suite PASS but test:e2e, which fails only on the two
  `[dev] allocation` checks.

## T-400 (wave 2)

Shared baseline on `c385659`, key `c385659-3f6dff573f9f9996` (`work/t400/t400-base-1.log`, `t400-base-2.log`): 126 and
134 unaccepted lines, 72 and 80 of them shell (parked), 5 and 6 HUD overlays (parked), 2 on the manual clock.

- Effects and audio (Sonnet): no site removed. Measured: `sound-player.ts update` and `listener.ts place` box the changed
  double passed to the native `AudioParam` setter (stubbing the writes removes them; both already write only on change);
  the per-event helpers stay in Sparkplug (`%GetOptimizationStatus` after a 50 s settle). Cheap rewrites removed nothing
  and were not merged (`work/t400/effects/t400-effects.patch`). Proposal: `work/t400/proposal-effects.md`.

- Renderer, driver and camera, round 1 (Sonnet, `2610e94`): `driver.ts place` 147-155 to 11-52 B/frame, `stepEntity`
  and the manual clock's `camera-rig sample` gone (a double read from a field and passed to a call that is not inlined,
  or stored into some object literals' fields, is a heap number in Maglev). V12 FAILed it on seven test gaps (24/36);
  the gaps are pinned in `97e3e44`.
- Owner, 2026-11-19: "parallelize, as many agents as needed, up to 22 GB in botzin.slice, scoped worktrees". The rest
  of T-400 split four ways, each in a sparse worktree (`apps`, `packages`, `tooling` only):
  - sim export (`e891e2e`): `botzin_sim_frame_at` reads the tick fraction from a memory cell; `advanceBlock` and
    `frameAt` leave the gate; a sim released before it keeps the by-value path (the orchestrator added that fallback
    after seeing `bind` throw on an older release; `e2e/versions.ts --only sim` PASS).
  - round-1 test gaps (`97e3e44`).
  - shadow inputs as plain-object fields (`3f2ea45`): `prepareSlot` gone; `update` 6-8 B/frame left.
  - `frame`'s call arguments (`572a7d1`): `frame` gone; `stepOnce` attributed but not isolated.
- V13 (Opus): round 1 PASS 31/36 (its second pass); shadow PASS 14/17; sim export and frame FAIL on one test each, pinned
  in `d4899ed`, then PASS 11/12 and 19/19. Final gate on `572a7d1-06a2727c4c449fb7`, twice: manual clock 0 sites.

## Final boundary (step 6)

Every suite on one key, **`351a8d8-22c36367338c4c5c`** (the last commit that changes code or tests: the `shape-source`
acceptance dropped, the owner's approval to close T-400's children recorded; later commits are this note only), real GPU (`ADAPTER [real] nvidia/ampere`), records in `work/runs/351a8d8-22c36367338c4c5c/` (`f12-*`, from two clean worktrees with the main tree's WASMs and
the `docs/` cone; the same set passed earlier on `2b60f89-22c36367338c4c5c` through the commit hook):

| Suite                                                       | Result                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm test` (hook; and `--concurrency=1` in the clean tree) | exit 0, 58/58 turbo tasks                                                  |
| lint, format-check, typecheck                               | exit 0                                                                     |
| Classic                                                     | 10/10                                                                      |
| MVP                                                         | 7/7                                                                        |
| levers, presets, waiting camera, `--mode preview`           | PASS                                                                       |
| `--mode restart --strict`; its planted control              | 1/1 PASS; FAIL as expected                                                 |
| `--mode restart --reload --strict`                          | 1/1 PASS                                                                   |
| `e2e/versions.ts --only sim`                                | 3/3 PASS                                                                   |
| test:e2e                                                    | **PASS: 234 ok, 0 FAIL** (both `[dev] allocation` checks pass since T-400) |

An earlier boundary on `8bdd169-22c36367338c4c5c` passed the same set with test:e2e failing only the real-clock
allocation check (T-400 open then). Lesson from it: the hook's own `pnpm test` rebuilt stale WASMs in the main tree and
an uncommitted docs edit moved the key, so never edit the main tree while the closing suites run.

## What landed (session 9)

| Commit                                                           | What                                                                                          |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `195b13d`                                                        | T-374 emissive leak fix                                                                       |
| `2dc306d`, `4a491f9`, `e571469`                                  | wasmtime 50.0.2 (RUSTSEC-2026-0566 to 0573); snapshot tests' 120 s limit; `mutate` dashed ids |
| `004ebf2`                                                        | T-360 done; T-402 filed (released assets for the match)                                       |
| `c847aaa`, `7838e5a`                                             | T-398                                                                                         |
| `092d937`, `83df83b`                                             | T-401                                                                                         |
| `79f54ce`, `e1ae805`                                             | T-371 and its console fix                                                                     |
| `c385659`, `08594ee`                                             | T-394                                                                                         |
| `2610e94`, `97e3e44`, `e891e2e`, `3f2ea45`, `572a7d1`, `d4899ed` | T-400 rounds                                                                                  |
| `a090ae9`, `8bdd169`                                             | T-371, T-398, T-401 done; T-394 done                                                          |

## Test and oracle changes, and why

- No golden, tolerance, sim value or invariant changed. `apps/game/e2e/allocation-sites.ts` gained the sites the owner
  approved in this session (Q-T400-accept: groups B to F, E as-is), and the gate's rule changed on the owner's word:
  the React and JavaScript UI is reported, never judged (`UI_MODULES`); a single sample and up to four samples a window
  pass as minimal residue (`MINIMAL_SAMPLES`); keys drop a chunk hash and the checkout directory (`keyPath`).
  `transitionBodySequence` moved from a warm-up entry to a steady event entry. The owner approved these gate edits in
  writing (2026-11-19, "Approve all four"), and closing T-327, T-328, T-330, T-331 and T-340 with T-400.
- `apps/game/e2e/warm-up-measurement.ts` passes `?warmupmetrics` (the measurement logs only when asked).
- Snapshot tests that run `cargo run` get a 120 s limit (build-lock wait under load).
- `tooling/mutate` keeps a dashed mutant id in an equivalent list.

## Main loop versus delegated

| Work                                                                                                                                                                                                | Who                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Leak fix commit, 4 fps diagnosis, T-360 boundary, CDN question, merges, all docs patches, wasmtime bump, snapshot limit, mutate fix, T-371 console fix, the T-400 sim fallback, V13's two test gaps | main loop                                                                                       |
| T-394, T-398, T-401, T-371 attempt 1                                                                                                                                                                | Codex (died out of credits mid-run at 12:18 UTC), then Sonnet re-analysts in the same worktrees |
| Fix workers after first-pass FAILs (T-398, T-401, T-371, T-394), T-400 areas (shell, effects, render rounds 1-2, sim, shadow, tests)                                                                | Sonnet re-analysts                                                                              |
| Validators V7 to V13                                                                                                                                                                                | Opus re-architect, pinned roots                                                                 |

First-pass validation: 0 of 5 tasks passed first time (all on test gaps); every second pass passed.

## What to do differently

- **Don't edit the main tree while the closing suites run.** A docs edit and the hook's own WASM rebuild moved the
  run-record key twice; the suites then had to run again on one key.
- **An allocation floor set by samples moves the tail.** Two samples left 3-sample event sites; the owner's "minimal
  amount" is four 512 B samples a window, and steady sites sit far above it.

- **A dev-only log needs the e2e console rows.** T-371's checks ran Classic, preview and restart but not test:e2e, and
  two `console.info` lines failed `dev:effects`/`dev:audio` until `e1ae805`.
- **A new sim export needs a fallback or a republish.** `bind` throws on a missing export, so an older released sim
  stopped loading until the by-value fallback (`e891e2e`).
- **Keep the baseline worktree until every worker has read its profiles** (`bl400` was removed early).
- **A clean worktree lacks the spike WASMs**; copy them in before keying a boundary, and give `pnpm test` the `docs/`
  cone (the game-schema test reads `docs/research/`).
- **Codex credits can run out mid-wave**; the worktrees kept the partial work and Sonnet continued it.

## Running

Nothing: no agent, no `bz-*` scope started by this session, no worktree under `work/wt/`.

## Owner's open questions

- None blocking. Q-T400-accept was answered (T-400 done).
- Q-T360-cdn: T-360 closed on its closing note plus the released sim; released assets are T-402 (reopen T-360 if not).
- Whether "the HUD task" parked T-327 (3D HUD overlays) as well as T-331 (read as both).

## Next

1. Re-profile allocation after the next big milestone (owner's rule, `AGENTS.md`).
2. T-402: the match loads its assets from released bundles (references: `../odinlite-game`, `server:~/dev/rag-assets`,
   `server:~/dev/docker`).
3. The HUD update after the refactor (T-331 partial diff kept in `work/t400/shell/`).

## Task inventory (end of session 9)

An explorer read every open and blocked task (`work/orch-1119/closable-tasks.md`): 71 files. Closed now as superseded
with the owner's OK: T-210 (by T-211) and T-314 (by T-400 and the owner's allocation rule). Look complete but have no
validator PASS (the owner chose not to validate them now): T-290 (cargo-spawning tests' limits, fixed in `4a491f9`,
`dbe74a0`), T-282 (e2e on the real GPU; box 3 waits on T-303), T-303 (restart counter step). The other 66 have work
left; T-223 (all missions) is the one parent with open children.
