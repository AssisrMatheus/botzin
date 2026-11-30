# Reflections

> **Status:** Built (T-459): every Reflection quality level, the water hook and the reflective materials. Measured values
> in [Reflections as built](#reflections-as-built-t-459).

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
| Planar reflection (`reflector()`)                                       | **`ultra`, as the miss fallback** | A full extra scene render per frame (`three-reflector` `ReflectorNode.js:458-612` in r187, was `:486-537`); UE reports 1.7 ms in a small mobile map and 23 ms in an open world (`ue-planar-docs`). The MVP map is small and low-poly, so it is affordable at half resolution with reduced content on the top tier                                                                                                                                                                                                                                                       |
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
(`three-reflector` `ReflectorNode.js:59-71`; r187: the options at `:64-72`, the render at `:595`). Its render is reduced: terrain and static props only, through a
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

The linear `screen` march as a TSL function the reflection pass evaluates per pixel. Written against r186 and not run;
the built pass is `features/reflections.ts` (below). r187 correction (T-459): `getViewPosition` and `getScreenPosition`
are at `PostProcessingUtils.js:33` and `:64` in r187, and both take the screen position in texture axes (`v` down);
inside a compute or quad pass the camera nodes (`cameraProjectionMatrix`) are not the scene camera's, so the built
pass reads its own render-group matrices.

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

## Reflective materials

Owner addition (2026-11-20, with the correction the same day): metal, glass and other glossy surfaces reflect too, and
the original's lack of reflection data must not leave them matte.

**What the original says.** Almost nothing. Of the 138 DTS materials in the converted shapes, 136 set `NeverEnvMap`
(flag bit 64, `extras.dts.dtsFlags` of each `work/converted/data/shapes/**/*.glb`, T-459 scan); the two that do not are
the whale (`wale`) and one bot debris skin (`skins\base.lmale`). The converter drops the reflectance and reflection-amount
arrays (`tooling/dts-to-gltf/src/shape.ts`, "not converted"), and the interiors carry no environment-map field. The
port's Classic shapes draw no environment map today, so Classic draws none, exactly as before.

**The rule.** The flag is a hint, not the gate. Each material is classed by its name (the texture it shows) through an
authored table; an unnamed DTS material the original leaves env-mapped falls in `env-mapped`; translucent, additive,
subtractive and self-illuminated materials (effects, glows) never reflect; everything else is matte. These are **this
port's Modern look values, not facts about the original**, chosen by viewing the textures (T-459 contact sheet of the bot,
weapon, station, plate, bridge and ship textures). Each class has a lever for its amount and its blur.

| Class               | Materials                                                                                                                                                                                  | Amount | Roughness | Direct Sun Spec (`str / r`) | SSR (`ultra`) | Why                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | --------- | --------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `painted-metal`     | the bots (`player`, `BOT_G202`), weapons, drones, pickups, `dirigible`                                                                                                                     | 0.06   | 0.75      | 0.08 / 0.55                 | No            | painted metal panels with bare trim; restrained satin highlight, cavity-masked, no grazing plastic rim (T-517)   |
| `plated-metal`      | `metalplate1/3/4/5`, `station`, `METWALL*`, `MRC_METWALL*`, `WALL_METAL_GREY`, `RIVETBOX`, `GROUND_METAL_01`, `GROUND_GRID`, `METAL_PLATEDARK`, `METAL_STITCH`, `METSUP01`, `M_BARRELSIDE` | 0.55   | 0.60      | 0.10 / 0.50                 | No            | scuffed steel plates and panels: cavity-masked rough satin, sky-cube only so `ultra` matches `low..high` (T-517) |
| `painted-structure` | `pipe1`, `platform`, `chimney`, `CONTAINER_BROWN`                                                                                                                                          | 0.03   | 0.85      | 0.03 / 0.75                 | No            | dull scuffed paint over metal with a whisper of direct sun highlight (T-517)                                     |
| `worn-metal`        | `ironbridge`, `steelship`, `metalplate2`, `metalrods`, `RUSTY_PLATES`, `CRUSTDOOR2`, `OLDPAINT1`, weapon `debris`                                                                          | 0.01   | 0.95      | 0                           | No            | rust and weathering: matte but for a faint, rough sky tint (T-517)                                               |
| `glass`             | `WIND-OWA`, `WIND-OWB`, `WINDOWS_METAL_GREEN`                                                                                                                                              | 0.30   | 0.15      | 0.30 / 0.12                 | Yes           | smooth window panes (`roughness <= 0.20`); neutral sky tint, no cavity mask, transparency untouched (T-517)      |
| `env-mapped`        | DTS materials without `NeverEnvMap` and no row (`wale`, `skins\base.lmale`)                                                                                                                | 0.06   | 0.60      | 0                           | No            | the original's own hint: a subtle rough sheen (T-517)                                                            |
| `matte`             | rock, wood, bones, foliage, brick, concrete, terrain, effects                                                                                                                              | 0      | —         | 0                           | No            | hand-painted diffuse                                                                                             |

The term is `F_rough x amount x cavity x specAO x shadowOcc x reflection( R, roughness ) x tint` added to the lit colour
before the fog (T-517):

- **Roughness-attenuated Fresnel** (Lagarde, _Moving Frostbite to PBR_): `F0 + (max(1 - roughness, F0) - F0) * (1 - cosTheta)^5`
  with `F0 = 0.04`, capping grazing reflectance on rough classes so bots and painted props never pick up a plastic rim.
- **Albedo cavity mask & tint:** non-glass classes mask the reflection by `smoothstep(cavityMin, cavityMax, luma(albedo))`
  (0.06 to 0.35 linear Rec. 709) and tint with `mix(1, albedo, albedoTint)` (default 0.55) instead of dividing out
  albedo darkness, so painted seams and rivets reflect nothing. Smooth `glass` skips the cavity mask and takes a neutral
  sky tint (`1`) so dark tinted window panes still reflect the sky.
- **Specular occlusion:** Lagarde specular AO `saturate((cosTheta + ao)^(2^(-16 * roughness - 1)) - 1 + ao)` from
  `ambientOcclusion` multiplied by `mix(1 - shadowOcclusion, 1, sunVisibility)` (default `shadowOcclusion` 0.65) from
  `RealtimeLambertModel`'s `sunVisibility`, keeping shadowed plates and contact creases free of bright sky glare.
- A self-fogging interior fades the term by its per-vertex haze like its lit colour.

**Per level.**

| Level     | Water                          | Reflective materials                                          |
| --------- | ------------------------------ | ------------------------------------------------------------- |
| `classic` | T-205's original               | none (the original's look)                                    |
| `low`     | sky cube (64)                  | sky cube                                                      |
| `medium`  | linear march, sky fallback     | sky cube                                                      |
| `high`    | pyramid march, sky fallback    | sky cube                                                      |
| `ultra`   | pyramid march, planar fallback | pyramid march on `glass` (`roughness <= 0.20`), sky cube rest |

Screen space on materials only at `ultra` and strictly for smooth classes at `roughness <= 0.20` (`glass`; T-517):
plated metal, painted metal, structures and bots sample the sky cube across `low`, `medium`, `high` and `ultra` so their
look stays consistent across tiers. The pre-pass marks only those smooth opaque pixels in its normal target's alpha. Cost:
see the measured table below.

## Reflections as built (T-459)

**The hook.** `world/liquid-reflection.ts` defines `LiquidReflection` (`radiance( R, roughness )`, `fresnelF0`,
`roughness`) and `ReflectiveSurface`. `createWater` keeps its Classic colour node and exposes `reflection.setReflection`:
no hook puts that very node back; a hook adds `F x radiance` (Schlick at the hook's F0, the flat surface's up normal) in
the linear domain, times the coverage, the Classic haze's `1 - haze` (0 haze under the Modern fog, which fogs the whole
output) and the eye-above flag. Water and acid reflect; lava does not (`liquidReflects`, a Modern look choice): its
surface is emissive molten rock under an opaque crust (world_4's `Magma_1` draws `lavapool` with `envMapUnderTexture
lavapool` and no over-surface environment map, `docs/research/all-maps.md`), so a Fresnel sky term on it would read as
water; its glow is the emissive phase's.

**The feature.** `features/reflections.ts`, owned by the pipeline (`pipeline.setReflections`, the graphics settings'
`reflections` step after `frame`; a scene attaches its surfaces and sky with `pipeline.reflections.attach`):

- **Sky source.** While Clouds quality is above `classic` (`clouds.kind` set, so `skySource` is `modern`), the
  reflections sample the Modern sky and clouds' `skyCube` frame input (T-460: the sky and the clouds, linear
  half float with box-filtered mips, the clouds' own cube, refreshed one face a frame) through `publishedSkyCube`. The
  reflection step runs after the clouds step, and a Clouds quality change rebuilds the reflections over the new source.
  The cube is scene-referred like the scene pass, and the reflection is added before the output transform (ADR 0051's
  curve), so the reflected sky takes the same curve as the sky seen directly; the water then fogs its whole colour,
  reflection included, as before. Otherwise `createSkyCube( size, far )`: a half-float `CubeRenderTarget` with mips and a `CubeCamera` that sees
  only layer 29, which the attached sky objects join (the map's Classic `sky.group`; the feature scene's dome). It
  renders on the level's first frame and every `skyRefreshFrames` frames. The sky phase hands its own cube through the same
  `SkyCubeSource` shape.
- **The march pass.** A `QuadMesh` into a half-float target at `reflections.scale` of the scene pass. Per pixel it
  intersects the view ray with the plane of the first reflecting surface (view space, render-group uniforms written
  once a frame from the camera), rejects it behind the opaque depth, reflects it, cuts it at the near plane, projects
  start and end, and marches: `screen` takes `maxSteps` jittered steps with one bisection, and a step that has passed
  the depth of the surface under the last step, over something farther, tests the one point where the ray met that
  depth (the ray crossed that surface's silhouette edge between the two steps: T-459 wave-B fix, below); `screen-hiz` walks the
  `depthPyramid` input cell by cell (one level finer on an overlap, one coarser on a miss; the hit thickness grows with
  distance, `thickness` metres at 10 m). A hit reads the scene pass's own colour texture, which still holds last frame's
  image while the water draws, at the hit reprojected through last frame's view-projection. It writes the colour and a
  weight (top/bottom `edgeFade`, sides `edgeFadeX`, the ray's last fifth); alpha -1 marks no visible water. The CPU twins
  are `reflection-march.ts`.
- **When it runs.** At the pipeline's top level, once a frame, before the scene pass (`beforeFrame`, T-463): the cube
  when due, the march pass, and at `ultra` the planar render. The planar render calls r187's reflector's own
  `updateBefore` there, its `updateBeforeType` set to none so the scene pass never runs it, with every liquid surface
  hidden (`ReflectiveSurface.object`) and every screen-anchored HUD material hidden (`hud-velocity.ts`
  `withoutScreenAnchored`).
- **The water's read.** An occlusion-aware bilinear fetch of the pass at the fragment (texels without water left out),
  mixed over the fallback by the hit weight: the sky cube along `R` at `roughness x (levels - 1)`, or at `ultra` the
  planar `reflector( { bounces: false, resolutionScale: planarScale } )` on the water plane.
- **Materials.** `stack/material-reflection.ts`: the shape (`ShapeMaterial`) and interior (`LightmappedMaterial`)
  materials register by class; while a level is built their `setupLighting` result gains the term and their program key
  a suffix (empty in Classic, so the Classic programs are unchanged). The class uniforms follow the levers once a frame.

**Levers (`reflections` group).** `edgeFade` 0.1, `edgeFadeX` 0.03, `maxDistance` 150, `thickness` 0.4, `fresnelF0`
0.02, `roughness` 0, `skyRefreshFrames` 30, `materialAmount` 1, `albedoTint` 0.55, `cavityMin` 0.06, `cavityMax` 0.35,
`shadowOcclusion` 0.65, `sunSpecGain` 1, `shapeWrap` 0.08, `botRimStrength` 0.14, `botRimPower` 3.5, and an amount and a
roughness per material class (the table's values).

**Not built.** The direction-indexed cube cache (deferred by the options table); velocity-based reprojection (the
camera reprojection is exact for static geometry, moving objects lag one frame); a per-surface plane (the march uses the
first reflecting surface's height: a map with water at two heights reflects correctly only on that one, the other falls
back to its fetch); the planar pass's reduced content (it renders the whole scene but the water); fog on the march hit
beyond what the scene colour holds; puddles (rain maps, `time-of-day-weather.md`).

**Measured (T-459).** `?feature=reflect`, pose `low`, 2560x1440, RTX 3070 (`nvidia/ampere`), 240 frames per level in
one page (`work/t-459/run2/feature-reflect/perf.<level>.json`), GPU frame p50 against `classic` (0.358 ms); copied into
`reflectionQuality.json`'s cites:

| Level    | Frame p50 | On minus classic | Main passes (p50)                                                                                                     | Budget (above) |
| -------- | --------- | ---------------- | --------------------------------------------------------------------------------------------------------------------- | -------------- |
| `low`    | 0.377 ms  | +0.02 ms         | the sky cube's refresh (every 30 frames)                                                                              | 0              |
| `medium` | 0.523 ms  | +0.17 ms         | march 0.085 ms (12 steps, 0.5 scale), pre-pass 0.021 ms                                                               | 0.2 ms         |
| `high`   | 0.742 ms  | +0.38 ms         | march 0.179 ms (64 iterations, 0.5), pyramid about 0.09 ms, pre-pass 0.021 ms                                         | 0.4 ms         |
| `ultra`  | 1.335 ms  | +0.98 ms         | (first values: march with materials 0.606 ms at 128 and full scale, planar 0.019 ms); now 0.59 ms per pass sum, below | 1.0 ms         |

**Ultra re-measured (T-459 attempt 2).** Whole-frame deltas under vsync over-read `ultra` (+1.26 ms on the first final
tree). From the Inspector's per-pass timestamps (p50, `work/t-459/run5` to `run8`, Clouds quality `high`): at the first
values (scale 1, 128 iterations, planar 0.5) the march with the materials took 0.75 to 0.81 ms, the pyramid about
0.25 to 0.39 ms, the pre-pass 0.07 to 0.10 ms and the planar pass 0.05 ms, 1.13 to 1.35 ms in all. Halving the
iterations alone changed nothing (0.81 ms at 64): the march's cost is per pixel, not per iteration. `ultra` is now
scale 0.75, 96 iterations, planar 0.25: march 0.33 ms, pyramid 0.20 ms, pre-pass 0.045 ms, planar 0.021 ms, **0.59 ms**
(`run8`; an earlier run at scale 0.75 and 128 iterations read 1.01 ms on busier clocks).

Every level is inside the page's budget. At `ultra` the march runs at full scale for the water and the marked
reflective pixels together, so the material reflections cost no extra pass; the frame's largest share is the full-scale
march itself. The planar pass is cheap here (a small scene) and grows with the map's content.

**The black scene at `ultra` (T-459 wave-B fix).** With Reflection quality `ultra` and a temporal resolve (TRAA) or
Ultra depth of field, world_1, swamp and metalworld_2 drew a black scene, and the page stayed black until a later
settings rebuild. The harness's console (`modern-console.ts`) showed every frame failing validation: `Destroyed texture
[2560x1440 RGBA16Float] used in a submit`. r187's reflector renders the mirrored scene from its `updateBefore`, which ran
nested in the scene pass while the water drew: the resolve's rebuild of the scene pass's attachments (MSAA off, MRT
`velocity`) destroyed the colour texture that the nested render's state still submitted. Driving the planar render at the
top level removed it (`work/t-450/fix-a/item1-before-after.png`), and showed a second fault the black frames had hidden:
the screen-anchored HUD materials carry an MRT override (`output`, `velocity`) while velocity is written, and in the
reflector's single unnamed target it compiled to an empty WGSL output struct (`structures must have at least one
member`); they are hidden in the planar render, which they do not belong in.

**The `medium` mirror (T-459 wave-B fix).** The pole's mirror run ended 9 rows short of the predicted row (283 against
292, bound 8). The cause is geometric: 12 equal steps over the ray's on-screen span put about one step in 24 rows of the
540-row check frame; near the pole's top the last step in front of the pole and the next step, already over the sky
behind the top, both miss, so every reflected ray that meets the pole within one step of its top was lost. The CPU twin
showed it (`reflections.test.ts`, "oracle 1 at `medium`": the run ended 4 rows of 108 short for every jitter) and the
silhouette-edge test above closes it on the CPU and the GPU: the run ends at 290 (`work/t-450/fix-a/reflect-after`),
`item2-medium-pole.png` (before left, after right).

The frame checks (`check.<level>.json`): the pole's mirror run ends at row 286 (`medium`), 291 (`high`, `ultra`) against
the predicted 292 of 540; no black pixel in the bottom and side bands (darkest 59 to 70); the reflective sphere gains
1.4 to 2.1 levels and the glass pane 9.3 to 14.0 levels of luma against the same frame with `materialAmount` 0, none in
Classic. Frames viewed: the mirror images sit under their objects, the sky fallback has no edge band, `medium` shows the
12-step march's dither along the shore line.

## Covers

- `apps/game/src/render-kit/world/liquid-reflection.ts` the reflection hook of a liquid surface
- `apps/game/src/render-kit/stack/features/reflection-params.ts` the setup per level, the plan, the levers, the class tuning
- `apps/game/src/render-kit/stack/features/reflection-march.ts` the CPU marches, the pyramid and the mirror arithmetic
- `apps/game/src/render-kit/stack/features/reflections.ts` the sky cube, the march pass, the hooks and the feature
- `apps/game/src/render-kit/stack/features/reflective-materials.ts` the authored reflective-material table
- `apps/game/src/render-kit/stack/material-reflection.ts` the reflective materials' term and the pre-pass marker
- `apps/game/src/scenes/match/validation/features/reflect.ts` the reflection feature scene and its frame check
