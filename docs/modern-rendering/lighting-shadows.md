# Real-time lighting and shadows

> **Status:** Partly built: the sun's cascaded shadows, their filters and contact shadows (T-454, "Sun shadows as
> built"). The static sun shadow is T-458; local lights are T-463.

The sun as a real-time shadow-casting light, short-lived local lights for shots and explosions, and the shadow
techniques for each: cascaded shadow maps, filtering, static sun shadow (the former terrain horizon shadow), screen-space contact shadows.
Rasterised only; no ray tracing. Ambient and bounced light are on
[`global-illumination.md`](global-illumination.md). Tier values are in [`quality-tiers.md`](quality-tiers.md).

## Reasoning

**What changes from Classic.** Classic lights the terrain with the original's baked lightmap and shapes from the
lumel under them, with shadows off (ADR 0018 Decision 2.2, `research/world-lighting.md`). Modern sets
`lighting.model: "realtime"`: the same one sun (ADR 0015 Decision 5: one `DirectionalLight`, from the simulation's sky
state, `MatchState.sky`, absent by default: the mission's own `Sun`) casts shadows, and the baked term is switched off
through the same lighting object so no pixel is darkened twice. The model without shadows is built (T-453,
[`frame.md`](frame.md#the-frame-backbone-as-built), "The real-time lighting model"): `lighting.setModel` swaps every
lit material kind to three.js's lights with a Lambert model and turns the baked term off; the shadows phase adds the
shadow maps to the same light. The light's colour is anchored to the mission: the
mission's `Sun.color` at the mission's sun, as Classic, and `missionSunColour x T( 0, mu ) / T( 0, mu0 )` for a sun
moved by a sky-state change, or a stylised moonlight below -6 degrees. No light of the sky library enters the scene
(its sun, moon and ambient helpers each add one, and a changed light set rebuilds materials; ADR 0025 R5)
([`time-of-day-weather.md`](time-of-day-weather.md), "1.2 Night and the moon" and "1.3 Sun colour per altitude, anchored to the mission's
sun"). The simulation holds the sun's place but no rule reads it, and nothing here feeds the simulation.

**What the reference does** (`cap-*`; [`research/capture-lighting-shadows-ao.md`](research/capture-lighting-shadows-ao.md),
sections 4 to 6):

- **Two sun shadow systems, multiplied.** Three cascades plus one special slot in a 1536x1536 depth array, split at
  20, 60 and 180 m (texels of about 3, 10 and 29 cm), chosen by view depth, blended over the last 5% of each split,
  faded at the edges, filtered with 5 hardware-compare taps with no rotation, biased by a normal offset that grows
  with depth and with grazing light. They are re-rendered every frame (0.1 to 0.4 ms). Under them, a **cached
  virtual shadow map**: 9 clipmap levels of 64-texel pages in a 4096x4096 atlas, re-rendered only where pages are
  invalid (0.025 ms in the one frame that updated any), which carries the long-range shadow.
- **A full-screen shadow mask.** One pass (0.27 to 0.29 ms) reads the pre-pass depth and normals, evaluates both
  systems, and writes sun visibility, AO and a per-surface weight to a screen texture; the forward shaders read one
  texel instead of sampling shadow maps.
- **Local lights as a light buffer.** Each point light is a screen rectangle drawn additively into a half-float
  light buffer before the forward pass: Lambert from the pre-pass normal times a `(1 - t)^2` window between an inner
  and outer radius. Diffuse only, no specular, no shadows, 28 to 68 lights for 0.02 to 0.16 ms. The forward shaders
  add `albedo x lightBuffer`. A 17x8x24 light cluster grid exists too, but only the fog volume and the transparents
  read it.
- **Materials are diffuse.** Sun times shadow mask times N.L, plus albedo times (light buffer plus probe GI); only
  terrain has a sun specular (Blinn-Phong). No microfacet BRDF anywhere in the opaque pass.

**What is particular to this game**, and what the design takes from it:

1. **The sun changes only on events.** It comes from the simulation's sky state, the mission's `Sun` by default
   ([`time-of-day-weather.md`](time-of-day-weather.md), "1.1 The sky state: in the simulation, the original's look
   by default"), and changes only through discrete events (a gameplay event, a developer's `SetSky`), any number per
   match, never on a clock (owner, 2026-11-14; ADR 0028). So anything that depends only on the sun and on static
   geometry is baked: at load, then once per change, spread over frames and blended in
   ([`lighting-rebakes.md`](lighting-rebakes.md)). Terrain self-shadowing in particular.
2. **The geometry never changes** (T-143, [`../research/terrain-damage.md`](../research/terrain-damage.md)): no
   explosion deforms the terrain or touches a static. Whether a ground point is shadowed **by static geometry**
   (terrain, interiors, shapes) is a function of that geometry and the sun direction alone. That is a 2D texture,
   traced against the static BVH (ADR 0027) per sun change. It reaches to the horizon at no per-frame cost, where a
   shadow map would need a cascade 2 km wide (`squareSize 8` x 256 squares, `research/second-map.md`).
3. **Views are long.** An artillery camera follows a shell far across the map. Cascades cover the near field where
   bots and props are; the static sun shadow covers the rest.
4. **Lights appear and vanish.** Explosions and muzzle flashes last a fraction of a second. In three.js a change in
   the set of lights recompiles every lit material by default (the lights node's cache key hashes each light,
   `three-lights` `LightsNode.js:147-175`), which would hitch on every shot. The design must make light count
   changes free.

## Techniques chosen and rejected

| Need                                       | Chosen                                                                                                                                                                                                                                                                           | Rejected, and why                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sun shadow, near field                     | Cascaded shadow maps, 1 to 4 cascades by tier (`three-csm`)                                                                                                                                                                                                                      | A single map over the play area: at 2048 m even 4096x4096 is 0.5 m per texel, too coarse for a bot's shadow (`msdn-csm`: near the eye "even a 4096 x 4096 shadow map is insufficient"). Virtual shadow maps: a three.js add-on was closed as "completely broken" on one machine and 30 fps on another (`three-pr-35358`)         |
| Sun shadow, static geometry to the horizon | A **static sun shadow** texture over the terrain grid, traced against the static BVH per sun change                                                                                                                                                                              | A far cascade: a second scene render every frame for a result that changes only when the sun does. The reference's cached virtual shadow map plays this role for arbitrary geometry; with static geometry and an event-driven sun, one texture baked per sun change is the same idea at a fraction of the machinery              |
| Filter                                     | Percentage-closer filtering: the built-in 5-tap rotated disc, a wider optimised kernel, then contact-hardening on `ultra`                                                                                                                                                        | Variance shadow maps as the default: in three.js every receiver becomes a caster, which adds the whole terrain to the shadow pass (`three-constants` `constants.js:79`), and overlapping casters leak light (`mjp-shadows`). Kept as an option only for very wide soft shadows, as the maintainers suggest (`three-issue-32779`) |
| Fine contact detail                        | Screen-space contact shadows (`three-sss`)                                                                                                                                                                                                                                       | A higher-resolution cascade: costs fill and memory everywhere for detail that is visible only at contacts                                                                                                                                                                                                                        |
| Local lights                               | **The reference's light buffer** where the pre-pass exists (`medium` and up): instanced screen rectangles, Lambert from the pre-pass normal, added into a half-float target the materials read through the GI context. On `low`, a fixed batched pool (`three-dynamic-lighting`) | Per-light shader code (the default path): recompiles on every explosion. Clustered forward shading for the opaque pass: the reference keeps clusters for fog and transparents only, and a light buffer costs nothing in material shaders                                                                                         |
| Local light shadows                        | None by default; one cube map for the single most important light on `ultra`                                                                                                                                                                                                     | A cube map per light: six scene renders each (`three-point-shadow`), for lights that live a few frames                                                                                                                                                                                                                           |

One idea of the reference is **deferred** to a measured second step: resolving the sun's shadow in a full-screen
pass into a mask. It removes shadow filtering from overdrawn pixels and lets PCSS run once per pixel. The port's scenes
have little overdraw and three.js evaluates shadows per material by design, so the first version keeps that; the
mask is in [`roadmap.md`](roadmap.md) (ADR E) with an on-minus-off gate. The reference's cascade numbers (three
cascades, 20/60/180 m, 5% blend, 5 taps, normal offset) are the starting values for `high`.

## Specification

### 1. Sun cascades

**How cascaded shadow maps work** (`zhang-pssm-gg3`, `msdn-csm`, `msdn-shadow-techniques`): the camera's view frustum is cut
into depth ranges; each range gets its own orthographic shadow map from the sun, so near surfaces get many texels
and far ones few; the receiving fragment picks the map for its view depth.

| Step                     | Rule                                                                                                                                                   | r187                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Split distances          | The practical scheme: a blend of logarithmic and uniform splits, `C_i = w x n (f/n)^(i/m) + (1 - w) x ( n + (f - n) i/m )`, `w` 0.5 (`zhang-pssm-gg3`) | `mode: 'practical'` (`three-csm` `CSMShadowNode.js:213-282`) |
| Range                    | `shadows.distance`: cascades cover the camera's near plane to this distance, not to the far plane                                                      | `maxFar` (`CSMShadowNode.js:81, 216`)                        |
| Stable under rotation    | Fit each cascade to a square from the sub-frustum's longest diagonal, so its size does not change as the camera turns (`mjp-shadows`)                  | Done (`CSMShadowNode.js`, inventory 7.7)                     |
| Stable under translation | Snap the cascade's centre to whole shadow texels, so edges do not crawl as the camera moves (`msdn-shadow-techniques`)                                 | Done (`CSMShadowNode.js:567-568`)                            |
| Caster range             | Pull the shadow camera back far enough to include casters outside the view (`lightMargin`)                                                             | `lightMargin`, default 200 (`CSMShadowNode.js:97, 566`)      |
| Blend band               | Cross-fade to the next cascade over a band at each split, so the resolution step is not a visible line (`msdn-csm`)                                    | `csm.fade = true` (`CSMShadowNode.js:112, 377-451`)          |
| Camera changes           | The app calls `updateFrustums()` when the camera's projection or the settings change                                                                   | Required (`CSMShadowNode.js:362-369`)                        |

`CSMShadowNode` is chosen over r187's newer `SunLight` (`examples/jsm/lights/SunLight.js`) because `SunLight` is fixed at two cascades (`three-sun-light`,
`SunLightShadow.js:44`) and the tiers need one to four. Both render the scene once per cascade.

**Cost model.** Each cascade is one more submission of the shadow-casting draw list. The GPU side is small (the
reference renders four cascades of 450 000 triangles in about 0.1 ms, `cap-*`, frame3532 pass 32). The CPU side is
per draw call (`three-issue-30560`), so casters are instanced or batched, and far cascades take fewer casters
(below).

**Who casts, who receives.** Registered through `createSceneLighting().register( object, { cast, receive } )`
(ADR 0015 Decision 5). Terrain: receives always; casts only on tiers without the static sun shadow, because its
self-shadow comes from that texture. Props and bots: cast and receive. Water, particles, the sky: neither casts.
Water receives (a shadow on water is a visible cue of the reference's canal frames).

**Caching (second step, measured before it is built).** With static geometry and a sun that changes only on events,
a far cascade's content changes only when the camera moves the cascade, a dynamic caster moves inside it, or a
lighting change moves the sun (entry 12 of [`lighting-rebakes.md`](lighting-rebakes.md) marks it stale). A static-caster
layer cached per sun and a dynamic-caster layer drawn over it each frame is the form this takes if a profile asks
for it. Each cascade has its own `LightShadow`
(`CSMShadowNode.js:170-186`), so `autoUpdate = false` plus `needsUpdate = true` every N frames is expressible, but
the cascade's camera must be frozen for the same N frames or the stale map is sampled with a new matrix
(`HYPOTHESIS`: needs a change around `updateFrustums`). The gain is draw submission, so it is worth doing only if a
profile shows shadow submission in the CPU frame.

### 2. Static sun shadow (formerly the terrain horizon shadow)

A one-channel value over the terrain grid: **how much of the sun's disc static geometry (terrain, interiors, static
shapes) hides from each ground point**.

- **Computation.** For each texel, from the terrain surface offset by a small bias along its normal, trace
  `shadows.staticSunRays` rays (proposal 8) toward fixed points on the sun's disc with `bvh_RaycastAnyHit` against
  the static BVH (ADR 0027; [`global-illumination.md`](global-illumination.md), "0. The static BVH"). The texel
  stores the fraction that reach the sky. The disc sampling gives a penumbra that widens with the distance from the
  occluder, which is what a real sun does and what percentage-closer soft shadows approximate (`fernando-pcss`). The
  disc points are a fixed set, never indexed by the frame.
- **Range.** Unbounded: an any-hit ray stops at the first occluder or leaves the BVH's bounds.
- **Resolution.** Two texels per terrain square (4 m), the grid of the original's own terrain lightmap (512x512,
  `research/world-lighting.md`). This is the Modern preset's replacement for that lightmap's shadow content; unlike
  the height-grid horizon map of the previous plan, it includes bridges, interiors and shapes.
- **Update.** Entry 11 of [`lighting-rebakes.md`](lighting-rebakes.md): at load, then on each lighting change that
  sets the `Sun` bit, in 64x64 tiles within the frame budget, blended from the previous result. Never per frame,
  never for anything that moves. Storage: `rgba8unorm` (no core storage binding for `r8unorm`), display, target and
  previous copies.
- **Use.** Terrain and everything on it multiply the sun by `min( cascadeShadow, staticSunShadow )`. Objects above
  the ground fade the static term out with height, as sky visibility does. Beyond `shadows.distance` the static term
  is the only sun shadow.
- **`low` tier.** The static texture is the terrain's only shadow, and cascades (one) hold bots and props only.

It is a 2D compute job under the rules of [`compute-and-threads.md`](compute-and-threads.md). Its CPU reference is the
same rays through the CPU `raycastFirst` of the same trees. A terrain-only BVH must agree with the height-grid march
toward the sun (the fallback of [`global-illumination.md`](global-illumination.md)).

### 3. Filtering

| `shadows.filter` | What it is                                                                                                                                                                                                                                                                                            | Cost per shaded fragment         | Needs                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------ |
| `pcf`            | 24 hardware 2x2 comparison taps (16 before the T-450 fix wave) on a fixed Vogel disc of the cascade's radius (no per-pixel rotation, T-454 attempt 3; r187's own 5-tap rotated `PCFShadowMap`, `three-shadow-filter` `ShadowFilterNode.js:72-108`, drew a static dither), through `shadow.filterNode` | 16 taps                          | The port writes the filter node      |
| `pcf-wide`       | The same fixed disc with 32 taps, for the wider radii of 2048 maps (the first 3x3 grid, `castano-witness`, stair-stepped at 17 texels)                                                                                                                                                                | 32 taps                          | The port writes the filter node      |
| `pcss`           | Contact hardening (`fernando-pcss`): search for blockers, estimate the penumbra from receiver and blocker depth, filter with a kernel of that size, all on fixed discs                                                                                                                                | 24 search loads + 32 filter taps | Nothing (no rotated taps to average) |

- `shadows.softness` is the disc radius in **world units**, converted per cascade to texels, so the penumbra has
  the same width on both sides of a cascade split (`mjp-shadows`: match kernel width in world space).
- **Penumbra for a sun.** With an orthographic map, the penumbra width is
  `( receiverDepth - blockerDepth ) x sunAngularSize` in world units. `sunAngularSize` is a look value; the real
  sun's 0.53 degrees gives hard shadows, and the reference's are much softer.
- **Bias.** Slope-scaled depth bias plus a normal offset (`shadow.normalBias`, world units,
  `three-light-shadow` `LightShadow.js:74`), scaled per cascade by its texel size. r187 multiplies `bias` by the
  cascade index plus one (`CSMShadowNode.js:176`). Values are found with levers on the steepest terrain and the
  thinnest prop, not copied from another engine.
- **Android.** three.js disables hardware comparison sampling on Android and takes a manual-compare path
  (`three-webgpu-backend` `WebGPUBackend.js:181-190`). The `low` tier is tested on an Android device, not inferred
  from desktop (`three-issue-33048`).

### 4. Contact shadows

`sss( depth, camera, sun )` (`three-sss`): from each pixel, march a short ray toward the sun through the pre-pass
depth; an occluder on the way means shadow. It restores the thin shadow where a bot's foot or a rock meets the
ground, which a cascade's bias and resolution erase (`bend-sss-blog`).

- Output R8 (denoised, T-503), composited into the **sun's** shadow only with `builtinShadowContext( node, sun )`
  (`three-context` `ContextNode.js:223-241`), so ambient and local lights are untouched.
- `maxDistance` under 1 m; the node's own documentation gives that limit. Its result is hard-edged and its march dithered: a small depth-guided blur on
  spatial tiers (built, T-503), the temporal resolve on temporal tiers.
- `high` and `ultra` only. It reads the pre-pass depth, so it shares the pre-pass with AO.

### 5. Local lights

Built by T-463: see "Local lights as built (T-463)" below, where the build differs from this design.

**Sources.** Presentation events from the simulation's frame: a shot's muzzle flash, a projectile in flight, an
explosion, a burning field item. Each maps to a light's position, colour, radius and a short intensity curve. The
mapping is content (JSON, INV-DATA-001) per effect kind; the light is never read back by the simulation.

**The pool.** `lights.maxLocal` point lights are created once with the match and never added or removed. An idle
light has intensity 0. A new event takes the idle light with the lowest score, or steals the least important active
one. Nothing is allocated per explosion (`best-practices/threejs.md`, "Memory leaks and object pools"). On storm maps
(swamp, deadcolony) two slots of the light buffer's pool are reserved for lightning strike flashes, so a flash never steals
an explosion's light and an explosion never steals a flash's; the in-cloud flashes between strikes light the clouds
and the fog near them only, and take no slot ([`time-of-day-weather.md`](time-of-day-weather.md), "4.4 Thunder and lightning (swamp, deadcolony)" and "4.5 In-cloud
flashes between strikes (swamp, deadcolony)").

**The light buffer** (`medium` and up), the reference's design:

1. After the pre-pass, one **instanced** draw of all active pool lights: each instance is a screen-space rectangle
   bounding the light's sphere (computed in the vertex shader from the light's position and outer radius), with
   additive blending into a half-float RGB target at the pre-pass's scale.
2. The fragment rebuilds the view position from the pre-pass depth, and adds
   `colour x intensity x max( N.L, 0 ) x ( 1 - saturate( ( d - r0 ) / ( r1 - r0 ) ) )^2` with `N` the pre-pass
   normal (the reference's window: full strength inside `r0`, zero at `r1`).
3. The scene pass reads the buffer at the fragment's screen position and adds it as irradiance through the GI
   context (`builtinGIContext`, `three-context` `ContextNode.js:280-312`), together with the probe GI: materials do
   not change when a light appears.

Cost scales with the screen area the lights cover, not with their number or the material count; one draw call
for all of them. The light data is a storage buffer written by the shell from the pool each frame (position, radii,
colour, intensity), sized for the largest tier. Diffuse only, as the reference: there is no specular from local
lights.

**On `low`** (no pre-pass): `renderer.lighting = new DynamicLighting( { maxPointLights } )` batches the pool into
uniform arrays with a count, so "light count changes do not recompile materials" (`three-dynamic-lighting`
`DynamicLighting.js:6-8`; caps 16 by default, `three-dynamic` `DynamicLightsNode.js:97-100`). With a pool of 4 the
cost is a short loop per fragment.

**Transparents and the fog volume.** Particles and water cannot read the light buffer (they are not in the
pre-pass). They take the pool through `DynamicLighting` with a cap of 4, the nearest and brightest lights, which is
enough for explosions to light their own smoke. The fog volume does not take local lights ("Lights and fog" below).
`ClusteredLighting` (`three-clustered`) is the upgrade path if a map with many placed lamps needs transparents lit
by all of them, which is how the reference uses its clusters.

**Attenuation.** The light buffer uses the reference's windowed falloff above, which gives a visible, art-set radius.
On the `DynamicLighting` path three.js point lights fall off with the inverse square and a `distance` cutoff:
`distance` is set to `r1` and `decay` to 2 so the two paths roughly agree; an oracle checks they agree within a stated
margin at three distances.

**Shadows from local lights.** Off on every tier, as in the reference, which casts no local-light shadows in any
captured frame. An `ultra` option, measured before it is promised: one persistent shadow-casting point light on
three.js's per-light path, re-targeted to the highest-scoring event (intensity x radius squared over distance
squared) with its shadow faded in and out over a few frames.

**Lights and fog.** Local lights are **not** injected into the fog volume: every engine with a temporally filtered
volume documents trails from short-lived lights ([`volumetrics.md`](volumetrics.md), "Pitfalls").

### Code sketch

Written against the r186 API before T-454 and not run; the sun shadow and contact shadow parts are superseded by the
built code ("Sun shadows as built" below). The light pool and light buffer parts are T-463's.

```ts
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { DynamicLighting } from 'three/addons/lighting/DynamicLighting.js';
import { sss } from 'three/addons/tsl/display/SSSNode.js';
import { builtinShadowContext } from 'three/tsl';
import {
  PCFShadowMap,
  PointLight,
  type DirectionalLight,
  type WebGPURenderer
} from 'three/webgpu';

/** The values a tier gives the sun's shadow. */
export type SunShadowParams = {
  readonly cascades: number;
  readonly distance: number;
  readonly fade: boolean;
  readonly mapSize: number;
  readonly normalBias: number;
  readonly softness: number;
};

/** Cascaded sun shadows on the one sun of `createSceneLighting` (ADR 0015 Decision 5). */
export const createSunShadows = (
  renderer: WebGPURenderer,
  sun: DirectionalLight,
  params: SunShadowParams
) => {
  // Part of the material cache key: flipping either rebuilds lit shaders, so this is a `rebuild` change.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  sun.castShadow = true;
  sun.shadow.mapSize.set(params.mapSize, params.mapSize);
  sun.shadow.normalBias = params.normalBias;
  sun.shadow.radius = params.softness; // texels at cascade 0; scaled per cascade by the filter node

  const csm = new CSMShadowNode(sun, {
    cascades: params.cascades,
    lightMargin: 200,
    maxFar: params.distance,
    mode: 'practical'
  });
  csm.fade = params.fade; // not read from the options object in r186
  sun.shadow.shadowNode = csm;

  return {
    /** Call after the camera's projection or the shadow distance changes. */
    cameraChanged: () => csm.updateFrustums(),
    dispose: () => {
      sun.shadow.shadowNode = undefined;
      sun.castShadow = false;
      csm.dispose(); // r186 does not dispose the per-cascade shadow nodes here: the feature disposes them too
      renderer.shadowMap.enabled = false;
    },
    node: csm,
    /** `live` values: no shader rebuild. */
    setDistance: (distance: number) => {
      csm.maxFar = distance;
      csm.updateFrustums();
    }
  };
};

/** Contact shadows from the pre-pass depth, multiplied into the sun's shadow only. */
export const createContactShadows = (
  prePassDepth: Node,
  camera: Camera,
  sun: DirectionalLight
) => {
  const node = sss(prePassDepth, camera, sun);
  node.maxDistance.value = 0.5;
  node.resolutionScale = 0.5;
  return {
    context: (inner: Node) => builtinShadowContext(node.r, sun, inner),
    node
  };
};

/** A fixed pool of local lights for `low` and for transparents: created once, re-used for every event. */
export const createLightPool = (
  renderer: WebGPURenderer,
  scene: Scene,
  count: number
) => {
  renderer.lighting = new DynamicLighting({ maxPointLights: count });
  const pool = Array.from({ length: count }, () => {
    const light = new PointLight(0xffffff, 0, 1, 2); // intensity 0: idle
    scene.add(light);
    return light;
  });
  return { pool };
};

/**
 * The light buffer (`medium` and up): one instanced draw of screen rectangles, one per active light, adding
 * Lambert light from the pre-pass normal into a half-float target that the scene pass reads as irradiance.
 * `lights` is a storage buffer of 3 vec4 per light: ( view position, r1 ), ( colour x intensity, r0 ), unused.
 */
export const lightBufferMaterial = (
  lights: StorageBufferNode,
  prePassDepth: Node,
  prePassNormal: Node
) => {
  const material = new MeshBasicNodeMaterial();
  material.blending = AdditiveBlending;
  material.depthTest = false;
  material.depthWrite = false;

  const centre = lights.element(instanceIndex.mul(3));
  const tint = lights.element(instanceIndex.mul(3).add(1));

  // Vertex: the unit quad scaled to the light's sphere, placed at its view position and projected.
  material.vertexNode = cameraProjectionMatrix.mul(
    vec4(centre.xyz.add(vec3(positionGeometry.xy.mul(centre.w), 0)), 1)
  );

  material.colorNode = Fn(() => {
    const uv = screenUV;
    const position = getViewPosition(
      uv,
      prePassDepth.sample(uv).r,
      cameraProjectionMatrixInverse
    );
    const normal = unpackRGBToNormal(prePassNormal.sample(uv).rgb);
    const toLight = centre.xyz.sub(position);
    const distance = toLight.length();
    const window = float(1).sub(
      distance.sub(tint.w).div(centre.w.sub(tint.w)).saturate()
    );
    const lambert = normal.dot(toLight.div(distance)).max(0);
    return vec4(tint.rgb.mul(lambert).mul(window.mul(window)), 1);
  })();

  return material;
};
```

`Node`, `Camera`, `Scene`, `StorageBufferNode`, `MeshBasicNodeMaterial`, `AdditiveBlending` and the TSL functions
of the light buffer come from `three/webgpu` and `three/tsl`; those imports are left out of the sketch. The pre-pass
writes `normalView` unpacked in [`frame.md`](frame.md)'s sketch; if it is written packed, as the reference does,
`unpackRGBToNormal` applies.

## Sun shadows as built

Built by T-454. Nothing below exists at Shadow quality `classic`: the pipeline's `setShadows` receives `undefined`
(`sun-shadow-params.ts` `sunShadowParamsOf`: the lighting model is baked or the level has no cascade), so the Classic
description, resources, renderer flags and sun stay as they were. Above `classic` the graphics controller applies it
after the frame backbone, in the same transaction (`graphics-settings.ts`), because contact shadows read the pre-pass
the frame builds.

**Cascades.** r187 `CSMShadowNode` (practical splits, `w` 0.5; stabilised under rotation and translation by the node)
on the scene's one sun, through `sun.shadow.shadowNode`, subclassed in `sun-shadows.ts` (`SunCascades`) for what the
port needs: the view camera is given (r187 takes the first builder's camera, which could be a reflection's), each
cascade's shadow camera depth range, depth bias, normal offset and filter radius are set in metres from the `shadows`
levers (`cascadeValues`: far = `lightMargin` + 1.5 x the cascade's side; bias = `depthBias` over that range; normal
offset = `normalBias` texels; radius = `softness` metres in texels, at least `MIN_FILTER_TEXELS` = 2.5: T-454 wave-B fix and T-450 fix wave,
below), the frustums are refitted when the
view camera's projection changes (16 compares a frame), and `dispose` also frees the cascades' own shadow nodes (r187
does not). `cascades`, `mapSize`, `fade` and `filter` rebuild; `distance` and the contact scale are live. The cascades
follow the sun the `sky` levers move (`setSunLight` moves the light; the node reads its direction every frame).

**Replacing a level.** three.js keeps a light's shadow node inside the light's own light node until the light's
`dispose` event (r187 `AnalyticLightNode.js:101-107` `disposeShadow`); that event also bumps the light node's version,
which is part of every lit material's light cache key (`LightsNode.js:166-170`), so every lit material rebuilds. The
feature therefore detaches a replaced cascade set by clearing `shadowNode` and dispatching `dispose` on the sun; the
old shadow maps and contact target are freed after the next frame (ADR 0018 Decision 5).

**Casters and receivers** are the roots registered with `createSceneLighting().register`: the terrain, statics,
interiors and scene objects cast and receive; bots and items cast and receive; projectiles cast; the foliage casts
(alpha-tested: r187's shadow pass copies the caster's `alphaTest` and multiplies its map's alpha in, `Renderer.js:3680-3770`).
Meshes made entirely of additive materials, such as the glow card on a NovaGun projectile, contribute light and cast no sun shadow.
The terrain casts into the cascades because the static sun shadow is not built (`terrainCastsInCascades`,
`STATIC_SUN_SHADOW_BUILT`): T-458 sets it, and the terrain then leaves the cascades on levels that ask for it. Water,
particles and the sky neither cast nor receive (unlit). A mesh flagged `userData.shadowless` (`scene-lighting.ts` `SHADOWLESS`)
never casts or receives under any root: the sun flare, whose material reads the frame (`viewportSharedTexture`); in a
shadow pass three.js still evaluates a caster's colour for its alpha, so the flare copied a shadow map into the shared
frame texture every frame, a `copyFramebufferToTexture` format error and a white frame at Volumetrics `high` with Shadow
quality `low` (T-450 fix wave, the final validator's ranked defect 1).
The [outdoor panel's translucent effects](emissives.md#outdoor-panel) also use this flag.

**Filters.** Every filter samples one fixed Vogel disc (`sqrt( ( i + 0.5 ) / n )` out at `i` golden angles), the same
rotation for every pixel and every frame (T-454 attempt 3). `pcf` is 24 hardware 2x2 comparisons on that disc of the
cascade's radius, `pcf-wide` 32. `pcss` loads the raw depth at 24 taps on the disc of the largest penumbra (24 texels: a
smaller search left a hard saw-tooth where it stopped finding the caster but the filter disc did not)
(`textureLoad` needs no sampler, so the comparison sampler stays), averages the blockers nearer the sun than the receiver,
sizes the penumbra `( receiver - blocker ) x depth range x tan( sunAngularSize )` in metres, then filters with 32
hardware comparisons on that disc (1 to 24 texels). Why no per-pixel rotation: the first two attempts rotated the disc
by interleaved gradient noise (r187 `PCFShadowFilter`'s way, `ShadowFilterNode.js:72-108`), which drew a fixed dither
over every penumbra (5 or 16 taps over up to 24 texels) that no temporal resolve averages, because the noise is the
same every frame (metalworld_2, `work/gaps/before`); and `pcf-wide`'s 3x3 grid spaced by the radius drew the edge as
three steps at 17 texels. With a fixed disc each tap adds a copy of the edge already smoothed over one texel by the
comparison, and with about one tap per texel of diameter the copies merge into one ramp: simulated on a straight edge,
at most 2.5 % of the shadow's depth off a smooth ramp for 16 taps at 2 to 6 texels (`low`, `medium`) and 1.1 % for 32
taps at 17 to 24 texels (`high`, `ultra`), against a 1/16 = 6 % step per pixel with the rotated disc. r187 `LightShadow.copy` does not copy `filterNode`, so the filter is
set on each cascade's own shadow after the node clones them (`SunCascades._init`). The renderer's shadow type stays
`PCFShadowMap` (linear comparison filtering).

**The two-texel floor (T-454 wave-B fix).** The radius was floored at one texel. A coarse cascade's texel can be wider
than the softness: `medium`'s second cascade spans 187 m over 1024 texels (0.18 m, against `softness` 0.12 m), and a low
sun stretches each texel along the ground by `1 / sin( elevation )`, so a one-texel disc left the shadow map's texel
steps on the edge: the `gi` scene's block shadow seen from above was saw-toothed in steps of about 1 m. A sweep of the
radius on that view (`work/t-450/fix-a/shadowgi-sweep-sheet.png`) drew teeth at 1 and 1.3 texels and one ramp at 2 and
2.6, so the floor is 2 texels (`sun-shadow-params.ts` `MIN_FILTER_TEXELS`); `softness` still rules wherever it spans
more, and 16 taps still give one tap per texel of diameter.

**The saw-tooth at `medium`, second pass (T-450 fix wave).** The final validator still saw teeth on the same view with
GI `high` (`work/t-450/validator-final/crops-7-8.png`). Two causes, found by elimination on the `gi` scene's `bleed`
pose (`work/t-450/fix-a/w3-item4-bleed-sheet.png`, `w3-item4-taps-zoom.png`): (1) the static sun shadow (half a terrain
square per texel, one or two metres) entered under the `min` from 80 % of the cascades' reach and drew its own texels
over the cascades' edge, the large teeth; it now fades in only across the cascades' end, 95 % to 110 % of
`shadows.distance` (`ambient.ts` `staticSunNode`, `AmbientSetup.staticSunNear`); (2) the residue of the cascade's texel
steps at 16 taps on a 2-texel disc, the fine teeth; `pcf` now takes 24 taps and the floor is 2.5 texels, one smooth
ramp on that view.

**The grain check (T-454 wave-B fix).** The `shadows` scene's `check()` measures the column shadow's side edge from the
`near` pose with the ambient off (`sky.ambientIntensity` 0, so the penumbra spans the whole range), read back at the
drawing buffer's size: over the pixels between the inside and outside probes whose luma lies in the penumbra band (15 %
of the range in from each end), the mean distance of a pixel from the mean of its four neighbours, over the range
(`shadows-layout.ts` `edgeGrain`). A ramp is near 0; the rotated disc's fixed dither is several percent. It fails above
2 % (`GRAIN_MAX`, set before the first run), so restoring the per-pixel rotation (the validator's mutation M2) fails.

**Contact shadows** (`high`, `ultra`; `contact-shadows.ts`): a pass at the level's scale (0.5, 1) over the pre-pass
depth, reusing r187 `SSSNode`'s target, quad and once-a-frame render with its own march: r187's steps once per screen
pixel (cost grows with the ray's screen length; 0.96 ms at 2560x1440 in the `shadows` scene) and starts on the surface,
which on ground seen at a grazing angle marks false hits (grain over the whole ground in T-454's first frames). The
port's march takes 12 fixed view-space steps of `contactDistance` metres in all, starts off the surface, and counts a
hit only when the depth in front of the ray exceeds `contactBias` x view distance + 5 mm and is under
`contactThickness`. The march is binary and each pixel starts a different fraction of a step along (`interleavedGradientNoise`,
the same every frame), which drew a static hatch on the edge of every contact zone, on the bots' legs and helmets and on
penumbras (owner frames, `high` and `ultra`; confirmed 2026-11-28 by `shadows.contactFade` 5, which removed it). T-503 denoises the
target in `renderNow`, after the march: two separable passes (horizontal, then vertical, `2 x 4 + 1` taps) into two R8
targets of the march's size (owned and freed with the node, so `ownedResources` counts three for contact shadows). Each tap
is weighted by a spatial Gaussian (`contactDenoiseSigma` texels, 0 = off) x a value-difference Gaussian
(`contactDenoiseThreshold`) x a depth guide, the relative view-z difference from the pre-pass depth
(`contactDenoiseDepth`), so the blur stops at silhouettes. The first two are the kernel of gkjohnson/three-gpu-pathtracer
`src/materials/DenoiseMaterial.js` at tag v0.0.7 (glslSmartDeNoise: `sigma`, `threshold`, radius `kSigma x sigma`); the guide
is the idea of the same repository's `src/webgpu/denoise/OIDNDenoiser.js` (`main`), which guides an OIDN network with
albedo and normal buffers once a render has converged. That network is too heavy for every frame and is not used; a
binary dither has no edge worth keeping by value, so the threshold is wide (1) and the depth guide keeps the edges.
Its result multiplies the sun's shadow only, through the `lighting` seam's `getShadow` hook (slot
`shadow`, id `contact-shadows`; the rule of r187 `builtinShadowContext`, `ContextNode.js:228-241`), and fades to 1
between 60 % and 100 % of `contactFade` metres from the eye. The pass draws once per frame from `pipeline.render`, before the frame's
graph (`beforeFrame`), and materials read its target as a plain texture: drawn from a material (r187's `SSSNode`
texture node), it and the pre-pass it reads ran nested in the scene pass, re-rendered the same scene and camera's render
list mid-iteration, and broke world_4 at `ultra` (T-454 attempt 2). `pipeline.render` also puts the render target back
if a frame throws, so one failed frame cannot leave every later one drawing into the scene pass's target.

**Levers** (`shadows`, bound with `graphics` where the pipeline has a sun shadow, development and debug builds only):
`softness`, `normalBias`, `depthBias`, `lightMargin`, `sunAngularSize`, `contactDistance`, `contactThickness`,
`contactBias`, `contactFade`, `contactDenoiseSigma`, `contactDenoiseThreshold`, `contactDenoiseDepth`; defaults and citations in `sun-shadow-params.ts`.

**Static sun shadow (built by T-458).** Section 2 against the static BVH: two texels per terrain square, 8 rays by
default (`ambient.staticSunRays`) toward a Vogel spiral on a 1 degree sun disc (`ambient.staticSunDisc`), a ground
facing away from the sun 0, one `f32` per texel in display, target and previous storage buffers, rebaked through the
scheduler on each `Sun` change and blended (entry 11 of [`lighting-rebakes.md`](lighting-rebakes.md#ambient-as-built-t-458)).
It enters the sun's shadow through the `lighting` seam's `getShadow` as `min( cascade x contact, colour x static )`,
faded out over `ambient.staticSunFade` metres above the ground; `getShadow` now chains (`lighting-contributions.ts`),
so the contact shadows and the static term compose in slot then add order. It is built with the sky ambient
([`global-illumination.md`](global-illumination.md#ambient-as-built-t-458)): Shadow quality's `shadows.terrainHorizon`
with GI quality above `classic`. Beyond the last cascade r187's `CSMShadowNode` leaves a receiver lit (`CSMShadowNode.js:473-488`: 1 unless a cascade covers it), so there the
static term is the only sun shadow: far terrain, interiors and statics shadow the ground from the bake already.
`STATIC_SUN_SHADOW_BUILT` stays `false`; in the code it only feeds `describe()` (`terrainCastsInCascades` switches no
caster), and flipping it to take the terrain out of the cascades must wait for three things: (1) the terrain's caster
role following the static term's readiness (the BVH is packed some 0.2 s after the level applies, and with GI quality
`classic` there is no static term at all, so a fixed role would leave hills without shadow), which means a role
change in `scene-lighting.ts` and T-454's caster registration; (2) the near field: the static term's texels are 1 m
(2 per terrain square) against a cascade's centimetres, so a hill's own shadow edge near the camera coarsens; (3) the
cascade time it saves, measured on world_1 at each level. T-466 decides with those numbers.

**Decided in T-466 (2026-11-21): not flipped.** The change is not contained and has no need behind it. (1) The caster
role would follow the static term's readiness through `scene-lighting.ts` and T-454's caster registration, a new
lifecycle on the shadow path. (2) The near field coarsens: a hill's own shadow edge near the camera would come from
1 m texels instead of the cascades', a look change the owner reviews before it ships. (3) The frame has the headroom
the saving would buy: at every setting's highest level the GPU frame is 6.6 to 10.0 ms p50 against the 12.5 to 14.3 ms
target (`work/t-450/validator-wave-b.md`), and the terrain's share of the cascade draws was never isolated. It is
reopened by a measured cascade cost on world_1 that the frame needs back, with a near-field look check beside it.

**Not built here.** Cascade caching (section 1, "Caching"), the screen-space shadow mask (roadmap ADR E), local
lights and their pool (section 5, T-463: `lights.*` of the level files stay unread). The Classic projected bot shadow
is untouched at `classic`; in the real-time model it is not drawn on the terrain (the lit terrain material has no
projected term, T-453) but is still drawn on interiors with a lightmap atlas, so a bot over such an interior has both
shadows there (`HYPOTHESIS` that this shows: not checked on a map).

### Measured (T-454)

Narrow real-GPU smoke, `feature:shadows` on world_1's sun lowered 10 degrees (`sky.elevationOffset` -10, elevation
15), 2560x1440, `nvidia/ampere` (RTX 3070), 240 frames at the `overview` pose, Inspector GPU timings
(`work/t-454/perf-summary.log`; logs `work/t-454/<level>.log`). The frame means are vsync-capped at 60 fps with the GPU
mostly idle, so whole-frame on-minus-off differences are noise-level; the shadow-specific rows are the cost:

| Level     | Shadow maps (GPU ms, sum) | Contact (GPU ms)                  | Frame mean, on minus `classic` | `near` probe in/out | `overview` probe in/out           |
| --------- | ------------------------- | --------------------------------- | ------------------------------ | ------------------- | --------------------------------- |
| `classic` | none                      | none                              | 0 (1.230 ms)                   | 55.2 / 55.2 = 1.000 | 55.1 / 55.1 = 1.000               |
| `low`     | 1 x 1024: 0.032           | none                              | +0.40                          | 75.9 / 97.6 = 0.777 | 96.7 / 96.7 = 1.000 (beyond 40 m) |
| `medium`  | 2 x 1024: 0.051           | none                              | +0.25                          | 0.777               | 75.9 / 96.7 = 0.785               |
| `high`    | 3 x 2048: 0.104           | 0.125 (scale 0.5); pre-pass 0.158 | +0.29                          | 0.777               | 0.785                             |
| `ultra`   | 4 x 2048: 0.135           | 0.446 (scale 1); pre-pass 0.145   | +0.75                          | 0.777               | 0.785                             |

The contact term, isolated (`ultra` against `ultra` with `shadows.contactFade` 5, `contact` pose): 99.95 % of pixels
within 2 LSB; the differing ones are at the bot's feet, its arm and torso creases and the column's base
(`work/t-454/contact-diff.png`, viewed). r187's own `SSSNode` march measured 0.96 ms at `ultra` and drew grain over the
whole ground (`work/t-454/try-ultra*`, first attempt), which the port's march replaced.

**Contact denoise (T-503)**, `ultra`, 2560x1440, real GPU (RTX 3070), `feature:shadows`, `contact` pose, ambient off. The
oracle is `window.botzin.feature.check()`'s `contact` part: `edgeGrain` over the ground patch around the bot (Torque
x -7.5 to -3, y -6 to -4, lit and shadowed lumas from the patch's 95th and 5th percentiles), at most 2 % (set before the
first run, not changed after).

| Run                                                | Contact grain | Frame GPU mean (240 frames) |
| -------------------------------------------------- | ------------- | --------------------------- |
| `contactDenoiseSigma` 0 (off, the march as it was) | 2.49 % FAIL   | 5.25 ms                     |
| defaults: sigma 1.5, threshold 1, depth 0.05       | 1.91 % PASS   | 5.43 ms (+0.18)             |
| `contactFade` 5 (no contact at all, for scale)     | 1.65 %        |                             |

Sweep (grain): threshold 0.25 to 0.5 left it at 2.4 to 2.6 % whatever sigma or depth (a binary dither is a value step, so
a narrow value threshold keeps it); threshold 1 with depth 0.05, 0.1, 0.2: 1.94, 1.83, 1.79 %. Depth 0.01 starved the
grazing ground of taps. The remaining 1.65 % without any contact is the bot's own texture and the cascades' filter. A
rougher, larger-scale halo behind the feet stays visible: it is wider than the 4-texel radius cap. Frames:
`work/t-503/final-sigma0/feature-shadows/contact.png` (before), `work/t-503/final-sigma1.5/feature-shadows/contact.png`
(after); crops `work/t-503/before-crop.png`, `after-final-crop.png`.

## Local lights as built (T-463)

Decisions in [ADR 0055](../adr/0055-modern-local-lights.md). Section 5 above is the design; where the build differs,
this section is what the code does.

- **Levels** (`shadowQuality.json` `lights.mode`, `lights.maxLocal`): `classic` builds nothing and the producers keep the
  Classic lights; `low` a fixed pool of `PointLight`s (4 events plus the static share) on three.js's per-light path, not
  `DynamicLighting`; `medium`, `high`, `ultra` the light buffer with 8, 16, 32 event slots, two strike slots and the
  static share (`localLights.staticShare`, 0.5 of `maxLocal`).
- **One falloff on both paths:** r187 `getDistanceAttenuation` (`LightUtils.js:13-25`) with the datablock radius as the
  cutoff and `localLights.decay` (1, the stock GL linear term); the reference's `r0` window is not used. The colour is
  the datablock's times `localLights.gain` (pi). `pool.ts` `distanceAttenuation` mirrors the function for the tests.
- **The steal rule** (`pool.ts` `selectLights`), recomputed every frame from the scene lighting's submission sink:
  strike flashes only in their two reserved slots, then explosion over projectile over item (the dimmest of a kind
  first), then the static emitters in their own budget, the best by intensity, radius and distance to the eye.
- **The light buffer is drawn by the pipeline before it renders**, outside every pass (`pipeline.ts` frame:
  `localLights.frame()`, then `localLights.draw(renderer)`, then `pipeline.render()`); the scene pass's opaque lit
  materials read the drawn `rgba16float` target (`localLights.bufferScale` 0.5 of the drawing buffer) as a plain texture
  through the `lighting` seam's `getGI` (slot `gi`, r187 `NodeMaterial.js:1034-1044`), so AO scales it as it scales
  the sky ambient (`PhongLightingModel.js:87-93`). The draw reads the pre-pass depth and normal; the pre-pass is drawn
  once a frame for it (Inspector: `pre-pass` one call per frame at every buffer level).
- **Why not a node drawn from the scene pass** (the first build, an `updateBefore` node read through `passTexture`, as
  r187 `SSSNode` draws): drawn from inside the scene pass's render, the draw ran under the scene pass's merged
  `lighting` context (`PassNode.js:933` sets `renderer.contextNode`; `RendererUtils.js:14-75` does not save or reset
  it). The buffer's own `MeshBasicNodeMaterial` is lit (`MeshBasicNodeMaterial.js:53` `lights = true`), so it called
  the buffer's `getGI` and bound its own target while drawing into it; WebGPU refused that command buffer every frame
  (`[Texture "local-lights"] usage (TextureBinding|RenderAttachment) includes writable usage and another usage in the
same synchronization scope`), the buffer stayed black and no event light reached the frame at `medium` until a graph
  rebuild changed the compile order. Proven on the real GPU (T-463, `work/t-463/fix/`): with the context swapped for
  an empty one the lights show two frames after they appear (`b-medium-explosion-first.png`) and the console has no
  error; with the swap removed and nothing else changed, 97 validation errors and no light
  (`control-b-medium-explosion-first.png`). The swap then failed on `world_4`, whose static emitters made the buffer
  draw every frame: the nested draw pulled the pre-pass and the sun's cascades into the scene pass's render, the final
  output quad was then drawn into a pass target (`output-msaa`) while sampling it, and the frame went black (a WebGPU
  trace of the failing pass, `work/t-463/fix/`). Drawing the buffer at the top level removes both: no error on
  `world_4` at four poses (`w4-after-*.png`).
- **Static emitters** (`static-emitters.ts`, placed once per map in `scenes/match/world.ts`): the lava blocks whose
  decision row feeds the local lights get one light per 32 m cell whose centre has the surface above the terrain, 2 m
  over the surface, cutoff 1.5 cells, intensity 1 and the lava's glow colour; the terrain layers whose row feeds them
  (`world_4`'s hot rock) one per cell the layer covers at least half, at that cover times their glowing share over the
  lava's (0.0099 against 0.0260, both recomputed from the textures by the test). `world_4`: 1,584 lava lights and 25
  hot rock lights; the selection scans them every frame for the level's static budget. The `lights` scene places its own
  four over its lava patch.
- **Outdoor panels** add one steady light per placement at High and Ultra Shadow quality. The light uses the face
  bounds and its [recorded texture glow](emissives.md#outdoor-panel).
- **Transparents** (particles, water) take no local light; the light buffer is published as the frame input
  `localLights`, the full static emitters as `pipeline.localLights.statics()` for probe GI, and the non-sign static
  emitters (`!isSignEmitter`, excluding `shape-material:*` advertising panels, T-517 Part F) as
  `pipeline.localLights.volumeStatics()` for the fog volume.

### Measured (T-463)

Real GPU (`nvidia/ampere`, RTX 3070), 2560x1440, `feature:lights` `overview` pose, Bloom intensity 1, 240 frames, the
Inspector's per-pass GPU timings (`work/t-463/mixes3/feature-lights/perf.<level>.json`); the host was in use, so frame
means move by a few hundredths of a millisecond between runs:

| Shadow quality | Frame GPU mean (ms) | `scene` | `local-lights` | `pre-pass` |
| -------------- | ------------------- | ------- | -------------- | ---------- |
| `classic`      | 0.579               | 0.361   | none           | none       |
| `low`          | 0.682               | 0.413   | none (pool)    | none       |
| `medium`       | 0.718               | 0.378   | 0.030          | 0.019      |
| `high`         | 0.799               | 0.358   | 0.032          | 0.050      |
| `ultra`        | 1.061               | 0.441   | 0.034          | 0.059      |

The `lights` scene's frame check (`work/t-463/check-medium3/`, `check-ultra3/`): the buffer against the falloff maths at
seven ground distances, the pool against the buffer at the same probes, the emissive attachment over the lava, the
smoke and the ground: `pass: true` at `medium` and `ultra`.

## Parameters

| Parameter                | Meaning                                                                                            | Range                       | Apply                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------- |
| `lighting.model`         | `baked` (Classic) or `realtime` (built, T-453: [`frame.md`](frame.md#the-frame-backbone-as-built)) | enum (exists in the schema) | `rebuild`                                   |
| `shadows.cascades`       | Number of sun cascades; 0 is off                                                                   | 0 to 4                      | `rebuild`                                   |
| `shadows.mapSize`        | Texels per cascade side                                                                            | 512, 1024, 1536, 2048, 4096 | `rebuild` (targets)                         |
| `shadows.distance`       | Far end of the cascades, metres                                                                    | 30 to 600                   | `live`                                      |
| `shadows.fade`           | Cross-fade between cascades                                                                        | boolean                     | `rebuild`                                   |
| `shadows.filter`         | `pcf`, `pcf-wide`, `pcss`                                                                          | enum                        | `rebuild`                                   |
| `shadows.softness`       | Penumbra radius, world units                                                                       | 0 to 0.5                    | `live`                                      |
| `shadows.sunAngularSize` | For `pcss`, degrees                                                                                | 0.5 to 6                    | `live`                                      |
| `shadows.terrainHorizon` | The static sun shadow texture (key name kept)                                                      | boolean                     | `rebuild`                                   |
| `shadows.staticSunRays`  | Rays per texel toward the sun's disc                                                               | 1 to 32                     | `rebake` (Sun)                              |
| `shadows.contact`        | Contact shadows: `off`, or `{ scale, maxDistance }`                                                | scale 0.5 to 1              | `rebuild` for on/off and scale, else `live` |
| `lights.maxLocal`        | Size of the local light pool                                                                       | 0 to 64                     | `rebuild` (pool and array sizes)            |
| `lights.mode`            | `pool` (batched lights in materials) or `buffer` (the light buffer, needs the pre-pass)            | enum                        | `rebuild`                                   |
| `lights.shadowedLocal`   | One shadow-casting local light (measured option)                                                   | `off`, 256, 512             | `rebuild`                                   |

The existing schema's `lighting.shadows: off | { mapSize, cascades }` (ADR 0018 Decision 1) grows into the
`shadows` group above; the names are settled in the task that extends the schema.

## Cost

| Item                                        | Value                                                                               | Source                         |
| ------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------ |
| Four cascades, 1536x1536, 450 000 triangles | About 0.1 ms GPU on an RTX 3070                                                     | `cap-*`, frame3532 pass 32     |
| Screen-space shadow mask in the reference   | 0.29 ms at 2720x1288                                                                | `cap-*`, frame3532 pass 50     |
| Fixed-size PCF, 2x2 to 7x7                  | "Only adds about 0.4 ms" at 1920x1080 on an AMD 7950                                | `mjp-shadows`                  |
| Shadow memory                               | 4 x 2048x2048 depth32 = 64 MB; 2 x 1024x1024 = 8 MB (arithmetic)                    |                                |
| Draw submission                             | One scene traversal per cascade; per-draw CPU cost is the limit in `WebGPURenderer` | `three-issue-30560`            |
| Clustered index storage                     | 12.5 MB at 1920x1080 with 64 lights per cluster; 3.1 MB with 16                     | derived from `three-clustered` |

Budget share (proposal, [`frame.md`](frame.md)): shadow maps and their sampling 0.1 ms on `low`, 0.3 on `medium`,
0.8 on `high`, 1.5 on `ultra`, contact shadows included.

## Pitfalls

- **Double shadow.** The baked terrain lightmap and a real-time shadow must never both darken a pixel (ADR 0015
  Decision 5). The lighting feature removes the baked term in the same transaction that turns shadows on.
- **Peter-panning and acne** come from bias. Normal offset fixes acne on slopes at the cost of a slightly shifted
  shadow (`mjp-shadows`); contact shadows hide the shift where it shows.
- **Shimmer** when cascades are not stabilised. r187's node does both stabilisations; a custom fit must keep them.
- **Cascade seams.** Filter kernels sized in texels change width at a split. Size them in world units.
- **Alpha-tested casters.** Foliage needs its alpha test in the shadow pass or trees cast solid quads. The shadow
  material is the renderer's override (r187 `ShadowBaseNode.js:27-45`, applied in `Renderer.js:3925-3975`, which
  copies the caster's `alphaTest`, `positionNode` and side and multiplies the map's and colour node's alpha in,
  `Renderer.js:3680-3770`); cut-outs go through the material's `castShadowNode` or alpha test. T-454 checks it by eye on
  the `shadows` feature scene's checker screen.
- **Skinned bots** must cast the shadow of their current pose; the shadow pass uses the same skinning.
- **The pre-pass and the shadow pass both multiply draw calls.** With pre-pass, four cascades and a planar
  reflection, the opaque list is submitted seven times. Instancing and batching of static props are a prerequisite
  for the higher tiers, not a refinement.
- **Light pool exhaustion.** More simultaneous events than lights: the steal rule must prefer the dimmest light, and
  an explosion must never lose its light to a muzzle flash.

## Terrain diffuse lighting (T-517)

Under real-time lighting (`lighting.model: "realtime"`), terrain (`packages/terrain-view/src/terrain-material.ts`) uses
`TerrainLambertModel`, a diffuse-only `PhongLightingModel(false)` matching shapes and interiors with no GGX specular
lobe, no dielectric Fresnel sheen and no PMREM environment lookup, while honouring the lighting seam's `getSunTerm`
(cloud shadows). `TerrainMaterial` subclasses `MeshStandardNodeMaterial` so existing material checks keep their
contract; the Classic baked terrain path (`scene-lighting.ts` `applyTerrainLightmap`) stays untouched and byte-identical.

## Stylized direct lighting (T-517)

`RealtimeLambertModel` (`apps/game/src/render-kit/stack/realtime-lambert.ts`) adds three restrained, authored Modern
shading terms over diffuse Lambert without hard toon bands or outlines:

- **Soft wrapped terminator on shapes:** shapes (not interiors or terrain) use `clamp((N.L + shapeWrap) / (1 + shapeWrap))`
  (default `reflections.shapeWrap` 0.08) multiplied by the DTS zero-normal mask (`dtsDiffuse`).
- **Metal and glass sun highlight:** on the directional sun light only, classes with `specStrength > 0`
  (`plated-metal`, `painted-metal`, `painted-structure`, `glass`) add a tight Blinn-Phong lobe
  (`pow(N.H, 2^(8 * (1 - specRoughness) + 1)) * specStrength * reflections.sunSpecGain`), multiplied by `N.L`, the
  shadowed sun colour, `dtsDiffuse`, an albedo-luminance cavity mask (`smoothstep(cavityMin, cavityMax, luma)`) on
  metals (unmasked on `glass`) and a 50 % albedo tint on metals (neutral on `glass`). Zero direct specular on terrain,
  `matte`, `worn-metal` or `env-mapped`.
- **Lit-side-only bot rim:** bot body materials (`player`, `bot_g202`) add a subtle Fresnel rim
  (`pow(1 - N.V, botRimPower) * smoothstep(0, 0.35, N.L) * sunVisibility * dtsDiffuse * ambientOcclusion * botRimStrength`,
  defaults 3.5 and 0.14) tinted by the map's sky irradiance hue. Shaded backsides and shadowed areas receive zero rim.
- **Sun visibility sharing:** `RealtimeLambertModel.direct` writes the sun's combined visibility ratio (`lightColor`
  over unshadowed `baseColorNode`, including cascades, contact shadows, micro-shadow, static sun shadow and cloud
  shadows) to the TSL property `sunVisibility` so `material-reflection.ts` occludes environment reflections in shadow
  without extra shadow-map taps.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Shadow present and placed.** Fixed frame, known caster: mean luminance inside the caster's predicted shadow
   footprint (projected on the ground along the sun direction, computed in the test) is lower than outside by a
   stated ratio, and the footprint's centroid is within a stated distance of the prediction.
2. **Stability.** Moving the camera by sub-texel steps along a straight line for 60 frames: the count of pixels
   whose shadow state flips between consecutive frames, outside the moving silhouette, is zero.
3. **Static sun shadow against a CPU reference** on three grids (flat: no shadow; a wall: shadow length equals height
   over the sun's elevation tangent; a pit) and a bridge deck over flat ground (its shadow is on the ground), within 2
   of 255 against the same rays traced on the CPU; and a bake split into tiles at `rebake.frameBudgetMs` 0.25 equals
   one run in a single frame.
4. **No double darkening.** On terrain in real-time mode, the baked term's uniform reads as off in `describe()`.
5. **No recompile on a shot.** Firing and exploding 20 times in an agent-browser run leaves `renderer.info.memory`
   `programs` unchanged.
6. **Pool steal rule** as a pure test.

## Virtual shadow pages

Modern shadows keep a 512 × 512 R32F physical atlas for static casters beyond the cascades. Sixteen 128 × 128
pages address an unbounded grid in the sun’s orthographic plane. The camera requests a four-page-wide window centred
one cascade range ahead. Each frame fills the nearest missing page by tracing one closest hit per texel against the
match’s static BVH. A stationary window submits no more page work once resident. Each page records the first caster’s
light-space depth so elevated receivers can test their own depth. Four comparison taps filter across page boundaries.
Each missing tap falls back to the horizon bake. The atlas costs 1 MiB per active static world.

Moving the sun, changing the texel-size lever or replacing the static world invalidates page ownership. The existing
cascades handle moving casters in the near field. The atlas and fill kernel retire with their static world.

## Covers

- `apps/game/src/render-kit/stack/features/virtual-shadow.ts`
- `apps/game/src/render-kit/stack/features/virtual-shadow-pages.ts`

- `apps/game/src/render-kit/stack/features/sun-shadow-params.ts` what a level asks for, the rebuild rule, the
  `shadows` levers and the per-cascade values
- `apps/game/src/render-kit/stack/features/sun-shadows.ts` the cascades, the filters and the contact contribution
- `apps/game/src/render-kit/stack/features/contact-shadows.ts` the contact shadow march
- `apps/game/src/render-kit/stack/pipeline.ts` `setShadows`, `shadowTuning`, `setShadowTuning`
- `apps/game/src/render-kit/stack/graphics-settings.ts` applying the sun shadow after the frame
- `apps/game/src/scenes/match/validation/features/shadows.ts` the feature scene
- `apps/game/src/scenes/match/validation/features/shadows-layout.ts` its layout and probes
- `apps/game/src/render-kit/stack/features/ambient-bakes.ts` the static sun shadow bake and its blend (T-458)
- `apps/game/src/render-kit/stack/lighting-contributions.ts` chaining `getShadow` (T-458)
- `apps/game/src/render-kit/stack/features/local-lights/pool.ts` the sink, the steal rule, the packing and the falloff
- `apps/game/src/render-kit/stack/features/local-lights/params.ts` a level's local lights, the slot budget and the
  `localLights` levers
- `apps/game/src/render-kit/stack/features/local-lights/local-lights.ts` the pool, the light buffer and its draw
- `apps/game/src/render-kit/stack/features/local-lights/static-emitters.ts` the map's static emitters
- `apps/game/src/render-kit/stack/pipeline.ts` `setLocalLights` and the light buffer's draw in the frame
- `apps/game/src/scenes/match/world.ts` placing the map's static emitters
- `apps/game/src/scenes/match/validation/features/lights.ts` the `lights` feature scene and its frame check
- `packages/terrain-view/src/terrain-material.ts` diffuse-only real-time terrain material (`TerrainLambertModel`, T-517)
- `apps/game/src/render-kit/stack/realtime-lambert.ts` stylized real-time direct lighting (`RealtimeLambertModel`, T-517)
