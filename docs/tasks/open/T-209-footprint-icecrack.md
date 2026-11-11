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

### Owner review (2026-11-11)

- The print cell cannot be scored until the port can place the record's decal: T-219 (after T-216, owner).
