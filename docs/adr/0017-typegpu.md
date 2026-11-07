# 0017. TypeGPU: not adopted for the MVP; three.js r186 does GPU compute and GPU timing, TypeGPU only on a named trigger

- **Status:** Proposed (T-118, 2026-11-07). Needs an independent `re-architect` review (`adr/index.md`).
- **Date:** 2026-11-07

## Context

- **Owner request, 2026-11-07 (T-118):** decide how TypeGPU is set up beside three.js `WebGPURenderer`, for compute
  kernels and GPU timestamp queries. **Owner priority, same day (`mail/T-118.md`, `AGENTS.md` "TypeGPU
  references"):** "three.js is preferable over typegpu". Use three.js r186 (TSL compute nodes, storage buffers,
  `trackTimestamp` and the Inspector) by default, and adopt TypeGPU only for a job three.js cannot do, with the reason
  cited. If the MVP has no such job, the decision is "not adopted now" and this ADR names the trigger for revisiting.
- **Rules that bind it.** `AGENTS.md` library rules: a library only where the original's code and a native port are
  not better, chosen by an ADR that compares at least one alternative, and a pmndrs library listed first when one fits.
  Materials are TSL node materials (`best-practices/threejs.md`, "WebGPU and TSL"). INV-PLATFORM-001: rendering is
  three.js on WebGPU, never WebGL. INV-STRUCTURE-005: TypeScript is only the shell, and the renderer is part of it.
  Simulation, rules and physics come from WebAssembly, so nothing a GPU kernel computes may feed the simulation, which
  must stay deterministic. MEMORY rule (`best-practices/threejs.md`, "Memory leaks and object pools"): every GPU
  object has an owner and a cleanup path, and a task that adds one checks that the counts return to baseline after a
  match restart.
- **What the MVP renders on the GPU today.** No compute pass exists. `rg '\.compute\(|computeAsync|instancedArray|
StorageBufferAttribute|wgslFn' apps/game/src packages/*/src` finds nothing outside tests (2026-11-07). The GPU work is
  TSL vertex and fragment code: billboards in `smoke-trail.ts` and `foliage.ts`, and the water and sky materials.
  Particle and foliage rules are ported Rust (`packages/movie` `particles.rs`, `foliage-wasm.ts`). The one per-frame
  CPU loop near the GPU is `smoke-trail.ts` `upload` (`smoke-trail.ts:279-303`), which repacks Rust particle records
  into three instance attributes.
- **GPU timing today.** `webgpu.ts` `createWebGpuRenderer(canvas, trackTimestamp)` passes `trackTimestamp` to
  `WebGPURenderer`. `match-engine.ts:1000-1035` (`recordGpu`) calls `renderer.resolveTimestampsAsync('render')` when
  the device has `timestamp-query` and falls back to `device.queue.onSubmittedWorkDone()` wall time when it doesn't.
  The T-095 Inspector (`dev-inspector.ts`, `?debug&inspector`) resolves timestamps itself, so `recordGpu` stands down
  while it is attached (T-095 attempt log, "Learned" 4).

### Evidence: TypeGPU

- **Package facts** (`npm view`, 2026-11-07): `typegpu` 0.12.10, MIT, published 2026-11-06. Ten releases since 0.12.0
  on 2026-08-12. It is pre-1.0, with a `latest` tag but no 1.x. Dependencies: `tinyest`, `typed-binary` and
  `tsover-runtime`. `@typegpu/three` 0.12.2, MIT, published 2026-10-16, first published 2025-12-22. Its peer
  dependencies are `three >0.126.0`, `typegpu ^0.12.8` and **`@typegpu/gl ^0.12.7`** ("WebGL and GLSL utilities for
  TypeGPU"). `unplugin-typegpu` 0.12.8 is the build plugin (exports for `vite`, `rollup`, `esbuild`, `bun` and more).
  Adoption: the npm downloads API (week 2026-10-31 to 11-06) reports 262,706 for `typegpu`, **516 for
  `@typegpu/three`** and 34,214,077 for `three`. `gh api repos/software-mansion/TypeGPU` reports 3,308 stars and MIT;
  the newest GitHub release is `v0.12.10`, 2026-11-06.
- **Setup** ([Getting started](https://docs.swmansion.com/TypeGPU/getting-started/)): `typegpu` plus `@webgpu/types`.
  Kernels written as TypeScript with the `'use gpu'` directive need the `unplugin-typegpu` build step.
- **Device.** `tgpu.initFromDevice({ device })` wraps an existing `GPUDevice` (`typegpu/core/root/init.d.ts:61-111`).
  `root.destroy()` "releases internal resource caches" and destroys the device only if the root created it
  (`core/root/init.js:246-250`, `#ownDevice`). `root.createBuffer(schema, gpuBuffer)` wraps an existing `GPUBuffer`
  (`core/root/rootTypes.d.ts:325`). A wrapped buffer's `destroy()` leaves the raw buffer alone (`core/buffer/buffer.js:313-320`,
  `#ownBuffer`).
- **Compute** ([Compute shaders](https://docs.swmansion.com/TypeGPU/fundamentals/compute-shaders/)):
  `root.createGuardedComputePipeline(cb).dispatchThreads(n)`, `tgpu.bindGroupLayout`, `root.createBindGroup`, and
  storage usage through `.$usage('storage')`. A TypeGPU root submits its own command encoders.
- **Timestamps** ([Timestamp queries](https://docs.swmansion.com/TypeGPU/advanced/timestamp-queries/)): the device
  must have `timestamp-query`. The API is `.withPerformanceCallback((start, end) => …)` (nanosecond `bigint`s), or
  `root.createQuerySet('timestamp', 2)` with `.withTimestampWrites({ querySet, beginningOfPassWriteIndex,
endOfPassWriteIndex })`, then `querySet.resolve()` and `await querySet.read()`. The page calls the feature
  experimental and says nothing about a fallback when the feature is missing.
- **TSL interop.** The 2025-02-11 proof of concept ([discourse thread 77950](https://discourse.threejs.org/t/integrating-typegpu-with-three-js-a-proof-of-concept-for-shared-tsl-resources/77950),
  repository `reczkok/typegpu-three`) showed a `StorageBufferAttribute` sharing a buffer with a `TgpuBuffer`. Its
  author says it "depends on internal mechanisms". It has since become the released `@typegpu/three`
  (`packages/typegpu-three` in the repository). That package takes the opposite route: `t3.toTSL(fn)` resolves a
  `'use gpu'` function to WGSL with the rootless `tgpu.resolve` and hands it to TSL as a code node
  (`@typegpu/three` `index.mjs:175-258`). It wraps TSL nodes with `t3.fromTSL`, `t3.uniform` and `t3.instancedArray`
  (`index.d.ts`). three.js compiles, dispatches (`renderer.compute`), times and disposes the kernel, and no TypeGPU
  root or device is involved. The gallery's eight `threejs--*` examples
  ([Examples](https://docs.swmansion.com/TypeGPU/examples/), for example
  `apps/typegpu-docs/src/examples/threejs/compute-particles/index.ts` at the GitHub `main` branch) all use this
  route: `renderer.compute(t3.toTSL(...).compute(n))`, with no `initFromDevice`.

### Evidence: three.js r186 (installed `apps/game/node_modules/three` 0.186.1)

- **Device.** `WebGPUBackend.init` takes `parameters.device` if one is given. Otherwise it requests an adapter with
  `featureLevel: 'compatibility'` and a device with **every feature the adapter supports**, `timestamp-query`
  included (`src/renderers/webgpu/WebGPUBackend.js:209-256`). It stores the device as `backend.device`
  (`:296`) and turns `trackTimestamp` off when the feature is missing (`:298`). `dispose()` destroys the device only
  when three created it (`:3271-3273`).
- **Compute and storage.** `renderer.compute(computeNodes, dispatchSize)` (`src/renderers/common/Renderer.js:2877`).
  `instancedArray` (`src/nodes/accessors/Arrays.js:47`), `storage` (`StorageBufferNode.js:405`),
  `StorageBufferAttribute`, `StorageInstancedBufferAttribute` and `IndirectStorageBufferAttribute`
  (`src/Three.WebGPU.js:24-26`), `workgroupArray` (`WorkgroupInfoNode.js:271`), atomics (`AtomicFunctionNode.js:259`)
  and raw WGSL through `wgslFn` (`src/nodes/code/FunctionNode.js:178`). GPU-to-CPU readback:
  `renderer.getArrayBufferAsync(attribute)` (`Renderer.js:2097`). The backend's buffer for an attribute is
  `backend.get(attribute).buffer` (`src/renderers/webgpu/utils/WebGPUAttributeUtils.js:193`), an internal.
- **Timing.** The backend writes timestamps for every render pass and every compute group
  (`WebGPUBackend.js:943, 1866`, `initTimestampQuery` `:2585`), keyed by uid in a `TimestampQueryPool`
  (`src/renderers/common/TimestampQueryPool.js:86-131`). `renderer.resolveTimestampsAsync('render' | 'compute')`
  (`Renderer.js:3018`) reads them, and `backend.getTimestamp(uid)` (`Backend.js:552`) gives each pass. The Inspector
  shows each pass's GPU time from that (`examples/jsm/inspector/RendererInspector.js:324, 359`). When the adapter
  lacks the feature, it logs "GPU Timestamp Queries not available" (`examples/jsm/inspector/Inspector.js:313-317`).

### Evidence: spike (`work/t-118/spike/`, not committed)

`work/t-118/spike/src/spike.ts`, bundled with `Bun.build` and the `unplugin-typegpu/bun` plugin (`build.ts`), run in
agent-browser Chrome 156 with `--webgpu --headed` (X11, the `e2e/browser.ts` launch environment), 2026-11-07, three
0.186.1, `typegpu` 0.12.10, `@typegpu/three` 0.12.2. Result (`window.spike`):

```json
{
  "timestampFeature": true,
  "A_toTSL_ok": true,
  "A_computeTimestampMs": 0.051179,
  "B_sameDevice": true,
  "B_sharedBuffer_ok": true,
  "B2_tgpuTimestampNs": "40700",
  "B2_threeComputeMsAfter": 0.0305,
  "deviceAliveAfterRootDestroy": true
}
```

- **A, `@typegpu/three` route:** a `'use gpu'` kernel through `t3.toTSL(...).compute(1024)` and `renderer.compute`
  wrote `i * 2` into a `t3.instancedArray`, read back exactly with `renderer.getArrayBufferAsync`. three timed it
  (`resolveTimestampsAsync('compute')`), and no TypeGPU root existed.
- **B, shared device:** `tgpu.initFromDevice({ device: renderer.backend.device })` gave `root.device ===
renderer.backend.device`. `root.createBuffer(schema, backend.get(attr).buffer).$usage('storage')` wrapped three's
  buffer, and a TypeGPU guarded pipeline added 1 to every element, visible to three's readback. The wrapped buffer
  needed `.$usage('storage')` (the first run failed with "Resource 'shared' cannot be bound as 'storage'").
- **B2, coexisting timestamps:** a TypeGPU `createQuerySet('timestamp', 2)` with `withTimestampWrites` measured
  40,700 ns. three's `resolveTimestampsAsync('compute')` still returned its own value afterwards (0.0305 ms).
- **Teardown:** after `root.destroy()`, `device.lost` had not resolved, so three's device was still alive. Then
  `renderer.dispose()`.
- **Not shown:** the `withPerformanceCallback` path (the spike never dispatched that pipeline variant), and the
  behaviour without `timestamp-query` (this adapter has it).

## Decision

1. **TypeGPU is not adopted for the MVP.** No dependency is added and no workspace is created. T-119 stays parked
   until a trigger in item 7 fires.
2. **three.js r186 owns GPU compute and GPU timing.** A compute job is a TSL compute node (`Fn(...)().compute(n)`,
   `instancedArray` or `storage`, `wgslFn` when raw WGSL is clearer), dispatched by `renderer.compute` on the
   renderer's device. GPU time comes from `trackTimestamp`, `resolveTimestampsAsync` and the Inspector (T-095), with
   the `onSubmittedWorkDone` fallback that `recordGpu` already has. Materials stay TSL node materials.
3. **Point by point** (the T-118 list):
   1. **Candidates.** pmndrs comes first under the owner rule. None of its repositories is a GPU compute or GPGPU
      library. Its WebGPU projects are a sky (`pmndrs/sky`), an upscaler (`pmndrs/upscaler`), `detect-gpu` and
      React wrappers (`gh api orgs/pmndrs/repos`, 2026-11-07), so none fits. **three.js TSL compute nodes** are
      chosen: they are already installed, they are the owner's stated preference, they have three's timing and
      Inspector, and the renderer owns the device. **TypeGPU** (MIT, active, 262k weekly downloads, but pre-1.0
      with releases every one to two weeks) is not chosen now: the MVP has no compute job, and every job it could do
      here, three r186 does too (item 7 lists the exceptions). **Raw WGSL on `backend.device`** is rejected. It would
      bypass three's pipeline cache, bindings, timing and disposal, and reach `backend.get(attribute).buffer`,
      which is internal. `wgslFn` inside TSL covers the cases where hand-written WGSL is clearer.
   2. **Device sharing.** If TypeGPU is adopted, it never requests its own device. The only allowed root is
      `tgpu.initFromDevice({ device: renderer.backend.device })`, created after `await renderer.init()`. three
      requests every adapter feature (`WebGPUBackend.js:240-250`), so the shared device has `timestamp-query`
      wherever the adapter does. A second device could not share buffers with three at all. The spike result is
      under Evidence.
   3. **Interop.** The preferred route is `@typegpu/three`'s `toTSL` (a released package, not the proof of concept):
      three keeps the buffers, dispatch and disposal, and TypeGPU only writes WGSL. Two costs: the
      `unplugin-typegpu` build step, and the peer dependency `@typegpu/gl`. The package is WebGL tooling, but it
      renders nothing in our build (INV-PLATFORM-001 is about rendering, and `@typegpu/three` uses it only to detect
      `isWebGLBackend`, `index.mjs:139-140`). Wrapping three's buffer in a `TgpuBuffer`
      (`root.createBuffer(schema, backend.get(attr).buffer)`) works (spike) but depends on a three internal. It is
      allowed only behind the item 6 interface, with a test that fails when an r-upgrade moves it.
   4. **Scope.** TypeGPU, if adopted, writes compute kernels and isolated GPU benchmarks only. Every material and
      every render-pass node stays TSL. Nothing it computes flows back into the simulation, its inputs, the network
      or any value the simulation reads (INV-STRUCTURE-005). Its outputs are presentation only, and a kernel that
      ports one of the original's rules is not a candidate: ported rules stay Rust.
   5. **Timing.** In-frame GPU time stays three's, through `trackTimestamp` with per-pass uids and the Inspector. A
      TypeGPU query set is a separate `GPUQuerySet`, so it cannot take three's results. The conflict T-095 found was
      two resolvers on three's single pool, not two pools. TypeGPU timestamps are used only for passes TypeGPU
      itself submits, such as a kernel benchmark run outside the frame. Fallback: check
      `device.features.has('timestamp-query')` once at setup. Without it, skip `withPerformanceCallback` and
      `createQuerySet('timestamp', …)` and report `queue.onSubmittedWorkDone()` wall time marked `approximate`,
      as `recordGpu` already does. ADR 0012's budget gates read only real timestamps.
   6. **Layout and memory.** If adopted, there is one workspace, `packages/gpu-compute` (`@botzin/gpu-compute`). It
      exports an interface, `GpuKernels { describe(), dispose() }` plus one factory per kernel. The default
      implementation is TSL. A TypeGPU implementation is a second one behind the same interface, chosen in one
      place (the ADR 0015 seam idea: one owner, swappable stages). The match engine owns the instance. Teardown
      order: `kernels.dispose()` (TSL: dispose the storage attributes and compute nodes it created; TypeGPU:
      `root.destroy()` and every buffer and query set the root created, never a buffer it wraps), then
      `renderer.dispose()`. Order matters: three destroys the device it created (`WebGPUBackend.js:3271-3273`).
      `describe()` reports live counts (buffers, query sets, pipelines, root alive). The `?debug` seam
      `window.botzin.resources()` (`match-engine.ts`, T-117) adds them, so the T-117 restart check in
      `apps/game/e2e/mvp.ts` (step 7, `:656-716`) covers them without new plumbing. No allocation per frame: bind
      groups, query sets and readback buffers are created once per match.
   7. **First use and trigger.** There is no MVP use (Context). Reopen T-119 only when a task names one of
      these jobs, which three r186 can't do or can't do as well, with the reason cited:
      - **(a) A kernel whose oracle must run without a GPU.** `tgpu.simulate` runs a `'use gpu'` kernel on the CPU
        (`typegpu/core/simulate/tgpuSimulate.d.ts`), so a Bun unit test can compare it with a Rust or TypeScript
        reference. three has no CPU executor for TSL.
      - **(b) A GPU benchmark outside the frame** that ADR 0012 gates need per kernel, at fixed sizes, without a
        scene or render loop.
      - **(c) A TypeGPU library with no three or pmndrs equivalent** (for example `@typegpu/radiance-cascades`,
        `@typegpu/noise`), and only for presentation.
        The candidate closest to an MVP use is the `smoke-trail.ts` `upload` repack, which becomes a storage-buffer
        read. That needs no TypeGPU: it is a three.js TSL change, following the closest gallery example,
        `threejs--compute-particles`, rebuilt in TSL. **T-119's oracle** for when it reopens is under Consequences.
   8. **TypeGPU's ideas, three's code.** The owner rule (2026-11-07) makes TypeGPU's performance ideas the reference
      even though TypeGPU is not adopted. `best-practices/threejs.md`, "GPU compute and timing", maps each idea
      (parallelism, multi-dimensional dispatch, resource swap and management, timings) to r186 with source paths.
      One finding binds item 6. In r186, `computeNode.dispose()` frees the pipeline and its uniform buffers, not its
      storage buffers (`renderers/common/Bindings.js:285-310`). A storage buffer used only by compute is freed only
      by `renderer.dispose()` (`Geometries.js:184-230` frees only buffers that a rendered geometry uses). Compute-only
      storage is therefore owned by the match engine and reused across restarts, and
      `renderer.info.memory.storageAttributes` (`Info.js:109-131`) goes into the restart check.

## Why

| Option                                                                   | Verdict                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. three.js r186 TSL compute + `trackTimestamp` + Inspector** (chosen) | Installed, the owner's preference, one device owner, timing per pass and Inspector already wired (T-095), disposal through three. No new dependency for a job the MVP does not have.                                                                                                                                |
| **B. TypeGPU through `@typegpu/three` `toTSL`**                          | The cleanest TypeGPU route, with no second root and three keeping ownership. Rejected for now: it adds a build plugin and three packages (one of them WebGL tooling) to write kernels the MVP doesn't have, and `@typegpu/three` has 516 weekly downloads at 0.12.x. Becomes the route if trigger (a) or (c) fires. |
| **C. TypeGPU root via `initFromDevice(renderer.backend.device)`**        | Works (spike), but buffer sharing reaches three's internal `backend.get(attr).buffer` and adds a second submitter on the queue. Allowed only for trigger (b) benchmarks, behind item 6.                                                                                                                             |
| **D. TypeGPU on its own device (`tgpu.init()`)**                         | Rejected. It cannot share buffers or textures with the renderer, and it doubles device memory on phones.                                                                                                                                                                                                            |
| **E. Raw WGSL against `backend.device`**                                 | Rejected. It bypasses three's caches, bindings, timing and disposal. `wgslFn` covers hand-written WGSL inside TSL.                                                                                                                                                                                                  |
| **F. A pmndrs library**                                                  | None exists for GPU compute (Context).                                                                                                                                                                                                                                                                              |

## Consequences

- **Easier:** no new dependency, build plugin or second device. GPU timing keeps one resolver, three's. A future
  compute job starts with TSL and the existing restart check.
- **Harder:** a TSL kernel can only be tested on a GPU (agent-browser e2e). That is trigger (a), the main reason
  TypeGPU might come back.
- **To keep true:** no code calls `navigator.gpu.requestDevice` or `tgpu.init()`. Nothing computed on the GPU feeds the
  simulation. Any GPU object a later task adds is counted in `window.botzin.resources()` and returns to baseline after
  a restart.
- **T-119 oracle, for when a trigger reopens it** (the orchestrator copies it into the task):
  PASS when all of these exit 0 and print PASS:
  1. `pnpm --filter @botzin/gpu-compute test`: for the first kernel, `tgpu.simulate` output equals the reference
     (Rust through WASM, or the CPU code it replaces) exactly, over at least three fixed inputs, including the
     empty one.
  2. `pnpm --filter @botzin/game test:e2e --mode mvp` (agent-browser, one suite at a time) with new checks in
     `e2e/mvp.ts`: (i) `window.botzin.gpuCompute.describe().sameDevice === true` (the root's device is
     `renderer.backend.device`); (ii) the kernel's GPU output, read back with `renderer.getArrayBufferAsync`, equals
     the simulated output bit for bit; (iii) with the Inspector attached, its Performance tab lists the kernel's
     compute pass, and with `timestamp-query` disabled (`--disable-features` launch argument or a forced flag) the
     seam reports `approximate` and nothing throws; (iv) **restart baseline:** step 7 records
     `window.botzin.resources()`, which now includes `renderer.info.memory.storageAttributes` and
     `storageAttributesSize` and `gpuCompute: { buffers, querySets, pipelines, rootAlive }`, at
     first start and after two restarts, and the three records are equal; (v) after the match engine is disposed,
     `rootAlive === false` and no uncaptured GPU error was logged.
  3. A grep check (`rg -n "requestDevice|tgpu\.init\(" apps packages --glob '!**/node_modules/**'`) finds nothing.
  4. `pnpm lint && pnpm format && pnpm typecheck && pnpm test`.
