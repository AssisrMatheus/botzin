# 0027. Bake-time ray tracing: `three-mesh-bvh` 0.9.18 (`three-mesh-bvh/webgpu`), one static BVH built at load and never refitted

- **Status:** Accepted with conditions C1-C6 (2026-11-20, T-317, reviewer: re-architect, independent review in T-458;
  see "Review"). Proposed by re-architect, 2026-11-14, Modern rendering design revision
- **Date:** 2026-11-14

## Context

- **The map never changes.** Projectiles and explosions do not deform the terrain or touch any static: no script
  writes heights, `radiusDamage` searches `ShapeBase` objects only, and the binary carries none of the stock classes
  that write terrain (T-143, [`../research/terrain-damage.md`](../research/terrain-damage.md)). The owner confirmed it
  for every map (2026-11-14): "the map never changes". Terrain, interiors (DIF) and static shapes are therefore
  constant for a whole match.
- **Lighting changes only through discrete events** (owner, 2026-11-14), each followed by a debounced rebake
  ([ADR 0028](0028-event-driven-lighting-rebakes.md)). Indirect light, sky visibility and static sun shadow are
  functions of static geometry plus the lighting inputs, so they can be computed at bake time instead of every frame.
- **The plan this replaces** ([`../modern-rendering/global-illumination.md`](../modern-rendering/global-illumination.md)
  before this revision, "Probe GI traced in compute"): a per-frame compute tracer of 6 to 12 rays per probe against
  the height grid plus one to four proxy boxes per shape, chosen because "craters need no rebuild". With no craters,
  that reason is gone, and the proxies have a known hole: a heightfield cannot see a roof, so a bridge or an interior
  casts no sky occlusion under it (that page's "Pitfalls", "Indoors").
- **Rules that bind it.** three.js r186 `WebGPURenderer` and TSL only, no WebGL path (INV-PLATFORM-001, ADR 0002);
  GPU compute through TSL compute nodes first (ADR 0017 item 2); nothing allocated per frame
  (`best-practices/threejs.md`, "Memory leaks and object pools"); a library only with an ADR comparing at least one
  alternative, pmndrs listed first (`AGENTS.md`, owner 2026-11-07); nothing the renderer computes feeds the simulation
  (INV-LEVERS-001, ADR 0017 item 3.4).

### Evidence: `three-mesh-bvh` 0.9.18

Read from the npm tarball (`npm pack three-mesh-bvh@0.9.18`, published 2026-11-03 by `npm view three-mesh-bvh time`);
paths are `src/` in that package. API page:
[`WEBGPU_API.md`](https://github.com/gkjohnson/three-mesh-bvh/blob/master/WEBGPU_API.md) (master, generated; it
lists functions that 0.9.18 does not have yet, such as `getVertex`, so the tarball is the reference).

- **Package.** MIT; peer `three >= 0.159.0`, but the WebGPU class "requires three.js r185 or higher"
  (`webgpu/BVHComputeData.js:83`); entry `three-mesh-bvh/webgpu` (`package.json` `exports`); `sideEffects: false`.
  Pre-1.0: "This API is unstable and subject to change in future releases" (`BVHComputeData.js:81`). Four releases
  between 2026-09-09 (0.9.15) and 2026-11-03 (0.9.18).
- **WebGPU and TSL only on this path.** `webgpu/` imports `three`, `three/webgpu` and `three/tsl` and nothing under
  `webgl/` (`grep` of the imports). Storage buffers are TSL `storage( StorageBufferAttribute )` nodes
  (`BVHComputeData.js:434-438`); the traversal functions are WGSL wrapped as TSL function nodes
  (`webgpu/nodes/WGSLTagFnNode.js`). The port's compute kernels call them as ordinary TSL functions.
- **What it builds.** `new BVHComputeData( objects, { attributes } )`, then `update()` packs a two-level structure: a
  top-level BVH over objects and instances, and one bottom-level BVH per distinct geometry, packed once however many
  instances share it (`BVHComputeData.js:311-330`, "dedupe the geometry ( index + attributes ) once per bvh"). Split
  strategy SAH (`:260-264`). `InstancedMesh` and `BatchedMesh` instances are leaves (`:479-487`).
- **Queries.** `fns.raycastFirstHit( ray, &hit )` (closest hit), `fns.raycastAnyHit( ray )` (occlusion),
  `fns.closestPointToPoint` (`BVHComputeData.js:72-79`, `:144-149`). The hit carries the three vertex indices and the
  triangle index (`indices`), barycentrics, normal, `side` (front or back face), distance and the object index
  (`webgpu/tsl/structs.js`, `rayIntersectionResultStruct`). Per-vertex attributes are packed beside the positions by
  the `attributes` option (default `{ position: 'vec4f' }`, `BVHComputeData.js:92-104`), so a hit can interpolate an
  albedo or emissive attribute. `getShapecastFn` builds a custom traversal with the port's own leaf test
  (`BVHComputeData.js:199-223`).
- **Limits.** "No alpha or material tests are applied" and triangles are two-sided (`BVHComputeData.js:77-79`): a
  cut-out leaf blocks a ray like a solid quad unless the port writes its own leaf test through `getShapecastFn`.
  The traversal stack is fixed at 60 entries and `update()` throws if the tree is deeper (`webgpu/tsl/constants.js`,
  `BVHComputeData.js:358-366`). The `.d.ts` types `storage` and `fns` as `unknown` (`webgpu/index.d.ts`), so the port
  needs its own typed wrapper. Building a `MeshBVH` on a geometry rearranges its index buffer unless built with
  `indirect: true` (`core/GeometryBVH.js:54`; README "Gotchas"). Geometry groups get separate roots and triangles
  outside every group are left out (README "Gotchas").
- **Build cost.** The BVH is built on the CPU. `update()` builds missing trees synchronously
  (`BVHComputeData.js:596-656`, `autogenerateBvh`); a tree already on `geometry.boundsTree` is reused, so each
  geometry's tree can be built first in `GenerateMeshBVHWorker` (`workers/GenerateMeshBVHWorker.js`, a module
  worker) and the packing done after. `updateTransforms()` refits for moving objects (`:509-520`); the port never
  calls it. A GPU builder is an open draft, PR #853 ("Add a GPU BVH (bvh2) builder", open since 2026-02-21), not in
  0.9.18.
- **Allocation.** `update()` allocates its CPU arrays and storage attributes (`BVHComputeData.js:383-438`) and
  `dispose()` frees the storage (`:682-690`). Both happen at load and at teardown only in this design. A query is a
  WGSL function call with a fixed-size stack in function memory: no allocation at dispatch.
- **Not measured here:** ray throughput on the host GPU for this scene (`HYPOTHESIS`: of the order of 100 million
  rays per second for a few hundred thousand triangles on an RTX 3070; T-318 measures it).

### Evidence: the alternatives

- **pmndrs (first candidate under the owner rule).** No pmndrs package traces rays on WebGPU (`gh api orgs/pmndrs/repos`,
  2026-11-14). `react-three-lightmap` 0.0.8 bakes lightmaps with a `THREE.WebGLRenderer`, `WebGLRenderTarget` and
  `readRenderTargetPixels` (`src/core/lightProbe.ts:53, 243, 439`), needs React and R3F, pins `three ^0.128.0`, and
  its last commit is 2023-01-24. `react-three-gpu-pathtracer` wraps `three-gpu-pathtracer` (WebGL). drei's `<Bvh>`
  is a React wrapper over `three-mesh-bvh`'s CPU raycast (`src/core/Bvh.tsx`, `import ... from 'three-mesh-bvh'`).
  So pmndrs has no equivalent, and its own BVH use is this library.
- **A custom TSL tracer over the height grid and proxy boxes** (the plan before this revision): no dependency,
  a 2D march over heights plus a few box tests per ray, and no build step. It approximates every static shape by
  one to four boxes from its collision hull and cannot represent interiors (bridges, roofs, arches) at all.
- **r186 `LightProbeGrid`** baked by cube renders: six scene renders per probe (`LightProbeGrid.js:660-690`), so
  12,288 probes are about 74,000 scene renders per bake: far too slow for an event-driven rebake.
- **A custom BVH builder and traversal of our own** (Rust/WASM builder, TSL traversal): the same capability as the
  library, plus a builder, a packer and a traversal to write and test.
- **An offline bake in the content pipeline** (a Rust tool under `tooling/`): fits the geometry-only results (sky
  visibility), but the lighting-dependent results change at run time with events (ADR 0028), so the GPU tracer is
  needed anyway.

## Decision

1. **Adopt `three-mesh-bvh` pinned to exactly 0.9.18**, its `three-mesh-bvh/webgpu` entry (`BVHComputeData`,
   `fns.raycastFirstHit`, `fns.raycastAnyHit`, `getShapecastFn`) and `three-mesh-bvh/worker`
   (`GenerateMeshBVHWorker`), for **bake-time** ray queries of the Modern preset: terrain sky visibility, static sun
   shadow and probe GI ([`../modern-rendering/global-illumination.md`](../modern-rendering/global-illumination.md),
   [`../modern-rendering/lighting-shadows.md`](../modern-rendering/lighting-shadows.md)). Install with
   `pnpm --filter @botzin/game add -E three-mesh-bvh@0.9.18`.
2. **One static BVH per match, built once at load, never refitted or rebuilt.** It holds what never moves:
   - the terrain geometry at full resolution (any repeat the renderer draws enters as an instance of the same
     geometry, so its tree is built once);
   - the interiors (DIF render geometry);
   - the static shapes that never move (`TSStatic`, `StaticShape`).

   It never holds bots, projectiles, items, particles, water, path-animated shapes or anything else that moves.
   `updateTransforms()` is never called. Each geometry's tree is built in `GenerateMeshBVHWorker` with
   `indirect: true` on a bake-only copy of the geometry, so no drawn index buffer is reordered (Classic draw order
   is untouched). `update()` then packs everything once. The bake geometry lives in a `Group` the feature owns and
   never adds to the drawn scene.

3. **Attributes:** `position: 'vec4f'`, `albedo: 'vec4f'` (linear mean albedo of the surface at the vertex: the
   terrain's blended material at its low mip, one mean colour per shape material) and `emissive: 'vec4f'` (static
   emitters, [`../modern-rendering/emissives.md`](../modern-rendering/emissives.md)). A hit interpolates them with
   the barycentrics.
4. **Cut-outs** (alpha-tested materials) are left out of the BVH by default, because a built-in query would treat
   them as solid (lever `bake.cutouts`: `exclude` or `solid`). A port leaf test with an alpha lookup through
   `getShapecastFn` is the upgrade path, taken only if a frame check shows the difference.
5. **A typed wrapper** (`apps/game/src/renderer/features/static-bvh.ts`) is the only module that imports the
   library. It exposes the packed storage and the two queries with TypeScript types, `describe()` (triangles, nodes,
   bytes) and `dispose()`. Every bake kernel goes through it, so an upgrade or a switch to the fallback changes one
   module.
6. **The fallback** is the custom TSL height-grid tracer with proxy boxes (the previous plan, kept in
   `global-illumination.md` as the fallback section). It is switched to if a trigger fires:
   - (a) the pinned version breaks on a three.js upgrade the port needs and no compatible release exists;
   - (b) the BVH build plus packing exceeds 3 s of wall clock in the loading screen on the Medium class
     (`frame.md`, "GPU budget"), measured;
   - (c) the GPU ray throughput makes a full rebake exceed ADR 0028's latency bound at the `high` defaults on the
     host, measured;
   - (d) a heap profile of 600 frames shows any allocation in the library's code.

## Why

- **pmndrs has no WebGPU tracer.** Its only lightmap baker is WebGL, React-bound and unmaintained since 2023, which
  rules it out under INV-PLATFORM-001 alone. The pmndrs ecosystem's own BVH use is `three-mesh-bvh` (drei `<Bvh>`).
- **Exact static geometry beats proxies once nothing is rebuilt.** The custom tracer existed to avoid a rebuild per
  crater. There are no craters, so the BVH is built once. It then sees what the proxies cannot: bridge decks, arches
  and roofs occlude the sky and the sun, and shapes cast their real silhouettes into probe light.
- **It is the right shape for WebGPU.** Storage buffers plus TSL-callable traversal functions on the renderer's own
  device, as ADR 0017 asks of every compute job. There is no second device and no raw `backend.device` access.
- **A built-in CPU twin gives the oracle.** The same trees answer `raycast` on the CPU (`core/MeshBVH.js`), so a
  bake kernel can be checked ray by ray against the CPU result on the same geometry. That is a stronger oracle than
  the old plan's separate TypeScript tracer.
- **The risks are bounded.** Pre-1.0 and fast-moving: one exact pin, one wrapper module, a written fallback with
  measurable triggers. The alpha limit is handled by leaving cut-outs out. The stack limit fails loudly at load
  (`update()` throws), and the feature then falls back.
- **A custom BVH loses on scope:** it is the same capability with a builder and a traversal to write and test
  before the first frame.
- **`LightProbeGrid` cube bakes lose on cost:** about 74,000 scene renders per rebake.

## Consequences

- `apps/game` gains `three-mesh-bvh` 0.9.18 as an exact dependency, loaded only by the Modern GI and shadow features
  behind `DEBUG_BUILD` until the settings screen ships them. Classic never imports it. The MIT notice ships with the
  bundle.
- Load gains a CPU build in a worker and a GPU upload. The CPU trees are dropped after `update()` in a production
  build. In a debug build they are kept for the CPU parity oracle. The packed GPU buffers live for the match and are
  disposed with it. A match restart returns `renderer.info.memory` and the heap to their baseline
  (`best-practices/threejs.md`).
- The terrain sky visibility and the terrain horizon shadow become BVH bakes, which include interiors and shapes;
  the prop stamp disappears; probe GI becomes a bake (ADR 0028), not a per-frame tracer.
- The bundle check for ADR 0002 also covers this dependency: no `WebGLRenderer` may enter the Modern chunk through
  it (`HYPOTHESIS`: tree-shaking removes the main entry's WebGL helpers, since only `webgpu/` and `workers/` are
  imported; T-318 checks the built chunk).
- An upgrade of the library is its own task, with the triggers above and the GPU-against-CPU parity test as its
  oracle. Adopting a GPU builder (PR #853) is not needed while the BVH is built once.

## Review

**Verdict: Accepted with conditions C1-C6** (2026-11-20, T-317, carried out in T-458 by a re-architect that did not
write the ADR). The decision was checked against the primary sources and then built: the static BVH, the sky-visibility
and static sun shadow kernels run on the host's RTX 3070 and agree with the CPU tree ray for ray
(`work/t-458/`, `docs/tasks/open/T-458-modern-ambient-and-ao.md`).

**Sources read.** `three-mesh-bvh` 0.9.18 from `npm pack` into a fresh temp directory (`src/webgpu/BVHComputeData.js`,
`src/webgpu/index.js`, `index.d.ts`, `src/webgpu/nodes/WGSLTagFnNode.js`, `src/webgpu/shapecastFns/getRaycastAnyHitFn.js`,
`src/workers/generateMeshBVH.worker.js`, `src/core/MeshBVH.js`) and its example `example/webgpu_gpuPathTracingSimple.js`
at tag `v0.9.18` (`gh api`); three r187 as installed in `apps/game/node_modules/three` (the ADR names r186; the port
is on r187); ADRs 0025, 0019, 0017, 0015 and 0002; INV-LEVERS-001 and 002, INV-PLATFORM-001 and 007,
INV-STRUCTURE-005.

**Confirmed.** WebGPU and TSL only on the `webgpu/` path; `BVHComputeData` "requires three.js r185 or higher"
(`BVHComputeData.js:83`), so r187 qualifies. `update()` throws when the traversal would overrun the 60-entry stack
(`:358-366`). `dispose()` disposes each storage attribute (`:682-690`), which r187's `BufferAttribute.dispose` turns into
a freed GPU buffer (`core/BufferAttribute.js:694`, `renderers/common/Attributes.js`). The traversal functions are WGSL
function nodes the port's kernels call by template (`wgslTagFn`), as the library's own kernels do.

**Points the task asked about.**

- _INV-STRUCTURE-005._ The BVH and its bakes are renderer code: they exist only to light the frame, the simulation
  never reads them (ADR 0028 Decision 12), and the three.js renderer is the TypeScript shell the invariant names. No
  conflict.
- _INV-PLATFORM-001 / ADR 0002._ Only `three-mesh-bvh` (the core `MeshBVH`, in the build thread and for the CPU twin)
  and `three-mesh-bvh/webgpu` are imported; the modules load on the first level that needs the BVH (a dynamic
  import), so Classic never fetches them. The built-chunk check for `WebGLRenderer` is still to run (T-466 bundle
  check): unverified.
- _Memory._ The packed buffers are created once per BVH build and freed with it; nothing is allocated per query.

**Conditions** (they amend the Decision; the code follows them):

- **C1. The build thread is the port's own module** (`static-bvh.worker.ts`): the same steps as
  `GenerateMeshBVHWorker` (`MeshBVH` with `indirect: true`, `MeshBVH.serialize`, buffers transferred), kept in the app
  so the bundler resolves the worker URL like any app module rather than relative to a pre-bundled dependency.
  Decision 1's `three-mesh-bvh/worker` import is dropped.
- **C2. One merged world-space geometry.** The bake copy is the terrain block at full resolution from its heights
  (the drawn terrain is a camera-driven level-of-detail mesh, `terrain-factory.ts` `lodDriver`), plus every opaque
  triangle under the static roots, transformed to world space and merged (`bake-geometry.ts`). One tree, no
  top-level instancing: instance dedupe (Decision 2's "any repeat ... as an instance") is a memory optimisation left
  for when a map's statics make the merged copy large; T-466 measures it.
- **C3. Attributes are `position` only until probe GI.** `albedo` and `emissive` (Decision 3) are needed only by the
  probe bake (T-464), which adds them with their sources.
- **C4. Typed wrapper and the `.d.ts` gap.** 0.9.18's `index.d.ts` omits `rayStruct` and `wgslTagFn` (exported by
  `webgpu/index.js` as "temporary exports"); the port types them in `ambient-bakes.ts`, and an upgrade checks they
  still exist.
- **C5. Fallback.** The height-grid tracer is not built. Trigger (b) is measured: the BVH build plus packing took
  about 0.2 s on the feature scene's 131k triangles (the record in T-458), far under 3 s; a failed build (stack
  overrun, a thread error) turns sky visibility and the static sun shadow off and is reported in `describe()`.
- **C6. Trigger (c) and (d) stay open:** the full-map ray throughput and a 600-frame allocation profile are T-466's.
