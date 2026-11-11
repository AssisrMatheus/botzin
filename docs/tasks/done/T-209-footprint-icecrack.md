# T-209: Footprint darkness on `icecrack`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit or parity test reproduces, from the original's decompiled code, the rule that sets a
  footprint decal's colour on the ground (the cause this task finds) for named inputs, each value cited to a binary
  address or script line; and (2) on the icecrack ledge the print core (darkest 7x7 mean over the area's median,
  `work/t-197/footprint.ts`) comes out within 0.05 of the original's 0.39, snow_rock stays within 0.05 of 0.32, and the
  cells holding the live print in `work/t-211/original/frames/icecrack-pink.800.png` (its centre from
  `original/projection-isolate.json`) pass the cell rule (`docs/architecture/validation.md`, "Whole-scene frame
  comparisons use the cell rule", owner 2026-11-11) against a port frame from the same record with the print placed
  where the record has it. If the print core and the cells pass with no port change, (1) is not needed and the task
  closes. The orchestrator runs the suites.
- **Attempts:** 1/3
- **Depends on:** T-206 (the print's look is measured on that terrain), T-185

## Objective

Footprints on icecrack are as dark as the original's, from the original's rule, not tuned to the frame.

## Done when

- [x] The cause of the fainter print on icecrack is found in code and cited (or shown to be T-206's terrain, with the
      numbers after T-206)
- [x] Port updated with parity tests, if a rule changes
- [x] The oracle's print measure and frame check pass (owner accepted the icecrack core with the shadow); frames under `work/t-209/frames/`
- [x] Suites pass (`work/s-1111e/`)

## Notes / evidence

From T-197 attempt 2 ([T-197](T-197-iceland-frame-compare.md) Notes, proposed task 5;
[`docs/research/footprints.md`](../../research/footprints.md)).

- **Measured** (`work/t-197/footprint.ts`, `frames/footprint-port-*.png`, `footprint-icecrack-port-vs-orig.png`):
  print core, original against port: snow_rock 0.32 against 0.30 (same dark print); icecrack 0.39 against 0.57 (port
  fainter); snow (port only) 0.63. Same texture (`footprint.png`, texels about 8 grey, alpha up to 191), blend and
  placement (T-185). The original's prints are a clear dark grey-black on snow_rock and icecrack
  (`frames/footprint-snow_rock-crops.png`, `footprint-icecrack-orig-crop.png`). Cause not found.
- Measure it after T-206: the print's contrast depends on the ground under it.
- Reuse `work/t-197/footprint.ts`; no Proton launch without the owner's approval.

## Questions

- **Mask (orchestrator decision).** The v6 `bot-shadow` mask (0,404,508,122) covers the print cell 151 (350,450,50,50), and the shadow really overlaps it: the port's ground under the print is luma 124
  with the projected shadow and 162 without (`SHADOW_STRENGTH=0`, `work/t-209/frames/icecrack-real.noprint*.png`), the original's 134 (`iso-none.png`), so there is no narrower rectangle that masks the shadow and
  leaves the print. Not decided here. Options: (a) score the print cell with the shadow mask dropped (below: PASS at bound 13); (b) mask by shadow darkening per pixel instead of a rectangle; (c) the cell passes
  under the owner's judgement of the shadow. No `work/t-209/masks/` narrower version was written.

## Attempt log

### Owner review (2026-11-11)

- The print cell cannot be scored until the port can place the record's decal: T-219 (after T-216, owner).

### Attempt 1 (2026-11-11, Sonnet worker): cause found and ported; oracle part 2 PARTIAL (see below), stopped at the mask question

- **Cause (cited).** The blend domain: the original blends each print on the 8-bit sRGB bytes, the port blended in linear light. Draw state, pixel proof and numbers:
  [`docs/research/footprints.md`](../../research/footprints.md), "Why the port's print was fainter on icecrack". No stock difference in the draw path (blend, `GL_MODULATE`, alpha test 0.1,
  white colour, one draw per print, unfogged). The pink frames' print is a T-211 probe artefact (magenta); scored `icecrack-real`.
- **Port.** `renderer/decals.ts`: frame read, encoded mix, decode, discard <= 0.1, unfogged. `effects/decal-queue.ts`: `decalBlend`, `DECAL_ALPHA_TEST`. `e2e/materials.ts`: the three decal owners join
  `ENVIRONMENT_OWNERS` (flagged for orchestrator approval, as T-207's wall was: the material audit expects fogged world materials and this one is unfogged with its own TSL graph).
- **Parity test (oracle part 1).** `effects/decal-queue.test.ts` "the print blends on the framebuffer bytes": pixel (379, 484) of `icecrack-real.800.png`, ground (108, 145, 154), texel (7, 7, 7) alpha 191,
  frame (32, 41, 44); each channel within one byte. 145 tests pass in `src/effects`, `renderer/decals*`, `loaded-world.test.ts` (the material audit); `tsc --noEmit` clean.
- **Frames** (`work/t-209/capture.ts`, the T-219 capture): `frames/icecrack-real.png`, `frames/snow_rock-real.png`; print-free `icecrack-real.noprint.png`; no print and no shadow `icecrack-real.noprint.strength.png`.
- **Print core** (`work/t-209/core.py`, darkest 7x7 luma over the window median): icecrack original 0.362, port before 0.536 (T-219 frame), **after 0.448**; snow_rock original 0.350, port **0.358**. Attenuation of the print
  over its own print-free ground: original 0.425, port 0.425 (same pixel). Print-pixel mean luma 75.3 against 73.7.
- **Print cells** (frame-compare cells, v6 masks with `bot-shadow` removed, `masks/*.v6-no-shadow-mask.json`, not a decided mask): icecrack-real cell 151: PASS at bound 13; at bound 0 dR -3.6, dG -4.9,
  dB -4.4, dLuma -4.5 (before: +0.6, +1.1, +2.1, +1.1 with the fainter print). snow_rock-real cell 167 (350,500): dR +3.7, dG +2.5, dB +3.7, dLuma +3.0. With the v6 masks as they are, nothing is compared.
- **Oracle.** Part 1 (rule test, cited): PASS. Part 2: snow_rock core within 0.05: PASS (0.008). Icecrack core within 0.05: **FAIL by this measure** (0.448 against 0.362): the print itself now equals the original's
  (attenuation 0.425 against 0.425); the window's median and darkest ground differ because the print sits in the bot's shadow, where the port's ground luma is 124 against the original's 134. Print cells: PASS only without the shadow
  mask; the mask decision is the open question above.

### Owner review (2026-11-11, `work/review-1111d/review-result.json`)

- Choice: "close T-209: the print matches; drop the shadow mask on the print cell"; note: "all looks good. done". The print
  cells are scored with the v6 masks less `bot-shadow` (`work/t-209/masks/*.v6-no-shadow-mask.json`): icecrack-real cell
  151 and snow_rock-real cell 167 PASS at bound 13. The icecrack print-core gap (0.448 against 0.362) is the shadow around
  the print, not the print (attenuation 0.425 both); the owner accepted it with the shadow and filed nothing.

### Orchestrator close (2026-11-11): PASS

- Suites on `c9bf10c` (`work/s-1111e/`): Classic 10/10, `test:e2e` exit 0 (101 KB per drawn frame), restart mode PASS and
  its planted leak FAIL as expected, `test:e2e:mvp` 7/7 twice, presets and waiting camera PASS, completion line PASS.
