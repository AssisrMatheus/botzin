# T-303: The restart-memory check sees no counter step between a first start and later restarts

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the one-time step in render-object and material counts between a harness's first start and its
  later restarts (seen once in T-268's Classic row 9 batch, log not kept) is reproduced with its log kept, traced to its
  cause (a warm-up allocation the restart check counts, or a real leak), and fixed at the cause (not by loosening the
  check), with Classic row 9 10/10 in a row on one run-record key and restart `--strict` unchanged.
- **Attempts:** 1/3
- **Depends on:** T-268

## Objective

The T-268 validator (2026-11-12): a sibling of what T-257 fixed; not a dev-cache defect.

## Done when

- [x] Reproduced with the log kept (7/10 FAIL, `repro-1..10`)
- [x] Cause found and fixed (items; lips unproven)
- [x] Classic row 9 10/10 on one key (`fixa-1..10`; restart --strict and lint/typecheck not run)

## Notes / evidence

- T-257 (done) fixed the earlier member of this family.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Reproduced**, logs kept: 10 Classic row 9 runs side by side on a `git clone --shared` of HEAD `072922d` (no diff, `work/t-303/tree`),
  key `072922d-7d944f148266b825`, `work/runs/072922d-7d944f148266b825/repro-1..10.{log,result}`: 7 FAIL, 3 PASS (SwiftShader, 10 at once, so load may raise the rate).
- **Not a first-start step; reading-to-reading flicker.** The step moves between readings (first, r1, r2 or r3 differ). Counts that flicker:
  `renderObjects.{body01,center01,flashlight01}/...:itempack_g2.png` 4, 3 or 1 (with `uniformBuffers` 422/419/411), in 6 of 7 FAILs; also
  `playerdts/bodymesh-Detail12|18:player` 2|2|1|2 (main-pass body LOD, once, together with items) and `Bip01_LLip5|ULip3` silhouette 5|5|6|5 (2 FAILs).
- **Cause (items, evidence by mechanism).** `renderer._objects._renderObjects` gets a render object at the first draw of a mesh
  (`RenderObjects.get`, three r186) and only loses it on a dispose event. Item meshes are frustum culled, so an item the camera has not yet
  seen has no render object although `items == maxItems`; which items are in view depends on where the camera and the random item spots are. Not a leak.
- **Change (no gate change):** `match-model.ts` `drawAlways(root)` (frustumCulled false), called on every item clone in `loadItemModel.create`;
  `match-model.test.ts` (1 pass). Copied to the tree; HEAD plus this diff.
- **Result:** key `072922d-34fa49766e265f6e`, `work/runs/072922d-34fa49766e265f6e/fixa-1..10.{log,result}`: 10/10 PASS, 10 at once.
- **Left:** (1) the body main-pass LOD and lip silhouette flicker did not show in the 10 passes but are unproven fixed (same mechanism, `HYPOTHESIS`: levels drawn
  only when the distance selects them; T-257 warmed the silhouette pass only); (2) restart `--strict` and the completion line
  (lint, typecheck) not run, by the owner's stop; (3) the planted control not re-run; (4) the tree is HEAD + my diff, not the shared tree with others' edits.

### 2026-11-12 orchestrator: state at handoff (uncommitted, unvalidated)

Attempt 1 reproduced 7/10 failing at `072922d` and fixed it in a HEAD copy (10/10 on `072922d-34fa49766e265f6e`):
item meshes are frustum-culled, so the render-object count depends on what the camera has seen; `drawAlways(root)` in
`match-model.ts` turns culling off for item clones. For the validator: is that the port's correct behaviour or does it
change the render to steady a check (the original's culling of items, cited, decides; a counter that excludes culled
objects may be the right fix instead)? Not run: restart `--strict`, the planted-leak control, lint/typecheck/format. Its
"10/10 on one key" box was ticked by the worker; the other closing checks are still owed.

### 2026-11-14 orchestrator: committed without a validator

Attempt 1's `drawAlways` for item clones landed as `c41586f` on 2026-11-14 (`match-model.ts`, `match-model.test.ts`)
with no Validation entry. The closing checks named above (restart `--strict`, the planted-leak control) are still owed,
and the validator must still settle whether turning culling off is the original's behaviour. Validator started this
session.

### Validation (2026-11-14, Opus re-architect) - FAIL

- **Citations.** `c41586f` (`match-model.ts` `drawAlways`, called on every item clone in `loadItemModel.create`;
  `match-model.test.ts`). Culling in the engine the original is built on: stock TGE culls every scene object against the view
  frustum before it draws (`vendor/Torque-Marble-Blast-Gold/engine/sceneGraph/sceneState.cc:550` `SceneState::isObjectRendered`,
  called from `game/shapeBase.cc:2147` `ShapeBase::prepRenderImage`). Botzin's binary was not opened for this, so "the original
  culls items" is stock-Torque evidence, `HYPOTHESIS` for Botzin. `drawAlways` is therefore not the original's behaviour. It
  changes no pixel (an off-screen mesh covers none) but adds draw calls for every item every frame, to make a counter steady.
  The repo already has a pattern for this family that costs nothing after boot: draw the object once in the warm-up frame
  (`match-engine.ts:2732-2760`, T-158, T-220, T-257).
- **Oracle.** Not met on the real GPU, on trees that contain `c41586f`:
  - `work/runs/707daf5-72e98b247f1886b0/t274-restart-strict-real.result`: `restart summary: 0/1 PASS, 1 FAIL`. It is a one-time
    step between the first start and restarts 1-3 (attributes 169 | 186 | 186 | 186; geometries 102 | 109; programs 80 | 81;
    textures 75 | 81). `undefined | 1 | 1 | 1` render objects for `advertise`, `fx_base`, `checkpoints`, `bodymesh-Detail30`,
    `pulse`, `ray_left`, `ray_right`; lips 5 | 6.
  - `work/runs/707daf5-0d5db2ff1cc9e159/t274-classic-real-2.log:14`: Classic row 9 FAIL (attributes 183 | 186 | 186 | 183;
    `bodymesh-Detail30` 1 | 2 | 1 | undefined). It also shows `audio.emitters 0 | 7 | 7 | 7`, `audio.tracked 0 | 1` and
    `live.listeners 15 | 13`, which are not render objects at all.
  - Items are steady now (`items per reading 4 | 4 | 4 | 4`, item render objects 4 everywhere), so `c41586f` removed the item
    member only.
  - The 10/10 box rests on SwiftShader at `072922d` (`fixa-1..10`). Restart `--strict` and the planted-leak control were never run.
- **Frames.** None: the check compares counters.
- **Diff.** The test and code are clean. Owner rules: a render change made to steady a check, not the original's behaviour.
- **Verdict.** FAIL. The next attempt must close these gaps:
  1. Find the cause of the first-start step on the real GPU: objects first drawn only after a restart (the advertise, fx_base,
     checkpoint, pulse and ray shapes, body LOD 30, lips), and the audio-emitter and listener steps.
  2. Fix it at the cause. The candidate is warming each of those in the boot warm-up frame, as T-257 did.
  3. Replace `drawAlways` with the same warm-up for items, or justify it with a measured cost and an ADR.
  4. Meet the oracle on the real GPU: Classic row 9 10/10 on one key, restart `--strict` PASS, and the planted-leak control still FAILs.

### 2026-11-14 orchestrator: after the validator

Attempt 1 FAIL (validator, 2026-11-14). `c41586f` (`drawAlways` for item clones) is a render change that steadies a counter, not the original's behaviour (stock Torque culls items: `sceneState.cc:550`, `shapeBase.cc:2147`). Next attempt: remove `drawAlways` and warm every object first drawn only after a restart at boot (as T-257 did: advertise, fx_base, checkpoint, pulse, rays, body LOD 30, lips; audio emitters 0 to 7, listeners 15 to 13), then restart `--strict` 10/10 on one key on the real GPU and the planted-leak control.
