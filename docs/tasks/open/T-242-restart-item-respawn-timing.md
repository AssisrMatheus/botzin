# T-242: A match restart leaves one extra item pickup for one restart

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when `e2e/run.ts --mode restart` and Classic row 9 pass five runs in a row on the current tree (the
  planted-leak control still FAILs), with the cause found and fixed, not masked by a looser gate.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Find why one restart in the T-226 validator's runs kept one extra item pickup entity (three render objects and one
pending timeout) that is gone again on the next restart, and fix it. The suites (T-223 closing) need this green.

## Done when

- [x] Cause found: the gate's `settle` never converged and read at its cap, which fell on the fourth item spawn (not a leak)
- [ ] Fixed; restart mode and Classic row 9 pass 5/5; planted control FAILs

## Notes / evidence

- T-226 validator, 2026-11-11: `work/t-226-val/restart.log`, `work/t-226-val/classic.log`. Not water (`water:River`
  counters flat, `programsSize` 303238 then 303257 as before). The T-226 worker's own run passed this row, so it is
  intermittent (`HYPOTHESIS`: an `endTurn` item spawn landing between the teardown and the next start).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-11)

- **Cause (not a leak; a sampling race in the gate).** `measureRestarts` `settle` (`apps/game/e2e/mvp.ts`) compared the raw
  `resources()` text between readings. That text holds the shadow slots' float `centre` values, which change at every reading
  (`work/t-242/diag2.log`: `shadows:[{"centre":...` differs on every line), so 4 equal readings never happened and the loop ran
  to its 40-reading cap and returned the last reading. A start gains one item per turn end (`respawn_items`,
  `packages/sim/src/field_items.rs`, `game.cs:1534`, `maxItems` 4); the spawns land at ticks about 620 apart and the fourth at
  tick 2461, which is reading 39 of the cap (`work/t-242/diag.log`, `diag2.log`: items 3 through reading 38, 4 at 39 with
  `uniformBuffers` 381 to 384, `registered` 9 to 10, three `itempack_g2.png` render objects 3 to 4). So the reading was
  3 items most rounds and 4 when real-time ticks put the spawn inside the cap (T-226 `restart.log`, restart 2). The extra
  `live.timeouts` was the audit's 250 ms MutationObserver debounce (`audit-*.js`, stack in `diag.log`: `250 at
MutationObserver`) that the spawn's DOM change started; it appears in about 1 reading in 20 even with no spawn
  (`diag2.log` readings 59 to 61, 87 to 89), is transient, and is not an item holder timer. Releasing an item holder on
  restart was already correct (`releaseHolder`, T-220 row 7): the item count returned to 0 after each restart in the logs.
- **Fix** (`apps/game/e2e/mvp.ts` only): `settle` compares the gated counters (`gatedCounters`, so shadow floats and draw calls
  no longer count), and returns only when they are equal for 4 readings with `MAX_FIELD_ITEMS` (4, `docs/research/match-rules.md`
  row 59) field items alive; otherwise after `SETTLE_ATTEMPTS` (120) it throws instead of returning an unsettled reading.
  The gate's limits are unchanged (every counter must equal the first start); the first start is now 4 items instead of 3.
  No sim or renderer code changed, so sim hashes are untouched.
- **Results** (`work/t-242/summary.txt`, logs beside it): `--mode restart --strict` PASS 5/5 in a row (restart-1..5.log; the
  first start now has 4 items and every counter equals it, only `programsSize` steps once as before); `--plant` FAIL as
  expected (planted.log: `geometries 99 -> 100`, `live.intervals 0 -> 1`, ...); Classic 10/10 incl. row 9 PASS in runs 1..3
  (classic-1..3.log). Runs 4 and 5 of Classic were aborted at the orchestrator's pause (nothing running now). The restart
  runs saw `restart check: the page reloaded; trying again` lines (the shared Vite dep cache re-optimised by other workers'
  dev servers); the harness retry absorbed them.
- **Remaining:** Classic runs 4 and 5 (`work/t-242/run.sh` loops them), then the completion line
  (`pnpm lint && pnpm format && pnpm typecheck && pnpm test`; not run, only `e2e/mvp.ts` changed), then the Opus validator.
  Commit: `fix(game): restart check settles on gated counters at max field items`.
