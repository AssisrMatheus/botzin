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
- **Attempts:** 0/3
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
