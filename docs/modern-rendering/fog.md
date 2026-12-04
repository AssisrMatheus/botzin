# Fog

> **Status:** Built for Volumetrics `low` (closed form) and `medium` (march), with the underwater medium (T-455);
> `high` and `ultra` read the froxel fog volume (T-462, [`volumetrics.md`](volumetrics.md#volumetrics-as-built-t-462)).
> See "The Modern fog as built".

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

**What three.js r187 gives.** `fog( color, factor )` with three factor functions (`three-fog-src` `Fog.js:40-97`,
checked against the installed r187: the same lines).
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

**Every level keeps the original's filter (owner, 2026-11-29, T-517 Part H: "Same as original"):** an eye under water
shows the (0.2, 0.6, 0.6) quad at alpha 0.6 (`underwater-filter.ts`) at `classic` to `ultra`. This supersedes the
2026-11-10 choice below as the default; the Modern medium stays available behind the `fog.modernUnderwater` lever (off by
default), and `world-fog-layers.test.ts` pins the original filter and the lever's default.

With `fog.modernUnderwater` on, Modern replaces that filter (owner, 2026-11-10) and follows the reference: **underwater is a different layer list**, switched on the same `EyeSubmerged`
condition. In the reference it is one layer about 14 times denser than the park's, with a blue-green ambient
(0.014, 0.134, 0.231) and a teal sun colour, its density growing with distance, its height relative to the camera
(`research/capture-fog-volumetrics-underwater.md`, section 5). The port adds:

- A short blend of the layer list across the surface so crossing it does not pop.
- The final composite's **underwater wobble**: a tiling two-channel noise displaces the image by up to about 3
  pixels, masked to be zero at the screen's centre and strongest at its edges, mixed a third of the way toward a
  blurred copy (soft focus). The reference swaps its glow composite for this variant at no extra cost.
- Light shafts come from the fog volume being shadowed (by props and terrain, and on `ultra` by an optional caustics
  pattern; [`volumetrics.md`](volumetrics.md)); the reference has no caustics.

## The Modern fog as built

T-455 built the layer model, both per-fragment evaluators and the underwater medium. Where the build differs from the
plan above, this section is the record.

- **One model, two halves.** `createWorldFogModel` (`world-fog.ts`) keeps Classic's ramp and bands and gains `modern`
  (`world-fog-modern.ts`): the map's seeded layer list, the `fog` levers' tuning, the underwater switch and the
  uniforms. The fog feature (`features/fog.ts`) draws one or the other from the resolved Volumetrics level
  (`world-fog-layers.ts` `fogSetupOf`): the graphics settings call `stack.setFog( fogSetupOf( params ) )` after the
  frame backbone (`graphics-settings.ts`, `GraphicsTarget.setFog`).
- **Classic untouched.** At `classic` nothing changes: the Classic node object, the band uniforms and every Classic
  shader are today's. A level above `classic` installs the layer node as `scene.fogNode` and holds the Classic haze at
  0 through its uniforms (`setClassicHaze`: the ramp's start out of reach, the bands' factors 0), so the consumers that
  fog themselves in the encoded domain (interiors per vertex, the water's pass 6, terrain detail, the statics' cull and
  the projected shadows' fade on the CPU) read 0 without a Classic shader changing. Back at `classic` the same node and
  values return (`world-fog-modern.test.ts`, three rounds).
- **Materials that fog themselves.** A material marks itself with `markModernFog( material, mark )` (in `userData`, which
  three's material cache key ignores): `fog` (water, interiors, particles, smoke trails: `fog` turned on while the
  layers draw), `sky` (the skybox and the sky's fog bans: the fog of their ray to the range `R`, all of it at and below the
  horizon, easing to `skyAffect` at a ray height of `fog.horizonBlend`, `skyFogWeight`), `sky-backdrop` (the sky's backdrop: hidden in
  Classic, drawn and fogged as `sky` while the layers draw), `classic-only` (hidden while the layers draw; unused). The
  Modern sky of T-460 (`@pmndrs/sky`'s live mesh) is marked `sky` too. The feature traverses the scene once per level change; a material created later waits for the next change.
- **Layers.** `world-fog-layers.ts` `FogLayer`, as "One layer" with two differences: the start is a hard step (the ramp
  length is 0, so the closed form and the march agree on it), and the growth is linear. A falloff of 0 switches its side
  off. The seed (`seedFogLook`): the distance layer in the mission's `fogColor` from its fog distance with the density
  that leaves 1 % transmittance at the visible distance (the far plane stays hidden, as the Classic ramp's 1 does
  there); one layer per live fog volume, floor and ceiling at its heights, density `1 / visibleDistance x percentage`,
  edges soft over about half a metre (2 per metre; T-467: 0.25 veiled a bot standing just above a volume, as on
  swamp), coloured by `fogColor`. The volumes' `fogVolumeColor` is not read: nothing the original
  draws reads it (`world-fog-volumes.ts` `FOG_VOLUME_COLOUR_USED`, `bin:0x5e00f0`), which answers the `HYPOTHESIS` of
  [`time-of-day-weather.md`](time-of-day-weather.md) 4.6. Seeds: world_1 one layer (its storm volume is at 0); swamp a
  second layer 10 to 41 m; world_4 one at 190 to 197 m; metalworld_2 one at 0 to 20 m.
- **Closed form.** Per layer the ray is cut at its floor and ceiling heights; each piece's height exponent is linear in
  `r` and is integrated exactly with the growth term, using the second-order series below `|k L| = 0.05`, where the
  closed form would cancel in float32 (`integrateLinearExp`). The in-scatter is each layer's colour weighted by its share
  of the depth, times `1 - T`.
- **March.** `fog.marchSteps` equal segments (lever, 4 to 16, default 12), every layer's extinction at the segment's
  middle times the share of the segment past its start, Hillaire's per-segment integral. `high` and `ultra` resolve to
  `fog.evaluator: volume`: the node reads the fog volume the volumetrics built (T-462, one `texture3D` per fragment,
  the closed form outside the volume's frustum); with none built the feature draws the march and `describe()` reports
  the fallback ([`volumetrics.md`](volumetrics.md#volumetrics-as-built-t-462)).
- **Sun.** The in-scatter reads the scene lighting's `DirectionalLight` itself (`sun.color`, `sun.position`), so the
  `sky` levers move the lobe with no copy. Henyey-Greenstein computed directly; no table. The lobe is zero-mean:
  `ambient + sunTint x sunColour x sunWeight x ( phase( mu, g ) - 1 / ( 4 pi ) )`, never below 0, seed weight 0.25, so
  the fog keeps the mission's `fogColor` on average and only glows toward the sun and dims away from it.
- **Sky join (attempt 2).** The validator found a seam on swamp at `low` to `high`: the ground mist went pale lavender
  while the sky above the horizon stayed dark grey-blue. Two causes: the added (not zero-mean) lobe of swamp's blue sun
  (`Sun.color` 0.45 0.4 1 at elevation 170, `swamp.mis:55-57`) lifted the fog far above its `fogColor`, and the sky
  took only `skyAffect` of the fog at the horizon while the bans kept the Classic colour. Now the box and the bans take
  all of the fog along a ray at the horizon, so a far ground point and the sky just above it meet in one colour on every
  map whatever the painted sky (`world-fog-layers.test.ts`, every seeded map, two suns), and the painted sky stays above
  the blend. The fog's colour itself is the mission's: a multiplier from the sky state (T-460) scales `ambient` and the
  lobe in `world-fog-modern.ts` `apply` without touching the join.
- **Below the box (attempt 3).** The validator found a hard line at world_4's horizon at every level: the sky just
  above (169, 92, 31) against (166, 86, 0) below. The original clears to the fog colour and draws a five-face box
  clipped at the bans' lower limit (`sky.ts`; the clear `Sky::renderObject`, `sky.cc:619`), so below the bans the frame
  is the clear colour, which three draws from `scene.background` and no fog node reaches. The sky now has a backdrop, a
  sphere of the box's half size drawn first in the fog colour, hidden in Classic (`sky-backdrop`), so under the layers
  that clear colour takes the same `c x T + L` of its ray as the bans above it and the far ground beside it. With
  Clouds above `classic`, `@pmndrs/sky`'s ground half (73, 27, 0) drew under the horizon instead; marked `sky`, it takes
  the same fog. Measured: `work/gaps/before` against `work/gaps/after`.
- **Horizon layer (T-517 Part I).** The far layer that paints the original's horizon gradient: see "The horizon
  layer" below. While the layers draw, the Classic bans are hidden (`classic-only`) and the layer draws their profile
  inside the sky's and the fog's own nodes.
- **Liquid surfaces (T-517 Part H).** A water material carrying a Modern liquid hook is marked `own-haze`: it fogs
  itself with the original's haze (`world-fog.ts` `liquidHazeAndFog`, never held at 0) and the layer node returns its
  colour unchanged, at every evaluator ([`water.md`](water.md#the-liquid-surface-keeps-the-originals-haze-t-517-part-h)).
  The Classic water (no hook) keeps the `fog` mark below.
- **Blending.** Opaque, normal and source-alpha custom blending `c x T + L`; premultiplied (`ONE, ONE_MINUS_SRC_ALPHA`, the water) `c x T + L x alpha`; additive `c x T`; multiplicative `( c - 1 ) x T + 1`,
  read from the material when three builds its shader.
- **Uniform group.** The layer uniforms are in three's render group. r187's `NodeMaterialObserver.needsRefresh` skips
  the object-group upload of a material with no node properties (a plain `MeshBasicNodeMaterial`) once its properties
  stop changing, and the scene's fog node is not the material's, so a lever write never reached such a material
  (measured on the feature scene, T-455). The Classic fog's own uniforms are object-group uniforms and have the same
  gap for such materials (not changed here).
- **Underwater.** `createUnderwaterSync( host, medium )`: with the layers drawn and `fog.modernUnderwater` on (off by
  default since T-517 Part H; `scenes/match/world.ts` passes it in `medium.active`), the match's display stage sets its filter alpha to zero
  and the fog's list switches to the underwater medium on the frame the eye's liquid changes (no blend, so no frame
  shows both: oracle 5); lava keeps its filter; Classic keeps the filter. The stage is installed before warm-up and reads one RGBA uniform for air, water and lava. The medium is the reference frame14486 layer
  (density 0.015 per metre, ambient (0.014, 0.134, 0.231), sun tint (0.16, 0.35, 0.47) at weight 3, `g` 0.6, growth
  written in metres, ceiling at the camera with falloff 0.01). The screen-edge wobble is not built.
- **Not built (T-455 scope):** lightning in the fog, storm breathing and rain gain (T-465, weather), the water's
  removal of the refracted segment's fog (no Modern water yet, T-461), the wobble, a blend across the surface.

### The horizon layer (T-517 Part I)

The Modern fog has three jobs, as the owner's reference (Blizzard's WoW: Forever interview, Digital Foundry, November 2026) splits them: a faint far layer standing in for the zone's sky (the layer list's distance layer and the sky's
`skyAffect` share), a second far layer that paints the stylised horizon gradient of the original look, and the near
gameplay fog where the volume and its shafts live. The second one is this layer.

**What the original does.** Its horizon is the fog bans (`Sky::render` `sky.cc:682-740`, `sky.ts`): the mission's
`fogColor` (`mRealFogColor`, `sky.cc:174`), whole at and below the lower ban, fading linearly to `alphaLower` at the
upper ban and to `alphaUpper` at the box's top, blended over the painted box and its cloud layers (which are clipped
below the lower ban, `cloudKeep`). The heights come from the mission's `visibleDistance` (the box's size) and its fog
volumes with the camera's height (`sky-state.ts` `skyBansInto`): above every volume the band is 0 to 60 box units
(about 10 degrees on a 500 m map); inside a volume it climbs and can cover the whole sky (iceland and world_1 at the
sink stand in their 0 to 71 m volume). Geometry is fogged by the linear ramp from `fogDistance` to `visibleDistance`.

**What Modern did before.** The bans were marked `sky` and took the layer fog; at the horizon the sky took all of the
Modern fog's in-scatter. Both then went through the Modern grade and curve, so the band no longer displayed as the
original's colour (world_5's amber band read maroon: low-sky hue 13 degrees from Classic with the layer off,
`work/look-pass/i/sw1/`).

**The layer** (`horizon-layer.ts`): per fragment, the bans' alpha at the ray's height on the box's side
(`h = d.y x half / max( |d.x|, |d.z| )`, the profile `clouds-math.ts` `banFog` reads), times `fog.horizonStrength`, mixes
the colour toward `fogColor x tint` as Classic displays it: through the mounted grade's inverse table and the curve's
exact inverse (`classicSurfaceThroughOutput`, as the liquid surfaces; the colour itself when no Modern grade is
mounted). `tint` is the sky-to-fog tint of a lever-moved sun (1 at the mission's). Where it applies:

- **Sky** (`sky`, `sky-backdrop`: the painted box, the atmosphere, the backdrop): after the Modern fog, weight as above.
- **Clouds** (`clouds-dome.ts`, every level, the sky cube's layer too): the cloud's colour takes the layer and its alpha
  falls by the same weight, so a cloud in the band fades out as the original's clipped layers do and the painted box
  (iceland's mountains) shows through it instead of a wall of cloud.
- **Geometry**: the weight times the original's linear fog factor between the mission's fog distance and visible
  distance (`horizonFarShare`, as the `fog` levers move them), so the near gameplay fog stays Modern and a far ground
  point meets the sky just above it in one colour. On geometry the colour is first scaled, hue kept, so its peak stays
  under the curve's linear range (`LINEAR_RANGE`, the linear value of Neutral's start of compression): a far point can
  lie under a translucent surface, which blends before the curve, and the inverse of a saturated display colour in the
  curve's shoulder (world_3's (0, 0.5, 1): blue 1 inverts to about 4.4) outweighed its 0.4-opacity sea. Additive and
  multiplicative blends take no layer.
- **Not**: `own-haze` liquids (they keep the original's own haze, Part H) and Classic (the layer node is the Modern
  fog's; the Classic sky draws its own bans).

The same node draws it at every evaluator (closed form at Low, march at Medium, volume at High and Ultra), so it is
identical at every level. Cost: a few ALU ops and, where the weight is above 1/1024, one 3D tap of the inverse grade;
no pass, no texture, no per-frame allocation (the uniforms are written on a change: the bans from `sky.ts` and
`clouds.ts`, the ramp from `world-fog-modern.ts`). Measured at Ultra (`work/look-pass/i/perf-ultra.txt`): the scene
pass p50 moved by -0.03 to +0.01 ms on the seven sinks.

Sky band hue against the clean Classic frame (`work/look-pass/i/after-hues.txt`, `before-cross.txt`): see the T-517
attempt log, Part I.

### The backdrop under the Modern output (T-517)

The Modern output (grade and curve) is mounted by any setting above `classic`, while the Modern fog needs Volumetrics
above `classic`. With Volumetrics `classic` and another setting above it, nothing marked the backdrop, so the frame
below the sky box showed the uncompensated clear colour: on world_4 a dark red band, (128, 40, 0), between the far
plane's edge of the lava and the sky box, seen from a raised camera (`work/look-pass/band`). The sky therefore shows the
backdrop whenever the Modern output is mounted, and its colour is the mission's fog colour through the output's inverse,
as the liquid surfaces and the horizon layer take it. Under the Classic output the backdrop stays hidden.

A map with the Modern sky (no `classicSkyBox`: deadcolony, world_2, world_3, world_4) draws that sky over the backdrop,
and its ground half was the band there. With no Modern fog node drawn (`HORIZON_LAYER.unfogged`, written by
`features/fog.ts`), the Modern sky draws the horizon layer in its own colour node, so the frame at and below the lower
ban is the mission's fog colour as Classic displays it; the Classic bans still draw above it.

### The bans under the Modern sky

The Classic bans (`sky.ts`) are opaque where their alpha is above 0 and discard where it is 0, so a band written over
the Modern sky replaced the sky's own colour with an opaque colour built from the hidden painted box's texels and the
fog colour, and the sky above the band kept its own: a hard polygonal edge at the bans' triangle boundary (Modern sky
with Classic fog, Volumetrics `classic`, the mixed tier that reported it). Two rules follow:

- **Hidden while the Modern sky is on screen.** The Modern sky draws the bans' profile itself (the layer in its colour
  node, `unfogged`), so the Classic bans hide while `HORIZON_SKY.drawn` is set (`modern-sky.ts` writes it with the
  mesh's visibility), as they hide under the Modern fog (`classic-only`). The Classic box and cloud layers already hide
  under the Modern sky (`sky.setOnScreen`, `classic.box`).
- **Through the Modern output's inverse while a grade is mounted.** The bans take the same `classicSurfaceThroughOutput`
  the box takes (`boxColour(true)`), so under a Modern output with the Classic painted box (`classicSkyBox`) the box and
  the bans show one Classic colour at their shared edge. Under the Classic output the Classic node stays.

### Levers (the `fog` group, `sky-look.ts`)

| Lever                               | Default | Drives                                                                        |
| ----------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `fog.densityScale`                  | 1       | every map layer's density                                                     |
| `fog.sunWeightScale`                | 1       | every map layer's sun weight (seed 0.25)                                      |
| `fog.anisotropy`                    | 0.6     | every map layer's `g`                                                         |
| `fog.ceiling`, `fog.ceilingFalloff` | 0, 0    | the distance layer's ceiling (0 falloff: height-free)                         |
| `fog.skyAffect`                     | 0.35    | the far fog over the skybox above the horizon band                            |
| `fog.horizonBlend`                  | 0.2     | the ray height over which the sky eases to `skyAffect`                        |
| `fog.marchSteps`                    | 12      | the march's steps                                                             |
| `fog.modernUnderwater`              | off     | the Modern underwater medium in place of the original's filter (T-517 Part H) |
| `fog.horizonStrength`               | 1       | the horizon layer's weight (1 = the original's bans whole; T-517 Part I)      |
| `fog.horizonFalloff`                | 1       | the horizon band's stretch above the lower ban (1 = the original's)           |
| `fog.underwaterDensityScale`        | 1       | the underwater medium's density                                               |

`fog.colour`, `fog.distanceScale` and `fog.visibleScale` move both models: the distance layer is reseeded from them.

### Measured (T-455)

The `fog` feature scene at 2560x1440 on the host (RTX 3070, adapter `nvidia/ampere`), pose `sightline`, levers
`fog.distanceScale` 0.3, `fog.ceiling` 20, `fog.ceilingFalloff` 0.03 (world_1's one distance layer, 12 march steps),
240 frames, the Inspector's scene pass (median; the means swing with the shared desktop):

| Volumetrics | Scene pass p50 | On minus off (`classic`) | Frame check                                            |
| ----------- | -------------- | ------------------------ | ------------------------------------------------------ |
| `classic`   | 0.263 ms       | —                        | none (Classic)                                         |
| `low`       | 0.265 ms       | +0.002 ms                | PASS: 8 probes, worst 1 level per channel from the CPU |
| `medium`    | 0.419 ms       | +0.156 ms                | PASS: 8 probes, worst 1 level per channel from the CPU |

Runs: `work/t-455/run3-<level>/` in the `modern-fog` worktree. The plan's 0.2 ms at 1080p for the march holds
(+0.16 ms at 1.8 times the pixels). More layers cost proportionally more (`maxLayers`).

**Marked parts built later (T-460 fix, 2026-11-20).** While the Modern fog draws, the fog feature also marks each object
added to the scene (three.js `childadded`; a removed part stays recorded, its material may be shared, and Classic puts
every recorded one back), so a part built after the
fog level (the Modern sky, when a Clouds level comes after the Volumetrics one) is fogged as one built before it.
Before, it waited for the next fog-level change, and the frame depended on the order the settings changed in. A test
also pins that the sky backdrop is shown and fogged under the Modern fog and hidden again in Classic (the wave-B
validator's mutation M6, which the frame oracle missed).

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

Written against the r186 API before the build; the built code is `world-fog-layers-node.ts` ("The Modern fog as
built"), which differs where noted there. The growth term and the second height falloff are left out; the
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

## Ground fog

Low-lying ground fog ("floor fog", T-541) is an opt-in Modern presentation layer drawn on maps whose `modern-look.ts`
entry sets `groundFog` (shipped on `swamp`; `null` on all other maps unless they opt in). It is gated by Volumetrics
quality (`volumetricsQuality.json` `fog.groundFog`): off on `classic`, `low` and `medium`, on at `high` and `ultra` (owner, 2026-12-02: the sheet is too heavy below
`high`). The tier also scales the map's density (`fog.groundFogDensity`): 1 at `high`, 1.5 at `ultra`.

- **Single-draw displaced sheet** (`features/volumetrics/ground-fog.ts`): a 128×128 camera-following XZ grid snapped to
  integer texel cells (no vertex swimming), displaced in TSL to the map's 256×256 terrain heightfield plus an 8-tap ledge
  drape and two morphing seamless-noise hill layers drifting with the mission wind, modulated by slow coverage patches.
- **Fake volume against scene depth**: per fragment, a 4-tap finite difference computes the smooth surface normal and
  layer depth; the view-ray length between the fog top and the pre-pass scene depth (`prePassDepth`, derived at 0.5
  scale whenever `fog.groundFog` is true) feeds a top-to-base density ramp (`ray^2 * descent / ( 2 * slab )`, the ray
  clamped to the slab so an island's edge does not turn opaque against far water), dual-phase flow-map wisps, soft ground fade and camera-near fade. The material is a
  `MeshLambertNodeMaterial` with `fog: true`, tinted by the scene's existing fog ambient so it sits inside the storm
  lighting.
- **Water boundary and draw order**: the terrain texture's G channel stores `height - waterSurfaceY` (negative under water,
  positive on dry land). The sheet fades smoothly to 0 over `groundFog.waterFade` metres above the water surface so no
  fog draws under or through the swamp water, and `groundFogRenderOrder` (`translucent-order.ts`) orders the sheet after
  water when the eye is above water and before water when submerged.
- **Disturbance trails**: when `fog.groundFogDisturbance` is true and the `groundFog.disturbance`
  lever is on, a 128×128 GPU ping-pong compute simulation (`StorageTexture` A↔B, shallow-water continuity + pressure +
  vorticity confinement + exponential refill) carves trails and wakes from the render positions of every moving solid:
  live bots, projectiles and items (care packages), up to 24 movers tracked by entity id, zero per-frame CPU
  allocation. A mover stirs the fog only near the ground: its brush fades out between 1.5 m and 3 m above the terrain.
  A device without compute draws the sheet without trails.
- **Bursts**: a short outward push (0.25 s) that clears a disc at once and throws the fog to its rim, up to 8 live.
  A **landing** starts one when a mover falls into the layer (from above 0.6 m to under it, faster than 1.5 m/s), its
  radius growing with the fall speed (`landingBurstRadius`, 1.6 m to 4.5 m): a jump, a dropped care package, a shell.
  An **impact** starts a 5 m one where a projectile leaves the entity list within 2.5 m of the ground.
- **Levers**: `groundFog` group (`ground-fog-params.ts`), dev/debug builds only.

## Covers

- `apps/game/src/render-kit/stack/world-fog-layers.ts` the layer model, the seed, the evaluators on numbers, the levels
- `apps/game/src/render-kit/stack/world-fog-layers-node.ts` the layer uniforms and the scene fog node
- `apps/game/src/render-kit/stack/world-fog-modern.ts` the Modern half of the fog model
- `apps/game/src/render-kit/stack/horizon-layer.ts` the horizon layer: the original's bans and fog ramp over the Modern sky, clouds and far fog (T-517 Part I)
- `apps/game/src/render-kit/stack/features/fog.ts` drawing Classic's fog or the layers per level
- `apps/game/src/render-kit/stack/features/volumetrics/ground-fog.ts` the low-lying ground fog sheet and GPU disturbance simulation (T-541)
- `apps/game/src/render-kit/stack/features/volumetrics/ground-fog-params.ts` ground fog levers, fake-volume thickness math, terrain+water packing and draw order (T-541)
- `apps/game/src/render-kit/world/underwater-filter.ts` the underwater medium in place of the water filter
- `apps/game/src/scenes/match/validation/features/fog.ts` the fog feature scene and its frame check
