# 0026. Instancing: `@three.ez/instanced-mesh` (`InstancedMesh2`) 1.x where per-instance features pay off; stock `InstancedMesh` otherwise

- **Status:** Proposed (2026-11-14), by the orchestrator on the owner's direction: "Lets use it when aplicable"
  (owner, 2026-11-14, after reading [agargaro/instanced-mesh](https://github.com/agargaro/instanced-mesh)). Needs the
  independent `re-architect` review ([`index.md`](index.md), "Acceptance") before the first adopting task lands.
- **Date:** 2026-11-14

## Context

- **What the port instances today.** Stock three.js r186 `InstancedMesh` in two places: the map's replicated shapes,
  one `InstancedMesh` per material of each shape (`apps/game/src/renderer/replicated-shapes.ts:112-160`), and the
  radar's marker pools (`apps/game/src/renderer/radar.ts:202`). Stock `InstancedMesh` culls the whole mesh against one
  cached bounding sphere and has no per-instance culling, visibility, sorting or LOD
  ([`../best-practices/threejs.md`](../best-practices/threejs.md), "Draw calls, instancing and animation").
- **Rules that bind the choice.** A library only with an ADR comparing at least one alternative; pmndrs first when
  one fits; three.js r186 WebGPU and TSL only (ADR 0002); allocate nothing per frame; prefer the GPU, with a CPU path
  justified by a measurement; nothing the renderer computes feeds the simulation.

### Evidence: `@three.ez/instanced-mesh`

- **Versions.** npm `latest` is `0.3.16` (2026-07-26), which is WebGL-only: it patches GLSL through
  `onBeforeCompile` and a `GLInstancedBufferAttribute` (repository `master`, `src/shaders/`,
  `src/core/utils/GLInstancedBufferAttribute.ts`; issue #40, open). The `beta` tag is `1.0.0-beta.1` (2026-11-04), a
  TypeScript rewrite whose `package.json` says "WebGLRenderer and WebGPURenderer (native WebGPU and WebGL2 fallback),
  with the same API". Read from the packed tarball, 2026-11-14.
- **The hosted docs describe 0.3.x, not 1.x.** [agargaro.github.io/instanced-mesh](https://agargaro.github.io/instanced-mesh/api/readme/)
  (read 2026-11-14) lists "Works only with WebGLRenderer" on its known-issues page, types `renderer?: WebGLRenderer`,
  documents GLSL `patchShader` and `USE_INSTANCING_INDIRECT`, and has no `prepareInstancedRenderer`. For 1.x, read
  the package's own `README.md`, `llms.txt`, `BREAKING-CHANGES.md` and `build/types/`, never the site.
- **Fits the installed three.js exactly.** Peer `three >=0.186.0 <0.187.0`, dev-tested on `0.186.1`
  (`package.json`); `apps/game` has `three ^0.186.1`, installed `0.186.1`. A three.js upgrade waits for a matching
  `instanced-mesh` release.
- **TSL integration.** Built-in node materials read per-instance uniforms named like their properties; custom node
  graphs use the `instancedUniform(name, type, fallback?)` TSL node (`llms.txt:118`, `README.md:233-238`).
- **Renderer hook.** `await prepareInstancedRenderer(renderer)` must run once before any `InstancedMesh2` exists,
  and `uninstallInstancedRenderer()` removes it (`BREAKING-CHANGES.md`, "Renderer preparation"). It changes how the
  renderer draws these meshes, so it touches the ADR 0015 pipeline and the read-back captures.
- **Culling and sorting run on the CPU** (linear, or a dynamic BVH from `bvh.js` `^0.0.13`, its one runtime
  dependency). GPU culling, sorting and instance updates are on its roadmap (`llms.txt:185`, `README.md:309-313`).
- **Allocation.** Getters take caller-provided targets and do not allocate (`llms.txt:73`); buffers grow on demand
  (`capacity`, `llms.txt:38`) and upload only changed ranges (`partialUpdate`, `llms.txt:166`). Per-frame allocation
  of its culling and render-list code is not verified.
- **Maturity.** Beta, MIT, one maintainer. The 1.x source was not yet pushed to the repository on 2026-11-14
  (maintainer, issues #131 and #154, 2026-11-13: "In a few days, I'll publish the code … although the package is
  already online"); only `build/index.js` and its source map ship.

## Decision

1. Adopt `@three.ez/instanced-mesh` **1.x** (never 0.3.x), pinned to an exact version, installed in the workspace
   that imports it (`apps/game` today).
2. **When it applies:** many copies of one geometry where at least one of its per-instance features pays off:
   per-instance frustum culling or BVH (scattered map props, replicated shapes over a large map), per-instance
   visibility or opacity, sorting of transparent instances, LOD or shadow LOD, or per-instance uniforms. Small pools
   that are always in view and need none of those (for example the radar markers) stay on stock `InstancedMesh`; a
   switch there needs a measured reason.
3. Different geometries sharing one material stay on `BatchedMesh`.
4. `prepareInstancedRenderer` runs once in the renderer's setup, owned by the renderer, with
   `uninstallInstancedRenderer` on teardown.

## Why

- **pmndrs (first candidate).** No pmndrs package does this for vanilla three.js: drei's `<Instances>` and `<Merged>`
  are React components, and the port's renderer is not React. Rejected because nothing fits.
- **Stock `InstancedMesh`** has none of the per-instance features: no culling inside the mesh, no LOD, no sorting.
  It remains the default where those features buy nothing.
- **`BatchedMesh`** culls and sorts per instance but is built for several geometries; it has no LOD, shadow LOD or
  per-instance uniforms for one geometry.
- **Writing our own** (TSL compute culling over a storage buffer with indirect draws) fits "prefer the GPU" best, and
  stays the upgrade path if the library's CPU culling measures too slow. It is more work than the owner asked for.

## Consequences

- The first adopting task must show, before it lands: a real-GPU frame comparison against the stock path at the
  presets' tolerance; Inspector frame times showing CPU culling does not cost more than it saves (ADR's "prefer the
  GPU" rule); no allocation per frame (T-214 check); pool and GPU memory back to baseline after a match restart; and
  the read-back captures (T-274, T-311) still passing with the renderer hook installed.
- Until 1.0 is final, each version bump is a task with the same checks. If the 1.x source never appears or the
  package stalls, the custom TSL compute path above replaces it.
- A three.js upgrade now also waits for an `instanced-mesh` release that supports the new tag.
