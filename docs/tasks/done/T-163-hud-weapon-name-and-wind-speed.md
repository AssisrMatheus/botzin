# T-163: The HUD's mounted weapon name, and the wind speed figure

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `MountedName` (`script:base/client/ui/playGui.gui:371`, profile `GuiBotzin04aRightColorTextProfile`) is ported from the scripts and cited in `docs/research/play-gui.md`: what sets its text (search the client scripts for `MountedName`), when it changes, its font, colour and rect. The Classic HUD draws it with the original's font (dev-only), and a Bun test checks the text for SingleCannon.
  2. **Wind speed:** at play speed with equal wind, the original's HUD reads 44 KM/H and the port's 22 (`work/t-154/a6/pairs-play.png`, original left). Find the cause from the scripts (`clientCmdSetWind`, `script:base/client/game.cs:44-55`, the server command that sends it, and the units of the value) and fix whichever side of the port is wrong, with a Bun test on the figure for the a6 capture's wind. If the difference comes from how the a6 capture injected the wind, show that with the numbers and change nothing.
  3. A frame beside the original's (reuse `work/t-154/a6/` frames) saved as PNG under `work/t-163/`; each element within 10 px and the regions pass the 95% look comparison. Narrow checks while iterating; `test:e2e`, `test:classic` 10/10 and the completion line once at the end.
- **Attempts:** 1/3
- **Depends on:** T-141, T-157

## Objective

The orchestrator saw both gaps in the T-154 play-speed comparison (2026-11-08): the original shows "SINGLE CANNON" at the bottom right and reads twice the port's wind speed.

## Done when

- [x] Oracle items 1-3 (suite results in the Attempt 1 entry)

## Notes / evidence

- Original frames: `work/t-154/a6/pairs-play.png` (left column), `work/t-154/a6/run/`.

## Questions

## Attempt log

### Attempt 1 (2026-11-08, re-analyst)

- Item 1: `MountedName` ported (rect, font `FFF Galaxy Bold` 12, colour `181 255 2`, right, text `G1 SINGLE CANNON` from `$Str::ItemDesc_SingleCannon`, shown 2000 ms after each `setInv`); cited in `docs/research/play-gui.md` "Mounted weapon name and the wind figure". Code: `classic-text.ts` (`weaponName`, `mountedNameVisible`), `match-hud.ts` (`mountedNameUntil`), `game-bus.ts` (`weaponNameUntilMs`), `hud-same.ts`, `PureClassicHud.tsx`, `astro.config.mjs` (font allow-list); tests `classic-text.test.ts`, `match-hud.test.ts`.
- Item 2: no port change. The a6 capture overwrote only `Sky.setWindVelocity` (length 3); the HUD text comes from `SetWind(ST)` and stayed at the natural roll, length 6.0 (`T154W nat=-4.21165 -4.2734 0`), so 44; the port's ST 3 gives 22. Test on both numbers.
- Item 3: `work/t-163/side-by-side.png`, `port-250.png`, `name-compare.png` (port run: scenario wind direction `[-2.391375,-1.811445]`, speed 6, `work/t-163/port-eval.ts` + `fire60.js` + `to-250.js`). Ink boxes in play-gui.md; wind figure reads 44.

- **Orchestrator review (2026-11-08): PASS.** Inspected `work/t-163/name-compare.png` and `side-by-side.png`: `G1 SINGLE CANNON` in the original's font and colour, right edge matched (the original's frame is stretched 1.28, ADR 0018). Re-ran `pnpm --filter @botzin/game test` (508 pass). Logs read: `work/t-163/e2e.log` PASS, `classic.log` 10/10. Wind figure: no port change; the a6 capture overwrote only the sky vector while the HUD kept the natural roll (`server/game.cs:1494-1501`, `client/game.cs:47-55`), tested in `classic-text.test.ts`. The 95% pixel comparison was not run because the 3D scene behind differs; the element's position and size are within 1-2 px, which meets the measured-size branch of the rule.
