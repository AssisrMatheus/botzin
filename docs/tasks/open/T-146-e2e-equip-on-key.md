# T-146: Align e2e expectations with equip-on-key (row 58)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the three `test:e2e` checks that expect a weapon mounted at tick 0 (`[dev] match: tick 0 snapshot has two SingleCannon bots`, `[dev] animation: ... shotrifleroot / shotriflelook`, `[dev] pose: the mounted SingleCannon is in ready`; log `work/t-144/e2e.log`) instead check the original's behaviour from `docs/research/match-rules.md` row 58: unarmed until the equip input, then the same mounted-weapon assertions after sending `equipSlot: 0`; no other check changes; (2) `apps/game/e2e/mvp.ts` and `classic.ts` drive the equip input the same way where they rely on a mounted weapon; (3) `test:e2e` passes in full, `test:classic` 10/10; (4) `docs/glossary.md` and the `tab` row of `docs/research/controls.md` describe bot cycling (T-144); (5) the completion line passes. An orchestrator-approved oracle change: the evidence moved (T-144), not the game.
- **Attempts:** 0/3
- **Depends on:** T-144

## Objective

T-144 ported the original's rule that the weapon mounts on the equip key (row 58); three e2e checks still encode the old mount-at-spawn hypothesis (T-005).

## Done when

- [ ] Every oracle item passes

## Notes / evidence

## Questions

## Attempt log
