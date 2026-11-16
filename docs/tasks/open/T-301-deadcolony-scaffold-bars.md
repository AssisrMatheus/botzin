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

- **2026-11-16 owner (second owner review 2026-11-16 (`work/review-2026-11-16-second/review-result.json`, SwiftShader frames)):** "rocks-terrain is indeed failing" (22 failing cells at HEAD `efc0a66`, `work/review-2026-11-16-second/maps/deadcolony/score/rocks-terrain.txt`).
- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** "rocks-terrain: the lighting is incorrect on the structure" (the `chunkobars.dts` scaffold bars).

## Attempt log

### 2026-11-16 orchestrator: frame comparison at HEAD `efc0a66` (owner asked for it)

- Frames: port `work/review-2026-11-16-second/maps/deadcolony/rocks-terrain.png` (SwiftShader, 800x600 upscaled),
  original `work/t-229/deadcolony/frames/rocks-terrain.png`; crops `work/orch-2026-11-16/sheets/rt-crop.png`,
  `rt-zoom.png` (port left, original right, x3). Geometry, camera and bot match; only the bars differ.
- The original's bars are almost uniformly dark with a warm tint; the port's are neutral grey with bright sun-lit faces
  (top faces of the horizontal bars, one side of the vertical ones). Brightest bar pixels in three strips
  (`40x6+340+218`, `40x6+340+293`, `6x40+360+240`): port 135/135/128, 125/124/117, 94/93/86; original 72/62/49,
  64/58/43, 61/54/41. The 22 failing cells are all on the bars, neutral +13..+22 (B a little less).
- `HYPOTHESIS` (for the worker to prove or refute from the binary): the `chunkobars.dts` `TSStatic` gets the full sun in
  the port, while the original scales its sun by the colour sampled under the shape (the downward ray against
  interiors and terrain that T-284 ported for ambient Actors, `shape-light.ts`; the canyon floor's lightmap is dark and
  brown), which would give both the halved brightness and the warm tint. First check whether `TSStatic` takes the same
  path as `Actor` in the original (`bin:0x5fef40` callers) and which materials the port gives the bars.
