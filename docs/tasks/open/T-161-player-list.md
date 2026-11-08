# T-161: The player list (`PlayerListGui`) as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The list is ported from the scripts and cited in `docs/research/play-gui.md`: the dialog (`script:base/client/ui/playerList.gui`), when it is pushed (`script:base/client/playGui.cs:31`) and toggled (`togglePlayerList`, `script:base/client/default.bind.cs:42-46`, bound to F2 at `:596`), its rows and columns (Name, Points, Botz) and where each value comes from (`script:base/client/clientList.cs` and the server commands that feed it), sort order, the marker for the local player (the `@` prefix seen in `work/t-154/sheet.png`), fonts and profiles. Unproven items are `HYPOTHESIS`.
  2. The Classic HUD draws it at the original's rect (`PlayerListExtents` 0,39 160x190) from the original's images and fonts (dev-only), fed from the snapshot for a 2 players x 2 bots match (`?bots=2`, T-159), and F2 toggles it as the original does. Nothing allocated per frame or tick.
  3. A Bun test checks the rows for a 2x2 match with scores and live bot counts, including after a kill and after a match restart.
  4. A frame at 1024x768 beside the original's (`work/t-154/sheet.png` shows it) saved as PNG under `work/t-161/`; each element within 10 px of the original's position and the region passes the 95% look comparison. `test:e2e`, `test:classic` 10/10 and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-141, T-159

## Objective

The owner requires the player list in the MVP HUD (2026-11-08).

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

- The original capture (`work/t-154/sheet.png`) shows the list open at match start: header `Name Points Botz`, row `@Player 0 1`.

## Questions

## Attempt log
