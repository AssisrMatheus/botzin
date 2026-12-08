# Quality settings

> **Status:** Built in part (T-451: the level files, the resolver, the rules, the `graphics` levers and commands; the
> features behind the levels are built by their phases, T-452 to T-466)

Every graphics setting the player can change, the levels each one has, what each level drives, the rules that keep a
combination valid, and how the settings reach the frame. The feature pages explain each parameter; this page and the
level files under `packages/graphics-presets/presets/settings/` set their values side by side. Decisions: ADR 0050
(amends ADR 0018).

## Reasoning

- **Quality is per setting, not global (owner, 2026-11-10).** A player tunes what matters to them and what their
  machine can afford: ultra volumetrics with low shadows is a valid choice. "Apply to all" sets every setting to one
  level as a convenience; it is not the model.
- **`classic` is a level of every setting (owner, 2026-11-20; ADR 0050 Decision 1).** Levels run `classic` < `low` <
  `medium` < `high` < `ultra`. Every setting at `classic` gives the Classic preset (a test pins it to
  `presets/classic.json`). Classic uses the original game as its reference, with the owner's
  [geometry detail exception](#geometry-detail). Players mix levels freely: Classic shadows with
  Modern fog is a valid choice. A setting without a Classic counterpart still has a `classic` level meaning "as the
  original" (no depth of field, bloom 0, the map's own view distance). This replaces the earlier "Classic is not a
  level".
- **Ultra is the most the port supports, not realism (owner, 2026-11-20).** The look is the reference frames'
  ([`reference-frame.md`](reference-frame.md)).
- **One schema, values not code** (ADR 0018 Decision 1, INV-DATA-001). A level is a named set of parameter values in
  JSON. The player's choice is a small object of setting to value, expanded by a pure resolver into the full parameter
  set.
- **Quality and look are separate.** A quality level changes how well something is computed (resolution, samples,
  cascades, grid size, probe count) and whether it runs at all; it never holds a look value (fog colour, ambient
  intensity, AO radius, Fresnel, bloom radius and threshold, the tone curve). Those are tuned once against the
  reference and live with the feature or the map. Oracle addition 3 checks it.
- **Taste settings** (Camera FOV, Camera shake, Motion blur amount, Bloom intensity, Chromatic aberration, Lens
  distortion) are the player's preference, not quality. Their `classic` value is the original's; every Modern level
  holds the same Modern default, so "apply to all" never changes a player's taste between Modern levels.
- **A feature reads another setting's value, never a global tier.** For example AO reads the anti-aliasing setting to
  know whether the resolve is temporal.
- **Players see 24 controls, the renderer many parameters.** The reference game works the same way (`wow-
globalstrings`). Individual feature parameters are levers in debug builds only.

## The settings

The table contains four checks, nine sliders (including Geometry detail) and twelve dropdowns. The production Options menu exposes eight of the sliders. View distance is available in debug sessions. "Built" says which values reach the frame
today; every other value is accepted, resolved and reported `not-built` until its phase builds it. Settings the earlier
version of this page had are folded in (ADR 0050 Decision 2): local lights into Shadow quality, fog into
Volumetrics quality, weather and extra GPU particles into Particle quality, Effects into Bloom intensity and Particle
quality, Render scale into Target resolution and Dynamic resolution.

| Control  | Setting (id)                                 | Drives                                                                                                           | `classic`                                                    | `low` to `ultra`                                                                                                        | Built                            | Phase               |
| -------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------- |
| Check    | Dynamic resolution (`dynamicResolution`)     | `dynamicResolution.enabled`: the controller of `dynamic-resolution.md`                                           | off (canvas size)                                            | on, on, on, off (ultra renders at a fixed 100% so TRAA keeps its history); bounds 0.5 to 1, the controller's own levers | **every value**                  | T-456               |
| Check    | Limit fps (`limitFps`)                       | `frame.limitFps`: caps the frame rate at Target fps                                                              | off (display rate)                                           | on at low (power), off above                                                                                            | **every value**                  | T-456               |
| Check    | Chromatic aberration (`chromaticAberration`) | `lens.chromaticAberration` (the `lens` stage in `display`, T-457)                                                | off                                                          | taste: off at every level                                                                                               | **every value**                  | T-457               |
| Check    | Lens distortion (`lensDistortion`)           | `lens.distortion` (`display` stage)                                                                              | off                                                          | taste: off at every level                                                                                               | **every value**                  | T-457               |
| Slider   | Target resolution (`targetResolution`)       | `render.scale`, 0.5 to 1 of the output, when Dynamic resolution is off                                           | 1                                                            | 0.77, 0.87, 1, 1 (FSR 1 upscales below 1 at low and medium)                                                             | **every value**                  | T-456               |
| Slider   | Target fps (`targetFps`)                     | `frame.targetFps`, 30 to 240 (capped at the display's refresh rate)                                              | 60 (read by nothing at `classic`)                            | 30, 60, 60, 75 (the owner's 70 to 80 target)                                                                            | **every value**                  | T-456               |
| Slider   | Camera FOV (`cameraFov`)                     | `camera.horizontalFov`, 70 to 110 degrees                                                                        | 90 (`bin:0x56d73a`, ADR 0018 Decision 3)                     | taste: 90                                                                                                               | **every value**                  | T-457               |
| Slider   | Camera shake (`cameraShake`)                 | `camera.shakeScale`, 0 to 1 (`effects.shakeScale` today)                                                         | 1 (the original's shake)                                     | taste: 1                                                                                                                | **every value**                  | T-457               |
| Slider   | Motion blur amount (`motionBlur`)            | `motionBlur.amount`, 0 to 1 (own TSL stage, not r187 `MotionBlur.js`; needs MRT velocity)                        | 0                                                            | taste: 0                                                                                                                | **every value**                  | T-457               |
| Slider   | Resample sharpness (`resampleSharpness`)     | `aa.sharpness`, 0 to 1: RCAS's linear constant, stops = -log2(value)                                             | 0 (no resample pass)                                         | 0.87 at every level (the reference's 0.2 stops)                                                                         | **every value**                  | T-456               |
| Slider   | Bloom intensity (`bloomIntensity`)           | `bloom.intensity`, 0 to 2: selective bloom's strength; 0 is no bloom stage                                       | 0                                                            | taste: 1 (`modern.json`)                                                                                                | **every value**                  | T-132               |
| Slider   | View distance (`viewDistance`)               | `view.distanceScale`, 0.5 to 2 times the mission's `visibleDistance` (culling, far plane, distance haze)         | 1                                                            | 0.75, 1, 1.25, 1.5                                                                                                      | **every value**                  | T-465               |
| Slider   | Geometry detail (`geometryDetail`)           | `geometry.detailScale`, 1 to 2 times the projection scale for terrain and shape LOD                              | 1.5                                                          | 1, 1.25, 1.5, 2                                                                                                         | **every value**                  | Built               |
| Dropdown | Anti-aliasing (`antiAliasing`)               | `render.msaaSamples`, `aa.kind` (`resolve` or `display` stage), `aa.upscale`                                     | MSAA 4 in the scene pass                                     | MSAA 4 + FSR 1; MSAA 4 + SMAA + FSR 1; TAAU; TRAA                                                                       | **every value**                  | T-456               |
| Hidden   | Depth effects (`depthEffects`)               | Retained preset values for `dof.kind` and `dof.scale`                                                            | off                                                          | off at every level                                                                                                      | disabled                         | T-457               |
| Dropdown | Texture quality (`textureQuality`)           | `textures.quality` (reviewed KTX2 tier streamed as each replacement decodes; lower-tier fallback to `classic`)   | original packed textures                                     | `low`, `medium`, `high`, `ultra` reviewed KTX2 tiers (nearest lower tier, else `classic`)                               | **every level**                  | Built               |
| Dropdown | Texture filtering (`textureFiltering`)       | `textures.filter`, `textures.anisotropy` (capped by `renderer.getMaxAnisotropy()`)                               | each material's Classic filter (anisotropy 1, trilinear off) | trilinear x1; x4; x8; x16                                                                                               | **every level**                  | T-465               |
| Dropdown | Shadow quality (`shadowQuality`)             | `lighting.model`, sun cascades, map size, distance, fade, filter, terrain horizon, contact shadows, local lights | baked lighting, no shadow maps, the Classic lights           | the "Shadows and local lights" table                                                                                    | `classic`                        | T-453, T-454, T-463 |
| Dropdown | Liquid quality (`liquidQuality`)             | water level, wave cascades, FFT size, ripples, grid, caustics; acid and lava                                     | the original's water, acid and lava                          | the [`water.md`](water.md) levels; acid and lava Modern from low                                                        | `classic`                        | T-461               |
| Dropdown | Reflection quality (`reflectionQuality`)     | the water reflection technique, scale, steps, planar, sky cube                                                   | the original's water reflection                              | sky cube; screen march; pyramid march; pyramid march + planar                                                           | `classic`                        | T-459               |
| Dropdown | AO quality (`aoQuality`)                     | `ao.kind`, scale, samples, multi-bounce                                                                          | off                                                          | off; SSAO 8; GTAO 16; GTAO 32 (SSAO when AA is not temporal)                                                            | `classic`                        | T-458               |
| Dropdown | GI quality (`giQuality`)                     | ambient model, terrain sky visibility, probe GI                                                                  | the mission Sun's flat ambient and the baked lightmap        | SH + sky visibility 16 rays (T-517 Part F, was hemisphere); SH + sky visibility; + probes 8 m; + probes 4 m             | `classic`                        | T-458, T-464        |
| Dropdown | Volumetrics quality (`volumetricsQuality`)   | fog model and evaluator, layers, fog volume, light shafts, volumetric shadow                                     | the original's fog and bans                                  | closed-form layers; march + shafts; fog volume; larger volume with lamps and noise                                      | **every level**                  | T-455, T-462        |
| Dropdown | Clouds quality (`cloudsQuality`)             | the cloud technique (owner, 2026-11-20: its own setting)                                                         | the map's painted skybox and the original's cloud layers     | baked cloud layer; layer march; slab map; per-pixel cloud march                                                         | `classic`, `low`, `medium`       | T-460               |
| Dropdown | Particle quality (`particleQuality`)         | extra GPU particles, rain technique and counts, splashes, ripple stamps, puddles, lightning flash                | the original's emitters and precipitation                    | the "Particles and weather" table                                                                                       | **every level** (as built below) | T-465               |

Weather is the map's own (iceland's rain, swamp's and deadcolony's lightning): Particle quality only chooses how well
a map's weather is drawn, and on a map without weather nothing is built at any level. **Reduce flashing** is an
accessibility option beside the settings, off by default; with it on, lightning flashes are capped below the WCAG 2.3.1
threshold ([`time-of-day-weather.md`](time-of-day-weather.md)). The sky state (where the sun is) is not a setting:
simulation sky state is deferred (T-450 scope rules), and sun, wind, clouds and weather are render-side levers for now.

## Machine classes and budgets

The budgets are guidance for "apply to all" and a later automatic choice; a player may exceed them.

| Class                                  | Frame budget, host GPU ms at 1080p (proposal, [`frame.md`](frame.md)) | Default                                     |
| -------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------- |
| Phones                                 | 0.45 (the MVP budget, ADR 0012)                                       | every setting `classic` (owner, 2026-11-10) |
| Older integrated GPUs                  | 0.45                                                                  | every setting `low`                         |
| Current integrated GPUs, entry laptops | 1.8                                                                   | every setting `medium`                      |
| Mid-range discrete GPUs                | 5                                                                     | every setting `high`                        |
| High-end discrete GPUs                 | the all-max rule                                                      | every setting `ultra`                       |

**The all-max target (owner, 2026-11-20; [`frame.md`](frame.md), "The all-max rule"):** every setting at its highest
level holds about 70 to 80 fps at 2560x1440 output on the host (RTX 3070), with Shadow quality allowed at `medium` or
`high` for that check.

**Low on a phone.** A player who moves a phone off Classic gets `low` everywhere first. MSAA on a tile-based mobile GPU
resolves inside the tile and costs little bandwidth, which is why `low` anti-aliasing keeps MSAA 4; `low` renders
below output size (Target resolution 0.77, Dynamic resolution on) and its effects are the ones that cost nothing per
frame (terrain-derived textures, the closed-form fog).

## Parameter tables

The level files hold these values; this section explains them. Every Modern value is a **proposal** citing this page
until its phase measures it and writes the measurement into the level file with its citation. A value the feature page
marks `rebuild` is applied at a frame boundary (ADR 0018 Decision 1.4). `—` is `null` in the file: the feature is off
at that level.

### Anti-aliasing and resolution ([`dynamic-resolution.md`](dynamic-resolution.md), [`temporal-aa.md`](temporal-aa.md))

| Parameter            | `classic` | `low`  | `medium` | `high` | `ultra` |
| -------------------- | --------- | ------ | -------- | ------ | ------- |
| `render.msaaSamples` | 4         | 4      | 4        | 0      | 0       |
| `aa.kind`            | —         | —      | `smaa`   | `taau` | `traa`  |
| `aa.upscale`         | —         | `fsr1` | `fsr1`   | —      | —       |

`render.maxRenderDpr` is not a level: it stays 1.75, the cap on the output backing store (ADR 0018 Owner answers 1),
and Target resolution and Dynamic resolution scale inside it. TAAU upscales itself; TRAA becomes TAAU whenever Dynamic
resolution is on (the rules below). r187 has `TRAANode.js`, `TAAUNode.js`, `FSR1Node.js`, `SMAANode.js` and
`SharpenNode.js` under `examples/jsm/tsl/display/`. Resample sharpness is RCAS's linear constant
(`stops = -log2(aa.sharpness)`, [`temporal-aa.md`](temporal-aa.md#as-built-t-456)); every level holds 0.87, the
reference's RCAS at 0.2 stops after its FSR 1 upscale
([`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), section 8).

### Shared inputs, derived, not a setting

The resolver sets these after the rules from the settings that consume them ([`frame.md`](frame.md), "The pre-pass");
they are never reported, because nobody chose them. The render stack builds what they ask for (T-453,
[`frame.md`](frame.md#the-frame-backbone-as-built)), together with `lighting.model`: a setting whose own feature is not
built yet (AO, reflections) still creates its pre-pass or pyramid, which draws only once something reads it. Shadow
quality above `classic` builds the sun's cascades, filters and contact shadows (T-454,
[`lighting-shadows.md`](lighting-shadows.md#sun-shadows-as-built)) and is reported built; its `lights.*` values build
the local lights (T-463, [`lighting-shadows.md`](lighting-shadows.md#local-lights-as-built-t-463)): the pool at `low`,
the light buffer from `medium`.

| Parameter            | Rule                                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prePass.scale`      | the largest consumer's: AO's scale, 1 for contact shadows, the reflection scale beyond `sky`, 0.5 for the light buffer, 0.5 for Liquid quality `medium` and up (T-461); `—` with none |
| `depthPyramid`       | on for the pyramid reflection march (`screen-hiz`, `screen+planar`)                                                                                                                   |
| `scenePass.emissive` | MRT `emissive` while Bloom intensity is above 0                                                                                                                                       |
| `scenePass.velocity` | MRT velocity for a temporal anti-aliasing or a motion blur above 0                                                                                                                    |

### Shadows and local lights ([`lighting-shadows.md`](lighting-shadows.md)), Shadow quality

| Parameter                | `classic` | `low`      | `medium`   | `high`     | `ultra`    |
| ------------------------ | --------- | ---------- | ---------- | ---------- | ---------- |
| `lighting.model`         | `baked`   | `realtime` | `realtime` | `realtime` | `realtime` |
| `shadows.cascades`       | 0         | 1          | 2          | 3          | 4          |
| `shadows.mapSize`        | —         | 1024       | 1024       | 2048       | 2048       |
| `shadows.distance` (m)   | —         | 40         | 80         | 180        | 300        |
| `shadows.fade`           | no        | no         | yes        | yes        | yes        |
| `shadows.filter`         | —         | `pcf`      | `pcf`      | `pcf-wide` | `pcss`     |
| `shadows.terrainHorizon` | no        | yes        | yes        | yes        | yes        |
| `shadows.contactScale`   | —         | —          | —          | 0.5        | 1          |
| `lights.maxLocal`        | —         | 4          | 8          | 16         | 32         |
| `lights.mode`            | `classic` | `pool`     | `buffer`   | `buffer`   | `buffer`   |

Local lights belong to Shadow quality: both are direct light, and a shadowed local light needs the shadow maps
(ADR 0050, Why). `lights.shadowedLocal` stays a measured option of T-463, not a level.

### GI and AO ([`global-illumination.md`](global-illumination.md), [`ambient-occlusion.md`](ambient-occlusion.md)), two settings

| Parameter                       | `classic` | `low` | `medium` | `high`   | `ultra`           |
| ------------------------------- | --------- | ----- | -------- | -------- | ----------------- |
| `ambient.model`                 | `classic` | `sh`  | `sh`     | `sh`     | `sh`              |
| `skyVisibility.enabled`         | no        | yes   | yes      | yes      | yes               |
| `skyVisibility.resolution`      | —         | 1     | 1        | 2        | 2                 |
| `skyVisibility.rays`            | —         | 16    | 32       | 32       | 64                |
| `skyVisibility.bend`            | —         | 0     | 0.5      | 1        | 1                 |
| `gi.kind`                       | —         | —     | —        | `probes` | `probes`          |
| `gi.probeSpacing` (m) x layers  | —         | —     | —        | 8 x 3    | 4 x 3             |
| `gi.raysPerProbe`, `gi.storage` | —         | —     | —        | 64, `sh` | 128, `octahedral` |
| `gi.bounces`                    | —         | —     | —        | 2        | 3                 |
| `ao.kind`                       | —         | —     | `ssao`   | `gtao`   | `gtao`            |
| `ao.scale`, `ao.samples`        | —         | —     | 0.5, 8   | 0.5, 16  | 0.5, 32           |
| `ao.multiBounce`                | no        | no    | yes      | yes      | yes               |

The `ao.*` rows are AO quality, the others GI quality. The screen-space bounce (`probes+ssgi`) is a T-464 lever, not a
level, until it is measured inside the all-max budget: `gi.bounce` (off by default) over the probes on `high` and
`ultra` ([`global-illumination.md`](global-illumination.md#screen-space-bounce-as-built-t-464)). On `ultra`,
`gi.storage` `octahedral` means SH9 irradiance plus the 8x8 octahedral visibility tile (ADR 0054); `high` is SH9 alone.

Built by T-458: AO quality at every level and GI quality `low` and `medium` (the sky ambient, sky visibility and, with
Shadow quality's `shadows.terrainHorizon`, the static sun shadow), only under the real-time lighting model
([`global-illumination.md`](global-illumination.md#ambient-as-built-t-458)); with the baked model the rule
`ambient-needs-realtime-lighting` turns them off and reports it. On `high` and `ultra` the sky ambient and
sky visibility at their resolution draw, and T-464 built the probes (`gi.*`) over them
([`global-illumination.md`](global-illumination.md#probe-gi-as-built-t-464), measured per level there).

### Reflections ([`reflections.md`](reflections.md)), Reflection quality

| Parameter                 | `classic` | `low` | `medium` | `high`       | `ultra`         |
| ------------------------- | --------- | ----- | -------- | ------------ | --------------- |
| `reflections.water`       | `classic` | `sky` | `screen` | `screen-hiz` | `screen+planar` |
| `reflections.scale`       | —         | —     | 0.5      | 0.5          | 0.75            |
| `reflections.maxSteps`    | —         | —     | 12       | 64           | 96              |
| `reflections.planarScale` | —         | —     | —        | —            | 0.25            |
| `reflections.skyCubeSize` | —         | 32    | 64       | 128          | 128             |

`maxSteps` is the linear march's step count at `medium` and the pyramid march's iteration cap above.

Built by T-459 ([`reflections.md`](reflections.md#reflections-as-built-t-459)): every level, through the reflection hook on
every liquid surface (lava keeps its own look) and the reflective materials of the shapes and interiors
([`reflections.md`](reflections.md#reflective-materials)): the sky cube at `low` to `high`, and the water's pyramid march at
`ultra`, by an authored class table (Modern look values, levers in the `reflections` group). `classic` sets no hook and
no material term: the Classic water and shapes draw as before.

### Volumetrics ([`fog.md`](fog.md), [`volumetrics.md`](volumetrics.md)), Volumetrics quality

| Parameter                            | `classic`  | `low`         | `medium` | `high`           | `ultra`           |
| ------------------------------------ | ---------- | ------------- | -------- | ---------------- | ----------------- |
| `fog.model`                          | `original` | `layers`      | `layers` | `layers`         | `layers`          |
| `fog.evaluator` (per fragment)       | `classic`  | `closed-form` | `march`  | `volume`         | `volume`          |
| `fog.maxLayers`                      | —          | 2             | 3        | 4                | 6                 |
| `fog.volumeGrid`                     | —          | —             | —        | 96 x 54 x 64     | 160 x 90 x 128    |
| `fog.volumeHistory`                  | —          | —             | —        | 0.9, reprojected | 0.95, reprojected |
| `fog.volumeLamps`, `fog.volumeNoise` | no, no     | no, no        | no, no   | no, no           | yes, yes          |
| `shafts.kind`                        | —          | —             | `march`  | `volume`         | `volume`          |
| `shafts.scale`, `shafts.steps`       | —          | —             | 0.25, 16 | —                | —                 |
| `volumetricShadow.mapSize`           | —          | —             | 512      | 1024             | 1024              |

The volume's range is the map's view range, a look value of the map, not a level.

**As built (T-455, T-462):** `low` and `medium` draw the layer fog ([`fog.md`](fog.md#the-modern-fog-as-built)); `medium`
adds the volumetric shadow map (512) and the screen-march shafts; `high` and `ultra` build the shadow map (1024) and
the froxel fog volume, which every material's fog reads and which carries the shafts
([`volumetrics.md`](volumetrics.md#volumetrics-as-built-t-462)); on a device without compute the fog draws the march
and reports the fallback. `fog.marchSteps` is not in the level file: it is
the `fog.marchSteps` lever (default 12). Measured on the `volumetrics` feature scene at 2560x1440: frame p50 over `low`
+0.25 ms (`medium`), +0.06 ms (`high`), +0.70 ms (`ultra`).

### Clouds ([`clouds.md`](clouds.md)), Clouds quality

| Parameter     | `classic` | `low`   | `medium`      | `high`     | `ultra`      |
| ------------- | --------- | ------- | ------------- | ---------- | ------------ |
| `clouds.kind` | `classic` | `layer` | `layer-march` | `slab-map` | `slab-march` |

The cloud kinds are [`clouds.md`](clouds.md)'s Low to Ultra rows; `classic` is the map's painted skybox and the
original cloud layers. Clouds are their own setting (owner, 2026-11-20), apart from Volumetrics quality.

As built (T-460): `low` and `medium` draw the `@pmndrs/sky` sky under the baked layer or the layer march, with cloud
shadows on the real-time sun and the `skyCube` frame input; `high` and `ultra` are not built yet
(`BUILT_CLOUD_KINDS`) and resolve to the Classic sky, reported `not-built`. Their tuning is the `clouds` lever group
([`clouds.md`](clouds.md#sky-and-clouds-as-built)).

### Liquids ([`water.md`](water.md)), Liquid quality

| Parameter            | `classic` | `low`    | `medium` | `high`   | `ultra`  |
| -------------------- | --------- | -------- | -------- | -------- | -------- |
| `water.level`        | `classic` | `low`    | `medium` | `high`   | `ultra`  |
| `water.waveCascades` | 0         | 2        | 3        | 4        | 7        |
| `water.fftSize`      | —         | 128      | 128      | 256      | 256      |
| `water.rippleWindow` | —         | —        | 256      | 512      | 1024     |
| `water.gridQuads`    | —         | —        | 128      | 256      | 256      |
| `water.caustics`     | no        | no       | no       | no       | no       |
| `liquids.acidLava`   | `classic` | `modern` | `modern` | `modern` | `modern` |

`water.level` selects the row of [`water.md`](water.md), "Levels"; the other rows are that page's per-level numbers
the resolver's rules read. `—` for the grid is the Classic plane or grid.

**As built (T-461, T-517 Part E/F)** ([`water.md`](water.md#liquids-as-built-t-461)): every level draws. From `medium`
to `ultra`, `water.gridQuads` (128, 256, 256) builds the shared camera-following warped water grid and swaps it onto
water and acid meshes (restoring the Classic grid when turned off), with mission-driven wave trains plus FFT
displacement; `low` animates its normal analytically on the Classic mesh (`water.waveCascades` and `water.fftSize`
unused there). From `medium` up the water reads the scene depth, so the resolver derives the pre-pass at scale 0.5 for
those levels (`derive`, "Shared inputs").

### Particles and weather ([`time-of-day-weather.md`](time-of-day-weather.md)), Particle quality

| Parameter                      | `classic` | `low`     | `medium`  | `high`    | `ultra`       |
| ------------------------------ | --------- | --------- | --------- | --------- | ------------- |
| `particles.gpuExtra`           | —         | 0         | 0.5       | 1         | 1             |
| `weather.rain`                 | `classic` | `streaks` | `streaks` | `streaks` | `streaks+far` |
| `weather.drops`                | —         | 3,000     | 8,000     | 20,000    | 40,000        |
| `weather.wetGround`            | no        | no        | yes       | yes       | yes           |
| `weather.splashes`             | —         | —         | —         | 1,024     | 4,096         |
| `weather.rippleStampsPerFrame` | —         | —         | 32        | 64        | 64            |
| `weather.puddles`              | —         | —         | —         | `screen`  | `screen`      |
| `weather.flashMap`             | —         | —         | 128       | 256       | 512           |
| `weather.flashLights`          | —         | —         | 2         | 2         | 2             |
| `weather.flashInFogVolume`     | no        | no        | no        | yes       | yes           |

`particles.gpuExtra` is the share of the extra GPU-only particles drawn over the original's records (ADR 0017 item 4).
GPU skinning (T-465) is not a level: it draws the same image faster.

T-465 adds three rows the level files carry: `particles.level` (the level itself, so the feature knows what it
builds), `particles.lit` (`false` at `classic`, `true` from `low`) and `particles.soft` (the soft fade in metres: none at
`classic` and `low`, 1, 1.5 and 2 from `medium`). A soft level or a splash pool derives the pre-pass at scale 0.5
(`derive`). As built, see [`time-of-day-weather.md`](time-of-day-weather.md#particles-and-weather-as-built-t-465).
Round 2 of T-465 changed two rows: **`low` is a cheaper streak variant** (3,000 of the map's drops) instead of the
composite, which measured about 0.7 ms at 2560x1440 (three full-screen blended sheets under MSAA 4), more than every
streak level; the composite stays the `compute-unusable` fallback and Ultra's far sheet. And `weather.wetGround` is new
(wet ground on a rain map from `medium`). Only the flash in the fog volume is not built (`flash-in-volume-needs-fog-volume`
turns it off while no fog volume exists).

### Texture quality

Texture quality (`textureQuality`, parameter `textures.quality`) selects the texture tier loaded when a scene builds:
`classic` uses the original packed textures, while `low`, `medium`, `high` and `ultra` request that reviewed KTX2 tier
and fall back to the nearest lower available tier and then `classic`. A scene starts at the saved tier. Changing Texture quality during play queues the currently used textures for background replacement. Each texture stays visible until its replacement is ready. A second change supersedes pending work. An unavailable replacement leaves its current texture visible. In development and debug builds, `graphics.textureQuality` is exposed as
a lever and console command (`window.botzin.graphics`, `?debug&levers=...`) that overrides the player setting for the
session until cleared or replaced by an Options edit.

A reviewed `original_nearest` decision locks that source image to Classic at every texture quality. For a model with mixed decisions the baker copies original-only embedded KTX2 slots from the Classic model and replaces only the approved slots. Generated material channels are independently approved and follow their own renderer toggles.

### Texture filtering and view distance as built (T-465)

**Texture filtering.** `classic` touches no texture. A Modern level walks the scene's materials once (their texture
properties and the texture nodes of their node graphs, each shared node once), and every _world_ texture (a sampled
image with mips and a linear magnification; never a render target, depth or storage texture, and never one without
mips or with a nearest filter) gets `LinearMipmapLinearFilter` and the level's anisotropy capped by
`renderer.getMaxAnisotropy()` (16 on the host). WebGPU accepts anisotropy only when the min, mag and mipmap filters are
all linear (r187 `WebGPUTextureUtils.js:187-191`), so the level sets trilinear with it. Each texture's own filter and
anisotropy are kept and put back at `classic`. r187 rebuilds a sampler when the texture's version moves
(`Sampler.update`, `Bindings.js:575-585`), so a change bumps `needsUpdate` once per texture (one re-upload on a settings
change, never per frame). Materials added after the change (a bot that spawns, an effect's first use) are picked up by
a sweep every 60 frames while a Modern level is on, which walks only materials it has not seen at that level.
**Mip bias: nothing replaces it, by decision (T-465).** A WebGPU sampler has no LOD bias (`GPUSamplerDescriptor` has
`lodMinClamp`, `lodMaxClamp` and `maxAnisotropy` only), so a bias would be a `textureSampleBias` (TSL
`texture().bias()`) in each world material's own graph. The case that would want one is a temporal upscale (TAAU, FSR 1
at render scale below 1), where a negative bias of `log2( scale )` restores texture detail lost to the smaller render;
Texture filtering's anisotropy already recovers most of it at grazing angles, the temporal resolve sharpens the rest
(RCAS), and a per-material bias would touch every Classic material's graph for a gain no frame has asked for. If a
render-scale level later shows mip blur, the bias goes into the material where it shows, through `texture().bias()`
driven by the render scale, not into the sampler.

**View distance.** The mission's `Sky.visibleDistance` is three things in the original: the far plane
(`GameProcessCameraQuery`, `bin:0x4840e0`, stored at `0x484162`), the end of the distance haze (`SceneState::getHaze`,
`bin:0x5cd630`) and the sky box's radius (`Sky::calcPoints`, `sky.cc:1162`). A farther far plane alone would draw
nothing more (the haze is whole at the old far plane) and a nearer one would clip the sky box, so the scale moves all
three: the far plane, the haze's start and end (the fog keeps its colour and curve over a longer or shorter span: the
"fog look stays" of the table, read as its shape, not its metres) and the sky group, scaled about the camera it follows
so the box, its fog bans and the cloud layers keep their angles on screen. The fog volumes are height bands with their
own distances and stay. The sink's `fog` levers apply on top of the scaled haze. At scale 1 (`classic`, `medium`)
nothing is touched. Geometry detail has its own control.

Code: `features/texture-filter-params.ts`, `features/texture-filtering.ts`, `view-distance.ts`, `render-stack.ts`
(`setViewDistance`, `scaleWithView`). Frames: `?feature=particles` pose `horizon` (the checker's far rows), T-465's
Attempt log.

### Geometry detail

Geometry detail multiplies the projected size used by the DTS level selector and the projection scale used by the
terrain chunk selector. At `1.5`, statics, bots and mounted weapons hold each mesh level to 1.5 times its original
transition distance. Terrain keeps the same chunk morphing and edge stitching with a tighter screen-error budget.
The multiplier applies on the next frame, even when the camera is still. Fog, the far plane and simulation use their
own distances. Classic defaults to `1.5` under the owner's
[exception to INV-LEVERS-001](../invariants/levers.md#inv-levers-001-tunable-parameters-are-exposed-as-grouped-levers-in-dev-and-debug-builds-only).
Set `graphics.geometryDetail` to `1` to compare with the original thresholds.

### Detail fade

Detail fade hides the moment a static, a bot or a mounted weapon swaps detail levels. It is always on, in every preset
Classic included, and has no player setting; debug builds can turn it off with the lever `detailFade.enabled`, which
swaps levels at once again. The original swaps a level the frame its projected size crosses a threshold
(`TSShapeInstance::selectCurrentDetail`, `ts/tsShapeInstance.cc:1399`). The port keeps the level choice unchanged; the
change only _triggers_ a fade that
then runs for a fixed time (`detailFade.seconds`, 0.25 s) whatever the camera does next. During it the old level
dithers out and the new one dithers in through complementary pixels of one 4x4 Bayer pattern on the screen, so the
two levels cover each pixel once: no alpha blending, no sorting, and the object is drawn twice only for that quarter
second. A fade by distance band would draw every object inside the band twice for as long as the camera stays there.
A change back to the level fading out turns the running fade around from where it is, so a camera resting at a
threshold does not pop. A static that details out fades out the same way. Only the scene's own camera starts a fade;
a reflection camera draws its own level at once.

Each mesh reads its fade through one per-object uniform (`onObjectUpdate`), so materials stay shared; the shadow
passes use the same mask. Every shape material discards through the mask, which turns off early depth rejection for
shapes; the shapes are a few dozen draws, so that cost is small next to the double draw it avoids.

The terrain is not part of the fade: its chunks already morph toward the coarser level over the original's grow
range (`packages/terrain/src/lod.rs`, `emitTerrChunk` `bin:0x620010`).

Code: `apps/game/src/render-kit/shapes/detail-fade.ts` (the state machine, the mask, the lever group `detailFade`),
`shape-detail.ts` (bots and weapons), `render-kit/world/static-view.ts` (statics).

## Dependencies and fallbacks

Settings are independent for the player, but some combinations cannot run as chosen. The resolver
(`resolveSettings( choice, { device, fallback } )` in `packages/graphics-presets/src/resolve-settings.ts`) expands each
setting, then applies these rules in order (`src/rules.ts`) and reports every change (rule, reason, setting,
parameter, from, to), so a settings screen can say why a choice was adapted. A combination is **adapted, never
refused**.

| Rule (id)                          | When                                                                        | Resolution                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `traa-with-dynamic-resolution`     | `aa.kind` `traa` with Dynamic resolution on                                 | `taau` (TRAA restarts its history on resize)                                                                                 |
| `traa-with-render-scale`           | `aa.kind` `traa`, Dynamic resolution off, Target resolution below 1         | `taau` (TRAA cannot draw below output size; T-456)                                                                           |
| `gtao-needs-temporal`              | `ao.kind` `gtao` without a temporal `aa.kind`                               | `ssao`                                                                                                                       |
| `gi-probes-need-realtime-sun`      | `gi.kind` `probes` with `lighting.model` `baked` (Shadow quality `classic`) | probes off                                                                                                                   |
| `ambient-needs-realtime-lighting`  | a sky ambient, sky visibility or AO with `lighting.model` `baked`           | `ambient.model` `classic`, sky visibility off, AO off (no pre-pass for it): the baked materials have no ambient term (T-458) |
| `compute-unusable`                 | the device has no usable compute (compatibility mode, or no WebGPU backend) | probes off; fog volume becomes the 8-step march; shafts march; rain composite; no extra GPU particles                        |
| `shafts-need-shadows`              | shafts or the volumetric shadow with `shadows.cascades` 0                   | shafts and volumetric shadow off                                                                                             |
| `flash-lights-need-light-buffer`   | `weather.flashLights` without `lights.mode` `buffer`                        | off; the ambient lift remains                                                                                                |
| `flash-in-volume-needs-fog-volume` | `weather.flashInFogVolume` without the fog volume                           | off; the layer lift remains                                                                                                  |
| `ripple-stamps-need-ripples`       | rain ripple stamps without the water ripple field                           | off; the procedural ripple normal                                                                                            |
| `puddles-need-screen-reflections`  | puddles reading the screen reflection without one                           | `sky`: puddles reflect the sky cube                                                                                          |
| `flash-map-needs-modern-clouds`    | the lightning flash map over Classic clouds                                 | off; ambient lift only                                                                                                       |

Rules that cannot fire because one setting owns both sides are not rules but level-file facts, checked by the schema
tests: a temporal `aa.kind` has `render.msaaSamples` 0, and a shadowed local light needs cascades (both Shadow
quality). The pre-pass and the depth pyramid are derived, not adapted (above). The device facts (`compute`,
`compatibility`, `classicOnly`) are read once after `await renderer.init()` (`readDeviceFacts`, r187
`WebGPUBackend.js:258`) and passed in as data.

A `classicOnly` device (the WebGL 2 fallback shell, ADR 0066,
[renderer backends](../specs/game/engine/renderer-backends.md#the-webgl-2-shell)) is handled before the rules: every
setting outside `CLASSIC_ONLY_FREE_SETTINGS` (`cameraFov`, `cameraShake`, `limitFps`, `targetFps`, `textureFiltering`,
`textureQuality`) resolves to its
`classic` level, the report lists each one among its adapted entries with the rule id `webgl2-classic-only`, and no "not built"
entry is reported for a locked setting.

## The schema

As built (T-451, ADR 0050 Decisions 2 and 3):

- **The player's choice** is `{ <setting id>: value }`: a level name for a dropdown; a number in range or a level name
  for a slider; a flag or a level name for a check. A missing setting takes the `fallback` level (`classic` by default).
- **The levels** are data: `packages/graphics-presets/presets/settings/<id>.json`, checked by
  `schema/setting.schema.json` and `checkSetting`. Each file has `id`, `label`, `control`, the feature `page`, `built`
  (`true`, `false` or a list of built levels), a slider's `range`, `levels` (every level a flat map of dotted parameter
  paths to `null`, a boolean, a number, a string or a number array, every level owning the same keys) and a `cite` per
  level. No parameter is owned by two settings.
- **The result** is `{ id, settings, params, preset, report }`: `id` is `classic` exactly when every setting holds its
  `classic` value; `params` holds every parameter after the rules plus the derived ones; `preset` is ADR 0018's
  `GraphicsPreset` (render, lighting, fog, features, hud, output, cite), the shape the render stack consumes;
  `report` lists the rules' changes, then the settings whose value is `not-built`.
- **Fixed fields** are not settings: `render.maxRenderDpr`, `output.toneMapping` (the encode's operator stays `none`;
  ADR 0051 runs the Modern curve before it whenever `lighting.model` is `realtime`, T-457) and `hud.frame`
  come from `presets/classic.json`, and bloom's radius and threshold are look values from `presets/modern.json`.
- `presets/modern.json` and the `custom` id stay for the debug `?preset=` switch until the settings replace it.

## Player preferences

The lobby exposes Low, Medium, High and Ultra graphics quality, Shadows, Post-processing, Positional audio (T-554: the [audio spec](../specs/game/engine/audio.md#positional-audio-setting) owns it; on unless the profile chose Classic) and Foot IK (T-537: on by default; the [animation spec](../specs/game/engine/animation.md#foot-ik-setting) owns its rule, and a stored change reaches a running match through `onPlayerSettingsChange`). Each quality copies the
named tier's existing values. Turning Shadows off selects Classic lighting and disables the match's projected shadows.
Turning Post-processing off uses the Classic bloom, depth of field, motion blur and lens effects settings. Anti-aliasing
and resolution continue to follow the chosen tier. The lobby renderer can apply these changes as one transaction.

The browser profile stores these choices alongside the three [volume controls](../specs/game/engine/audio.md#player-volumes).
The settings screen starts at Low with Shadows on and Post-processing off. A match opened before preferences are saved
uses its existing startup preset. Subsequent matches apply the saved choices before their first frame. An explicit debug
preset takes precedence in a debug build.

Video’s [graphics benchmark](../specs/ui/classic-menu.md#graphics-benchmark) measures individual controls on two local maps and saves its verified choices to the current profile. It starts on player request.

## Choosing the first settings (deferred)

Decided by the task that adds the player's settings (ADR 0050 Decision 7). The proposal stands: phones and software
adapters (`GPUAdapterInfo.isFallbackAdapter`) start at `classic`; otherwise a short measured run behind the loading
screen picks the highest uniform level within the class budget, then raises or lowers single settings by measured
cost; `detect-gpu` (pmndrs) is compared with that benchmark in the ADR.

## Levers

Built (T-451, ADR 0050 Decision 5; [`../architecture/levers.md`](../architecture/levers.md)):

- **`graphics.<setting>`**, one lever per visible setting in the group `graphics` (`apps/game/src/render-kit/stack/
graphics-levers.ts`, built from the level files): a select of the five levels, a number over a slider's range, or a
  flag; defaults are the `classic` values. The match binds it over its world's settings at `activate` and it shows in
  the Inspector as "Levers: graphics". A refused value throws in the binding, so the registry rolls it back.
- **`window.botzin.graphics`** in a debug session (`apps/game/src/debug/graphics-commands.ts`): `get(id?)`,
  `set(id, value)`, `setMany({...})`, `applyToAll(level)`, `export()` (JSON text), `report()`, `list()`, `params()`,
  `preset()`. A refusal returns `{ error }`. Setting through `window.botzin.levers.set('graphics.<id>', value)` also
  updates the panel; the `graphics` commands do not notify the panel.
- **The controller** (`createGraphicsSettings`, `render-kit/stack/graphics-settings.ts`) resolves on each change,
  never per frame, and applies the built part to the pipeline at a frame boundary in one transaction: Bloom intensity
  through `setFeatures`, the frame backbone through `setFrame` (T-453), and Anti-aliasing, Target resolution, Dynamic
  resolution and Resample sharpness through `setResolve` (T-456). Limit fps and Target fps reach the engine loop's frame
  cap, which the match definition attaches (`attachFrameCap`).
- **A feature's own parameters** are levers in a group named after the feature (`shadows.mapSize`, `ao.radius`): a
  lever path has one dot (`packages/levers/src/schema.ts`). Sweeping them with the Inspector's Performance tab open is
  how a phase replaces a proposal here with a measured value, which it writes back into the level file with a
  citation.

```js
// ?match&debug (add &inspector for the panel)
window.botzin.graphics.set('bloomIntensity', 1); // built: the bloom stage appears
window.botzin.graphics.set('shadowQuality', 'high'); // [{ kind: 'not-built', setting: 'shadowQuality', value: 'high' }]
window.botzin.graphics.applyToAll('classic'); // [] and the Classic frame
await window.botzin.levers.set('graphics.aoQuality', 'medium');
```

## Oracle additions

1. **Schema.** Every level file validates; each dependency rule has a test that builds the conflicting combination and
   checks the resolver's output and its report. Built: `packages/graphics-presets/src/settings.test.ts`,
   `resolve-settings.test.ts` ("the dependency rules").
2. **Independence.** For every pair of settings, at every level of the second over a `classic` and an `ultra`
   background, moving the first setting through its levels changes only its own parameters, those the rules may
   write, and the derived ones. Built: `resolve-settings.test.ts` ("independence").
3. **Look values are level-independent.** No look parameter appears in any level file. Built: `settings.test.ts`.
4. **Per-level cost.** For each setting and level, `test:perf` on the host at 1080p records the on-minus-off GPU time
   with the other settings at `medium`. Each feature phase; T-452 builds the harness.
5. **Class budgets.** For each machine class, "apply to all" at its default level keeps the frame within the class
   budget on the MVP map's standard camera path. T-466.
6. **Ordering.** For every setting, every parameter is monotonic from `low` to `ultra` (numbers, flags, `null` lowest,
   arrays by size, enums by a declared order); the exceptions are listed with their reasons in `settings.test.ts`.
   Built.
7. **First run.** Deferred with the first-run choice.
8. **Classic.** Every setting at `classic` resolves to exactly `presets/classic.json`. Built: `resolve-settings.test.ts`.

## Covers

- `packages/graphics-presets/src/settings.ts` the level files' loader and checks
- `packages/graphics-presets/src/rules.ts` the dependency rules and derived parameters
- `packages/graphics-presets/src/resolve-settings.ts` the resolver and its projection onto the preset
- `packages/graphics-presets/presets/settings/` the level files
- `apps/game/src/render-kit/stack/graphics-settings.ts` the controller over a pipeline
- `apps/game/src/engine/player-settings.ts` browser preferences and their graphics transaction
- `apps/game/src/engine/player-settings.test.ts` defaults, persistence and validation
- `apps/game/src/render-kit/stack/graphics-settings.test.ts` the renderer settings and their target calls
- `apps/game/src/scenes/match/world.test.ts` the match's startup graphics and projected shadows
- `apps/game/src/render-kit/stack/graphics-levers.ts` the `graphics` lever group
- `apps/game/src/debug/graphics-commands.ts` `window.botzin.graphics`
- `apps/game/src/render-kit/stack/resolve-setup.ts` what the six resolve and resolution settings ask of the frame
- `apps/game/src/render-kit/stack/features/texture-filter-params.ts` Texture filtering as data (T-465)
- `apps/game/src/render-kit/stack/features/texture-filtering.ts` the texture filtering feature (T-465)
- `apps/game/src/render-kit/stack/view-distance.ts` View distance as data and the live scale (T-465)
- `apps/game/src/render-kit/shapes/detail-fade.ts` Detail fade: the timed level fade, its mask and its lever group
- `apps/game/src/render-kit/shapes/detail-fade.test.ts` the fade's timing, reversal and complementary shares
