# Quality settings

> **Status:** Planned

Every Modern rendering setting the player can change, the levels each one has, the parameter values behind every
level, the rules that keep a combination valid, and how the first settings are chosen on a new machine. The feature
pages explain each parameter; this page sets their values side by side.

## Reasoning

- **Quality is per setting, not global (owner, 2026-11-10).** Shadows, ambient occlusion, global illumination, local
  lights, reflections, water, fog, clouds, effects and anti-aliasing each have their own level, so a player tunes
  what matters to them and what their machine can afford: ultra clouds with low shadows is a valid choice. "Apply to
  all" buttons that set every setting to one level exist as a convenience; they are not the model.
- **One schema, values not code** (ADR 0018 Decision 1, INV-DATA-001). A setting's level is a named set of parameter
  values in JSON. The player's choice is a small object of setting to level, expanded by a pure resolver into the
  full parameter set.
- **Quality and look are separate.** A level changes how well something is computed (resolution, samples, cascades,
  grid size, probe count) and whether it runs at all. It does not change what the game looks like when it runs: fog
  layers, ambient intensity, AO radius, Fresnel, bloom strength and the tone curve are **look values**, the same at
  every level, tuned once against the reference frames. That keeps every combination the same game.
- **Classic is not a level.** Classic's values are fixed by evidence (ADR 0018 Decision 3, INV-LEVERS-001); none of
  this page applies to it, except `render.maxRenderDpr`, which Classic already has as a performance value.
- **Each feature page's `low` to `ultra` is that feature's setting.** Where a page ties one feature to another (for
  example "on the temporal tiers"), it means the other setting's value: a feature reads the **anti-aliasing setting**
  to know whether the resolve is temporal, never a global tier.
- **Players see about a dozen controls, the renderer many parameters.** The reference game works the same way: Shadow
  Quality, Liquid Detail, SSAO, Depth Effects, Compute Effects, Render Scale and Anti-aliasing are separate controls
  (`wow-globalstrings`). Individual parameters are levers in debug builds only.

## The settings

| Setting             | Levels                                                        | What changes between levels                                                                                                                  | Page                                                   |
| ------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Render scale        | Off, fixed 50% to 100%, or Automatic with a target frame rate | The scene's render size; Automatic is the dynamic-resolution controller                                                                      | [`dynamic-resolution.md`](dynamic-resolution.md)       |
| Anti-aliasing       | Multisample, FXAA, Temporal                                   | The resolve family; Temporal picks TRAA or TAAU from the render scale                                                                        | [`temporal-aa.md`](temporal-aa.md)                     |
| Shadows             | Low, Medium, High, Ultra                                      | Cascades, map size, distance, filter, contact shadows                                                                                        | [`lighting-shadows.md`](lighting-shadows.md)           |
| Local lights        | Low, Medium, High, Ultra                                      | Light count, pool or light buffer                                                                                                            | [`lighting-shadows.md`](lighting-shadows.md)           |
| Ambient occlusion   | Off, Low, Medium, High, Ultra                                 | Technique, scale, samples                                                                                                                    | [`ambient-occlusion.md`](ambient-occlusion.md)         |
| Global illumination | Low, Medium, High, Ultra                                      | Sky ambient and terrain sky visibility; probe GI from High                                                                                   | [`global-illumination.md`](global-illumination.md)     |
| Reflections         | Low, Medium, High, Ultra                                      | Sky only, screen-space, pyramid march, planar fallback                                                                                       | [`reflections.md`](reflections.md)                     |
| Water               | Low, Medium, High, Ultra                                      | Wave model, foam, ripples, refraction                                                                                                        | [`water.md`](water.md)                                 |
| Fog and volumetrics | Low, Medium, High, Ultra                                      | Per-pixel evaluator, light shafts, the fog volume and its size                                                                               | [`fog.md`](fog.md), [`volumetrics.md`](volumetrics.md) |
| Clouds              | Low, Medium, High, Ultra                                      | The cloud technique, from a lighter realistic one at Low to raymarched                                                                       | [`clouds.md`](clouds.md)                               |
| Weather             | Off, Low, Medium, High, Ultra                                 | Rain technique and drop count, splashes, ripple stamps, puddles, lightning flash map, lights and fog glow; matters only on maps with weather | [`time-of-day-weather.md`](time-of-day-weather.md)     |
| Effects             | Off, Low, High                                                | Bloom resolution, extra GPU particles                                                                                                        | [`frame.md`](frame.md)                                 |

The parameter tables below give each setting's levels as columns. A setting with no Off level always runs in some
form, because the look depends on it (fog, shadows, sky).

Two things that look like settings are not levels ([`time-of-day-weather.md`](time-of-day-weather.md)): the **sky state** (where the
sun is) is simulation state (`SkySetting` in the match setup and `MatchState.sky`, hashed, the same for every peer,
absent by default: the mission's own sun), and the **weather** is the map's own (iceland's rain, swamp's and deadcolony's lightning). The Weather setting only chooses how well a
map's weather is drawn. There are no time presets for now: Modern follows each original map's look.
**Reduce flashing** is an accessibility option outside the levels, off by default; with it on,
lightning flashes are capped below the WCAG 2.3.1 threshold.

## Machine classes and budgets

The budgets are guidance for the automatic choice and the "apply to all" buttons; a player may exceed them on a
machine below a level's class. On the class a level is meant for, every setting at that level together must fit its
row, and every setting at its highest level holds 60 fps (owner, 2026-11-17; [`frame.md`](frame.md), "The all-on
rule").

| Class                                  | Frame budget, host GPU ms at 1080p (proposal, [`frame.md`](frame.md)) | Default for this class          |
| -------------------------------------- | --------------------------------------------------------------------- | ------------------------------- |
| Phones                                 | 0.45 (the MVP budget, ADR 0012)                                       | **Classic** (owner, 2026-11-10) |
| Older integrated GPUs                  | 0.45                                                                  | Modern, every setting Low       |
| Current integrated GPUs, entry laptops | 1.8                                                                   | Modern, every setting Medium    |
| Mid-range discrete GPUs                | 5                                                                     | Modern, every setting High      |
| High-end discrete GPUs                 | 10                                                                    | Modern, every setting Ultra     |

**Low on a phone.** A player who switches a phone to Modern gets Low everywhere first. MSAA on a tile-based mobile
GPU resolves inside the tile and costs little bandwidth, which is why Low anti-aliasing is Multisample; Low renders
below output size with Automatic render scale, and its effects are the ones that cost nothing per frame
(terrain-derived textures, the closed-form fog).

## Parameter table

Every value is a **proposal**: the implementing task of each feature measures each level's cost and may move a value,
recording why. A value in a cell that the feature page marks `rebuild` is applied at a frame boundary (ADR 0018
Decision 1.4). `—` means the feature is off at that level. Each table's columns are the levels of **its own setting**.

### Render scale and anti-aliasing ([`dynamic-resolution.md`](dynamic-resolution.md), [`temporal-aa.md`](temporal-aa.md))

These two settings are chosen independently in the settings screen; the table shows the values the "apply to all"
buttons and the automatic choice use for each class.

| Parameter                       | `low`         | `medium`      | `high`            | `ultra` |
| ------------------------------- | ------------- | ------------- | ----------------- | ------- |
| `render.maxRenderDpr`           | 1             | 1.5           | 1.75              | 2       |
| `dynamicResolution.enabled`     | yes           | yes           | yes               | no      |
| `dynamicResolution.min` / `max` | 0.5 / 1       | 0.59 / 1      | 0.67 / 1          | —       |
| `aa.kind`                       | `msaa`        | `msaa`        | `taau`            | `traa`  |
| upscale when below 1            | `fsr1`        | `fsr1`        | (in `taau`)       | —       |
| `aa.sharpness`                  | 0.2 (in FSR1) | 0.2 (in FSR1) | 0.3               | 0.4     |
| `aa.mipBias`                    | 0             | 0             | `log2(scale) - 1` | -0.5    |

Temporal anti-aliasing uses `taau` whenever Automatic render scale is on, and `traa` at a fixed 100%, because TRAA
restarts its history on every size change ([`temporal-aa.md`](temporal-aa.md)). The sharpness values follow the reference, which runs RCAS at 0.2 stops
after its upscale (`cap-*`, [`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), section 8).

### Shared inputs ([`frame.md`](frame.md)), derived, not a setting

The resolver sets these from the settings that need them (the dependency rules below); the columns show the result
when every setting is at that level.

| Parameter       | `low`           | `medium` | `high` | `ultra` |
| --------------- | --------------- | -------- | ------ | ------- |
| `prePass.scale` | — (no consumer) | 0.5      | 1      | 1       |
| `depthPyramid`  | —               | —        | yes    | yes     |

### Shadows and local lights ([`lighting-shadows.md`](lighting-shadows.md)), two settings

| Parameter                | `low`      | `medium`   | `high`     | `ultra`             |
| ------------------------ | ---------- | ---------- | ---------- | ------------------- |
| `lighting.model`         | `realtime` | `realtime` | `realtime` | `realtime`          |
| `shadows.cascades`       | 1          | 2          | 3          | 4                   |
| `shadows.mapSize`        | 1024       | 1024       | 2048       | 2048                |
| `shadows.distance` (m)   | 40         | 80         | 180        | 300                 |
| `shadows.fade`           | no         | yes        | yes        | yes                 |
| `shadows.filter`         | `pcf`      | `pcf`      | `pcf-wide` | `pcss`              |
| `shadows.terrainHorizon` | yes        | yes        | yes        | yes                 |
| `shadows.contact`        | —          | —          | scale 0.5  | scale 1             |
| `lights.maxLocal`        | 4          | 8          | 16         | 32                  |
| `lights.mode`            | `pool`     | `buffer`   | `buffer`   | `buffer`            |
| `lights.shadowedLocal`   | —          | —          | —          | — (measured option) |

### Global illumination and ambient occlusion ([`global-illumination.md`](global-illumination.md), [`ambient-occlusion.md`](ambient-occlusion.md)), two settings

The `ao.*` rows are the Ambient occlusion setting (whose Off level turns them all off); the others are Global
illumination.

| Parameter                       | `low`        | `medium` | `high`   | `ultra`                           |
| ------------------------------- | ------------ | -------- | -------- | --------------------------------- |
| `ambient.model`                 | `hemisphere` | `sh`     | `sh`     | `sh`                              |
| `skyVisibility.enabled`         | yes          | yes      | yes      | yes                               |
| `skyVisibility.resolution`      | 1            | 1        | 2        | 2                                 |
| `skyVisibility.rays`            | 16           | 32       | 32       | 64                                |
| `skyVisibility.bend`            | 0            | 0.5      | 1        | 1                                 |
| `ao.kind`                       | —            | `ssao`   | `gtao`   | `gtao`                            |
| `ao.scale`                      | —            | 0.5      | 0.5      | 0.5                               |
| `ao.samples`                    | —            | 8        | 16       | 32                                |
| `ao.multiBounce`                | —            | yes      | yes      | yes                               |
| `gi.kind`                       | —            | —        | `probes` | `probes` (`probes+ssgi` optional) |
| `gi.probeSpacing` (m) x layers  | —            | —        | 8 x 3    | 4 x 3                             |
| `gi.raysPerProbe`, `gi.storage` | —            | —        | 64, `sh` | 128, `octahedral`                 |
| `gi.bounces`                    | —            | —        | 2        | 3                                 |

### Reflections ([`reflections.md`](reflections.md))

| Parameter                   | `low` | `medium` | `high`       | `ultra`         |
| --------------------------- | ----- | -------- | ------------ | --------------- |
| `reflections.water`         | `sky` | `screen` | `screen-hiz` | `screen+planar` |
| `reflections.scale`         | —     | 0.5      | 0.5          | 1               |
| `reflections.steps`         | —     | 12       | —            | —               |
| `reflections.maxIterations` | —     | —        | 64           | 128             |
| `reflections.planarScale`   | —     | —        | —            | 0.5             |
| `reflections.skyCubeSize`   | 32    | 64       | 128          | 128             |

### Fog and volumetrics ([`fog.md`](fog.md), [`volumetrics.md`](volumetrics.md))

| Parameter                              | `low`         | `medium`         | `high`            | `ultra`           |
| -------------------------------------- | ------------- | ---------------- | ----------------- | ----------------- |
| `fog.model`                            | `layers`      | `layers`         | `layers`          | `layers`          |
| `fog.evaluator` (per fragment)         | `closed-form` | `march`, 8 steps | (volume)          | (volume)          |
| `fog.maxLayers`                        | 2             | 3                | 4                 | 6                 |
| `fog.volume`                           | —             | —                | 96 x 54 x 64      | 160 x 90 x 128    |
| `fog.volume.range` (m)                 | —             | —                | map view range    | map view range    |
| `fog.volume.history`                   | —             | —                | 0.9, reprojected  | 0.95, reprojected |
| `fog.volume.lamps`, `fog.volume.noise` | —             | —                | no, no            | yes, yes          |
| `shafts.kind`                          | —             | `march`          | (from the volume) | (from the volume) |
| `shafts.scale`                         | —             | 0.25             | —                 | —                 |
| `shafts.steps`                         | —             | 16               | —                 | —                 |
| `volumetricShadow.mapSize`             | —             | 512              | 1024              | 1024              |

### Water ([`water.md`](water.md)) and clouds ([`clouds.md`](clouds.md))

Their parameter tables are on their own pages, which were written after this page; their levels follow the same
rules.

### Weather ([`time-of-day-weather.md`](time-of-day-weather.md))

Every value is a proposal of that page ("Settings and parameters"); `—` means off. On a map without weather nothing is built at any
level.

| Parameter                            | `off` | `low`        | `medium`  | `high`    | `ultra`       |
| ------------------------------------ | ----- | ------------ | --------- | --------- | ------------- |
| `weather.rain`                       | —     | `composite`  | `streaks` | `streaks` | `streaks+far` |
| `weather.drops`                      | —     | —            | 8,000     | 20,000    | 40,000        |
| `weather.splashes`                   | —     | —            | —         | 1,024     | 4,096         |
| `weather.rippleStampsPerFrame`       | —     | — (normal)   | 32        | 64        | 64            |
| `weather.puddles`                    | —     | —            | —         | yes       | yes           |
| `weather.flashMap`                   | —     | — (analytic) | 128       | 256       | 512           |
| `weather.flashLights` (light buffer) | —     | —            | 2         | 2         | 2             |
| `weather.flashInFogVolume`           | —     | —            | —         | yes       | yes           |

### Effects ([`frame.md`](frame.md))

| Parameter           | `off` | `low`     | `high`  |
| ------------------- | ----- | --------- | ------- |
| `features.bloom`    | —     | scale 0.5 | scale 1 |
| extra GPU particles | —     | half      | full    |

## Dependencies and fallbacks

Settings are independent for the player, but some combinations need adjusting. The **resolver** (the pure
`resolve( settings, device )` of `packages/graphics-presets`, ADR 0018 Decision 1.2) expands each setting's level
into parameters, then applies these rules in order and reports every change it made, so the settings screen can say
why a choice was adapted (for example "Ambient occlusion High uses the multisample variant because anti-aliasing is
not Temporal").

| Rule                                                                                                       | Reason                                                                       | Resolution                                              |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| `aa.kind` `traa` or `taau` requires scene MSAA 0                                                           | `three-traa` `TRAANode.js:18`, `three-taau`                                  | MSAA is set to 0                                        |
| `aa.kind` `traa` with dynamic resolution on                                                                | TRAA restarts history on resize                                              | `traa` becomes `taau`                                   |
| `ao.kind` `gtao` when Anti-aliasing is not Temporal                                                        | GTAO needs accumulation ([`ambient-occlusion.md`](ambient-occlusion.md))     | becomes `ssao`                                          |
| `gi.kind` `probes+ssgi` requires the temporal family and `rg11b10ufloat-renderable`                        | `three-ssgi` `SSGINode.js:181-190, 414-418`                                  | `gi.kind` becomes `probes`                              |
| `ao`, `ssgi`, `shadows.contact`, `reflections.water` beyond `sky` require the pre-pass                     | They read its depth or normals                                               | `prePass.scale` raised to the largest consumer's        |
| `reflections.water` `screen-hiz` requires `depthPyramid`                                                   |                                                                              | pyramid on                                              |
| `gi.kind` `probes` and `fog.volume` require compute with write-only storage and a non-compatibility device | [`compute-and-threads.md`](compute-and-threads.md)                           | `fog.volume` off                                        |
| `shafts.kind` `march` and `fog.volume` require `shadows.cascades` above 0                                  | The march samples the volumetric shadow map, rendered with the sun's shadows | `shafts` off                                            |
| `lights.shadowedLocal` requires `shadows.cascades` above 0                                                 | Shadow maps on at all                                                        | off                                                     |
| `lights.mode` `buffer` requires the pre-pass                                                               | It reads pre-pass depth and normals                                          | `prePass.scale` raised, or `lights.mode` becomes `pool` |
| `weather.flashLights` requires `lights.mode` `buffer`                                                      | The flash on the ground is a light-buffer rectangle                          | flash on the ground becomes the ambient lift            |
| `weather.flashInFogVolume` requires `fog.volume`                                                           | The flash term is added in the volume's integrate pass                       | layer ambient lift                                      |
| `weather.rippleStampsPerFrame` requires the water ripple simulation                                        | Raindrops stamp the ripple field                                             | Lagarde's procedural ripple normal                      |
| `weather.puddles` requires `reflections.water` beyond `sky`                                                | Puddles read the screen-space reflection                                     | puddles reflect the sky cube only                       |
| `weather.flashMap` requires Clouds above Off                                                               | The flash map lights the clouds                                              | analytic glow off; ambient lift only                    |
| Anything requiring compute on a device whose compute is unusable                                           | Compatibility mode, or a measured failure                                    | the CPU fallback where one exists, else off             |

Each rule is a pure function with a test (Bun, no GPU). The device facts the resolver needs (features, limits,
compatibility mode) are read once after `await renderer.init()` and passed in as data.

## The schema

The existing schema (`packages/graphics-presets/schema/preset.schema.json`) has `render`, `output`, `lighting`,
`fog`, `features` and `hud`, and preset ids `classic`, `modern` and `custom` (ADR 0018 Decision 1). Per-setting
quality changes that shape, which ADR A records ([`roadmap.md`](roadmap.md)):

- **The player's choice** is `{ id: "modern", settings: { shadows: "high", ao: "medium", clouds: "ultra", ... } }`,
  one level per setting, plus `renderScale` and `antiAliasing`. A missing setting takes the machine class's default.
  `custom` as a separate id is no longer needed: every Modern choice is per setting.
- **The levels** are data: one file per setting, `presets/modern/<setting>.json`, mapping each level to the
  parameter values of the tables below. The resolver merges the chosen levels into the full parameter object that the
  feature modules already consume (the example below).
- Every Modern value carries a `cite` like Classic's, pointing at the feature page and the measurement that set it. A
  proposal value cites this page until its task replaces it with a measurement.
- The validator accepts only levels a setting defines; the resolver then applies the dependency rules.
- **Not in the levels:** the sky state lives in the simulation's match setup and state (`SkySetting`, read-only for
  game logic, changed only by the `SetSky` debug command in a local debug match), so no player's settings change it, and "Reduce flashing" is an accessibility option beside the settings, off by
  default ([`time-of-day-weather.md`](time-of-day-weather.md)).

The resolved parameter object for "every setting High" (abridged):

```json
{
  "id": "modern",
  "settings": {
    "shadows": "high",
    "lights": "high",
    "ao": "high",
    "gi": "high",
    "reflections": "high",
    "water": "high",
    "fog": "high",
    "clouds": "high",
    "weather": "high",
    "effects": "high"
  },
  "render": { "maxRenderDpr": 1.75, "msaaSamples": 0 },
  "output": { "toneMapping": "none" },
  "lighting": {
    "model": "realtime",
    "shadows": {
      "cascades": 3,
      "mapSize": 2048,
      "distance": 180,
      "fade": true,
      "filter": "pcf-wide"
    }
  },
  "ambient": { "model": "sh" },
  "skyVisibility": {
    "resolution": 2,
    "rays": 32,
    "bend": 1
  },
  "fog": {
    "model": "layers",
    "maxLayers": 4,
    "volume": { "grid": [96, 54, 64], "history": 0.9, "lamps": false }
  },
  "features": {
    "aa": { "kind": "taau", "sharpness": 0.3 },
    "dynamicResolution": { "min": 0.67, "max": 1 },
    "ao": { "kind": "gtao", "scale": 0.5, "samples": 16 },
    "gi": {
      "kind": "probes",
      "probeSpacing": 8,
      "probeLayers": [1, 4, 12],
      "raysPerProbe": 64,
      "bounces": 2,
      "storage": "sh"
    },
    "lights": { "mode": "buffer", "maxLocal": 16 },
    "reflections": { "water": "screen-hiz", "scale": 0.5, "maxIterations": 64 },
    "contactShadows": { "scale": 0.5 },
    "weather": {
      "rain": "streaks",
      "drops": 20000,
      "splashes": 1024,
      "rippleStampsPerFrame": 64,
      "puddles": true,
      "flashMap": 256,
      "flashLights": 2,
      "flashInFogVolume": true
    },
    "bloom": { "strength": 1, "radius": 0.5, "threshold": 0 }
  },
  "hud": { "frame": "modern" },
  "cite": {
    "features.ao": "docs/modern-rendering/ambient-occlusion.md; proposal"
  }
}
```

`output.toneMapping` stays `none` until the tone-mapping ADR ([`roadmap.md`](roadmap.md)); look values (fog colour,
AO radius, ambient intensity) live with the map's content or the feature, not in a level.

## What the player sees

The settings screen (a product setting, not a lever: ADR 0018 Decision 1.3):

- **Graphics style:** Classic or Modern.
- **Apply to all:** Low, Medium, High, Ultra buttons that set every Modern setting to that level at once.
- **One row per setting** from the table above, each with its own levels, and next to each an **estimated cost**
  for this machine (from the first-run measurement and each level's measured share, below), so the player sees what
  a change buys and costs.
- A change applies at once (a frame or two of compile time for `rebuild` changes), and the screen says when the
  resolver adapted something because of a dependency or the device.

Choosing a level copies that level's values for every parameter of the setting; it never invents a value.

## Choosing the first settings

[`dynamic-resolution.md`](dynamic-resolution.md), "First-run choice":

1. **Phones default to Classic** (owner, 2026-11-10). A phone is recognised from the browser's mobile hint
   (`navigator.userAgentData.mobile` where available) or a coarse primary pointer with a small screen. The player
   can switch to Modern and set any level.
2. A software adapter (`GPUAdapterInfo.isFallbackAdapter`) gets Classic too.
3. Otherwise, behind the loading screen, render the first match scene for about one second with every setting at
   Medium and then at High, reading GPU time; pick the highest uniform level within the class budget. Then, if
   there is headroom, raise settings one level at a time in the order of most visible gain per millisecond (fog,
   GI, shadows, AO, clouds, reflections, water, effects), and if over budget lower them in the reverse order, each
   step using the per-level costs measured by the features' `test:perf` entries.
4. Store the result with the user's settings. Automatic render scale absorbs the difference between that
   measurement and real play.

## Levers

Every parameter in the tables is also a lever in debug builds (INV-LEVERS-001, ADR 0019), in the feature's lever
group (`graphics.shadows.mapSize`, `graphics.ao.radius`, ...), driven by console commands, never by the settings
screen. Sweeping a value with levers and reading the Inspector's Performance tab is how a task replaces a proposal in
these tables with a measured value, which it then writes back into the setting's level file with a citation.

## Oracle additions

1. **Schema.** Every setting's level file validates; each dependency rule has a test that builds the conflicting
   combination and checks the resolver's output and its report.
2. **Independence.** For every pair of settings, changing one setting's level changes only the parameters that
   setting owns, plus those the dependency rules name; a test enumerates the pairs.
3. **Look values are level-independent.** A test reads every level file and asserts that no look value appears in
   them.
4. **Per-level cost.** For each setting and level, `test:perf` on the reference host at 1080p records the on-minus-off
   GPU time with the other settings at Medium; the settings screen's estimates come from these numbers.
5. **Class budgets.** For each machine class, "apply to all" at its default level keeps the whole frame at or under
   the class budget on the MVP map's standard camera path.
6. **Ordering.** For every setting, the parameter values are monotonic from its lowest to its highest level (more
   samples, larger maps, higher scale), checked by a test; an exception is listed with its reason.
7. **First run.** Phones and software adapters start in Classic; a test injects the adapter and pointer facts.
