# T-217: Sky near the sun on `iceland`, Classic

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) what makes the original's sky white near the sun is cited (sky box faces, the sun's flare or
  glow, fog or haze band, a blend; address, script or asset), ported with a unit or parity test of named inputs, and
  (2) the sky cells around the sun in T-211's six iceland frames pass the cell rule (`docs/architecture/validation.md`)
  with the T-215 v6 masks (wire-wall lines excluded, mask fixed before the run). The orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-215

## Objective

The sky near the sun looks like the original's.

## Notes / evidence

- T-215 (`work/t-215/scores-v6r14/`, `work/t-215/review/sun-glow.png`): the original's sky turns white near the sun and
  horizon right of centre; the port's stays pink. Sun values match the record (azimuth 20, elevation 15, colour
  0.8 0.8 0.9, ambient 0.4). Related: T-199 (sun flare), T-200 (haze band).
- Owner review (2026-11-11): "I agree, the sun is not exactly the same." Owner also reads cells 42-43 as the wire wall
  being muted (T-207); separate the two in the diagnosis.

## Done when

- [x] Cause cited (the flare's `GL_SRC_ALPHA, GL_ONE` add on the original's encoded bytes, `bin:0x50068a`), ported with a parity test
- [x] Iceland sun cells 42 and 43 pass in all six frames (T-215 v6 masks); Islands `west-water` cell 27 passes
- [x] Opus validator re-runs the oracle (PASS, 2026-11-12)

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

**Cause: the blend domain, not a missing glow.** Neither the sky box, the fog nor a second flare layer is missing. The sun's lens flare
(`fxSunLight`, the corona bitmap, blend mode 0) is already drawn, but the port added it in linear light; the original adds it to the encoded bytes.

- Evidence. `fxSunLight::renderObject` is `bin:0x5004e0`; its blend switch's mode 0 reads `push 1; push 0x302; call [0x901d90]` at `bin:0x50068a..0x500691`
  (`objdump -d` of `work/t-183/botzin.patch.exe`), i.e. `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (stock `fxSunLight.cc:1785`; `glColor3f` colour, a 3-channel texture, so the source alpha is 1);
  the mission's `BlendMode 0` (`iceland.mis:431`, `Islands.mis:~795`). The back buffer is 8 bits per channel without alpha (`CreatePixelFormat` `bin:0x5c9f30`, T-200), holding sRGB-encoded bytes (T-207, T-209, T-245), so the
  result is `min(255, dst + texel * colour)` on bytes. The corona's centre byte is 201 (`work/assets/data/lighting/corona.png`), times the flare colour (brightness 0.1..0.8).
- Quantified before the fix (`work/t-217/iceland-off/snow-real.png`, the old linear add, against `work/t-217/iceland/snow-real.png`, the byte add, both this tree): at (520, 110) the sky is G 227 and the flare's term 21 bytes;
  the linear add gives 228 (it moves a pale sky by about one byte, since 21 bytes weigh 0.007 in linear light), the byte add 248; at (530, 120) 232 against 255; the original has 239 and 254. A pink sky (R 254, G 227, B 247) reaches white only by the byte add.
- The pink on iceland (cells 42, 43, dG -13 to -18) and the pale halo on Islands `west-water` (cell 27, dB -13.4) are this one cause. The owner's wire-wall reading of cells 42-43 (T-207) is separate and unaffected: the wall's cells are 24, 25, 41 on `snow_rock-real`, unchanged.

**Change** (`apps/game/src`): `renderer/sun-flare.ts` reads the frame (`viewportSharedTexture`, the precedent of `mission-area-wall.ts` and `decals.ts`), adds `texel * colour * alpha` to the encoded frame, clamps at 1, decodes, writes with `NoBlending` and the frame's alpha (T-199 kept);
`renderer/sun-flare-params.ts` (new) lever group `sunFlare.encodedBlend` (default on, cite `bin:0x50068a`; off = the old linear add), bound in `debug/levers.ts` (8 lines); `renderer/sun-flare-blend.ts` (pure rule) and `sun-flare-blend.test.ts` (new);
`sun-flare.test.ts` (T-199's blend-factor assertions now say `NoBlending` and the alpha kept). Allocation-free: the node graph is built once, per frame only `encodedBlend.value` is written. `docs/research/sky-water.md` gets one bullet.
Not used: the exact additive accumulation of ADR 0022 (`effects/additive-pass.ts`), which gives the same sum but needs the pipeline and `match-engine.ts` wiring; the frame read is local to the flare.

**Test.** `sun-flare-blend.test.ts`: four pixels of the port's frames (G channel; sky and flare term solved from the on and off captures): byte add within 1.5 of the encoded frame, linear within 1.5 of the lever-off frame, 5 or more bytes apart; clamp at 255, alpha scale.
The parity against the original is the cell rule below (the flare colour at the original's capture time is not recorded, so a single-pixel pin to the original would pin an unknown brightness).

**Frames** (`work/t-217/iceland/`, chat hidden as `port-nochat`, capture `work/t-217/iceland-capture.ts`; `frame-compare cells --cell 50 --bound 13 --specks 25 --speck-radius 14 --grow 4` with `work/t-215/masks/<shot>.v6.json`; scores `work/t-217/score/`). Viewed: `snow-real-sun.png` (port beside original: the white halo now matches).

| frame          | cells 42 and 43 before (T-245 tree) | after | failing cells after (not the sun)                                      |
| -------------- | ----------------------------------- | ----- | ---------------------------------------------------------------------- |
| snow-real      | 42 (dG -13.4)                       | pass  | none: PASS                                                             |
| snow-pink      | 42, 43 (dG -18, -15.6)              | pass  | 57 (blimp, `snow-pink-c57.png`, as before)                             |
| snow_rock-real | 42, 43 (dG -14.7, -14.1)            | pass  | 24, 25, 41 (blimp and wire wall, as before)                            |
| snow_rock-pink | 42, 43                              | pass  | none: PASS                                                             |
| icecrack-real  | 42, 43 (dG -16, -14.5)              | pass  | 95, 116, 127 (as before)                                               |
| icecrack-pink  | 42, 43                              | pass  | 20 (a snowflake in the port only, `ice-pink-c20.png`), 155 (as before) |

Failing cells per frame T-245 to now: 1 to 0, 3 to 1, 5 to 3, 2 to 0, 5 to 3, 5 to 2. Islands `west-water` (`work/t-217/islands/`, `frame-compare cells --cell 50 --bound 13 --masks work/t-232/masks/west-water.json`, original `work/t-229/Islands/frames/west-water.png`):
cell 27 dB -13.4 to pass (viewed, `ww27.png`). A new cell 264 (600, 600, +14) fails; it is not mine: the capture with the lever off is identical below y 300 (0 pixels differ over 3), and the ground is lighter than the T-245 frame
(78 against 69 in R) because the tree moved since (other workers' lighting commits); the grass looks the same in `ww264.png`. For the orchestrator.

**Classic** (`bun run e2e/classic.ts`, `work/t-217/classic.log`): 9/10, row 3 PASS this time. Row 1 FAIL at 2 LSB is **T-245's, not moved by this change**: shot 120558 differ, 11037 by 2, rows 167-264 and tick0 144030 differ, 14180 by 2, rows 235-329, the same numbers as T-245's
(`work/t-217/row1-analysis.txt`, `work/t-245/row1-analysis.txt`). World_1's flare is out of both frames. Not re-blessed.

**Open, outside this task (`HYPOTHESIS`).** The port's flare term is about 1.6 times the original's at the iceland pixels sampled (original G 239, 234, 234, 240 against the port's 248, 241, 236, 246 at the four test pixels; the sky is equal outside the flare's reach).
The flare's brightness animates 0.1..0.8 over `BrightnessTime` 10 s (`scene-objects.md`), and the original's phase at the capture is not recorded, so the port's clock phase probably differs; the cell rule is within the bound everywhere. A later task can read `mAnimationColour` at the original's draw (`bin:0x5004e0`, `glColor3f`).
Lint, prettier, `tsc` clean on my files; `bun test src/debug src/renderer/sun src/renderer/sky src/renderer/effects.test.ts` 46 pass.

**Result:** READY FOR VALIDATION (Opus re-run of the oracle).

### Validation (re-architect Opus, 2026-11-12)

- **Citation: PASS.** `objdump` of `work/t-183/botzin.patch.exe`: `fxSunLight::renderObject` starts at `0x5004e0`; the switch at `0x500660` on `[ebp+0x2b0]`
  sends mode 0 to `push 1; push 0x302; call [0x901d90]` at `0x50068a..0x500691` (`GL_SRC_ALPHA, GL_ONE`), mode 1 to `0x5007b0` (`0x303`), mode 2 to `0x5007a7`
  (`1, 1`), other values print `0x72eb54` and fall into mode 0.
- **Test: PASS** (`sun-flare-blend.test.ts`, `sun-flare.test.ts`). Its rows are the port's own frames (self-consistency of the byte add); the parity with the
  original rests on the cell scores below, which is the stated oracle.
- **Cells: PASS.** Fresh HEAD capture (`work/t-classic-val/iceland/`, copy of `work/t-217/iceland-capture.ts`), T-215 v6 masks: cells 42 and 43 pass in all six
  frames; failing cells snow-real 0, snow-pink 1 (57, blimp), snow_rock-real 3 (24, 25, 41), snow_rock-pink 0, icecrack-real 3 (19, 20 snowflakes, 127),
  icecrack-pink 2 (116, 155). Sun pixels (520,110), (540,100), (500,120), (600,110) equal T-217's frames within 1 LSB; HEAD vs T-217 frames differ only on
  snowflakes (`score/iceland-head-vs-t217.png`, viewed). Islands west-water: 0 failing (cell 27 and the cell 264 the worker flagged both pass).
- Row 1 not moved by this commit (`802e1b0 -> 6a373eb^`: 0 pixels). **Verdict: PASS.** Open `HYPOTHESIS` (flare term about 1.6 times the original's, the
  animation phase) stands as the worker wrote it.
