# T-282: The e2e harness renders on the real GPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `apps/game/e2e/browser.ts` launches agent-browser headed on the real display with the AGENTS.md
  "Jobs" GPU flags (`--mute-audio`, `--enable-unsafe-webgpu`, `--ozone-platform=wayland`, `--enable-features=Vulkan`,
  `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`,
  `--disable-background-timer-throttling`), never `--native`, and every run records its adapter; the adapter reported by
  `requestAdapter()` is the RTX 3070 (not `swiftshader`); three browser jobs run side by side at full frame rate while
  covered by other windows; Classic passes on goldens re-blessed on that adapter, kept apart from the SwiftShader
  goldens (the owner approves the re-bless); SwiftShader stays selectable by a flag and is recorded as the adapter when
  used.
- **Attempts:** 1/3
- **Depends on:** T-268 (parallel browser runs), T-281 (cleanup on every exit path), T-303 (Classic row 9), T-307 (Classic rows 4 and 7)

## Objective

The e2e harness still launches SwiftShader; real-GPU headed sessions already work on this host (2026-11-12: three stacked
windows each at 160 fps, `work/fps-test/result3.log`). Move the harness onto the real GPU (AGENTS.md "Jobs", "GPU").

## Done when

- [ ] Harness launches headed on the real GPU with the AGENTS.md flags; adapter recorded per run
- [ ] Three side-by-side covered runs at full frame rate
- [ ] Per-adapter goldens; Classic passes on the real-GPU set (owner approves the re-bless)
- [ ] SwiftShader fallback by flag, recorded

## Notes / evidence

- Source of the oracle: `docs/architecture/orchestrator-prompt.md`, "Before the first session with this prompt".
- Goldens are per adapter: compare a frame only with a golden blessed on the same adapter (AGENTS.md "Jobs").

## Questions

## Attempt log

### 2026-11-12 orchestrator: capture scripts are SwiftShader too

The T-272 validator found every capture script under `work/` calls `createBrowser({})`, and `e2e/browser.ts:22-31` then
drops the display, overwrites the Wayland args and starts Xvfb, so captures labelled "rtx3070" ran on SwiftShader. The
real-GPU route must cover the capture scripts' shared launcher as well, and each record must state the adapter read from
`requestAdapter()`.

### 2026-11-12 attempt 1 (re-analyst)

- `apps/game/e2e/browser.ts`: `GpuMode` `real` (Linux default: headed, DISPLAY and WAYLAND_DISPLAY kept, the seven AGENTS.md
  flags, never `--native`) / `swiftshader` (`--swiftshader` on the command line or `BOTZIN_ADAPTER=swiftshader`; the old
  Xvfb route) / `refusal` (`adapter: false`, unchanged). Finding: the `--webgpu` preset forces SwiftShader on Linux, so the
  real route must not pass it (first run got `google/swiftshader` and the guard threw).
- Every session logs `ADAPTER [mode] <session>: <vendor>/<arch>` (stderr) after its first `open`, read from
  `requestAdapter()`; a real-mode run that gets swiftshader, llvmpipe or none throws. `adapterName()` gives the
  `run-record --adapter` value (`rtx3070` or `swiftshader`).
- `goldenName(view)`: SwiftShader keeps `classic-golden-<view>`; real GPU uses `classic-golden-rtx3070-<view>` beside it.
  One line changed in `classic.ts` (row 1) to call it; the SwiftShader goldens are untouched.
- Three covered sessions (`work/t-282/three.ts`, log `work/t-282/three.log`): all `nvidia/ampere`, 128.5 / 119.3 / 104.6 fps
  (the earlier 160 fps test measured one window at a time after opening; this one measures all three at once).
- SwiftShader Classic (`--swiftshader`, own goldens, unchanged): `Classic summary: 10/10 rows PASS, 0 FAIL, 0 SKIP`; record
  `work/runs/072922d-5bc62fb63a481770/t282-classic-swiftshader.{log,result}`; every session logged
  `ADAPTER [swiftshader] ...: google/swiftshader`. (Key is for the tree at that run; later doc edits change it.)
- Typecheck, eslint and prettier on `e2e/browser.ts` and `e2e/classic.ts`: clean.
- NOT DONE (stopped by the orchestrator's handoff, no new jobs): real-GPU Classic bless (`classic.ts --bless`, writes
  `work/t-091/classic-golden-rtx3070-{shot,tick0}.rgba`; none exist yet), moved-frame images for the owner, owner approval,
  Classic on the real set, and the full completion line. Without the real set, a default (real-GPU) Classic row 1 FAILs with
  "no golden"; Classic's default is not switched, the SwiftShader goldens stay the only ones. The three-window fps (104-128)
  is below the earlier 160; the validator should rerun `work/t-282/three.ts` and judge "full frame rate".
- Sessions: harness cleanup closed those it opened; `agent-browser session list` still shows `t057-*` sessions that belong to
  other runs (not killed).

### 2026-11-12 orchestrator: state at handoff (uncommitted, unvalidated)

`apps/game/e2e/browser.ts` and one line of `classic.ts` are changed in the working tree. **Until real-GPU goldens exist,
a default Classic run on this tree fails row 1 with "no golden"**: run Classic with `--swiftshader` (or
`BOTZIN_ADAPTER=swiftshader`), which passes 10/10 on the untouched SwiftShader goldens
(`work/runs/072922d-5bc62fb63a481770/t282-classic-swiftshader.result`). Next: bless `classic-golden-rtx3070-*`, show the
owner the frames, get approval; validator to re-run `work/t-282/three.ts` (covered fps 128.5/119.3/104.6 against 160
earlier) and judge "full frame rate". `agent-browser session list` shows `t057-*` sessions nobody here attributes; not
killed.

### 2026-11-12 orchestrator: real-GPU goldens blessed (owner asked); Classic 7/10 on the real GPU

On the owner's word ("make real gpu golden"), the orchestrator blessed Classic row 1 on the RTX 3070 into
`work/t-091/classic-golden-rtx3070-{shot,tick0}.{rgba,json}` (new files; SwiftShader goldens untouched). The tree was
HEAD `1a7969f` plus only T-282's diff: the other tasks' uncommitted changes were parked in
`work/orch-1112/parked-tasks.patch` during the bless and restored after. Every session reported `nvidia/ampere` (the
`t057-*` session names are the harness's own prefix, not strays). Record:
`work/runs/1a7969f-*/t282-bless-rtx3070.result`.

- **The new golden against the SwiftShader one** (`work/orch-1112/golden-rtx3070-shot.png`, `golden-shot.png`, both
  viewed): visually identical; 3,155 of 921,600 pixels differ by more than 8 levels (edges and fine texture filtering).
- **Full Classic on the real GPU** (`work/orch-1112/classic-rtx.out`, record `t282-classic-rtx3070`): 7/10.
  - Row 1 PASS at 0 LSB against the new goldens.
  - Row 9 FAILs on T-303's item-culling flicker; its fix is parked in the tree.
  - **Rows 4 and 7 FAIL on the real GPU only:** the shape and terrain shading ratios against the original, ±10% band.
    The blue channel runs high: cannon 1.157 (pose1) and 1.098 (fire); terrain 1.125 to 1.151. SwiftShader passes both.
    This is a new finding: find whether the real GPU's colour path (sRGB or dither, texture format, blending precision)
    differs from SwiftShader's, or the bands were tuned on one adapter. Do not widen the band.
- Not done: the owner's approval of the frames and making them Classic's default. Validate T-282 after that.

### 2026-11-14 orchestrator: committed; rows 4 and 7 split out

T-282's harness diff landed as `99afdf7` on 2026-11-14 with no Validation entry. The real-GPU goldens were blessed on the
owner's word (entry above). Classic on the RTX 3070 is still 7/10: row 9 is T-303's (fix `c41586f`), and rows 4 and 7
(blue channel high against the original, real GPU only) are filed as T-307, on which this task's third box now depends.
Validator started this session for boxes 1, 2 and 4 and for the commit; box 3 waits on T-303 and T-307.
