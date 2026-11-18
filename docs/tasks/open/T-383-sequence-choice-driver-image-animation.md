# T-383: Sequence choice into the driver; image animation as data

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bot-animator.test.ts` and `thread-pose.test.ts` cases moved and PASS unchanged in count; the accepted allocation key `src/renderer/bot-animator.ts syncBodyThread` updated (D4); `--only dev:animation`, `--only dev:pose`; Classic `--rows` of the posed-bot rows (one narrow run); allocation oracle.
- **Attempts:** 0/3
- **Depends on:** T-382 and **T-369 closed**.
- **Parent:** T-370

## Objective

the T-369 deferral: which root, arm and image sequence each thread plays leaves `renderer/bot-animator.ts` for `scenes/match/driver.ts`; the mechanics left in `bot-animator.ts` go to `render-kit/animation/`.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370h"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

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
