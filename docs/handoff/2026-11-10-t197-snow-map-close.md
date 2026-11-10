# T-197 snow-map frame compare, 2026-11-10: oracle fails, stopped for the owner

This session resumed T-197 from [`2026-11-09-orchestrator-t181-t200.md`](2026-11-09-orchestrator-t181-t200.md). One
`re-analyst` worker (Opus, high) ran 09:50 to 10:35. The oracle **fails**. Five gaps need new tasks, so the session
stopped early for the owner to file them, as the brief requires. T-197, T-185 and T-189 stay open.

## What landed

| Item                    | Result                                                                                                                                        | Commit                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `tooling/frame-compare` | Rust CLI for the 95% look rule: masks, keys, specks, shift, diff PNG, `region` readout. Orchestrator re-ran its 6 tests, clippy and fmt: pass | `3bc591b`                   |
| T-197 attempt 2         | Scores, diagnosis and five proposed tasks in the T-197 Notes; comparison section in `docs/research/second-map.md`; T-185 Notes evidence       | docs commit after this note |

No code under `apps/` or `packages/` changed, so the suites were not run.

## Scores (within 24 per channel, no shift, HUD rectangles masked; 95% passes)

| Spot      | real   | pink   |
| --------- | ------ | ------ |
| snow      | 66.92% | 67.06% |
| snow_rock | 65.13% | 65.49% |
| icecrack  | 60.17% | 72.32% |

The orchestrator viewed `work/t-197/frames/{snow,icecrack}-real-side.png` (port | original | diff). The masks cover
the HUD only: the chat panel stays in the comparison because the prints lie under it. Sky and mountains score 96–100%.
The misses are the near terrain and the water, as the worker reported.

## Open (owner to file; full text in T-197 Notes, "Proposed tasks")

1. **Near terrain on iceland** (13–30% of the compared pixels): the port is about 20 luma brighter near the camera.
   The original's near crest sits about 0.4 lower than the heightfield (`HYPOTHESIS`: the terrain's level of detail
   near the camera).
2. **Water glint** (filed as T-205) on icecrack (9–13%): the port draws a sun glint the original does not (`water.ts:220-222`).
3. **Mission-area wire wall** (`wire.png`; about 4% on snow_rock): the port does not draw it yet, and which code draws
   it in the original is still unknown.
4. **T-200 follow-up, measured darker:** the trajectory aid lowers the frame alpha to 0.749 and darkens 790 px by 16
   luma on average (max 29). The cannon and blimp smoke trails leave alpha at 1. Explosion smoke uses the same blend but
   was never in frame. Fix: keep the destination alpha in `trajectory-aid.ts`, `particle-layer.ts` and `smoke-trail.ts`.
   This needs a viewed re-bless of the Classic goldens.
5. **Footprint on icecrack** is fainter: print darkness 0.57 against the original's 0.39. snow_rock matches (0.30
   against 0.32).

- **T-185:** 2/3, unchanged; the look evidence is recorded in its Notes, not as a new attempt. The `prev`-pose
  `HYPOTHESIS` (a 4 mm offset) is below one pixel, so these frames can't confirm or refute it.
- **"nd" label:** scenery, not the HUD. It is the end of "Green Land" on the `outdoorflash` billboard at
  -117.649 -150.242 110, just past the left edge. The original draws the same shape, so nothing to fix.
- **T-189:** waits on T-197.

## Lessons

- The worker's first notification arrived only at the end; the 5-minute status loop was enough to follow it.
- Two `bun run dev` servers from 07:10 (ports 38975, 36753; not this session's) were still up; killed with an anchored
  pattern.

## Next three

1. File gap tasks 1–5. Item 1 decides whether T-197 can pass at all; items 2 and 3 are smaller.
2. Re-run T-197 with `frame-compare` after those land (Attempts 1/3).
3. Then close T-185 (look item and suites) and T-189.
