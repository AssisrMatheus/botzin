# Handoff 2026-11-19: engine refactor (T-360), session 9

> **Status:** Session note, in progress. Follows [`2026-11-18-engine-refactor-8.md`](2026-11-18-engine-refactor-8.md).
> Orchestrator loop: close T-360, then T-394, T-398, T-401, T-371 (wave 1) and T-400 (wave 2).

## Checklist

- [x] 1. Leak fix landed (`195b13d`, T-374); worktrees `bisp-7178a46`, `bisp-e0ca1e9`, `t374leak` removed
- [x] 2. Why e2e ran at 4 fps (below)
- [x] 3. T-360 done (`004ebf2`): closing suites on one key `195b13d-621d61a1fa6992ea`, records copied to `work/runs/`
- [x] 4. Wave 1 validated: T-371 V9 PASS, T-398 and T-401 V10 PASS (done in `a090ae9`); T-394 V11 PASS (closes with the
      wave-2 merge)
- [x] 5. Wave 2: T-400's code validated (V13 PASS); its remainder is BLOCKED ON OWNER (Q-T400-accept); T-394 done
- [ ] 6. Final boundary, handoff, progress, push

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
