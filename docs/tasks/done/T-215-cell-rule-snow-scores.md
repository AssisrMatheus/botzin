# T-215: Score the snow-map spots by the cell rule on T-211's frames

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `tooling/frame-compare` has a `cells` command that implements the cell rule
  (`docs/architecture/validation.md`, "Whole-scene frame comparisons use the cell rule", owner 2026-11-11) with unit
  tests of the rule on synthetic images (cell size, the half-unmasked threshold, the 13/255 bound on R, G, B and luma,
  masks applied to both frames, a region limited to named cells), its lint, typecheck and test gates pass, and
  `tooling/index.md` documents it; and (2) all 12 T-211 shots have a port frame rendered at 800x600 from their
  `work/t-211/original/records/<shot>.json`, a mask file fixed before scoring, and a `cells` score per region the
  tasks T-197, T-205, T-206, T-207 and T-209 name, all under `work/t-215/`, with a summary table in this task.
- **Attempts:** 1/3
- **Depends on:** T-211 (frames and records)

## Objective

One score per task region under the owner's cell rule, so each snow-map gap task can close or keep only the gaps that
are real.

## Done when

- [ ] `frame-compare cells` with tests, gates green, `tooling/index.md` entry
- [ ] 12 port frames, 12 mask files, the scores, `work/t-215/summary.md`
- [ ] Summary table in the attempt log: per shot and region, compared cells, failing cells, worst cell and its deltas

## Notes / evidence

- Owner decision (2026-11-11): the earlier 60-80% per-pixel scores compared frames whose camera was not read at the
  frame's own stop (T-185 frames up to 0.9 units off, T-210 frames failed their sync check), with only the HUD masked.
- Regions: T-197 whole frame on the six iceland spots; T-205 water on `icecrack-{real,pink}`; T-206 terrain on the six
  spots (below the horizon, above the bottom HUD bar, water and wire wall excluded); T-207 wall on `snow_rock-*` and the
  six `wall-*` shots; T-209 the cells holding the live print on `icecrack-pink` (centre in
  `work/t-211/original/projection-isolate.json`).
- Port capture: `work/t-211/capture.ts` already renders `snow-pink` from its record; its `MISSING` list (sun, bot yaw,
  weather, threads, decals, wind, chat) is mostly covered by the masks.

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Claude Sonnet 5.5)

- **Part 1, the tool (commit `7496c88`, `feat(frame-compare): add the cells command for the cell rule`).** `frame-compare cells` in
  `tooling/frame-compare/src/{lib,main}.rs` implements the rule: 50 px cells (row-major index, edge cells clipped), masks
  (`--mask`, `--masks <json>`, speck mask of either frame) applied to both frames, a cell compared at >= `--min-unmasked` unmasked pixels,
  mean R, G, B and luma (0.299/0.587/0.114) within `--bound` (inclusive), regions by cell centre, a region with nothing compared FAILs,
  `--heat` writes port | original | verdicts. Six unit tests (grid and bound, the mean not the pixel, masks on both frames, half-unmasked threshold,
  regions by centre, specks/errors/overlay), native and wasm; `lint`, `typecheck`, `test` and `cargo fmt --check` pass; `tooling/index.md` documents it.
- **Part 2, port frames.** `work/t-215/capture.ts` (copy of T-211's) renders the 12 shots at 800x600 from the records, camera frozen at each view
  matrix; the dev server on its own port and the browser (agent-browser, muted) were stopped, nothing is left running. No port code was changed. The sim and
  snapshot wasm in `dist/` are newer than every Rust source under `packages/`. No debug option hides the port HUD, so the masks cover it; the capture hides only the chat
  box (DOM style, capture script). No dev command places a decal, so the pink frames have no print in the port. The record's sun (azimuth 20,
  elevation 15, color 0.8 0.8 0.9, ambient 0.4) equals the port's `iceland` sun (`map-environment.test.ts`), so the sun needs no command.
- **Part 3, masks** (`work/t-215/masks/<shot>.v5.json`, written by `make_masks.py` before each scoring run): HUD rectangles (T-197's list / 1.28), the bot
  box projected from the record (camera-aligned, depth +-0.3, height 2.15, padded 8 px), the bot's cast shadow (sun az 20, el 15), the blimps read off the
  frames, plus speck luma 40, radius 4, grow 2. Five versions were scored and are all kept (`summary.md`, "Mask versions"): v1 had a chat rectangle that hid
  the print cell and failing cells, v2 hid the chat at capture, v3 added the shadow the first list named but did not cover, v4 and v5 widened two blimp
  rectangles that missed the port blimp's hull. Each change fixed a mask that missed what its name says; none was chosen by looking at a score.
- **Part 4, scores** (`work/t-215/scores-v5/`, heat images beside the text, `work/t-215/summary.md` with one cause per failing cell). `r14` = speck radius 14,
  `v2` = the shadow unmasked; entries compared/failing.

| Shot           | Task | Region     | Compared | Failing | Verdict                 | Worst cell (port - original)                           |
| -------------- | ---- | ---------- | -------- | ------- | ----------------------- | ------------------------------------------------------ |
| icecrack-pink  | t197 | frame      | 87       | 7       | FAIL                    | cell 19 (150,50) dR +14.0 dG +26.8 dB +11.4 dL +21.2   |
| icecrack-pink  | t205 | water      | 17       | 3       | FAIL                    | cell 154 (500,450) dR -21.0 dG -18.2 dB -16.4 dL -18.8 |
| icecrack-pink  | t205 | ledge-left | 12       | 0       | PASS                    | -                                                      |
| icecrack-pink  | t206 | terrain    | 18       | 0       | PASS                    | -                                                      |
| icecrack-pink  | t209 | print      | 0        | 0       | FAIL (nothing compared) | -                                                      |
| icecrack-real  | t197 | frame      | 86       | 3       | FAIL                    | cell 19 (150,50) dR +15.8 dG +30.1 dB +12.7 dL +23.8   |
| icecrack-real  | t205 | water      | 17       | 0       | PASS                    | -                                                      |
| icecrack-real  | t205 | ledge-left | 12       | 0       | PASS                    | -                                                      |
| icecrack-real  | t206 | terrain    | 18       | 0       | PASS                    | -                                                      |
| snow-pink      | t197 | frame      | 78       | 5       | FAIL                    | cell 42 (500,100) dR +1.0 dG -17.1 dB -4.8 dL -10.3    |
| snow-pink      | t206 | terrain    | 32       | 2       | FAIL                    | cell 97 (50,300) dR +13.6 dG +13.0 dB +14.3 dL +13.3   |
| snow-real      | t197 | frame      | 82       | 4       | FAIL                    | cell 141 (650,400) dR +16.3 dG +13.9 dB +12.8 dL +14.5 |
| snow-real      | t206 | terrain    | 32       | 2       | FAIL                    | cell 141 (650,400) dR +16.3 dG +13.9 dB +12.8 dL +14.5 |
| snow_rock-pink | t197 | frame      | 79       | 6       | FAIL                    | cell 112 (0,350) dR +74.0 dG +35.2 dB +28.2 dL +46.0   |
| snow_rock-pink | t206 | terrain    | 31       | 3       | FAIL                    | cell 112 (0,350) dR +74.0 dG +35.2 dB +28.2 dL +46.0   |
| snow_rock-pink | t207 | wall       | 11       | 1       | FAIL                    | cell 43 (550,100) dR +3.0 dG -15.0 dB -3.8 dL -8.4     |
| snow_rock-real | t197 | frame      | 82       | 7       | FAIL                    | cell 112 (0,350) dR +46.0 dG +22.5 dB +17.9 dL +29.0   |
| snow_rock-real | t206 | terrain    | 32       | 2       | FAIL                    | cell 112 (0,350) dR +46.0 dG +22.5 dB +17.9 dL +29.0   |
| snow_rock-real | t207 | wall       | 11       | 1       | FAIL                    | cell 43 (550,100) dR +2.5 dG -14.1 dB -4.6 dL -8.0     |
| wall-angle-10  | t207 | wall       | 66       | 10      | FAIL                    | cell 57 (450,150) dR +34.0 dG +12.1 dB +37.7 dL +21.5  |
| wall-angle-20  | t207 | wall       | 69       | 14      | FAIL                    | cell 60 (600,150) dR -35.3 dG -45.2 dB -11.4 dL -38.4  |
| wall-angle-35  | t207 | wall       | 65       | 18      | FAIL                    | cell 74 (500,200) dR +45.3 dG +26.7 dB +50.6 dL +35.0  |
| wall-face-10   | t207 | wall       | 87       | 11      | FAIL                    | cell 69 (250,200) dR +22.5 dG +18.0 dB +15.3 dL +19.1  |
| wall-face-20   | t207 | wall       | 87       | 13      | FAIL                    | cell 80 (0,250) dR +54.8 dG +44.3 dB +43.1 dL +47.3    |
| wall-face-35   | t207 | wall       | 87       | 3       | FAIL                    | cell 107 (550,300) dR +28.0 dG +16.8 dB +15.1 dL +19.9 |

- **Which task regions pass.** T-205 water: icecrack-real PASS; icecrack-pink FAIL (3 cells, each an original big flake; 1 cell at radius 14). T-206 terrain:
  icecrack-real and -pink PASS; snow-real and -pink FAIL (2 cells each: big port flakes, PASS at radius 14); snow_rock FAIL (2-3 cells: a very large port flake at the left edge).
  T-207 wall: snow_rock-real/-pink FAIL on one cell each (550,100), the sun-glow sky (the other 10 wall cells pass); the six wall-* shots FAIL (3-14 cells).
  T-197 whole frame: FAIL on all six. T-209: the print cell (350,450) FAILs in v2 (port draws no print: +14.6, +46.5, +29.5 on R, G, B); v5 masks it as shadow.
- **What the failing cells hold** (`summary.md`): (1) **sun glow**, cells 42-43 on every spot and in the snow_rock wall region: the original's sky is white near
  the sun, the port's is pink (dG -14..-17); (2) **big soft flakes**, in either frame, wider than the speck ring (most failing cells on the spots, the left-edge haze on snow_rock);
  (3) on the wall-angle shots **sky tint** (port more lilac, dG up to -45) and a **distant sky mountain the port lacks**; (4) wall-face-10/-angle-10: the wire wall's
  band at the horizon is greener in the original; (5) wall-face-20: the steep ice slope is whiter and brighter in the port (+14..+52, 12 cells); (6) the
  missing **footprint print**. **New finding (HYPOTHESIS, not yet verified in code):** v2's failing cells at x 250-450, y 450-500 on every spot (port +23..+46 brighter) and right of the bot in
  the wall-face shots lie on the bot's cast shadow from the low sun; the port frames show no bot shadow. T-206's "port brighter near the camera" may be this shadow, not the terrain. The
  cell rule's masks then hide it, so a task for the bot's ground shadow (original: where it is drawn) is the next step if the owner wants it.
- **Not done / caveats.** No decal placed (no command). The port bot's yaw missed the record's in the six wall shots (masked). Blimp positions are not synced (masked where seen). The
  large-flake gap is a speck-mask limit: radius 4 misses flakes wider than 8 px; the radius 14 run is a sensitivity check, not the primary result. The oracle
  (1) and (2) are met; the regions mostly FAIL, which the snow-map tasks read.
- **Oracle:** (1) PASS: `cells` with tests, gates and index entry. (2) PASS as defined: 12 port frames, 12 mask files, a `cells` score per region the five tasks name, a summary table.

### Orchestrator review (2026-11-11): PASS

- Checked: commits `7496c88`, `903767d` (`--masked-out`), the v5 masks and heat sheets, and crops of every remaining
  failing cell. The speck radius 4 missed large flakes; final scores use v6 = v5 + speck radius 14 (grow 4) + one
  rectangle (0,330,60,90) over the port's seeded near flake at the snow_rock left edge (`work/t-215/scores-v6r14/`, `review/snowrock*-left.png`).
  A luma-25 speck run flipped icecrack-real water to FAIL and was dropped.
- Owner review (2026-11-11, `tooling/review-board`, answers in `work/t-215/review/review-result.json`): flake masking approved except cells 42-43, which the owner reads as the port's wire wall being more muted
  than the original's (to T-207), not sun glow; T-206 and T-205 closed; ice-slope cells on wall-face-20 are a snowflake in
  front of the camera (no task). Filed: T-216 (shadows), T-217 (sky near the sun), T-218 (skybox on the wall shots), T-219
  (dev command to place a footprint, after T-216).
