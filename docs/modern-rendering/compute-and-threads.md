# GPU compute and threads

> **Status:** Planned

How the Modern features use compute shaders (one-, two- and three-dimensional dispatch), what storage they may
write, and what work may move to CPU threads. ADR 0017 already decides that GPU compute is three.js TSL compute
nodes and that TypeGPU is a supplement on a named trigger; this page applies that to the Modern features and adds
the rules those features share.

## Reasoning

**The reference spends nearly half of its GPU time in compute.** In the sunlit-park frame, compute dispatches take
about 4.6 ms of 10.5 ms (`cap-*`, frame3532 passes 0, 2, 4, 6, 51, 61, 70): the probe GI trace and update, the water
simulation, the light clusters, the probe GI gather, the fog volume, and the water reflection with its cube mips
([`reference-frame.md`](reference-frame.md)). It uses whichever dispatch shape fits the data:

| Workgroup size      | Used for (frame3532)                                                             | Dispatch counts seen               |
| ------------------- | -------------------------------------------------------------------------------- | ---------------------------------- |
| 8 x 8 x 1           | Image-shaped work; also one column of the fog volume per invocation (11 shaders) | 40 x 18 x 192, 340 x 161, 170 x 81 |
| 4 x 4 x 4           | Volume-shaped work on the 320 x 144 x 192 fog volume                             | 80 x 36 x 48                       |
| 16 x 16 x 1         | Two 4096 x 2048 half-float textures, read one and write the other                | 256 x 128                          |
| 64, 32, 256 x 1 x 1 | Lists and buffers                                                                | 16384; 19; 1 x 256 x 7             |

Three things follow for the port.

1. **Shape the dispatch like the data.** A grid is a 2D dispatch, a volume a 3D one. The invocation reads its cell
   from `globalId` directly, neighbours share a workgroup, and there is no index arithmetic to get wrong.
2. **Compute cost does not shrink with render resolution.** A 160 x 90 x 64 fog volume costs the same at any render
   scale. That is the point of it (a march per screen pixel would not be affordable), and it is why
   [`dynamic-resolution.md`](dynamic-resolution.md) leaves compute out of its signal.
3. **Work that changes rarely is done rarely.** The map never changes (T-143), so geometry-only results are baked
   once at load; lighting-dependent results are rebaked only on a lighting change event, in chunks under a frame
   budget ([`lighting-rebakes.md`](lighting-rebakes.md), ADR 0028), never every frame.

## WebGPU limits that shape the design

Core defaults, guaranteed on every WebGPU device (`webgpu-spec`, `mdn-limits`):

| Limit                                  | Default        | Consequence                                                                 |
| -------------------------------------- | -------------- | --------------------------------------------------------------------------- |
| `maxComputeInvocationsPerWorkgroup`    | 256            | 8 x 8, 4 x 4 x 4 and 64 all fit; 16 x 16 fits exactly; 16 x 16 x 2 does not |
| `maxComputeWorkgroupSizeX` / `Y` / `Z` | 256 / 256 / 64 |                                                                             |
| `maxComputeWorkgroupsPerDimension`     | 65535          | A grid of any size the port uses fits one dispatch                          |
| `maxStorageTexturesPerShaderStage`     | 4              | One compute step writes at most four textures                               |
| `maxStorageBuffersPerShaderStage`      | 8              |                                                                             |
| `maxTextureDimension3D`                | 2048           |                                                                             |
| `maxColorAttachmentBytesPerSample`     | 32             | Bounds the scene pass MRT ([`frame.md`](frame.md), "Buffers")               |

**Storage texture formats** decide what a compute step may write (`webgpu-spec` section 26.1.1):

| Format                                      | Write-only storage | Read-write storage            | Filterable when sampled        |
| ------------------------------------------- | ------------------ | ----------------------------- | ------------------------------ |
| `rgba16float`                               | core               | needs `texture-formats-tier2` | core                           |
| `rgba8unorm`                                | core               | needs `texture-formats-tier2` | core                           |
| `r32float`                                  | core               | core                          | only with `float32-filterable` |
| `rgba32float`                               | core               | needs `texture-formats-tier2` | only with `float32-filterable` |
| `r16float`, `r8unorm`, `rg11b10ufloat`, ... | needs `tier1`      | some with `tier2`             | core                           |

Support at the time of the research (`web3dsurvey`): `texture-formats-tier1` 93%, `texture-formats-tier2` 84%,
`float32-filterable` 91% overall but 72% on Android and 57% on iOS.

**Rules that follow:**

- **Write `rgba16float` (or `rgba8unorm`) with write-only access, and read the result back as an ordinary sampled
  texture in the next step.** This needs no optional feature and gives filtered reads. It is how the fog volume and
  every 2D map on these pages are specified.
- **Never read and write the same texture in one step.** Use two textures and swap (ping-pong). Read-write storage
  would save one texture but needs `tier2`. A public WebGPU effect made the same choice for a browser reason: it
  keeps two state textures, one sampled and one write-only, because "Safari does not support" the read-write form
  (`heckel-motion-2026`).
- **Never rely on a filtered 32-bit float texture.** A value that needs 32 bits and filtering is stored as
  half-float, or filtered by hand.
- three.js requests every optional feature the adapter offers (`three-webgpu-backend` `WebGPUBackend.js:229-250`),
  so a feature check is `renderer.hasFeature( name )` after `await renderer.init()`. A feature module that needs an
  optional WebGPU feature refuses to create, with an error value, when it is absent; the tier resolver then drops to
  the tier's fallback for that feature ([`quality-tiers.md`](quality-tiers.md), "Dependencies").

## Dispatch shapes in three.js r186

For a first reading of TSL compute (what a workgroup and a dispatch are, `instancedArray`, `instanceIndex` and how
its meaning depends on the stage, `wgslFn`, `compute` against `computeKernel`), `heckel-tsl-2025` is the gentlest
public introduction, and it shows the move this project also made: particle state in storage buffers updated by
compute, in place of the float render target and simulation pass of `heckel-particles-2022`. It states no three.js
revision, so the installed r186 source cited below decides every detail
([`research/heckel-articles.md`](research/heckel-articles.md), section 3).

`Fn( ... )().compute( count, workgroupSize )` has two meanings, and confusing them is the easy mistake
(`three-compute` `ComputeNode.js:294-306`, `three-webgpu-backend` `WebGPUBackend.js:1917-1984`):

| `count` is | Meaning                                                                                                                                                         | Bounds check                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| a number   | **Invocations.** Dispatches `ceil( count / workgroup invocations )` groups in one dimension                                                                     | Generated: `if ( instanceIndex >= count ) return`                     |
| an array   | **Workgroups per axis**, passed straight to `dispatchWorkgroups`. For a `W x H` grid with 8 x 8 groups it is `[ ceil( W / 8 ), ceil( H / 8 ) ]`, not `[ W, H ]` | **None.** The shader must discard invocations outside the grid itself |

| Shape | Workgroup size | Use in the port                                                                                              |
| ----- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| 1D    | `[ 64 ]`       | Particles, per-light and per-cluster lists (`ClusteredLightsNode` uses one invocation per cluster)           |
| 2D    | `[ 8, 8 ]`     | Terrain-derived maps, the integration step of the fog volume (one invocation per column, looping over depth) |
| 3D    | `[ 4, 4, 4 ]`  | The injection and lighting step of the fog volume                                                            |

All three are 64 invocations, the general advice for WebGPU where the ideal size cannot be queried
(`webgpufund-compute`), and they match what the reference uses for the same kinds of work. ADR 0017's "guarded
compute dispatch with workgroup size 64" is the 1D row; the 2D and 3D rows are its "2D/3D dispatch for grids".

Other r186 facts the features use ([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md),
section 11):

- `renderer.compute( nodeOrArray )` is one compute pass and one GPU timestamp pair. An array of nodes runs in order
  inside that pass. Separate calls give separate rows in the Inspector's Performance tab.
- A compute node referenced from a material graph runs once per frame by itself (`three-compute`
  `ComputeNode.js:109, 162-177`). The port does not rely on that: features call `renderer.compute` explicitly, in
  the order of [`frame.md`](frame.md), so the order is visible and testable.
- **Indirect dispatch** is supported (`IndirectStorageBufferAttribute`): one compute step can size the next without
  a readback.
- `textureStore( tex, coord, value ).toWriteOnly()` writes a 2D or 3D storage texture; `texture3D( tex, uvw )`
  samples it filtered in a material (`three-storagetex-node`, `three-tex3d-node`). `Storage3DTexture` is exercised
  in the package only by the voxel GI module, and by one official example with the default 8-bit format
  (`three-vxgi-volume`, `three-compute-3d`). A half-float 3D storage texture is expected to work and is a
  `HYPOTHESIS` until the first fog-volume task runs it.
- Storage buffers made with `attributeArray` are not freed when replaced (a TODO in `three-clustered`
  `ClusteredLightsNode.js:448-449`). Compute storage is therefore sized once for the largest tier and reused; a
  tier change alters how much of it is used, not its size. This is also ADR 0017 item 8.
- Compile off the frame: `renderer.compileComputeAsync` and `renderer.compileAsync` during loading and during a
  preset switch's rebuild (`three-renderer` `Renderer.js:1115`), never the first time a match draws.

### Code sketch: 2D dispatch with ping-pong

A terrain-shaped map blurred in place, as the shape every 2D job on these pages follows. Written against the
installed r186 API; not run.

```ts
import {
  Fn,
  globalId,
  If,
  ivec2,
  Return,
  textureLoad,
  textureStore,
  vec4
} from 'three/tsl';
import {
  HalfFloatType,
  StorageTexture,
  type WebGPURenderer
} from 'three/webgpu';

const GROUP = 8;

/** Two half-float maps of one size: each step reads one and writes the other. Created once, never per frame. */
export const createPingPong = (size: number) => {
  const make = () => {
    const texture = new StorageTexture(size, size);
    texture.type = HalfFloatType; // rgba16float: write-only storage and filtered sampling are both core
    return texture;
  };
  const maps = [make(), make()] as const;

  /** One compute node per direction, built once: `from` is read with textureLoad, `to` is written. */
  const step = (from: StorageTexture, to: StorageTexture) =>
    Fn(() => {
      const cell = ivec2(globalId.xy);
      // An array dispatch has no generated bounds check: leave when the group overhangs the grid.
      If(
        cell.x.greaterThanEqual(size).or(cell.y.greaterThanEqual(size)),
        () => {
          Return();
        }
      );
      const sum = vec4(0).toVar();
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [0, 0]
      ] as const) {
        sum.addAssign(
          textureLoad(
            from,
            cell.add(ivec2(dx, dy)).clamp(ivec2(0), ivec2(size - 1))
          )
        );
      }
      textureStore(to, cell, sum.div(5)).toWriteOnly();
    })()
      .compute(
        [Math.ceil(size / GROUP), Math.ceil(size / GROUP)],
        [GROUP, GROUP]
      )
      .setName('terrain map blur');

  const forward = step(maps[0], maps[1]);
  const backward = step(maps[1], maps[0]);
  let front = 0;

  return {
    dispose: () => {
      forward.dispose();
      backward.dispose();
      for (const map of maps) map.dispose();
    },
    /** The map holding the latest result. */
    front: () => maps[front],
    /** Runs one step and swaps. Called by a bake, not per frame. */
    run: (renderer: WebGPURenderer) => {
      renderer.compute(front === 0 ? forward : backward);
      front = 1 - front;
    }
  };
};
```

A public example of the same shape is the probe atlas of `heckel-gi-2026`: two `StorageTexture`s swapped each
update, a 1D `Fn().compute( width * height, [ 64 ] )` that derives the texel from `instanceIndex`, `textureLoad` from
one and `textureStore` into the other, and a separate sky pass dispatched only when the sun changes.

The 3D version of the same pattern is the fog volume: [`volumetrics.md`](volumetrics.md), "Code sketch".

## Rules for every compute job

1. **Named** (`setName`), so it has a row in the Inspector and a key in `test:perf`.
2. **Sized once.** Storage is created at feature creation for the largest allowed size and disposed with the
   feature. Nothing is allocated per frame or per dispatch.
3. **No readback in the frame.** Nothing a compute step produces is read on the CPU during a match (a public
   example that reads 192 bytes per frame with `getArrayBufferAsync` calls it bending the rules, and a readback
   "usually could be quite a performance bottleneck", `heckel-motion-2026`). A value the
   shell needs (auto-exposure, a culled count) stays on the GPU, as a texture or an indirect buffer.
4. **Never an input to the simulation.** Compute output is presentation. The deterministic simulation never reads it
   (INV-LEVERS-001, ADR 0017 item 4), which is also why GPU float differences between vendors do not matter here.
5. **Guarded.** A number dispatch gets the generated guard; an array dispatch writes its own, as in the sketch.
6. **Explicit order.** Jobs run from the feature's update in the frame order, not from material references.
7. **Fallback stated.** Each job names what the tier does without it (the feature is off, or a CPU path exists).

## The compute jobs of the Modern preset

| Job                                      | Shape and size                                       | Runs                                             | Page                                               |
| ---------------------------------------- | ---------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------- |
| Clustered light cull                     | 1D over clusters (three.js built-in)                 | Every frame                                      | [`lighting-shadows.md`](lighting-shadows.md)       |
| Fog volume: inject and light             | 3D, 4 x 4 x 4 groups, grid of the tier               | Every frame                                      | [`volumetrics.md`](volumetrics.md)                 |
| Fog volume: integrate                    | 2D, 8 x 8 groups, loop over depth                    | Every frame                                      | [`volumetrics.md`](volumetrics.md)                 |
| Terrain sky visibility (BVH rays)        | 2D, 8 x 8 groups, terrain grid, 64x64 tiles          | At load only (geometry-only)                     | [`global-illumination.md`](global-illumination.md) |
| Static sun shadow (BVH any-hit rays)     | 2D, 8 x 8 groups, terrain grid, 64x64 tiles          | At load; on a lighting change with the `Sun` bit | [`lighting-shadows.md`](lighting-shadows.md)       |
| Probe GI bake (BVH rays, per bounce)     | 1D, 64, probe blocks of 256                          | At load; on a lighting change (entry 13)         | [`global-illumination.md`](global-illumination.md) |
| Rebake blend                             | 1D or 2D, per blended resource                       | Only during a blend                              | [`lighting-rebakes.md`](lighting-rebakes.md)       |
| GPU particles (extra, presentation only) | 1D, 64                                               | Every frame                                      | T-126, ADR 0018 Decision 2.2                       |
| Sky SH reduction (`sky: sh`)             | 2D, 8 x 8 groups, the sky cube's six faces (6 x 64²) | At load; on a lighting change (entry 8)          | [`time-of-day-weather.md`](time-of-day-weather.md) |
| Rain simulation (weather maps)           | 1D, 64, the level's drop pool                        | Every frame on rain maps                         | [`time-of-day-weather.md`](time-of-day-weather.md) |
| Flash map (storm maps)                   | 2D, 8 x 8 groups, 128² to 512²                       | Only on frames with a live flash                 | [`time-of-day-weather.md`](time-of-day-weather.md) |

## CPU threads

WebGPU gives one thread per device: a `GPUDevice` cannot be used from several threads, and command encoding for it
is single-threaded (`gpuweb-explainer`). So "threads" in a WebGPU renderer means moving work **off** the thread
that owns the device, not sharing the device.

| Work                                         | Where it may run                                     | Status and rule                                                                                                                                                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Texture transcoding (KTX2)                   | Worker pool                                          | Already so: `KTX2Loader` transcodes in workers (`three-ktx2`, ADR 0016)                                                                                                                                                                                     |
| Asset parsing and geometry building          | Worker, result transferred as `ArrayBuffer`          | Allowed. Transfer, never copy                                                                                                                                                                                                                               |
| BVH build (`three-mesh-bvh`)                 | Worker (`GenerateMeshBVHWorker`)                     | At load only, one tree per geometry, on bake-only copies (ADR 0027). The map never changes, so nothing is re-meshed or rebuilt in a match                                                                                                                   |
| The simulation (WebAssembly)                 | Its own worker                                       | Decided by the simulation's ADRs, not here. This page only notes what it would need: a shared or transferred frame buffer (ADR 0024) and no rendering code (INV-PLATFORM-003)                                                                               |
| Parallel work **inside** the simulation      | Nowhere, by default                                  | Thread scheduling must never change a result. Parallel float reduction can change summation order, which breaks determinism (INV-NETWORKING rollback). Any use needs its own ADR                                                                            |
| The renderer itself, on an `OffscreenCanvas` | A worker is possible in WebGPU (`mdn-offscreen-ctx`) | **Not for this port now.** The three.js Inspector cannot run in a worker (`three-issue-33251`), and the levers are built on it (ADR 0019). It would also move every DOM read (canvas size, input) across a thread boundary. Revisit only with a measurement |
| Light scoring, culling on the CPU            | Main thread                                          | Small for this scene. Move only if a profile shows it                                                                                                                                                                                                       |

**Shared memory and WebAssembly threads.** `SharedArrayBuffer`, and so WebAssembly threads, require the page to be
cross-origin isolated: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`
(or `credentialless`, Chromium only), after which every sub-resource needs CORS or CORP headers
(`webdev-coop-coep`). That constrains the CDN, the relay and any third-party asset. A Rust build with threads needs
`+atomics,+bulk-memory`, a rebuilt standard library and a second, non-threaded build for browsers without them
(`wasm-bindgen-rayon`). None of the Modern features needs this. It is recorded here so that a later decision to
adopt it is made in the hosting ADR (G5), with these costs in front of it, and not as a side effect of a renderer
task.

Cross-origin isolation has one benefit for this spec: `performance.now()` resolution improves from 100 µs to 5 µs
(`mdn-perf-now`). The dynamic-resolution controller does not need it.

## Pitfalls

- **Array dispatch without a guard** writes outside the grid's last row and column when the size is not a multiple
  of the group, and in a `Storage3DTexture` that corrupts the far slices silently.
- **Reading a texture in the same step that writes it** is a validation error without read-write storage, and a
  race with it.
- **Compute and render contend for one GPU.** One author's line-sweep compute "contends with GPU resources and does
  not appear to work very well" beside a renderer (`reusser-2026-linesweep`). Jobs that run rarely are spread over
  several frames (a few tiles per frame), never run as one long dispatch inside a match.
- **Pipeline compilation stalls.** A compute pipeline compiled on first use hitches the frame. Compile during
  loading.
- **Mobile.** Chrome on Android has WebGPU on Android 12 and later with Qualcomm and ARM GPUs, Safari from version
  26 (`chrome-121`, `webkit-safari-26`). A compatibility-mode device (OpenGL ES 3.1) has lower limits and no
  storage textures in the vertex stage (`webgpu-compat`); such a device gets the `low` tier, which uses no compute
  beyond what Classic uses.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md), each compute job carries:

1. **A CPU reference.** The same function written in TypeScript over a small grid, and a test that reads the GPU
   result back **in the test only** and compares within a stated tolerance. This is the port's usual shape for a GPU
   path (T-126).
2. **A size test.** At a grid size that is not a multiple of the workgroup, the cells in the last row, column and
   slice hold the expected values and nothing outside the grid was written.
3. **A named timing row** in the Inspector and a `test:perf` entry for the job alone.
