# T-206: Near-terrain look on `iceland` as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a unit or parity test reproduces, from the original's decompiled terrain render code, the
  rule this task ports (the material blend of `snow`/`snow_rock`/`icecrack`, the detail level near the camera, or
  whatever the diagnosis cites) for named inputs, each value cited to a binary address; and (2) the terrain cells (below
  the horizon, above the bottom HUD bar; water and the wire wall excluded, other tasks score them) of all six
  `work/t-211/original/frames/{snow,snow_rock,icecrack}-{real,pink}.800.png` pass the cell rule
  (`docs/architecture/validation.md`, "Whole-scene frame comparisons use the cell rule", owner 2026-11-11) against port
  frames rendered from the same records; the region is fixed in the mask file before the run. If (2) passes with no
  port change, the gap was the old camera mismatch and the task closes with (2) alone. The orchestrator runs the
  suites.
- **Attempts:** 1/3
- **Depends on:** T-197 (frames, tool, diagnosis), T-211 (frames with an exact camera)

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

- **The frames' camera (T-206 attempt 1, for the orchestrator and the owner).** The near-terrain gap comes mostly from
  the capture setup, not from the port's terrain code. `work/t-197/capture.ts` freezes the port's camera at the `mid` `cam`
  records of `work/t-185/original/run/records.jsonl`, but `snow-pink.png` shows print 6, which was added after that record
  (wall 1794267342.50 against 1794267342.36). The frame is therefore later by at least 0.75 units of walk, and the exact
  camera cannot be recovered: the recording is gone and the print's screen position does not fit a straight walk. All
  three pink frames also read 22 km/h with the bot standing, where the port's frames read 36 km/h mid-stride. The files
  involved are outside T-206's write paths: `work/t-185/original/` (evidence) and `work/t-197/capture.ts` (the capture the
  oracle reuses). Which of these should happen? (a) A new original capture that reads the view matrix in the same frame
  that is saved. This launches Proton and needs your approval. (b) A capture-time fix, owned by T-197, that picks each
  frame's moment from evidence. (c) Re-scope the frame check to regions the camera offset does not reach.
  Details: `docs/research/second-map.md`, "Near terrain (T-206)".
- **Answer (owner, 2026-11-10):** (a). A Proton recapture with the camera read in the saved frame is filed as
  [T-210](../blocked/T-210-iceland-recapture-synced-camera.md), continued as
  [T-211](../done/T-211-original-single-frame-traces.md) (one apitrace frame per shot, windowed 800x600); T-206 is re-scored on its frames.

## Attempt log

### Attempt 1: 2026-11-10, re-analyst (Claude; a Codex start ran out of credits first)

- **Interrupted start:** a Codex worker began this attempt and stopped when its workspace ran out of credits. It
  changed no tracked file and wrote no entry. Its scratch in `work/t-206/` (`capture.ts`, `score.ts`, `base_probe.py`,
  `lod_probe.py`, `orientation_probe.py`, `frames/`) was checked and reused: `score.ts` builds the Oracle's masks from
  `work/t-197/attribute.py` `BOXES` and `HORIZON` correctly, and it reproduces its baseline scores.
- **Tried (diagnosis only, no code change):**
  1. A per-pixel render of the binary-derived base pass from the recorded camera (`work/t-206/model_render.py`): the
     T-103 reference, iceland's lumels and `detail1.jpg`.
  2. The binary's `emitTerrChunk` at `bin:0x620010`, read against stock; the T-105 LOD model on `iceland.ter`.
  3. Forcing a coarser level on the camera's chunk (`lod_variant.py`).
  4. The print records against the frames, and moving the reference camera along the walk (`cam_variant.py`).
- **Oracle:** FAIL. No change was made, so these are the baseline scores (`bun work/t-206/score.ts`; terrain region,
  tolerance 24, shift 0):
  - pink spots: `snow-pink` 51.98%, `snow_rock-pink` 54.04%, `icecrack-pink` 68.81%.
  - real spots: `snow-real` 50.44%, `snow_rock-real` 54.01%, `icecrack-real` 50.68%.
  - Five of the six port frames are T-197's (`work/t-197/port/`, 10:10, before 7d4aa46 and e7ef0c3). `snow-pink` was
    recaptured at 11:59.
- **Luma** (41 x 41 mean, port against original; T-197 did not record its window):
  - `snow-pink` (650, 580): 216.3 against 173.3 (target 180).
  - `snow_rock-pink` (600, 560): 124.3 against 112.5 (target 103).
  - T-205's water-region scores and `world_1` are unchanged, because no code changed.
- **Learned:**
  1. At the near points the port equals the binary-derived reference (216.3 against 214.6 at (650, 580); 213.6 against
     213.1 at (800, 620)), so the colour terms are not the cause.
  2. The LOD code is stock (constants at `bin:0x7232d0`, `0x722ea8`, `0x7252b0`, `0x73062c`). The chunks near the
     camera are level -1 with no morph. LOD is not the cause, so the stop condition for porting it wholesale does not
     apply.
  3. The original frame is later than the camera record, because print 6, added after the record, is drawn in it.
     With the camera 0.9 units further along the walk, the reference reproduces the original's lower crest and its
     near-ground luma (180.3, 185.0 and 196.4 against 173.3, 190.1 and 205.9). The cause therefore lies outside the
     write paths, in the capture's camera; see Questions.
     Details: `docs/research/second-map.md`, "Near terrain (T-206)".
- **Next:** once the camera is settled (see Questions), re-score. Only then check the remaining texture-sharpness
  difference (`HYPOTHESIS`: the blender's per-chunk texture level near the camera).

### Orchestrator close (2026-11-11): PASS by the cell rule, approved by the owner

- Re-scored on T-211's synced frames by T-215 (cell rule, `docs/architecture/validation.md`): terrain cells PASS on
  snow-real, snow-pink, icecrack-real and icecrack-pink; snow_rock-real and -pink fail one cell each (cell 98, +13.1 luma
  against 13), port snowflakes (`work/t-215/scores-v6r14/`, `work/t-215/review/snowrock-cell98.png`). Part (1) not needed: the earlier
  "brighter near the camera" gap was the T-185 frames' camera mismatch, not the terrain renderer.
- Owner review (2026-11-11, `tooling/review-board`, answers in `work/t-215/review/review-result.json`): "Terrain color is perfect." Close. What the owner sees missing on the ground (bot shadows, footprints) is
  filed as T-216 and T-219.
