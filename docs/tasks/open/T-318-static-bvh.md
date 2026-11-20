# T-318: The static BVH: `three-mesh-bvh` 0.9.18 over terrain, interiors and static shapes, built once at load

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **GPU against CPU on the real GPU.** A Bun test, plus an e2e mode run headed on the RTX 3070 (adapter not
     `swiftshader`), traces 10,000 seeded random rays over world_1's static BVH:
     - `bvh_RaycastFirstHit` agrees with the CPU `raycastFirst` of the same trees on hit or miss for every ray, and on
       distance within 1 mm;
     - `bvh_RaycastAnyHit` agrees on hit or miss;
     - a planted error (one triangle moved in the GPU copy only) makes the check FAIL.
  2. **Contents.** `describe()` of the wrapper lists terrain, interiors and static shapes, and no bot, projectile,
     item, particle system, water block or path-animated shape. A test fails if a moving object is added.
  3. **Drawn geometry untouched.** Every drawn geometry's index buffer is byte-identical before and after the build,
     and the Classic readback is within 1 LSB (`apps/game/e2e/readback.ts compare`).
  4. **Memory.** The feature contract test (`frame.md`, "Oracles every feature task carries" 1) passes. Three match
     restarts return `renderer.info.memory` and the heap to their baseline. A 600-frame allocation profile attributes
     0 bytes to the library or the wrapper.
  5. **Measured and recorded.** The build plus packing wall time on the host and the GPU ray throughput (rays per ms
     for the two queries) are recorded in the task and in ADR 0027's "Not measured here" line, with the run record.
  6. **ADR 0002 bundle check.** The built Modern chunk contains no `WebGLRenderer`.
- **Attempts:** 0/3
- **Depends on:** T-317 (ADR 0027 accepted); roadmap M-01 (seams; not yet filed)

## Objective

Build the one static BVH per match that every Modern bake traces (ADR 0027), with a typed wrapper, a CPU twin for
oracles and no effect on what is drawn.

## Done when

- [ ] Oracle items 1-6 pass on one run-record key, real GPU

## Notes / evidence

- Spec: `docs/modern-rendering/global-illumination.md` section 0; decision: `docs/adr/0027-three-mesh-bvh-bake-time-tracing.md`.
- Install exactly: `pnpm --filter @botzin/game add -E three-mesh-bvh@0.9.18`. Import only `three-mesh-bvh/webgpu`
  and `three-mesh-bvh/worker`; ship the MIT notice.
- Build each geometry's tree in `GenerateMeshBVHWorker` with `indirect: true` on a bake-only copy, assign
  `geometry.boundsTree`, then `BVHComputeData.update()` once (`src/webgpu/BVHComputeData.js:230-460`, `:596-656` at
  0.9.18). Never call `updateTransforms()`. Attributes `position`, `albedo`, `emissive` (`vec4f`). Cut-outs excluded
  by default (`bake.cutouts`).
- `update()` throws if the tree is deeper than the 60-entry stack (`webgpu/tsl/constants.js`); the feature then
  reports the failure and falls back (ADR 0027 Decision 6).
- Real GPU per `AGENTS.md` "GPU"; SwiftShader only if the real-GPU route fails, recorded.
- Write paths: `apps/game/src/renderer/features/static-bvh.ts` and its tests, `apps/game/package.json`,
  `pnpm-lock.yaml`, an e2e mode under `apps/game/e2e/`, `work/t-318/`.

## Questions

## Attempt log

### T-458 (re-architect, 2026-11-20)

Built in T-458 (`bake-geometry.ts`, `static-bvh.ts`, `static-bvh.worker.ts`), with the conditions of ADR 0027's
review: the port's own build thread (C1), one merged world-space geometry with `position` only (C2, C3). Verified: the
sky-visibility and static-sun kernels' `bvh_RaycastAnyHit` agree with the CPU tree at fixed texels on the real GPU
(`work/t-458/final-*/feature-ambient/check.json`); the bake copy keeps a box's 12 triangles, leaves cut-outs out and
does not reorder a drawn index (`bake-geometry.test.ts`); build plus packing about 0.2 s for 132k triangles. Left:
oracle items 1 (10,000 random first-hit rays on world_1; T-458 uses only the any-hit query), 3 (Classic readback),
4 (restart memory, 600-frame allocation profile), 6 (bundle check) and the world_1 throughput: they move to T-466's
batch.
