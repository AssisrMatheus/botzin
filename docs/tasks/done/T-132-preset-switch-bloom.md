# T-132: Preset switching lifecycle with bloom as the first Modern feature

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0018, Decision 7 (e), every numbered item, verbatim (`docs/adr/0018-graphics-presets.md`).
- **Attempts:** 1/3
- **Depends on:** T-128, T-130

## Objective

Prove a Classic to Modern to Classic switch returns every resource to its baseline, with selective bloom as the first Modern feature. After the MVP.

## Done when

- [x] Every item of ADR 0018 Decision 7 (e) passes (item 5 with unlocked clocks, owner decision 2026-11-09)

## Notes / evidence

## Questions

## Attempt log

### 2026-11-07 orchestrator: on hold

On hold during the MVP push (owner, 2026-11-07).

### 2026-11-09 attempt 1 (re-analyst, Sonnet): code written, e2e not yet runnable

Built: `renderer/features/bloom.ts` (feature over MRT `emissive`, named `bloom` node, 11 owned targets), `bloom-params.ts`
(lever group `bloom`, bound in `debug/levers.ts`), `scene-pass.ts` (`emissive` param sets MRT `{output, emissive}`),
`pipeline.ts` (`setFeatures`, `ownedResources`, `describe().mrt/features`; the scene pass and the additive pass are one
replaceable unit, the replaced one is disposed after the next frame draws, ADR 0018 Decision 5), `pipeline-stages.ts`
(`remove`), `packages/graphics-presets` (bloom in schema, `modern.json`, `resolve` accepts base `modern`),
`e2e/presets.ts` (items 2, 3, 4 via console commands only).

Checks run: `bun test` features + pipeline + graphics-presets pass; tsc, eslint, Prettier clean on touched files;
`classic.ts --rows 2,10` PASS. Row 1 FAILs (255 LSB) and also FAILs with `pipeline.ts` swapped back to HEAD, so it comes
from other workers' uncommitted renderer changes (nameplate, T-165), not from this work (no golden touched).

Blocked: `match.preset('modern')` and the full `resources()` live in `match-engine.ts`, off-limits to this worker. The
exact change is in `work/t-132/match-engine.change.md`. Until it lands, `e2e/presets.ts` and items 2-6 are unrun and
bloom has never drawn on a GPU (HYPOTHESIS: MRT `emissive` works for every material the match uses; unproven).
Item 1 has only the GPU-less Bun part (`features/bloom.test.ts`); the `renderer.info.memory` part is item 2's check.
Next worker: apply the change, run `e2e/presets.ts`, fix what it shows.

### 2026-11-09 attempt 2 (re-analyst, Sonnet): wired, ran e2e; item 2 FAILs by a one-time warm-up

Applied the approved `match-engine.ts` edits (preset command, `?preset=modern`, full `resources()`). `e2e/presets.ts`:
(3) PASS (max delta 0), (4) PASS (stage `bloom` enabled, mrt `["emissive","output"]`; Inspector Performance lists
`Bloom [ High Pass ]` and 10 blur rows with GPU ms, SwiftShader numbers only), (2) FAIL. Frames: `work/t-132/modern.png`,
`classic-after-cycle.png`, `inspector-performance.png`; records: `work/t-132/records.json`.

Finding 1: replacing the scene pass per switch leaks (programs +2, uniformBuffers +70 per cycle): r186 releases a render
object only when its material or geometry is disposed (`RenderObjects.js` `createRenderObject` `onDispose`,
`RenderObject.js:359,974`), not when a pass is replaced. Fix: one scene pass and one MRT node for the match's life,
`setEmissive` adds and removes the `emissive` attachment (`features/scene-pass.ts`). After it, textures, renderTargets,
texturesSize, total are back to baseline and cycles 2 and 3 equal cycle 1 exactly (Classic and Modern).

Finding 2 (open): Classic record 1 (after the first Modern and back) differs from record 0: programs 52 -> 72,
uniformBuffers 76 -> 146, total +95 KB; every later Classic record equals record 1; a control (3 more frames, no switch)
equals record 0. So the delta is a one-time warm-up of the first switch, not growth. The ADR says every Classic record
must equal the first exactly and that program growth from three's caching is escalated to `re-architect`, not a PASS.
HYPOTHESIS: render objects are rebuilt once under the changed context key (`RenderContext.js` `getCacheKey` hashes
texture ids) and the old ones stay cached. Not proven. Options for re-architect: accept record 1 as the Classic baseline
(amends the ADR wording), or find and release those 20 programs.

Item 6: `bun run e2e/run.ts --mode mvp` gave 0/7 PASS, every step a harness error (`window.botzin` undefined in the page), so
step 7 is unproven. Cause not found; not attributed to this work (HYPOTHESIS: the page did not load in debug mode while
other workers' renderer and `src/match` edits are in flight; `tsc` also reports errors in `src/match/frame-reader.ts`).
Classic rows 2 and 10 were not rerun after the single-pass change.

- **Orchestrator review (2026-11-09):** Attempts set back to 1/3. The second entry continued the same dispatch after
  the approved `match-engine.ts` edit; it was not a new attempt. Items 1, 3 and 4 PASS in the worker's runs; I viewed
  `modern.png`. Item 2 goes to `re-architect`, as ADR 0018 says for program growth from three's caching: after the
  first Modern cycle, Classic keeps programs 52 to 72 and uniformBuffers 76 to 146, and later cycles are flat. Item 6's
  0/7 (`window.botzin` undefined) is attributed to T-165's unfinished `match/frame-reader.ts` (tsc errors), not to
  T-132; it is rerun with the suites. Item 5 is the orchestrator's (real GPU).

### 2026-11-09 Attempt 1, re-architect continuation (item 2): item 2 PASS

Cause (three r186 source): the MRT pass draws in its own render context, because `RenderContexts.js` `get` keys a
context by `${count}:${format}:...` and `mrt.id`. `RenderObjects.js` `get` keys a render object by `[object, material,
renderContext, lightsNode]` (`_chainKeys`). A render object is freed only by its object's, material's or geometry's
`dispose` event (`RenderObject.js:358-360`, then `onDispose` in `createRenderObject`: `pipelines.delete`,
`bindings.deleteForRender`, `nodes.delete`). Turning MRT off leaves the MRT context's render objects in
`RenderObjects._renderObjects`, with their 20 programs (`Pipelines.js` `delete` releases a program only at
`usedTimes === 0`) and 70 object uniform buffers. `RenderContexts`, `Renderer` and `RenderObjects` have no public
call that frees one context's render objects.

Rejected: firing `material.dispose()` on every scene material (public API). Tried and measured: Classic went to programs
38 and uniformBuffers 51, below record 0's 52 and 76. That sweep also frees the Classic render objects that the match
warm-up builds (T-158, `match-engine.ts` warm-up), so objects would compile again the first time they show up, and
oracle (2) still FAILs. Sweeping and then warming up again would need `match-engine.ts` and a full recompile on every
switch.

Fix: `features/scene-pass.ts` `releaseEmissiveVariants(renderer)` disposes exactly the render objects whose
`context.mrt` is this pass's MRT node (`RenderObject.js:148`, `RenderContexts.js` `renderState.mrt`), through
`RenderObject.dispose()`, so three's own `onDispose` path runs. `pipeline.ts` `setFeatures` queues it on the bloom-off
path in `retired`, so it runs after one Classic frame has drawn (Decision 5 order). It reads the private
`renderer._objects._renderObjects`, the same kind of access the file already makes to `PassNode._textures`. If a
three upgrade moves these fields, `e2e/presets.ts` (2) catches it.

Records (`work/t-132/records.json`), before: Classic 52/76, then 72/146 on every later cycle. After: every Classic
record is programs 52, uniformBuffers 76, total 25488263, equal to the first; every Modern record is 83/154, total
34555816; errors []. `e2e/presets.ts` (2), (3) (max delta 0) and (4) PASS. Bun features and pipeline tests: 16 pass.
tsc, eslint and Prettier are clean on the touched files. No ADR amendment is needed: this is Decision 5 as written.
Still open: item 5 (orchestrator, real GPU), and items 6 and 7 with the suites.

### 2026-11-09 re-architect continuation (item 2, combined tree): FAIL by +27 bytes of `programsSize`; ADR amendment PROPOSED

On the combined tree (T-165 and T-176), every Classic record is equal (total 24070423). The Modern `total` is 33134734,
then 33134761 on cycles 2 and 3, and every other listed counter is equal. Probe: `work/t-132/draft/probe.ts`, with a
temporary renderer handle in `pipeline.ts` that was removed after the run; the dump is `probe.json`. The +27 is all
`programsSize` (189168, then 189187 with the bloom fix below) and comes from WGSL text length
(`Info.js` `createProgram`: `program.code.length`, counted in `total`). Unnamed uniform buffers are named
`'NodeBuffer_' + id` (`WGSLNodeBuilder.js:1398`), and two of them are rebuilt with fresh ids on each Modern entry.
The skinned bone matrices (`NodeMaterial.js:776-778` `skinning`, `Skinning.js:66` `referenceBuffer`,
`ReferenceNode.js:191` `buffer(null, ...)`) appear 19 times in one vertex program, which went from `NodeBuffer_9159` to
`NodeBuffer_16776`. Bloom's `uniformArray(bloomTintColors)` (`BloomNode.js:436`) appears 8 times. 19 + 8 = 27.

A `BloomNode` subclass that names the tint array cut the delta to +19 in a run (draft
`work/t-132/draft/bloom-named-tint.ts`). It was not kept: the skinning buffer has no naming hook in r186, so the
oracle cannot pass as written without our own skinning or a three patch. The case to exclude `programsSize` (text,
not GPU memory) and compare `total - programsSize`, with `programs` still exact, is in ADR 0018, "Amendment proposal
(2026-11-09)", marked PROPOSED and not applied. Nothing in T-165's files causes it; T-165 only moved the node-id
counter below 10000 at the first Modern entry.

Final tree (my edits are `scene-pass.ts` and `pipeline.ts` from the previous entry; `bloom.ts` is unchanged):
`e2e/presets.ts` (2) FAIL (Modern total +27; Classic equal), (3) PASS, (4) PASS twice. Classic rows 1, 2 and 10:
3/3 PASS (`work/t-132/classic-rows.log`).

- **Orchestrator review (2026-11-09): items 1-4, 6 and 7 PASS; partial commit; item 5 open.** The owner accepted
  ADR 0018's `programsSize` amendment. The orchestrator check change in `e2e/presets.ts` `RECORD` compares
  `total - programsSize`, and item 2 fails if `programsSize` is not a number. Final tree (`work/s-0109b/`):
  `presets.log` items 2, 3 and 4 PASS; Classic 10/10; e2e exit 0; MVP 7/7 (item 6); completion line exit 0 (item 7).
  Open: item 5, bloom's on-minus-off GPU ms at the ADR 0012 reference clocks on the real GPU (orchestrator, headed
  browser, the owner brings the window to the front).

### Attempt 1, item 5 tooling (2026-11-09, no Attempts bump)

`apps/game/e2e/perf.ts` now, after the existing measurement (verdicts and numbers untouched), runs three idle phases at the
reference clocks (a second `collectClocks`): Classic, `match.preset('modern')`, Classic; 300 attributed GPU samples each
after a 60-frame warm-up (`performanceGpuCount`, `performance().timestamps`). It prints `bloom on-minus-off GPU ms: X`
(Modern mean minus the mean of the two Classic phases; median too), the Classic before/after mean, p50 and p95, the
per-phase fps and the clock errors. `--real-display` (`browser.ts` option `realDisplay`: keeps DISPLAY and
WAYLAND_DISPLAY, headed, args `--mute-audio --enable-unsafe-webgpu --ozone-platform=wayland --enable-features=Vulkan`)
sets the title `botzin-perf`, waits up to 30 s for `visibilityState` visible and rAF above 100 fps, prints the fps, then
measures. Default mode (SwiftShader) takes 40 samples per phase (a cap of 120 frames) and prints NaN because SwiftShader
has no GPU timestamps (0 samples); its numbers mean nothing. Default run: `work/t-132/perf/default.log` (lines present;
its FAIL is the existing one: no `--native`, no hardware adapter). tsc, eslint and Prettier clean. `--real-display` not run.
The shot is not fired in the bloom phases (idle scene).

- **Item 5 tooling (2026-11-09):** `e2e/perf.ts --real-display` (with `browser.ts` `realDisplay`) records bloom's
  on-minus-off GPU ms at the reference clocks. The orchestrator fixed four `restrict-template-expressions` lint errors
  in it. Not measured yet: the headed real-display `open` hung twice, and Claude in Chrome could not load localhost.
  The owner restarts the machine. See the handoff `2026-11-09-orchestrator-parallel-t132-t180.md`.

### Item 5, real-GPU measurement (2026-11-09, orchestrator)

- **Route:** Claude in Chrome in this Linux host's Helium (`list_connected_browsers`: Linux, in use), RTX 3070
  adapter, dev server `localhost:4321`, `/?match&debug`, viewport 2693x1338 at DPR 1, idle `active` scene, tab in
  front on the owner's high-refresh monitor (235 fps). Headed agent-browser (`perf.ts --real-display`) hung at `open`
  again (os error 11); its Chrome command line also carried the SwiftShader WebGPU flags (`--use-webgpu-adapter=swiftshader`), a
  likely cause (HYPOTHESIS). The phase loop is `perf.ts`'s, run in the page after a fresh reload (owner asked), with
  a 120-frame warm-up, 300 samples per phase and a 90000-frame cap. Helium resolves a GPU timestamp only every 100 to
  180 frames, and fewer with bloom on.
- **Result:**

  | Phase          | Samples | Mean ms | p50 ms | p95 ms | fps   | Graphics clock (median) | Memory clock min |
  | -------------- | ------- | ------- | ------ | ------ | ----- | ----------------------- | ---------------- |
  | Classic before | 300     | 0.5127  | 0.4903 | 0.6387 | 235.6 | 1455 MHz                | 5001 MHz         |
  | Modern (bloom) | 87      | 1.3034  | 1.2954 | 1.4824 | 235.0 | 1995 MHz                | 7001 MHz         |
  | Classic after  | 300     | 0.5981  | 0.5812 | 0.8451 | 235.2 | 1515 MHz                | 5001 MHz         |

  **Bloom on-minus-off: +0.748 ms mean, +0.760 ms median** (off = mean of the two Classic phases).

- **Clocks:** not locked (`nvidia-smi -lms 200` logged; `work/t-132/perf/helium/clocks*.csv`). They left ADR 0012's band:
  P0 at 1305-2010 MHz, memory down to 5001 MHz. **The owner accepted unlocked clocks for this item (2026-11-09).**
  Modern ran at higher clocks than Classic, so the bloom delta is, if anything, an underestimate.
- **Classic unchanged:** resources and the readback are identical after the switch (`e2e/presets.ts` items 2-3 on
  this tree, `work/s-0109d/presets.log`). GPU ms before/after: 0.513/0.598 here at unequal clocks; 0.544/0.542 in an
  earlier capped run on the long-running page (17 and 9 samples). Read as clock noise, not a lasting cost.
- **T-132 done.**
