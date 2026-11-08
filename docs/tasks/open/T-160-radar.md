# T-160: The radar (`GuiRadarCtrl`) as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `GuiRadarCtrl` is decompiled with REA (check stock Torque first: `vendor/Torque-Marble-Blast-Gold/engine`, `vendor/tge14`) and cited in `docs/research/play-gui.md`: what it draws (bots, teams, projectiles, items, statics?), its range and scale, how it turns (camera, control object or world-fixed), the `radar_base.png` and `compass.png` layers and the profile `GuiRadarProfile` (`script:base/client/ui/playGui.gui:357-370`), the colours or bitmaps per marker, and when it updates. Unproven items are `HYPOTHESIS`.
  2. The Classic HUD draws the radar at the original's rect (661,52 128x128 per `play-gui.md`) from the original's images (dev-only, INV-ORIGINALS-002), with the recovered rule. GPU resources owned and disposed, nothing allocated per frame, tunables as levers.
  3. A Bun test checks marker placement and rotation for several bot positions and headings against the recovered formula.
  4. Frames at two camera headings, with both teams' bots in range, saved as PNG under `work/t-160/` for orchestrator inspection; the radar region passes the 95% look comparison against an original capture (`work/t-028/run/stop-6.png` or `work/t-154/run/p-*.png` if they show it at a matching state). `test:e2e`, `test:classic` 10/10 (re-bless only with a stated reason) and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-141, T-157

## Objective

The owner requires the radar in the MVP HUD (2026-11-08); T-141 left it copied but not drawn.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

- `script:base/client/ui/playGui.gui:357` `new GuiRadarCtrl(Radar)`, `:368` `base = "./radar_base.png"`. Images listed in `docs/tasks/done/T-141-classic-hud.md:39`.

## Questions

## Attempt log
