# T-383: Sequence choice into the driver; image animation as data

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `bot-animator.test.ts` and `thread-pose.test.ts` cases moved and PASS unchanged in count; the accepted allocation key `src/renderer/bot-animator.ts syncBodyThread` updated (D4); `--only dev:animation`, `--only dev:pose`; Classic `--rows` of the posed-bot rows (one narrow run); allocation oracle.
- **Attempts:** 1/3
- **Depends on:** T-382 and **T-369 closed**.
- **Parent:** T-370

## Objective

the T-369 deferral: which root, arm and image sequence each thread plays leaves `renderer/bot-animator.ts` for `scenes/match/driver.ts`; the mechanics left in `bot-animator.ts` go to `render-kit/animation/`.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370h"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

- **Goal:** the T-369 deferral: which root, arm and image sequence each thread plays leaves `renderer/bot-animator.ts`
  for `scenes/match/driver.ts`; the mechanics left in `bot-animator.ts` go to `render-kit/animation/`.
- **Moves:** `renderer/image-animation.ts` (+ two tests) → `scenes/match/data/image-animation-table.ts` (the mapping);
  `bot-animator.ts` split: `syncBodyThread`/`syncWeapon`/`startImage` choices → driver; `adoptBone`,
  `poseBoneMatrix`, pin and pose plumbing → `render-kit/animation/bot-pose.ts` (or into `thread-pose.ts`).
  `render-kit/animation/` then imports nothing under `renderer/` or `scenes/`.
- **Depends on:** T-382 and **T-369 closed**.
- **Oracle:** `bot-animator.test.ts` and `thread-pose.test.ts` cases moved and PASS unchanged in count; the accepted
  allocation key `src/renderer/bot-animator.ts syncBodyThread` updated (D4); `--only dev:animation`, `--only dev:pose`;
  Classic `--rows` of the posed-bot rows (one narrow run); allocation oracle.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

Attempt 1 (re-analyst, 2026-11-18): READY FOR VALIDATION.

- `renderer/bot-animator.ts` -> `scenes/match/animation-driver.ts` (all choices: `syncBodyThread`, `syncWeapon`, `startImage`, `syncFromCells`); bone mechanics (`adoptBone`, `poseBoneMatrix`, `poseBones`, `holdBody`) -> `render-kit/animation/bot-pose.ts`. `renderer/image-animation.ts` moved whole to `scenes/match/data/image-animation-table.ts` (the pure stepping and look helpers stay beside the mapping; not split further). `render-kit/animation/` imports nothing under `renderer/` or `scenes/` (`kit-imports.test.ts`). `thread-pose.test.ts`'s animator-driven cases moved to `scenes/match/animation-driver.pose.test.ts`.
- Counts: 54 cases before and after across the six moved files; plus new tests (bot-pose 4, kit-imports 1, driver choice 4, table 1).
- Checks: tsc clean; eslint clean on touched files; dev:animation, dev:pose, dev:match PASS; Classic rows 3,4 PASS; allocation FAIL on the same sites as the T-382 baseline, none in the moved files (the `syncBodyThread` key now `src/scenes/match/animation-driver.ts`). Real GPU. Records `work/t383/runs/`.
- Mutants killed: image state hold restart, entry flag, sequence-change test, restart test, root-action inversion, missing-clip guard, unknown-state default, matrix translation, matrix element, matrixAutoUpdate, adopt flag, kit import. Survivors (equivalent): `holdBody`'s `cells[BODY_PROGRESS] = 1` (`setBodyStateCells(..., false)` ends the transition regardless), and adopting every call (`defineProperty` is configurable and idempotent).

### Validation 1: 2026-11-18, re-architect (batch validator, wave 3 first batch)

- **Verdict:** PASS on the first pass, mutants 41/46 (A03, A08, A19, A26, B10 equivalent, reasons in `work/t383/oracle/equivalent.md`). The choices and the mechanics match `c8c03a6` line for line; `render-kit/animation/` imports nothing under `renderer/` or `scenes/`.
