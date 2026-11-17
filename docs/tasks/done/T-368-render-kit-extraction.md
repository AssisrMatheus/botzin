# T-368: Render kit: render stack, shape templates and views, world views

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** The Classic suite and `test:e2e` (match mode) PASS on the real GPU with frames at least 95% equal to their goldens (`architecture/validation.md`); the allocation gate (T-214) shows zero per-frame allocation; a test scene built from the kit with the Classic preset reads back the same frame as the match for the same camera and content
- **Attempts:** 2/3
- **Depends on:** T-364
- **Parent:** T-360

## Objective

The match's rendering code becomes the shared render kit, so any scene built with the Classic preset draws as the match does.

## Done when

- [x] `render-kit/stack/` from `pipeline.ts`, `features/`, lighting, fog, sky
- [x] `render-kit/shapes/` templates and views; cached materials never edited
- [x] `render-kit/world/` terrain, interior, static views
- [x] Moves follow the table in `file-layout.md`; tests move with their modules
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`render-kit.md`](../../specs/game/engine/render-kit.md), [`file-layout.md`](../../specs/game/engine/file-layout.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/render-kit/{stack,shapes,world}/`, the moved files under `apps/game/src/renderer/`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

- **Allocation clause (for the owner).** The oracle asks for zero per-frame allocation, but main already fails the gate
  (T-314 open: `e2e --mode dev` on this attempt's tree shows 107 unaccepted sites, the same set as
  `work/t-314-final/residue.md`; the only `render-kit/` site, `stack/scene-lighting.ts:147`, is T-314's
  `renderer/scene-lighting.ts:147` moved). Proposal: this task's clause is "no allocation site that main does not
  have"; absolute zero stays a T-360 DONE criterion through T-314. Run record
  `work/runs/64c247f-e01006137b23e260/t368-e2e-dev.result` (every other dev check passed).

- **Owner, 2026-11-17:** agreed: T-368's allocation clause is "no failing allocation site in `render-kit/`".

## Attempt log

### Attempt 1: 2026-11-17, main loop (in progress)

- **Moved** (plain renames, imports rewritten by `work/t-360/t368-move.py`; tests beside their modules):
  `renderer/{pipeline*,scene-lighting*,world-fog*,sky*}` and `renderer/features/` to `render-kit/stack/` (41 files);
  `renderer/{match-model*,match-scene-objects,shape-detail*}` to `render-kit/shapes/` (5);
  `renderer/{match-statics*,match-interiors*,mission-area-wall*}` to `render-kit/world/` (7). Path strings followed:
  lever `source:` fields, `e2e/allocation-profile.test.ts` module URLs, `e2e/classic.ts`, and the module paths of
  `renderer/scene-objects.test.ts`'s class coverage map (a location, not a rule).
- **Interim:** the moved files still import helpers left in `renderer/` (`node-materials`, `world-environment`,
  `map-environment`, `dts-diffuse`, `shape-light`, `terrain-detail`, `interior-ambient`, `webgpu`, `effects/additive-pass`).
  No lint zone forbids `render-kit/` reading `renderer/`; they follow as the match is cut out (T-370).
- **Stack:** `render-kit/stack/render-stack.ts` `createRenderStack(context, preset, environment)`: lighting, fog
  (installed on the scene) and pipeline, each on the scene's disposer; `readFrame(width, height, overlay)`; the Classic
  feature check moved here from the match. The match builds through it (scene and camera now created before the stack;
  teardown order unchanged: pipeline, fog, lighting).
- **Checks so far:** `tsc` clean; `bun test src` 1274/1275 (the one failure needs `agent-browser` on PATH, unrelated);
  ESLint clean on the touched folders.
- **Done since:** `stack/features/index.ts` renamed `stack/features/registry.ts` (file-layout.md "Files": no
  `index.ts`); `tsc` clean. `e2e --mode dev` on the moved tree with the stack wired
  (`work/runs/64c247f-e01006137b23e260/t368-e2e-dev.result`): every check passed except the two allocation checks,
  whose 107 sites are main's T-314 baseline (Questions); no new site.
- **Done since (2):** kit names applied: `shapes/match-model.ts` is `shapes/shape-template.ts`,
  `world/match-statics.ts` is `world/static-view.ts`, `world/match-interiors.ts` is `world/interior-view.ts` (tests
  beside); `match-scene-objects.ts` went back to `renderer/` (match placement, for T-370's driver) and its shape
  loading moved into `shape-template.ts` as `prepareShapeMaterials` and `loadConvertedShape(loader, url, lighting,
kind)`. `tsc` clean, ESLint clean, `bun test src/render-kit src/renderer` 638/639 (the `agent-browser` one).
  Not yet: `shapes/shape-view.ts`.
- **Owner, 2026-11-17:** per-frame allocation must really be avoided. If main fails the allocation gate, an agent
  finds why, whether and how the reorganisation changed allocation, and the fixes, before this task closes.
- **Session 3 (main loop):** `render-kit.md` amended (step 5): `createRenderStack(context, preset, environment)`,
  `render()` without arguments, no `resize`, the sky as map content, `UnsupportedPresetError`, `setTint` deferred with
  its reason, "What exists today" replaced by "Where it lives", `## Covers` for `render-kit/{stack,shapes,world}/`;
  doc-links check PASS.
- **Material audit (step 3):** template materials are written only while a template is prepared
  (`shapes/shape-template.ts` `prepareShapeMaterials`); every other material write in `renderer/`, `effects/` and the
  kit is on a material its module created for itself (foliage, precipitation, lightning, trajectory aid, water, decals,
  labels, the mission-area wall). No cached material is edited. One deviation from "per-instance differences are
  attributes or uniforms": the explosion pools clone each shape's materials per pool entry for a per-instance opacity
  (`effects/effect-shapes.ts:175` `ownMaterials`, used by `effects/singlecannon-effects.ts:580`, opacity written per
  frame at `:1160`). The clones are made once at pool build, so nothing is allocated per frame; moving the opacity to
  an instance uniform is effects work, recorded for T-370 (the match scene owns the effect pools).
- **Views (step 2, done):** `shapes/shape-view.ts` `createShapeView(holder, model?, detail?)`: `setTransform(cells, at)`
  (a `TRANSFORM_*` column slot in Torque axes, no doubles passed), `setVisible`, `setDetail` (`DETAIL_AUTOMATIC` gives
  the choice back; `shape-detail.ts` now returns `show`), `mount(child, node)`; tests beside it. The bot, weapon and
  item templates return a `view`; the bot animator mounts and shows the weapon through the views; the match's `place`
  writes every entity through its view. Test fakes in `image-animation.visibility.test.ts` gained `view` (shape of the
  instance, not a rule).
- **Map world (step 4a):** `world/map-world.ts` `loadMapWorld(stack, disposer, inputs)` builds the terrain (lightmap,
  layers, detail pass), the sky and water, the statics and interiors, the terrain-height and interior probes, every
  resource on the disposer; `update(camera, clock, view)` is the world's per-frame work (terrain LOD, statics levels,
  sky and water follow) with `WORLD_*` view cells. The match loads its world through it and frees it with one
  disposer; its scene order and per-frame order are unchanged, except that `sceneObjects.update` now runs after the
  sky and water follow (independent).
- **Kit scene (step 4b):** `debug/kit-frame.ts` `readKitFrame` builds a scene from the kit alone (stack, projected
  shadows' receiver, map world) at a copy of the match camera and reads it back; `match.kitFrames(seconds, bound)`
  (debug seam) reads the match with only the world shown and compares in the page; `e2e/kit-scene.ts` (`--only kit`):
  not blank, and 95% of pixels within the cell bound 13. Not in the kit yet, hidden in the match frame: bots, items,
  effects, decals, scene objects (flare, scenery, mission wall), foliage, precipitation.
- **Allocation (step 6):** the investigation (`work/t-360/alloc/report.md`) found no allocation change from the
  reorganisation and two failing sites in kit code, both fixed here: P2, the scene-lighting callback
  (`stack/scene-lighting.ts`: world position read from `matrixWorld.elements`, colour written field by field, the
  ground lookup through the new `renderer/shape-light.ts` `groundColorAtSceneInto(map, position, out)`, tested against
  the Torque lookup), and P5, the sky follow (`stack/sky.ts` `setCameraHeight(position)`; `stack/sky-state.ts`
  `skyBansInto(params, camera, out)` reads `camera.y`). Gate on this tree
  (`work/runs/64c247f-7ced448d7bd18234/t368-alloc.result`): no failing site in `render-kit/` on either clock; manual
  clock 4 failing sites to 2 (`weaponModelFor`, `frame`, both T-370). The remaining sites are other tasks' (T-331,
  T-370, T-328, T-340), noted in each. Proposed oracle reading (GATE FAILURES, an expectation main cannot meet before
  those tasks): T-368's clause is "no failing allocation site in `render-kit/`"; zero across the app stays a T-360 DONE
  criterion (`docs/research/open-questions.md` Q-T368a). The validator judges.
- **Checks before the last edits:** kit check `work/runs/64c247f-d9e1d153cc635ab1/t368-kit.result` (100% equal) and
  its control (statics removed from the kit scene: 82.8%, FAIL, restored byte-identical); Classic 10/10
  (`work/runs/64c247f-de335595416420ae/t368-classic.result`); full e2e 231 ok, only the two allocation checks fail
  (`work/runs/64c247f-854a70d46b5db713/t368-e2e.result`); `bun test src` 1279/1280 (the `agent-browser` PATH test).
- **Final checks (one key, `work/runs/64c247f-dd06c08c5c5e92ab/`):** `t368-classic-final` 10/10 rows PASS;
  `t368-e2e-final` 231 ok, including the kit check (100.000% within 13, every pixel equal); only the two allocation
  checks fail, on other tasks' sites. One kit-code sample in the real-clock window: `shapes/shape-view.ts`
  `createShapeView`, SINGLE/LATE, 0.3 B/frame, one 532-byte sample in one frame. It is the view a projectile's
  `createEntity` makes when the projectile appears: a spawn, which render-kit.md puts on the action path
  ("Instantiation allocates, so it happens on the action path: at `create`, or when a scene spawns something"). Main
  has the same class at `createEntity` itself (the gate rates it ONE-OFF ok or SINGLE FAIL by run:
  `work/runs/64c247f-e01006137b23e260/t368-e2e-dev.log`). It leaves the frame path with T-370's slot pools, which build
  a view per slot at `create`. Not hidden or accepted here; the validator judges.
- **Attempt 1 complete (main loop), sent to validation.**
- **Left for this attempt** (in order; item 1 done, item 2 done except `shape-view.ts`): 2. Kit names (file-layout.md "Files": a module is the noun of what it creates): `shapes/match-model.ts` to
  `shapes/shape-template.ts` (`loadShape`, `disposeShapeResources`, `drawAlways`, the bot, weapon and item
  templates), a new `shapes/shape-view.ts` `createShapeView` with the write methods only (`setTransform`,
  `setVisible`, `setDetail`, `mount(child, node)`; no allocation) that the templates' `create` return;
  `world/match-statics.ts` to `world/static-view.ts`, `world/match-interiors.ts` to `world/interior-view.ts`;
  `shapes/match-scene-objects.ts` split: shape loading to `shapes/`, the match's placement stays for T-370's driver.
  `setTint` waits for a scene that needs it (render-kit.md amended with that reason). 3. Audit "cached materials never edited": grep writes to template materials in `match-engine.ts`, effects and
  scene objects; a scene that changes uniforms clones once per scene. 4. The oracle's test scene: a dev route (`/__dev/kit/`) that builds a scene from the kit alone (stack, terrain,
  static and interior views, the sky) for world_1 with the Classic preset, posed at a match camera; the e2e reads
  both frames with `readFrame` and compares them with `frame-compare` (95 %), the match with bots, items, effects
  and plates hidden. What the kit does not build yet (water, foliage, scene objects) is hidden in both or listed. 5. Spec: `render-kit.md` `## Covers`, signature amendments (`createRenderStack(context, preset, environment)`; the
  pipeline binds scene and camera at creation, so `render()` takes none; no `resize`: the renderer is the
  engine's and the pipeline's targets follow the canvas; the sky stays map content built with the stack's fog). 6. Oracle: Classic suite, `e2e --mode dev`, `e2e --mode allocation` (zero per-frame allocation: T-314 is still open
  with ~900 B/frame on main, so the gate fails before this task; compare against main's baseline and send the
  absolute-zero clause to the owner if main still fails).

### Validation 1: 2026-11-17, re-architect (black box): FAIL

- PASS: Classic 10/10 (`work/runs/64c247f-3153067d4fe07f4d/t368-val-classic.result`, row 1 0 LSB), `test:e2e` 231 ok
  with only the two app-wide allocation checks failing (`work/runs/64c247f-d6f46457fb9acc0e/t368-val-e2e.result`), kit
  check 100% equal and honest (separate scene, cloned camera, own stack and world, `readFrame` copies); the
  validator's mutants (kit camera +0.02 rad 81.97%, kit without `world.update` 54.90%, scene-lighting z from the wrong
  cell and sky follow at height 0 caught by Classic row 1) all FAIL as they should; allocation clause (owner-agreed)
  met, the `createShapeView` sample is a projectile spawn (action path); moves change only imports and paths besides
  the logged edits; no allocation in view writes or `map-world` `update`; doc-links PASS.
- FAIL: `render-kit/stack/world-fog.ts:83-88` `devFogStart` read `location.search` (`?debug&fogstart=`), against
  render-kit.md "Rules" ("The kit reads no URL"), in code this task added to that spec's Covers.
- Non-blocking: kit files import 19 `renderer/` helpers that file-layout.md's zone and moves tables do not mention;
  `kitFrames` imported `debug/kit-frame.ts` outside the dev gate; `loadMatchStatics`, `loadMatchInteriors`,
  `createMatchPipeline` names remain; the kit check saves no frames.

### Attempt 2: 2026-11-17, main loop

- **URL out of the kit:** `FogSky` gains `fogStart` (dev only); `createWorldFogModel` reads `sky.fogStart` instead of
  `location`; `RenderStackEnvironment.fogStart` carries it; the match parses `?debug&fogstart=` with
  `parseDevFogStart(location.search)` and passes it to its stack and to the kit scene. No file under `render-kit/`
  reads `location` or `URLSearchParams` of the page (`parseDevFogStart` parses a string it is given). New test in
  `stack/world-fog.test.ts`: the fog start on the sky turns the haze off at the visible distance (fails with the line
  removed).
- **Dev gate:** `kitFrames` moved into the match API's `import.meta.env.DEV` block, so a production build has no path
  to `debug/kit-frame.ts`.
- **Recorded, not done here:** the 19 `renderer/` helpers the kit still imports and the `loadMatch*` /
  `createMatchPipeline` names go with the match's cut-out (T-370, noted there); the kit check reports numbers, not
  frames.
- **Checks (attempt 2):** Classic 10/10 (`work/runs/64c247f-f11f37395dfa7438/t368-a2-classic.result`); full e2e 230 ok,
  kit check 100% equal, no failing allocation site in `render-kit/`, the two app-wide allocation checks fail
  (`work/runs/64c247f-f11f37395dfa7438/t368-a2-e2e.result`). The wall-clock check "real time drives the fixed 32 ms
  loop" failed in that run and alone once (fed 4238 ms in 4041 ms, then 4379 ms in 4058 ms; its tolerance is elapsed +
  300 ms) while the T-365 mutation builds held the load average at 12-14; it has failed 6 times before on other trees,
  always under load. Re-run on a quieter machine (load 5.7): PASS, 4079 ms fed in 4037 ms
  (`work/runs/64c247f-cbd36a63a3b4c179/t368-a2-match2.result`). A wall-clock timing FAIL, run once more per the
  run-record rules; not a code regression.
- **Attempt 2 complete (main loop), sent to validation.**

### Validation 2: 2026-11-17, re-architect (black box): PASS

- **Citations.** doc-links check PASS (3239 citations, 41 Covers entries, 0 broken); `createWorldFogModel` and the new
  test cite `render-kit.md#rules`; Covers lists `render-kit/stack/`, `debug/kit-frame.ts`, `e2e/kit-scene.ts`.
- **Oracle.** Classic 10/10, row 1 0 LSB (`work/runs/64c247f-5bb85a15d1f34f92/t368-v2-classic.result`); `test:e2e` 231
  ok, only the two app-wide allocation checks fail; kit check 100.000% within 13, 921600 of 921600 equal; the real-time
  loop check ok at load 14-20 (`work/runs/64c247f-0cb61209165aed76/t368-v2-e2e.result`).
- **Validation 1's FAIL fixed.** No file under `render-kit/` reads `location`; the match parses `?debug&fogstart=`
  behind the same gate and passes it to its stack and the kit scene. Real GPU at T-089's frozen camera
  (`work/t368-validate2/fog/`): `fogstart=500` changes 14,765 px of far terrain and water; control identical; kit
  check with `fogstart=500` 100% equal. Mutant `startDistance = fogDistance` fails the new test.
- **match-engine.** Every API member once; against HEAD only `kitFrames` differs, inside the `import.meta.env.DEV`
  block; production and debug builds contain no `kitFrames`, `readKitFrame`, `kit-frame` or `fogstart`.
- **Allocation (owner clause).** One `render-kit/` gate line, `SINGLE/LATE createShapeView`, one 532 B sample in 1 of
  1895 frames, the frame a projectile appeared: a spawn on the action path (render-kit.md), not per-frame; clears with
  T-370's slot pools or an accepted spawn entry.
- **Non-blocking.** `parseDevFogStart` would sit better in the scene or `debug/` (T-370); `tone-params.ts` cited a
  `renderer/features/grade.ts` that never existed: fixed at commit to `render-kit/stack/features/tone-grade.ts`.
- **Verdict.** PASS.
