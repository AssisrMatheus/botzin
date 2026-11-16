# T-301: deadcolony's scaffold bars (chunkobars.dts) look as in the original at rocks-terrain

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the band at deadcolony `rocks-terrain` (T-238: upper band +14..+21; T-287 left 17 failing cells)
  is shown to be the `chunkobars.dts` scaffold bars (`deadcolony.mis:405-428`), and their placement, material, lighting
  and fog follow the original's rules cited from the mission data and the binary, with tests where a rule is ported, and
  the band's cells pass the cell rule.
- **Attempts:** 0/3
- **Depends on:** T-287

## Objective

T-289 attempt 1 (2026-11-12): the `rocks-terrain` band is the scaffold bars, not the sky (sky pixels match there).

## Done when

- [ ] Cause cited
- [ ] Port and test
- [ ] Band cells pass

## Notes / evidence

- T-289's scan and notes: `work/t-289/`.

## Questions

- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** "rocks-terrain: the lighting is incorrect on the structure" (the `chunkobars.dts` scaffold bars).

## Attempt log
