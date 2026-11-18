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

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370j"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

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
