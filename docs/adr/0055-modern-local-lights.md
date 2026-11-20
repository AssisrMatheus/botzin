# 0055. Modern local lights: one falloff on both paths, a fixed per-light pool at `low`, the light buffer as irradiance

- **Status:** Proposed (re-architect, T-463, 2026-11-20); needs the independent review
- **Date:** 2026-11-20

## Context

[`lighting-shadows.md`](../modern-rendering/lighting-shadows.md) section 5 specifies the Modern local lights: a pool of
`lights.maxLocal` lights fed by presentation events, `DynamicLighting` at Shadow quality `low` (no pre-pass), the
screen-space light buffer of instanced rectangles from `medium` up, read by the scene pass as irradiance through the
`lighting` seam, and an oracle that the two paths agree "within a stated margin at three distances". It gives the
buffer the reference's window `( 1 - saturate( ( d - r0 ) / ( r1 - r0 ) ) )^2` and the pool three.js's inverse square
with a `distance` cutoff, noting the two only "roughly agree".

Evidence read for T-463:

- The original's lights are stock GL point lights: `GL_CONSTANT_ATTENUATION 0`, `GL_LINEAR_ATTENUATION 1`,
  `GL_QUADRATIC_ATTENUATION 0`, no cutoff (`vendor/tge14/$HWNDPARENT/engine/sceneGraph/lightManager.cc:274-288`); the
  radius only picks lights (`scoreLight`). `HYPOTHESIS` for the binary (stock code). The datablocks give colour and
  radius only (`lightColor`, `lightRadius`, `lightStartRadius`, ...; `emissive-decisions.json`).
- r187 `DynamicLighting` (`examples/jsm/lighting/DynamicLighting.js`) is a `renderer.lighting` replacement; its lights
  node is per scene, and r187 keys every render object by its lights node (`RenderObjects.js` `get`), so switching
  `renderer.lighting` at a level change builds a full second set of render objects and leaves the old set until each
  material or geometry is disposed (the wave-A leak class, 44 MB per switch).
- r187 `getDistanceAttenuation` (`src/nodes/lighting/LightUtils.js:13-25`) is `max( d^decay, 0.01 )^-1 x saturate( 1 -
( d / cutoff )^4 )^2`, the function every three.js point light uses; it is a TSL `Fn` the light buffer's fragment can
  call.
- `NodeMaterial.setupLights` (r187 `NodeMaterial.js:1034-1044`) turns a context `getGI` result into an
  `IrradianceNode`; the Lambert/Phong model adds `irradiance x BRDF_Lambert` to the indirect diffuse, the same product a
  point light adds to the direct diffuse with its `N.L` folded in.

## Decision

1. **One falloff.** Both paths use r187 `getDistanceAttenuation` with the datablock's radius as the cutoff and one
   `decay` (lever `localLights.decay`, default 1: the stock GL linear attenuation). The pool's `PointLight`s get it from
   three.js; the light buffer calls the same `Fn`. The reference's `r0` window is not used. Intensity is the datablock
   colour times `localLights.gain` (default pi: three.js divides diffuse by pi, the GL light does not, as for the sun,
   `REALTIME_LIGHT_INTENSITY`).
2. **`low`: a fixed pool on three.js's per-light path**, not `DynamicLighting`. The level creates `maxLocal` plus its
   static share of `PointLight`s once; an idle light has intensity 0, so a shot never changes the light set or a shader
   key. A level change replaces the set (lit materials rebuild once, as for any level change).
3. **`medium` and up: the light buffer** as specified (instanced rectangles over each light's sphere after the
   pre-pass, additive into an `rgba16float` target at `localLights.bufferScale` of the drawing buffer, Lambert from the
   pre-pass normal), drawn by the pipeline once a frame before it renders, outside every pass, and read by opaque lit
   materials as a plain texture through `getGI` (slot `gi`), so it is indirect diffuse: AO scales it, as it scales the sky ambient (r187
   `PhongLightingModel.js:87-93` multiplies the indirect diffuse by `ambientOcclusion`).
4. **The steal rule** fills slots by kind then score: strike flashes only in their two reserved slots (buffer levels;
   the weather phase of T-450 submits them), then events (explosion over projectile over item, the dimmest of a kind first), then static
   emitters in their own budget (`localLights.staticShare` of `maxLocal`), which events never take. It is recomputed
   from the frame's submissions every frame; no slot persists.
5. **Producers submit, never the simulation.** The scene lighting owns a submission sink (`localLights`); the effects
   and the items submit their lights while it is active and keep the Classic `PointLight`s dark; at Shadow quality
   `classic` nothing is built and the Classic lights are exactly today's.

## Why

- **The window of the reference** (`r0`, `r1`) against **three.js's falloff**: the reference window cannot be given to
  a three.js `PointLight`, so the two paths would only roughly agree, and the oracle would need a margin wide enough to
  hide a real difference. One function makes agreement exact up to the buffer's resolution and precision (measured:
  at most 1 of 255 at seven ground probes, `work/t-463/check-medium/`), and keeps a datablock radius meaning the same on
  every level. The reference's flat core (`r0`) is a look the `decay` lever approaches (decay 0 is a flat windowed disc).
- **`DynamicLighting`** for `low`: its point is that a changing light count does not recompile; a fixed pool never
  changes its count, so the per-light path already gives that, without replacing `renderer.lighting` (a per-scene lights
  node that keys every render object, and a second render-object set per switch to release by hand). Its uniform loop
  would be cheaper than unrolled lights at a large pool; at `low` (4 + 2 lights) the difference is a few lights per
  fragment. Revisit if a level puts many lights on the per-light path.
- **Irradiance through `getGI`** against **adding the buffer to the direct term**: the seam has no direct-light hook
  (r187 calls `getShadow` only for a light that casts, and `getSunTerm` is per light); `getGI` needs no material change,
  and the reference also feeds its light buffer as irradiance. The cost is that AO darkens local light; with AO at its
  levels the reference does the same.
- **Drawing the buffer before the pipeline renders** against **a node drawn from the scene pass** (an `updateBefore`
  node read through `passTexture`, as r187 `SSSNode`): nested in the scene pass's render, the draw inherited the scene
  pass's `lighting` context, its lit quad material bound the buffer's own target while drawing into it, and WebGPU
  refused the command buffer every frame; with the context reset, the nested draw still pulled the pre-pass and the
  sun's cascades into the scene pass on `world_4` and left the output quad drawing into a pass target. Measured both on
  the real GPU ([`lighting-shadows.md`](../modern-rendering/lighting-shadows.md#local-lights-as-built-t-463)). The top
  level has neither problem; the price is that the buffer draws even when no material reads it this frame (0.03 ms).
- **Recomputing slots each frame** against **persistent slots with steal**: the result set is the same (the best by
  kind and score), the code is pure and tested, and nothing allocates; flicker from ties is bounded to equal lights.

## Consequences

- `pool.ts` `distanceAttenuation` mirrors r187's function for the tests and the frame check; a three.js upgrade that
  changes `getDistanceAttenuation` must update it (the `lights` feature scene's check fails if they drift).
- Transparents (particles, water) take no local light: the port's particle and water materials are unlit, and the pool
  exists only at `low`. A lit transparent material later needs the pool at every level (section 5's cap of 4).
- Lit materials that are not opaque-lit (MeshBasic shapes, the Classic-lit DTS materials in the baked model) take no
  local light; in the real-time model every lit material does.
- The light buffer is published as the frame input `localLights` for probe GI and the fog volume (later phases of
  T-450); the static emitters as `pipeline.localLights.statics()`.
