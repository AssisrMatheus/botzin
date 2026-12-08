# three.js game code

> **Status:** Built

How the renderer and other three.js code in `apps/game` is written. Read it with [`typescript.md`](typescript.md)
before touching `apps/game/src/renderer/`, and [`game-loop.md`](game-loop.md) for the loop, input, timing and
profiling. It targets the installed three.js (`three/webgpu`, r187) with TSL shaders, WebGPU primary and a
Classic-only WebGL 2 fallback shell (ADR 0066). The renderer is shell code (INV-STRUCTURE-005): it draws the snapshots
the Rust simulation produces and owns no game rules.

Every API name on this page was checked against `apps/game/node_modules/three` (r187). When three.js is upgraded,
re-check the names in the release notes: the WebGPU renderer still renames things between releases.

**References:** use the three.js GitHub repository at the installed tag instead of threejs.org: TSL in
[`docs/pages/TSL.html.md`](https://github.com/mrdoob/three.js/blob/r187/docs/pages/TSL.html.md), the API docs in
[`docs/pages/`](https://github.com/mrdoob/three.js/tree/r187/docs/pages), and the examples in
[`examples/`](https://github.com/mrdoob/three.js/tree/r187/examples). See AGENTS.md, "three.js references".

## Renderer setup

1. **One renderer, created once.** `createRenderer` in `src/engine/backends/create-renderer.ts` selects WebGPU when an
   adapter exists, else the WebGL 2 Classic fallback shell, else `RendererUnavailableError` (INV-PLATFORM-001,
   ADR 0066). Never construct another one.
2. **Await `init()` before any synchronous call.** `render`, `clear`, `hasFeature` and `initTexture` are
   synchronous since r181 and need an initialised renderer. Their `*Async` forms are deprecated.
3. **Drive frames with `renderer.setAnimationLoop(frame)`**, not your own `requestAnimationFrame`, and stop it with
   `setAnimationLoop(null)` on dispose. The manual recommends it; it also waits for initialisation.
4. **Cap the pixel ratio.** Phones report a `devicePixelRatio` of 2 to 3. The app renders at ratio 1 today; raise it
   only behind a quality setting that the frame budget allows (ADR 0012).
5. **Choose output precision on purpose.** `outputBufferType` defaults to `HalfFloatType`, which HDR and bloom need.
   `UnsignedByteType` halves the bandwidth at a quality cost; switch only with a measurement.
6. **MSAA is not free.** `antialias: true` means 4 samples. On a phone, compare it with a post-process AA pass
   (`fxaa`, `smaa`) under the GPU budget before adding post-processing.
7. **Handle device loss.** Set `renderer.onDeviceLost` to show a clear message and offer a reload. The match state
   lives in WASM, not on the GPU, so nothing of the game is lost with the device. Test it with `about:gpucrash` in
   Chrome.

Sources: [three.js manual: WebGPURenderer](https://github.com/mrdoob/three.js/blob/r187/manual/pages/webgpurenderer.html),
[WebGPURenderer API (r187)](https://github.com/mrdoob/three.js/blob/r187/docs/pages/WebGPURenderer.html.md),
[Toji: WebGPU device loss](https://toji.dev/webgpu-best-practices/device-loss).

## Memory leaks and object pools

The GPU memory behind a geometry, material, texture or render target is freed only when you call `dispose()`.
Garbage collection frees the JavaScript object and leaves the GPU buffers behind. Removing a mesh from the scene frees
nothing.

**Rules:**

1. **Every creator has a matching `dispose`.** A `create*` factory that allocates GPU resources returns a `dispose()`
   that frees each of them: geometries, materials, textures, render targets, skeletons, `RenderPipeline` and its
   effect nodes, and `AnimationMixer` state (`mixer.stopAllAction()`, then `mixer.uncacheRoot(root)`).
2. **Know what `dispose` does not free.** `material.dispose()` leaves its textures alive (a texture may be shared).
   `InstancedMesh.dispose()` frees its instance matrix, colour and morph data and `BatchedMesh.dispose()` frees its
   own geometry and data textures (`InstancedMesh.js:396-410`, `BatchedMesh.js:1542-1566`); neither frees the geometry
   or material you passed in (`BatchedMesh` copies a geometry you add with `addGeometry`). A texture whose image is an `ImageBitmap` (what `GLTFLoader` produces) also needs
   `bitmap.close()` to free the CPU copy.
3. **Track ownership, not the scene graph.** Every pool, geometry, material, texture, render target, listener and
   subscription has an owner and a cleanup path for despawn, match end and teardown. Shared resources (a material used by many meshes, a texture from the
   asset cache) are disposed by their owner, once, when the last user is gone. Never traverse a subtree and dispose
   everything you find: that destroys shared resources.
4. **Dispose on every exit path.** That includes match end, hot reload, route change, a failed load and the UI's
   unmount. Prefer `using` / `Symbol.dispose` where a resource has a clear scope.
5. **Pool short-lived objects.** Projectiles, explosions, decals, damage numbers and particles are taken from a
   fixed-size pool and returned to it, never created and dropped per event. A pool preallocates its meshes (or
   instance slots) at load, hides a returned item (`visible = false`, or a zero-scale instance matrix) and never
   grows past its cap. When the pool is empty, reuse the oldest item; don't allocate.
6. **No allocation in the frame loop.** No `new Vector3()`, `new Matrix4()`, array literals, closures or `.clone()`
   per frame or per tick. Keep module-level scratch objects (`const scratch = new Vector3()`) and write into them;
   this is the hot-path exception to immutability in `typescript.md`. See [`game-loop.md`](game-loop.md#no-garbage-in-the-loop).
7. **Remove listeners and observers** (`resize`, `ResizeObserver`, bus subscriptions, the animation loop) in the same
   `dispose`.

**The allocation gate (T-214, rule v2 by T-333).** `apps/game/e2e/allocation.ts` (`--mode allocation`) takes a V8
sampling heap profile (`HeapProfiler.startSampling`, 512 B, freed objects included) of a steady-state dev match on the
real GPU, once on the real clock and once on the manual clock, and judges every allocation site whose stack holds a
port-code frame (`apps/*/src`, `packages/*/src`, WASM glue). The heap may grow with the app (owner, 2026-11-11); only
allocation that repeats per frame or per tick in port code fails, so MB/s and KB-per-frame are report-only and never
gate. **Owner, 2026-11-19 (T-400):** avoid per-frame allocation, but a minimal amount is inevitable and accepted;
the gate is a profiling tool, not a target of absolute zero. Re-profile after each big milestone and refactor what
makes sense; accept a measured residue by name (`apps/game/e2e/allocation-sites.ts`) rather than contort the code.
A site with at most four samples in the window (`MINIMAL_SAMPLES`, under 2 B/frame: an event's allocation) passes
as minimal residue. The rule covers the three.js canvas
path only, the three.js HUD overlay layer included (radar, wind compass, drawn before the Solid UI): sites in the
Solid and JavaScript UI (`src/shell/`, `src/pages/`) are reported, never judged
(`UI_MODULES`). Rule v2 (`work/t-314-gate/proposal.md` section 5):

- **Frames.** A harness marker (`__allocFrameMark`, one 8 KB array per drawn frame) gives each sample a frame index; its
  own samples are excluded from sites and subtracted from totals. Each site line prints B/frame, samples, distinct
  frames, frame span, sample sizes, a 10-bin timeline and the origin, not a rounded KB figure.
- **Classes.** ONE-OFF (2 or more samples, all in one frame) is printed and never fails. SINGLE (1 sample) and RECURRING
  (2 or more distinct frames) fail unless accepted. There is no sample-count floor; DECAYING and LATE are triage notes
  and never change the verdict.
- **Accepting.** `{ key, reason, maxFrames, trigger }` in `ACCEPTED_SITES` (`apps/game/e2e/allocation-sites.ts`):
  `maxFrames` is the most distinct frames the cited trigger gives in one window (once per turn: turns plus 1; a text
  that changes once a second: 11; a lazy init: 1); the gate fails the entry above it. `kind: 'warm-up'` is JIT warm-up
  only: it needs a recorded diagnostic run with a settle of 120 s or more where the site is absent (its `work/` path in
  `reason`), and fails on any sample in the window's second half. A flat rate is real allocation, never warm-up. An
  engine entry point goes in `ENGINE_ENTRYPOINTS` with a cited three.js line. Mirror entries in the task file.
- **Settle.** The window opens after 6 s and 3000 drawn frames since READY (V8's TurboFan invocation threshold); the
  real-clock window must still hold a shot. A default `?match` fires none (idle turns time out: probe, `work/t-333`), so the
  harness presses the trigger every 2 s during the real-clock window (tray key 1, mouse button 0, as the player's hands do)
  and counts the shot events the HUD shows (`hud-last-event`: `shotFired`, `explosion`, `damaged`, `killed`, `destroyed`),
  a witness independent of any allocation site. The window is lengthened by 10 s, up to twice, when it holds none, and is
  `INVALID` when it still holds none.
- **INVALID.** A `[vite]` hot update or `[hmr]` line, a changed `performance.timeOrigin` or a HUD status other than
  `ready` at STOP ends the run `INVALID`: summary line `allocation summary: INVALID`, exit code 3, never PASS or FAIL;
  run it again without editing files.
- **Control.** `--plant` opens the pages with `?leak=alloc` (`src/debug/planted-leak.ts`, dev and debug builds only), a
  16 B allocation per drawn frame in port code, which must FAIL as RECURRING on both clocks.
- **Server.** The dev server (default) or, with `--server debug`, a built debug bundle; see the T-333 measurement
  (`docs/research/allocation-gate-built-vs-dev.md`).

Raw profiles and site lists land in `BOTZIN_ALLOCATION_DIR` (default `work/allocation`).

**Diagnosing a site (T-327).** `BOTZIN_JS_FLAGS="<flags>"` adds one `--js-flags=` switch to every harness browser
(`apps/game/e2e/browser.ts`); unset, nothing changes. A run with V8 flags is a diagnostic, never an oracle run.
`--allow-natives-syntax` lets a CDP script read `%GetOptimizationStatus(fn)` of a port function found with
`Runtime.queryObjects(Function.prototype)` (recipe: `work/t-327/exp/opt.ts`; Chrome 156 bits: 8 optimised,
16 Maglev, 32 TurboFan, 16384 Sparkplug baseline). `--log-deopt --logfile=<abs>/v8-%p-%t.log --no-logfile-per-isolate`
writes every deopt with its source position and reason; the renderer's stdout is `/dev/null`, so `--trace-*` output
is lost, and the log file needs the renderer sandbox off (an experiment-only switch). A function sitting in Sparkplug
boxes every double it computes: read its tier before changing its code shape.

**Boxed stores in optimised code (T-327).** A function in TurboFan still allocates 12 B per double stored into a field
whose representation went Tagged, and V8 tracks that per property across a whole class or literal shape for the life
of the page. In the match under r186, three.js's unsized canvas `DepthTexture` made `Vector3` `x`/`y` Tagged at the first frame
(`TextureSource.getSize` passed `undefined` to `Vector3.set`); r187 no longer does: `getSize` writes
`data.width || 0, data.height || 0, data.depth || 0` (`textures/TextureSource.js:97`, PR #34615), so re-measure
before applying the `Vector3` seed again. And a BigInt `{ x, y }` in a networking dependency does
the same to every `{ x, y }` literal. The cause, the seed that fixes `Vector3`, the technique per case (per-object
numbers in `Float64Array` cells, `Vector2`/`Vector4` fields, `matrixWorld.elements` read directly) and a five-step
checklist per site: [`docs/research/hud-allocation.md`](../research/hud-allocation.md).

**One shape for objects the frame path reads (T-419).** An object a per-frame function reads by field, and that comes in
several kinds or comes and goes (a spawned projectile, a field item), is an instance of one class whose constructor sets
every field in one order, never a literal per kind or a literal that gains fields later; and what a per-frame function
calls on it is made once (a pooled handle, a prototype method), never a closure per spawn. A new shape, or a per-spawn
object a collection frees, throws away every optimised reader, and a large function such as the camera rig's `frame` then runs in
Sparkplug for about a thousand frames, a heap number per double it reads
([`docs/research/hud-allocation.md`](../research/hud-allocation.md#map-churn-on-the-frame-path-t-419)).

**Checking it:** every task adding pooled or GPU objects names their cleanup path and adds a check that pool sizes and
`renderer.info.memory` counts return to baseline after a match restart. A leak test runs N match start/stop cycles and asserts that `renderer.info.memory` returns to its
baseline: the counts (`geometries`, `textures`, `renderTargets`, `programs`) and the byte sizes (`texturesSize`,
`attributesSize`, `total`), plus the JS heap. Treat a steady rise across cycles as a bug. For a leak the counters
cannot explain, take two heap snapshots in Chrome DevTools and compare retained `Texture` and `BufferGeometry` objects.

Sources: [three.js manual: How to dispose of objects](https://github.com/mrdoob/three.js/blob/r187/manual/pages/how-to-dispose-of-objects.html),
[three.js manual: Cleanup](https://github.com/mrdoob/three.js/blob/r187/manual/pages/cleanup.html),
`three/src/renderers/common/Info.js` (r187).

## Draw calls, instancing and animation

Draw calls and pipeline switches cost more than triangles. Many copies of one mesh must cost one draw.

**Library selection (owner rule, 2026-11-07).** Use a library only when the original's code does not already handle
the job and a native port is not the better path; let the evidence decide, and record the choice in an ADR comparing
at least one other candidate. Use [anime.js with its three.js adapter](https://animejs.com/documentation/adapters/threejs-adapter/)
only for tweens and UI or presentation motion. Never use it for character skeletal animation (DTS sequences stay
ported) or gameplay state: no tween may drive anything the simulation reads. For physics, see the
[Jolt rules](game-loop.md#libraries-and-physics).

**Prefer pmndrs (owner rule, 2026-11-07).** When a library is warranted, a [pmndrs](https://github.com/pmndrs)
package that fits is highly recommended (for example zustand for the store between the UI and the renderer, or
pmndrs text/uikit for world-space text). It is the first candidate in the ADR; choose another only for a stated reason,
such as no WebGPURenderer/TSL support at the installed three.js tag or a conflict with an invariant.

**Prefer the GPU (owner rule, 2026-11-07).** When a rendering job can run on the GPU or on the CPU, run it on the GPU:
instancing and batching over one mesh per object, TSL vertex work (animation, billboards, wind, fades) over per-frame
JavaScript loops that rewrite buffers, and compute nodes over CPU particle or culling loops. A CPU path needs a
measured reason in the task (Inspector or `test:perf` numbers), such as a data set too small to amortise an upload.
This applies only to presentation: anything the simulation reads stays in the deterministic Rust/WASM tick.

- **Same geometry and material, many copies:** `InstancedMesh`. Allocate `count` for the maximum at load, write
  transforms with `setMatrixAt` and colours with `setColorAt`, lower `mesh.count` to draw fewer, and set
  `instanceMatrix.needsUpdate = true` only when something moved. To upload part of the buffer, call
  `instanceMatrix.addUpdateRange(start, count)`. Leave the usage at its default: the WebGPU backend does not use
  `setUsage` to create the buffer, but `Attributes.update` re-uploads an attribute on every render while its usage is
  `DynamicDrawUsage` (`renderers/common/Attributes.js:162`), whether or not `needsUpdate` was set.
- **Per-instance features (owner, 2026-11-14; ADR 0026):** when copies of one geometry need per-instance culling or
  a BVH, visibility, opacity, sorting, LOD, shadow LOD or uniforms, use `InstancedMesh2` from
  `@three.ez/instanced-mesh` 1.x (WebGPU and TSL; never 0.3.x, which is WebGL-only). Small pools that are always in
  view stay on `InstancedMesh`.
- **Culling instanced meshes:** the whole `InstancedMesh` is culled as one object against a bounding sphere that is
  computed once, lazily, and then cached. If instances move, call `computeBoundingSphere()` after moving them or set
  `frustumCulled = false`; otherwise the mesh vanishes when its first-frame sphere leaves the view.
- **Different geometries, one material:** `BatchedMesh` (`addGeometry`, `addInstance`, `setMatrixAt`). It culls and
  sorts per instance (`perObjectFrustumCulled`, `sortObjects`), so it suits the map's `TSStatic` props.
- **Static scenery that never moves:** merge it at load into as few meshes as the material set allows, or put it in
  a `BundleGroup` (a WebGPU render bundle; set `needsUpdate` when its contents change). Bundles cut JavaScript
  overhead per draw, not the number of draws, so batch first.
- **Variants through data, not materials.** Each new material and render state is a new pipeline. Express per-object
  differences as TSL uniforms, instance attributes or storage buffers (`instancedArray`, `storage`, read with
  `instanceIndex`), so one material serves every variant.
- **GPU-only systems on compute.** Particles and other effects with no gameplay result can live in storage buffers
  updated by a compute node (`Fn(...)().compute(n)`, run with `renderer.compute`). Nothing the simulation needs is
  read back from the GPU.
- **Skinned animation:** one `AnimationMixer` per animated model, clips loaded once from glTF and shared, actions
  created once and reused (`clipAction` is cached per root). Drive mixer time from the render loop's interpolated
  time, not from the simulation tick. Animation is presentation only: it never feeds back into the simulation.
- **Many animated copies:** don't clone a skeleton per copy. Bake clips into a vertex animation texture or a bone
  matrix texture and sample it in TSL from `instanceIndex`, with a per-instance clip and phase, so N bots cost one
  draw. TSL's `computeSkinning` can skin into a storage buffer in a compute pass. Pick the method with a measurement
  once more than a few bots are on screen (`HYPOTHESIS` which is faster on phones).
- **Level of detail:** use `LOD` (`addLevel(object, distance, hysteresis)`; the renderer updates it each frame) for
  meshes that are often far from the camera. Fewer vertices also means less skinning work.
- **Shadows cost a draw per caster per shadow map.** Set `castShadow` only on objects that need it, and keep shadow
  casters instanced or batched like the main pass.

Sources: [InstancedMesh](https://github.com/mrdoob/three.js/blob/r187/docs/pages/InstancedMesh.html.md),
[BatchedMesh](https://github.com/mrdoob/three.js/blob/r187/docs/pages/BatchedMesh.html.md),
[BundleGroup](https://github.com/mrdoob/three.js/blob/r187/docs/pages/BundleGroup.html.md),
[render bundles PR discussion](https://github.com/mrdoob/three.js/pull/28347),
[GPU Gems 3, ch. 2: animated crowd rendering](https://developer.nvidia.com/gpugems/GPUGems3/gpugems3_ch02.html),
[Babylon.js: vertex animation textures](https://doc.babylonjs.com/lite/architecture/15-vertex-animation-texture),
`three/src/math/Frustum.js` and `three/src/renderers/webgpu/utils/WebGPUAttributeUtils.js` (r187).

**Matrix work in the frame.** Resolve named nodes once per visual lifetime, and invalidate the cached reference
when its holder or visual changes. To read one node's world position, refresh only the ancestor path (including
static intermediate nodes) and that node, root first. Do not traverse a whole subtree with
`updateMatrixWorld(true)` or search with `getObjectByName` each frame. The match camera and mission-wall eye
share this helper (`scenes/match/control-eye.ts`); the test must cover a moved ancestor and a replaced visual.

## Not filling up memory

- **Budget GPU memory, not file size.** A 2048² RGBA8 texture is 16 MiB on the GPU, about 21 MiB with mipmaps,
  whatever its WebP size was. Size textures to their on-screen use; 2048 is the ceiling, 1024 or less the norm on
  mobile.
- **Know the phone's budget.** A browser tab that uses too much memory on a phone is killed, not slowed. Until T-078
  measures a device, keep total GPU memory (`renderer.info.memory.total`) under 256 MB (`HYPOTHESIS`: a working
  number for a mid-range phone, not a measured limit).
- **Share everything shareable.** One geometry, material and texture per asset, held by the asset cache and
  reference-counted. Variants differ through TSL uniforms or instance attributes, not copies.
- **Free CPU copies after upload** when nothing reads them again: close image bitmaps and drop large typed arrays
  once the GPU has them, unless picking needs the data (collision lives in WASM).
- **Pack render targets.** Post-processing attachments are RGBA16F by default. Set an attachment's `type` to
  `UnsignedByteType` when its data fits in 8 bits (colours, packed normals), and render half-resolution effects
  (bloom, volumetrics) at half resolution.
- **Cap every pool, cache and history buffer.** Rollback history, log ring buffers, sound pools and the asset cache
  each have a fixed maximum and evict when full.
- **Watch the numbers.** The debug HUD shows `renderer.info.memory.total`, `renderer.info.render.drawCalls` and
  `triangles` (per frame; `calls` is the running total) and the JS heap. A change that raises any of them after load
  is reviewed like a behaviour change. If you drive several renders per frame, set `renderer.info.autoReset = false`
  and call `renderer.info.reset()` once per frame.

Sources: [three.js manual: WebGPU post-processing (MRT packing)](https://github.com/mrdoob/three.js/blob/r187/manual/pages/webgpu-postprocessing.html),
`three/src/renderers/common/Info.js` (r187).

## Asset loading and streaming

Formats follow INV-ASSETS-001: glTF for models and animation, WebP or AVIF for textures, Ogg for sound, or an
original format the renderer loads directly.

1. **Load what the first frame needs, then stream the rest.** The match starts once the map, the bots and the weapon
   are loaded; ambient sound, music and distant detail load after the first frame.
2. **Fetch in parallel, decode off the main thread.** `GLTFLoader` already decodes images with `ImageBitmapLoader`
   (`createImageBitmap`); do the same for loose textures, and parse anything heavy (original Torque formats) in a
   worker or in WASM. Never block the frame loop on a fetch or a decode.
3. **One cache keyed by asset URL.** Two requests for the same file share one promise and one GPU resource.
4. **Upload and compile before the match shows.** `renderer.initTexture(texture)` uploads a texture ahead of its
   first draw. `await renderer.compileAsync(scene, camera)` builds every pipeline the scene needs; for an object
   added later, pass it with its target scene (`compileAsync(object, camera, scene)`). Set lights, environment, fog
   and output settings first: a pipeline compiled under other settings is compiled again on first draw.
5. **Spread late uploads.** Assets that arrive mid-match are uploaded and compiled a few per frame, hidden until
   ready, so one frame never stalls on many uploads.
6. **Prefer smaller encodings.** For large glTF meshes and animation, prefer meshopt (`EXT_meshopt_compression`,
   `GLTFLoader.setMeshoptDecoder`): it decodes fast and also packs animation. Draco (`setDRACOLoader`) compresses
   static geometry harder but decodes slower and in a worker.
7. **Prefer GPU-compressed textures.** KTX2/Basis (`KTX2Loader`, which detects ASTC, ETC2 and BC support through
   `renderer.hasFeature`) stays compressed on the GPU: ASTC 4×4 and BC7 use 8 bits per texel against 32 for RGBA8.
   The owner approved KTX2 on 2026-10-30 (INV-ASSETS-001); the pipeline is chosen in T-094's ADR. Use WebP/AVIF where
   KTX2 doesn't help, such as DOM/UI images.
8. **Cache across sessions** with HTTP caching (content-hashed file names, `Cache-Control: max-age=31536000,
immutable`) rather than a custom store.

Sources: [GLTFLoader (r187 source)](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js),
[KTX2Loader](https://github.com/mrdoob/three.js/blob/r187/docs/pages/KTX2Loader.html.md),
[Khronos: KTX 2.0](https://www.khronos.org/ktx/), [meshoptimizer / gltfpack](https://github.com/zeux/meshoptimizer),
[MDN: Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control),
[forum: compileAsync and first-render lag](https://discourse.threejs.org/t/reduce-first-render-lag-renderer-compileasync-is-not-doing-anything/86191).

**Rematches.** Cache the compiled `WebAssembly.Module`, not a mutable instance or session. Key the bounded
cache by the exact version bytes, share pending compilation on a same-build load, and evict a failed compilation
so the next attempt can retry. Each match gets fresh memory and exports. The cost of compilation belongs to
loading, not every rematch (`scenes/match/sim/sim-wasm.ts`).

## WebGPU and TSL

- **Shaders are TSL.** No `ShaderMaterial`, `RawShaderMaterial` or `onBeforeCompile`; the WebGPU renderer does not
  support them. Node materials (`MeshStandardNodeMaterial` and friends) with `colorNode`, `positionNode` and similar
  slots replace them.
- **Uniforms through nodes.** Create a `uniform(value)` once and set `.value` each frame; never rebuild a node graph
  to change a number, because that compiles a new pipeline. Use `uniformArray` for small fixed arrays and storage
  buffers for anything per instance or large.
- **Few pipelines.** Every distinct material and render state combination is a pipeline. Count `info.memory.programs`
  after load; it should stop growing once the match starts.
- **Post-processing is a `RenderPipeline`** (renamed from `PostProcessing` in r183; the old name is deprecated). Build
  it once: `pass(scene, camera)` for the scene, effect nodes from `three/addons/tsl/display/*`, the result in
  `renderPipeline.outputNode`, and call `renderPipeline.render()` instead of `renderer.render`. The renderer merges
  effects into as few passes as it can.
- **One scene pass, many outputs.** Get extra per-pixel data (emissive, normals, velocity) from the same pass with
  `scenePass.setMRT(mrt({ output, emissive }))` and `getTextureNode(name)`; depth comes free. Don't render the scene
  twice for an effect.
- **Keep the frame HDR until the end.** Tone mapping and colour-space conversion run once, at the end of the chain.
  To put an effect after them (FXAA must see sRGB), set `outputColorTransform = false` and place `renderOutput()`
  yourself.

**Preparing for the G1 effects** (shadows, god rays, bloom and HDR, fog and volumetrics, `docs/requirements.md`):

| Effect      | r187 building block                                                                                            | Keep in mind now                                                          |
| ----------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Shadows     | `light.castShadow`, `renderer.shadowMap`, `CSMShadowNode` (`three/addons/csm/`) for the sun                    | Few casters; one directional sun; cascades only where the view needs them |
| Bloom, HDR  | `bloom()` (`BloomNode`) on an `emissive` MRT output; half-float output buffer                                  | Bright things set `emissive`; materials stay in linear HDR                |
| God rays    | `godrays(depthNode, camera, light)` (`GodraysNode`)                                                            | Needs the scene depth and a shadow-casting light                          |
| Fog         | `scene.fogNode = fog(color, rangeFogFactor(near, far))`; also `densityFogFactor`, `exponentialHeightFogFactor` | Already used for the world fog; keep it a node, not a material copy       |
| Volumetrics | `VolumeNodeMaterial`, `texture3D`, ray-marching in TSL                                                         | Render at reduced resolution and upsample                                 |

Each one adds GPU time. Add it behind a quality setting, measure it against the ADR 0012 budget, and keep the MVP look
(the original's) as the low setting.

Sources: [three.js manual: WebGPU post-processing](https://github.com/mrdoob/three.js/blob/r187/manual/pages/webgpu-postprocessing.html),
[RenderPipeline](https://github.com/mrdoob/three.js/blob/r187/docs/pages/RenderPipeline.html.md),
[BloomNode](https://github.com/mrdoob/three.js/blob/r187/docs/pages/BloomNode.html.md), [TSL](https://github.com/mrdoob/three.js/blob/r187/docs/pages/TSL.html.md),
[Toji: WebGPU buffer uploads](https://toji.dev/webgpu-best-practices/buffer-uploads).

## GPU compute and timing

Owner rule (2026-11-07): TypeGPU's performance ideas are the reference for our GPU code, and three.js r187 does the
work ([ADR 0017](../adr/0017-typegpu.md): TypeGPU is not adopted for the MVP). Each idea below comes from TypeGPU's
[compute shaders](https://docs.swmansion.com/TypeGPU/fundamentals/compute-shaders/) and
[timestamp queries](https://docs.swmansion.com/TypeGPU/advanced/timestamp-queries/) pages, mapped to the installed
source (`apps/game/node_modules/three/src`, 0.187.0). A kernel's output is presentation only. Nothing it computes
feeds the simulation (INV-STRUCTURE-005).

**Parallelism (TypeGPU: guarded pipelines, `dispatchThreads(n)`, `dispatchWorkgroups`).**

- `Fn(() => { … })().compute(count, workgroupSize)` (`nodes/gpgpu/ComputeNode.js:300`) is the guarded pipeline: with a
  numeric `count`, three adds `if (instanceIndex >= count) return;` (`ComputeNode.js:222-228`) and dispatches
  `ceil(count / workgroupSize)` workgroups, splitting into Y past `maxComputeWorkgroupsPerDimension`
  (`renderers/webgpu/WebGPUBackend.js:1958-1996`). The guard is added only while `builder.allowEarlyReturns` is true,
  and a kernel that holds a `workgroupBarrier()` sets it to false (`nodes/gpgpu/BarrierNode.js:35-39`), so such a
  kernel has no guard: bounds-check `instanceIndex` yourself and let every thread reach the barrier.
  `instanceIndex` is the thread id (`nodes/core/IndexNode.js:161`).
- The workgroup size defaults to `[64]`. It must have 1 to 3 positive integers; a bad one is logged as an error, not
  thrown (`ComputeNode.js:260-283`, `computeKernel`).
  Keep 64 unless a measurement says otherwise. Use a multiple of 32 and at most 256 threads per group: that is the
  WebGPU default `maxComputeInvocationsPerWorkgroup`, and phones don't raise it.
- Update `computeNode.count` to change how many threads run. Never build a new node for that: it is read through a
  uniform (`ComputeNode.js:187-191`), so the pipeline is reused.
- Share data inside a group with `workgroupArray(type, n)` (`nodes/gpgpu/WorkgroupInfoNode.js:277`) and
  `workgroupBarrier()` (`nodes/gpgpu/BarrierNode.js:90`). Accumulate across groups with atomics (`atomicAdd`,
  `nodes/gpgpu/AtomicFunctionNode.js:264`).

**Multi-dimensional compute (TypeGPU: `dispatchThreads(x, y, z)`, 2D/3D workgroups).**

- For a grid (a heightmap, a texture, a 3D volume), use a 2D or 3D workgroup, `computeKernel([8, 8])` or `[4, 4, 4]`,
  and an explicit dispatch: `.compute([gx, gy, gz])`, which sets `dispatchSize` (`ComputeNode.js:300-313`), or
  `renderer.compute(computeKernel(fn, [8, 8]), [gx, gy, gz])` (`renderers/common/Renderer.js:3218`). Pass a dispatch
  size to `renderer.compute` only for a node made with `computeKernel()`: for a node made with `compute(count)` or
  `.compute([…])` it throws (`Renderer.js:3238-3242`). Here `gx = ceil(width / 8)` and so on.
- Read the coordinate from `globalId` (`nodes/gpgpu/ComputeBuiltinNode.js:217`), the in-group one from `localId`
  (`:224`), and the group from `workgroupId` and `numWorkgroups` (`:209, :182`). With an explicit dispatch there is
  no automatic guard, so bounds-check `globalId.xy` against the grid size yourself.
- When the GPU decides the dispatch size, pass an `IndirectStorageBufferAttribute` (`Three.WebGPU.js:27`). The backend
  calls `dispatchWorkgroupsIndirect` (`WebGPUBackend.js:1948-1956`), and `renderer.compute` uploads the attribute first
  (`Renderer.js:3883-3893`, `_updateDispatchSize`).

**Resource swap and management (TypeGPU: typed buffers, `.$usage`, immutable bind groups cached per combination,
`root.destroy()`).**

- **Create once, reuse.** Storage comes from `instancedArray(count, type)` (`nodes/accessors/Arrays.js:47`) or
  `storage(new StorageBufferAttribute(…), type, count)` (`nodes/accessors/StorageBufferNode.js:396`). Create it at
  engine or match setup and size it for the largest case. Never create a buffer, node or compute node in a frame or
  tick. Writing `attribute.array` and setting `needsUpdate` re-uploads into the same buffer.
- **Ping-pong.** For state that reads the last step and writes the next, use two buffers and two compute nodes built
  once (A to B, B to A), and alternate which one you dispatch. This is TypeGPU's "one bind group per combination,
  cached" rule. Don't swap buffers by changing a storage node's `value`: r187 still caches buffer data by `value`
  (`StorageBufferNode.js:175-183`), and no documented path rebinds it (`HYPOTHESIS` that it would rebuild or go
  stale). Mark inputs
  `.toReadOnly()` (`StorageBufferNode.js:267`).
- **Read in materials without a copy.** `positions.toAttribute()` or `storage(...).element(instanceIndex)` in a
  `positionNode` reads the compute output in the same frame on the GPU.
- **Disposal owner.** In r187, `computeNode.dispose()` frees its pipeline and bindings (the `dispose` listener in
  `Renderer.js:3281-3290`, `Bindings.deleteForCompute` at `Bindings.js:281-289`). It does **not** free storage
  buffers: `_destroyBindings` frees uniform buffers and samplers only (`Bindings.js:372-422`). What frees a storage
  buffer's GPU memory is the attribute: `attribute.dispose()` on a `StorageBufferAttribute` now destroys its GPU buffer
  and removes it from the `renderer.info` counters, through the `dispose` listener `Attributes.update` adds to every
  buffer attribute (`renderers/common/Attributes.js:144-150`, `delete` at `:75-98`;
  `renderers/webgpu/utils/WebGPUAttributeUtils.js:439-450`; `Info.js:324-336`; new in r187, PR #34664 and #34666).
  Disposing a rendered geometry that uses the attribute frees it too (`Geometries.js:206-247`), and so does
  `renderer.dispose()` (`Renderer.js:3019-3064`, `Attributes.js:174-188`). The compute node never does it, so give each storage buffer an owner
  that calls `dispose()` on its attribute at teardown. Prefer creating them at engine setup, owned by the match engine,
  and resetting their contents at a restart (a clear pass or an upload) over creating new ones; the restart check then
  holds. `renderer.info.memory.storageAttributes` and `storageAttributesSize` (`renderers/common/Info.js:109-131`) are
  the counters to add to `window.botzin.resources()`.

**Timings (TypeGPU: `withPerformanceCallback`, `createQuerySet('timestamp', n)`, `resolve()` then `read()`, the
`available` flag).**

- **Per pass.** With `trackTimestamp: true` (`createRenderer` in `engine/backends/create-renderer.ts`), the backend writes begin and end
  timestamps for every render pass and every compute group (`WebGPUBackend.js:944, 1889`, `initTimestampQuery`
  `:2622`), keyed by uid (`renderers/common/TimestampQueryPool.js:95-131`). Name compute nodes with `.setName()`
  (`ComputeNode.js:125`) so that the Inspector and the logs say which kernel cost what.
- **Reading.** `renderer.resolveTimestampsAsync('render' | 'compute')` (`Renderer.js:3369`) returns the total.
  `renderer.backend.getTimestamp(uid)` (`renderers/common/Backend.js:599`) returns one pass, which is what the
  Inspector shows (`examples/jsm/inspector/RendererInspector.js:351, 386`). There is one resolver per pool. While the
  Inspector is attached it resolves, and `recordGpu` in `match-engine.ts` stands down (T-095).
- **Never stall the frame.** Resolves are asynchronous and coalesced: a second call while one is pending returns the
  same promise (`renderers/webgpu/utils/WebGPUTimestampQueryPool.js:96-119`), the same as TypeGPU's `available`
  check. Never `await` a resolve or a readback inside the frame. Fire it, keep the frame id, and drop results that
  overlap (`recordGpu` does this). For compute results the CPU needs (debug and tests only), use
  `renderer.getArrayBufferAsync(attribute, readbackBuffer)` with a `ReadbackBuffer` created once
  (`Renderer.js:2420`, `renderers/common/ReadbackBuffer.js`). Release it after reading and dispose it at teardown.
- **Fallback when the adapter lacks `timestamp-query`.** three requests every feature the adapter has
  (`WebGPUBackend.js:231-246`) and quietly turns `trackTimestamp` off when the feature is missing (`:298`). The
  Inspector logs "GPU Timestamp Queries not available" (`examples/jsm/inspector/Inspector.js:314-318`). Check
  `renderer.hasFeature('timestamp-query')` (`Renderer.js:3384`) once after `init()`. When it is false, report
  `device.queue.onSubmittedWorkDone()` wall time, labelled approximate (`recordGpu`). ADR 0012 budget gates read only
  real timestamps.

## Data-driven, deterministic, pure

Game logic is data plus pure functions (INV-DATA-001, ADR 0011). The simulation is Rust in WASM; the renderer only
reads its snapshots. [`game-loop.md`](game-loop.md#determinism) has the rules for the simulation side.

- **Content is stateless JSON** (what a bot, weapon or map is). **State is separate JSON** (health, position, ammo,
  round, score) that refers to content by id. Neither holds three.js objects.
- **The renderer is a view.** It maps snapshot entities to pooled scene objects by entity id each frame: take from
  the pool when an id appears, update transforms from the snapshot, return to the pool when the id disappears. No
  game rule (damage, turn, physics) is computed in TypeScript.
- **Interpolate, never extrapolate state.** Draw each entity between the last two snapshots with the loop's leftover
  fraction. Rendering never writes simulation state.
- **Presentation-only effects** (particles, camera shake, animation blending) may use their own non-deterministic
  time and randomness, because nothing reads them back. Anything that can change the outcome of a match goes
  through the simulation.
- **Test the pure parts without a GPU.** Snapshot-to-scene mapping, interpolation and pool bookkeeping are plain
  functions with unit tests; only the final draw needs a browser.
