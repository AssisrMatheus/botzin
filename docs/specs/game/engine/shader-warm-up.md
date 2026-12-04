# Shader warm-up

> **Status:** Partly built (the match's warm-up, T-393, its roster stage, T-503, and the queue and whole-roster stage, T-552; its time and first-frame cost are measured and logged in development builds, T-371; the other scenes have none yet). Page 10 of the [engine series](index.md). Depends on [`scene-management.md`](scene-management.md)
> and [`render-kit.md`](render-kit.md).

Compiling a scene's GPU pipelines after it is built and before it is shown, so the first visible frames do not stall.

## Why

WebGPU builds a render pipeline the first time a material, geometry layout and render target combination is drawn.
Each build can take tens of milliseconds on the main thread. A scene shown before its pipelines exist stutters in its
first seconds, and again the first time each effect appears.

## The step

Step 5 of the [lifecycle](scene-management.md#the-scene-lifecycle), between `create` and `activate`:

1. **A warm-up group.** The scene adds the objects it will show later (one instance of each effect shape, each
   projectile, each field item whose bundle is blocking) to a warm-up group that is **visible** and either inside the
   camera's frustum or marked `frustumCulled = false`. Three.js r186 skips objects with `visible === false` when it
   projects the scene (`renderers/common/Renderer.js`, `_projectObject`), and skips culled ones, so a hidden group
   would compile nothing.
2. **The authoritative compile: one offscreen frame through the render stack.** The stack renders one frame with the
   scene's camera into its own targets, with the warm-up group present. This builds the pipelines for the formats of
   the pipeline's passes (the HDR scene pass and the stage slots of ADR 0015) and the post-processing passes
   themselves. The frame is discarded, never presented.
3. **Optional head start.** `renderer.compileAsync(scene, camera)` may run first to compile asynchronously. In r186 it
   compiles against the renderer's output or framebuffer target (`compileAsync(scene, camera, targetScene)`), not the
   pass targets, so it does not replace step 2.

The warm-up group is removed after step 2. Deferred bundles are compiled when they arrive, on the action path, by the
same offscreen frame with their new view present, before it is mounted where the player can see it.

The step runs under the transition's abort signal; a superseded transition stops waiting. A scene exposes the step as
`warmUp(signal)`; the engine's manager option awaits it. The match's stops without drawing when the signal is aborted
after the weapon load (the one await before its frames).

**What the match keeps (T-393, behaviour exact).** The match's warm-up (`scenes/match/warm-up.ts`) is the old body's
warm-up moved, not the warm-up group of step 1 above: it loads the match's weapon shape and awaits it, draws the
latest snapshot twice through the match's own `draw` (these two frames do present: the HUD's GUI render and the stack
render run, so they are frames of the match), then adds the plain ball and one clone of the weapon to the match's
scene itself (culling off) and renders the stack once with the cannon effects' layers, the world emitters, the
statics and the scene objects revealed for that frame, removes the ball and the weapon, and awaits the GPU queue.
Nothing of it changes the match state, and `activate` follows only after the queue drained, so the first frame the
player sees is unchanged. Whether the two presented frames should become one discarded offscreen frame is a change
of behaviour, left to a task of its own. `warm-up.test.ts` pins the order of the calls, the reveal frame's single
stack render and the removal of the ball and the weapon. T-503 adds the roster's stage after the reveal frame and before the final wait (see [The stage](#the-stage)); the
frames above are unchanged, and without a snapshot they are skipped.

The match draws the main render stack and the projectile, weapon and cannon effect pipelines first, then both base
frames, then the reveal frame and the stage. The scenery (the world emitters, every static at every level and the scene
objects: the blimp and the outdoor flashes, culling off for the frame, shadow passes included) is always in the reveal
frame (T-552: outside the old budget, `dirigible`, `alientree`, `Woodark`, `advertise` and `fxscan` compiled in play
when the camera first turned to them).

**No time budget (T-552).** The owner decided on 2026-12-04: "It's ok if loading takes longer." So the warm-up compiles
under the loading overlay rather than let anything first compile in play: every frame it plans is drawn, however long
that takes, and the loading screen also waits for the warm-up queue to drain (`warmQueue.drained()`, after the stage).
Until then an optional 2 s budget skipped the second base frame, and an 8 s deadline (5 s before T-503) stopped the
reveal and stage frames. The stage's `spent` is now never true. The cost is measured in the T-552 after-report
(`work/stutter/after/report.md`): about 4 s more loading on the 10-bot room. Pipelines outside the warmed frames still
compile on first use.

## The stage

Every match stages its whole roster (T-552; before it a normal match staged its bots only and loaded the rest after
`scene:ready`, and every first weapon select, shot, explosion and care package compiled in play, 55 to 105 ms each,
`work/stutter/before/report.md`). The warm-up first starts the roster's weapon shapes (each starts its projectile
shapes) and the combat effects, and waits for both (`loadCombat` in `scene.ts`; a failed load leaves the plain ball, as
before). The stage then places the field items and deployed shapes, which load there.

**The stage (T-503).** After the reveal frame, the match's warm-up builds a stage under the loading overlay and draws it
through the real pipeline, so the pipelines of every bot, weapon and effect this match's roster can show exist before the
sim starts (`warm-up-stage.ts`, `warm-up-camera.ts`).

- **Roster.** `rosterOf` takes the room's `setup.clients`: the distinct `botDef`s and the union of the clients' `items`.
  Only those are staged, not the game's.
- **The row.** One synthetic snapshot, never a sim tick (tick -1, negative entity ids so they never collide with real
  match entities already placed, nothing followed), and its events, in a row along the
  X axis, four metres apart: one bot per distinct `botDef`, each weapon mounted on a bot (more bots of the first
  definitions carry the weapons beyond the definitions' count), one projectile of each weapon in flight in front of it,
  one care package item per `ITEM_BLOW_UPS` entry (the booby trap; the port's sim has no other care package item yet) at the row's end. Events: an
  `explosion` per weapon with a `WEAPON_PROJECTILES` block, a `destroyed` per bot definition, a `boobyTrapExploded` per
  item, one `teleportEffect` (`RespawnTeleportExplosion`), and one `combatFeedback` heal and one damage.
- **Faded bots and deployed shapes (T-505).** Behind the opaque bots the row repeats every bot half faded
  (`STAGE_FADE`, 0.5), with the same definition and weapon, so the driver builds the actor fade (`createActorFade`) a
  TeleportGun or DecoyProducer starts. three.js gives the projected-shadow override material the faded material's
  `transparent`, so a fading bot's shadow bitmap needs blended pipelines (front and back face) that the opaque row never
  builds; without them the first teleport compiled 4 pipelines. Each roster weapon that deploys a shape on impact
  (`deployedShape` in the content: the WallPistol's `EnergyWall`) stands as a `staticShape` with the weapon's id after them,
  so the wall's model and materials compile here, not when the first wall goes up. The engineering weapons (WallPistol,
  TeleportGun, GuidedTeleport, DecoyProducer) override `onExplode` with an empty callback
  (`packages/sim/src/engineering.rs`): their stage pieces are the fade, the teleport effect and the deployed shape, not an
  explosion.
- **Started like a tick, without the sim.** The entity driver places the snapshot as it places a tick's entities
  (`driver.place`: bot templates, mounted weapons, projectile shapes, items), waits for the shapes it started loading
  (`driver.loaded`) and places again. The events go through the match effects' `stageStart`, which runs the cannon triggers
  only (no lightning, no footprints): weapon impacts and flash lights, debris and splash, projectile trails, bot and item
  blow-ups, with the trigger queue drained around it. The HUD's combat feedback takes the same events
  (`hud.stageFeedback`). The stage never calls `audio.ts` or the sound module, so no effect sound plays; the map music is
  not touched.
- **Frames.** The camera is pointed at the row (`frameStage`) and `STAGE_FRAMES` (6) stack renders are drawn inside the cannon
  effects' reveal (`effects.warm`), the cannon kits aged `STAGE_STEP_MS` (48 ms) after each through `stageAdvance` (the
  world emitters and the decals are not aged), then the GPU queue is awaited.
- **Kept for play (T-552).** three.js frees a pipeline and its shader programs when the last render object using it is
  disposed (r187 `Pipelines.delete`), and the driver tells the renderer a released holder's meshes are gone. So the
  teardown's placement runs inside `driver.keepReleased(true)`…`(false)`, and what it drops keeps its render objects,
  out of the scene and never drawn. Each kept object has one owner. A stage bot, with its fade twins and drones, is a
  **parked bot view** (`match.md`, "Parked bot views"), which the next bot of its definition takes back. Everything else
  the teardown releases is in the driver's **kept list**: projectile balls, item and deployed-shape meshes, bots past
  the parked limit, and the weapons the stage mounted on a parked bot, which go to the kept list instead of being freed
  when that view is handed out in play. A restart (`driver.clear()`) runs no warm-up, so it keeps both: the live bots
  park as at a death and the restarted match takes them back, so a restart compiles nothing and the restart check
  (`e2e/mvp.ts` step 7) finds the first start's counts again. `dispose()` frees both (`driver.retained()`, listed in the
  debug `resources().entityViews`, goes to 0). A stage that runs again (the benchmark's trials) keeps no second set.
- **Without a snapshot** (a networked match, not the manual clock) the stage frames are drawn inside the scenery reveal
  too, since the reveal frame did not run.
- **Teardown, always (a `finally`).** The HUD feedback is cleared, the cannon kits return to the baseline (`stageEnd`: the
  trigger queue is cleared, every pool, layer, flash light, shake, debris render object and the explosion-created counter
  is reset), the render-side random state is put back
  (the TypeScript generator of the explosion, debris, splash and shake rules by `renderRandom`; the particle layers' own
  generators are reseeded by the layer reset, which is their state before play, since the stage runs before any effect),
  the driver drops the row with a placement of no entities (no `driver.clear` since T-552: the placement already drops every entity, and a clear would also free views a driver parks for reuse) and the camera pose is restored. Nothing the stage added stays in the scene.
  A warm-up that runs again with live effects (the benchmark's repeated warm-up) resets them, which its own match reset does anyway.
- **No snapshot, no clock needed.** The stage needs no sim snapshot and no running clock. A networked match, whose rollback
  session has no snapshot at `warmUp`, and a match on the manual clock (which draws nothing before the test feeds it) skip the
  two base draws and the reveal frame and run the stage alone. It leaves no trace (see the teardown above), so manual-clock
  e2e runs and Classic frames start from the same state as before. Each stage frame runs in the order a match frame's `draw` uses:
  `hud.update` (the labels and plates take the viewport; without it the plates keep their 1 x 1 default screen and their
  name sheet outgrows the device's texture limit), `world.finish` (the projected shadows), the HUD over the row's snapshot
  (`hud.warm`, `hud.render`: plates, combat feedback, radar), then the stack, and the teardown places an empty snapshot so the row's plates and labels go.
- **The sim waits for it.** A local match advances only in `frame.ts`, after `activate`, so it cannot advance during the
  warm-up (`scene.compose.test.ts` pins that nothing calls the loop's `advance` and no net exists before `activate`). A
  networked match connects (`matchNet.connect`, which creates the link and, on `joined`, the rollback session and its
  pump) in `activate`, after the warm-up and its GPU wait, and once: peers start together only when each side is ready.
- **Budget.** None since T-552 (owner, 2026-12-04: "It's ok if loading takes longer."): the stage draws all its frames,
  the loaded roster's first frame through the active stack with its actual pass attachments, and submitted work drains
  before `activate`. Each stage bot also asks for every drone its definition mounts (`STAGE_DRONES`), and the first bot
  of each definition and its faded twin are placed first so both take a projected-shadow slot (8 slots); a zero-time
  driver step (`stepStill`) after each placement places the drones so they draw.

## The queue

The match's warm-up queue (`scenes/match/warm-up-queue.ts`, T-552) has the shape of the skate note's loader
([shopify-skate-game.md](../../../modern-rendering/research/shopify-skate-game.md), "Textures and loading"): one queue
for the whole match, one entry at a time.

- **Who registers.** The entity driver, for each weapon, projectile and item shape it loads: one instance of the
  template (`create()`), registered before the template is stored. The driver uses a shape only once its entry is done,
  so a shape that finishes loading in play is shown after its upload and compile, not compiled by the frame that shows it.
- **An entry.** `renderer.initTexture` for every texture the instance's materials sample (each texture once), then the
  stack's compile of the instance: `pipeline.compileAsync(object)` (`render-kit/stack/compile-object.ts`) compiles it
  against the real scene pass, then the pre-pass when one is mounted, one pass after the other. Per pass it does what
  r187 `PassNode.compileAsync` does for a whole scene: the pass's render target sized like the frame and its samples,
  its MRT, its opaque and transparent switches and its merged context node go on the renderer, then
  `renderer.compileAsync(object, camera, passScene)` builds the pipelines with the pass scene's lights and environment.
  Culling is off for the compile. The renderer's own state goes back as soon as three.js has taken it (the call is
  synchronous up to its first await), so a frame drawn while the pipelines compile keeps its own target. three.js builds
  each object's nodes in later work items, between which the page may draw; the renderer's `contextNode` is part of the
  render object's key and a work item does not restore it, so `compile-object.ts` wraps the renderer's pre-compile hooks
  to put the pass's context node on the renderer while one of the compiled object's items runs, and the frame's back
  when it stops. A failed upload or compile resolves the entry.
- **Shadow flags.** The driver gives the instance the shadow flags its live instances get before it registers it
  (`lighting.register` then `unregister`: an item casts and receives, a projectile casts, a weapon keeps none because it
  is mounted after its bot registered). The flags pick the program's shadow nodes, so an instance compiled without them
  would build another pipeline than the one play draws.
- **Kept.** The queue keeps every registered instance, out of the scene, until the match ends (`dispose` then tells the
  renderer their meshes are gone).

## Rules

- The warm-up never changes what the first visible frame shows: nothing it adds to the scene stays in it.
- Its time is part of the loading phase: the loading overlay stays until `activate`.
- A scene that is shown with a background frame still rendering (a non-exclusive transition) warms up while the
  previous scene keeps drawing.
- Measured: the warm-up's time and the first frames' `cpuMs` after `activate` are logged in development when the page
  asks (`?warmupmetrics`; without it a dev page's console stays empty for the e2e checks), so a missing
  warm-up shows up as a spike.

The engine times its one existing `Scene.warmUp` call in development and debug builds. When the page passed
`?warmupmetrics` (`warmUpMetrics` in the scene input) it logs that time and, after `scene:ready`, records the next 60 frame-loop `cpuMs` values in a preallocated array and logs them together, then removes its metrics subscription. The transition disposer removes an unfinished subscription. `?skipwarmup` is read by the page and skips that call only in development and debug builds; both switches and the measurement module are folded out of production. Without `?warmupmetrics` nothing is logged and no frame subscription starts, so the e2e checks that require an empty console hold on a dev page.

## Open

**Match measurement (2026-11-19).** On the RTX 3070 (`nvidia/ampere`, muted headed agent-browser), key `195b13d-debe205cb82c86a8`, the maximum of the first 60 post-ready `cpuMs` samples was **13.0 ms with warm-up** (it took 481 ms) and **143.7 ms with it skipped**. Records: `work/t371/runs/v2/195b13d-debe205cb82c86a8/t371-on-v2.result` and `t371-off-v2.result`. (The first pass gave 15.1 ms and 164.0 ms, key `195b13d-9c886a9268064aaf`.) One match scene only; the cross-scene question stays open.

**Pipelines after `activate` (2026-11-19).** A dev run (`t371-pipelines-v2.result`) counted WebGPU pipeline creations: 39 when the warm-up ended, 40 after the first post-ready frame, 40 after frames 2 to 8. The one late pipeline is a `QuadMesh` output-stage pipeline (`renderPipeline_RenderPipeline_18`, created from `pipeline.render` in `frame.ts` draw) whose descriptor (formats, depth, multisample, primitive) equals one the warm-up already compiled. It is a re-creation of a pipeline the warm-up covered, not a material the warm-up missed, so the step adds nothing. Why the cache misses after `activate` is a `HYPOTHESIS` (a render-context change when `activate` applies the viewport); the first frame's cost beyond this one pipeline is not attributed.

1. Whether compiling the same pipelines once is enough across scenes that share the one renderer, or whether a scene
   with different render targets recompiles. To be measured on the real GPU when the second scene exists.

## Covers

- `apps/game/src/scenes/match/warm-up.ts` the match's warm-up frames, run through `Scene.warmUp` under the transition signal (T-393), and the call of the stage (T-503)
- `apps/game/src/scenes/match/warm-up-stage.ts` the roster, the synthetic row, its events and the stage's build, draw and teardown (T-503)
- `apps/game/src/scenes/match/warm-up-stage.test.ts` the row's contents, the order of the stage and its teardown, the restored random state (T-503)
- `apps/game/src/scenes/match/warm-up-camera.ts` the match camera pointed at the row and restored (T-503)
- `apps/game/src/scenes/match/warm-up-queue.ts` the match's warm-up queue: texture uploads, the stack compile, entries one at a time, kept instances (T-552)
- `apps/game/src/scenes/match/warm-up-queue.test.ts` the queue's order, its single upload per texture, failures that resolve and the kept instances (T-552)
- `apps/game/src/render-kit/stack/compile-object.ts` one object compiled against one pass with the pass's target, MRT, switches and context node, and `pipeline.compileAsync` over the scene pass and the pre-pass (T-552)
- `apps/game/src/render-kit/stack/compile-object.test.ts` the pass state handed to three.js, the renderer's state put back at once, and the pass context held only inside the object's work items (T-552)
- `apps/game/src/scenes/match/world/match-scene-objects.ts` `warm`: the blimp and the outdoor flashes drawn with culling off in the reveal frame (T-552)
- `apps/game/src/scenes/match/warm-up.test.ts` the warm-up frames' order, the stage's place after the reveal frame, its run with no snapshot and no time budget (T-393, T-503, T-552)
- `apps/game/src/scenes/match/scene.compose.test.ts` the stage's wiring, the networked connect at `activate` and the local sim never advancing in the warm-up (T-503)
- `apps/game/src/engine/scenes/scene-definition.ts` `Scene.warmUp` and `apps/game/src/engine/engine.ts` the manager's `warmUp` option that calls it (T-393)
- `apps/game/src/engine/scenes/warm-up-metrics.ts` the scoped development warm-up timing and first 60 frame metrics (T-371)
- `apps/game/src/engine/scenes/warm-up-metrics.test.ts` the warm-up, switch, frame count, samples and disposal checks (T-371)
- `apps/game/src/pages/_page-params.ts` the development-only measurement switch read from the URL (T-371)
- `apps/game/e2e/warm-up-measurement.ts` real-GPU measurements, the offline audio experiment and the production bundle check (T-371), plus the `stage` mode that counts late WebGPU render pipelines across scripted multi-bot, multi-weapon combat (T-503); `T503_ITEMS` picks the roster weapons, and TeleportGun and WallPistol runs require a teleport, a faded bot and a deployed wall (T-505)
- `apps/game/src/engine/engine.ts` the production-folded measurement import, timing and ready observer wiring (T-371)
- `apps/game/src/engine/engine.test.ts` the warm-up switch, signal and ready-frame wiring (T-371)
- `apps/game/src/pages/_page-params.test.ts` the page's comparison switch (T-371)
