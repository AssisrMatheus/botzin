# T-380: The sim loop

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `sim-loop.test.ts` with a fake `SimSession` (start returns the first snapshot; `advance` with 250 ms feeds at most `MAX_TICKS_PER_FRAME`; a session error stops and reports once; restart frees the old session); `match-driver.test.ts` PASS; `--only dev:match`, `--mode scenario`, `--mode restart`, allocation oracle (P3 stats and P6 gone).
- **Attempts:** 0/3
- **Depends on:** T-379.
- **Parent:** T-370

## Objective

The sim loop.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370e"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `scenes/match/sim/sim-loop.ts` `createSimLoop({ sim, files, setup, keys, onTick, inputs })`: session
  start, stop, restart (lines 1464-1550), `advance` and `stop(error)` (2220-2252), the time block and alpha ring
  (872-893), the sim queries `rayCast`, `rayT`, `terrainCast` (912-962) over "the active session".
- **Changes:** `match-driver.ts` **P6** (`fed.ms` in a `Float64Array` cell) and **P3** (`stats()` object per frame:
  the manual clock reads a `fedMs` cell). `bindRenderer`'s `reset` calls `simLoop.restart()`.
- **Stays:** net, `onTick` fan-out, everything drawn.
- **Depends on:** T-379.
- **Oracle:** `sim-loop.test.ts` with a fake `SimSession` (start returns the first snapshot; `advance` with 250 ms
  feeds at most `MAX_TICKS_PER_FRAME`; a session error stops and reports once; restart frees the old session);
  `match-driver.test.ts` PASS; `--only dev:match`, `--mode scenario`, `--mode restart`, allocation oracle (P3 stats and
  P6 gone).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log
