# T-296: The HUD's direction box prints the original's bearing

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the HUD direction readout (`apps/game/src/shell/hud/PureClassicHud.tsx:297`, today `degrees(yaw)`)
  follows the original's rule cited from `GuiAngleHud::onRender` (`bin:0x4e2ea0`, axis 2; `docs/research/play-gui.md`),
  with a unit test of named inputs taken from the original's frames (rot -2.2 reads 53.9; rot -0.94 reads 126.1), and a
  port frame posed by T-271's `portYaw` at metalworld_2 `platform-pier` reads 53.9 as the original's does.
- **Attempts:** 0/3
- **Depends on:** T-271 (done)

## Objective

T-271 (2026-11-12): with the port's bot facing as in the original, the port's HUD prints 126.0 where the original prints
53.9 (and 53.8 against 126.1 at deadcolony `bdb-lightning`). `HYPOTHESIS`: the original prints `180 + rot` degrees, the
port should print `pi - yaw`; two samples fit, the binary was not re-read.

## Done when

- [ ] Rule cited from `bin:0x4e2ea0`
- [ ] Port and unit test
- [ ] Posed frame reads the original's value

## Notes / evidence

- Frames: `work/t-271/frames/metalworld_2-platform-pier.png` (port 126.0) against
  `work/t-229/metalworld_2/frames/platform-pier.png` (original 53.9).

## Questions

## Attempt log
