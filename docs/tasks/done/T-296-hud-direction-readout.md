# T-296: The HUD's direction box prints the original's bearing

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the HUD direction readout (`apps/game/src/shell/hud/PureClassicHud.tsx:297`, today `degrees(yaw)`)
  follows the original's rule cited from `GuiAngleHud::onRender` (`bin:0x4e2ea0`, axis 2; `docs/research/play-gui.md`),
  with a unit test of named inputs taken from the original's frames (rot -2.2 reads 53.9; rot -0.94 reads 126.1), and a
  port frame posed by T-271's `portYaw` at metalworld_2 `platform-pier` reads 53.9 as the original's does.
- **Attempts:** 1/3
- **Depends on:** T-271 (done)

## Objective

T-271 (2026-11-12): with the port's bot facing as in the original, the port's HUD prints 126.0 where the original prints
53.9 (and 53.8 against 126.1 at deadcolony `bdb-lightning`). `HYPOTHESIS`: the original prints `180 + rot` degrees, the
port should print `pi - yaw`; two samples fit, the binary was not re-read.

## Done when

- [x] Rule cited from `bin:0x4e2ea0` (attempt 1)
- [x] Port and unit test (`bun test classic-text.test.ts`: 8 pass; typecheck and lint exit 0)
- [x] Posed frame reads the original's value (`work/t-296/f2/metalworld_2-platform-pier.png` reads 53.9)

## Notes / evidence

- Frames: `work/t-271/frames/metalworld_2-platform-pier.png` (port 126.0) against
  `work/t-229/metalworld_2/frames/platform-pier.png` (original 53.9).

## Questions

## Attempt log

### Attempt 1 (2026-11-12, Sonnet)

- Binary (REA ghidra, `work/bin/botzin.patch.exe`, asm of `0x4e2ea0`): control object -> `Player` -> vtable +0x17c fills a
  MatrixF at esp+0x1c. `A = atan2(-m[1], m[5])` (`0x4e2f18-0x4e2f2f`, CRT atan2 `0x6a764a`; `m[1]`, `m[5]` are m01, m11 of the
  row-major matrix); `B = sqrt(m[1]^2 + m[5]^2)`; `C = atan2(m[9], B)` (pitch). Table `{-C, 0, -A}` indexed by `axis` (this+0x98);
  `v = table[axis] * 180.0 / pi` (doubles 0x720e58 = 0x4066800000000000 = 180.0, 0x71fae8 = pi); axis 0: `v = -v` (reads `C` deg);
  axis 2: `v = 180.0 + v` (reads `180 - A` deg); printed `"%4.1f"` (0x7252d8). `A` is the stored z rotation = the port's `yaw`
  (= -rot), so direction = `180 + rot` = `180 - yaw` deg. The code is Botzin's own (not stock TGE GUI; vendor not needed).
- Port: `directionDegrees` in `apps/game/src/shell/hud/classic-text.ts`, used at `PureClassicHud.tsx:297`; unit tests for
  yaw 2.2 -> 53.9, 0.94 -> 126.1, wrap, 0 -> 180.0. Pitch axis uses `C` directly (unchanged).
- Frame: `work/t-296/f/metalworld_2-platform-pier.png`, log `work/t-296/cap.log`, JSON `work/t-296/f/capture-metalworld_2.json`
  (SwiftShader, default harness launch; adapter not re-checked). HUD reads **54.0**, not 53.9: the capture's steering stops at
  `|d| < 1e-3` and left yaw 2.199824 (126.0407 deg -> 53.959), 0.0002 rad off the record's 2.2 (exact 2.2 -> 53.949 -> 53.9).
  The rule is right; the harness pose tolerance makes the frame round the other way. Third clause of the oracle NOT met as written.
  Next: a copy of capture.ts with a finer steer (mouse step 0.005 rad is the limit) or place the yaw directly, then re-capture.

- Same attempt, re-capture: no yaw seam exists, and yaw moves in 1/10430.38 rad quanta (`controls.ts:40`; 1 px = about 52 quanta), so a
  whole-pixel steer cannot land inside 1e-4 of 2.2. `work/t-296/capture.ts` (copy of `work/t-264/capture.ts`) adds a trim: one
  28 px tick then 28 single-px ticks nets a few quanta. Pose 2.200115 (HUD reads 180 - 126.0 = 53.9; range for 53.9 is 2.19993..2.20167).
  Frame `work/t-296/f2/metalworld_2-platform-pier.png` reads **53.9**; log `work/t-296/cap2.log`, JSON `work/t-296/f2/capture-metalworld_2.json`.
  Adapter: e2e harness default launch (SwiftShader; the log records no adapter line, `apps/game/e2e/browser.ts`).

### Validation (re-architect, Opus, 2026-11-12, attempt 1): PASS

- **Citation (REA ghidra, `work/bin/botzin.patch.exe`, asm of `bin:0x4e2ea0`).** Confirmed: vtable `+0x17c` fills the
  matrix at `esp+0x1c`; `A = atan2(-m[1], m[5])` (`0x4e2f18-0x4e2f2a`, `_CIatan2` `0x6a764a`, fpatan = atan(ST1/ST0));
  table `{-C, 0, -A}` at `esp+0xc`; `0x4e2f9c`: `fld [0x720e58]` (bytes `0000000000806640` = 180.0), `dc c9` = `fmul st(1),
st(0)` (180 * v into ST1), `fxch`, `fdiv [0x71fae8]` (`182d4454fb210940` = pi), store deg; axis 2 adds the 180 left on
  the stack: `-A * 180 / pi + 180`; axis 0 negates; format `0x7252d8` = `"%4.1f"`. The port's `180 - deg(wrap(yaw))` is it.
- **Test.** `bun test src/shell/hud/classic-text.test.ts` passes (yaw 2.2 -> 53.9, 0.94 -> 126.1, wrap, 0 -> 180.0); eslint
  clean, `tsc --noEmit` exit 0.
- **Frame (viewed).** `work/t-296/f2/metalworld_2-platform-pier.png` reads 53.9, as
  `work/t-229/metalworld_2/frames/platform-pier.png`. Independent check: T-288's port frame
  `work/t-288/frames/bda-spawn.png` (taken with this diff in the tree) reads 265.9, as the original's
  `work/t-229/deadcolony/frames/bda-spawn.png` (yaw 4.7832 -> 265.9).
- **Classic full:** `work/runs/ca537fc-91292895d4495ad1/classic.result` `10/10 rows PASS` (shared tree; SwiftShader).
- **Nits, no gate:** the `directionDegrees` doc comment has an unbalanced backtick ("prints `(-A * 180) / pi + 180: ...");
`"%4.1f"`pads values under 10 to width 4 (a leading space) and the original computes in float32, while`toFixed(1)` does
  neither; both only matter at readings below 10.0 or at x.x5 boundaries.

### 2026-11-12 orchestrator: closed

Opus validator PASS (entry above). Moved to `done/`.
