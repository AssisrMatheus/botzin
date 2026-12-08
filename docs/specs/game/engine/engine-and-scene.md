# Engine level and scene level

> **Status:** Partly built (the disposer and the frame loop, T-361; the facade, the page capabilities and the first scene on it, T-379; the viewport, T-385; the audio context, T-387; the pointer and asset runtime are not on the context yet). Page 4 of the [engine series](index.md). Depends on [`state.md`](state.md) and
> [`../../release/versions.md`](../../release/versions.md). Decision: [ADR 0031](../../../adr/0031-engine-and-scene-architecture.md).

What exists once per page (the **engine**) and what exists once per scene (the **scene**), the context each receives,
the frame loop that drives them, and how both tear down.

## The split

| Engine (one per page, created at mount)                                                             | Scene (one per transition, created by the scene manager)                                 |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The canvas and the one `WebGPURenderer`, so one GPU device                                          | Its own three.js `Scene` graph and background                                            |
| The frame loop and frame metrics                                                                    | Its camera rig and cameras ([camera-rigs.md](camera-rigs.md))                            |
| The viewport (size, pixel ratio) and the coalesced pointer source                                   | Its render stack instance: pipeline, lighting, fog, sky ([render-kit.md](render-kit.md)) |
| The asset runtime and the GPU content caches ([asset-loading.md](asset-loading.md))                 | Its asset scope: the leases it holds                                                     |
| The one `AudioContext` ([audio.md](audio.md)) and the one `KTX2Loader` (ADR 0016)                   | Its listener, voices and loops                                                           |
| `Versions` with `client` and `assets` ([versions](../../release/versions.md#carrying-the-versions)) | Its params, with their `Versions` including `sim`                                        |
| The scene manager ([scene-management.md](scene-management.md))                                      | Its store, its effect queue and its event bus                                            |
| The binding to the shell bus ([`../shell.md`](../shell.md#one-bus))                                 | Its views, drivers, pools and effect kits                                                |
| The debug lever registry, in debug builds only                                                      | Its lever groups ([scene-levers.md](scene-levers.md))                                    |
| The root disposer                                                                                   | Its own disposer                                                                         |

The engine holds **no camera, no scene graph content and no game objects**. A scene that wants none of the match's
camera, lighting or controls (a 2D menu over a 3D backdrop, a fixed customisation turntable) does not inherit them.

## One renderer per page

Scenes are separate scene graphs drawn by one renderer, not separate renderers.

- A `WebGPURenderer` owns its GPU device. A second renderer means a second device: every compiled pipeline, uploaded
  texture and transcoded KTX2 image would be rebuilt on each scene switch, and the switch would stall on shader
  compilation.
- "Draws exactly like the match" ([render-kit.md](render-kit.md)) needs the same output settings (colour space, tone
  mapping, pixel ratio policy) for every scene. One renderer gives that by construction.
- A scene still gets a black box: it owns its graph, its camera, its pipeline instance and everything in them. Only
  the device and the caches built on it are shared.

## The engine

`createEngine(canvas, options)` is the only entry point. It is imported dynamically after the Solid shell mounts, so
three.js stays out of the first chunk (as `engine.ts` is today).

- **Options are injected capabilities**: the shell bus, the page's capabilities (below), the registry's
  `loadDefinition`, the build's `Versions`, and in a debug session the debug capability record. In tests the renderer
  and KTX2 loader factories are injected too, so an engine is built without a GPU or a page. The engine performs no
  navigation of the page except the version reload
  ([versions](../../release/versions.md#when-versions-do-not-fit)), which it asks of the page, and no backend I/O of
  its own.
- **WebGPU primary, WebGL 2 fallback, or an accessible refusal** (INV-PLATFORM-001, ADR 0066,
  [renderer-backends.md](renderer-backends.md)). When neither backend is available, the engine sets the bus status to
  `unsupported` and returns a handle with the same shape whose `loadScene` resolves and does nothing. Call sites never
  branch on availability.
- **Before the first scene**, the page runs the engine's boot check (`runBootCheck`): the device's active-match record
  may reload into the match's client when it differs from the page's (INV-RELEASE-002,
  [versions](../../release/versions.md#opening-the-game-during-a-match)).
- **The handle is a facade**: `loadScene(name, params)`, `dispose()` and the backend's name. Everything else is
  reached through the bus or through a scene.
- **The manager is wired to the page and the bus.** Loading and failures go to the shell bus; a scene publishes its
  own ready state once it can be shown. An error after a scene activated is logged and never stops that scene. The first
  scene of a page load is the one the URL named, so the URL is left as it is; later navigations ask the page to write
  theirs.
- **Disposal order:** the active scene and any pending transition (the manager), the GPU content cache (T-390), the
  audio context (T-387), the loop, the KTX2 loader, the renderer. The page's `onHide` runs it, so a closed page drops its GPU device before the browser destroys it.

```ts
type EngineContext = {
  readonly bus: GameBus;
  readonly canvas: HTMLCanvasElement;
  readonly debug: EngineDebug | undefined;
  readonly fetchText: (url: string, signal: AbortSignal) => Promise<string>;
  readonly gpu: GpuContentCache;
  readonly ktx: KTX2Loader;
  readonly loop: Loop;
  readonly page: EnginePage;
  readonly renderer: WebGPURenderer;
  readonly versions: Pick<Versions, 'assets' | 'client'>;
  readonly viewport: EngineViewport;
};
```

The viewport (`engine/viewport.ts`, T-385) and the audio context (`engine/audio-context.ts`, T-387: `context.audio`, with `context()`, `onContext(listener)` and `dispose()`; `EngineOptions.createAudio` injects it) and the GPU content cache (`context.gpu`, T-390: one per engine, its budget the `gpuBudgetBytes` option, 256 MiB by default, `HYPOTHESIS`) are on the context; the pointer source, the asset runtime and the root disposer join it as the match's parts are cut out (T-386 to T-393). Until the dev assets index exists (T-392) a transition's
asset scope holds nothing.

A scene's context is the engine context plus its scope: `signal` (aborted when the transition is superseded or the
scene is disposed), `disposer`, `assets` (its [asset scope](asset-loading.md#the-scene-asset-scope)), `events` (its
[event bus](scene-management.md#the-scene-event-bus)) and `navigate`. Its params reach it as the data `resolve`
returned, the second argument of `create`, rather than as a context field: `resolve` may add what it fetched, and one
value is simpler than two that could disagree (T-362, `engine/scenes/scene-definition.ts`).

### The page

**Nothing in the engine, a scene, the render kit or the net code reads the page URL** (owner rule, 2026-11-18;
[the shell](../shell.md#the-page-url)). The page reads its URL once into params and passes them to `loadScene`; what
anything below may ask of the address bar is `EnginePage`, injected by the page:

| Capability                         | Is                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `search`, `hash`                   | the query and the fragment as the page read them, for a reload that must keep them     |
| `replace(url)`                     | leaves the page for another URL: the version reload                                    |
| `shareRoom(credentials)`           | a host puts its room into the address bar's fragment (INV-NET-003)                     |
| `writeScene(name, query, history)` | writes the active scene into the address bar, the fragment kept byte for byte          |
| `onHide(listener)`                 | the page is closed or navigated away                                                   |
| `link()`                           | the current URL, fragment included: the match's device-local rejoin link (INV-NET-003) |

### The debug capability record

In a debug session (`?debug` in a debug build; the page decides) the page passes `EngineDebug`: `expose(name, seam)`,
the `inspector` switch and, when the page installed a lever registry, its binder `levers`
([scene-levers](scene-levers.md#rules)). A scene hands its test seams to `expose` in `create` (the match: `match`, `net`,
`resources`), and the page puts them on `window.botzin`. Outside a debug session the record is absent and a scene
exposes nothing.

In development and debug builds the engine loads the shader warm-up measurement behind a build-time gate (T-371). It
times the scene's existing warm-up and starts a scoped frame-metrics subscription after `scene:ready`; production folds
the measurement module out.

## The frame loop

One loop per page, on the renderer's animation loop (`renderer.setAnimationLoop`).

- Each frame builds one `FrameInfo` (`deltaS`, `elapsedS`, `frame`), reused, never allocated per frame: its numbers
  live in typed-array cells, so writing them boxes no double, and the record carries the cells themselves
  (`time[FRAME_DELTA_S]`, `time[FRAME_ELAPSED_S]`): a scene's frame path reads those, because a number read through
  a property of the record can be boxed per read (T-379, measured at B2).
- **The loop calls exactly one function per frame: the active scene's `frame(info)`.** The scene decides what runs
  inside it and in which order (sim step, drivers, animation, camera, effects, audio, render). There is no list of
  per-object update callbacks; a scene with fifty bots runs one loop over fifty bots.
- **The scene renders.** Its `frame` ends with its render stack's render call. Before a scene activates, the loop
  renders nothing.
- `start()` re-seeds the clock so the first frame after a pause reports a near-zero delta, not the whole gap.
- **Frame cap** (T-456, Limit fps at Target fps): `setFrameCap(fps | null)` skips animation-loop callbacks that come
  before the next deadline (`engine/frame-limiter.ts`). A skipped callback delivers nothing and leaves the clock alone,
  so the next delivered frame's delta covers the whole gap: a scene's fixed-step simulation runs the same ticks per
  second and its interpolation is unchanged. The manual clock is never capped. The match definition attaches its
  graphics settings to it ([`modern-rendering/dynamic-resolution.md`](../../../modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456)).
- The loop is built from injected `schedule` (the engine passes `renderer.setAnimationLoop`) and `now`, so tests drive
  it without a renderer. `setActive(frame | null)` sets the one function; `stop()` unschedules; `dispose()` stops and
  drops the frame and every metrics subscriber (`apps/game/src/engine/loop.ts`).
- **Time is the frame clock, not the wall clock**, for everything presented. Drawn motion follows INV-PLATFORM-007.

### The simulation's tick inside a scene's frame

- A scene with a simulation feeds `FrameInfo.deltaS` to its fixed-tick loop (`scenes/match/sim/fixed-loop.ts` today) inside its
  own `frame`. The fixed loop keeps its own rules: at most 250 ms fed per frame and at most `MAX_TICKS_PER_FRAME` (10)
  ticks run, a longer stall dropped, not replayed.
- `FrameInfo` carries no interpolation fraction. The scene takes `alpha` from its fixed loop after stepping it and
  passes it to its driver.
- Because `start()` re-seeds the clock, a stopped loop never hands the fixed loop the whole pause as one delta.
- In a networked match, the tick schedule and catching up after a hidden tab belong to the net session (the rollback
  session and `scenes/match/net/net-driver.ts` today), not to the frame loop.
- With a manual clock (`?clock=manual`, debug builds) the loop advances only when a test steps it, as today:
  `step(deltaS)` runs one frame with that delta, and scheduled frames still run with a zero delta so a held scene keeps
  drawing.

### Frame metrics

The loop measures and never acts. After the scene's frame it publishes `cpuMs` (main-thread time for the frame) and
`intervalMs` (time since the previous frame) to subscribers as two numeric arguments (or one reused record), never a
new object per frame, and measures nothing when nobody subscribes. GPU time is
read through the renderer's timestamp tracking and the Inspector (ADR 0017), not here. A policy that reacts to these
numbers (dynamic resolution, [`modern-rendering/dynamic-resolution.md`](../../../modern-rendering/dynamic-resolution.md))
subscribes; the loop knows nothing about it.

## Viewport

The shell's viewport tracker (`apps/game/src/shell/viewport.ts`, [`../shell.md`](../shell.md#canvas-sizing)) measures
the stage. The engine applies the size to the renderer once per change, before notifying subscribers, so a dependent
always reads an up-to-date renderer. A scene subscribes through its context, and its disposer removes the
subscription. A change of render scale does not notify subscribers: the canvas keeps its CSS size, so projections are
unaffected, and notifying would rebuild pipelines while the device is already struggling. The match holds its cap in `create` and not at `activate`: its warm-up renders before `activate`, and a cap set later would change the warm-up's render size wherever dpr exceeds the cap (see [match.md](../scenes/match.md#the-warm-up-and-the-render-scale-cap)).

`createViewport({ bus, renderer })` (created by `createEngine`, `context.viewport`, released by the engine's dispose)
follows the bus: on a change of the measured size it applies `round(device size * min(1, cap / dpr))` to the renderer,
then calls the subscribers; a size not measured yet (zero) is neither applied nor announced. The render-scale cap is the
active scene's: it calls `setRenderScaleCap(cap)` when its body is created (`holdRenderScaleCap`; owner Q10 of T-370 says "on `activate`", and the owner accepted create on 2026-11-18 for as long as the warm-up runs inside the match's body, Q7: the old body sized the renderer to the cap before its warm-up; T-393 revisited it when the warm-up moved to the manager, and the owner kept `create` on 2026-11-18: a cap set at `activate` would change the warm-up's render size wherever dpr exceeds the cap) and puts the function it returns, which restores "no cap", on the scope's disposer at once, so a scene created but never activated, or whose transition is aborted, hands the cap back; the call applies the size now and notifies nobody. `current()` is the last measured
size and `renderWidth()` the width the backing store was sized to. A scene reads the size from here and never from the window.

## Disposal

`createDisposer()` returns `{ add(teardown), dispose() }`: teardowns run in reverse order of registration, `dispose`
is idempotent, and adding after disposal runs the teardown at once. `add` returns a function that runs and removes one
teardown early. Every teardown runs even when one throws; `dispose` then rethrows the error, or a `DisposeError`
(an `AggregateError`) when several threw. `size()` counts teardowns not yet run, for leak checks in tests
(`apps/game/src/engine/disposer.ts`).

- **Every resource is registered with the disposer of the scope that created it**: listeners, GPU objects, store
  subscriptions, lever bindings, asset leases, audio nodes. A resource created by a scene and registered with the
  engine outlives the scene: that is the leak this rule prevents.
- **Engine disposal** disposes the active scene, any pending transition, the asset runtime and caches, the audio
  context, the loop and the renderer, in that order.
- After a scene is disposed, pool sizes, listener counts and the bundle cache (after its grace period) return to what
  they were before it was created (the memory rule in AGENTS.md); the tests that add a scene assert it. GPU memory
  returns to baseline after the GPU content cache is flushed, because that cache keeps unleased templates across scenes
  on purpose ([asset-loading.md](asset-loading.md#gpu-content-caches)). From T-390 the check is strict: `e2e/run.ts --mode
restart --reload` flushes the cache (`window.botzin.gpu.flush()`, the engine's debug seam, which also reads `builds()`,
  `bytes()` and `entries()`) and compares the renderer's memory counters, the uniform groups and `gpu.builds` with the
  first load's.

## The UI boundary

- The Solid shell imports only the bus and the shell modules eagerly. The engine and every scene are dynamic imports.
- The engine talks to the UI **only through the shell bus**: status, the active scene's name and `Versions`, loading
  progress, asset integrity diagnostics, and whatever UI-boundary state a scene publishes. Per-frame values never cross.
- Loading progress published to the bus only moves forward; a recalculation that would move it backwards is clamped.
  The bus action is `assets/progress` (`loaded`, `total` bytes); its state `loading` is the share, cleared by
  `renderer/loading` and `renderer/ready`; the reducer keeps the largest share seen (T-364).

## Open

1. Hidden tabs. Nothing in the app handles `visibilitychange` today. Whether a scene pauses its loop, its audio or its
   fixed tick when the tab is hidden (and how a networked match catches up) is decided with the net session's rules.

## Covers

- `apps/game/src/engine/disposer.ts` the disposer
- `apps/game/src/engine/loop.ts` the frame loop and frame metrics
- `apps/game/src/engine/engine.ts` `createEngine`: the facade, the page capabilities, the debug record, the boot check
- `apps/game/src/engine/ktx-textures.ts` the one KTX2 loader and the pack's texture selections
- `apps/game/src/engine/backends/` renderer creation, backend selection and shells (specified in
  [`renderer-backends.md`](renderer-backends.md))
- `apps/game/src/engine/viewport.ts` the viewport: the renderer's size, the render-scale cap, the subscribers
- `apps/game/src/engine/audio-context.ts` the page's one `AudioContext`; engine disposal closes it after the scene manager and before the loop (T-387; audio.md)
