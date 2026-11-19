# Shader warm-up

> **Status:** Partly built (the match's warm-up, T-393; the other scenes have none yet). Page 10 of the [engine series](index.md). Depends on [`scene-management.md`](scene-management.md)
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

## Rules

- The warm-up never changes what the first visible frame shows: nothing it adds to the scene stays in it.
- Its time is part of the loading phase: the loading overlay stays until `activate`.
- A scene that is shown with a background frame still rendering (a non-exclusive transition) warms up while the
  previous scene keeps drawing.
- Measured: the warm-up's time and the first frames' `cpuMs` after `activate` are logged in development, so a missing
  warm-up shows up as a spike.

## Open

1. Whether compiling the same pipelines once is enough across scenes that share the one renderer, or whether a scene
   with different render targets recompiles. To be measured on the real GPU when the second scene exists.

## Covers

- `apps/game/src/scenes/match/warm-up.ts` the match's warm-up frames, run through `Scene.warmUp` under the transition signal (T-393)
- `apps/game/src/engine/scenes/scene-definition.ts` `Scene.warmUp` and `apps/game/src/engine/engine.ts` the manager's `warmUp` option that calls it (T-393)
