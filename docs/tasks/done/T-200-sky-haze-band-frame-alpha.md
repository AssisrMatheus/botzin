# T-200: Sky haze band too dark (frame alpha below 1 over the fog bans)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the haze band over the mountains matches the original's brightness on both maps at 95%
  (frames beside `work/t-185/original/frames/snow-real.png` on iceland and a world_1 capture of the original under
  `work/*/`, viewed), the frame's alpha handling follows the original's opaque framebuffer (cited), world_1's Classic
  rows are re-blessed only for this cause with the frames viewed, and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7
  twice and the completion line pass (orchestrator runs the suites and owns any re-bless).
- **Attempts:** 1/3
- **Depends on:** T-199

## Objective

The sky's haze band draws as bright as the original's: the frame's alpha no longer darkens it through the premultiplied
canvas.

## Done when

- [x] Cause cited (port `sky.ts` fog bans, canvas alpha mode; the original's framebuffer)
- [x] Fixed on both maps; frames viewed beside the original's
- [x] Suites pass (orchestrator)

## Notes / evidence

- Found by T-199 (2026-11-09): the sky's fog bans (`sky.ts:161-163`) leave the frame's alpha below 1 over the hazy
  mountains, and the canvas is drawn premultiplied (`WebGPUBackend.js:354`), so that band reads darker than the
  original's (172 against 196 at the same spot) on both maps. The fix (fog bans or an opaque canvas) changes world_1's
  look, so it needs its own task and a viewed re-bless. `docs/research/scene-objects.md` "Frame alpha (T-199)".

## Questions

## Attempt log

### Attempt 1 (2026-11-09, re-analyst)

- **The original's framebuffer.** `CreatePixelFormat` is `bin:0x5c9f30` (objdump of `work/unpacked/botzin.patch.exe`),
  equal to stock `vendor/tge14/$HWNDPARENT/engine/platformWin32/winWindow.cc:936`: `nSize 0x28`, `nVersion 1`, `dwFlags
0x25` (`0x27` with stereo), and the byte at descriptor offset `0x10` (`cAlphaBits`) written 0, "no alpha buffer". The
  back buffer has no alpha, so no blend in the original changes one.
- **Cause (not the canvas).** First tried an opaque canvas (`alpha: false` in `webgpu.ts`, so `alphaMode: 'opaque'`,
  three r186 `WebGPUBackend.js:354`): the band got darker, not lighter (iceland (960, 300) 171 to 167); white page and
  normal page then gave equal frames, so the canvas no longer mattered. Reverted. The darkening is inside three:
  `renderOutput` clamps the alpha, unpremultiplies, encodes and premultiplies (r186 `nodes/display/RenderOutputNode.js`,
  `setup`), so a frame alpha `A` below 1 gives `encode(c / A) * A`. Probe (temporary edits to `sky.ts`, reverted; white
  or black box, ban alpha 0.5 or 0.25; `work/t-200/frames/world_1-probe2.png`): white/0.5 199, black/0.5 131, white/0.25
  218, black/0.25 100; the formula gives 199, 131, 218, 100; a plain blend 233, 154, 244, 112. The bans' stock alpha
  term (`SrcAlpha, OneMinusSrcAlpha`, `blendSrcAlpha` unset) leaves `A = 1 - a + a^2`.
- **Fix.** `apps/game/src/renderer/sky.ts`: the bans keep the destination alpha (`blendSrcAlpha Zero`, `blendDstAlpha
One`); colour factors, fog colour, geometry and order unchanged. New `apps/game/src/renderer/sky.test.ts` (blend
  factors, depth state). No canvas or pipeline change.
- **Frames** (`work/t-200/capture.ts`, cameras of the original captures; 5x5 means, before -> after, original):
  iceland at the `snow-real.png` camera: (960, 300) 171 -> 196, 195; (1000, 330) 183 -> 206, 205; (60, 320) 169 -> 193,
  190; (250, 300) 157 -> 177, 177; sky (512, 120) 247 unchanged, 245. world_1 at the `work/t-087/original/sky-water.png`
  camera (reused; T-087's README): (250, 320) 206 -> 215, 214; full-fog spots (900, 330), (620, 340) 209 unchanged, 211
  and 210; sky (700, 120), (400, 100) unchanged. Viewed: `iceland-band-before-after-original.png`,
  `world_1-band-before-after-original.png` (before, after, original). Still different on iceland, not this task: the
  original's wide glow round the low sun ((700, 320) 187 against 221). The iceland after frames show snow from T-196's
  uncommitted precipitation work in the shared tree; the band spots sit between flakes.
- **Classic** (`bun run e2e/classic.ts`, `work/t-200/classic.txt`): 8/10. Row 1 FAIL (shot: 168 736 pixels differ, max 64;
  tick0: 199 039, max 64). The whole change is this fix: readbacks of the tree with the two blend lines removed equal the
  golden (max 0, both views), and with them differ as above (`work/t-091/t200-nofix-*`, `t200-fix-*`). Changed rows of
  the frame: shot y 90-283, tick0 y 159-358, the sky's haze band only (`work/t-200/frames/classic-row1-{shot,tick0}-before-after.png`,
  `-diffmask.png`; viewed). Row 9 FAIL was a harness error (`window.botzin` undefined); alone it PASSes
  (`work/t-200/classic-row9.txt`). Rows 2-8 and 10 PASS. Not re-blessed.
- **Checks.** `bun test src/renderer` 288 pass 0 fail (`work/t-200/test-renderer.txt`); game lint and typecheck exit 0;
  Prettier clean.
- **Left for a follow-up (`HYPOTHESIS`):** other custom blends without alpha factors (`smoke-trail.ts`,
  `trajectory-aid.ts`, `effects/particle-layer.ts`) may darken the same way where they draw; one alpha write of 1 before
  `renderOutput` would cover them all (`docs/research/scene-objects.md`, "Frame alpha").
- **Result:** READY FOR REVIEW (re-bless pending): Classic row 1 golden, both views.

- **Orchestrator re-bless (2026-11-09):** Classic row 1 (`work/t-091/classic-golden-{shot,tick0}`) re-blessed with
  `e2e/classic.ts --bless --rows 1` after viewing `work/t-200/frames/classic-row1-tick0-before-after.png`,
  `-diffmask.png` and `world_1-band-before-after-original.png`. Reason: the fog bans no longer lower the frame alpha
  (the original's back buffer has no alpha, `bin:0x5c9f30`, `cAlphaBits = 0`), so the haze band brightens toward the
  original's (world_1 (250,320) 206 to 215, original 214; iceland (960,300) 171 to 196, original 195). The diff is
  confined to the sky band (shot y 90-283, tick0 y 159-358). Old goldens kept in `work/t-200/golden-backup/`.

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109o/`): Classic 10/10 (row 1 re-blessed for T-200 as recorded), e2e exit 0, MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, completion line exit 0. Done.
