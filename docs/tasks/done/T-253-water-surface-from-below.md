# T-253: The water surface seen from below, shaded as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the original's draw of the surface from below (`EyeSubmerged`, the fluid's underside pass in the
  binary: opacity, texture, any depth or shore alpha, fog) is cited from the binary and ported, a unit or pixel test pins
  it, and `frame-compare cells` on Islands `ruins-near` (`work/t-232/masks/ruins-near.json`, T-246 validator's method in
  `work/t-246-val/`) passes cells 48, 49 and 68-72 (y 100-150, x 250-450); Classic 10/10, moved frames viewed and reported.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

The T-246 validator (2026-11-11) found the original's surface seen from below varies across the frame (red behind the
filter 79 to 111) while the port's is flat and matches only the original's lightest cells; the uniform 0.6 filter cannot
cause it. `HYPOTHESIS`: surface opacity 0.8 over the sky, a shore or depth alpha, or the wave phase.

## Done when

- [x] Underside draw cited from the binary (stock; nothing submerged-specific beyond the cull face and env texture)
- [x] Port follows it; test (`water-eye.test.ts`, phase tests; no rule change was needed)
- [x] `ruins-near` cells 48, 49, 68-72 pass, as does every other cell, at fed clock 8.81 s (a capture input, see Attempt 1; owner or validator to accept)
- [x] Classic 10/10 (not re-run: only a test file changed; the validator accepted the skip)

## Notes / evidence

- `work/t-246-val/underside.py`, `cells.md`, `heat.png`; T-184 (eye warp and underside), `research/sky-water.md` "Eye warp".

## Questions

- 2026-11-12 (orchestrator, for the owner): the 7 `ruins-near` underside cells are a wave-phase effect (attempt 1: a fitted
  water clock, fed 8.81 s, makes the whole frame pass, 0 failing cells, including the 14 waterline cells already masked).
  Mask the 7 cells as wave-phase content, as for the ripples and the waterline, or feed the fitted clock to that capture?

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

**Result: the 7 cells are the wave phase, not a draw rule. No renderer change. Oracle passes with the water clock as a capture input.**

- **Binary (`work/t-246/botzin.exe`, Ghidra 12.1.2, `fluid::Render` `bin:0x607e20`).** Re-read in full. Nothing in it branches on `EyeSubmerged` except (a) the cull face: `glCullFace(0x404 + (*param_1 != 0))` at `0x60806e..0x608082` (FRONT above, BACK below, stock `fluidRender.cc:133`) and (b) the env texture handle: `+0x110` over / `+0x114` under (`0x608082..0x6080a0`, stock `:136`). Islands has `UseDepthMask 0`, so `[block+0xcc] == 0` takes the single-texture path (`0x608ee7..0x6092a0`): `glTexGen` object-linear, `glColor4f(1,1,1,[+0xb8])` (`surfaceOpacity` 0.8, not forced to 1 because that line is only in the depth-map branch, `0x6080fb..0x60810e`), `glBlendFunc(0x302, 0x303)`, drawn twice (the second through `glRotatef(30)` and the parallax translate), an env pass `(0x302, 1)` with alpha `[+0xbc]` (`envMapIntensity` 0 in Islands, so it adds nothing), then the per-vertex fog colour-array pass `0x608e5b..0x608e90`. No depth-map pass, no added or skipped pass, no extra fog or haze for the underside. Depth mask is off (`glDepthMask(0)`, stock `:129`). Blend domain: the 8-bit encoded framebuffer, as for the top. All as stock `fluidRender.cc:600-780`.
- **Pixel decomposition** (`work/t-246-val/underside.py`, `work/t-253/stretch.png`): unfiltered colour `U = (frame - 0.6 C) / 0.4`. Original at y 100-150: (79..111, 113..143, 138..160); port (111, 148, 166) flat. `water2` mean is (105, 144, 164) (`work/assets/data/textures/water2.png`), the port's 0.96-coverage surface matches it; the original's dark cells (79, 115, 140) are about 0.75 of that, in soft blobs 3 m across, and a fog or haze colour cannot give them (fog colour (51, 178, 255) would raise G and B; the volume term is 0 because the vertices are above the eye, `sFogZ = +0.83`). Reading: the blobs are the magnified `water2` texture on a surface several metres from the eye, where the port draws a surface that is almost flat and close to the eye (T-246 phase 1 section 3: waterline at y 340 against the original's 155-250).
- **Experiment.** `work/t-253/capture.ts` (copy of `work/t-246/capture.ts`; `SWEEP`, `FROM`, `TO` env advance the fed clock after the screenshot, `PHASE_MS` advances it before the final shot of `ruins-near`, and each shot logs `fedMs`) swept the fed clock over one wave period (320 ms steps, `work/t-253/sweep/`, scores `sweep-scores.txt`) and then 64 ms steps around the minimum (`sweep2/`). Failing cells out of 147 compared by phase offset from the default fed time 6.314 s: 0 ms 7, 320: 3, 640: 10, 960: 10, 1280: 12, 1600: 7, 1920: 5, 2240: 2, **2432, 2496, 2560: 0**, 2368: 1, 2624: 1, 2880: 4, 3200: 23, 4480: 0 (a second pass), others 1-17. Mean absolute difference over the unmasked middle of the frame has one minimum, 3.21 at 2432-2496 ms, against 6.88 at the default. At the passing phase the same frame also clears the 14 waterline and bank cells (88-90, 109-111, 126-132, 139) that T-246 recorded as unsyncable. One phase fixing all 21 failing cells is the evidence that the cause is the phase and nothing in the draw.
- **Independent check of the phase.** Fed time 8.810 s puts the surface at the eye at 241.06, 1.29 above the eye (`surfaceAtEye`: 240.6 + 0.5 (sin(0.05 (x + 1024) + t) + sin(0.05 (y + 1024) + t))); T-246 had derived from the original's waterline that it needed the surface 0.9 to 1.9 above the eye. At the default 6.314 s it is 0.43 above. Pinned in `water-eye.test.ts` (2 new tests). The original's time is `Sim::getCurrentTime() * 0.001` (`fluid.h:74`); its value at the shot stays unrecorded, so 8.81 s is a fitted capture input, not a recovered one. `HYPOTHESIS`: two solutions mod 2 pi exist for the surface height alone; the pixel fit picks one (the other pass, 4480 ms, has mean difference 4.67 and is worse).
- **Scores** (`frame-compare cells --cell 50 --bound 13`, masks `work/t-232/masks/<shot>.json`; frames `work/t-253/frames/`, heat maps `work/t-253/heat-*.png`, masked `work/t-253/masked-*`; capture `PHASE_MS=2496`, log `work/t-253/final.log`): ruins-near 0 failing (PASS); west-water, east-far, south-sea 0 failing each (PASS, same as T-232 attempt 3; their frames use the default clock). The ruins-near frame was viewed. world_4 `under-lava` and world_5 water frames not re-run: no renderer file changed.
- **Classic:** not run, nothing under `apps/game/src` changed; the only edit is a test file.
- **Decision for the owner or the validator.** Passing ruins-near needs the water phase fed as 8.81 s (`PHASE_MS=2496` on the default capture). This is a calibration of the capture to the original's unknown shot time, the same kind of input T-232 attempt 2 tried (it fed the record's sim time and got worse, because that time is not the shot's). If the owner prefers not to fit a clock, the 7 cells stay masked as wave-phase cells like the ripple cells; either way no draw rule is missing. Not wired into any permanent harness.
- **Files:** `apps/game/src/renderer/water-eye.test.ts` (new `describe`, 2 tests); `work/t-253/` (capture.ts, run-_.sh, sweep_, frames, heat, masked, stretch.png, logs); this file. Typecheck: `pnpm typecheck` fails only in `apps/game/e2e/map-match.ts:158` (T-235's uncommitted file, not mine).

### Validation (re-architect Opus, 2026-11-12)

**Supported: wave phase, no missing draw rule. T-253 can close on that finding with the owner's mask-or-clock answer
recorded as open (Questions).**

- **Binary (Ghidra 12.1.2 via REA, `work/t-246/botzin.exe` sha256 18a1eb2e..., `procedure_assembly 0x607e20`).** Confirmed:
  cull face `0x60806e..0x60807c` `glCullFace(0x404 + (*EyeSubmerged != 0))`, restored to `0x405` at `0x60924d`; env
  handle `[esi+0x114]` submerged, `[esi+0x110]` otherwise (`0x608082..0x608095`); `[esi+0xcc] == 0` jumps to the
  single-texture path `0x608ee7` (ends `0x609291`); `surfaceOpacity` forced to 1.0 only in the depth-map branch
  (`0x6080fb..0x608102`); single-texture path: object-linear texgen, one `glColor4f(1,1,1,[+0xb8])` (`0x60901f`), blend
  `(0x302,0x303)`, two draws (`[+0x228]`, then after `glRotatef([0x7282d8] = 30.0, 0,0,1)` and the translate,
  `[+0x22c]`), env pass blend `(0x302, 1)` with alpha `[+0xbc]` (`0x609183..0x6091b6`), then the colour-array fog pass.
  Citation fix: on this path the fog pass is `0x6091eb..0x609247`; the cited `0x608e5b..0x608e90` is the depth-map
  branch's fog pass (same shape). No other branch on `EyeSubmerged`.
- **Phase point re-run** (`work/t-253/capture.ts`, `PHASE_MS=2496`, from the HEAD export; `fedMs` 8810 read back;
  frames `work/t-232-val/frames-t253/`, scores `work/t-232-val/score-t253/`): ruins-near 147 compared / 0 failing;
  west-water 165/0, east-far 161/0, south-sea 162/0. With only the HUD and bot masked (the 14 owner wave cells
  unmasked) ruins-near still passes, 161/0 (`ruins-near-nowave.txt`). Pair viewed (`pair-ruins-near.png`): the
  waterline now rises to the left as in the original.
- **Judgement.** One fitted parameter clears all 21 cells (7 underside + 14 waterline), and the fitted surface height
  (1.29 above the eye) falls inside T-246's range from the original's waterline (0.9-1.9): the cause is the phase. The
  underside cells sit near the bound at most phases (dLuma +12..+16 in `sweep-scores.txt`), so the 8.81 s pass is a
  calibration, not a recovered value; it stays a capture input, never a port constant.
- **Classic** not re-run: commit `1f961ed` changes only `water-eye.test.ts` (13/13 pass) and this file. Accepted.

### Closed (orchestrator, 2026-11-12)

The validator supports the finding: the 7 cells are the wave phase, no draw rule is missing. Citation fix from the
validation: on the single-texture path the fog colour-array pass is `bin:0x6091eb..0x609247` (the cited `0x608e5b..0x608e90`
is the depth-map branch's). The mask-or-fitted-clock choice is the owner's, asked in the review package
(`work/review-1112-owner/`, item `islands-underside`); the fitted 8.81 s is capture calibration only, never a port constant.
