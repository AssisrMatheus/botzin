# Asset loading and lifecycle

> **Status:** Built (T-364); the engine facade wires it (T-370). Page 7 of the [engine series](index.md). Depends on [`state.md`](state.md),
> [`scene-management.md`](scene-management.md) and [`asset-bundles.md`](asset-bundles.md).

How the client fetches, decodes, validates, caches and releases [bundles](asset-bundles.md); how a scene declares
which bundles it cannot start without and which can arrive later; and how a scene, or one behaviour inside it, becomes
ready when its bundles do. All of it runs on the action path: nothing here is touched by a frame that loads nothing.

## Three layers

```text
engine:  asset runtime ── fetch queue (high, low) ── decode pool ── bundle cache (reference counts, grace eviction)
                │
scene:   scene asset scope ── plan lanes (blocking, prefetch) ── leases ── readiness outcomes
                │
engine:  GPU content caches ── shape templates, animation data, textures, audio buffers (shared, content-keyed)
```

## The asset runtime

One per engine. It knows the pinned assets version and the three bases, and nothing about scenes.

- **Fetch queue.** Two priority lanes, `high` (blocking work) and `low` (deferred work), a bound on concurrent requests,
  de-duplication of in-flight requests by URL, the caller's abort signal on every request, and **one retry** for a
  transient failure (network error, 5xx). An aborted request never retries.
- **Decode pool.** Decoding is CPU work, so it has its own bound, separate from the network's: `hardwareConcurrency - 1`
  at most, at least 1. Images decode to `ImageBitmap`, KTX2 through the engine's one `KTX2Loader` (ADR 0016, which
  transcodes in its own workers), glTF through `GLTFLoader`, sounds to `AudioBuffer` ([audio.md](audio.md#decoding)).
- **Validation.** Every manifest and JSON file is validated against its schema before anything reads it
  ([asset-bundles.md](asset-bundles.md#validation)). A bundle whose manifest fails is a failed load.
- **Bundle cache.** Keyed by the bundle's resolved manifest URL. `acquire(name, { priority, signal, onProgress })`
  returns the loaded bundle and adds one reference; `release(name)` removes one.
  - A bundle loads its **dependencies** after its own manifest, recursively, and holds one reference on each. Releasing
    the bundle releases them.
  - At zero references a bundle is **evicted after a 5-second grace period**. Acquiring it again during the grace
    cancels the eviction, so a scene swap that asks for the same map again does not fetch it again.
  - A failed load leaves no cache entry and releases whatever dependencies it had already acquired.
- **Disposal** releases every cached bundle and the decoders.
- **Built from injected parts** (`createAssetRuntime`): `fetch`, the decoders by file kind (a kind without one keeps
  its raw bytes; `json` parses by default), the grace scheduler, the base and the pinned version. The index is fetched
  once, validated, and must name the pinned version, else every load fails with that error. `acquire` is paired with
  `release` only after it resolved: a rejected acquisition holds no reference.
- **De-duplication is shared ownership.** Callers of one URL in flight share one request; one caller aborting rejects
  only its own promise, and the request is aborted when the last caller leaves (also while still queued). A `high`
  request for a URL queued as `low` moves it to the `high` lane.

## The scene asset scope

One per scene transition, created with the scope ([engine-and-scene.md](engine-and-scene.md)) and tied to its abort
signal. It is the scene's only way to reach assets, and it acts like a smart reference to each bundle (the Proxy
pattern): it holds the leases and gives them all back when the scene goes.

```ts
type AssetPlan = { blocking: readonly string[]; prefetch: readonly string[] };

scope.load(plan); // register both lanes and wait for required assets
scope.get(name); // sync: a loaded bundle; a returned error if it was not loaded
scope.whenReady(name); // async: a readiness outcome, never a rejection
scope.acquireOne(name, priority); // a lease decided while the scene runs, outside the plan
scope.releaseOne(name); // give one such lease back
scope.dispose(); // release every lease this scope holds
```

- `load` registers every planned name before awaiting any, so `whenReady` can be asked about a prefetch bundle the
  moment `create` runs.
- `whenReady` never acquires: the lane's request is the one every waiter shares, and acquiring again would leak a
  lease.
- `acquireOne` records its lease in the same table as the lanes, so a holder that forgets to release still cannot
  outlive the scene, and a double `releaseOne` cannot release the runtime's count twice.
- `dispose` aborts what is pending and releases every lease, planned or not. A lease that arrives after dispose is
  given straight back. The scope also disposes itself when the transition's signal aborts.
- `releaseOne` gives back only leases `acquireOne` took: a planned lane's lease is the scope's until `dispose`.
- `AssetPlan` is defined beside the transition scope (`engine/scenes/scope.ts`, T-362), which drives `load`.

### Readiness outcomes

```ts
type Readiness =
  | { status: 'ready'; bundle: LoadedBundle }
  | { status: 'failed'; error: Error }
  | { status: 'aborted' } // the scene is going away; not a fault
  | { status: 'unplanned' }; // the scope was never asked for this name
```

Readiness is a value, not a rejection. A waiter may ask long after the load settled, or never ask; a promise that
resolves for every ending cannot become an unhandled rejection when nobody was listening.

## Required and deferred

The plan names required bundles in `blocking` and upcoming bundles in `prefetch`. The scope registers both before waiting for the first frame.

| Loading policy | First request                               | Effect on scene readiness                         |
| -------------- | ------------------------------------------- | ------------------------------------------------- |
| Required       | During the transition                       | Every required load must succeed before creation. |
| Prefetch       | On `scene:ready`, with low request priority | The scene is already active.                      |
| Deferred       | When a consumer calls `acquireOne`          | The scene can run without it.                     |

- **Only the blocking lane moves the loading bar.** Its byte total is known from the manifests before the files arrive;
  progress only moves forward. It counts each planned blocking bundle's own files, not its dependencies'. A bundle
  another scope was already loading reported its earlier chunks there: the scope tops its count up to the bundle's
  full size when it is ready. The scope reports progress through `onProgress(loaded, total)`; the engine facade
  dispatches it as the shell bus's `assets/progress` (wired with the facade, T-370).
- **A blocking failure fails the transition** ([scene-management.md](scene-management.md#transitions)). **A deferred
  failure never does**: it is a diagnostic the scene reports on the shell bus, and the thing it would have drawn stays
  undrawn.
- **The simulation never waits for an asset.** Sim data is not an asset ([versions](../../release/versions.md#what-belongs-to-which)),
  so nothing the sim reads can be deferred and nothing deferred can change an outcome.

The match reads individual files from the pinned game-files route. Its first-frame world and roster are required. Footprints start on `scene:ready`. The combat effects and the roster's weapon and projectile shapes start when the warm-up starts (or on `scene:ready` when the warm-up is skipped), and the warm-up waits for them so its stage compiles them under the loading overlay (T-552); the effects emit `asset:prefetch` followed by `asset:ready` or `asset:failed` on the scene bus. Field items and deployed shapes load when the warm-up stage places them, or when requested by an entity. Each weapon, projectile and item shape registers one instance with the match's warm-up queue, which uploads its textures before the driver uses it ([shader-warm-up.md](shader-warm-up.md#the-queue)). Texture and model requests emit `asset:request` with their logical URL and scheduling lane, followed by `asset:ready` or `asset:failed` when decoding settles. The background lane never contributes bytes to the initial loading bar.

A reviewed lightning strike requests its animation frames when its ribbon first becomes visible. The ribbon can draw while the frames decode. Generated material maps load on demand for materials with an enabled channel. When all channels are disabled, the scene and the offline installer skip the map index and its textures.

## Sync and async access

| The scene needs a bundle that is…             | It calls                             | Example                                  |
| --------------------------------------------- | ------------------------------------ | ---------------------------------------- |
| known before it starts, and required          | planned `blocking`, then `get`       | the map, the bots of the match           |
| known before it starts, not required at first | planned `prefetch`, then `whenReady` | the roster’s weapon effects              |
| chosen while it runs                          | `acquireOne` / `releaseOne`          | a deployed field item or selected weapon |

`get` is synchronous because `create` runs only after the blocking lane is ready. Calling it for a deferred name is a
returned error, never a silent wait.

## Readying a scene and a behaviour

- **A scene is ready** when its blocking lane is loaded, `create` has built it, its pipelines are compiled
  ([shader-warm-up.md](shader-warm-up.md)) and it has activated. Then the manager publishes `scene:ready`.
- **A behaviour is ready** when its own bundles are. The thing it presents can exist before its view does:
  1. When the scene creates or spawns the element (a field item the sim placed), it records it in its state and calls
     `whenReady(bundle)` once.
  2. On `ready`, if the scene's signal is still live, the scene dispatches `scene/bundleArrived`, and its effect runner
     builds the view and mounts it. On `failed`, it dispatches a diagnostic; on `aborted`, nothing.
  3. The frame code checks one field, "is the view mounted", and skips the element until it is. It never polls loading.
- **Effects are droppable.** An effect whose bundle is not ready when the sim reports the event is skipped, not
  queued for later ([effects.md](effects.md)).
- **A swap waits for its replacement.** When the customisation scene changes a part, it acquires the new bundle and
  keeps showing the old part until the new one is ready, then swaps and releases the old lease. A newer choice made
  meanwhile wins; an outcome for a choice no longer current is ignored by the reducer.

## GPU content caches

Built from loaded bundles, owned by the engine, shared by every scene: shape templates (geometry, prepared materials,
detail levels, [render-kit.md](render-kit.md#shape-templates-and-views)), per-shape animation data
([animation.md](animation.md#shared-per-shape-data)), uploaded textures and decoded audio buffers.

The cache itself is generic: a content-keyed lease cache in `engine/assets/` that knows nothing about shapes. The
caller passes the key and a **builder** from `render-kit/` that turns a loaded bundle into the cached value, so the
engine never imports the render kit ([file-layout.md](file-layout.md#what-each-top-level-folder-may-import)).

- **Shared, immutable parts (the Flyweight pattern).** A template holds only what every instance shares (what the
  refactoring.guru Flyweight page calls "intrinsic" state); what differs per instance (transform, pose, tint) lives in the instance or in the scene's typed
  arrays. Many bots of one shape cost one template.
- **Keyed by content, by integer.** A template is identified by its bundle file's hash; the cache maps it to a small integer
  id once, and views hold the id or the template reference, never a string key built per call.
- **Leased.** A view that uses a template holds a lease; the template is released at zero leases but **kept across
  scene swaps** until the engine is disposed or the GPU memory budget needs the room. The failure this prevents: the
  customisation scene re-uploading the same bot every time the player changes one part.
- **The budget.** The cache counts the bytes it holds: transcoded texture bytes (from the upload sizes) plus geometry
  and animation buffer bytes. The texture part is bounded by ADR 0016's 32 MiB phone budget (`HYPOTHESIS` for other
  devices until measured); the total budget is an engine option. The count is checked on acquire, on the action path.
  Over budget, the cache evicts entries with zero leases, oldest release first. It never evicts a leased entry: when
  live leases alone exceed the budget, it logs a diagnostic with the figures and keeps going.
- **Never mutated.** A scene that needs different uniforms clones the material it changes, once per scene, and owns the
  clone; it never edits the cached one ([render-kit.md](render-kit.md#materials)).
- **Its shape** (`createGpuContentCache`): `idOf(contentHash)` gives the integer id once; `acquire(id, build)` takes a
  lease, building the entry the first time from a builder that returns `{ value, bytes, dispose }`; `acquireAsync(id,
load)` is the same for a builder that loads (callers of one id in flight share one load and each holds a lease when it
  lands; a failed load leaves no entry; a load that lands after `dispose` is freed at once and rejects); `release(id)`
  gives one back (a release with none held is ignored); `flush()` frees zero-lease entries; `dispose()` frees all;
  `builds()` counts the builders run, for the debug seam. The over-budget diagnostic goes to an injected `warn`, once.
- **What a shape caches** (T-390, T-401). The cached value of a shape is its **source**
  (`render-kit/shapes/shape-source.ts`): the loaded glTF with its collision details dropped, the loader's own
  materials, the sequence table (preferring `TSShapeConstructor`-declared clips over colliding undeclared disk DSQs,
  [render-kit.md](render-kit.md#shape-templates-and-views)) and the rig data. Its key is `idOf(file.sha256)` from the pinned assets index and
  bundle manifests (`engine/assets/file-hashes.ts`; the caller passes the dev bundle it reads, `select`, so the engine
  lookup names no bundle). A dev URL absent from the dev manifest falls back to `idOf(url)`;
  a released URL absent from its manifest fails. Its bytes are the geometry attributes and index, each texture's upload
  and the rig's typed arrays. A **scene's template** leases the source, clones it, applies its own URL's detail
  selection and the scene's lighting, and takes `rig` from the cached source ([render-kit.md](render-kit.md#materials)), so the cache never holds one scene's
  lighting or one alias's detail choice; the template's `dispose` frees the scene's materials and gives the lease back,
  once.

## Tests

- The runtime with a fake fetch: de-duplication, priority order, one retry, no retry after abort, reference counts
  with dependencies, grace eviction and its cancellation, failure leaving no entry.
- The scope: blocking resolves before prefetch, readiness outcomes for every ending, `acquireOne` released on dispose,
  double release ignored, no lease left after dispose.
- Each scene's `planAssets` with plain data: the blocking set covers the first frame.
- After a scene is disposed and the grace period passes, the bundle cache's entry count returns to its baseline. The GPU
  content cache keeps zero-lease entries on purpose, so its baseline is asserted after an explicit flush
  (`gpuCache.flush()`, test and debug builds only) or after engine disposal; then GPU memory returns to the baseline.
- A shape's lease is taken by each template and given back by its `dispose`; a second scene builds nothing (`gpu.builds`
  is equal after `--mode restart --reload`).
- The budget: entries with zero leases are evicted oldest first when an acquire would pass it; a leased entry never is;
  the over-budget diagnostic is logged once with the figures.

## Covers

- `apps/game/src/engine/textures/` loads the selected KTX2 files and reports required, prefetch and deferred world assets. A live quality change keeps current textures bound until each replacement arrives.

- `apps/game/src/engine/assets/` the asset runtime (fetch queue, decode pool, bundle cache), the scene asset scope and
  its state, readiness, manifest validation, the GPU content cache, and the dev server's `/__dev/` fetch helpers
  (`dev-assets.ts`, moved from `renderer/` by T-392, so the render kit imports nothing from `renderer/`)
- `apps/game/src/engine/assets/file-hashes.ts` a pinned manifest's file URL to its content hash (T-401)
- `apps/game/src/engine/assets/dev-shape-manifest.ts` the dev server's shape manifest, the source of dev content hashes (T-401)
- `apps/game/src/render-kit/shapes/shape-source.ts` shape source leases keyed by the file's content hash (T-401)
