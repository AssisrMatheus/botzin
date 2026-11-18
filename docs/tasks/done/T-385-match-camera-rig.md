# T-385: The match camera rig

- **Goal:** G1
- **Agent:** re-analyst (Sonnet, scope-only worktree; owner method 2026-11-18); validator: re-architect
- **Oracle:** `camera-rig.test.ts` additions (aspect follows a viewport change; a cut snaps); `--only dev:camera`, `--only dev:follow`, `bun run e2e/waiting-camera.ts`; allocation oracle (the `rig.advance(delta / 1000)` boxing of P3 gone: delta in a cell).
- **Attempts:** 1/3
- **Depends on:** T-382.
- **Parent:** T-370

## Objective

The match camera rig.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370j"; owner answers and
orchestrator defaults in [T-370](../open/T-370-match-scene.md)):

- **Creates:** the match rig in `scenes/match/camera-rig.ts` with the camera-rigs.md contract (`camera`,
  `update(info)`, `cut`, `onCameraChange`, `dispose`), absorbing lines 840-871, 1099-1199, 1866-2093: director, rig
  target, `routeLook`, `frameCamera`, `placeCamera`, `eyeOf`, dev camera and focus, FOV and aspect (viewport through the
  context). Reads entities through `driver.holderOf`; shake through the effects' `applyShake`.
- **Depends on:** T-382.
- **Oracle:** `camera-rig.test.ts` additions (aspect follows a viewport change; a cut snaps); `--only dev:camera`,
  `--only dev:follow`, `bun run e2e/waiting-camera.ts`; allocation oracle (the `rig.advance(delta / 1000)` boxing of
  P3 gone: delta in a cell).
- **Allocation sites:** rest of P3.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-18)

- Built `createMatchRig` in `scenes/match/camera-rig.ts` (contract: `camera`, `update(info)`, `cut`, `onCameraChange`,
  `dispose`; plus `frame`, `routeLook`, `fit`, `setDevCamera`, `setFocus`, `readout`, `state`, `applied`). Absorbed from
  `renderer/match-engine.ts`: director, rig target, `routeLook`, `frameCamera` (now `rig.frame`), `placeCamera`, `eyeOf`,
  dev camera and focus, `CAMERA_OFFSET`, FOV and aspect. Code moved verbatim with its citations.
- Created `engine/viewport.ts` (`createViewport`, on `EngineContext.viewport`, released by the engine's dispose): sizes the
  renderer once per change before notifying; the scene sets the render-scale cap at `activate` (Q10) and puts the restore
  on its disposer. `match-engine.ts` lines changed outside the camera regions: `applyViewport` (now sets the cap, takes
  the size, `rig.fit()`, labels' ratio), the `activate` subscription (`stopResize = bus.subscribe` became
  `context.viewport.subscribe`; the HUD's own subscriptions untouched), `sceneView`'s `drawingWidth` (`viewport.renderWidth()`),
  `MatchContext` (`viewport`, `disposer`). `engine.test.ts`'s fake bus gained `getState` and `subscribe`.
- P3: `rig.advance(delta / 1000, ...)` became `rig.update(info)`: the delta is read from `info.time[FRAME_DELTA_S]`,
  clamped as the sim's (`maxFrameMs`), held in a cell and read by `advanceCell`.
- Tests: `camera-rig.test.ts` (match rig: delta from the cell and clamp, cut, aspect and FOV on viewport change,
  onCameraChange once, chase/first person/orbit/point poses, shake, dev camera, focus, dispose) and `viewport.test.ts`.
- Mutants hand-killed (33 tried, each fails a test): delta clamp, first-person flag to advance, cut's pos and head/orbit prev
  snaps, aspect ratio inverted, FOV not applied, announce not called (viewport, zoom, dev release), announce dedupe,
  zero-size guard, subscription kept/not removed, dispose guard, holder visibility, shake only in first person, head yaw,
  orbit distance by mode, focus id, dev camera gate/set/release, hold-point centre, orbit pitch offset; viewport: scale
  cap, same-state skip, zero-size skip, cap applied on set, restore, bus unsubscribe, width cell. One equivalent mutant
  survived and its redundant copy was removed.
- Oracle results: see Checks in the report (run records in `work/t385/runs/`).
- Allocation (`--mode allocation`, real GPU; record `work/t385/runs/t385-allocation.*`; baseline `work/t382/runs/t382-allocation.log`):
  FAIL as the baseline (other sites untouched). `match-engine.ts frameCamera` (87.1 B/frame) is gone; the same code is now
  `camera-rig.ts frame` (82.0 B/frame real clock; 94.0 before the alpha cell). Stub-and-compare: holding `sampleInput.alpha` constant
  took the site from 94.0 to 74.9 B/frame, so the double store into the field was ~19 B; `alphaCell` (a Float64Array) replaced it.
  The body's `frame` site stayed at 10 to 16 B/frame (15.5 baseline): `rig.advance(delta / 1000)` boxing is gone (cell), the rest
  is the sim and effects `advance(delta)` calls, not the rig. A manual-clock site `camera-rig.ts sample` (97 B/frame) now shows
  where the baseline attributed it to `frameCamera` (inlining moved); not attributed further. NOT shown reduced enough: Open.
- **Merged (orchestrator):** over T-383 (`fe97f90`): two import overlaps in `match-engine.ts` (the animator's new path; `lookCameraAt` left with the rig).
- **Allocation (orchestrator):** the rig's `rig.advance(delta / 1000)` boxing (rest of P3) is gone: the delta travels in a cell. The camera sites that remain (`camera-rig.ts frame` 82 B/frame, was `match-engine.ts frameCamera` 87; manual-clock `camera-rig.ts sample`) are the pre-existing camera work moved with its code, the app-wide gate's (T-400).

### Validation 1: 2026-11-18, re-architect (batch validator, wave 3 first batch)

- **Verdict:** FAIL, mutants 56/66 (equivalent R14, V14; survivors R20, R21, R27, R45, R47, V02, V03, V05, loose tests) and one real defect: the render-scale cap was set at create but its restore registered only at `activate`, so an aborted transition left the cap on the engine. The camera and the viewport order match the old body. Findings: `work/par/val-w3/findings.md`; fixed oracle: `work/t385/oracle/`.

### Attempt 1, fixes after Validation 1: 2026-11-18, re-analyst

- Finding 4 (real defect). New `scenes/match/render-scale-cap.ts` (`holdRenderScaleCap(viewport, cap: () => number, disposer)`): sets the cap and registers its one restore on the scope's disposer when called; `apply()` sets the cap again at its live value (the Inspector's `maxRenderDpr` lever calls `applyViewport`) without a second registration. `match-engine.ts` edits only these lines:
  - OLD (activate, ~l.1300): `disposer.add(context.viewport.setRenderScaleCap(presentation.maxRenderDpr));` followed by `applyViewport();`; OLD in `applyViewport` (~l.847): `context.viewport.setRenderScaleCap(presentation.maxRenderDpr);` (restore dropped).
  - NEW (create, before `applyViewport`, ~l.846): `const renderScaleCap = holdRenderScaleCap(context.viewport, () => presentation.maxRenderDpr, disposer);`; NEW in `applyViewport`: `renderScaleCap.apply();`; activate keeps only `applyViewport();`; plus the import.
  - Sizes: same cap and size at create and at every later `applyViewport`; create now does one extra identical `setSize` (hold, then `applyViewport`), activate one fewer.
  - Test `render-scale-cap.test.ts`: created and disposed without activate runs the restore; one restore however often `apply` runs; `apply` reads the live cap. Removing `disposer.add(` in the helper: 2 of 4 fail.
- Tests: `camera-rig.test.ts` (F1 R20, R21: client 2 with turnClient 1 orbits and does not zoom, turnClient 2 chases and zooms; F2 R27: item orbit 7.8 from centre; F3 R45: bad text leaves a frozen camera frozen; R47: focus forward points at holder.y + 1), `viewport.test.ts` (F5 V02, V03: 1921x1081 and 1921x1085 at cap 1.75, dpr 2 give 1681x946 and 1681x949; F6 V05: width with zero height does nothing).
- Kill evidence: each of R20, R21, R27, R45, R47, V02, V03, V05 applied by hand from `work/t385/oracle/mutants.json` (script `work/par/w3fix/mut.py`), test file run, KILLED, reverted: 8/8. R14, V14 stay equivalent.
- Runs (real GPU, `work/par/w3fix/runs/`): w3fix-dev-match PASS, w3fix-dev-camera PASS, w3fix-restart PASS (`--mode restart --reload`, three reloads).
- Spec sentences made wrong, with replacements:
  - `docs/specs/game/engine/engine-and-scene.md` "Viewport": "it calls `setRenderScaleCap(cap)` at `activate` (owner Q10 of T-370), which applies the size now and notifies nobody; the function it returns restores "no cap" and goes on the scene's disposer." becomes "it calls `setRenderScaleCap(cap)` when its body is created (`holdRenderScaleCap`, owner Q10 of T-370) and puts the function it returns, which restores "no cap", on the scope's disposer at once, so a scene created but never activated, or whose transition is aborted, hands the cap back; the call applies the size now and notifies nobody."
  - `docs/specs/game/scenes/match.md` (~l.248): "`activate` sets the render-scale cap on the context's viewport (`engine/viewport.ts`) and takes the size from it." becomes "the body sets the render-scale cap on the context's viewport (`engine/viewport.ts`) when it is created, through `scenes/match/render-scale-cap.ts`, whose one restore sits on the scope's disposer; `activate` applies the size at that cap and takes it from the viewport."
  - Covers: `apps/game/src/scenes/match/` already covers the new file.

### Validation 2: 2026-11-18, re-architect (batch validator, wave 3 first batch, last pass)

- **Verdict:** FAIL, mutants 69/75 (equivalent R14, V14; M02 pinned by Classic row 10: PASS on `be46cff`, FAIL with the mutant). The fix behaves exactly like the old body (same sizes at the same moments, the cap read live, one restore) and all five mutants of `render-scale-cap.ts` die. What fails: three of the body's call sites to the cap module are pinned by no test or record (M01 `renderScaleCap.apply()` in `applyViewport`; M03 `applyViewport()` at `activate`; M04 the scope's disposer passed to `holdRenderScaleCap`). The validator's smallest fix: one source-order test beside `debug/dev-inspector.test.ts`, which already reads `match-engine.ts`. Minor: `render-scale-cap.test.ts` should cite `engine-and-scene.md#viewport`. For the owner: Q10 says the scene sets the cap on `activate`; exact behaviour needs it at create while the warm-up runs inside the body (Q7, until T-393). **Second pass failed: awaiting owner.**

### Closed: 2026-11-18, orchestrator (owner decisions)

- The owner chose the validator's source-order test, closed on the orchestrator's check, with no third validator pass. `render-scale-cap.test.ts` gains three cases that read `renderer/match-engine.ts` (the cap held on the scope's disposer before the first `applyViewport`; `applyViewport` re-applying the live cap first; `activate` taking the size again) and cites `engine-and-scene.md#viewport`. Check: the fixed oracle unchanged, `work/t385/oracle/run-3/`: every mutant dies except R14 and V14, the two recorded equivalents (M01, M03, M04 and M02 now die in the unit run).
- The owner also decided the cap's timing: at create until T-393, because the warm-up runs inside the body; the spec says it departs from Q10's wording, and T-393 carries the follow-up.
