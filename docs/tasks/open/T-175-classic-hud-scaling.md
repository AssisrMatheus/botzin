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
- **Attempts:** 0/3
- **Depends on:** T-171 (its HUD files; start after T-171 is committed)

## Objective

The owner's answer (2026-11-09) to T-171's HUD-scale question: the Classic preset must look the same as the original
game, with DPI scaling done properly.

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3
- [ ] Oracle item 4
- [ ] Oracle item 5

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

## Attempt log
