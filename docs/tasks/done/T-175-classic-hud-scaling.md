# T-175: Classic preset HUD scales like the original at any resolution and DPI

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Inventory:** `docs/research/play-gui.md` gains a table of every UI element in a match. It lists the elements that
     are always shown (score boxes, team balance, clock, chat, player list, radar, speed and wind, angle and direction,
     power bar, weapon slots and name, name tags) and the turn message `Player <name> ready! Row 1 of X` (center print).
     Each row gives the element's control, profile, position, extent and its `horizSizing`/`vertSizing` from
     `playGui.gui` (or the script that creates it), cited by script path and line.
  2. **Reference captures of the original:** frames of the same match state at 800x600 and at 1366x768, saved as PNG
     under `work/t-175/`. Reuse frames under `work/*/` first; capture fresh only when none fits. Each Proton launch runs
     under `flock work/.proton.lock`, muted. Prove the true render size of the 1366x768 capture from code or memory,
     not from the screenshot: the game's own resolution (`$pref::Video::resolution`; note `base/main.cs:16` forces
     `800 600`), the canvas or back-buffer size read from memory, or the window's client size. Proton or Wine
     stretching an 800x600 frame does not count as a 1366x768 render. If the game cannot render at 1366x768, record
     that with its citation, and use the stretched capture as the reference.
  3. **The scaling rule, cited:** from the captures and the GUI sizing code (stock `GuiControl::resize`/`parentResized`
     with `horizSizing`/`vertSizing`; check whether Botzin's binary is stock), state how each element moves and sizes
     between the two resolutions. The owner's expectation is that everything keeps its place relative to the screen and
     only gets blurrier under the scaling filter. Confirm or refute that per element. Anything not proven is a
     `HYPOTHESIS`.
  4. **Port, Classic preset:** the Classic HUD reproduces that rule at any viewport size and any `devicePixelRatio`.
     Each element keeps the same position and size relative to the screen as in the original. Text covers the same
     share of the screen as the original's: a line that spans N% of the screen height or width in the original spans
     N% in the port, whatever the resolution and DPI. Where the port can be sharper, it is (text and images rendered
     at device resolution rather than an upscaled 800x600 bitmap). Use `../odinlite-game` (its responsive UI, DPI
     scaling and anchor code and docs) as the reference for the technique. It only shows how to scale; values and
     placement come from the original.
  5. **Checks:**
     - Bun tests of the layout math, covering several viewport sizes and DPRs (1, 1.25, 2).
     - Port frames at 800x600 and 1366x768 (DPR 1), and 1366x768 at DPR 2, saved as PNG and compared with the
       original's. Element boxes as a share of the screen agree within 1% of the screen size, and the look agrees at
       95% (`docs/architecture/validation.md`).
     - `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-171 (its HUD files; start after T-171 is committed)

## Objective

The owner's answer (2026-11-09) to T-171's HUD-scale question: the Classic preset must look the same as the original
game, with DPI scaling done properly.

## Done when

- [x] Oracle item 1
- [x] Oracle item 2
- [x] Oracle item 3
- [x] Oracle item 4
- [x] Oracle item 5

## Notes / evidence

- Owner (2026-11-09), these words only say where to look:
  - "The classic preset must look the same as the original game, but with the dpi scaling (reference
    ../odinlite-game scaling, responsive ui and anchor references)."
  - "My intuition is that things won't change and will always be on the same place, just blurrier as it will have a
    scaling filter."
  - "If text take about 50% of screen height from the center, then that's how it should look regardless of resolution
    and dpi scaling."
- T-171 attempt 1: the 1.29 size factor in the 1024x768 capture is the 800x600 window stretch (`prefs.cs:110`).
- Existing layout code: `apps/game/src/shell/hud/classic-layout.ts`, `ClassicHud.tsx`, `PureClassicHud.tsx`,
  `gui-text.tsx`, `center-print.ts`.

## Questions

- **ANSWERED by the owner (2026-11-09): the 3D keeps filling the window (ADR 0018 Decision 4.2 stands), the HUD sits in the centred 4:3 box; no renderer change. ADR 0023 Decision 2 says so.** Original question: wide windows, pillarbox the 3D view too? (owner addition 2026-11-09)** Evidence: the original's 1920x1080 capture (`work/t-175/a1920x1080-turn.png`, pair `pair-1920x1080.png`) is lit only in x 240-1679; HUD and 3D are both inside the centred 1440x1080 frame, the sides are black, because it renders 800x600 and scales the frame (`script:base/main.cs:16`). The port's HUD box already matches (0.28% at 1920x1080); its 3D canvas fills 1920 wide, so the scene shows 33% more width than the original's. Following the original in Classic means sizing the renderer's canvas or viewport to `classicBox(stageW, stageH)` (and the 3D camera aspect to 4:3) in `apps/game/src/renderer/match-engine.ts` / `shell` canvas sizing, with black margins. That is outside my paths and touches T-172's files; ADR 0018 Decision 4.2 chose visible 3D margins, so it also needs your decision. Everything else for wide windows is done.

- **Classic row 4 (coordinator, 2026-11-09): the scaled print dialog covers the sampled bot boxes.** Frames: port `work/t-130/pose/port/fire.png` (1024x768, written by the row's own run) and the stored original `work/t-028/run3/a3b-fire-fire1.png`; the same two with the row's box drawn: `work/t-175/row4-port-fire-box.png`, `work/t-175/row4-orig-fire-box.png`. The row's fire box is `SHAPE_BOX.fire = [445,340,570,530]` (`apps/game/e2e/classic.ts:58-61`). In the port frame the `Row 1 of 28` print (x 295-720, y 465-535 at 1.28x) covers the lower third of that box, and `Player.1!` (y about 280-340) touches its top edge. The original frame was captured with no print showing (it is mid-turn, after the dialogs' 2000 ms), so the cannon mask (orange, hue 12-46, `classic.ts:374-400`) now also takes the orange print glyphs: fire cannon 1.101 (3286 px) is the print's orange, not shading. The body mask (`b >= 0.8 r`) excludes the yellow-orange ink, so body stays 1.063-1.068 (in band). The same dialog sits over the bot in the original's own turn-start frame (`work/t-175/a1366-turn-stretched.png`), so the original's HUD would cover this region at that moment too. The pose1 frame (`final.png`) is in band. A fair change: capture row 4's fire frame after the print's 2000 ms (advance past `printShown`) or hide the print for the capture, leaving boxes and masks as they are; moving the boxes would not help, the bot sits where the print is. I did not edit `classic.ts`.

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- Done: item 1, the inventory (23 rows, control, profile, position, extent, sizing, script line) in `docs/research/play-gui.md` "Scaling". Item 2, captures in `work/t-175/`: `a800-turn.png` (800x600 native), `a1366-turn-stretched.png` (800x600 stretched to 1366x768, 1.28, frame at x 171-1194), `p1366-native-turn.png` (a true 1366x768 render). Render-size proof from code: `script:base/main.cs:16` forces `800 600`; a work-copy launch with `-prefs base/p1366.cs` (`main.cs:253-258`) overrides it and the game's own `getRes()` echoes `Updating dynamic objects res to 1366x768` (`dynamicObjectsGui.gui:630-646`, `work/t-175/p1366/console.log:117`); stock launches print no such line. This corrects T-171: the pref was overridden, not ignored by an unknown mechanism.
- Item 3: the shipped game lays out at 800x600 and the display scales the whole frame by one factor, so every element, text included, keeps its share of the 4:3 frame (owner's expectation confirmed per element, measured in `measure-1366-d1.txt`). The native-size layout (stretched `relative` controls, unscaled fonts) is stock behaviour that the shipped game never uses. Binary-level `resize` equals stock: `HYPOTHESIS`.
- Item 4: `PureClassicHud` lays out at the authored 800x600 and `frameStyle(box)` scales it by `box / 800`; ADR 0023 replaces ADR 0018's unscaled fonts. No new tunables (no lever). Port frames `port-800-d1-*.png`, `port-1366-d1-*.png`, `port-1366-d2-*.png` (2732x1536). Element boxes agree with the original to 0 px on 12 of 13 elements at 800x600 and 1366x768 DPR 1 (radar 2 px, tray first cell differs by weapon state, not layout), within 7 px (0.5% of H) at DPR 2; look 100% top bar, 94.4% (800) and 95.2% (1366) bottom bar, the shortfall being the tray's state (`measure-*.txt`, `look-*.txt`).
- Checks: `bun test src/shell/hud` 74 pass (new: frame style, screen share and device pixels per GUI pixel at six viewports x DPR 1, 1.25, 2), typecheck and eslint on `src/shell/hud` clean. Not run (the lead's suites): `test:e2e`, `test:classic`, `test:e2e:mvp`, the completion line. Classic rows at 1024x768 may need a re-bless (HUD 1.28x larger; T-171 saw rows 3 and 4 fail): listed in `docs/mail/T-175.md`.
- Open: name tags are drawn by the renderer unscaled (follow-up for the renderer owner); chat, broadcast line, lag icon, crosshair are not ported.

- **Orchestrator, 2026-11-09: check change to `apps/game/e2e/classic.ts` pose capture (rows 3 and 4; orchestrator-approved; answers the row-4 question).** The original's pose frames were taken after the turn dialogs hid, so no print shows in them. The port's capture holds sim time at the pose, so the dialog, now scaled like the original's, covered row 4's fire box: the cannon mask picked up the orange glyphs, giving 1.101. The capture now hides the `*-print` dialogs before the screenshot. Boxes and masks are unchanged. Diagnosis frames: `work/t-175/row4-port-fire-box.png`, `row4-orig-fire-box.png`.

### Attempt 1, addition (owner: 1080p/1440p and wide)

- Added layout tests (1440x1080, 1920x1440, 1920x1080, 2560x1440 at DPR 1 and 2) and original captures plus port frames at 1440x1080, 1920x1440 (DPR 1, 2) and 1920x1080: `work/t-175/a<w>x<h>-turn.png`, `port-<w>x<h>-d<dpr>.png`, `pair-<w>x<h>.png`; every element within 0.31% (DPR 1) and 0.46% (DPR 2) of the screen; `docs/research/play-gui.md` "Larger sizes". The original pillarboxes both HUD and 3D at 1920x1080 (x 240-1679); the 3D part is a Question. `bun test src/shell/hud/classic-layout` 34 pass.
- **Owner answer (2026-11-09):** in a wide window, the 3D fills the window (ADR 0018 Decision 4.2 stands) and the HUD sits in the centred 4:3 box. No renderer change.
- Owner answer on wide windows recorded (3D fills the window, HUD in the centred 4:3 box); ADR 0023 Decision 2 amended; the renderer follow-up is dropped.

- **Orchestrator review (2026-11-09): PASS.** I viewed `work/t-175/pair-1366x768.png` and `pair-1920x1080.png`. The suites ran on a tree that also held T-172's uncommitted aid work: `work/t-175s/classic.log` 10/10 (with the orchestrator's pose-capture check change), `e2e.log` exit 0, `mvp1.log` and `mvp2.log` 7/7. Completion line: lint passes; format, typecheck and test pass except one test in T-172's area (`trajectory aid against the simulation flight`, `completion2.log`), which T-172 now fixes. Nothing in T-175's files fails.
