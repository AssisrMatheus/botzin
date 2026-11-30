# T-529: Progression in the UI: end-game columns, badges, ranking, room gate dialog

- **Goal:** G2, G4
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/ui test` and the game's unit tests: the results table shows each seat's pending
  Bonus and Créditos (0 when not eligible); room cards show `level_0N` from the member's patente and ranking, CPU cards
  `level_01`/`level_05`/`level_09` by difficulty; clicking a gated room shows the level dialog; stories updated
- **Attempts:** 0/3
- **Depends on:** T-524 (CPU badges and gate can land before T-525..T-528)

## Objective

The match shell and menus show what the server says: pending and committed points, the badge the original drew, the
ranking position, and a dialog explaining a gated room.

## Done when

- [ ] `MatchResults.tsx` Bonus and Créditos from the award result, marked pending until committed
- [ ] `RoomVisuals.tsx` badges and ranking from the snapshot; CPU badges by difficulty
- [ ] Main menu level from the server's committed level; the gated button opens the `LevelRestricted` notice with
      the needed level
- [ ] Ranking view from `GET /api/account/ranking`

## Questions

## Attempt log
