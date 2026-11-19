# T-374: Cut the per-frame allocation three.js makes inside our render calls, without a rewrite

- **Goal:** G1
- **Agent:** re-analyst (re-architect validator)
- **Oracle:** PASS when all of these hold, on the real GPU, through `tooling/run-record`:
  1. The allocation gate's engine bytes (`ok RECURRING engine` entries, `bun run e2e/run.ts --mode dev --only allocation`
     from `apps/game`) fall from the baseline in `work/t-360/alloc/report.md` (about 58 KB/frame real clock, 42 KB
     manual) by every item below that lands, each measured on its own as a before and after pair, and no port-code site
     is added.
  2. Classic 10/10 with no re-bless, `test:e2e` (match mode) and MVP pass; frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-368

## Objective

The renderer triggers as little three.js per-frame allocation as it can without forking three.js or rewriting the
pipeline (owner, 2026-11-17: "try to avoid it without a big rewrite or workaround").

## Done when

- [ ] E2: three.js upgraded to r187 (PR #35120, "Bindings: avoid cache key allocations in `_update()`"), the AGENTS.md
      reference tag and `apps/game/package.json` moved with it, or a `pnpm patch` of that commit until the upgrade
- [ ] E1: the three overlays (radar, wind arrow, nameplates) re-render their scenes only when their input changed
      (`radar.ts:607` already computes `changed`), and, if the measurement says it pays, composite their targets as TSL
      samples in `render-kit/stack/features/output.ts` instead of six extra `renderer.render()` calls
- [ ] E5: the projected shadows render a slot only when it changed
- [ ] E3, measured first: a `BundleGroup` for the static world (statics, interiors), or merged draws per material, only
      if the frames stay equal and the change is small; otherwise recorded as not taken, with the numbers
- [ ] Each item's before and after engine bytes recorded in the Attempt log

## Notes / evidence

- Source: `work/t-360/alloc/report.md` (a) and (c) E1-E5; engine leaves `work/t-360/alloc/engine-real-cur1.txt`.
- Why three.js allocates per frame (r186 WebGPU renderer): each `renderer.render()` recomputes a per-scene cache key
  (`NodeManager`, `lightsNode.getCacheKey(true)`, walking the node graph with a new `Set`, arrays and
  `Object.getOwnPropertyNames` in `Node._getChildren`), builds a render pass descriptor in `beginRender`, and
  `Bindings._update` builds a cache-key string per binding per object per frame; the render list's sort uses work
  arrays. The node system finds out whether anything changed by recomputing string keys instead of tracking dirty
  flags, which is simple and correct for any scene but allocates. Upstream has started removing it (PR #35120 in r187).
- E4 (drawing the additive particles in the main pass) supersedes ADR 0022 and is not in this task.
- Owner, 2026-11-17 (Q-T360-engine): the gate keeps waiving three.js internals for now; reduce them where it is cheap.

- **Owner, 2026-11-17:** do the r187 upgrade and the overlays now. The orchestrator's plan: the upgrade first (it touches
  every render; Classic must show no frame change), then the overlays drawn into their own targets, composited in the
  output stage as texture samples and re-rendered only when their inputs change (change tracking is a few dozen
  number compares in a preallocated array; a skipped render saves ~4 KB and a render pass; savings come from frames
  where the camera is still).

- **E6, found 2026-11-17 (orchestrator):** three.js re-uploads every attribute marked `DynamicDrawUsage` on every render,
  not only when its version changes (`renderers/common/Attributes.js:162` in r187; the same line in r185 and r186). The
  port marks six: `packages/terrain-view/src/terrain-factory.ts:90,96` (the terrain's level-of-detail positions and
  index, which change only when the level of detail changes), `render-kit/stack/sky.ts:422-423` (ban positions and
  alphas), `renderer/decals.ts:109-111`, `renderer/lightning.ts:214`, `effects/singlecannon-effects.ts:533-541`. Each
  re-uploads every frame whether or not it changed. Fix: drop `DynamicDrawUsage` where the data changes rarely and
  rely on `needsUpdate` (version); measure upload bytes and engine allocation before and after.

## Questions

## Attempt log

### r187 docs re-check: 2026-11-17, re-analyst (Sonnet)

Re-checked `docs/best-practices/threejs.md` against `apps/game/node_modules/three` 0.187.0 and the r187 release notes.
No attempt counted (docs only). All `/r186/` GitHub links moved to `/r187/` (every target exists at r187, checked with
`gh api contents ...?ref=r187`); "r186" and "0.186.1" became r187 and 0.187.0.

- No API name on the page was renamed or removed (`PostProcessing` stays a deprecated alias of `RenderPipeline`,
  `Three.WebGPU.js:15-17`; `ProxyNodeMaterial` is not on the page).
- Behaviour claims rewritten: `setUsage(DynamicDrawUsage)` is not ignored (`Attributes.js:162` re-uploads every
  render); the numeric-count compute guard exists only while `allowEarlyReturns` is true and `workgroupBarrier()`
  turns it off (`ComputeNode.js:222`, `BarrierNode.js:37`); `renderer.compute(node, dispatchSize)` throws for nodes
  made with `compute(...)` (`Renderer.js:3238-3242`); `StorageBufferAttribute.dispose()` now frees its GPU buffer
  (`Attributes.js:144-150`, PR #34664), so a storage buffer needs an owner that disposes its attribute;
  `TextureSource.getSize` no longer writes `undefined` (`TextureSource.js:97`), so the T-327 `Vector3` Tagged-field cause
  is gone in r187 (re-measure; `docs/research/hud-allocation.md` still describes r186).
- Moved line numbers: ComputeNode, WebGPUBackend, Renderer, Backend, TimestampQueryPool, Bindings, Geometries,
  inspector, builtin and atomic node references.
- Not rechecked: the other PR #35120 effects (that is this task's E2 measurement).

### Attempt 1: 2026-11-17, main loop

- **E2, r187 (committed `b7eb461`):** three and `@types/three` 0.187.0 (the latest release; no r188 on npm or GitHub).
  Classic 10/10 with no frame change, `test:e2e` 231 ok (`work/runs/2009b95-8384241308ef5aa3/`). Allocation per frame:
  real clock 55.5-57.3 KB to 50.4 KB, manual 41.3-42.2 KB to 37.0 KB.
- **E1, overlays in the output stage:** `render-kit/stack/overlay-layers.ts` (three layers, bottom first: nameplates,
  wind arrow, radar), composited by the pipeline's output stage over the encoded frame as texture samples
  (`src + dst * (1 - src.a)`, the former composite draws' blend). The radar, wind arrow and nameplates render only their
  own target and show it on their layer; the three composite draws are gone. The match renders the overlays before
  `pipeline.render()`; `stack.readFrame(width, height, layers)` composites only the masked layers (the match's capture:
  the nameplates, as it always held). Allocation per frame (`work/runs/b7eb461-b290c5f330672053/t374-ovl-e2e`): real
  50.4 to 42.8 KB, manual 37.0 to 29.8 KB; `test:e2e` 231 ok.
- **Gate failure and its cause (Classic row 1):** the shot view differed from its golden in 216 pixels of the
  nameplate's glyph edges (215 by 1 LSB, one by 2; the row allows 1). The former path blended with the GPU's fixed-point
  hardware blend into the 8-bit target; the shader blend runs on the unquantised frame. Rounding the destination to 8
  bits in the shader shifted 83 000 pixels by 1 LSB instead (the GPU's unorm conversion differs from `floor(x*255+0.5)`),
  so it was reverted. Evidence: `work/t-374/row1-{golden-crop,now-crop,diff-x120}.png`.
- **Owner, 2026-11-17:** re-bless the shot golden. Done with `classic.ts --rows 1 --bless`
  (`work/runs/b7eb461-*/t374-ovl-bless`), tick0 restored byte-identical from the backup
  (`work/t-091/golden-backup-2026-11-17-t374/`); the new shot golden differs from the old in exactly those 216 pixels
  (bounding box x 605-671, y 264-276), viewed.
- **r187 docs re-check (Sonnet re-analyst):** `docs/best-practices/threejs.md` re-checked against the r187 source;
  links and line numbers moved; behaviour claims rewritten where r187 differs (DynamicDrawUsage uploads, storage buffer
  disposal, compute dispatch size, early-return guard). Two claims spot-checked by the orchestrator
  (`Attributes.js:162`, `Renderer.js:3238-3242`).
- **E1, change gating (main loop):** each overlay redraws its target only when something its drawing reads changed or
  the output's size did, and keeps the last drawing otherwise: the radar reuses its `changed` check; the wind arrow's
  `pose3d` reports changes (HUD camera, pose, light); the nameplates compare 171 inputs in a preallocated
  `Float64Array` (view and projection matrices, camera position and look, screen and box, each plate's anchor and
  opacity) and force a redraw after the glyph rebuild and after the warm-up (whose drawing has every plate culled).
  Allocation per frame: real 43.3 to 40.4 KB, manual 29.8 to 22.2 KB (`work/runs/*/t374-gate-alloc2`). Classic 10/10
  (`work/runs/7178a46-09bcc1a906c58a51/t374-gate-classic.result`); `test:e2e` 230 ok on that key, the two app-wide
  allocation checks and the real-time loop check failing; the latter failed again alone and passed on the next run.
  Its cause is outside this task: the sim stores the tick fraction as `f32`, which rounds any fraction above
  `1 - 2^-25` to 1.0 (filed as T-375; the check now prints the alpha range it saw).
- **Totals so far:** three.js allocation per frame, real clock about 56 to 40 KB, manual about 42 to 22 KB.
- **E6, `DynamicDrawUsage` dropped (main loop):** the terrain's level-of-detail buffers
  (`packages/terrain-view/src/terrain-factory.ts`), the sky's bans, decals, lightning and the cannon's splash already
  bump their version when their data changes, so the flag's only effect on WebGPU was a re-upload every render (for the
  terrain, of the whole capacity, since its partial-update ranges are cleared after each upload). Classic 10/10 and
  `test:e2e` 230 ok on `work/runs/e0ca1e9-ebe82bb6250eff9a/` (the real-time check failed on T-375's alpha of exactly 1).
  Allocation per frame barely moves (real 40.4 to 39.4 KB, manual 22.2 to 21.9): the gain is GPU upload bandwidth.
- **Left in this task:** E5 (projected shadows render a slot only when it changed) and E3 (measure a bundle or merged
  draws for the static world).
- **Leak fix (worker in `work/wt/t374leak`, reviewed and committed by the main loop, 2026-11-19):** the T-360 closing
  presets run on `324310e` leaked one screen-sized texture (about 12 MB) per Classic to Modern to Classic switch,
  bisected to `7178a46`. `scene-pass.ts` spliced the emissive attachment out of `target.textures` before
  `target.dispose()`, and three destroys only the textures listed when the dispose event fires. The target is now
  disposed first when emissive turns off; `features.test.ts` pins it (seen to fail without the fix). Presets and reload
  passed in the worker's worktree.
