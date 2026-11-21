# Shader warm-up

> **Status:** Partly built (the match's warm-up, T-393; its time and first-frame cost are measured and logged in development builds, T-371; the other scenes have none yet). Page 10 of the [engine series](index.md). Depends on [`scene-management.md`](scene-management.md)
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
stack render and the removal of the ball and the weapon.

The match prioritizes the main render stack and the projectile, weapon and cannon effect pipelines. It adds the second
base frame and scenery coverage while elapsed submission time is under two seconds. It stops submitting additional
warm-up frames at five seconds and awaits work already submitted. A single renderer call or GPU drain can extend
elapsed wall time. Pipelines outside the sampled frames compile on first use.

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

- `apps/game/src/scenes/match/warm-up.ts` the match's warm-up frames, run through `Scene.warmUp` under the transition signal (T-393)
- `apps/game/src/engine/scenes/scene-definition.ts` `Scene.warmUp` and `apps/game/src/engine/engine.ts` the manager's `warmUp` option that calls it (T-393)
- `apps/game/src/engine/scenes/warm-up-metrics.ts` the scoped development warm-up timing and first 60 frame metrics (T-371)
- `apps/game/src/engine/scenes/warm-up-metrics.test.ts` the warm-up, switch, frame count, samples and disposal checks (T-371)
- `apps/game/src/pages/_page-params.ts` the development-only measurement switch read from the URL (T-371)
- `apps/game/e2e/warm-up-measurement.ts` real-GPU measurements, the offline audio experiment and the production bundle check (T-371)
- `apps/game/src/engine/engine.ts` the production-folded measurement import, timing and ready observer wiring (T-371)
- `apps/game/src/engine/engine.test.ts` the warm-up switch, signal and ready-frame wiring (T-371)
- `apps/game/src/pages/_page-params.test.ts` the page's comparison switch (T-371)
