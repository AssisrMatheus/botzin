# Renderer backends

> **Status:** Built (T-556). Code: `apps/game/src/engine/backends/`, `apps/game/src/pages/_page-params.ts`,
> `apps/game/src/pages/_GameIsland.tsx`. Checks: `apps/game/src/engine/backends/backend.test.ts`,
> `apps/game/src/pages/_page-params.test.ts`, `apps/game/e2e/run.ts --backend webgl2`. Decisions:
> [ADR 0066](../../../adr/0066-webgl2-fallback-shell.md) (supersedes [ADR 0002](../../../adr/0002-webgpu-only-renderer.md)),
> INV-PLATFORM-001.

How the page picks between the WebGPU renderer shell and the WebGL 2 fallback shell, what each shell configures, what
the WebGL 2 shell does not run, and how tests select a backend.

## Selection

Backend selection lives in `apps/game/src/engine/backends/backend.ts` and `create-renderer.ts`. Engines and scenes call
`createRenderer(canvas, trackTimestamp)` and never import a shell directly.

- **Page preference.** Only the page boundary reads the URL: `_page-params.ts` `readPageParams` reads
  `?renderer=webgl2` as `'webgl2'` and everything else as `'auto'`. `_GameIsland.tsx` calls
  `setRendererPreference(readPageParams(window.location).renderer)` once on mount, before any renderer exists. The
  engine never reads `location`.
- **Single probe per page.** `selectBackend()` probes the browser once and caches the promise for the lifetime of the
  page. Both probes use scratch objects only and never touch the game's canvas (a canvas keeps the first context type
  requested on it):
  - `hasWebGpuAdapter()` checks `navigator.gpu.requestAdapter()`. When the preference is `'webgl2'`, the WebGPU probe
    is skipped so it does not wake the GPU process for an unused adapter.
  - `hasWebGl2Context()` requests a `'webgl2'` context on a scratch `<canvas>` and releases it at once with
    `WEBGL_lose_context`.
- **Pure choice.** `chooseBackend(preference, support)` (pinned by `backend.test.ts`) picks:
  - `'webgpu'` when `preference === 'auto'` and WebGPU is available;
  - `'webgl2'` when WebGL 2 is available and either WebGPU is unavailable or `preference === 'webgl2'`;
  - `undefined` when neither backend is available (or `'webgl2'` was requested and WebGL 2 is unavailable).
- **Refusal.** When `selectBackend()` returns `undefined`, `createRenderer` returns `RendererUnavailableError`
  (`renderer-error.ts`, kept separate from three.js so the shell can test `instanceof RendererUnavailableError` without
  pulling three.js into the first chunk). The shell displays the refusal message naming both WebGPU and WebGL 2.
- **Backend identification.** `backendIdOf(renderer)` checks `'isWebGLBackend' in renderer.backend` (never
  `constructor.name`, which production builds minify) and returns `'webgl2'` or `'webgpu'`.

A WebGPU start that fails although an adapter answered (a refused device, a blocklisted driver) falls back without
asking the player (owner, 2026-12-08): `createRenderer` builds the WebGL 2 renderer on the same canvas, and
`fallBackToWebGl2()` makes WebGL 2 the page's backend for every later renderer, the Options screen (through
`watchBackend`) and the effects. When WebGL 2 cannot start either, the first failure stands.

## The WebGPU shell

`apps/game/src/engine/backends/webgpu-shell.ts` `createWebGpuRenderer(canvas, trackTimestamp)` is the primary shell
wherever the browser has a WebGPU adapter.

- **Half-float canvas probe.** Calls `supportsHalfFloatCanvas()` once per page on a scratch device and canvas before
  the game canvas gets a context. Where `rgba16float` is accepted, passes `outputType: OUTPUT_SETTINGS.canvasType`
  (`HalfFloatType`); where it is refused (Firefox), leaves `outputType` unset so three.js uses the preferred 8-bit
  format ([ADR 0015 amendment](../../../adr/0015-renderer-pipeline-seams.md#amendment-2026-12-06-8-bit-canvas-fallback)).
- **Standard canvas tone mapping.** `keepStandardCanvas(canvas)` wraps the canvas context's `configure` once so
  `toneMapping: { mode: 'standard' }` stays set across resizes
  ([ADR 0015 amendment](../../../adr/0015-renderer-pipeline-seams.md#amendment-2026-12-04-half-float-canvas)).
- **Renderer setup.** Constructs `WebGPURenderer` with `antialias: true`, `forceWebGL: false`,
  `outputBufferType: OUTPUT_SETTINGS.bufferType` (`HalfFloatType`), and `trackTimestamp`; applies
  `applyOutputSettings(renderer)` (`output-settings.ts`: `NoToneMapping`, exposure `1`, `SRGBColorSpace`, pixel ratio
  `1`, and the depth-texture image `-1` seed); then awaits `renderer.init()`.
- **Post-init guard.** Verifies `'isWebGPUBackend' in renderer.backend`. If not, disposes the renderer and returns
  `RendererUnavailableError`.
- **Device facts.** `readDeviceFacts` (`apps/game/src/render-kit/stack/graphics-settings.ts`) reports
  `classicOnly: false`, `compute: true`, and `compatibility` from `renderer.backend.compatibilityMode`.

## The WebGL 2 shell

`apps/game/src/engine/backends/webgl2-shell.ts` `createWebGl2Renderer(canvas, trackTimestamp)` is the fallback shell
for browsers without WebGPU (such as Safari 26 on macOS Sequoia and older).

- **What it shares.** Uses the same three.js `WebGPURenderer` (`forceWebGL: true`, `antialias: true`,
  `outputBufferType: OUTPUT_SETTINGS.bufferType`, `trackTimestamp`), the same `applyOutputSettings(renderer)`
  (`output-settings.ts`), the same `RenderPipeline`, and every TSL material as the WebGPU shell.
- **Classic only.** `readDeviceFacts` (`apps/game/src/render-kit/stack/graphics-settings.ts`) sets
  `classicOnly: true` and `compute: false` when `renderer.backend?.isWebGLBackend === true`. In
  `packages/graphics-presets/src/resolve-settings.ts`, every graphics look setting resolves to its `classic` value and
  records an adaptation under `CLASSIC_ONLY_RULE` (`webgl2-classic-only`, `packages/graphics-presets/src/rules.ts`).
  Player comfort settings and the texture settings (`CLASSIC_ONLY_FREE_SETTINGS`: `cameraFov`, `cameraShake`, `limitFps`, `targetFps`,
  `textureFiltering`, `textureQuality`; owner, 2026-12-08: textures pick files and sampler filters, no renderer feature) stay
  editable.
- **Options screen.** `optionsClassicOnly()` (`apps/game/src/shell/classic-menu/option-levers.ts`) reads
  `currentBackend()`: on WebGL 2 the Video tab lists only those free settings and shows the
  `menu_video_classic_only` notice, and the Driver row reads "WebGL 2"; the "Classic settings" button is not drawn, since every look setting is Classic already.
- **Benchmark.** Run benchmark works on WebGL 2 (owner, 2026-12-08): it measures the Classic look on both maps and
  tries only the settings of `CLASSIC_ONLY_FREE_SETTINGS` (the frame cap and the textures), then saves only those, so the look settings
  saved on a WebGPU visit are kept (`run-graphics-benchmark.ts`, `calibrateGraphics`'s `free` argument).
- **Welcome text.** The news panel shows `menu_motd_classic`, the welcome without the invitation to try the
  remastered graphics settings (menu and match HUD).
- **Onboarding.** The first-run Classic or Modern choice (`docs/specs/ui/classic-menu.md`, Onboarding) is not shown:
  the fallback has one look, and the profile stays unchosen so a later WebGPU visit still asks.
- **What it does not run:**
  - Modern presets and compute-only features (`compute: false`).
  - Half-float (`rgba16float`) canvas or `keepStandardCanvas`: a WebGL 2 canvas is always 8-bit.
  - MSAA: the WebGL 2 backend cannot multisample a pass that shares its depth texture, so the pipeline
    (`apps/game/src/render-kit/stack/pipeline.ts`) asks its passes for no samples there. The frame is single-sample.
- **Effect buffers.** A WebGL 2 vertex stage cannot index a storage buffer freely, and a storage attribute that is not
  instanced is read per vertex there.
  - `createFloatRecords` (`apps/game/src/render-kit/effects/float-records.ts`) holds the flat float records of the
    particle layers, the smoke trails and the trajectory aid: a read-only storage buffer on WebGPU, a one-channel float
    texture read with `textureLoad` on WebGL 2. The CPU writes the same array on both.
  - The precipitation's state buffers (`apps/game/src/scenes/match/world/precipitation.ts`) are
    `StorageInstancedBufferAttribute`s, so the WebGL 2 compute (a transform feedback) and draw step them per drop.
- **Readbacks.** `readTargetPixels` (`read-pixels.ts`) returns a render target's rows top first on both backends: a
  WebGL 2 `readPixels` runs bottom to top, so it is flipped. The frame probe and `readFrame` use it.
- **Post-init guard.** If `renderer.init()` throws, or if `'isWebGLBackend' in renderer.backend` is false after
  `init()`, disposes the renderer (when created) and returns `RendererUnavailableError`.

## Testing a backend

- **URL knob.** Append `?renderer=webgl2` to any game URL to skip WebGPU and force the WebGL 2 fallback shell.
- **E2E harness.** Pass `--backend webgl2` (or set `BOTZIN_BACKEND=webgl2`) to the e2e harnesses
  (`apps/game/e2e/browser.ts`). The harness appends `renderer=webgl2` to every opened page URL, tags the `ADAPTER` log
  line with `backend=webgl2`, and skips comparisons against WebGPU goldens (`WEBGL2_GOLDEN_SKIP`).
- **Host Vulkan-flag finding.** On this Linux host, Chrome launched with `--enable-features=Vulkan` composites no WebGL
  canvas at all (even a plain red `webgl2` canvas is missing from screenshots). Any WebGL 2 browser session drops
  `--enable-features=Vulkan` (`WEBGL2_GPU_ARGS` in `apps/game/e2e/browser.ts`).
- **Browser coverage.** The test target here is Chrome's WebGL 2; Safari's WebGL 2 has not yet been run on a real Mac
  (no macOS host).

## Covers

- `apps/game/src/engine/backends/backend.ts` backend probes, pure selection and page preference
- `apps/game/src/engine/backends/create-renderer.ts` the single renderer factory for engines and scenes
- `apps/game/src/engine/backends/webgpu-shell.ts` the primary WebGPU shell
- `apps/game/src/engine/backends/webgl2-shell.ts` the WebGL 2 Classic fallback shell
- `apps/game/src/engine/backends/output-settings.ts` shared output settings and depth-texture seed
- `apps/game/src/engine/backends/renderer-error.ts` the refusal error shared without importing three.js
- `apps/game/src/engine/backends/read-pixels.ts` render-target readback, top row first on both backends
- `apps/game/src/render-kit/effects/float-records.ts` effect float records: storage buffer on WebGPU, float texture on WebGL 2
- `apps/game/src/pages/_page-params.ts` parsing `?renderer=webgl2`
- `apps/game/src/pages/_GameIsland.tsx` setting the page's renderer preference on mount
