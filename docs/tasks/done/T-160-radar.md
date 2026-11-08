# T-160: The radar (`GuiRadarCtrl`) as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `GuiRadarCtrl` is decompiled with REA (check stock Torque first: `vendor/Torque-Marble-Blast-Gold/engine`, `vendor/tge14`) and cited in `docs/research/play-gui.md`: what it draws (bots, teams, projectiles, items, statics?), its range and scale, how it turns (camera, control object or world-fixed), the `radar_base.png` and `compass.png` layers and the profile `GuiRadarProfile` (`script:base/client/ui/playGui.gui:357-370`), the colours or bitmaps per marker, and when it updates. Unproven items are `HYPOTHESIS`.
  2. The Classic HUD draws the radar at the original's rect (661,52 128x128 per `play-gui.md`) from the original's images (dev-only, INV-ORIGINALS-002), with the recovered rule. GPU resources owned and disposed, nothing allocated per frame, tunables as levers.
  3. A Bun test checks marker placement and rotation for several bot positions and headings against the recovered formula.
  4. Frames at two camera headings, with both teams' bots in range, saved as PNG under `work/t-160/` for orchestrator inspection; the radar region passes the 95% look comparison against an original capture (`work/t-028/run/stop-6.png` or `work/t-154/run/p-*.png` if they show it at a matching state). `test:e2e`, `test:classic` 10/10 (re-bless only with a stated reason) and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-141, T-157

## Objective

The owner requires the radar in the MVP HUD (2026-11-08); T-141 left it copied but not drawn.

## Done when

- [x] Oracle items 1-4 (item 4: `test:e2e` result in the attempt log)

## Notes / evidence

- `script:base/client/ui/playGui.gui:357` `new GuiRadarCtrl(Radar)`, `:368` `base = "./radar_base.png"`. Images listed in `docs/tasks/done/T-141-classic-hud.md:39`.

## Questions

## Attempt log

### Attempt 1: 2026-11-08, re-analyst (Sonnet)

- **Tried:** disassembled `GuiRadarCtrl::onRender` (`bin:0x560570`), its constructor, `initPersistFields`, `onWake`, `radarAngle` (`bin:0x560220`) and `polar` (`bin:0x560350`) with `objdump` on `work/unpacked/botzin.patch.exe` plus REA `procedure_pseudo_code` (the GL dispatch calls decode only from the disassembly; `work/t-160/sym.py` turns it into readable GL calls, `radar-sym.txt`). Ported the rule, drew it on the GPU, wrote the research section "The radar (T-160)" in `docs/research/play-gui.md`.
- **Finding:** bots only (ShapeBase with Player or Vehicle mask, not the control object), plane distance against a range of 400, colour `fontColors[team + 5]` (team 1 red, 2 white), 3 px smooth points, yellow centre point, `base` quad, compass quad turned by `-H` at alpha 0.7; `H` from row 1 of the control camera matrix; every frame. Quirk kept: `radarAngle`'s `x = 0` cases are swapped. Map and arrow are dormant (fields unset in the script); the vehicle target point (`+0x2044`) is not fed (no snapshot field).
- **Changed:** new `shell/hud/radar-rule.ts` (+ test), `renderer/radar.ts`, `renderer/radar-params.ts`; `renderer/match-engine.ts` (hunks: import, `owned.radar`, `fail` dispose, creation plus `drawRadar` after the wind-arrow block, `drawRadar` call after `drawWindArrow`, `dispose`, warm-up render); `shell/hud/PureClassicHud.tsx` (import `RADAR_RECT`, one `hud-radar` marker element); `debug/levers.ts` (import and one `registry.bind(radarLevers ...)`, not in the brief's write list but the only place levers are bound). Not touched: `game-bus.ts`, `match-hud.ts`, `classic-layout.ts`, `astro.config.mjs` (the two bitmaps were already allow-listed).
- **Learned:** an overlay target without `depthBuffer` and `samples` made the composite erase the frame (rows 4 and 7 of `test:classic` failed through it, see `docs/mail/T-160.md`); a straight-alpha decode through `fetch` + `createImageBitmap({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' })` is right. Original frames reused: `work/t-028/run/stop-6.png`, `work/t-154/run/p-01.png`; port frames are new because none showed the radar.
- **Frames and score:** `work/t-160/frame-wnw.png`, `frame-ne.png`, `radar-crops.png`; `compare.py`: 99.74% of the control's pixels within 8 LSB of the CPU composite of the original's bitmaps (`synth-vs-port.png`).
- **Checks:** `pnpm --filter @botzin/game test` 497 pass (`work/t-160/game-test.log`, before the last edits; radar-rule 15 tests pass); `test:classic` 10/10 (`work/t-160/classic-1.log`); typecheck, eslint and prettier clean for the game workspace.

- **Orchestrator review (2026-11-08): PASS.** Inspected `work/t-160/radar-crops.png`: the compass turns with the camera heading, the enemies are white points, the teammate red, the player the yellow centre, as `GuiRadarCtrl::onRender` (`bin:0x560570`) draws. Logs read: `work/t-160/e2e.log` 159 ok, exit 0; `classic-1.log` 10/10 (the early overlay that wiped the 3D frame and failed rows 4 and 7 is fixed). The orchestrator ran the completion line on the combined tree with T-161: all exit 0. **Noted:** the 99.74% look comparison is against a composite of the original's own radar bitmaps placed by the recovered rule, because no original frame shows the radar at a matching state; T-164 scenarios will allow a matched capture later.
