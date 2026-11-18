# T-388: HUD and overlays

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18; restarted once after an owner interrupt); validator: re-architect
- **Oracle:** moved tests PASS; `--only dev:match` (HUD checks), `--mode difficulty` (aid); Classic `--rows` of the HUD rows; allocation oracle.
- **Attempts:** 1/3
- **Depends on:** T-382.
- **Parent:** T-370

## Objective

HUD and overlays.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370m"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

- **Creates:** `scenes/match/hud.ts`: labels, GUI font, nameplates and their field, wind arrow, radar, trajectory aid,
  `createHudWiring`, the HUD feed, chat gestures (lines 692-774, 1066-1097, 1208-1258, the aid upload in `onTick`, the
  overlay calls in `draw`). Places `renderer/{nameplate,nameplate-rules,gui-font,radar,radar-params,wind-arrow*,trajectory-aid*,world-labels}.ts`
  (Q9: `scenes/match/hud/` until a second scene draws them).
- **Depends on:** T-382.
- **Oracle:** moved tests PASS; `--only dev:match` (HUD checks), `--mode difficulty` (aid); Classic `--rows` of the HUD
  rows; allocation oracle.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Attempt 1 (re-analyst, Claude Sonnet, 2026-11-18, worktree work/wt/t388; replaces an interrupted worker)

- Cut the labels, GUI font, wind arrow, radar, nameplates and their field, trajectory aid, `createHudWiring`, the match HUD
  feed, the chat gestures, the aid upload in `onTick` and the overlay calls in `draw`/`warm`/`readFrame` out of
  `renderer/match-engine.ts` into `scenes/match/hud.ts` (`createHud`, `HudParts` for tests). Body regions touched only where
  those lived; the viewport stays the body's variable, read through a `viewport()` getter (no subscription line moved);
  `controls` stays where it was and reaches the HUD in `wire`. One disposer, last created first (gestures, wiring, aid,
  plates, radar, wind arrow, font, labels); the failed-boot path now frees the HUD's parts too (the plates and labels were not freed there before).
- Placed `renderer/{gui-font,nameplate,nameplate-rules,radar,radar-params,wind-arrow*,trajectory-aid*,world-labels}` and tests in
  `scenes/match/hud/`. The pure half of `gui-font.ts` is `shell/hud/gui-font-metrics.ts` (the shell imports it; shell cannot import
  scenes/), its three metric tests in `gui-font-metrics.test.ts`. `map-environment.test.ts`'s visible-distance case is
  `hud/nameplate-rules.test.ts`. Importers, lever `source` strings, `classic.ts` row 5's test path and
  `allocation-profile.test.ts` URLs follow. Chat store: passed in as `HudChat` (Q11); `hud.test.ts` greps the source for no store import.
- Rule 2 (reworded by the coordinator): the aid uploads once per tick, as in the body.
- Failed boot freeing the plates and labels is accepted and pinned (`hud.test.ts`, never-wired dispose).
- Tests: `hud.test.ts` (27). Hand-mutated 28 lines of `hud.ts` (each dispose registration, render/update/warm order, wind hide and gate, wind velocity,
  radar control id, aid hide mode, upload, ceiling override, scene add, aid dispose, tick guard, activate guard, gesture release,
  receive, occlusion field, visible-distance range, pixel ratio); all killed except one equivalent (`visibleDistance` to the literal the test uses).
- Checks (real GPU nvidia/ampere, run records in work/t388/runs/): unit+tsc+eslint PASS (804 tests); `--only dev:match` PASS; `--mode difficulty` PASS;
  `--mode restart` see report; Classic `--rows 1,5` 2/2 PASS; `--mode allocation` FAIL as its baseline: no new site in a created or moved file (every HUD site
  existed in `work/t382/runs`, paths mapped); new sites elsewhere are 0.9-6 B/frame noise except `driver.ts place` 142 B (not this task's file).

- **`driver.ts place` allocation site (142 B/frame, 516 B context, ~1 per frame), UNRESOLVED.** Clean `18d2eb1` (run `t388base-allocation`, tree removed afterwards) has no `place` site (`frameCamera` 85.2) and
  nor has `work/t382/runs` (`frameCamera` 87.1); my tree shows `place` plus `frameCamera` (final run: 143.7 and 79.2). `hud-wiring.ts onTick` 0.9-1.8 B/frame
  (`events.filter`, one-off at frame 338) is on the clean tree too (0.9, not mine). Stub experiments, `place` B/frame: none 142.2/151.5/143.7; A no `plates.set` 146.3; B also no plate
  fill 138.5; C `holderOf` at the camera target stubbed 140.5; D also `holderOf` at the wall eye 145.4; E return before the entity loop 14.7; F no `entities.forEach(dropIfGone)` 288.3; G no
  `hud.updateAid/update/render` 140.3 (`frameCamera` 75.7 present). Ruled out: the plate sink and fill, `holderOf`, the HUD's draw calls. The allocation is in the entity loop (E) and the diff of `driver.ts` against
  the clean tree is two import paths; cause not found. HYPOTHESIS: a context allocation V8 attributes to `place` after inlining changed by the body's size/shape; it is not an expression of the HUD.

- **Merged (orchestrator):** over T-383, T-385 and the T-381 fix (`0a4a8bf`): three overlaps in `match-engine.ts` (the viewport fit, the frame's `hud.updateAid()` before `matchRig.frame`, `hud.activate()` beside the render-scale cap) and the driver's import paths. The `driver.ts place` allocation site is checked on the merged tree by the orchestrator.
- **The `place` site, on the merged tree (orchestrator, key `0a4a8bf` plus this merge, `work/t-360/alloc/wave3-merged-allocation.out`):** `driver.ts place` shows at 162.9 B/frame and the camera's `frameCamera`/`camera-rig.ts frame` site (82 to 87 B/frame in every earlier run) is gone. Every sample is the profiler's 516 B sampling unit, not an object of that size. The body's real-clock sites sum to the same total before and after the whole of Phase C so far: B2 had `frameCamera` 82.6 + `weaponModelFor` 46.8 + `draw` 24.1 + `stepEntity` 23.2 + `frame` 10.3 + `sceneView` 10.3 = 197 B/frame; the merged tree has `place` 162.9 + `stepEntity` 29.3 + `frame` 7.8 = 200 B/frame. So the same roughly 200 B/frame of small allocations is attributed to whichever port function the samples land in, and it moves between siblings when the code around them changes; T-388 did not add it, and the site keys that "went" in T-382 and T-385 moved rather than vanished. `HYPOTHESIS`: double temporaries boxed below the optimising tier in the frame's entity and camera arithmetic. For the owner at B3 and for T-400.

### Validation 1: 2026-11-18, re-architect (batch validator, wave 3 first batch)

- **Verdict:** FAIL on test strength, mutants 42/51 (equivalent N03, G01; survivors H10, H19, H34 in `hud.ts`; N05, N06, G02, G05 in moved files, not counted). Build order, overlay calls, the aid upload and the gestures match the old body; no allocation site in `hud.ts`. Findings: `work/par/val-w3/findings.md`; fixed oracle: `work/t388/oracle/`.

### Attempt 1, fixes after Validation 1: 2026-11-18, re-analyst

- `hud.test.ts`: H10 (occlusion ray direction: a 100 m spike at the grid origin, rays at 70 m between x 0.5 and 9.5; forward is clear, back is blocked, as the last-metre skip gives), H19 (`windDirection [1, 0.25, 0.5]`, speed 4 expects `wind.render:1:4,1,2`), H34 (`fed[0]` is the fake wiring's own `onTick`, a shared `wiringTick`). The occlusion setup became the helper `occlusionOver`.
- Finding 9: new `hud/radar-params.test.ts` (defaults 400 and 0.9 and the rest against their citations; N05, N06), two `shell/hud/gui-font-metrics.test.ts` cases (astral character: xs `[0, 6, 6]`; non-array `chars` returns an Error; G02, G05).
- Kill evidence: H10, H19, H34, N05, N06, G02, G05 applied by hand from `work/t388/oracle/mutants.json`, KILLED 7/7, reverted. N03, G01 stay equivalent.
- No production change for T-388. Runs: none needed beyond the T-385 records (no production code touched).

### Validation 2: 2026-11-18, re-architect (batch validator, wave 3 first batch, last pass)

- **Verdict:** PASS, mutants 49/51 (equivalent N03, G01); every pass-1 survivor dies in the test named after its finding (`work/t388/oracle/run-2.log`).
