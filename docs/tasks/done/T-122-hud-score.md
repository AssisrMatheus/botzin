# T-122: Score in the Classic in-game HUD

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's in-game score display is documented from its `.gui`/script files (path,
  control, position, font, format) in `docs/research/nameplate-hud.md` or a new HUD page; (2) the React HUD shows it,
  fed from `HudView.clients[].score` through the store (`match-hud.ts` `toMatchHud`, `PureHud.tsx`), placed in the
  Classic 4:3 HUD frame (T-129, ADR 0018 Decision 4); (3) `pnpm --filter @botzin/game test:e2e:mvp` step 5's HUD part finds a score
  element equal to the snapshot (the step may still FAIL on its sim parts until T-121 lands); (4) the completion line
  exits 0.
- **Attempts:** 0/3
- **Depends on:** T-129 (Classic 4:3 HUD frame), T-115 (`.gft` font, if the score uses it)

## Objective

Close the HUD part of MVP step 5 (T-117): the HUD has no score element today.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

## Questions

## Attempt log

### 2026-11-07 orchestrator: superseded

Superseded by T-141 for the MVP push (owner: roughly similar UI now; the strict 4:3 frame comes later).
