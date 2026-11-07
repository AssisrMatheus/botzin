# T-118: ADR 0017, TypeGPU beside three.js WebGPURenderer

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** PASS when `docs/adr/0017-typegpu.md` exists, is listed in `docs/adr/index.md`, point 8's section is in
  `docs/best-practices/threejs.md`, and the ADR answers every point
  below with a citation (TypeGPU docs page, npm metadata from `npm view`, three.js r186 source path, or a spike result
  under `work/t-118/`); reviewed by the orchestrator against this list; `pnpm lint && pnpm format` exit 0.
- **Attempts:** 1/3
- **Depends on:** T-091 (ADR 0015 seams), T-095 (Inspector)

## Objective

Decide how TypeGPU (owner request, 2026-11-07: https://docs.swmansion.com/TypeGPU/getting-started/,
https://docs.swmansion.com/TypeGPU/fundamentals/compute-shaders/,
https://docs.swmansion.com/TypeGPU/advanced/timestamp-queries/) is set up in the renderer.

The ADR must answer:

1. Candidates compared (licence, last release, adoption, fit): TypeGPU vs three.js TSL compute nodes (r186) vs raw
   WGSL; per the LIBRARIES rule and the pmndrs preference (AGENTS.md), state why each is or isn't chosen.
2. Device sharing: can TypeGPU run on the `GPUDevice` owned by `WebGPURenderer` (`renderer.backend.device`), or does
   it need its own? Cite the TypeGPU API and the three.js r186 backend source.
3. Interop with TSL: buffer sharing with `StorageBufferAttribute`/storage nodes, and the status of TypeGPU's TSL
   integration (released package or proof of concept:
   https://discourse.threejs.org/t/integrating-typegpu-with-three-js-a-proof-of-concept-for-shared-tsl-resources/77950).
4. Scope: what TypeGPU owns (compute kernels, GPU timestamp queries for profiling) and what stays TSL (all materials,
   per AGENTS.md "TSL node materials only"). Nothing it computes may feed the sim (INV-STRUCTURE-005, determinism).
5. Timestamp queries vs three.js `trackTimestamp` and the Inspector (T-095); how both coexist and the
   `timestamp-query` feature fallback when the adapter lacks it.
6. Package layout: which workspace (`packages/<name>`) wraps it behind an interface (pluggable, ADR 0015 seams), its
   dispose/teardown owner, and the MEMORY rule's restart-baseline check.
7. The first concrete use for the MVP and the setup task's oracle (feeds T-119).
8. Owner rule (2026-11-07): whether or not TypeGPU is adopted, its performance ideas are the reference for our GPU
   work. Add a "GPU compute and timing" section to `docs/best-practices/threejs.md` that takes each idea from the
   compute-shaders and timestamp-queries pages and gives the three.js r186 way to do it, with source paths:
   parallelism (workgroup size, dispatch count, one thread per item), multi-dimensional compute (2D/3D workgroups
   and dispatch for grids such as terrain or textures), resource swap and management (ping-pong/double-buffered
   storage, reuse, no per-frame creation, disposal owner), and timings (timestamp queries per pass, the
   `timestamp-query` feature fallback, reading results without stalling, the Inspector).

## Done when

- [x] ADR 0017 answers 1-8 with citations; index updated
- [x] `docs/best-practices/threejs.md` has the "GPU compute and timing" section (point 8)

## Notes / evidence

A spike under `work/t-118/` (not committed) is allowed to prove device sharing.

## Questions

## Attempt log

### Attempt 1: 2026-11-07, re-architect (Opus)

- **Tried:** read the TypeGPU getting-started, compute-shaders, timestamp-queries and examples pages, the repository
  (`gh api`), the 2025 proof of concept, and `npm view` for `typegpu`, `@typegpu/three` and `unplugin-typegpu`.
  Unpacked `typegpu` 0.12.10 and `@typegpu/three` 0.12.2 into `work/t-118/pkg` and read their sources. Read three
  r186's `WebGPUBackend` (device, timestamps, dispose), `ComputeNode`, `Bindings`, `Geometries`, `Info`,
  `TimestampQueryPool` and the Inspector. Spike in `work/t-118/spike` (agent-browser): TypeGPU `toTSL` kernels run
  through three, `initFromDevice(renderer.backend.device)` shares the device and three's buffers, the two timestamp
  pools coexist, and `root.destroy()` leaves three's device alive. The spike ran once (about 20 s) without
  `flock work/.e2e.lock`, because the lock rule arrived after the run, so it may have overlapped another browser run.
  An earlier waiter was stuck on the self-matching `pgrep` guard, and the orchestrator stopped it.
- **Result:** ADR 0017 (Proposed). TypeGPU is not adopted for the MVP: owner priority is three.js first, the MVP has
  no compute pass, and three r186 covers compute and per-pass timing. It lists the reopen triggers and T-119's
  oracle. Point 8: the "GPU compute and timing" section in `docs/best-practices/threejs.md`. Finding: in r186,
  compute-only storage buffers are not freed by `computeNode.dispose()` (`Bindings.js:285-310`), only by
  `renderer.dispose()`, so the match engine owns them across restarts.
- **Oracle:** `pnpm lint && pnpm format` exit 0 (2026-11-07; format re-padded the `adr/index.md` table). The review against points 1-8 is the orchestrator's.
- **Next:** independent `re-architect` review of ADR 0017. T-119 stays parked until an ADR 0017 item 7 trigger fires.

### 2026-11-07 orchestrator: closed

PASS. ADR 0017 answers points 1-8 with citations (TypeGPU docs and repo, npm metadata, three.js r186 source paths,
the `work/t-118/spike/` device-sharing run); `docs/best-practices/threejs.md` has "GPU compute and timing"; index
updated; prettier and eslint clean. Caveat: the spike ran once before the `flock work/.e2e.lock` rule; it could only
have skewed timing, not the device-sharing result. Owner questions routed: the smoke-trail loop became T-126; the
`@typegpu/gl` peer dependency waits under T-119's Questions until a trigger reopens it.
