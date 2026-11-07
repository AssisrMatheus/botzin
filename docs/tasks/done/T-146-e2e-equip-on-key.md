# T-146: Align e2e expectations with equip-on-key (row 58)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the three `test:e2e` checks that expect a weapon mounted at tick 0 (`[dev] match: tick 0 snapshot has two SingleCannon bots`, `[dev] animation: ... shotrifleroot / shotriflelook`, `[dev] pose: the mounted SingleCannon is in ready`; log `work/t-144/e2e.log`) instead check the original's behaviour from `docs/research/match-rules.md` row 58: unarmed until the equip input, then the same mounted-weapon assertions after sending `equipSlot: 0`; no other check changes; (2) `apps/game/e2e/mvp.ts` and `classic.ts` drive the equip input the same way where they rely on a mounted weapon; (3) `test:e2e` passes in full, `test:classic` 10/10; (4) `docs/glossary.md` and the `tab` row of `docs/research/controls.md` describe bot cycling (T-144); (5) the completion line passes. An orchestrator-approved oracle change: the evidence moved (T-144), not the game.
- **Attempts:** 1/3
- **Depends on:** T-144

## Objective

T-144 ported the original's rule that the weapon mounts on the equip key (row 58); three e2e checks still encode the old mount-at-spawn hypothesis (T-005).

## Done when

- [x] Every oracle item passes, except Classic row 1, which is accepted as a known failure from before this task (see the notes)

## Notes / evidence

- **Classic row 1 is accepted as a known failure from before this task (orchestrator, 2026-11-07).** The readback golden `work/t-091/classic-golden-{shot,tick0}.*` has the file date 2026-11-07 13:53. T-144 (`cf4cff2`, 17:32 the same day) changed what the scene draws: two bots per player, and no weapon at spawn. T-146 changes no part of row 1's path. `git diff HEAD -- apps/game/src apps/game/e2e/readback.ts` is empty, and the `classic.ts` diff only touches `capturePose`, which rows 3 and 4 use. Row 1 therefore fails the same way at HEAD. Re-blessing the golden from the post-T-144 tree is a separate oracle change, recorded under T-148.
- Orchestrator re-check: `work/t-146/e2e2.log` has 109 `ok` and 0 failures. `work/t-146/completion.log` shows 50/50 tasks.

## Questions

## Attempt log

### Attempt 1 (Sonnet)

- Changed: `e2e/match.ts` (tick 0 both bots unarmed; stepping to `starting`, the script's `equipSlot: 0` leaves exactly the turn client's bot with SingleCannon; fresh page reopened after), `e2e/animation.ts` (rifle threads asserted on observations with a weapon; unarmed ones stay `root`/`look`), `e2e/pose.ts` and `e2e/classic.ts` (step to the mount, wait for the weapon shape to load, then to `ready`; `mvp.ts` needed no change: it relies on the scripted equip of `script=fire`, `scripted-inputs.ts`). Docs: glossary "Bot cycling", `controls.md` `tab` row.
- `test:e2e`: PASS in full (`work/t-146/e2e2.log`, 109 ok). Completion line PASS (`work/t-146/completion.log`).
- `test:classic`: 9/10. Row 1 (readback golden `work/t-091/classic-golden-{shot,tick0}.rgba`, deltas 193 and 221 LSB; `work/t-146/classic.log`) FAILS: the golden was blessed from a pre-T-144 tree with weapons mounted at spawn, so it is stale. `readback.ts` and the golden are outside this task's write paths and untouched; fix is `classic.ts --bless` from the current tree, which needs an orchestrator decision. Not run at HEAD without my edits (stash forbidden), but row 1 runs unchanged `readback.ts`, which none of my edits touch.
