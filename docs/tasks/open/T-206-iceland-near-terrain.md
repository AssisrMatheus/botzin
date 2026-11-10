# T-206: Near-terrain look on `iceland` as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit or parity test reproduces, from the original's decompiled terrain render code, the
  rule this task ports (the material blend of `snow`/`snow_rock`/`icecrack`, the detail level near the camera, or
  whatever the diagnosis cites) for named inputs, each value cited to a binary address; and (2) `tooling/frame-compare`
  scores the terrain region of the port frame against `work/t-185/original/frames/{snow,snow_rock,icecrack}-pink.png`
  at 95% or better on each (tolerance 24, shift 0, the T-197 HUD masks). The terrain region is fixed here, before the
  run: rows from the T-197 horizon (snow-pink 340, snow_rock-pink 320, icecrack-pink 330) down to 675 (the bottom bar),
  full width, with the T-197 attribution boxes (`work/t-197/attribute.py` `BOXES`: bot, blimp, water, wire wall, items)
  masked because other tasks score them. Mask the complement as rectangles: `above=0,0,1024,<horizon>`. The speck mask
  is reported apart, never as the score. The `-real` spots are scored and reported too. The orchestrator runs the
  suites.
- **Attempts:** 0/3
- **Depends on:** T-197 (frames, tool, diagnosis)

## Objective

The ground near the camera on `iceland` has the original's brightness and shape, ported from the binary, not tuned to
the frame.

## Done when

- [ ] The cause of the near-terrain difference is found in the original's code (address, constant), checked against
      stock `terrRender.cc` / `blender.cc` (`vendor/Torque-Marble-Blast-Gold/engine/`, `vendor/tge14/$HWNDPARENT/engine/`)
- [ ] Port updated with parity tests of the ported terms
- [ ] The oracle's frame check passes on the three pink spots; port, original and diff frames under `work/t-206/frames/`
- [ ] `world_1` terrain unchanged, or a changed Classic golden shown to the owner with the reason (orchestrator)
- [ ] Suites pass (orchestrator)

## Notes / evidence

All from T-197 attempt 2 ([T-197](T-197-iceland-frame-compare.md) Notes, proposed task 1;
[`docs/research/second-map.md`](../../research/second-map.md), "Frame comparison (T-197)").

- **Size.** Terrain is 12.9-30.0% of the compared pixels failing on every spot (`work/t-197/frames/attribution.txt`):
  snow-real 30.0, snow-pink 25.4, snow_rock-real 25.9, snow_rock-pink 25.8, icecrack-real 17.7, icecrack-pink 12.9.
- **Brightness.** The port is brighter near the camera: snow-pink ground (650,580) luma 204 against 180; snow_rock slope
  (600,560) 123 against 103; ice cliffs +8. Sky and mountains pass (grid cells 96-100%).
- **Not only sharpness.** Blurring both frames (Gaussian 2 and 4 px) lifts the terrain band only from 46% to 52-56%.
- **Shape.** In `snow-pink` the near crest on the grid line y = -280 sits at row about 548 in the original and 505-520
  in the port. The port's mesh follows the heightfield (`iceland.ter` at y = -280: x 56 75.12, x 64 74.78, x 72 72.66)
  and the bot stands where the original's does, so the original draws that crest about 0.4 lower. `HYPOTHESIS`: the
  terrain renderer's level of detail or morph near the camera (`terrRender.cc`), not read in the binary yet.
- **Where to start.** world_1's near ground passed at +-10% (T-103), so start from what iceland adds over world_1: the
  material blend of `snow`/`snow_rock`/`icecrack`, and the terrain detail level near the camera (`terrRender.cc`, read
  in the binary before porting). The fog volume `I:35` is T-204's.
- **Stop condition.** If the diagnosis says the original's terrain LOD or morph must be ported wholesale, stop and
  report it with the evidence: that needs an ADR and the owner's decision first. T-112 (terrain chunk LOD) is related.
- Reuse `work/t-197/capture.ts` and `compare.ts`; no Proton launch without the owner's approval.

## Questions

## Attempt log
