# 0015. Renderer pipeline seams: one RenderPipeline, a linear HDR scene pass, ordered stages, explicit output

- **Status:** Accepted (T-091 independent `re-architect` review, 2026-10-30), with the readback amendments in
  "Review, 2026-10-30". Those amendments replace Consequences item 1 and the readback bullet under "Harder".
- **Date:** 2026-10-30

## Context

- **Owner rule, 2026-10-30 (`requirements.md` G1):** the MVP renders the original's look, not necessarily its
  implementation, and the renderer must let real-time shadows, god rays, bloom and HDR, and fog and volumetrics be added
  after the MVP without rewriting it. ADR 0002 (Accepted) fixes three.js `WebGPURenderer` and TSL; INV-PLATFORM-001
  forbids WebGL; INV-PLATFORM-003 keeps rendering out of WebAssembly, so these seams are TypeScript shell code
  (INV-STRUCTURE-005).
- **The current match renderer has no pipeline.** `apps/game/src/renderer/match-engine.ts` calls
  `renderer.render(scene, camera)` in `draw` and in `readFrame`. Tone mapping, output colour space and the
  intermediate buffer are three.js defaults, never set: `NoToneMapping` (`Renderer.js:192`), `SRGBColorSpace`
  (`Renderer.js:184`), `outputBufferType = HalfFloatType` (`Renderer.js:104`). Because the output colour space differs
  from the linear working space, `Renderer.needsFrameBufferTarget` (`Renderer.js:2609-2616`) already renders into an
  internal half-float linear target and encodes in an output quad (`_renderOutput`, `Renderer.js:1959`). Effects can't
  reach that target, and nothing names it, so nothing can test it.
- **Three r186 facts this ADR depends on** (installed `apps/game/node_modules/three` 0.186.1, `@types/three` 0.186.0):
  - `RenderPipeline` (`src/renderers/common/RenderPipeline.js`, exported from `three/webgpu`) replaces
    `PostProcessing`, which is a deprecated alias since r183 (`PostProcessing.js:4-8`). `outputNode`,
    `outputColorTransform` (`RenderPipeline.js` constructor docs: set to `false` when effects must run after tone
    mapping, then the app calls `renderOutput`), `needsUpdate`, `render()`. While the quad draws, the pipeline switches
    the renderer to `NoToneMapping` and the working colour space, and it rebuilds when `renderer.toneMapping` or
    `outputColorSpace` changes (`_update`).
  - `pass(scene, camera, options)` (`src/nodes/display/PassNode.js:1085`) renders into a `HalfFloatType` target by
    default (`PassNode.js:246`) with the renderer's MSAA samples (`PassNode.js:800`). It also has `getTextureNode('output'|'depth')`,
    `getViewZNode`, `getLinearDepthNode` and `setMRT` (`PassNode.js:577-760`). `mrt` (`nodes/core/MRTNode.js:243`), `output` and
    `emissive` (`nodes/core/PropertyNode.js:188, 332`) build multiple render targets.
  - `renderOutput(color, toneMapping, outputColorSpace)` (`src/nodes/display/RenderOutputNode.js:157`). Tone-mapping
    constants include `NoToneMapping`, `LinearToneMapping`, `ACESFilmicToneMapping`, `AgXToneMapping` and
    `NeutralToneMapping` (`src/constants.js:423-483`).
  - **`Material.toneMapped` does nothing in the WebGPU renderer in r186.** No file under `src/` reads it outside the
    helpers. Tone mapping is a whole-frame operation, so the `toneMapped = false` in `sky.ts` and `water.ts` is inert.
  - Fog: `scene.fogNode` is read per render object (`renderers/common/nodes/NodeManager.js:178, 623`); `fog(color,
factor)`, `rangeFogFactor`, `densityFogFactor` and `exponentialHeightFogFactor` live in `src/nodes/fog/Fog.js:40-93`.
  - Shadows: `renderer.shadowMap = { enabled: false, type: PCFShadowMap }` (`Renderer.js:713`). Node materials
    expose `receivedShadowNode`, `castShadowNode` and `lightsNode` (`materials/nodes/NodeMaterial.js:97-339`).
    `CSMShadowNode(light, data)` (`examples/jsm/csm/CSMShadowNode.js:55`) splits the shadow map into cascades.
  - Effects (addons): `bloom(node, strength, radius, threshold)` (`examples/jsm/tsl/display/BloomNode.js:597`),
    `godrays(depthNode, camera, light)` (`GodraysNode.js:618`; it supports only point and directional lights, and
    "requires a full shadow setup", `GodraysNode.js:39-43`), `depthAwareBlend`, `bilateralBlur`, `FXAANode` and
    `SMAANode` (`examples/jsm/tsl/display/`). Volumetrics: `VolumeNodeMaterial` (`steps`, `scatteringNode`, lit,
    `src/materials/nodes/VolumeNodeMaterial.js:42-66`).
  - `DirectRenderPipeline` (`DirectRenderPipeline.js:6-9`) does the output transform in material shaders without
    the intermediate target. Its own docs say it "changes blending".
- **What the original lights with.** The `Sun` in `world_1.mis` (`script:base/data/missions/world_1.mis:49-58`) has
  `color 0.7 0.7 0.6`, `ambient 0.3 0.3 0.25`, `direction 0.57735 0.57735 -0.57735`, `azimuth 240`, `elevation 25`.
  In stock TGE (MBG tree, checked first) the terrain has a baked 512 by 512 RGB5551 lightmap blended into its texture
  (`terrain/terrData.h:165`, `terrain/terrRender.cc:2536-2546`), computed by `SceneLighting` with shadow volumes
  (`sceneGraph/sceneLighting.cc:756`). Shapes are lit at draw time (`ShapeBase` calls `installLights()`, `game/shapeBase.cc:2244`).
  The game ships `base/data/missions/world_1_sl.png`. It is probably the saved terrain lightmap (`HYPOTHESIS`,
  `research/asset-formats.md`). Botzin adds the Synapse Lighting Pack (`research/engine-version.md`;
  `server/sgLights.cs`). Its render path is not decompiled (`HYPOTHESIS` that it changes nothing in world_1).
- **The port does not light from these values yet.** `match-engine.ts` adds `DirectionalLight(0xffffff, 2.5)` at
  `(300, 800, 400)` and `HemisphereLight(0xffffff, 0x556677, 2)`. Neither comes from the mission. The water's
  specular reads `WORLD_1_SUN.direction` (`world-environment.ts`), so the port has two suns.
- **Fog exists three times.** `world-fog.ts` builds `scene.fogNode` (linear). `water.ts` pass 6 recomputes the same
  haze in the encoded domain, and the sky bans have their own alpha (`sky.ts`). The original blends into an 8-bit
  sRGB-encoded framebuffer (`research/sky-water.md`, "How the port differs").

## Decision

1. **One `RenderPipeline` per match engine, always on.** `draw` and `readFrame` call `pipeline.render()`, never
   `renderer.render(scene, camera)`. `PostProcessing` is not used; it is deprecated.
2. **The scene pass is the HDR target.** `scenePass = pass(scene, camera)`: a linear `HalfFloatType` target with the
   renderer's MSAA. Values above 1 are kept. The renderer is created with `outputBufferType: HalfFloatType` set
   explicitly. MRT stays off in the MVP. A stage that needs extra channels (bloom's `emissive`, later normals) turns
   it on with `scenePass.setMRT(mrt({ output, emissive }))`.
3. **Ordered stages in fixed slots.** The pipeline owns a list of stages, each `{ id, slot, enabled, build(input) }`,
   where `input` exposes the previous colour node, `scenePass` (colour, depth, view Z), the camera and the scene
   lighting. Slots run in this order:

   | Slot          | Domain            | Future occupant                                                                          |
   | ------------- | ----------------- | ---------------------------------------------------------------------------------------- |
   | `scene`       | linear HDR        | the scene pass (always)                                                                  |
   | `volumetrics` | linear HDR        | fog volumes and light shafts that read the fog model and depth                           |
   | `godrays`     | linear HDR        | `godrays(depth, camera, sun)` + `bilateralBlur` + `depthAwareBlend`; requires shadows on |
   | `bloom`       | linear HDR        | `bloom(colour, strength, radius, threshold)`, selective through MRT `emissive`           |
   | `output`      | linear to display | `renderOutput(colour, toneMapping, outputColorSpace)` (always)                           |
   | `display`     | display-referred  | FXAA/SMAA and anything that expects sRGB input                                           |

   `outputColorTransform = false`, so the `output` slot is the explicit tone-mapping and encoding stage. Toggling a
   stage rebuilds `pipeline.outputNode` and sets `needsUpdate = true`. A disabled stage is left out of the graph, not
   run as an identity pass. Several stages may share a slot in a stated order. A new effect adds a stage. It never
   edits another stage.

4. **Tone mapping and output colour space are explicit and identity for the MVP.** Set `renderer.toneMapping =
NoToneMapping`, `toneMappingExposure = 1` and `renderer.outputColorSpace = SRGBColorSpace` in code, and have
   `describe()` report them. The original is display-referred 8-bit, and identity tone mapping on the range 0 to 1 keeps its
   look. Tone mapping applies to the whole frame (r186 ignores `toneMapped`). A filmic operator (AgX, ACES, Neutral)
   would therefore change the sky and the water too. That is a look change and needs its own ADR and a comparison.
   HDR before then means the scene target holds values above 1 for bloom's threshold. The output stays as it is.
5. **Scene lighting is one object built from data.** `createSceneLighting(desc)` takes `{ sun: { direction, color },
ambient }` (the mission's `Sun`) and owns exactly one `DirectionalLight`, the sun, plus the ambient light. It exposes
   `sun` (for god rays, shadows and the water's specular), `register(object, { cast, receive })`, and
   `setShadows(enabled)`. `setShadows` flips `renderer.shadowMap.enabled`, `sun.castShadow` and the registered flags.
   Large terrain may use `CSMShadowNode` later.
   The original's baked terrain lightmap, if a task ports it (`world_1_sl.png`), enters as a per-material TSL
   `bakedShadow` term behind the same object. When real-time shadows are on, that term is replaced, through
   `receivedShadowNode` or by switching it off, so the two never darken the same pixel twice. The MVP stage of this
   ADR keeps today's light values. Correcting them to the mission's `Sun` changes the look and is a separate task with
   a comparison.
6. **Fog is a replaceable model, applied in materials.** `world-fog.ts` exports a `FogModel`: its parameters and two
   TSL builders, `factor(distance)` and `color`. `installFog(scene, model)` sets `scene.fogNode = fog(color, factor)`.
   The water's pass 6 and the sky bans call the same `factor`, and keep their own blend domain. A later `volumetrics`
   stage, or a `VolumeNodeMaterial`, reads the same model, so a fog change lands in one place. Fog stays in the
   material stage, not in post: the sky draws without depth (`depthWrite = false`), and the water composes in the
   encoded domain, so depth-based post fog would get both wrong.
7. **A test seam.** `pipeline.describe()` returns the stage list (id, slot, enabled), the scene target's type and
   colour space, the tone mapping and output colour space, whether a fog model is installed, and the lighting
   (sun present, shadows enabled). It is reachable through the `?debug` `window.botzin` object, next to
   `materialAudit`.

## Why

| Option                                                                                       | Verdict                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Keep `renderer.render()` and add a pipeline when the first effect lands**               | Rejected. The implicit target (`needsFrameBufferTarget`) can't be read by effects. The switch to `pass()` would come with the first effect, so the render path, MSAA resolve and readback would all change at once, which is the rewrite G1 forbids. Nothing explicit exists to test. |
| **B. Always `RenderPipeline` + `pass()` + explicit `renderOutput`** (chosen)                 | The scene already renders into a half-float linear target, so naming it costs one output quad, the same one the renderer draws today. Every future effect is one stage in a known slot.                                                                                               |
| **C. `DirectRenderPipeline`**                                                                | Rejected. It has no scene texture, so bloom, god rays and volumetrics have nothing to read. Its own docs say it "changes blending", which would break the premultiplied water blend and the sky bans.                                                                                 |
| **D. `EffectComposer` (`examples/jsm/postprocessing`)**                                      | Rejected. It is the WebGL renderer's post-processing path. ADR 0002 and INV-PLATFORM-001 rule it out.                                                                                                                                                                                 |
| **Fog as a post-process stage from depth**                                                   | Rejected for the MVP (Decision 6). The volumetrics slot is where a depth-based fog would go later, reading the same model.                                                                                                                                                            |
| **One light per original light kind, or lights read directly from the mission per material** | Rejected. Shadows and god rays both need one shadow-casting directional light, so the sun is a single object, and the water's specular reads its direction from it.                                                                                                                   |

Risk of B (`HYPOTHESIS`, checked by part 2's oracle): `pass()` + `renderOutput` produces the same pixels as the
implicit framebuffer path. Both resolve MSAA into a half-float target and encode with the same output node, but this
has not been measured.

## Consequences

- **What the MVP must keep identical:** the frame the port draws today at a given tick and camera. Its parity with the
  original rests on the T-087 and T-089 comparisons, which are port-against-original. Part 2 is checked
  port-against-port:
  1. a readback of `?match` at a fixed tick and camera (`readFrame`, manual clock), taken before and after the seam
     change: identical, or at most 1 LSB per channel (half-float to 8-bit rounding). This is the mechanical proof that
     the T-087/T-089 verdicts still hold.
  2. the T-084 material audit (`apps/game/e2e/materials.ts`): zero non-node materials, the same counts.
  3. `describe()` asserted in a test: every stage disabled, the target `HalfFloatType`, `NoToneMapping`, `srgb`, fog
     installed, shadows off.
- **Easier:** shadows are one `setShadows(true)` plus registration, god rays one stage that needs the sun and
  shadows, bloom one stage plus MRT, volumetrics one stage reading the fog model.
- **Harder:** every frame pays for the output quad, the same one the renderer already draws today. `readFrame` must
  render the pipeline into the readback target, not the scene. Check that the `SRGBColorSpace` readback target does
  not encode twice.
- **To keep true:** no code calls `renderer.render(scene, camera)` for the match frame. A new effect is a stage and
  touches no other stage. Tone mapping changes only through an ADR. One sun object. One fog model.
- **Follow-up, not part of T-091:** light the port from the mission's `Sun` (colour, ambient, direction) and decide
  whether to port the baked terrain lightmap (`world_1_sl.png`, stock `terrRender.cc:2536`), with a comparison
  against the original. This changes the look on purpose.

## Review, 2026-10-30 (independent `re-architect`, T-091)

**Verdict: Accepted.** Every r186 citation checks out in `apps/game/node_modules/three` 0.186.1:
`PostProcessing.js:4-8` (deprecated since r183), `RenderPipeline.js:75,82,130-157,176-237`, `PassNode.js:246,800,1085`,
`MRTNode.js:243`, `PropertyNode.js:188,332`, `RenderOutputNode.js:157`, `constants.js:423-483`, `Fog.js:40-93`,
`NodeManager.js:178,623`, `Renderer.js:104,184,192,713,2609-2616`, `CSMShadowNode.js:55`, `BloomNode.js:597`,
`GodraysNode.js:39-44,618`, `VolumeNodeMaterial.js:42-61`, `NodeMaterial.js:103,315,339`, `DirectRenderPipeline.js:9`.
`toneMapped` is read only by the WebGL renderer (`WebGLPrograms.js:179`, `WebGLRenderer.js:2389`), never by
`renderers/common` or the nodes, so the whole-frame claim holds.

- **Seams.** Each future effect is one stage in its slot: shadows are `setShadows` plus registration, god rays read
  `scenePass` depth and `lighting.sun`, bloom reads `scenePass` (MRT `emissive` when selective), and volumetrics read
  the `FogModel` and depth. None of them edits the scene pass, the output stage or another stage.
  When `setShadows` flips `renderer.shadowMap.enabled` at run time, the affected materials need `needsUpdate = true`.
  The part that adds shadows owns that.
- **Look.** `NoToneMapping` and `SRGBColorSpace` are today's defaults (`Renderer.js:184,192`), so setting them
  explicitly changes nothing. Values above 1 clamp at the 8-bit encode, as they do today.
- **Mobile cost.** There is no extra pass. Today, `draw` already renders into a half-float MSAA linear target
  (`_getFrameBufferTarget`, `Renderer.js:1561-1585`: `type: _outputBufferType`, `samples: this.samples`) and encodes
  it in one output quad. While the quad draws, the pipeline switches the renderer to the working colour space
  (`RenderPipeline.js:141-142`), so `needsFrameBufferTarget` is false and the quad writes straight to the canvas. That
  is one half-float MSAA scene pass plus one quad, the same as today. The only addition is that `pass()` attaches a
  sampleable depth texture. No cheaper default path is needed. A low-end path, if ever needed, is a tier setting
  (MSAA off or a smaller target) under its own ADR, not `DirectRenderPipeline` (Why, option C).
- **Readback amendment (required; replaces Consequences item 1 and the readback bullet under "Harder").** Today's
  `readFrame` (`match-engine.ts:955-976`) does not read the path `draw` displays. It renders the scene straight into
  an 8-bit `SRGBColorSpace` `RenderTarget` (rgba8unorm-srgb): no MSAA, and blending happens in 8-bit storage. Because
  that target is not the output target (`Renderer.js:2663-2689`), no frame-buffer target is involved. After the
  change, `readFrame` reads half-float MSAA plus an output encode. A before/after diff of `readFrame` would therefore
  fail at every MSAA edge and on multi-pass blends (water, sky bans) even when the screen is unchanged. The 1-LSB check
  is sound only once both captures read the displayed path:
  1. **Baseline (before any seam change):** capture through the displayed path. Use a harness-only readback that calls
     `renderer.setOutputRenderTarget(t)`, `setRenderTarget(null)`, `renderer.render(scene, camera)`, with `t` an 8-bit
     target that is not sRGB (`NoColorSpace`, rgba8unorm). This sends the frame through `_getFrameBufferTarget`
     and `_renderOutput` exactly as on screen. Record in the provenance that the old `readFrame` output is not the
     baseline.
  2. **After:** `readFrame` renders the pipeline into an 8-bit target whose texture is **not** `SRGBColorSpace`.
     `renderOutput` already encodes in the shader, and an rgba8unorm-srgb target would encode a second time. This is
     certain, not something left to check.
  3. **PASS** when the two captures, same tick, camera and manual clock, differ by at most 1 LSB per channel on every
     pixel. Record the max and mean difference and the count of differing pixels. Any pixel more than 1 LSB off is a
     FAIL, with no edge mask.
  4. `e2e/match.ts` `inspect()` uses `readFrame` to count changed pixels around bots. Re-run it after the change,
     because MSAA now reaches it. Its thresholds are not the oracle and are not edited to get green.

## Amendment, 2026-12-04: half-float canvas

The owner saw banding in dark gradients on bots in Modern on swamp, on macOS. Every dark value of the canvas in those
screenshots sat on an exact linear 8-bit step (sRGB 13, 22, 28, 34, 42, ... are linear 1, 2, 3, 4, 6, ... / 255),
while the DOM UI in the same screenshots kept full gradation. The scene and every pipeline target are already
half-float, so the steps come from the 8-bit canvas (`bgra8unorm`, the preferred format) on that display path. The
same settings on Linux/Vulkan show all 256 levels.

Decision: the canvas is `rgba16float` (`WebGPURenderer` `outputType: HalfFloatType`, `OUTPUT_SETTINGS.canvasType`
in `apps/game/src/engine/backends/output-settings.ts`, applied by `apps/game/src/engine/backends/webgpu-shell.ts`). three.js r187 configures a half-float canvas with the `extended` canvas tone
mapping (`WebGPUBackend.js` `get context`), which would show values above 1 brighter than white on HDR displays, and it
configures the canvas again after every resize. The canvas context's `configure` is therefore wrapped before three
uses it and always asks for `standard`: values still clamp at display white, as Decision 4 and "Values above 1 clamp
at the 8-bit encode" require. The encoded values are unchanged; only the canvas storage gains precision. Cost: one
half-float present instead of an 8-bit one.

## Amendment, 2026-12-06: 8-bit canvas fallback

Firefox refuses an `rgba16float` canvas: `GPUCanvasContext.configure` throws (Mozilla bug 1834395), so the game did
not start there. The half-float canvas only adds precision, so it is used where the browser accepts it and never
required. Before creating the renderer, `supportsHalfFloatCanvas` (`apps/game/src/engine/backends/webgpu-shell.ts`) configures a
scratch canvas as `rgba16float` on a scratch device, once per page. When that throws, `outputType` is left unset and
three.js uses the preferred 8-bit format, as before the 2026-12-04 amendment. The `standard` canvas tone mapping wrap
stays in both cases. The probe asks the browser instead of reading the user agent, so Firefox gains the half-float
canvas when it ships the format, and Safari gets whichever its version supports.
