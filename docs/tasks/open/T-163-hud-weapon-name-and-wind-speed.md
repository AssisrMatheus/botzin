# T-163: The HUD's mounted weapon name, and the wind speed figure

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `MountedName` (`script:base/client/ui/playGui.gui:371`, profile `GuiBotzin04aRightColorTextProfile`) is ported from the scripts and cited in `docs/research/play-gui.md`: what sets its text (search the client scripts for `MountedName`), when it changes, its font, colour and rect. The Classic HUD draws it with the original's font (dev-only), and a Bun test checks the text for SingleCannon.
  2. **Wind speed:** at play speed with equal wind, the original's HUD reads 44 KM/H and the port's 22 (`work/t-154/a6/pairs-play.png`, original left). Find the cause from the scripts (`clientCmdSetWind`, `script:base/client/game.cs:44-55`, the server command that sends it, and the units of the value) and fix whichever side of the port is wrong, with a Bun test on the figure for the a6 capture's wind. If the difference comes from how the a6 capture injected the wind, show that with the numbers and change nothing.
  3. A frame beside the original's (reuse `work/t-154/a6/` frames) saved as PNG under `work/t-163/`; each element within 10 px and the regions pass the 95% look comparison. Narrow checks while iterating; `test:e2e`, `test:classic` 10/10 and the completion line once at the end.
- **Attempts:** 0/3
- **Depends on:** T-141, T-157

## Objective

The orchestrator saw both gaps in the T-154 play-speed comparison (2026-11-08): the original shows "SINGLE CANNON" at the bottom right and reads twice the port's wind speed.

## Done when

- [ ] Oracle items 1-3

## Notes / evidence

- Original frames: `work/t-154/a6/pairs-play.png` (left column), `work/t-154/a6/run/`.

## Questions

## Attempt log
