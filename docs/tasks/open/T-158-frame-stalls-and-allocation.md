# T-158: Remove the periodic frame stall and the per-frame allocation churn

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The cause of each measured problem is found with a CDP trace and heap sampling (agent-browser: `Tracing`, `HeapProfiler.startSampling`, under the e2e lock), and recorded in this file with the call stacks:
     - (a) a 20-29 ms main-thread stall every 1 083-1 092 ms in a plain `/?match`, with or without `debug` or the fire script, outside the game's sim and render measures
     - (b) about 16 MB/s of JS heap growth during a plain match, which breaks the no-allocation-per-frame rule (AGENTS.md)
     - (c) a 191 ms freeze about 1 s after load
     - (d) the owner's stutter after firing or when the projectile appears
  2. Each cause is fixed. Long work leaves the frame or is spread over frames, per-frame allocations are pooled or hoisted, and first-use compiles (projectile, explosion, debris and splash materials or pipelines) join T-138's warm-up. Nothing is allocated per frame or tick, and every pool has an owner.
  3. A Bun or e2e check fails if a match's steady state allocates. For example, heap growth over 10 s of a local match under a set bound, measured in the dev browser.
  4. **Orchestrator's real-GPU re-measure in Claude in Chrome:** a plain match and a `script=fire&shots=3` match each run 10 s with no rAF interval above 12 ms after the first 3 s, and JS heap growth stays under 1 MB/s. `test:e2e`, `test:classic` 10/10 and the completion line all pass.
- **Attempts:** 2/3
- **Depends on:** T-138, T-150, T-155

## Objective

The owner reports (2026-11-07) that the game sometimes stutters, mostly after firing or when the projectile appears. The orchestrator's Chrome measurement on the real GPU (RTX 3070, 240 Hz, window in front, HEAD `5ec5c77`):

- **Normal frames:** p50 4.2 ms.
- **The periodic stall:** a 20.8-29.2 ms rAF gap every ~1 085 ms, in `/?match&debug&script=fire`, in `/?match&script=fire` and in plain `/?match`. During those gaps the `botzin:sim` measure stayed at most 0.3 ms and `botzin:render` at most 1.4 ms, so the time goes outside the frame callback.
- **No GC link:** the heap drops (~25 MB every ~1.5 s) do not line up with the stalls.
- **Heap growth:** about 160 MB per 10 s.
- **Early freeze:** one long task of 191 ms at ~1 s after load.
- **Baseline:** a 404 page on the same server shows no periodic stall.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

Method: CDP trace, CPU profile and heap sampling (`work/t-158/profile.ts`, `summarize.ts`, `heapattr.py`, `heapleaf.py`, `heaptree.py`; raw runs `big|fire|load|plain|base|a*|m*`), through agent-browser on the worker's SwiftShader browser (cannot show real-GPU timings, can show causes). Worker 2026-11-08.

### (c) the freeze about 1 s after load, and half of (d): a GPU read-back per nameplate texture

- **Stack** (`work/t-158/fire.cpuprofile.json`, long task at 1 053 ms, 737 ms on SwiftShader): `GPUQueue.copyExternalImageToTexture < _copyImageToTexture three_webgpu.js:54497 < updateTexture :54320 < updateTexture :60309 < updateTexture :23649 < _createBindings :22692` (first plate) and `... < _update :22753` (later plates). 1 342 of 1 400 samples in the task.
- **Wrapper log** (`fire.page.json`, `ev`): `copyExt` of a 56x25 `HTMLCanvasElement` 342 ms at 1 310 ms, then 64x25 canvases 208 ms at 6 717 ms and 172 ms at 10 564 ms (each a health change); every image or `ImageBitmap` copy takes 0 to 12 ms.
- **Cause:** `drawPlate` (`apps/game/src/renderer/nameplate.ts`, was line 94 `document.createElement('canvas')`, `getContext('2d')`, `new CanvasTexture(canvas)`) drew each plate on a GPU-accelerated 2D canvas, and uploading it made Chrome read the canvas back from the GPU and wait for it. It ran on the first plate and again on every health change (`set` made a new texture each time).
- **Fix:** the bar is solid integer rectangles, so `drawPlate` now writes the pixels into a `DataTexture`'s own bytes (rows bottom first, as the canvas path flipped them), reuses the texture while the plate keeps its size and rewrites it in place on a health change, and keeps the glyph mesh when only the health changed. After it, no canvas copy over 1 ms (`a3.page.json`, `f3.page.json`: only the font atlas, 0 ms, a `willReadFrequently` CPU canvas).

### (d) the other halves: first-use compiles and the weapon, plate and effect pipelines

- **Evidence:** `fire.page.json` `createRenderPipeline` events during play: `singlecannon_443` at 7 084 ms (the projectile), `blue_362` and `lenz_363` at 10 026 ms and `shockwave_384` at 10 562 ms (the projectile's and explosion's shapes), the particle layers at their first particle; each one first builds its TSL node graph in JS (`build < getChildren < setup`, 40 to 80 samples at 0.2 ms) in a frame of play. The same events show two more at about 7.5 s in a plain match (the turn's start): the nameplate glyph pipeline (a bot's `opacity` is 0 until its fade-in, so its plate is not drawn before) and one flat-colour lit shape (see Residual).
- **Cause:** every effect object is hidden (`visible = false`, particle layers `instanceCount = 0`) until it is used, so T-138's warm-up (two `draw` calls and a queue drain) never drew them.
- **Fix:** `SingleCannonEffects.warm`, `ParticleLayer.prime`, `MatchSceneObjects.warm` (sun flare and smoke trail), `MatchStatics.warm` (one static of each shape at every detail level), `Nameplates.warm`, and the warm-up block of `match-engine.ts` draw one frame with a zeroed instance in every particle layer, one shockwave, debris and projectile shape, one mounted weapon clone, the plain ball, the flare, the trail and the plate text in view and never culled, then put every object back. After it, the effect pipelines are created at load (`a9.page.json`: `debris_369`, `blue_362`, `shockwave_384`, `lenz_363`, `singlecannon_419` at 1.2 to 1.4 s) and none during play.
- **Residual (HYPOTHESIS):** one pipeline, `renderPipeline_MeshBasicNodeMaterial_26` (flat colour, lit by the sun, attributes `normal` and `position` only; WGSL in `a7.page.json`), is still created at about 7.5 s, when the turn starts and the camera moves; seven static detail levels become visible then (`moai-Detail-3`, `ribon-detail32/64`, `skull-detail128_*`, `woodbridge-detail2_*`). Warming the statics, the weapon, the ball, the flare and the trail did not remove it. Not found; a first-use compile of one material remains.

### (b) the heap growth, and (a) the periodic stall

- **Heap, per tick (fixed):** the bus replaces `state.match` every tick, so `Hud` and `ClassicHud` re-rendered their whole React trees 31 times a second. Heap sampling (`plain.heap.json`, 68 MB over the run): `PureHud` 7.9 MB, `GuiText` span creation `gui-text.tsx:86` 7.5 MB and `:50` 5.4 MB, `MatchPanel` 6.9 MB, `PureClassicHud` 4.5 MB, `jsxDEV` 30 MB in total; about half of all allocation. Fix: `useGameStateWhere` (`shell/use-game-state.ts`) keeps the previous match while `classicSame` / `panelSame` (`shell/hud-same.ts`, sharing `hud/classic-text.ts` with the markup) say it shows the same text; `ClassicHud` is `memo`; the dev panel's tick counter refreshes every 8 ticks; `Field`, `HealthRow`, `ShellPanel`, `GuiText` are `memo` with stable callbacks. Allocation per 10 s after the fixes: `PureClassicHud` 4.5 MB to under 0.1 MB.
- **Heap, per frame (reduced, not removed):** `base.heap.json` and `m2.heap.json`: of 12.5 MB sampled in a manual-clock match, 8.1 MB is `pipeline.render` and 1.5 MB `nameplates.render`, almost all inside three.js (`updateForRender`, `_update` uniform and binding updates, `RenderObjects.get`, `getCacheKey`, boxed floats in matrix maths), per drawn object. Ours were hoisted: `blendPose` per entity (`blendPoseInto`), a `Set` per frame, the plate's cache key string, `Map` and array literals in `effects.render`, `Math.hypot` boxing in `thread-pose.ts`, `terrainBlocks` and the closure in `terrainHeight`, `selectDetailSize`'s `entries()` iterator.
- **Measured:** positive heap rises over 10 s after the first 6 s (`e2e/allocation.ts`): a real-clock match 4.7 to 5.0 MB/s before (traces `plain`, `fire`), 1.4 to 1.7 MB/s after; a manual-clock match (frames only) 89 to 103 KB per drawn frame, of which about 85% is three.js. At 240 Hz that is 21 to 25 MB/s from the frame alone, which is the owner's 16 MB/s, so the oracle's item 4 bound (under 1 MB/s) will not be met until the renderer draws fewer objects per frame; see Questions.
- **(a), HYPOTHESIS supported by arithmetic, not observed:** the 20 to 29 ms stall every about 1 085 ms is the V8 young-generation scavenge. V8's young generation is at most 16 MB per semi-space; at 16 MB/s of allocation it fills about once a second, and a scavenge that copies the live React and three.js objects takes 20 to 30 ms on the main thread, outside the frame callback, so `botzin:sim` and `botzin:render` stay small. The SwiftShader traces cannot show it: they run at 10 frames a second and allocate 1 to 3 MB/s, with 3.8 ms scavenges (`fire.trace.json`, `V8.GCScavenger`). The orchestrator's "no GC link" compared 250 ms heap samples with the stall times, which cannot see a scavenge. The re-measure in item 4 tells.

- **Orchestrator review (2026-11-08), partial landing.** Re-ran `pnpm --filter @botzin/game test`: 440 pass. Read the worker's logs: `work/t-158/e2e.log` (139 ok, 0 fail, including the new `allocation` check) and `classic1.log` and `classic2.log` (10/10).
  - **Fixed:** (c), the nameplate GPU readback freeze.
  - **Mostly fixed:** (b), from about 5 to about 1.5 MB/s in a real-clock match (the HUD re-rendered 31 times a second).
  - **Partly fixed:** (d), effect pipelines are now warmed at load, but one lit pipeline still compiles at turn start.
  - **Open:** (a), the periodic stall. The young-generation scavenge is a `HYPOTHESIS`. About 95 KB per frame remains, mostly three.js per-object work in `pipeline.render`.
  - The task stays open for attempt 2 and the orchestrator's real-GPU re-measure (item 4).

- **Orchestrator real-GPU re-measure after `5417ed1` (2026-11-08, Claude in Chrome, RTX 3070, 240 Hz, window in front, plain `/?match`, 10 s): item 4 FAILS.**
  - **The periodic stall is unchanged:** 24.9-29.2 ms every 1 083-1 092 ms; p50 4.2 ms.
  - **Heap growth is 10.06 MB/s** (down from about 16). At 240 Hz the ~95 KB per frame dominates.
  - **The stall is probably not a scavenge:** the allocation rate fell by about a third, and the stall period did not move at all, which argues against the young-generation scavenge `HYPOTHESIS`. Attempt 2 should look for a fixed 1 088 ms (34 x 32 ms tick) periodic job, such as audio scheduling, HUD timers, net or stat polling, or a texture or buffer upload. Record a trace on a real GPU if SwiftShader hides it. The orchestrator can capture the trace in Chrome on request.

- **Orchestrator real-GPU isolation of (a), 2026-11-08 (Claude in Chrome, RTX 3070 `nvidia/ampere`, Linux, 240 Hz, window in front, muted, no input):**
  - **Dev `/?match`:** p50 4.20 ms; stalls of 21-37 ms at a 1 085-1 120 ms period. Heap drops (scavenges, about 26 MB) came at 680, 2 732, 4 419 and 7 086 ms, all in normal 4.2 ms frames; the stalls came at 1 049, 2 136, 3 232 ms and so on. **The stall is not garbage collection.** Allocation by summed positive heap deltas: 12.55 MB/s.
  - **Production build (`astro build` + `astro preview`) `/?match`:** the same stall every ~1.09 s (25-37 ms), and a `setInterval(,1)` probe kept ticking through every stall (largest gap 4.8 ms). **The main thread is idle during the stall:** it is frame back-pressure in the GPU process or compositor. Allocation: 2.49 MB/s (the dev build inflates it about five times).
  - **Bare WebGPU clear loop on the 404 page** (no three.js, no game; one render pass that clears the canvas each rAF): **the same stall**, 25-34 ms every ~1.11 s, with `alphaMode` `opaque` or `premultiplied` and at full or half canvas size. **Bare WebGL2 clear loop and a plain rAF loop:** no interval above 20 ms in 8 s.
  - **Conclusion:** (a) is Chrome's WebGPU presentation path on this host (Dawn on Linux with the NVIDIA driver), not the port. No change in `apps/game` can remove it. Oracle item 4's "no rAF interval above 12 ms" cannot pass on this host as written; the owner decides (Questions 2). Item (b) stays: 2.49 MB/s in production is still above 1 MB/s.

## Questions

1. **Item 4's heap bound (under 1 MB/s) needs a decision.** After the fixes the port allocates about 90 to 100 KB per drawn frame in the dev browser, about 85% of it inside three.js's own per-object work in `pipeline.render` (uniform and binding updates, cache keys, boxed floats; about 27 draw calls, so about 3 KB per object per frame). At 240 Hz that is about 22 MB/s, so a per-frame allocation under 1 MB/s needs a rewrite of how many objects the renderer draws (batching or instancing the statics and per-object uniform nodes) or a lower frame rate; neither is a hoist. Options for the orchestrator: (a) accept a per-frame bound near today's value and re-measure item 4 on the real GPU to see whether the stall is gone anyway (the stall is the scavenge, whose period is set by the allocation rate, so halving the rate doubles its period but does not remove it); (b) queue a task that cuts the per-object work (for example, one shared `onObjectUpdate` per frame instead of one per material, and merging the statics' meshes). The worker recommends (a) first, then (b) if the re-measure still shows a stall.
   - **Answer (orchestrator, 2026-11-08):** (a) was done; the real-GPU re-measure still shows the stall and 10 MB/s. The bound stays at 1 MB/s because the owner's MVP stop condition names it. Attempt 2 does (b) in this task: cut three.js per-object allocation (shared per-frame updates, merged or instanced statics, cached uniform and binding work) until item 4 can pass, without changing what is drawn. Write paths for attempt 2: `apps/game/src/renderer/**`, `apps/game/src/effects/**`, `apps/game/src/audio/**`, `apps/game/src/debug/**`, `apps/game/e2e/allocation.ts`, `work/t-158/`, this file. `apps/game/src/match/**`, `net/**` and `shell/**` belong to T-159 while it runs: if the stall's cause is there, write the fix plan in `docs/mail/T-158.md` and stop that part.

2. **(owner, asked 2026-11-08) Item 4 and the MVP stop condition 3 vs a WebGPU stall from the browser.** A bare WebGPU clear loop with no game code stalls 25-34 ms every ~1.1 s on this host; WebGL2 does not (Notes, "real-GPU isolation"). Options: (a) item 4 excludes the periodic stall that the bare WebGPU baseline also shows, measured side by side, and still fails on any other interval above 12 ms; (b) measure item 4 on another host, OS or Chrome build (for example Chrome Canary, or Chrome with the Vulkan or ANGLE flags) where the bare loop does not stall; (c) keep it as written, which the port cannot pass on this host. Also: is item 4's heap bound measured on a production build (2.49 MB/s now) or the dev build (12.55 MB/s)?
   - **Owner answer (2026-11-08):** note the WebGPU presentation stall and skip it for now; MVP features come first. The heap bound is measured on a production build (`astro build` + `astro preview`), now 2.49 MB/s against the 1 MB/s bound. The rest of T-158 waits until the MVP features land.

## Attempt log

### Attempt 1: 2026-11-08, re-analyst (Sonnet), continuing an interrupted worker's traces and edits

- **Tried:** analysed the earlier worker's traces (`work/t-158/*.trace.json`, `*.heap.json`, `*.cpuprofile.json`), kept its nameplate read-back fix and its HUD memoisation (each justified above), and added: the equality-cached bus selectors (`useGameStateWhere`, `hud-same.ts`) with `memo(ClassicHud)`, per-frame hoists (`blendPoseInto`, `present` set, plate key fields, `effects.render` arrays, `Math.hypot`, `terrainHeight` closure, `selectDetailSize`), and warm-up of the effects, weapon, plate text, flare, smoke trail and statics' detail levels; wrote `apps/game/e2e/allocation.ts` (item 3) and registered it in `e2e/run.ts` (dev pass and `--mode allocation`).
- **Oracle:** items 1 to 3 PASS; item 4 is the orchestrator's. `pnpm --filter @botzin/game test` 440 pass; `test:e2e` PASS (`work/t-158/e2e.log`, includes both allocation checks: 1.64 MB/s and 92.4 KB per frame); `test:classic` 10/10 twice (`work/t-158/classic1.log`, `classic2.log`); `pnpm lint`, `format:check`, `typecheck`, `test` all pass (after the lint fixes the unit tests and the allocation mode were re-run, the full `test:e2e` and `test:classic` were not).
- **Output:** real-clock allocation 4.7 to 5.0 MB/s before, 1.4 to 1.7 after; no canvas read-back over 1 ms after load; effect pipelines created at load (1.2 to 1.4 s) instead of at the first shot (7 to 10 s).
- **Not done:** (a) is a HYPOTHESIS (young-generation scavenge) that SwiftShader cannot show; one first-use pipeline (flat lit shape) at about 7.5 s remains unidentified; the per-frame allocation is three.js's and is above item 4's bound (Questions).
- **Learned:** the periodic stall's period matches `semi-space / allocation rate`; `performance.memory` is precise in the test browser; manual-clock frames isolate the per-frame cost from the per-tick cost at any frame rate.
- **Next:** the orchestrator's real-GPU re-measure (item 4); then Questions 1.

### Attempt 2: 2026-11-08, re-analyst (Sonnet), stopped early

- **Tried:** (1) code audit for a periodic job: only `setInterval`s are the dev inspector (debug only) and the net pump (rollback rooms only); no `tick % N`, no 1 088 constant; audio exists only after a gesture. Nothing periodic found in `renderer/`, `effects/`, `audio/`, `debug/`. (2) Re-measured per-frame allocation in a manual-clock match (`work/t-158/p1.*`, `p2.*`): 12.77 MB over 135 frames, about 95 KB per frame for 27 draw calls (about 3.5 KB per draw call). Largest sinks are all in three's per-object `renderObject` path: `updateForRender` 1.2 MB, `_update` bindings 2.0 MB, `updateAttributes` 0.6 MB, cache keys (`getDynamicCacheKey`, `getCacheKey`, `cyrb53`, `_getChildren`) about 1.3 MB, `Matrix4.invert` (normal and model-view matrices) 0.6 MB. Ours: `bot-animator.pose` 0.28 MB, `nameplate-rules.terrainBlocks`/`terrainHeight` 0.34 MB, `singlecannon-effects.render` iterators 0.34 MB, `match-statics.update` 0.11 MB, about 9% in all.
- **Not done:** no code changed. The stall is not found (SwiftShader cannot show it; the trace request is in `docs/mail/orchestrator.md`). Per-frame allocation is unchanged at about 95 KB.
- **Learned:** under 1 MB/s at 240 Hz is 4 KB per frame; with three's per-draw cost of about 3.5 KB that allows about one draw call, so item 4 cannot pass by hoisting. Candidates: a `BundleGroup` for the statics (needs a check that per-frame uniforms and detail switching still work), or fewer draw calls by merging. Hoisting our 9% saves about 9 KB per frame. The bound or the frame rate cap needs an owner decision. `agent-browser` lives in `apps/game/node_modules/.bin` (not on PATH); ad-hoc sessions set `AGENT_BROWSER_ARGS=--mute-audio` (owner rule 2026-11-08).
- **Next:** the real-Chrome trace; then either a `BundleGroup` spike for statics or accept a frame-cap decision.
