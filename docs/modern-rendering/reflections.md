# Reflections

> **Status:** Planned

What the water reflects, and how, on each tier; and whether anything other than water reflects. The water's own
shading (its colour, transparency and the original's environment map) is Classic's, ported in T-087
(`research/sky-water.md`); this page specifies only what the Modern preset adds to it. Tier values are in
[`quality-tiers.md`](quality-tiers.md).

## Reasoning

**Water is the one large reflector.** The MVP maps have a water plane (`WaterBlock`) and no metal or polished
surfaces; materials are hand-painted diffuse textures with no roughness or metalness maps. Screen-space reflection
on everything, the usual reason for an SSR pass, has nothing to act on here. So this page is mostly about water.

**What the reference does** (`cap-*`, frame14144 and frame79782; full analysis in
[`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), section 1):

- **No planar reflection.** Neither water frame renders the scene a second time; the only scene-like renders before
  the main pass are the shadow cascades and an 87x87 sky cube.
- **Screen-space rays over a depth pyramid.** One compute pass marches reflection rays through a 12-level min/max
  depth pyramid of the pre-pass: each step jumps to the edge of the current pyramid cell, goes one level finer when
  the ray may hit inside the cell and one coarser when it cannot, up to 256 iterations; thickness is the depth range
  inside the cell, not a constant. Hits read the scene colour; misses and the screen's top and bottom 10% fade to
  the sky cube.
- **Results cached by direction.** The ray results are written into a 703x703x6 half-float cube indexed by
  **reflection direction**, with a mip chain. The water shader reads it once per pixel at a mip chosen by
  roughness. Rays per frame are fixed by the cube's size, not by the screen's; texels keep their last colour until
  overwritten, which smooths the result without any temporal anti-aliasing.
- **Sun glints are analytic**: a lobe around the reflection vector from a small precomputed table, at a very high
  radiance, so bloom makes the halo. They do not come from the reflection.
- **Roughness from wave slope variance**, taken from the wave texture's mip chain, so distant water turns broadly
  glossy instead of sparkling.
- Schlick Fresnel with `F0 = 0.02`.
- Cost: the reflection compute is 0.27 to 0.28 ms; water as a whole about 1.2 ms with water over most of the screen.

**The lesson for the port:** a shipping game with large flat water and a look the owner wants skips the planar pass
and gets its reflections from screen space plus a sky fallback. The planar pass is the single most expensive thing
avoided. The port follows that on every tier, and keeps a planar reflection only as the `ultra` refinement for the
one thing screen space cannot show: hills above the top of the screen reflected in water at the bottom of it.

## Options considered

| Option                                                                  | Verdict                           | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sky only (environment lookup + Fresnel)                                 | **`low`**                         | Free. It is what Classic's environment-mapped water already approximates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Screen-space march in the water shading, linear steps                   | **`medium`**                      | 12 to 16 steps per water pixel at reduced resolution; the published water example is 2 ms at 1080p on a 2012 laptop GPU with 25 steps (`mcguire-2014-ssrt`)                                                                                                                                                                                                                                                                                                                                                                                                             |
| Screen-space march over a min/max depth pyramid                         | **`high`, `ultra`**               | The reference's method. Cell-sized steps make long rays cheap and exact at pixel level (`stachowiak-2015-sssr`, `cap-*`)                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Direction-indexed reflection cube cache                                 | Deferred                          | The reference's way to make the result stable and pre-filtered without temporal AA. It adds a cube, a mip chain and a scatter-write compute pass; worth it only if the per-pixel march is noisy on the spatial tiers. Measured first, then decided                                                                                                                                                                                                                                                                                                                      |
| Planar reflection (`reflector()`)                                       | **`ultra`, as the miss fallback** | A full extra scene render per frame (`three-reflector` `ReflectorNode.js:486-537`); UE reports 1.7 ms in a small mobile map and 23 ms in an open world (`ue-planar-docs`). The MVP map is small and low-poly, so it is affordable at half resolution with reduced content on the top tier                                                                                                                                                                                                                                                                               |
| `ssr()` post pass (`SSRNode`)                                           | Not for water                     | It works on an opaque G-buffer, skips non-metals unless told otherwise, and needs metalness and roughness attachments the materials do not have (`three-ssr`). Water is drawn transparent, after the opaque pass                                                                                                                                                                                                                                                                                                                                                        |
| World-space mirror ray per pixel, shaded from probes (`heckel-gi-2026`) | Not chosen                        | One reflected ray per pixel against the scene, lit at the hit by the sun and the GI probes, the sky on a miss, weighted by Schlick Fresnel and `( 1 - roughness )^2`. It shows what is off screen, but it is per-frame ray tracing for a reflection, which the owner's rule excludes (screen space first; rays only for GI, low ray counts and bakes, 2026-11-17, [`index.md`](index.md)). The published form also has one bounce and no roughness blur (its author: "NOT GGX roughness blur or a full rough BRDF"). Off-screen content stays the planar fallback's job |
| `ssr()` for other surfaces                                              | Not now                           | Nothing in the maps is glossy. Revisit if a map adds ice or wet stone, as an `ultra` option                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Specification

### What the water shader gets

The water material ported for Classic (`apps/game/src/render-kit/world/water.ts`) keeps its colour, transparency and
blending. Modern does not copy it (ADR 0018 Decision 2.2: Modern adds only through hooks, never a second copy of a
material). The water feature therefore defines **one hook**, a reflection node, that the water material reads when
it is set and ignores when it is not:

```text
reflection( reflectDir, roughness )  ->  linear RGB radiance arriving along reflectDir
water radiance += F( cosTheta ) x reflection( R, roughness )      only when the hook is set
```

with `F` Schlick at `F0 = 0.02` (`cap-*`; the textbook value for water). Classic leaves the hook unset, so the
Classic readback is unchanged.

`roughness` is the wave normal's variance where the water's normal comes from a texture mip chain, else a
constant. It is the same idea as the reference's slope-variance roughness and keeps distant water from aliasing on
the spatial tiers.

### `reflections.water`: the tiers

| Value           | `reflection( R, roughness )`                                                                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sky`           | The sky cube, sampled along `R` at a mip from roughness                                                                                                                             |
| `screen`        | A linear screen-space march along `R` against the pre-pass depth; on a hit, last frame's scene colour at the hit; on a miss or near the screen's top and bottom edges, the sky cube |
| `screen-hiz`    | As `screen`, but the march walks the depth pyramid                                                                                                                                  |
| `screen+planar` | As `screen-hiz`, but a miss reads the planar reflection texture at the pixel's screen position instead of the sky                                                                   |

**The sky cube.** A small cube (64 to 128 per face, half-float, with mips) rendered by the port at load from the
Modern sky ([ADR 0025](../adr/0025-modern-sky.md), accepted with conditions R1 to R9) plus the clouds
([`clouds.md`](clouds.md), section 9), kept current for the wind as that section says, and re-rendered once on a
sky-state change (a `LIGHTING_DEPENDENTS` ([`lighting-rebakes.md`](lighting-rebakes.md)) entry). It is also the source of the sky ambient's shape
([`global-illumination.md`](global-illumination.md), "Sky ambient"), so it is one shared resource of the lighting
feature. Its mips are a box-filtered chain (`mipmapsAutoUpdate`). The sky library's own PMREM runs after each of its
cube bakes, at load and on a sky-state change, never per frame, and the port does not read it (ADR 0025 R2;
[`time-of-day-weather.md`](time-of-day-weather.md), "1.4 The sky (ADR 0025, with its review's conditions)").

**The screen-space march**, for one water pixel:

1. Rebuild the water point's view position `P` from its own depth (the water writes depth), and its view-space
   normal `N` from the water's normal.
2. `R = reflect( V, N )`. If `R` points down into the water (back below the surface after the normal's wobble),
   flatten it onto the horizon first, as the reference does; a wave normal can otherwise send rays into the ground.
3. If `R` points away from the camera's view (toward the screen's bottom edge, or behind the camera), skip to the
   fallback: rays that leave the screen cannot hit.
4. Project `P` and `P + R x maxDistance` to screen space and march between them:
   - `screen`: `steps` linear steps, start offset by the shared jitter ([`raymarching.md`](raymarching.md)), with a
     thickness that grows with distance (`mcguire-2014-ssrt`); one refinement step between the last miss and the first
     hit.
   - `screen-hiz`: start at a coarse level of the depth pyramid; step to the exit of the current cell; if the ray's
     depth range overlaps the cell's min and max, go one level finer, else one level coarser; stop at level 0 with
     an overlap (hit) or after `maxIterations`. Thickness is the cell's depth range.
5. Hit: read `scenePass.getPreviousTextureNode( 'output' )` at the hit's position reprojected with the hit's
   velocity (last frame's lit colour, `stachowiak-2015-sssr`). Fade it toward the fallback over the top and bottom
   `edgeFade` of the screen and with ray length.
6. Mix with the fallback by the fade.

It runs in its own reduced-resolution pass over the water's screen area, not inside the water's fragment shader:
water is drawn after the opaque pass and its fragments overdraw (the mesh is tiled), and a march per overdrawn
fragment is wasted. The pass writes a reflection texture at `scale`; the water material samples it at its screen
position (`reflection` then reads that texture when `R` is within the mirror's range, which for a near-flat plane is
every pixel). This is the reference's deferred-water idea, applied to the reflection only.

**Puddles on rain maps** (iceland, `high` and `ultra`) are a second consumer of the water reflection: where a
load-time mask marks concave terrain, the surface blends to water (roughness 0, F0 0.02, flat normal) and reads the
sky cube and this screen-space reflection ([`time-of-day-weather.md`](time-of-day-weather.md), "4.3 Wet ground and fog (rain maps
only)").

**The depth pyramid** is a shared resource, built in compute from the pre-pass depth: level 0 is the depth at the
pre-pass's size, each level stores the minimum and maximum of a 2x2 block of the level below (two channels,
half-float). It exists when a consumer needs it: the `screen-hiz` water reflection now, and later AO (a depth mip
chain is what makes the AO papers' sample counts affordable, `mcguire-2012-sao`, `intel-xegtao`). It is a 2D compute
job ([`compute-and-threads.md`](compute-and-threads.md)), one dispatch per level, and in the reference it costs
0.1 ms (`cap-*`, frame3532 pass 8, drawn there as 12 full-screen draws).

**The planar fallback (`ultra`).** `reflector( { resolutionScale, bounces: false } )` on the water's plane
(`three-reflector` `ReflectorNode.js:59-71`). Its render is reduced: terrain and static props only, through a
dedicated camera layer; no bots, particles or water; shadows not re-sampled (its materials read the same shadow
maps, rendered once). Because it serves misses only, its resolution can be low: 0.5 is the starting point.

### Sun glints

Kept separate from the reflection, as the reference does: the sun is a directional light, and the water's specular
response to it is a narrow lobe around `R` with the sun's colour and the shadow term, at high radiance, so that
bloom produces the halo. In three.js this is the water material's own specular term under the real-time sun; no
reflection tier is needed for it. The width of the lobe follows the same `roughness`. That makes glints work even on
`low`, where nothing else is reflected, which matters for the look: the sun on water is the most visible reflection
in the reference frames.

### Parameters

| Parameter                   | Meaning                                               | Range                                          | Apply     |
| --------------------------- | ----------------------------------------------------- | ---------------------------------------------- | --------- |
| `reflections.water`         | Tier of water reflection                              | `sky`, `screen`, `screen-hiz`, `screen+planar` | `rebuild` |
| `reflections.scale`         | Resolution of the reflection pass                     | 0.25 to 1                                      | `rebuild` |
| `reflections.steps`         | Linear march steps (`screen`)                         | 8 to 32                                        | `live`    |
| `reflections.maxIterations` | Pyramid walk cap (`screen-hiz`)                       | 32 to 256                                      | `live`    |
| `reflections.maxDistance`   | Ray length, metres                                    | 20 to 500                                      | `live`    |
| `reflections.edgeFade`      | Fraction of the screen height faded at top and bottom | 0 to 0.25                                      | `live`    |
| `reflections.planarScale`   | Planar fallback resolution                            | 0.25 to 1                                      | `rebuild` |
| `reflections.skyCubeSize`   | Sky cube face size                                    | 32 to 256                                      | `rebuild` |
| `water.fresnelF0`           | Fresnel at normal incidence (look value)              | 0.02 to 0.05                                   | `live`    |

### Code sketch

The linear `screen` march as a TSL function the reflection pass evaluates per pixel. Written against the installed
r186 API; not run. `getViewPosition` and `getScreenPosition` are r186's (`three-pp-utils`
`PostProcessingUtils.js:18-117`).

```ts
import {
  Break,
  cameraProjectionMatrix,
  cameraProjectionMatrixInverse,
  float,
  Fn,
  getScreenPosition,
  getViewPosition,
  If,
  int,
  Loop,
  mix,
  normalize,
  reflect,
  smoothstep,
  uniform,
  vec4
} from 'three/tsl';

/** Live values of the linear march. */
export const marchUniforms = {
  edgeFade: uniform(0.1),
  maxDistance: uniform(150),
  steps: uniform(16, 'int'),
  thickness: uniform(0.4) // metres at 10 m, grown linearly with view distance
};

/**
 * One reflection sample for a water pixel at `uv`: returns rgb and, in alpha, how much of it came from the scene
 * (1) rather than the fallback (0). `depth` is the pre-pass depth, `normal` the water's view-space normal,
 * `previous` last frame's lit scene colour, `fallback( R )` the sky cube or planar lookup.
 */
export const screenSpaceReflection = Fn(
  ([uv, depth, normal, previous, fallback, jitter]) => {
    const { edgeFade, maxDistance, steps, thickness } = marchUniforms;
    const origin = getViewPosition(
      uv,
      depth.sample(uv).r,
      cameraProjectionMatrixInverse
    );
    const view = normalize(origin);
    const ray = reflect(view, normal).toVar();
    // A wave normal can send the ray below the horizon: flatten it (the reference does the same).
    ray.y.assign(ray.y.max(0.01));

    const sky = fallback(ray);
    const result = vec4(sky, 0).toVar();

    const end = origin.add(ray.mul(maxDistance));
    const startUv = uv;
    const endUv = getScreenPosition(end, cameraProjectionMatrix);
    const stepCount = float(steps);

    Loop({ end: steps, start: int(0), type: 'int' }, ({ i }) => {
      const t = float(i).add(jitter).add(1).div(stepCount);
      const sampleUv = mix(startUv, endUv, t);
      If(
        sampleUv.x
          .lessThan(0)
          .or(sampleUv.x.greaterThan(1))
          .or(sampleUv.y.lessThan(0))
          .or(sampleUv.y.greaterThan(1)),
        () => {
          Break();
        }
      );
      // Perspective-correct depth along the ray: interpolate the view position, not the screen depth.
      const rayPoint = mix(origin, end, t);
      const scenePoint = getViewPosition(
        sampleUv,
        depth.sample(sampleUv).r,
        cameraProjectionMatrixInverse
      );
      const behind = scenePoint.z.sub(rayPoint.z); // > 0 when the ray is behind the scene surface
      const tolerance = thickness.mul(rayPoint.z.negate().div(10).max(1));
      If(behind.greaterThan(0).and(behind.lessThan(tolerance)), () => {
        // Fade near the top and bottom of the screen, where the next pixel would be off screen.
        const edge = smoothstep(0, edgeFade, sampleUv.y).mul(
          smoothstep(0, edgeFade, float(1).sub(sampleUv.y))
        );
        result.assign(
          vec4(mix(sky, previous.sample(sampleUv).rgb, edge), edge)
        );
        Break();
      });
    });

    return result;
  }
);
```

`fallback` is a TSL function passed in by the feature: the sky cube lookup, or on `ultra` the planar texture. The
pyramid walk replaces the loop body and keeps the same inputs and output.

## Cost

| Item                                        | Value                                                                                                                                  | Source                                  |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Reflection compute in the reference         | 0.27 to 0.28 ms at 2720x1288, RTX 3070                                                                                                 | `cap-*`, frame14144 p62, frame79782 p64 |
| Whole water in the reference                | 1.2 ms, water over most of the screen                                                                                                  | `cap-*`                                 |
| Linear SSR, 25 steps, 1080p                 | 1.2 ms on a GeForce Titan, 6.4 ms on a GeForce 650M; rippling water 2 ms on the 650M                                                   | `mcguire-2014-ssrt`                     |
| Stochastic SSR with a pyramid, 1600x900 PS4 | 2.2 ms with every pixel reflective                                                                                                     | `stachowiak-2015-sssr`                  |
| Planar reflection                           | One more scene submission at `planarScale`; UE 1.7 ms (small mobile map) to 23 ms (open world)                                         | `ue-planar-docs`                        |
| Memory                                      | Reflection target at `scale`; sky cube 128^2 x 6 half-float with mips under 1 MB; pyramid about 1.33 x a half-float RG of the pre-pass | (arithmetic)                            |

Budget share (proposal, [`frame.md`](frame.md)): 0 on `low`, 0.2 ms on `medium`, 0.4 ms on `high`, 1.0 ms on
`ultra` including the planar fallback. Water covers a variable part of the screen; the budget is for the frame with
the most water in the MVP map's camera paths.

## Pitfalls

- **Reflections of the water itself.** The march reads the pre-pass depth, which does not contain water (water is
  transparent and not in the pre-pass). A ray cannot hit the water surface, which is correct.
- **Bots standing in water.** Their submerged part is under the surface in depth; the march can hit their visible
  legs from the water surface near them, which is right, but a thin pole can be skipped by linear steps; the pyramid
  walk does not skip.
- **One frame of lag.** Reflected colour is last frame's. A muzzle flash appears in the reflection a frame late;
  invisible at 60 fps.
- **Top-of-screen misses.** The reflection of a hill whose top is off screen is cut off. The edge fade hides the cut
  on `screen` and `screen-hiz`; only `screen+planar` fills it.
- **Fog.** The scene colour read at a hit is already fogged at the hit's distance from the camera, not from the
  water. The error is small for the water near the camera, where reflections are visible. The reference makes the
  same approximation.
- **A miss is the sky, never black.** Every tier ends a missed ray in the sky lookup. `heckel-gi-2026` shows the
  failure when it does not: its traced reflections stayed black on misses until a sky pass was added.
- **Classic untouched.** The hook is unset in Classic; the T-091 readback guards it.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Hit placement.** A test scene with a coloured pole standing in the water: in the reflection pass's output, the
   pole's reflected colour appears in the pixel column of the pole, below the waterline, mirrored, within a stated
   pixel tolerance of the analytic mirror position.
2. **Fallback.** Camera tilted so the reflected direction leaves the screen: every water pixel's reflection equals
   the sky cube lookup within 2 of 255.
3. **Pyramid equals linear.** On a static frame, `screen-hiz` with a high iteration cap and `screen` with 128 steps
   agree on hit or miss for at least a stated fraction of water pixels.
4. **Classic.** The water's Classic readback is within 1 LSB with the feature module loaded and the preset Classic.
