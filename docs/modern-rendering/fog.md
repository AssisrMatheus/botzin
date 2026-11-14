# Fog

> **Status:** Planned

The Modern fog model, a short list of fog **layers**, and the per-fragment evaluator that draws it on the tiers
without the fog volume, plus the underwater mode. On `high` and `ultra` the same layers are drawn by the fog volume,
which adds sun shadowing and light shafts ([`volumetrics.md`](volumetrics.md)); both read one model, as ADR 0015
Decision 6 requires. Tier values are in [`quality-tiers.md`](quality-tiers.md).

## Reasoning

**Fog carries most of the reference look.** Of the eight reference frames, five are defined by their fog: the pink
harbour haze, the coloured forest fog, the vista hazing toward the sun, and the two underwater frames
([`reference-frame.md`](reference-frame.md)). Fog is what gives distance, mood and time of day to hand-painted scenes.

**What Classic has.** The original's fog is linear in distance between a start and the visible distance, with a grey
colour, blended in the 8-bit encoded domain, plus the sky's fog bans (`research/sky-water.md`, `world-fog.ts`, T-089,
T-105). It has no height dependence and no sun direction. Classic keeps it, exactly.

**What the reference has** (`cap-*`;
[`research/capture-fog-volumetrics-underwater.md`](research/capture-fog-volumetrics-underwater.md), sections 1, 2
and 5):

- **All of its fog is one froxel volume.** No forward shader computes fog analytically per pixel. Opaque surfaces
  are fogged by one full-screen pass reading the volume; transparents, particles and water each read it once in their
  own shaders.
- **The fog is described as a list of 3 to 6 layers.** Each layer has a start distance, a density, a growth of
  density with distance, a floor and a ceiling height falloff (each one exponential), an ambient colour, a sun colour
  and weight, an anisotropy (a row of a phase-function table), a coupling that thins the fog in shadow, and optional
  drifting 3D noise. The five scenes' looks come from such lists: a thin sky-coloured layer, a dense band at the
  horizon from 3 km, and a blue layer growing with distance in the park; two noisy pink and orange layers at the
  harbour; one dense blue-green layer underwater.
- **The same layers fog the sky cube**, marched in 16 steps, so reflections and probe lighting see the same haze.
- **Underwater is only a different layer list**, plus a screen-edge wobble in the final composite.

**What three.js r186 gives.** `fog( color, factor )` with three factor functions (`three-fog-src` `Fog.js:40-97`).
Its `exponentialHeightFogFactor` uses only the shaded point's height and view depth, ignores the camera's height,
and is not the integral of a height density along the view ray
([`research/volumetrics-fog-godrays-raymarching.md`](research/volumetrics-fog-godrays-raymarching.md), section 3).
The Modern fog is therefore its own TSL code, installed through `scene.fogNode` and the `FogModel` seam.

**So the design is:** adopt the reference's layer list as the one fog model; draw it with the volume where the
volume is affordable (`high`, `ultra`, as the reference does) and with a per-fragment evaluator of the same layers
where it is not (`low`, `medium`). The evaluator has no shadows, so it cannot draw shafts; it matches the volume's
unshadowed result, so a tier change alters shafts, not the fog's colour or density.

## The model: a layer list

### One layer

At a point at distance `r` along the view ray, at world height `h`, layer `k` has extinction (per metre)

```text
sigma_k( r, h ) = ramp_k( r ) x density_k x growth_k( r ) x floor_k( h ) x ceiling_k( h )

ramp_k( r )    = saturate( ( r - start_k ) / rampLength )                fog begins at a distance
growth_k( r )  = 1 + g_k x ( r / R )                                     denser with distance (R = the fog's range)
floor_k( h )   = min( 1, exp(  a_k x ( h - floor_k  ) ) )                thins below a height
ceiling_k( h ) = min( 1, exp( -c_k x ( h - ceiling_k ) ) )               thins above a height
```

and in-scatters, toward the camera, the radiance

```text
S_k = sigma_k x [ ambient_k + sunColor_k x sunWeight_k x phase( mu, anisotropy_k ) x visibility ]
mu  = dot( viewDirection, sunDirection )
```

where `visibility` is the sun's shadow at the point: 1 for the per-fragment evaluator, the shadow map tap in the
volume. The reference's shadow coupling (fog thinner in shadow) is the factor `mix( shadowDensity_k, 1, visibility )`
on `sigma_k`, used by the volume only.

Every term is from the reference's layer record (`research/capture-fog-volumetrics-underwater.md`, section 1,
"Density"); the exact shapes are written here in the port's own terms. The reference's growth term has an exponent
on `r / R`; the port starts with the linear form, which keeps the per-fragment integral in closed form (below), and
adds the exponent only if a map needs it.

**Phase.** Henyey-Greenstein, `p( mu, g ) = ( 1 - g^2 ) / ( 4 pi ( 1 + g^2 - 2 g mu )^1.5 )`
(`heckel-clouds-2023`). The reference reads it from a 128x64 table indexed by the angle and the layer's anisotropy row;
the port computes it directly, or bakes the same table once at load if the arithmetic shows in a profile. Forward
scattering (`g` 0.4 to 0.9) is what makes fog glow toward a low sun.

### The whole fog

Transmittance and in-scatter from the camera to a surface at distance `t` integrate the layers' sum:

```text
T( t ) = exp( - integral 0..t of sum_k sigma_k dr )
L( t ) = integral 0..t of T( r ) x sum_k S_k( r ) dr

final colour = surface colour x T( t ) + L( t )
```

`scene x T + L` is the reference's composite too: the volume stores `L` and `1 - T` and the apply pass blends with
"one, one minus source alpha".

### Per-fragment evaluation (`low`, `medium`, and beyond the volume)

Two evaluators of the same integral, chosen by tier:

1. **Closed form** (`low`). With visibility 1 and each layer's height term a single exponential (the floor or the
   ceiling, whichever the layer uses), each layer's optical depth has a closed form along a straight ray
   (`quilez-fog`):

   ```text
   tau_k( t ) = density_k x exp( -b ( o.y - h0 ) ) x ( 1 - exp( -b t d.y ) ) / ( b d.y )
              -> density_k x exp( -b ( o.y - h0 ) ) x t          when | d.y | < 1e-4
   ```

   with the linear growth term integrated by parts (one more exponential), and the start ramp handled by
   integrating from `start_k`. In-scatter then takes each layer's colour weighted by its share of the optical depth,
   times `1 - T`: exact when the colours do not vary along the ray, which holds without shadows.

2. **A short march** (`medium`): 8 to 16 steps along the ray, each evaluating every layer, with the per-step closed
   form for in-scatter (`hillaire-2015`, as in [`raymarching.md`](raymarching.md), rule 5). It handles any layer
   shape. The reference evaluates its sky cube's fog exactly this way, with 16 steps.

**Beyond the volume.** On `high` and `ultra` the volume covers the whole view range, as the reference's does (it
spans 5 km with slices spaced as the cube of depth). The per-fragment evaluator is used only for pixels farther than
the volume's range, starting from the volume's far transmittance, so the two never overlap.

### Applying it

`scene.fogNode = fog( ... )` with the evaluator, so every node material with `fog: true` mixes its output toward
`scene x T + L` per fragment in linear space, before the output transform. On `high` and `ultra` the same node reads
the volume instead (one 3D texture lookup). The reference applies its volume to opaque pixels in a separate
full-screen pass after the opaque pass; three.js materials already apply `scene.fogNode` per fragment, and keeping fog
in the material is ADR 0015 Decision 6.

**Blend modes.** A fogged colour depends on how the fragment is blended (the reference does all four; `ps_376844`,
`research/capture-fog-volumetrics-underwater.md`, "How the result is applied"):

| Material blending | Fogged output                    | Why                                                                        |
| ----------------- | -------------------------------- | -------------------------------------------------------------------------- |
| Opaque, alpha     | `c x T + L` (alpha: `L x alpha`) | The normal case                                                            |
| Additive          | `c x T`                          | In-scatter is already in what lies behind; adding it again would double it |
| Multiplicative    | `( c - 1 ) x T + 1`              | Fades toward "no change"                                                   |

**Sky.** The skybox is a painted image of distant haze already. A `skyAffect` value (0 to 1) blends the far fog over
it, so the horizon matches the fog's colour without erasing the painting (`godot-env`, `fog_sky_affect`). The
reference instead hazes its sky with the far end of the volume, which on `high` and `ultra` the port does too. Under
the Modern sky ([ADR 0025](../adr/0025-modern-sky.md), accepted with conditions R1 to R9) the horizon term is the
sky's own colour at the horizon (the background), itself a look value tuned toward the map's painted skybox, so fog
meets sky without a seam for every sun ([`time-of-day-weather.md`](time-of-day-weather.md), "1.5 Fog follows the sky, anchored to the
mission").

**Lightning on storm maps** (swamp, deadcolony). Strikes and the in-cloud flashes between them both light the fog
near them, with no history anywhere: on `low`, the closed form adds a directional glow toward each of at most 2
flashes, `flashFogColour x I x env x ( 1 - T ) x lobe( d . toFlash )`, and a strike also lifts each layer's ambient by
`1 + lift x env`; on `medium`, the march adds a point in-scatter term per step for at most 4 flashes; on `high` and
`ultra` the same term is added in the volume's integrate pass ([`volumetrics.md`](volumetrics.md)). The flash colour
fades from the original `LightningStorm`'s `color` (white) toward its `fadeColor` (0.1 0.1 1) over the envelope
(`swamp.mis:1439-1440`). In-cloud flashes give no ground light and no global lift: only the fog near them glows
([`time-of-day-weather.md`](time-of-day-weather.md), "4.4 Thunder and lightning (swamp, deadcolony)" and "4.6 Fog and volumetrics follow the map's weather").

**Storm and rain moods** (levers, look values derived from the map's weather; nothing random per client). On storm
maps the layers' density breathes slowly (`weather.fogBreath`, `weather.fogBreathPeriod`) and their colours darken by
`weather.stormDarken`, from the simulation clock and seed. On iceland the rain multiplies the lowest layer's density
near the ground by `weather.rainFogGain`.

**Water.** The water material refracts the scene behind it, which is already fogged. It removes the fog for the
segment from the water surface to the floor, then fogs its result at its own distance, as the reference does with two
volume lookups (`research/capture-water-post-aa.md`, "Pass placement"). Without refraction (Classic's water blends
over the scene) it simply fogs its own colour at its own distance.

### Underwater

The original lets the camera go under the water: stock `fluid::RunQuadTree` sets `EyeSubmerged` when the eye is
below the surface, the surface is then drawn from below, and `GameRenderFilters` lays a `(0.2, 0.6, 0.6)` quad at
alpha 0.3 over the frame (`research/player-water.md`, T-184). Classic keeps that filter.

Modern replaces that filter (owner, 2026-11-10) and follows the reference: **underwater is a different layer list**, switched on the same `EyeSubmerged`
condition. In the reference it is one layer about 14 times denser than the park's, with a blue-green ambient
(0.014, 0.134, 0.231) and a teal sun colour, its density growing with distance, its height relative to the camera
(`research/capture-fog-volumetrics-underwater.md`, section 5). The port adds:

- A short blend of the layer list across the surface so crossing it does not pop.
- The final composite's **underwater wobble**: a tiling two-channel noise displaces the image by up to about 3
  pixels, masked to be zero at the screen's centre and strongest at its edges, mixed a third of the way toward a
  blurred copy (soft focus). The reference swaps its glow composite for this variant at no extra cost.
- Light shafts come from the fog volume being shadowed (by props and terrain, and on `ultra` by an optional caustics
  pattern; [`volumetrics.md`](volumetrics.md)); the reference has no caustics.

## Specification

### Where it lives

The Modern fog is a second implementation of the `FogModel` interface of `world-fog.ts` (ADR 0015 Decision 6). The
`fog` feature (`apps/game/src/renderer/features/fog.ts`) chooses it from `fog.model`: `original` for Classic, `layers`
for Modern. Every consumer (scene materials, sky, water, particles) already calls the model, so the Modern fog lands
in one place. The interface gains `evaluate( origin, direction, distance ) -> ( T, L )` next to Classic's
`factor( distance )`; the fog volume calls the same layer functions in its compute step.

The **layer list is map content**: each map's mission data gains a Modern fog block (INV-DATA-001), with a default
list derived from the map's Classic fog (colour and visible distance) so that every map has a Modern fog before an
artist tunes it. The default list also takes the mission's live fog volume (`fogVolume1` when its storm percentage is
above 0): a layer with `floor` and `ceiling` at the volume's minimum and maximum height and a density from its visible
distance, coloured by its `fogVolumeColor` RGB. So swamp (`15 10 41`) gets a dense ground mist from 10 to 41 m under a
blue-grey distance layer, and deadcolony (`700 0 700`, from 55 m) a thick yellow haze. The volume's alpha is never
read: stock Torque sends only the RGB (`sky.cc:364-366`), and several missions hold garbage there (swamp's `-2.2e38`).
The per-map seeds, the colour rule and the `HYPOTHESIS` it carries are in [`time-of-day-weather.md`](time-of-day-weather.md), "4.6 Fog and volumetrics follow the map's weather".

### Parameters

| Parameter                              | Meaning                                                                                                                                                               | Range                           | Apply     |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------- |
| `fog.model`                            | `original` (Classic) or `layers`                                                                                                                                      | enum (exists; `height` renamed) | `rebuild` |
| `fog.evaluator`                        | `closed-form` or `march` per fragment                                                                                                                                 | enum                            | `rebuild` |
| `fog.marchSteps`                       | Steps of the per-fragment march                                                                                                                                       | 4 to 16                         | `live`    |
| `fog.maxLayers`                        | Layers evaluated (a tier cap; the map may define more)                                                                                                                | 1 to 6                          | `rebuild` |
| `layers[k].start`                      | Distance at which the layer begins, metres                                                                                                                            | 0 to 5000                       | `live`    |
| `layers[k].density`                    | Extinction per metre                                                                                                                                                  | 0 to 0.05                       | `live`    |
| `layers[k].growth`                     | Increase of density with distance over the range                                                                                                                      | 0 to 100                        | `live`    |
| `layers[k].floor`, `.floorFalloff`     | Height below which the layer thins, and how fast                                                                                                                      | metres; 0 to 1 per metre        | `live`    |
| `layers[k].ceiling`, `.ceilingFalloff` | Height above which the layer thins, and how fast                                                                                                                      | metres; 0 to 1 per metre        | `live`    |
| `layers[k].relativeToCamera`           | Heights measured from the camera, not the world                                                                                                                       | boolean                         | `live`    |
| `layers[k].ambient`                    | Isotropic in-scatter colour, linear RGB: a look value tuned at the mission's sun toward the original's fog; for a moved sun, times the sky's horizon irradiance ratio | colour                          | `live`    |
| `layers[k].sunColor`, `.sunWeight`     | Sun in-scatter colour, tuned at the mission's sun; for a moved sun, times the transmittance ratio at the layer's height; and strength                                 | colour; 0 to 10                 | `live`    |
| `layers[k].anisotropy`                 | Henyey-Greenstein `g`                                                                                                                                                 | -0.3 to 0.95                    | `live`    |
| `layers[k].shadowDensity`              | Density in full shadow, relative (volume only)                                                                                                                        | 0 to 1                          | `live`    |
| `layers[k].noise`                      | Strength, scale and drift of a 3D noise (volume only)                                                                                                                 |                                 | `live`    |
| `skyAffect`                            | Fog over the skybox                                                                                                                                                   | 0 to 1                          | `live`    |
| `underwater`                           | The layer list used while `EyeSubmerged`                                                                                                                              | a layer list                    | `live`    |

Every `layers[k]` value is a **look value** (the same on every tier), tuned at the mission's sun toward the
original's fog (`Sky.fogColor`). For a sun moved by a sky-state change, `ambient` and `sunColor` are multiplied by the
sky's ratio against the mission's sun: `skyIrradiance( horizon, now ) / skyIrradiance( horizon, mission )` and
`T( layer height, mu ) / T( layer height, mu0 )`, both 1 at the mission's sun. They are written as uniforms at load
and again, once, on a sky-state change (a `LIGHTING_DEPENDENTS` ([`lighting-rebakes.md`](lighting-rebakes.md)) entry; [`time-of-day-weather.md`](time-of-day-weather.md), "1.5 Fog follows the
sky, anchored to the mission" and "3.3 Changing the sun or the weather in a running match (developer levers)"). `fog.evaluator`, `fog.marchSteps` and `fog.maxLayers` are the tier
values.

### Code sketch: the closed-form evaluator for one layer

Written against the installed r186 API; not run. The growth term and the second height falloff are left out; the
march evaluator calls the same `layerSigma` per step instead.

```ts
import {
  abs,
  cameraPosition,
  exp,
  float,
  Fn,
  fog,
  max,
  normalize,
  positionWorld,
  pow,
  select,
  uniform
} from 'three/tsl';
import { Color, type Scene, Vector3 } from 'three/webgpu';

/** One layer's live values (a map's list is an array of these, capped by the tier). */
export const createLayerUniforms = () => ({
  // A look value at the mission's sun; times the sky's horizon irradiance ratio for a moved sun (time-of-day-weather.md 1.5).
  ambient: uniform(new Color(0.35, 0.45, 0.6)),
  anisotropy: uniform(0.6),
  ceiling: uniform(60), // metres
  ceilingFalloff: uniform(0.02), // per metre
  density: uniform(0.002), // extinction per metre
  start: uniform(0), // metres
  // A look value at the mission's sun; times the transmittance ratio for a moved sun (time-of-day-weather.md 1.3, 1.5).
  sunColor: uniform(new Color(1, 0.6, 0.35)),
  sunWeight: uniform(1)
});

/** Unit vector toward the sun, world Y-up; written by the lighting feature from the simulation's sky state. */
export const sunDirection = uniform(new Vector3(0, 1, 0));

/** Henyey-Greenstein phase. */
const phase = Fn(([mu, g]) => {
  const g2 = g.mul(g);
  return float(1)
    .sub(g2)
    .div(
      float(4 * Math.PI).mul(pow(float(1).add(g2).sub(g.mul(2).mul(mu)), 1.5))
    );
});

/** Optical depth of one ceiling-type layer from `origin` along `direction` for `distance` (closed form). */
const layerDepth = Fn(([origin, direction, distance, layer]) => {
  const b = layer.ceilingFalloff;
  const atOrigin = layer.density.mul(
    exp(b.negate().mul(origin.y.sub(layer.ceiling)).min(0))
  );
  const dy = direction.y;
  const integral = float(1)
    .sub(exp(b.negate().mul(distance).mul(dy)))
    .div(b.mul(dy));
  return atOrigin.mul(select(abs(dy).lessThan(1e-4), distance, integral));
});

/** Fog for the fragment being shaded: `scene x T + L`, expressed through three's `fog( colour, amount )`. */
export const layerFog = (layer: ReturnType<typeof createLayerUniforms>) =>
  Fn(() => {
    const toPoint = positionWorld.sub(cameraPosition);
    const distance = max(toPoint.length().sub(layer.start), 0);
    const direction = normalize(toPoint);
    const start = cameraPosition.add(direction.mul(layer.start));

    const tau = layerDepth(start, direction, distance, layer);
    const amount = float(1).sub(exp(tau.negate())); // 1 - T
    const mu = direction.dot(sunDirection);
    // With no shadow, the in-scatter colour is constant along the ray: L = colour x ( 1 - T ).
    const inscatter = layer.ambient.add(
      layer.sunColor.mul(layer.sunWeight).mul(phase(mu, layer.anisotropy))
    );
    // fog( c, f ) = mix( output, c, f ) = output x ( 1 - f ) + c x f = output x T + L.
    return fog(inscatter, amount);
  })();

/** Installs the Modern fog; Classic keeps `installFog( scene, createWorldFogModel() )`. */
export const installLayerFog = (
  scene: Scene,
  layer: ReturnType<typeof createLayerUniforms>
) => {
  scene.fogNode = layerFog(layer);
};
```

`layerDepth` clamps the height term at the ceiling (`min( 0 )`), so below the ceiling the density is constant and
above it the density falls; the closed form above holds for the falling part, and a full implementation splits the
ray at the ceiling's height. Several layers sum their optical depths and their colour-weighted in-scatter before the
single `fog( ... )` call.

## Cost

`low`: a few dozen arithmetic operations per fragment per layer (two exponentials and a phase). `medium`: 8 to 16
steps times the layer count, which is the term the tier's `maxLayers` and `marchSteps` bound. On `high` and `ultra` the
per-fragment cost is one 3D texture lookup, and the cost moves to the volume (1.5 to 1.8 ms in the reference,
[`volumetrics.md`](volumetrics.md)). Budget share (proposal, [`frame.md`](frame.md)): included in the scene pass on
`low`; 0.2 ms on `medium` for the march.

## Pitfalls

- **Encoded versus linear.** Classic fogs in the 8-bit encoded domain on purpose (it is how the original looks).
  Modern fogs in linear. The two are never mixed in one frame; the fog feature installs one or the other.
- **Blend modes.** Additive particles fogged with `c x T + L` turn grey; use the table above.
- **Very low falloff** makes `b x d.y` underflow toward zero in the closed form; the `abs( d.y )` limit and a minimum
  falloff (0.001 per metre) keep it finite.
- **Fog behind water** is applied twice unless the water shader removes it from what it refracts.
- **Tier changes.** The evaluator and the volume must agree on the unshadowed fog, or switching between `medium` and
  `high` changes the look, not just the shafts. Oracle 3 holds them to it.
- **Sky.** With `skyAffect` 1 the painted sky disappears in dense fog; the reference keeps its skies visible, so the
  default is low.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Closed form against a march.** A pure test integrates a layer numerically with 4,096 steps along 100 random rays
   and compares with the closed form: agreement within 0.1% of transmittance, including near-horizontal rays and rays
   crossing the ceiling height.
2. **Monotonic.** For a fixed direction, `1 - T` grows with distance; for a ceiling layer and a fixed distance, it
   falls as the camera rises above the ceiling.
3. **Evaluator equals volume.** With the sun's visibility forced to 1, the per-fragment march and the fog volume give
   the same fogged colour for a static frame within 2 of 255, away from the volume's far end.
4. **Sun lobe.** In a fixed frame, the mean fog colour of pixels looking within 10 degrees of the sun is closer to the
   sun colour than that of pixels looking away from it, by a stated margin.
5. **Underwater switch.** Moving the camera through the water surface over 10 frames switches the layer list exactly
   when `EyeSubmerged` changes (the same test height as the original's), with no frame showing both.
6. **Lightning in the fog.** A flash forced at a fixed point raises the fog's luminance near it at every level, and
   once its envelope ends the frame equals the frame before the flash within 1 LSB per channel (no trail).
7. **Seeded from the mission.** Swamp's default layer list has a layer with floor 10 m and ceiling 41 m, from its
   `fogVolume1` `15 10 41`; a garbage `fogVolumeColor` alpha changes nothing.
8. **Classic untouched.** With Classic selected, `describe()` reports `fog.model: original`, and the fog unit tests
   (`world-fog.test.ts`) pass unchanged.
