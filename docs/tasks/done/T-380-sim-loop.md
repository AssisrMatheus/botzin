# T-380: The sim loop

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `sim-loop.test.ts` with a fake `SimSession` (start returns the first snapshot; `advance` with 250 ms feeds at most `MAX_TICKS_PER_FRAME`; a session error stops and reports once; restart frees the old session); `match-driver.test.ts` PASS; `--only dev:match`, `--mode scenario`, `--mode restart`, allocation oracle (P3 stats and P6 gone).
- **Attempts:** 1/3
- **Depends on:** T-379.
- **Parent:** T-370

## Objective

The sim loop.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370e"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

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

### Attempt 1: 2026-11-18, re-analyst (Sonnet), worktree `work/wt/t380/`

- **Tried:** cut `createSimLoop` (`scenes/match/sim/sim-loop.ts`) out of `renderer/match-engine.ts`: start, stop,
  restart, reset, `advance`, `fail`, the time block, the alpha ring, `rayCast`/`rayT`/`terrainCast`; the net session
  and its driver are handed over with `useNet`/`useDriver`. P6: `tick-driver.ts` keeps `fed` in a one-element number cell
  (`fedMs`); P3: the frame reads `simLoop.fedMs()?.[0]` instead of `driver.stats().fedMs`; the net wrapper keeps its own
  fed cell. Rule 1's deferred item: a failing start (replicas refused, first snapshot failed) frees the session.
  `reset` goes through `simLoop.reset`, which does nothing when the match is not local.
- **Choices to review:** `stop()` frees the session and `fail(error)` reports a failure (the brief's `stop(error)`), so rule
  5's "stop frees once" and rule 3's "reported once" each have one function; the 250 ms clamp is also applied inside
  `advance` (a no-op for the frame, pump and seam, which already clamp) so the loop owns rule 2; a restart does not
  clear an earlier failure (as the original reset never did).
- **Oracle (final source, key `35ef19f-c6614e09d38480a0`, real GPU, `work/t380/runs/t380-*.result`):** unit/tsc/eslint PASS (200 pass); `--only dev:match` PASS; `--mode scenario` PASS; `--mode restart` 1/1 PASS; `--mode allocation` app-wide gate FAIL (T-400). Manual clock: P3 `frame` site (26.1 B/frame) GONE, no site in touched files. Real clock vs B2: `sceneView` (10.3) and the logger `onTick` (1.7) sites gone; `frame` 13.8 (B2 10.3), `advanceBlock` 12.9 (13.8), `stepOnce` 9.6 (11.3) remain; `onTick` 0.9 unchanged; `createEntity` 0.9 appears (one-off spawn, not on the frame path of T-380).
- **Cause of the residual sites (evidence):** heap-profile sites name functions, not lines (the `frame (...:1589)` line is the function's own start line for caller and leaf alike). Bisect on the real clock (`work/t380/exp-2.out`, `exp-3.out`, source reverted): stubbing `rig.advance(delta / 1000, ...)` and `effects/worldEmitters/decals.advance(delta)` made the `frame` site vanish (also `frameCamera`): the double arguments to non-inlined callees are boxed in the lower tiers; owners T-385 (rig) and the effects/decals modules. Stubbing the fed accumulation and the rig's `look` route left `stepOnce` at 12.2 and took `advanceBlock` from 12.9 to 6.9: `fed[0] += Math.max(0, block.deltaMs)` is double arithmetic that boxes in Ignition/Sparkplug before tier-up (about 6 B/frame), and cannot be removed because `e2e/match.ts` reads `frames().fedMs` on the real clock; `stepOnce` residue is outside the fed path (inlined `inputs`/`onTick` fan-out, T-400). A Node microbench of the optimised driver (`session.step`, `frame`, `freshEvents`, `advanceBlock`) allocates 0 to 2.4 B per tick, so the sites are tier warm-up of double arithmetic, not a data structure.
- **Fed cell:** a `[number]` tuple (accepted by the orchestrator); comment in `tick-driver.ts` says why. **Restart and failure:** a restart does not clear an earlier failure, exactly as the body's reset did (it only set `failure` on a failed start).
- **Learned:** the sim loop must exist before `loadSingleCannonEffects` (it takes `rayCast`), so it is built where the rays were, with closures over `onTick` and `routeLook` that are first called by `start`.
- **Merged (orchestrator):** over T-389's `match-engine.ts` (`cd6a435`): the imports joined, the time block and alpha ring removed from the body (T-389 had moved `const clock` above the world), `reset` plants the leak through `matchWorld.plantLeak`.
- **For the owner at B3:** P6's named cause (`fed.ms` on a shared map) is replaced by a cell and P3's `stats()` object is gone, but the real-clock sites keyed `advanceBlock` (12.9 B/frame) and `stepOnce` (9.6) remain at the B2 level: double arithmetic boxed before tier-up, the kind T-400 owns.

### Validation 1: 2026-11-18, re-architect (batch validator, wave 1)

- **Verdict:** FAIL on test strength, mutants 34/42 (equivalent S24, S28, S39; survivors S13, S19, S25, S40, S41). The cut matches the body at `35ef19f` line by line; a failed first start frees its session; the `advanceBlock` and `stepOnce` real-clock sites are at or below B2 and the evidence supports tier warm-up of double arithmetic (`HYPOTHESIS` until T-400). Findings: `work/par/val-w1/findings.md`; fixed oracle: `work/t380/oracle/`.

### Attempt 1, fixes after Validation 1: 2026-11-18, re-analyst

Tests only, in `scenes/match/sim/sim-loop.test.ts`. Finding 1, S13: the "session error" test asserts `latest()` is still
the last good snapshot, not an Error. Finding 2, S19: "dispose alone" asserts one `free` straight after the first
`dispose()`, before any `stop()`. Finding 3, S25: `recordAlpha()` before `start()` leaves `recentAlphas()` empty.
Finding 4, S40, S41: a new "rollback hand-over" describe hands a stand-in driver to `useDriver` (advance feeds it, keeps
its snapshot) and a snapshot to `setLatest` (`latest()` returns it). All five KILLED by their test; no production change.
`bun test src` (minus loaded-world) 1633 pass, tsc and eslint clean.

### Validation 2: 2026-11-18, re-architect (batch validator, wave 1, last pass)

- **Verdict:** PASS, mutants 39/42 (equivalent S24, S28, S39); the new tests assert behaviour and each kills the mutant its finding named (`work/t380/oracle/run-2.log`).
