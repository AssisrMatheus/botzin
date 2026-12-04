# The Modern frame

> **Status:** Partly built: the seams (T-451) and the frame backbone (T-453, "The frame backbone as built")

How one Modern frame is put together: the order of passes, the buffers they share, how each feature plugs into the
seams that already exist (ADR 0015, ADR 0018), and the GPU budget each tier has to hold. Feature pages describe one
feature each and refer back here for anything shared.

## Why the frame has this shape

The reference renderer ([`reference-frame.md`](reference-frame.md)) is a **forward renderer with a depth and normal
pre-pass**. Before the frame it updates its probe GI in compute. It then draws depth and normals, computes ambient
occlusion, adds its point lights into a screen-space light buffer, resolves the sun's shadows into a screen-space
mask, gathers the probe GI per pixel and builds a fog volume, and only then shades the scene once, forward, reading
all of those as screen textures. Post effects (bloom, tone curve, grading, FXAA, upscale) follow. It has no G-buffer
of material properties; the light buffer is its only deferred lighting step, and water is shaded deferred in its own
small G-buffer.

That is also the shape three.js r187 (the installed version; the pages were first written against r186) is built for:

- The AO and GI nodes are documented with a separate normal and depth pre-pass, and their result enters the scene
  pass's **lighting** through a context (`builtinAOContext`, `builtinGIContext`), where it scales only the indirect
  term (`three-gtao` `GTAONode.js:15-42`, `three-context` `ContextNode.js:252-312`). A multiply over the finished
  colour would darken direct sun light and the fog as well.
- Materials here are hand-painted diffuse textures with no roughness or metalness maps, so a material G-buffer would
  store constants. A forward pass also keeps the original's blending (premultiplied water, encoded-domain passes)
  untouched, which a deferred pass could not.
- WebGPU limits a pass to 32 bytes per pixel across its colour attachments (`maxColorAttachmentBytesPerSample`,
  `webgpu-spec`). Three half-float RGBA attachments already use 24.

So the Modern frame is: **shadow maps, pre-pass, screen-space inputs, one forward scene pass, resolve, post**.

## Pass order

```text
 at load only          static BVH (worker) · sky visibility · probe placement, distance tiles   compute; CPU build
 at load, and in chunks after each lighting change event (lighting-rebakes.md, ADR 0028):
                       sky tables + cube + unused PMREM · port sky cube + SH · cloud maps ·
                       static sun shadow · cached static shadow maps · probe GI bounces      compute; renders
 during a rebake's blend   display = mix( previous, target, t ) per blended resource            compute, small
 ───────────────────────────────────────────────────────────────────────────────────────────────
 per frame
  1  compute           rebake chunks within rebake.frameBudgetMs (only while one runs) · GPU particles   compute
                       weather maps: rain simulation (1D) · flash map (2D, while a flash is live)
  2  shadow maps       sun cascades (each on its own cadence) · point-light cubes   depth only
  3  compute           fog volume (high, ultra): inject layers + sun, integrate     compute, 3D then 2D
                       + lightning flashes in the integrate, outside the history
  4  pre-pass          depth + view normal                    (scale ≤ 1, no MSAA)  scene draw 1
     depth pyramid     min/max depth mips of the pre-pass                           compute, 2D
     light buffer      local lights as instanced rectangles, Lambert, additive      one instanced draw
                       + lightning strike rectangles on storm maps (2 reserved slots)
  5  screen-space      AO or SSGI · contact shadows           (scale ≤ 1)           full-screen quads
  6  reflection        planar water reflection (ultra only)   (scale ≤ 1)           scene draw 2 (reduced)
  7  scene pass        forward, opaque then transparent, HDR                        scene draw 3
                         lighting = sun × shadow × contact  +  light buffer
                                  + ambient × sky visibility × AO  +  bounce (GI)
                         fog     = the layer list: one volume lookup (high, ultra) or the per-fragment
                                   evaluator (low, medium), in the material
                         MRT     = output · emissive · velocity
                         weather maps: rain streaks with the transparents after the water; the lightning
                                   bolt, additive, after them
  7b water reflection screen-space march over the water area, sky or planar fallback full-screen quad
  8  light shafts      medium only: shadow-map march, blur, depth-aware add         full-screen quads
  9  resolve           T-456's one stage: TRAA/TAAU, or FSR 1 then FXAA/SMAA, then  full-screen quads
                       RCAS, to output size; then depth of field · motion blur (T-457) quads, half-size blurs
 10  bloom             on the emissive attachment                                   mip chain
 11  output            tone curve (exposure, saturation, curve) + sRGB encode        full-screen quad
 12  display           debug colour grade (3D LUT) · lens (T-457) · debug frame view full-screen quad
     canvas HUD        the overlay layers (radar, wind compass), after `display`     same quad
     HUD               DOM, above the canvas (ADR 0018 Decision 4): never in this pipeline
```

The load-time line runs once, behind the loading screen, for the sun of the simulation's sky state (the mission's
`Sun` by default); the library's PMREM runs with its cube but is not read (ADR 0025 R2). A sky-state change (a
developer's `SetSky` lever in a local debug match) re-runs it once into the same storage, in one frame or time-sliced
with one swap, never over time ([`time-of-day-weather.md`](time-of-day-weather.md), "3. The bakes, per match"). Per frame, the sky costs
only its stars' update. A step whose feature is off is not in the graph at all (ADR 0015 Decision 3). With every Modern feature off the
frame is step 7, 11 and nothing else, which is the Classic frame.

### Where each step comes from

| Step             | Reference frame does                                                                                                              | three.js r186 piece                                            | Feature page                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------- |
| 1 probe GI       | Probes baked against the static BVH at load and per lighting change (ADR 0027, 0028); per frame only the gather in the scene pass | TSL compute with `three-mesh-bvh/webgpu`                       | [`global-illumination.md`](global-illumination.md) |
| light buffer     | Point lights as screen rectangles, additive, before the forward pass                                                              | an instanced `NodeMaterial` draw                               | [`lighting-shadows.md`](lighting-shadows.md)       |
| 2 shadow maps    | Four cascades in one depth array                                                                                                  | `CSMShadowNode` or `SunLight` (`three-csm`, `three-sun-light`) | [`lighting-shadows.md`](lighting-shadows.md)       |
| 3 fog volume     | All fog and shafts: 320x144x192 cubic-sliced volume over 5 km, 4 dispatches, full-screen apply                                    | `Storage3DTexture` + TSL compute; no ready node                | [`volumetrics.md`](volumetrics.md)                 |
| 4 pre-pass       | Depth + normals, 316 draws, before anything else                                                                                  | `pass()` with `setMRT( mrt( { output: normalView } ) )`        | this page                                          |
| 5 AO             | Deinterleaved half-resolution AO with edge-aware blur                                                                             | `ssao()`, `ao()`, `ssgi()`                                     | [`ambient-occlusion.md`](ambient-occlusion.md)     |
| 6, 7b reflection | Screen-space rays over a min/max depth pyramid, sky-cube fallback; no planar pass                                                 | a TSL march; `reflector()` on `ultra`                          | [`reflections.md`](reflections.md)                 |
| 7 scene pass     | One forward pass, half-float colour                                                                                               | `pass()` + `contextNode`                                       | every page                                         |
| 8 light shafts   | None separate: shafts come from the volume; a radial-blur mask is built and unused                                                | `godrays()` + `bilateralBlur()` + `depthAwareBlend()`          | [`volumetrics.md`](volumetrics.md)                 |
| 9 resolve        | Spatial upscale and sharpen; no temporal accumulation                                                                             | `traa()`, `taau()`, `fsr1()`                                   | [`temporal-aa.md`](temporal-aa.md)                 |
| 10 bloom         | Six-level down and up chain in a packed float format                                                                              | `bloom()` (built, T-132)                                       | (built)                                            |
| 11 output        | One tone-curve pass                                                                                                               | `renderOutput()` after the ADR 0051 curve                      | [`lens-effects.md`](lens-effects.md)               |
| 9, 12 lens       | None (no depth of field, motion blur or lens effects in the captures)                                                             | `dof()`, `gaussianBlur()`, own TSL stages                      | [`lens-effects.md`](lens-effects.md)               |

## Buffers

All sizes are fractions of the **render size**, which is the output size times the render scale
([`dynamic-resolution.md`](dynamic-resolution.md)).

| Buffer             | Format                                  | Size                    | Written by | Read by                                             | Exists when                    |
| ------------------ | --------------------------------------- | ----------------------- | ---------- | --------------------------------------------------- | ------------------------------ |
| Pre-pass normal    | RGBA half-float (the pass's own colour) | pre-pass scale          | step 4     | AO, SSGI                                            | AO, SSGI or contact shadows on |
| Pre-pass depth     | depth                                   | pre-pass scale          | step 4     | AO, SSGI, contact shadows, light shafts, reflection | same                           |
| Depth pyramid      | RG 32-bit float, mip chain (min, max)   | pre-pass scale, halving | step 4     | water reflection (`screen-hiz`), later AO           | `high`, `ultra`                |
| AO                 | R8                                      | AO scale                | step 5     | scene pass lighting                                 | AO on                          |
| GI                 | RG11B10 float                           | render size             | step 5     | scene pass lighting                                 | SSGI on                        |
| Contact shadow     | R8                                      | its scale               | step 5     | sun light in the scene pass                         | contact shadows on             |
| Sun cascades       | depth, N layers or N maps               | `mapSize` each          | step 2     | scene pass, fog volume, light shafts                | shadows on                     |
| Fog volume         | RGBA half-float, 3D                     | grid (not the screen)   | step 3     | every material's fog, in the scene pass             | volumetric fog on              |
| Fog volume history | RGBA half-float, 3D                     | grid                    | step 3     | step 3, next frame                                  | volumetric fog on              |
| Reflection         | RGBA half-float                         | reflection scale        | step 6     | water material                                      | planar reflection on           |
| Scene colour       | RGBA half-float                         | render size             | step 7     | resolve, bloom, SSGI (next frame)                   | always                         |
| Emissive           | RGBA half-float                         | render size             | step 7     | bloom                                               | bloom on (built)               |
| Velocity           | RGBA half-float (see note)              | render size             | step 7     | resolve                                             | temporal AA or upscale on      |
| Scene depth        | depth                                   | render size             | step 7     | resolve                                             | always                         |
| Resolve history    | RGBA half-float + depth                 | output size             | step 9     | step 9, next frame                                  | temporal AA or upscale on      |

Notes:

- **Attachment bytes.** The scene pass has at most three half-float RGBA attachments (24 of the 32 bytes allowed).
  A new MRT attachment is a clone of the output texture and so inherits half-float RGBA (`three-pass`
  `PassNode.js:631-650`, r187). Narrower types (two-channel velocity) are possible per attachment in principle; no shipped
  three.js file does it on a `PassNode`, so it is a `HYPOTHESIS` and an optimisation, not a requirement
  ([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md), 12.3).
- **Scene colour of the last frame** costs nothing extra: `scenePass.getPreviousTextureNode( 'output' )` swaps two
  textures each frame instead of copying (`three-pass` `PassNode.js:664-700`, swapped in `updateBefore` at `:906`,
  r187). SSGI and screen-space water
  reflection read it.
- **The pre-pass has no MSAA and may be smaller than the scene pass.** Post effects read the pre-pass depth, never
  the scene pass's depth, on tiers where the scene pass is multisampled. A multisampled depth attachment cannot be
  read as a plain texture; the TRAA failure with MSAA on is the same problem (`three-issue-33314`).
  `HYPOTHESIS` until the first task that adds a pre-pass checks it.

## The pre-pass

One extra traversal of the scene that writes depth and view-space normals with every object's **own material**, so
alpha-tested foliage and skinned bots match the scene pass exactly. `pass.transparent = false` keeps the transparent
list out (`three-pass` `PassNode.js:305`, applied at `:922`, r187). The MRT names `normalView` as `output`, mirrored
across the view plane when it faces away (`n - 2 min(dot(n, v), 0) v`, normalised, `v` = `positionViewDirection`; T-517 Part F: crossed-card foliage
such as `tree.glb` interpolates opposing vertex normals across quad diagonals, which otherwise drives r187's GTAO
horizon clamp to 0 and blacks out foliage corners), which is the wiring the AO
node documents (`three-gtao` `GTAONode.js:15-42`). Whether the material's lighting is still compiled into the
pre-pass shaders and merely unused is not established (`HYPOTHESIS`). If it is, the pre-pass gets an empty light
set through `pass.lighting` (`three-pass` `PassNode.js:315`, applied at `:925-927`, r187), so no shadow map is sampled
twice. T-453 built the pre-pass without it; the question stays open for the shadows phase (T-454), which is the first to
put a shadow map in a material.

It exists only when something reads it. Its consumers, by tier, are in [`quality-tiers.md`](quality-tiers.md).

**Cost.** A second submission of the opaque draw list. In the reference it is 0.5 ms for 316 draws and 420 000
triangles at 2720x1288 (`cap-*`, frame3532 pass 7). The MVP map has about 34 static shapes, the terrain and a few
bots, so the GPU side is small. The CPU side is the risk: `WebGPURenderer` pays per draw call (`three-issue-30560`),
which is one more reason static props are instanced or batched (`best-practices/threejs.md`, "Draw calls,
instancing and animation").

**Rejected alternatives.**

| Option                                                                          | Why not                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No pre-pass: add `normal` to the scene pass MRT and apply AO as a post multiply | AO then darkens direct light, emissive surfaces and fog, and on hand-painted textures that already contain shading it reads as dirt. This is the SSAO JSDoc path (`three-ssao` `SSAONode.js:17-27`) |
| No pre-pass: feed last frame's depth and normals to AO                          | One frame of lag on every moving edge, with no reprojection in the AO nodes to hide it                                                                                                              |
| Pre-pass with `scene.overrideMaterial`                                          | Loses each material's alpha test and vertex animation, so cut-out foliage would occlude as solid quads                                                                                              |
| Full deferred shading                                                           | See "Why the frame has this shape"                                                                                                                                                                  |

**Later optimisation, not part of the first task:** let the scene pass reuse the pre-pass depth with an equal-depth
test and no depth write, as the reference does, to remove overdraw. It needs the two passes to share one depth
texture and every material to change its depth function, so it is measured before it is attempted.

## How features plug in

ADR 0018 Decision 2 gives every feature one interface (`apps/game/src/render-kit/stack/features/feature.ts`) and one
seam. The Modern frame needs three things from that contract; ADR 0050 Decision 4 records the two amendments, built in
T-451.

The match prepares the additive composite and liquid filter before shader warm-up. Gameplay changes their uniforms.
The debug pipeline description reports `graphRevision` and `lastRebuildAt` (milliseconds on the page clock).
Compare the revision at readiness with the revision after play to count output-graph rebuilds.

1. **Stages after the scene pass** (exists): a feature returns a stage `{ id, slot, build( previous ) }`. Light
   shafts, the resolve, bloom and sharpening are stages.
2. **Inputs before the scene pass** (built, T-451): AO, GI, contact shadows and the fog volume are not
   transformations of the scene colour. They are inputs the scene pass's materials read. A feature with seam
   `lighting` returns a **context contribution** (`LightingFeatureInstance`) instead of a stage: the context hooks
   three.js r187 calls while it builds a material (`getAO`, `NodeMaterial.js:1066`; `getGI`, `:1034`; `getShadow`,
   `AnalyticLightNode.js:233`) or named values. The pipeline (`pipeline.addLighting` / `removeLighting`) merges the
   contributions into `scenePass.contextNode` (`PassNode.js:354`, merged with the renderer's at `:970-984`) in the
   fixed order `shadow`, `ao`, `gi`, `volume` (`lighting-contributions.ts`); `getAO` and `getGI` chain in that order,
   any other key has one owner. With no contribution the pass keeps no context node, the Classic frame. There is no
   `lighting` slot: this replaces ADR 0018 Decision 2.3.
3. **A `resolve` slot** (built, T-451) between `godrays` and `bloom`, in linear HDR, for the temporal resolve and the
   FSR 1 upscale. Bloom and the tone curve must see the anti-aliased, upscaled image ("temporal AA is a firewall",
   `karis-2014-taa`). The slot list is `scene`, `volumetrics`, `godrays`, `resolve`, `bloom`, `output`, `display`
   (`pipeline-stages.ts` `STAGE_SLOTS`).

| Feature                 | Seam         | Contributes                                                         | `apply` when a value changes                                                |
| ----------------------- | ------------ | ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Pre-pass                | `scene-pass` | The pre-pass node; owned by the scene-pass feature                  | `rebuild` (on or off, scale)                                                |
| Sun shadows             | `lighting`   | `light.shadow.shadowNode`, map size, cadence                        | `rebuild` for cascade count, map size, filter; `live` for bias and distance |
| Local lights            | `lighting`   | `renderer.lighting`                                                 | `rebuild` (cluster grid); `live` for the light cap                          |
| Contact shadows         | `lighting`   | Context: one light's shadow multiplied by the node                  | `rebuild` on or off; `live` for uniforms                                    |
| AO                      | `lighting`   | Context: AO                                                         | `rebuild` for kind, scale and sample count; `live` for radius and intensity |
| GI                      | `lighting`   | Context: AO + GI; ambient textures                                  | `rebuild` for kind; `live` for intensities                                  |
| Water reflection        | `scene-pass` | A texture node for the water material                               | `rebuild` for kind and scale                                                |
| Fog (layer list)        | `fog`        | The `FogModel` (ADR 0015 Decision 6) and its per-fragment evaluator | `live`                                                                      |
| Fog volume              | `fog`        | A second evaluator of the same `FogModel`, plus compute nodes       | `rebuild` for grid size; `live` for densities                               |
| Light shafts (`medium`) | `stage`      | Stage in `godrays`                                                  | `rebuild` for scale; `live` for steps and density                           |
| Anti-aliasing / upscale | `stage`      | Stage in `resolve` or `display`; scene-pass samples and scale       | `rebuild`                                                                   |
| Dynamic resolution      | `scene-pass` | A controller that sets the scene-pass scale                         | `live` for its bounds                                                       |

`live` and `rebuild` are ADR 0018 Decision 1.4's classes. Several three.js nodes bake a value into the shader at
build time, so changing it is a `rebuild` even though it looks like a number: `GTAONode.samples`, every `TRAANode`
tunable, the `BilateralBlurNode` sigmas ([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md),
sections 1 and 4). Each feature page lists which of its values are which.

## The frame backbone as built

Built by T-453. Every piece below exists only while a resolved setting consumes it, and all-classic builds none of
them: the Classic description, the Classic light set and every Classic shader key stay as they were. The resolver's
parameters say which pieces a mix needs (`frame-setup.ts` `frameSetupOf`, over `lighting.model` and the derived
`prePass.scale`, `depthPyramid` and `scenePass.velocity` of [`quality-tiers.md`](quality-tiers.md)); the graphics
controller passes that setup to `pipeline.setFrame` in the same transaction as the features.

| Piece                    | Built when (resolved)                                               | What it is                                                                                                     |
| ------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Real-time lighting model | `lighting.model` `realtime` (Shadow quality above `classic`)        | every lit material uses three.js's lights with a Lambert model; the baked terms are off                        |
| Pre-pass                 | `prePass.scale` not `null` (AO, contact shadows, light buffer, SSR) | `pass()` named `pre-pass`: own materials, opaque only, no MSAA, MRT `output: normalView`, the resolver's scale |
| Depth pyramid            | `depthPyramid` (Reflection quality `high`, `ultra`)                 | one `rg32float` storage texture with a full mip chain, built by one compute dispatch per level                 |
| MRT `velocity`           | `scenePass.velocity` (temporal AA, or motion blur above 0)          | a third attachment of the scene pass (`velocity`, r187 `VelocityNode`)                                         |

**Frame inputs.** The pipeline writes each built piece's texture node into one typed registry,
`pipeline.frameInputs` (`frame-setup.ts` `createFrameInputs`): `prePassDepth`, `prePassNormal`, `depthPyramid`,
`velocity`, `emissive`. A feature reads its input by name in its `create` (`require(name)` is an error naming what
builds it), so a later phase never rebuilds this wiring. A dropped piece leaves the registry and the graph at once and
is disposed after the next frame has drawn without it, its render objects released (`render-objects.ts`, ADR 0018
Decision 5).

**The scene pass.** It is the HDR half-float pass it was (r187 `PassNode` default type), now named `scene` for the
Inspector, with one MRT node per attachment set (`output` alone, `+ emissive`, `+ velocity`, both), each made once and
kept, so a switch never leaves a render context behind. The output transform is `renderOutput` with the identity
operator; a real-time frame runs the ADR 0051 curve before it (T-457, [`lens-effects.md`](lens-effects.md)).

**Order inside a slot and the canvas HUD (T-457).** A stage may carry an `order` (default 0; `pipeline-stages.ts`):
inside a slot stages run by order, then by insertion, so the resolve (0), depth of field (1) and motion blur (2) share
`resolve`, and the lens (10) and the debug frame view (20) come after anything else in `display`. The merged order
(T-454 to T-457): `scene` (shadows, fog and the lighting context inside it) → `resolve`: T-456's resolve stage (TRAA or
TAAU; or FSR 1, FXAA or SMAA; then RCAS, all in linear HDR) → depth of field → motion blur → `bloom` → `output`
(the ADR 0051 curve, then the sRGB encode) → `display`: the debug grade → the lens → the debug frame view → the canvas
HUD overlay layers → the canvas. The spatial AA stays in `resolve`, before bloom, as T-456 built it, so the HUD is
never anti-aliased, graded or lensed. The overlay layers
of the canvas HUD are composited over the result of the last slot, no longer inside the `output` stage, so a `display`
effect never bends the HUD; with no `display` stage the graph is the one it was.

**The pre-pass and the pyramid run only while read.** three.js renders a pass node from the graph that holds it, so the
pre-pass draws when a reader of its textures is in the frame's graph, and the pyramid node runs its kernels in its
`updateBefore` (after drawing the pre-pass through the frame's `updateBeforeNode`, once per frame) when a reader of its
texture is. A setting whose feature is not built yet (AO, reflections) therefore creates the pieces but draws nothing;
the `frame.view` lever below is a reader. The pyramid's level 0 copies the pre-pass depth into (min, max); each next
level takes the min and max of a 3x3 block of the last, clamped at the edge, so odd sizes fold in conservatively. The
format is `rg32float`, not RG half-float: WebGPU has no `rg16float` storage format, and half precision flattens a
perspective depth far away. Levels read the previous level through a read-only storage binding of that one mip
(r187 `VXGIVolume.js` `MipStorageTexture3DNode` is the same fix in 3D); the reader samples it with `load(...).level()`.
The chain stops at the last level whose larger side is at least 8 (`pyramid-size.ts` `builtPyramidLevels`, T-450 wave-B
fix): the smaller levels are a few texels a cell of which spans most of the screen, and each level is one dispatch. The
texture still allocates the full mip chain; the pyramid march starts at the coarsest built level. Measured at the
validator's wave-B-max mix with Reflection quality `high` (2560x1440, 300 frames, p50): before, levels 0 to 11 summed
0.287 ms (metalworld_2) and 0.282 ms (swamp), levels 9 to 11 0.018 ms of it; the 0.24 to 0.85 ms the validator read on
level 11 (tree `e9f5070`) no longer shows on `2a2f85e` (0.006 ms), where the nested scene-pass draws had moved to the
top level. After: levels 0 to 8, 0.268 ms on both (`work/t-450/fix-a/pyrmax-before`, `pyrmax-after`): 0.014 to
0.019 ms and three dispatches less.

**The real-time lighting model.** `lighting.setModel('realtime')` (`scene-lighting.ts`) switches every material kind
that the original lights:

| Material                                                     | Baked (Classic)                                  | Real-time                                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Terrain                                                      | the baked lightmap material                      | the lit material the terrain already had for shadows (`dynamic`), the lightmap off          |
| Static shapes, scene objects, interiors without an atlas     | `shapeColor()`: the original's vertex light      | three.js lights with `RealtimeLambertModel` (`realtime-lambert.ts`)                         |
| Bots, mounted images, items, projectiles, debris (`dynamic`) | `dynamicShapeColor()`: the lumel under the shape | the same Lambert                                                                            |
| Interiors with an atlas                                      | base x lightmap in the encoded domain            | the decoded base texture as albedo of the same Lambert; projected shadow and haze unchanged |
| Particles, water, foliage, sky, decals                       | unlit                                            | unchanged: unlit (their pages give them no sun term)                                        |

The Lambert is three.js's `PhongLightingModel` without specular, its direct term masked by the DTS zero-normal mask
(`dts-diffuse.ts`, T-301). The sun is the scene's one `DirectionalLight`, the mission's `Sun` moved by the `sky`
levers (`setSunLight`); the ambient is a `HemisphereLight` whose sky colour is the mission's `Sun.ambient` and whose
ground colour is `sky.groundShare` of it (0.5, a `HYPOTHESIS` look value), the simplest ambient that keeps the shade
from going black until GI quality builds the sky ambient ([`global-illumination.md`](global-illumination.md), "1. Sky
ambient"). Both light at intensity pi, because three.js divides diffuse by pi (`BRDF_Lambert`). The Classic
`AmbientLight` stays in the scene at intensity 0 so the Classic light set comes back in its order. A model change sets
`needsUpdate` on the materials registered with `trackModelMaterial` (no scene walk), whose program cache key gains
`:realtime`, so the two models never share a program. The `lighting` context seam (`lighting-contributions.ts`) is
merged into the scene pass as before; nothing contributes yet. No shadow, AO, fog or GI changes here.

**Debug views (`frame.view`, `frame.viewLevel`).** In development and debug builds a `display`-slot stage draws one
input over the frame: the pre-pass `normal`, its linear `depth`, a `pyramid` level (1 - depth stretched, nearest red,
farthest green) or the `velocity`. A view whose input is not built is refused; it is also what makes an unread pre-pass
or pyramid draw, so their Inspector rows can be timed before their consumers exist. The HDR views of T-463 (`emissive`,
`localLights`, `particleEmissive`) show their input divided by `frame.viewStretch` (20; a check reading a faint output,
such as `modern-match.ts`'s projectile emissive check, sets 1).

The resolve and the render scale (T-456) apply through `pipeline.setResolve`, from the same settings transaction:
the scene pass's sample count in place, the `resolve` stage, and the render scale of the scene pass, the additive pass,
the pre-pass and the resolve's scaled targets ([`temporal-aa.md`](temporal-aa.md#as-built-t-456),
[`dynamic-resolution.md`](dynamic-resolution.md#as-built-t-456)).

## A sketch of the whole graph

The sketch shows the wiring only; each feature page has its own. It is written against the installed r186 API and
has not been run. Names such as `createSunShadows` are this spec's, described on their pages.

```ts
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import {
  builtinAOContext,
  emissive,
  mrt,
  normalView,
  output,
  pass,
  renderOutput,
  screenUV,
  velocity
} from 'three/tsl';
import { NoToneMapping, SRGBColorSpace } from 'three/webgpu';

// Step 4. Depth and view normals with each object's own material; opaque list only.
const prePass = pass(scene, camera, { samples: 0 });
prePass.name = 'pre-pass'; // the Inspector's Performance tab labels the row with this
prePass.transparent = false;
prePass.setMRT(mrt({ output: normalView }));
prePass.setResolutionScale(tier.prePassScale);

const prePassNormal = prePass.getTextureNode('output');
const prePassDepth = prePass.getTextureNode('depth');

// Step 5. AO from the pre-pass. Temporal filtering only when the resolve below is temporal.
const aoNode = ao(prePassDepth, prePassNormal, camera);
aoNode.resolutionScale = tier.ao.scale;
aoNode.useTemporalFiltering = tier.aa.kind === 'traa';

// Step 7. The forward pass. No MSAA when the resolve is temporal (TRAANode.js:18).
const scenePass = pass(scene, camera, {
  samples: tier.aa.kind === 'msaa' ? 4 : 0
});
scenePass.name = 'scene';
scenePass.setMRT(mrt({ emissive, output, velocity }));
// AO scales the indirect term inside the lighting model; transparent materials are skipped by three.
scenePass.contextNode = builtinAOContext(
  aoNode.getTextureNode().sample(screenUV).r
);

const sceneColor = scenePass.getTextureNode('output');
const sceneDepth = scenePass.getTextureNode('depth');
const sceneVelocity = scenePass.getTextureNode('velocity');

// Step 9. Resolve in linear HDR, before bloom.
const resolved = traa(sceneColor, sceneDepth, sceneVelocity, camera);

// Steps 10 and 11. Bloom on the emissive attachment, then the explicit output transform (ADR 0015 Decision 4).
const withBloom = resolved.add(
  bloom(scenePass.getTextureNode('emissive'), 1, 0.5, 0)
);

pipeline.outputColorTransform = false;
pipeline.outputNode = renderOutput(withBloom, NoToneMapping, SRGBColorSpace);
pipeline.needsUpdate = true;
```

A walkthrough of this API surface (`pass`, `getTextureNode`, `setMRT`, an output node, and the fact that a named
attachment such as `emissive` exists only after `setMRT` declares it) is in `heckel-tsl-2025`; the installed r186
source remains the authority.

In the port this is not one function. Each block is one feature module's `create`, the match pipeline orders the
stages (`pipeline-stages.ts`), and a preset switch disposes what it replaces (ADR 0018 Decision 5).

## GPU budget

**What the reference spends** (`cap-*`, frame3532, RTX 3070, 2720x1288, 3.5 million pixels; RenderDoc's per-event GPU
time on replay, so indicative): 10.5 ms for the whole frame. By feature, see
[`reference-frame.md`](reference-frame.md), "Cost by feature". Probe GI (2.9 ms here, up to 5.6 ms in the town) and
the fog volume (1.6 ms) are the two large items; every screen-space effect is under about 1 ms.

**What the port may spend** is a proposal. It is stated the way ADR 0012 states the MVP budget, as GPU time on the
reference host (RTX 3070 at reference clocks) at 1920x1080 output, so `test:perf` can gate on it.

| Every setting at | Meant for (planning class, not a measured device) | Whole frame, host GPU ms (proposal) | Of which Modern features |
| ---------------- | ------------------------------------------------- | ----------------------------------- | ------------------------ |
| `low`            | Old integrated GPUs (phones default to Classic)   | 0.45, the ADR 0012 MVP budget       | about 0.15               |
| `medium`         | Current integrated GPUs, entry laptops            | 1.8                                 | about 1.3                |
| `high`           | Mid-range discrete GPUs                           | 5                                   | about 4.2                |
| `ultra`          | High-end discrete GPUs                            | 10                                  | about 9                  |

- Only the `low` row rests on a cited ratio (ADR 0012: the reference phone is 21.5 times slower than the host, so
  10 ms on the phone is 0.45 ms on the host). The other rows assume device classes about 6, 2 and 1 times slower
  than the host (with `high` and `ultra` at 5 and 10 ms of host time, in line with the reference's own 10.5 to 14 ms
  at a larger resolution). Those ratios have no cited benchmark yet (`HYPOTHESIS`); the task that first measures a class
  replaces them. Settings are per feature ([`quality-tiers.md`](quality-tiers.md)), so these rows are the budgets of
  the "apply to all" levels and of the first-run choice, not limits on a player's mix.
- `low` holds the MVP budget by rendering below output size ([`dynamic-resolution.md`](dynamic-resolution.md)), not
  by assuming its effects are free.
- Each feature page gives its share per level of its own setting. Weather costs only on maps with weather (estimates,
  host GPU, 1080p): rain on iceland 0.02, 0.08, 0.2 and 0.35 ms from `low` to `ultra`, wet ground and puddles 0.01
  to 0.03 ms, and a live flash on swamp and deadcolony 0, 0.04, 0.06 and 0.08 ms; the load-time bakes add about 2 to
  3 ms of GPU once, behind the loading screen ([`time-of-day-weather.md`](time-of-day-weather.md), "8. Costs"). A feature's cost is recorded in `test:perf` as on
  minus off, per level
  (ADR 0018 Decision 6). Classic's numbers must not move when a Modern feature is added.

### The all-max rule (owner, 2026-11-20; was the all-on rule of 2026-11-17)

**Every setting at its highest level, together, holds about 70 to 80 fps at 2560x1440 output on the host (RTX 3070),
with Shadow quality allowed at `medium` or `high` for this check** (owner, 2026-11-20; T-450, "Scope rules"; ADR 0050
Decision 6). That is 12.5 to 14.3 ms per frame for the GPU, the CPU and the browser's compositor, and it replaces the
60 fps (16.7 ms) number of the rule below, whose reasoning otherwise stands. Restated: the all-max frame is budgeted at
1440p at **8.5 ms of GPU** (proposal, leaving about 4 to 5 ms), about 4.8 ms at 1080p for a cost that is all per
pixel; the `modern-all-max` check below holds the 95th-percentile frame at or under 14.3 ms with Automatic render scale
at or above the 0.77 step. T-466 measures it and restates the `ultra` row.

The earlier rule, kept for its reasoning:

Every setting at its highest level, together, holds a reasonably stable 60 fps **on the host (RTX 3070) at
2560x1440 output** (owner, 2026-11-17): 16.7 ms per frame for the GPU, the CPU and the browser's compositor.

What that means for the table above, whose rows are stated at 1920x1080 for `test:perf` (ADR 0012's convention):

- 2560x1440 is 3.69 million pixels, 1.78 times 1920x1080, and close to the 3.5 million the reference renders in
  10.5 to 14 ms on the same GPU ([`reference-frame.md`](reference-frame.md)). The reference is therefore the proof
  that this look fits this budget at this size.
- Most Modern cost follows the pixel count. A frame that takes the whole `ultra` row (10 ms) at 1080p would take up
  to about 17.8 ms at 1440p and miss. So the `ultra` row is no longer only guidance, and it is not enough by itself:
  the all-on frame is budgeted **at 1440p**, at 10 ms of GPU (proposal, leaving 6.7 ms), which for a cost that is
  all per pixel is about 5.6 ms at 1080p. The task that first measures the all-on frame restates the `ultra` row.
- Render scale Automatic at its 0.77 step renders 1971x1109 at this output, about the pixel count of 1080p. That is
  the valve's reach: the 1080p rows are what the frame costs when the valve is at that step.

- **A top level that does not fit is made cheaper, not excused.** In order: fewer samples or steps, a reduced
  internal resolution with a depth-aware upsample ([`raymarching.md`](raymarching.md)), work amortised over frames
  (a bake, a history), a screen-space form in place of a traced one. Only then is the feature's top level lowered.
- **Every cost is a setting.** A feature exposes each value that costs time as a parameter of its setting
  ([`quality-tiers.md`](quality-tiers.md)) and as a lever in debug builds (INV-LEVERS-001), held in a `uniform()`
  where the node allows, so a change is a value write and never a new pipeline.
- **Dynamic resolution is the safety valve, not the plan.** Render scale Automatic may step down to hold the rate
  ([`dynamic-resolution.md`](dynamic-resolution.md)); the budget is still stated at a fixed 100% scale, so the valve
  absorbs spikes and slower machines instead of hiding a feature that is too expensive.
- **Check (proposal, numbers restated above).** A `test:perf` scenario `modern-all-max`: every setting at its highest level on world_1 at
  2560x1440 output on the host. At a fixed 100% render scale the frame's GPU time is at most 10 ms; with Automatic
  the controller stays at or above the 0.77 step and the 95th-percentile frame time is at most 16.7 ms.
- **Not an invariant yet.** The owner keeps this and the screen-space rule as rules of these pages until the Modern
  preset is implemented (2026-11-17); they are proposed to `docs/invariants/` then.

## Measuring

- Every pass, quad and compute node gets a name (`pass.name`, `ComputeNode.setName()`); those names are the rows of
  the Inspector's Performance tab and the keys of `test:perf` (`three-inspector-renderer`
  `RendererInspector.js:26-66`).
- GPU time is one timestamp pair per render pass and per `renderer.compute()` call, in milliseconds
  (`three-webgpu-backend` `WebGPUBackend.js:943, 1866, 2585-2606`). A feature that wants its compute steps timed
  separately issues separate `renderer.compute()` calls; one that wants them cheap passes an array to one call.
- A feature's tunable values are levers (INV-LEVERS-001, ADR 0019): tier values are swept through
  `window.botzin.levers` in a debug build, read in the Inspector, then written back into the tier file.

## Oracles every feature task carries

Taken from ADR 0018 Decisions 3, 5 and 6, so a feature page lists only what it adds:

1. The feature contract test: create, `describe()`, three on and off cycles, `dispose()`; owned resources return to
   zero and `renderer.info.memory` returns to its value before the feature existed.
2. Classic to Modern to Classic, three times: every Classic record of `window.botzin.resources()` equals the first.
3. The Classic readback is within 1 LSB before and after the task (`apps/game/e2e/readback.ts compare`).
4. `test:perf` records the feature's on-minus-off GPU time per tier at the ADR 0012 reference clocks, and the tier's
   total is at or under its budget above.
5. A frame check the feature page defines: a numeric property of a rendered frame that is true only when the feature
   works (for example, mean luminance inside a known shadow against outside it). Frames are inspected by eye once
   before a tolerance is accepted (owner rule on re-blessed frames).

## Covers

- `apps/game/src/render-kit/stack/frame-setup.ts` which backbone pieces a resolved mix builds, and the frame inputs
- `apps/game/src/render-kit/stack/pipeline.ts` `setFrame`, `frameInputs`, `setFrameView`, the overlay layers after `display`
- `apps/game/src/render-kit/stack/features/pre-pass.ts` the pre-pass
- `apps/game/src/render-kit/stack/features/depth-pyramid.ts` the min/max depth pyramid
- `apps/game/src/render-kit/stack/features/pyramid-size.ts` how far its chain goes
- `apps/game/src/render-kit/stack/features/frame-view.ts` the debug views of the frame inputs
- `apps/game/src/render-kit/stack/features/render-objects.ts` releasing a dropped MRT context's render objects
- `apps/game/src/render-kit/stack/features/scene-pass.ts` the scene pass's attachment sets
- `apps/game/src/render-kit/stack/realtime-lambert.ts` the real-time lighting model
- `apps/game/src/render-kit/stack/pipeline-stages.ts` the slots, `resolve` among them, and the order inside a slot
- `apps/game/src/render-kit/stack/lighting-contributions.ts` the `lighting` seam's contribution list and merge order
- `apps/game/src/render-kit/stack/features/feature.ts` the feature contract and `LightingFeatureInstance`
