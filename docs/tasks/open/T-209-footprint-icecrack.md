# T-209: Footprint darkness on `icecrack`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit or parity test reproduces, from the original's decompiled code, the rule that sets a
  footprint decal's colour on the ground (the cause this task finds) for named inputs, each value cited to a binary
  address or script line; and (2) on the icecrack ledge the print core (darkest 7x7 mean over the area's median,
  `work/t-197/footprint.ts`) comes out within 0.05 of the original's 0.39, snow_rock stays within 0.05 of 0.32, and
  `tooling/frame-compare` scores the print region of the port's print shot against
  `work/t-185/original/frames/icecrack-real.png` at 95% or better (tolerance 24, shift 0, the T-197 HUD masks). The print
  region is fixed here, before the run: 64x48 centred on the original's visible print at about (447, 638)
  (`work/t-197/footprint.ts:85`), that is (415,614)-(479,662), scored by masking its complement
  (`above=0,0,1024,614`, `below=0,662,1024,106`, `left=0,614,415,48`, `right=479,614,545,48`). The orchestrator runs
  the suites.
- **Attempts:** 0/3
- **Depends on:** T-206 (the print's look is measured on that terrain), T-185

## Objective

Footprints on icecrack are as dark as the original's, from the original's rule, not tuned to the frame.

## Done when

- [ ] The cause of the fainter print on icecrack is found in code and cited (or shown to be T-206's terrain, with the
      numbers after T-206)
- [ ] Port updated with parity tests, if a rule changes
- [ ] The oracle's print measure and frame check pass; frames under `work/t-209/frames/`
- [ ] Suites pass (orchestrator)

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

## Attempt log
