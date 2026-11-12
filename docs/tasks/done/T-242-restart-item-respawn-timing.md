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
- [x] Fixed; restart mode and Classic row 9 pass 5/5; planted control FAILs (validated, lint fixed in `78343af`)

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

### Validation (re-architect Opus, 2026-11-11)

Independent check of the `settle` change in `apps/game/e2e/mvp.ts` (committed in `fc56fd1`, a T-225 commit) on HEAD
`e5b160c`. Evidence: `work/t-242-val/` (`run.sh`, `summary.txt`, `restart-1..5.log`, `planted.log`, `classic-1..5.log`,
`classic-{2,3,4,5}-pose/`, `classic-{2,3}-row3.txt`, `completion*.log`).

**Verdict: FAIL, on the completion line only.** The behaviour oracle passes in full, and the diagnosis and fix are sound.
The fix's own lines break `pnpm lint`, so the task cannot close until those two lines are fixed.

- **Diagnosis: confirmed, not a leak.** `diag2.log`: the shadow slots' `centre` floats differ on every reading, so the old
  raw-text compare never hit 4 equal readings and always returned reading 40 of the cap. `diag.log`: the fourth item lands
  on index 39 (tick 2438 to 2461), exactly at the old cap, so the reading held 3 or 4 items depending on real-time ticks.
  `uniformBuffers` +3, `registered` +1 and three `itempack_g2.png` render objects move together with `items` 3 to 4, and
  the item count returns to 0 after every restart. `gatedCounters` turns arrays into `.length` only, so the shadow floats
  were never in the gate. `settle` now converges on exactly what the gate compares.
- **Not a looser gate.** The gate code (`growthOf`, `comparable`, the `programsSize` rule) is unchanged, and every counter
  is still compared with the first start. The gate is stricter in two ways: (a) the first start now always has items, so
  the T-170 one-time baseline step-up never fires; (b) a match that never settles throws instead of returning an
  unsettled reading. A slow per-tick leak now never settles and FAILs. The throw cannot hide a leak: the reload-retry
  regex in `memoryStep` (`reading '(resources|match|live)'|page reloaded`) does not match the new message,
  `run.ts --mode restart` lets it reject (non-zero exit), and Classic `runRow` maps a throw to FAIL. An item-holder leak
  still shows, because `items` comes from the sim snapshot while `registered` and the uniform buffers come from the
  renderer, and every reading is taken at the same item count.
- **`MAX_FIELD_ITEMS = 4` grounded.** `$Game::MaxItems = 4` (`script:base/server/game.cs:6`), `respawn_items` stops at
  `count >= rules.max_items` (`packages/sim/src/field_items.rs:152`), `match-rules.md` row 59.
- **Transient `live.timeouts` is not a game timer.** The stack is `audit-*.js:1418`. Its source map is Astro's dev
  toolbar (`astro/dist/runtime/client/dev-toolbar/apps/audit/index.js`, app `astro:audit`): one `mutationDebounce`
  timer that `clearTimeout`s its previous timer, so it cannot accumulate. `diag2.log` shows it 0 to 1 to 0 within about
  2 readings, with 4 items and no spawn. Settled readings need 5 equal readings in a row, so the gate catches any
  persistent timer, including a real leak.
- **Restart `--strict`: 5/5 PASS.** Every run differs from the first start only in the known one-time `programsSize`
  step (303238, then 303257 three times). First start: `uniformBuffers=384`, `geometries=99`, `entities=8`,
  `sceneChildren=23`, `registered=10`, `live.timeouts=0`, 4 items. No reload retries.
- **Planted control (`--plant --strict`): FAIL, as required, and from the gate rather than a throw.**
  `geometries 99|100|101|102`, `live.intervals 0|1|2|3`, `live.listeners 15|16|17|18`,
  `uniformBuffers 384|385|386|387`.
- **Classic: row 9 PASS 5/5.** The full suite passed only in run 1 (10/10). Runs 2 to 5 were 9/10, each failing row 3
  (`compare-numbers.py final`), never row 9. Row 3 does not touch `settle`. Re-running the saved captures
  (`classic-{2..5}-pose/`) gives `FAIL root time scale: original 1.0 port 0` with every other quantity `ok` and
  `held: true`. `rootScale` is `scrubbedBody ? 0 : 1` (`apps/game/src/renderer/bot-animator.ts:459`, `:174`). This
  sub-check failed once before (`work/t-171/test:classic.log`). The worker's 3 Classic runs (19:38 to 19:48) passed it,
  so it is now 4 of 5 on HEAD (`HYPOTHESIS`: commits after 19:48 made it more frequent: `fc56fd1`, `5b592e9`, T-232).
  This is outside T-242; see the follow-ups below.
- **Completion line** (read-only form under both locks, `completion.log`): **lint FAIL** in `@botzin/game`, in the
  fix's own lines: `e2e/mvp.ts:935:23 @typescript-eslint/non-nullable-type-assertion-style` (the
  `as Record<string, unknown>` cast) and `:942:21 @typescript-eslint/no-unnecessary-type-conversion`
  (`Number(gatedCounters(reading).items ?? 0)`). This is committed code in `fc56fd1`, not another agent's uncommitted
  file. The chain stopped there, so I ran the other steps separately: `format:check` PASS, `typecheck` PASS (42/42),
  `test` PASS (52/52 tasks).
- **To close:** fix the two lint lines. Both edits are type-only: dropping `Number()` on a number changes nothing, and
  computing `gatedCounters(reading)` once is cleaner. Then `pnpm lint` passes and the task can move to done. Because no
  behaviour changes, this validation's oracle runs stand. One `--mode restart --strict` run as a smoke check is enough.
- **Commit hygiene:** the T-242 change sits in the T-225 commit `fc56fd1`
  (`feat(game): draw the mission's ParticleEmitterNodes`). The worker's planned
  `fix(game): restart check settles ...` commit does not exist. The lint fix commit should name T-242.
- **Follow-ups (proposed tasks):** (1) Classic row 3 `final` capture reads `rootScale` 0: wait for the held, unscrubbed
  body state before reading, as T-216 did for `fire`, and find why it became frequent on HEAD. (2) Row 3 keeps only the
  script's last line, and every run overwrites `work/t-130/pose/port/`: report the failing quantity and keep each run's
  capture. (3) The restart check's `live.*` counts include Astro's dev-toolbar audit timer: turn the toolbar off for e2e
  pages or leave timers outside app code out of the registry. (4) `MAX_FIELD_ITEMS` copies `$Game::MaxItems` in the
  harness: read `fieldItems.maxItems` from the running match instead.
- **Re-check on `78343af` (2026-11-11): PASS.** The diff is type-only, plus one stricter path: the reading is typed
  through `evaluate<Record<string, unknown>>`, `gatedCounters` is read once, and `Number()` is gone. A missing reading
  now throws, and its message does not match the reload-retry regex, so it FAILs. `pnpm --filter @botzin/game lint` and
  `typecheck` both PASS (`work/t-242-val/recheck-lint-typecheck.log`). One `--mode restart --strict` smoke run: PASS,
  with no counter differing from the first start (`work/t-242-val/recheck-restart.log`). It needed two reload retries
  (the harness's maximum), from the shared Vite dep cache, as in the worker's runs. T-242 can move to done. The Classic
  row 3 failures belong to T-247.
