# 0018. Graphics presets: one JSON preset schema, feature modules behind the ADR 0015 seams, Classic as the only MVP preset

- **Status:** Proposed (T-120, 2026-11-07). Needs an independent `re-architect` review (`adr/index.md`). Amends ADR
  0015 Decision 3 in part (adds the `lighting` slot, Decision 2.3 below) once accepted.
- **Date:** 2026-11-07

## Context

- **Owner rule, 2026-11-07 (`requirements.md` G1, "Graphics presets"):** rendering and the in-game UI come as modular
  presets the user can switch between: **Classic**, **Modern** and **Custom**. The MVP ships Classic only. Classic is
  the original's look 1-to-1 (lighting, lightmaps, fog) "at the canvas's own rendering resolution, with the original
  4:3 in-game UI", built with modern engine code (WebGPU, TSL, GPU parallelism, batching) shared with Modern. Modern
  is "the same models and textures", a non-4:3 improved UI, real-time lighting, HDR, bloom, emissives, updated
  particles, modern AA, raymarching, GI, voxelized volumetrics, fog, god rays and AO, each feature "researched and
  profiled when it is implemented". Custom lets the user pick settings across both.
- **Invariants that bind it.**
  - INV-DATA-001: content is stateless JSON, and behaviour lives in code that reads it. A preset is such content.
    It never holds live state.
  - INV-STRUCTURE-005: TypeScript is only the shell (renderer, DOM UI, I/O). Presets configure only the renderer and
    the DOM HUD, so the code that reads them is shell code.
  - INV-PLATFORM-001/003: three.js on WebGPU (with a Classic-only WebGL 2 fallback per ADR 0066), and WASM never renders.
  - INV-LEVERS-001/002: levers exist in dev and debug builds only, are driven by console commands, never change what
    the simulation reads, and "the Classic preset's values stay fixed by evidence".
  - INV-ORIGINALS-002: no original asset enters a build. INV-ASSETS-001: formats.
- **The seams already exist (ADR 0015, Accepted; built in T-091).** `renderer/pipeline.ts` `createMatchPipeline`
  owns one `RenderPipeline`, a `pass(scene, camera)` HDR target and the stage list of `pipeline-stages.ts`. The slots
  are `scene`, `volumetrics`, `godrays`, `bloom`, `output` and `display`, plus `addStage`, `setStage` and
  `describe()`. `scene-lighting.ts` `createSceneLighting` owns the one sun, the ambient light, the decoded terrain
  lightmap (`applyTerrainLightmap`, `research/world-lighting.md`, T-093) and `setShadows`. `world-fog.ts` owns the
  one `FogModel`. `engine/backends/output-settings.ts` `OUTPUT_SETTINGS` fixes `NoToneMapping`, `SRGBColorSpace` and `HalfFloatType`.
  `docs/specs/game/shell.md`, "Render pipeline", describes the built state.
- **Resolution today.** `viewport.ts` measures the stage in CSS and device pixels (`round(css x devicePixelRatio)`),
  and `match-engine.ts` `applyViewport` sizes the backing store at `device x min(1, MAX_RENDER_DPR / dpr)` with
  `MAX_RENDER_DPR = 1.75` (`match-engine.ts:113, 936-941`). No fixed 640x480 or 800x600 render size exists anywhere.
- **The original's in-game UI.** `PlayGui` is a `GameTSCtrl` authored at `extent = "800 600"` with
  `horizSizing`/`vertSizing = "relative"` (`script:base/client/ui/playGui.gui:3-10`). Its HUD children are authored in
  the same 800x600 space, most of them `relative` (top bar `0 0 / 800 40`, bottom bar `0 529 / 800 72`, `Charge`
  `116 560 / 320 28`, `TurnClock` `716 -1 / 48 38`), and a few are `center` (`CrossHair`, `centerPrintDlg`). Stock
  `GuiControl::resize` scales a `relative` control's left and right edges by `newParent / oldParent` in integer
  arithmetic and re-centres a `center` control (`vendor/tge14/$HWNDPARENT/engine/gui/core/guiControl.cc:340-352`).
  Botzin's copy is not yet checked against the binary (`HYPOTHESIS` that it is stock). Fonts and the nameplate's
  `damageRect` are not scaled. They are drawn in whole window pixels at any resolution (`research/nameplate-hud.md`,
  "GUI pixels: no scaling", `bin:0x4e5410`). The game ran at `$pref::Video::resolution = "800 600"`
  (`work/t-028/game/base/prefs.cs:110`). The original's own behaviour at a non-4:3 window would be an anisotropic
  stretch of every `relative` control. That is what the owner's "original 4:3 in-game UI" rules out.
- **The port's HUD today.** `shell/PureHud.tsx` is a presentational component (props in, intents out). `Hud.tsx` is
  its container on the one bus (`game-bus.ts`). `hud-scale.ts` zooms the HUD root by `min(w/1280, h/720) x user`,
  stepped to 0.25 (`docs/specs/game/shell.md`, "HUD scale"), following odinlite's `docs/specs/game/ui/scaling.md`
  (`zoom` on the HUD root, the canvas never scaled, `--vw`/`--vh` and container queries as the two substitutions) and
  `component-architecture.md` §3 (container plus `Pure*`). Today it shows debug panels, not the original's HUD. The
  original HUD elements arrive with T-122 (score) and T-115 (GFT fonts).
- **Camera.** The original's FOV is 90 degrees **horizontal** (`research/bot-weapon-rendering.md`,
  `bin:0x56d73a-0x56d78a`, T-087). The match engine's following camera is `new PerspectiveCamera(55, ...)`, a vertical
  55 degrees (`match-engine.ts:454`). Only the `?camera=…h` dev camera converts a horizontal FOV (`dev-camera.ts:108`).
  This is a Classic fidelity gap at every aspect ratio. It is not in any parity oracle, because those oracles place
  the camera with the dev seam.
- **three.js r186 facts used here** (installed `apps/game/node_modules/three` 0.186.1):
  - `pass(scene, camera, options)` (`src/nodes/display/PassNode.js:1085`) takes `options.samples`, which overrides
    `renderer.samples` (`PassNode.js:800`). The renderer has only a `samples` getter (`renderers/common/Renderer.js:2624`;
    `_samples` is set in the constructor, `:275`). `getOutputBufferType()` (`Renderer.js:1322`) is constructor-fixed.
    `PassNode.setResolutionScale` (`PassNode.js:497`), `setMRT` (`:577`), `dispose()` frees its render target
    (`:1040-1044`).
  - `RenderPipeline.dispose()` frees only its quad material (`renderers/common/RenderPipeline.js:165-169`).
  - `renderer.info.memory` counts `geometries`, `textures`, `texturesSize`, `renderTargets`, `programs`,
    `attributes(Size)`, `uniformBuffers(Size)`, `storageAttributes(Size)`, `readbackBuffers(Size)` and `total`
    (`renderers/common/Info.js:117-137`).
  - `renderer.compileAsync(scene, camera)` (`Renderer.js:896`) precompiles materials.
  - Effects for Modern (`examples/jsm/tsl/display/`): `bloom` (`BloomNode.js:597`), `ao` (GTAO, `GTAONode.js:719`),
    `ssgi` (`SSGINode.js:691`), `ssr` (`SSRNode.js:1353`), `godrays` (`GodraysNode.js:618`), `traa`
    (`TRAANode.js:641`), `taau` (`TAAUNode.js:732`), `smaa` (`SMAANode.js:729`) and `fxaa` (`FXAANode.js:364`).
    `velocity` (`src/nodes/accessors/VelocityNode.js:224`) and `normalView` with `directionToColor`
    (`nodes/accessors/Normal.js:95`, `nodes/utils/Packing.js:43`) feed the MRT channels that AO, GI and TRAA read.
    `VolumeNodeMaterial` handles volumetrics (ADR 0015 Context).
- **The current resource seam.** `window.botzin.resources()` (`match-engine.ts:1851-1857`, T-117) returns `calls`,
  `entities`, `geometries`, `sceneChildren` and `textures` only. `apps/game/e2e/mvp.ts` step 7 (`:662-722`) compares
  them at first start and after two restarts.

## Decision

### 1. The preset model

1. **One schema, three values.** A graphics preset is a stateless JSON object, `GraphicsPreset`, with one key per
   **feature** (Decision 2), plus `hud` and `render`:

   ```text
   GraphicsPreset {
     id: "classic" | "modern" | "custom"
     base?: "classic" | "modern"          // custom only: the preset it overrides
     render:   { maxRenderDpr, msaaSamples }
     output:   { toneMapping: "none" }    // other operators only after their own ADR (ADR 0015 D4)
     lighting: { model: "baked" | "realtime", shadows: off | { mapSize, cascades } }
     fog:      { model: "original" | "height" | ... , ...params }
     features: { bloom?: {...}, ao?: {...}, gi?: {...}, godrays?: {...}, volumetrics?: {...},
                 aa?: { kind: "msaa" | "smaa" | "fxaa" | "traa" }, particles?: {...} }
     hud:      { frame: "classic-4x3" | "modern" }
   }
   ```

   An absent feature is off. Classic, Modern and Custom are three values of this one schema. Custom is a `base` plus
   overrides, validated by the same schema, so every Custom choice is a value some feature already supports. The
   Classic value carries a `cite` per field (`script:`, `bin:` or a research page), so a reviewer can check every
   value against its evidence (INV-LEVERS-001, "fixed by evidence").

2. **Where it lives.** A new TypeScript workspace, `packages/graphics-presets` (`@botzin/graphics-presets`), holds
   `schema/preset.schema.json` (JSON Schema, like `packages/game-schema/schema/`), `presets/classic.json`, later
   `presets/modern.json`, and a pure `resolve(preset, overrides)` and `validate(json)` with no three.js import. The
   pure-data split follows `pipeline-stages.ts`, so Bun tests run it without a GPU. Feature modules (Decision 2) live in
   `apps/game/src/renderer/features/`, one file per feature, because they build three.js nodes. HUD frames live in
   `apps/game/src/shell/hud/`. It is TypeScript because it configures only the renderer and the DOM UI
   (INV-STRUCTURE-005). Nothing in it is read by the simulation.
3. **How the app selects it.**
   - **Production (MVP):** a build-time constant, `classic`. There is no URL parameter, storage key or console hook.
   - **Debug builds** (`import.meta.env.DEV` or the debug-build flag, never a URL flag alone, INV-LEVERS-002): the
     preset is the first **variant switcher** lever (`architecture/levers.md`). `?preset=classic|modern|custom` at
     load, and the console command through the lever API ADR 0019 defines (`levers.set('graphics.preset',
'modern')`), switch it. Until ADR 0019 lands, the console command is `window.botzin.match.preset(id)` behind
     `?debug`. Per-feature levers (`graphics.bloom.strength`, …) are the same lever API over the same schema.
     Code-split: production bundles contain neither the command nor the switcher.
   - **Later, for players:** a settings screen picks Classic, Modern or Custom and stores it with the other user
     settings (shell I/O). That is a **product setting, not a lever**. It ships only values the schema allows, it
     contains no lever code, console command or panel, and it can't reach anything outside the schema. INV-LEVERS-002
     is therefore untouched. Custom may reuse the lever schema's ranges as its source of valid values (ADR 0019,
     point 6), but never the lever code.
   - An unknown id, or a preset whose features are not built yet (`modern` before its first feature exists), is
     refused with one logged warning, and the current preset stays. This is the same rule as a malformed `?camera=`
     (`shell.md`, "Debug flags").
4. **Applying a switch at run time.** A preset switch never touches the simulation, so it is safe in a networked match
   (INV-LEVERS-001). Each feature declares how a change applies:

   | Class     | What changes                                                                                                                              | When it applies                                                                                                                                                                                   |
   | --------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `live`    | uniform values only (bloom strength, fog parameters, exposure)                                                                            | the next frame, by writing the uniform                                                                                                                                                            |
   | `rebuild` | a stage on or off, MRT on or off, MSAA samples, the lighting model, shadows                                                               | at the next frame boundary, between two draws, never inside one. Build the new graph, `compileAsync` the affected materials, then swap `outputNode`/`needsUpdate`, then dispose what was replaced |
   | (none)    | anything that needs a new `WebGPURenderer` (`antialias`, `outputBufferType`, `trackTimestamp`, constructor-only, `Renderer.js:275, 1322`) | not allowed as a preset field. MSAA goes through `pass(..., { samples })` (`PassNode.js:800`); the renderer stays created once (`best-practices/threejs.md`, "Renderer setup" 1)                  |

   A switch is one transaction: the whole new preset is resolved and validated first, and then the features
   changed between the old and new values are applied in slot order. A feature whose value did not change is not
   touched. The HUD frame swaps by React re-render (a `live` change).

### 2. Mapping onto the ADR 0015 seams: features are modules

1. **One interface, like the transport's.** `packages/transport` has one `Transport` interface, one contract test
   (`src/contract.ts`) and implementations selected by configuration. A graphics feature is the same:

   ```text
   GraphicsFeature<P> {
     id; seam: "scene-pass" | "stage" | "lighting" | "fog" | "particles" | "hud"; slot?: StageSlot
     apply: "live" | "rebuild"
     create(context, params: P): { stages?: PipelineStage[]; update(params: P); describe(); dispose() }
   }
   ```

   `context` holds the renderer, the match pipeline, the scene lighting, the fog model, the camera and `scenePass`.
   A feature reaches the frame only through the seam it names. It never edits another feature, a stage it did not
   create, or a material outside the hook its seam provides. One registry (`renderer/features/index.ts`) maps ids to
   modules. A shared contract test runs on every feature: create, `describe()`, switch on and off three times, and
   `dispose()`. After that, the owned-resource counts are zero and `renderer.info.memory` is back at its pre-create
   value.

2. **What each preset fills.**

   | Seam (ADR 0015)            | Classic (MVP)                                                                                                                                                                 | Modern (later, each its own task)                                                                                                                                                                           |
   | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Scene pass (D2)            | `pass(scene, camera)`, MRT off, `HalfFloatType`, today's MSAA                                                                                                                 | MRT on demand: `output`, `emissive` (bloom), `normalView` encoded with `directionToColor` (AO, GI, SSR), `velocity` (TRAA). Samples per the AA choice                                                       |
   | Scene lighting (D5)        | mission `Sun` and ambient, baked terrain lightmap (`applyTerrainLightmap`, T-093), shape lighting from the lumel under the object (`research/world-lighting.md`), shadows off | `model: "realtime"`: the same one sun with `setShadows(true)` (CSM for terrain), the baked term switched off through the D5 hook so no pixel is darkened twice, point lights for projectiles and explosions |
   | Fog model (D6)             | the original's linear distance fog and bans (`world-fog.ts`, T-089/T-105), applied in materials                                                                               | the same `FogModel` interface: height fog, and the `volumetrics` stage reading the same model                                                                                                               |
   | `lighting` slot (new, 2.3) | empty                                                                                                                                                                         | GTAO `ao`, `ssgi`, `ssr`, composited in linear HDR                                                                                                                                                          |
   | `volumetrics`              | empty                                                                                                                                                                         | raymarched or voxelized fog volumes (`VolumeNodeMaterial`, a TSL compute froxel grid), light shafts                                                                                                         |
   | `godrays`                  | empty                                                                                                                                                                         | `godrays(depth, camera, lighting.sun)` with `bilateralBlur`/`depthAwareBlend`, which requires shadows on (`GodraysNode.js:39-43`)                                                                           |
   | `bloom`                    | empty                                                                                                                                                                         | `bloom(...)`, selective through MRT `emissive`                                                                                                                                                              |
   | `output` (D4)              | `renderOutput(colour, NoToneMapping, SRGBColorSpace)`                                                                                                                         | the same, until a tone-mapping ADR with a comparison picks an operator (ADR 0015 D4, unchanged here)                                                                                                        |
   | `display`                  | empty (MSAA in the scene pass)                                                                                                                                                | `smaa`/`fxaa`, or `traa`/`taau` (these read depth and velocity in linear HDR, so they go in `lighting` order before `output`, stated by their task)                                                         |
   | Particles (renderer side)  | the ported Rust emitters (`packages/movie` `particles.rs`) drawn as today, or by the T-126 GPU path when its oracle shows no image change                                     | GPU-only extra particles (TSL compute, ADR 0017) drawn on top of the same Rust records. Presentation only: nothing flows back to the simulation (ADR 0017 item 4)                                           |
   | Materials                  | the original's blending: premultiplied water, sky bans, the encoded-domain passes (`research/sky-water.md`)                                                                   | the same materials and textures. Modern adds only through hooks (`emissiveNode` for MRT, the lighting seam), never a second copy of a material                                                              |
   | HUD                        | `classic-4x3` frame (Decision 4)                                                                                                                                              | `modern` frame (Decision 4)                                                                                                                                                                                 |

3. **The `lighting` slot (amends ADR 0015 Decision 3 in part).** Screen-space AO, GI and reflections modify the
   scene's linear colour from depth and normals, before any volumetric or bloom stage reads it. None of the six
   slots fits: `scene` holds only the scene pass, and putting AO in `volumetrics` would order it after fog volumes.
   The slot list becomes `scene`, `lighting`, `volumetrics`, `godrays`, `bloom`, `output`, `display`. The domain is
   linear HDR. Everything else in ADR 0015 D3 stands: stages in fixed slots, a disabled stage left out of the
   graph, and a new effect never editing another stage. `STAGE_SLOTS` (`pipeline-stages.ts:5`) gains the entry in
   the first task that adds an occupant.

### 3. The Classic fidelity contract

Classic is the reference look. Any change while Classic is selected must keep all of the following passing. The
first follow-up task gathers them into one command (proposal (c)).

| Check                                             | Oracle (existing)                                                                                            | Tolerance                                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Port-against-port, any refactor claimed invisible | `apps/game/e2e/readback.ts compare` (T-091), views `shot` and `tick0`, 1280x720, DPR 1, manual clock         | at most 1 LSB per channel on every pixel, no edge mask                                                                  |
| Material audit and pipeline `describe()`          | `apps/game/e2e/materials.ts` check 6 (T-084, T-091)                                                          | zero non-node materials; every optional stage off, `NoToneMapping`, `srgb`, `HalfFloatType`, fog installed, shadows off |
| Bot pose numbers                                  | T-028 `work/t-028/compare-numbers.py final` and `compare-poses.py fire` (`research/bot-weapon-rendering.md`) | 17 pairs equal                                                                                                          |
| Shape shading                                     | T-107 mean RGB over silhouettes at the pose-1 and pose-2 cameras                                             | within ±10% of the original                                                                                             |
| Nameplate and health bar                          | `renderer/nameplate.test.ts` (T-109: 32x4 and 30x2 at (400, 250) at 800x600, anchor (512, 320) at 1024x768)  | exact pixels                                                                                                            |
| Sky, water, fog                                   | `world-environment.test.ts`, `world-fog.test.ts` (T-087, T-089, T-105)                                       | the cited formulas, exact                                                                                               |
| Terrain base and detail                           | T-103 four near points against `work/t-102/` captures                                                        | ±10% per channel                                                                                                        |
| Scene objects                                     | `scene-objects.test.ts` (T-110)                                                                              | gap list exactly `['fxSunLight']` until the flare lands                                                                 |
| Restart memory                                    | `test:e2e:mvp` step 7 (T-117)                                                                                | first start equal to restarts 1 and 2                                                                                   |

- **Resolution.** Classic renders at the canvas's own size: backing store `round(css x dpr x min(1, maxRenderDpr /
dpr))`. There is never a fixed 640x480 or 800x600 target that gets upscaled. `maxRenderDpr` is a `render` field,
  Classic value 1.75 (today's `MAX_RENDER_DPR`, a performance cap, not a look value; see Questions). The
  pixel-exact oracles above run at their stated 4:3 or 16:9 sizes at DPR 1, where the cap does not apply. The
  contract adds a DPR 2 run that checks the backing store size and an unchanged `describe()`.
- **Aspect.** Classic keeps the original's 90 degree **horizontal** FOV at every aspect (`bin:0x56d73a`), so a wider
  canvas shows the same horizontal angle and less vertical. That is what the original's `GameTSCtrl` does in any
  window. The match camera's vertical 55 degrees is a gap, proposal (d).
- **Shared modern code paths.** Batching (`InstancedMesh`/`BatchedMesh`), TSL compute (T-126) and allocation-free loops
  (T-125) are welcome in Classic only if the T-091 readback stays within 1 LSB before and after. KTX2 (ADR 0016) is
  lossy by design. It is governed by its own accepted checks and by the original-against-port tolerances above, not by
  the 1-LSB rule.
- **Classic values are fixed by evidence.** A lever may move a Classic value in a debug session. The default in
  `classic.json` changes only with a new citation, and a pure test asserts that every Classic field has a non-empty
  `cite`.

### 4. UI: the Classic 4:3 frame and the Modern HUD from the same components

1. **Same components, two frames.** Every HUD element (charge bar, clock, angle, score, wind, chat) is a container
   plus a `Pure*` component on the one bus, odinlite `component-architecture.md` §3, already the pattern of
   `PureHud.tsx`/`Hud.tsx`. A **frame** decides only where each element sits and how it scales. The preset's `hud.frame`
   picks `ClassicFrame` or `ModernFrame`, and the element components don't know which one they are in. Debug
   panels (the shell panel, network panel) are not part of either frame. They stay in their own dev layer with
   today's `hud-scale.ts` zoom.
2. **`ClassicFrame`.** The WebGPU canvas fills the stage at full size and is never scaled (`shell.md`, "Canvas sizing").
   Over it, the frame is the largest 4:3 box that fits the stage, centred. On a wide stage it is full height with
   side margins. On a tall one it is full width with top and bottom margins. The margins show the 3D view, as the
   original's `GameTSCtrl` fills the window. No black bars are drawn. Inside the box:
   - Each control's rectangle is computed by a pure port of Torque's sizing rules (`relative`, `center`, `right`,
     `top`, `bottom`, `width`, `height`; stock `guiControl.cc:340-352`, checked against Botzin's binary by the task),
     from the control's 800x600 authored rect (the `.gui` data, imported as JSON content) and the box size in
     **device pixels**. It is then written in CSS pixels as `rect / dpr`. No CSS `zoom` is used: at an 800x600 box
     every control sits on the original's pixels.
   - Fonts (GFT atlases, T-115) and fixed-size elements are drawn at their own pixel size, unscaled, as the original
     draws them (`research/nameplate-hud.md`, "GUI pixels: no scaling"). Bitmaps whose control stretches (top and
     bottom bars) stretch with their rectangle.
   - Rejected: CSS `zoom` of an 800x600 design (it would scale the fonts, which the original never does), and an
     anisotropic stretch to the full canvas (the original's behaviour, which the owner ruled out with "4:3").
3. **`ModernFrame`.** Today's mechanism: the HUD root zoomed by `hud-scale.ts`'s fitted scale (1280x720 design,
   0.25 steps, user multiplier) with `--vw`/`--vh` and container queries, odinlite `scaling.md` §4. The layout fills
   any aspect (anchored edges, safe areas) and adds quality-of-life elements as new components in the same store.
   Fonts may be vector or SDF.
4. **World-space elements** (nameplates, damage numbers) stay in the renderer, never the DOM (odinlite
   `world-space-elements.md`, `shell.md`, "World labels"). Classic draws the T-109 nameplate in device pixels. Modern
   may switch it to the instanced SDF quad pipeline that odinlite specifies, behind the `hud` feature.

### 5. Resource lifecycle when switching presets

- **Owners.**
  - The **match engine** owns the renderer, the `RenderPipeline`, the scene pass (`scenePass.dispose()` frees its
    target, `PassNode.js:1040-1044`) and the feature registry.
  - **Each feature instance** owns everything it creates: extra render targets (bloom mips, AO and GI targets, TRAA
    history), the MRT setting it turned on (it restores the previous MRT on dispose), TSL nodes, compute nodes and
    their storage (ADR 0017 item 8: compute-only storage lives with the engine and is reused across switches, never
    re-created), shadow maps (through `lighting.setShadows(false)`, which the lighting object owns), and lights it
    added.
  - The **HUD frame** owns only DOM, unmounted by React.
- **Order on a `rebuild`.** Build the new feature instances, swap the graph, draw one frame, then `dispose()` the
  replaced instances. On the switch back to Classic, every Modern instance is disposed and nothing Modern stays
  cached. A cache of "warm" Modern targets is not allowed, because it would break the baseline rule. MSAA or MRT
  changes create a new `pass()`, and the old one is disposed after the swap. `RenderPipeline.dispose()` frees only the
  quad material (`RenderPipeline.js:165-169`), so the pipeline object is kept and only its `outputNode` changes.
- **MEMORY check.** `window.botzin.resources()` grows to the full `renderer.info.memory` set (`Info.js:117-137`:
  `geometries`, `textures`, `texturesSize`, `renderTargets`, `programs`, `attributesSize`, `uniformBuffers`,
  `storageAttributes`, `storageAttributesSize`, `total`) plus `features: { id: liveResourceCount }`. **PASS** when,
  after Classic → Modern → Classic, done three times, every Classic record equals the first Classic record exactly
  (counts and bytes), every Modern record equals the first Modern record, and no uncaptured GPU error is logged. If
  `programs` stays above baseline because three caches by design, the worker cites the r186 line and escalates to
  `re-architect`. That is not a PASS.

### 6. Performance

- **Every Modern feature is profiled in the task that adds it.** Its compute nodes and passes get `.setName()`
  (`ComputeNode.js:119`) so the Inspector's Performance tab (T-095, `?debug&inspector`) lists them. Its GPU time
  comes from `trackTimestamp` per pass (`best-practices/threejs.md`, "GPU compute and timing", "Timings"), and its
  cost is recorded in `test:perf` (`apps/game/e2e/perf.ts`, T-078) as an `on minus off` delta at the ADR 0012
  reference clocks. Without `timestamp-query` it reports `approximate` wall time, which never gates.
- **TypeGPU's ideas, three's code** (ADR 0017, `threejs.md` "GPU compute and timing"): guarded compute dispatch
  with workgroup size 64, 2D/3D dispatch for grids (froxels, voxel GI), ping-pong buffers built once (TRAA history, GI
  accumulation), storage created at setup and never per frame, no `await` of a resolve inside the frame, and no
  allocation in the frame loop.
- **Classic is the baseline.** The Classic preset's `test:perf` result must not change when a Modern feature is added
  but off. A disabled stage is left out of the graph (ADR 0015 D3), so Classic pays nothing for Modern.
- **Mobile.** Modern's features each declare a cost tier. Custom may turn any of them off. The MVP's 60 fps on a
  mid-range phone budget (ADR 0012) binds Classic only.

### 7. Follow-up tasks (proposals; the orchestrator creates the files)

- **(a) Preset schema with Classic as the only wired value.** Create `packages/graphics-presets` (schema,
  `classic.json` with citations, `resolve`, `validate`), the feature interface and registry in
  `apps/game/src/renderer/features/` (Classic's features: scene pass, baked lighting, original fog, output), and
  wire the match engine to build its pipeline from the resolved preset. `?preset=` and `match.preset()` are debug
  only. **Oracle:** PASS when (1) `pnpm --filter @botzin/graphics-presets test` passes: the schema accepts
  `classic.json` and rejects an unknown key, a wrong type and a Custom without `base`; every Classic field has a
  non-empty `cite`; `resolve({ base: 'classic' }, {})` deep-equals `classic.json`; (2) `bun run e2e/readback.ts
compare` of a baseline captured before the change and one after shows at most 1 LSB on both views; (3)
  `e2e/materials.ts` check 6 passes unchanged, and `window.botzin.match.pipeline()` deep-equals the `describe()`
  recorded before the change; (4) in a dev build, `?preset=modern&debug` logs one warning and `match.preset()`
  returns `classic`; (5) after `pnpm --filter @botzin/game build`, `rg -l "preset\(|graphics\.preset" apps/game/dist`
  finds no switcher code, and the preview page with `?preset=modern&debug` has no `window.botzin`; (6)
  `test:e2e` and `test:e2e:mvp` give the same per-step verdicts as before; (7) the completion line exits 0.
- **(b) The Classic 4:3 HUD frame.** Port Torque's GUI sizing rules (pure), import `playGui.gui`'s control rects as
  JSON content, build `ClassicFrame` and move the HUD elements that exist (T-122 score, charge, clock when present)
  into it. Debug panels stay out. **Oracle:** PASS when (1) a Bun test of the sizing port, for every control in
  `playGui.gui`, returns its authored rect at parent 800x600 and the stock formula's integer result at 1024x768
  and at 1440x1080, with `bin:` citations that Botzin's `GuiControl::resize` matches stock (or the Botzin
  formula, if it differs); (2) agent-browser e2e at stages 800x600, 1280x720, 1920x1080 and 768x1024, each at DPR 1
  and 2: the frame box's device size equals the largest 4:3 box that fits (±1 device pixel) and is centred (±1); every
  HUD element's `getBoundingClientRect() x dpr` equals its computed rect (±1 device pixel); the canvas's accumulated
  zoom is 1; the frame has no `zoom` style; (3) at 800x600, DPR 1, an original capture with `PlayGui` visible (Proton
  under `flock work/.proton.lock`) and the port agree on the top and bottom bar and `Charge` rectangles to within
  1 pixel, measured by a script, not by eye; (4) `test:e2e` and the completion line pass.
- **(c) The Classic fidelity suite.** One command, `pnpm --filter @botzin/game test:classic`, that runs the Decision
  3 table (readback, material audit and `describe()`, nameplate, fog and sky and water tests, scene objects, the
  pose numbers where the `work/` inputs exist, and the DPR 2 backing-store check) and prints one PASS or FAIL line per
  row plus a summary. **Oracle:** PASS when it runs to completion twice with identical per-row verdicts, every row
  PASSes on today's `main`, and a deliberately wrong fog end in a scratch branch makes the fog row FAIL (the
  mutation is reverted, and its output is recorded in the attempt log).
- **(d) Classic camera FOV: 90 degrees horizontal at every aspect.** **Oracle:** PASS when (1) a unit test asserts
  the match camera's vertical FOV equals `verticalFov(90, aspect)` (`dev-camera.ts:108`) at aspects 4:3, 16:9 and
  9:16, and `match.cameraState().horizontalFovDegrees` is 90 ± 0.01 in e2e at 800x600 and 1920x1080; (2) the
  T-087 reference-camera captures (`e2e/camera.ts`, `90h` at 1024x768) are unchanged by readback (at most 1 LSB),
  since they already use 90h; (3) `test:e2e` passes, with any changed pixel-count thresholds in `e2e/match.ts`
  reported, not edited.
- **(e) Preset switching lifecycle, with the first Modern feature (selective bloom with MRT `emissive`).** **Oracle:**
  PASS when (1) the feature contract test passes for `bloom` (create, three on and off cycles, dispose; owned counts
  0, `renderer.info.memory` at its pre-create value); (2) agent-browser e2e, console commands only (INV-LEVERS-002):
  record `resources()` (the full set of Decision 5) at Classic, then run `preset('modern')`, draw 3 frames, record,
  `preset('classic')`, draw 3 frames, record. Done three times, every Classic record equals the first exactly, every
  Modern record equals the first Modern record, and no uncaptured GPU error is logged; (3) the Classic readback after
  the cycles is within 1 LSB of the one before them; (4) with Modern on, `describe()` lists the `bloom` stage enabled
  and MRT `emissive`, and the Inspector's Performance tab lists the named bloom pass with a GPU time; (5) `test:perf`
  records bloom's on-minus-off GPU ms at the ADR 0012 reference clocks, and Classic's numbers are unchanged; (6)
  `test:e2e:mvp` step 7 still passes; (7) the completion line exits 0.

## Why

| Option                                                                                         | Verdict                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. One JSON schema, presets as values, feature modules behind the ADR 0015 seams** (chosen)  | Custom comes free (a base plus overrides of the same schema). Each feature is one module with one contract test, as the transport is. Classic stays untouched by Modern work, because a disabled stage is not in the graph. |
| **B. Separate renderers or pipelines per preset** (a `ClassicPipeline` and a `ModernPipeline`) | Rejected. It duplicates the scene pass, lighting and fog, so Custom has nothing to mix. A switch would rebuild everything, which contradicts "one renderer" and ADR 0015's single pipeline.                                 |
| **C. Presets as code** (a function per preset that calls `addStage`)                           | Rejected. It is not data (INV-DATA-001's spirit for content). It can't be validated, diffed or stored as a user setting, and levers couldn't read it as a schema.                                                           |
| **D. Put the preset in `game-schema` (Rust)**                                                  | Rejected. The simulation never reads it, and INV-LEVERS-001 says it must not. Keeping it out of the content the simulation loads makes that a structural fact.                                                              |
| **E. Classic HUD with CSS `zoom` of an 800x600 design**                                        | Rejected. It scales fonts and 1-pixel lines that the original draws unscaled (`bin:0x4e5410`, `research/nameplate-hud.md`).                                                                                                 |
| **F. Pillarbox the whole frame (3D and HUD) to 4:3**                                           | Rejected. The owner says Classic renders at the canvas's own resolution, and the original's `GameTSCtrl` fills the window. Only the HUD is 4:3.                                                                             |
| **G. Keep warm Modern resources after switching back**                                         | Rejected. It breaks the MEMORY baseline rule. A switch is rare, and paying a rebuild is cheaper than a permanent memory cost on phones.                                                                                     |

## Consequences

- **Easier.** A Modern feature is one module, one registry line, one contract test and one `test:perf` entry. Custom is
  a settings screen over a schema that already exists. Levers (ADR 0019) get their first variant switcher and
  per-feature groups from the same schema.
- **Harder.** Every feature has to state its `apply` class and its disposal. `resources()` grows to the full
  `renderer.info.memory`. The Classic HUD needs a Torque sizing port and GFT fonts instead of CSS scaling.
- **To keep true.** Nothing in a preset reaches the simulation. Classic values change only with citations. The
  renderer is created once, and no preset field needs a new one. A disabled feature is out of the graph and holds no
  resources. Tone mapping stays identity until its own ADR.
- **Amends ADR 0015 D3** (once accepted): the `lighting` slot between `scene` and `volumetrics`. Nothing else in
  0015 changes.

## Questions for the owner (do not block the MVP)

1. **Render DPR cap.** Classic renders at `min(dpr, 1.75)` device pixels today (`match-engine.ts:113`), a performance
   cap. Should Classic lift it, so a DPR 2 or 3 display renders every device pixel, or keep it as a
   `render.maxRenderDpr` performance value that Custom can raise?
2. **GUI pixels on high-DPI displays.** The original draws fonts and the health bar in window pixels. The port follows
   that in device pixels (`research/nameplate-hud.md`), so Classic text is half size on a DPR 2 display. Should Classic
   treat one GUI pixel as one device pixel (strict, today) or one CSS pixel (same physical size as the original on a
   DPR 1 monitor)? Both give identical results in the DPR 1 parity oracles.
3. **Classic HUD margins.** On a wide canvas the 4:3 HUD box leaves the 3D view visible at the sides (Decision 4.2).
   Confirm this over drawing side bars.

### Owner answers (2026-11-07)

1. **Render DPR cap:** keep it. Classic renders at `min(dpr, 1.75)`; the cap becomes a preset value
   (`render.maxRenderDpr`) that Custom can change.
2. **GUI pixels:** one GUI pixel is one **CSS pixel**, so HUD text and bars (including the nameplate) keep the
   original's physical size on high-DPI displays. DPR 1 parity is unchanged.
3. **Margins:** the 3D view fills the whole canvas; only the HUD sits in the centred 4:3 box. No side bars.

## Amendment (2026-11-09): `programsSize` in the Decision 5 MEMORY check — ACCEPTED

**Status: ACCEPTED** by the owner on 2026-11-09 (proposed by re-architect, T-132 item 2). The proposed wording below
replaces Decision 5's MEMORY check, and Decision 7 (e) item 2 reads its records the same way. The orchestrator applied
the check change in `apps/game/e2e/presets.ts`.

**Finding.** The T-132 run on the combined tree (T-165 and T-176) failed item 2. Every Classic record was equal. The
Modern records were equal in every listed counter (programs 67, uniformBuffers 125, textures 52, renderTargets 16,
every byte count) except `total`: 33134734, then 33134761 on cycles 2 and 3 (+27 bytes). A probe dumped the WGSL
programs and `info.memory` (`work/t-132/draft/probe.ts`, `probe.json`). The whole delta is in `programsSize`, and it
comes from one change: the name three gives an unnamed uniform buffer.

- `Info.js` `createProgram`: `const size = program.code.length; // Approx size`, added to `memory.total`. So
  `total` includes the length of the WGSL source text. That text is not GPU memory.
- `WGSLNodeBuilder.js:1398`: `uniformNode.name = name ? name : 'NodeBuffer_' + uniformNode.id`. An unnamed buffer is
  named after the global node id, and that id grows every time a node is built.
- Two unnamed buffers are rebuilt on each Modern entry. (1) The skinned meshes' bone matrices:
  `NodeMaterial.js:776-778` calls `skinning(object)` for every build, `Skinning.js:66` creates
  `referenceBuffer('skeleton.boneMatrices', ...)`, and `ReferenceNode.js:191` creates `buffer(null, ...)` with a fresh
  id, which `setName` never names. In the probe the skinned vertex program held `NodeBuffer_9159` 19 times on the
  first entry and `NodeBuffer_16776` on later ones: 19 more characters. (2) `BloomNode.js:436`
  `uniformArray(this.bloomTintColors)`, unnamed, used 8 times: 8 more characters.
- The Modern render objects must be rebuilt on each entry. Decision 5 says nothing Modern stays cached, and the
  Classic baseline needs them freed (T-132 item 2 fix, `features/scene-pass.ts` `releaseEmissiveVariants`). Each
  rebuild compiles text that is the same except for these ids. `total` therefore changes whenever an id gains a
  digit, here from 4 to 5 digits between the first and second entry. It would happen again at 100000. The run before
  T-165 passed only because its ids already had 5 digits at the first entry.

**Why the port cannot fix it.** r186 has no hook to name the skinning buffer: `skinning()` is internal to
`setupPosition`, and the buffer is created per build. A port-side fix would mean writing our own skinning in every
skinned material (outside T-132's scope, and a second skinning path to keep in parity with three's) or patching
three. The bloom half can be fixed. A `BloomNode` subclass that names the tint array (draft:
`work/t-132/draft/bloom-named-tint.ts`) removed exactly 8 of the 27 bytes in a run, which confirms the cause. It
does not fix the skinned half, so it was not kept.

**Proposed wording for Decision 5, MEMORY check.** "PASS when ... every Classic record equals the first Classic record
exactly and every Modern record equals the first Modern record exactly, for every counter of `renderer.info.memory`
except `programsSize`, and for `total - programsSize`. `programs` (the count) stays exact. `programsSize` is the length
of the WGSL source text (`Info.js` `createProgram`, "Approx size"), not GPU memory. It holds node-id-derived names
(`WGSLNodeBuilder.js:1398`), so a rebuilt program of the same shape can differ in length by digits."

Every GPU byte counter stays exact, and so do the program count and the uniform-buffer count. Only the WGSL text
length is left out, so a leaked program or buffer still fails the check. The `RECORD` in `apps/game/e2e/presets.ts`
would add `programsSize` to the printed set and compare `total - programsSize` in place of `total`.

**Rejected alternatives.**

- Take the baseline after a warm-up cycle. It still fails once ids cross a power of ten.
- Keep the Modern render objects alive. That is a warm Modern cache, which Decision 5 forbids, and Classic would go
  back to +20 programs.
- Patch three or reimplement skinning. Patching vendored behaviour costs more than the artefact is worth.
