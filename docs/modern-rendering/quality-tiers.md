# Quality tiers and user settings

> **Status:** Planned

Every Modern parameter, its value on each of the four tiers, the rules that keep a combination valid, how a player
chooses and overrides them, and how the first tier is picked on a new machine. The feature pages explain each
parameter; this page is the one place their values are set side by side.

## Reasoning

- **One schema, values not code** (ADR 0018 Decision 1, INV-DATA-001). A tier is a JSON value of the
  `GraphicsPreset` schema, like Classic. Custom is a base plus overrides of the same schema, so every choice a
  player can make is a value some feature already supports.
- **Quality and look are separate.** A tier changes how well something is computed (resolution, samples, cascades,
  grid size) and whether it runs at all. It does not change what the game looks like when it does run: fog colour,
  ambient intensity, AO radius, Fresnel, bloom strength and the tone curve are **look values**, the same on every
  tier, tuned once against the reference frames. That keeps `low` and `ultra` the same game.
- **Classic is not a tier.** Classic's values are fixed by evidence (ADR 0018 Decision 3, INV-LEVERS-001). Nothing
  on this page applies to it, except `render.maxRenderDpr`, which Classic already has as a performance value (ADR
  0018, owner answer 1).
- **Players think in a few settings, the renderer in many parameters.** The settings screen shows about ten
  controls, as the reference game does (`wow-globalstrings`: Shadow Quality, Liquid Detail, SSAO, Depth Effects,
  Compute Effects, Render Scale, Resample Quality, Anti-aliasing). Each control moves a group of parameters together
  between tier values. Individual parameters are levers in debug builds only.

## The tiers

| Tier     | Meant for (planning class)             | Frame budget, host GPU ms at 1080p (proposal, [`frame.md`](frame.md)) | Anti-aliasing family |
| -------- | -------------------------------------- | --------------------------------------------------------------------- | -------------------- |
| `low`    | Phones, older integrated GPUs          | 0.45 (the MVP budget, ADR 0012)                                       | Spatial (MSAA)       |
| `medium` | Current integrated GPUs, entry laptops | 1.8                                                                   | Spatial (MSAA)       |
| `high`   | Mid-range discrete GPUs                | 5                                                                     | Temporal             |
| `ultra`  | High-end discrete GPUs                 | 10                                                                    | Temporal             |

**The low tier on phones.** MSAA on a tile-based mobile GPU resolves inside the tile and costs little bandwidth,
which is why `low` keeps 4x MSAA rather than switching to a post filter. `low` also renders below output size with
dynamic resolution; its effects are the ones that cost nothing per frame (terrain-derived textures, analytic fog).

## Parameter table

Every value is a **proposal**: the implementing task of each feature measures its cost per tier against the budget
and may move a value, recording why. A value in a cell that the feature page marks `rebuild` is applied at a frame
boundary (ADR 0018 Decision 1.4). `—` means the feature is off on that tier.

### Resolution and anti-aliasing ([`dynamic-resolution.md`](dynamic-resolution.md), [`temporal-aa.md`](temporal-aa.md))

| Parameter                       | `low`         | `medium`      | `high`            | `ultra` |
| ------------------------------- | ------------- | ------------- | ----------------- | ------- |
| `render.maxRenderDpr`           | 1             | 1.5           | 1.75              | 2       |
| `dynamicResolution.enabled`     | yes           | yes           | yes               | no      |
| `dynamicResolution.min` / `max` | 0.5 / 1       | 0.59 / 1      | 0.67 / 1          | —       |
| `aa.kind`                       | `msaa`        | `msaa`        | `taau`            | `traa`  |
| upscale when below 1            | `fsr1`        | `fsr1`        | (in `taau`)       | —       |
| `aa.sharpness`                  | 0.2 (in FSR1) | 0.2 (in FSR1) | 0.3               | 0.4     |
| `aa.mipBias`                    | 0             | 0             | `log2(scale) - 1` | -0.5    |

`high` uses `taau` rather than `traa` because dynamic resolution is on, and TRAA restarts its history on every size
change ([`temporal-aa.md`](temporal-aa.md)). The sharpness values follow the reference, which runs RCAS at 0.2 stops
after its upscale (`cap-*`, [`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), section 8).

### Shared inputs ([`frame.md`](frame.md))

| Parameter       | `low`           | `medium` | `high` | `ultra` |
| --------------- | --------------- | -------- | ------ | ------- |
| `prePass.scale` | — (no consumer) | 0.5      | 1      | 1       |
| `depthPyramid`  | —               | —        | yes    | yes     |

### Lighting and shadows ([`lighting-shadows.md`](lighting-shadows.md))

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

### Ambient light and occlusion ([`global-illumination.md`](global-illumination.md), [`ambient-occlusion.md`](ambient-occlusion.md))

| Parameter                       | `low`        | `medium` | `high`   | `ultra`                           |
| ------------------------------- | ------------ | -------- | -------- | --------------------------------- |
| `ambient.model`                 | `hemisphere` | `sh`     | `sh`     | `sh`                              |
| `skyVisibility.enabled`         | yes          | yes      | yes      | yes                               |
| `skyVisibility.resolution`      | 1            | 1        | 2        | 2                                 |
| `skyVisibility.directions`      | 8            | 16       | 16       | 32                                |
| `skyVisibility.bend`            | 0            | 0.5      | 1        | 1                                 |
| `skyVisibility.props`           | yes          | yes      | yes      | yes                               |
| `ao.kind`                       | —            | `ssao`   | `gtao`   | `gtao`                            |
| `ao.scale`                      | —            | 0.5      | 0.5      | 0.5                               |
| `ao.samples`                    | —            | 8        | 16       | 32                                |
| `ao.multiBounce`                | —            | yes      | yes      | yes                               |
| `gi.kind`                       | —            | —        | `probes` | `probes` (`probes+ssgi` optional) |
| `gi.probeSpacing` (m) x layers  | —            | —        | 8 x 3    | 4 x 3                             |
| `gi.raysPerProbe`, `gi.storage` | —            | —        | 6, `sh`  | 12, `octahedral`                  |

### Water and reflections ([`reflections.md`](reflections.md))

| Parameter                   | `low` | `medium` | `high`       | `ultra`         |
| --------------------------- | ----- | -------- | ------------ | --------------- |
| `reflections.water`         | `sky` | `screen` | `screen-hiz` | `screen+planar` |
| `reflections.scale`         | —     | 0.5      | 0.5          | 1               |
| `reflections.steps`         | —     | 12       | —            | —               |
| `reflections.maxIterations` | —     | —        | 64           | 128             |
| `reflections.planarScale`   | —     | —        | —            | 0.5             |
| `reflections.skyCubeSize`   | 32    | 64       | 128          | 128             |

### Fog, volumetrics and light shafts ([`fog.md`](fog.md), [`volumetrics.md`](volumetrics.md))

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

### Post ([`frame.md`](frame.md))

| Parameter        | `low`          | `medium`       | `high`         | `ultra`      |
| ---------------- | -------------- | -------------- | -------------- | ------------ |
| `features.bloom` | yes, scale 0.5 | yes, scale 0.5 | yes, scale 0.5 | yes, scale 1 |

## Dependencies and fallbacks

A tier value can be invalid on a device, or combined into something invalid by a Custom override. The **resolver**
(the pure `resolve( preset, overrides, device )` of `packages/graphics-presets`, ADR 0018 Decision 1.2) applies these
rules in order and reports every change it made, so a settings screen can say why a choice was lowered.

| Rule                                                                                                       | Reason                                                                       | Resolution                                              |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| `aa.kind` `traa` or `taau` requires scene MSAA 0                                                           | `three-traa` `TRAANode.js:18`, `three-taau`                                  | MSAA is set to 0                                        |
| `aa.kind` `traa` with dynamic resolution on                                                                | TRAA restarts history on resize                                              | `traa` becomes `taau`                                   |
| `ao.kind` `gtao` on a spatial-family tier                                                                  | GTAO needs accumulation ([`ambient-occlusion.md`](ambient-occlusion.md))     | becomes `ssao`                                          |
| `gi.kind` `probes+ssgi` requires the temporal family and `rg11b10ufloat-renderable`                        | `three-ssgi` `SSGINode.js:181-190, 414-418`                                  | `gi.kind` becomes `probes`                              |
| `ao`, `ssgi`, `shadows.contact`, `reflections.water` beyond `sky` require the pre-pass                     | They read its depth or normals                                               | `prePass.scale` raised to the largest consumer's        |
| `reflections.water` `screen-hiz` requires `depthPyramid`                                                   |                                                                              | pyramid on                                              |
| `gi.kind` `probes` and `fog.volume` require compute with write-only storage and a non-compatibility device | [`compute-and-threads.md`](compute-and-threads.md)                           | `fog.volume` off                                        |
| `shafts.kind` `march` and `fog.volume` require `shadows.cascades` above 0                                  | The march samples the volumetric shadow map, rendered with the sun's shadows | `shafts` off                                            |
| `lights.shadowedLocal` requires `shadows.cascades` above 0                                                 | Shadow maps on at all                                                        | off                                                     |
| `lights.mode` `buffer` requires the pre-pass                                                               | It reads pre-pass depth and normals                                          | `prePass.scale` raised, or `lights.mode` becomes `pool` |
| Anything requiring compute on a device whose compute is unusable                                           | Compatibility mode, or a measured failure                                    | the CPU fallback where one exists, else off             |

Each rule is a pure function with a test (Bun, no GPU). The device facts the resolver needs (features, limits,
compatibility mode) are read once after `await renderer.init()` and passed in as data.

## The schema

The existing schema (`packages/graphics-presets/schema/preset.schema.json`) has `render`, `output`, `lighting`,
`fog`, `features` and `hud`. The Modern parameters extend it in the same style:

- A `tier` field on `modern` (`low`, `medium`, `high`, `ultra`), and one file per tier:
  `presets/modern/low.json` and so on. `id: "modern"` with no `tier` means `high`.
- New groups under `features`: `ao`, `gi`, `reflections`, `shafts`, `contactShadows`, `dynamicResolution`; the
  existing `aa` enum gains `taau`; `lighting.shadows` grows the fields of [`lighting-shadows.md`](lighting-shadows.md);
  `fog` gains `maxLayers`, `evaluator` and `volume` (the layer list itself is map content, [`fog.md`](fog.md)); `ambient` and `skyVisibility` are new top-level groups.
- Every Modern field carries a `cite` like Classic's, pointing at the feature page and the measurement that set it.
  A proposal value cites this page until its task replaces it with a measurement.
- Custom: `{ id: "custom", base: "modern", tier: "medium", ...overrides }`. The validator accepts only values the
  feature supports; the resolver then applies the dependency rules.

An example tier value (abridged):

```json
{
  "id": "modern",
  "tier": "high",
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
    "directions": 16,
    "bend": 1,
    "props": true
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
      "raysPerProbe": 6,
      "storage": "sh"
    },
    "lights": { "mode": "buffer", "maxLocal": 16 },
    "reflections": { "water": "screen-hiz", "scale": 0.5, "maxIterations": 64 },
    "contactShadows": { "scale": 0.5 },
    "bloom": { "strength": 1, "radius": 0.5, "threshold": 0 }
  },
  "hud": { "frame": "modern" },
  "cite": {
    "features.ao": "docs/modern-rendering/ambient-occlusion.md; proposal"
  }
}
```

`output.toneMapping` stays `none` until the tone-mapping ADR ([`roadmap.md`](roadmap.md)); look values (fog colour,
AO radius, ambient intensity) live with the map's content or the feature, not in the tier.

## What the player sees

The settings screen (a product setting, not a lever: ADR 0018 Decision 1.3) shows:

| Control                            | Choices                             | Moves                                                 |
| ---------------------------------- | ----------------------------------- | ----------------------------------------------------- |
| Graphics style                     | Classic, Modern                     | `id`                                                  |
| Overall quality (Modern)           | Low, Medium, High, Ultra, Custom    | `tier`; Custom unlocks the rows below                 |
| Render scale                       | Automatic, or a fixed 50% to 100%   | `dynamicResolution.*`, `render.scale`                 |
| Anti-aliasing                      | Multisample, Temporal               | `aa.kind` and its dependents                          |
| Shadows                            | Low, Medium, High, Ultra            | the `shadows.*` and `lights.shadowedLocal` row values |
| Ambient occlusion and bounce light | Off, Medium, High, Ultra            | `ao.*`, `gi.*`                                        |
| Water reflections                  | Sky, Screen, Screen (precise), Full | `reflections.*`                                       |
| Fog and light shafts               | Low, Medium, High, Ultra            | `fog.volume.*`, `shafts.*`, `volumetricShadow.*`      |
| Local lights                       | Low, Medium, High, Ultra            | `lights.maxLocal`, `lights.mode`                      |
| Bloom                              | On, Off                             | `features.bloom`                                      |

Choosing a group's value copies that tier's values for every parameter in the group; it never invents a value. A
change shows its `rebuild` cost honestly: the screen applies it at once (a frame or two of compile time), and says
when the resolver lowered something because of a dependency or the device.

## Choosing the first tier

[`dynamic-resolution.md`](dynamic-resolution.md), "First-run tier choice": a software adapter gets `low`; otherwise
a one-second measurement of the first match scene at `medium` and `high` behind the loading screen picks the highest
tier within budget. The result is stored with the user's settings. Dynamic resolution then absorbs the difference
between that measurement and real play.

## Levers

Every parameter in the tables is also a lever in debug builds (INV-LEVERS-001, ADR 0019), in the feature's lever
group (`graphics.shadows.mapSize`, `graphics.ao.radius`, ...), driven by console commands, never by the settings
screen. Sweeping a value with levers and reading the Inspector's Performance tab is how a task replaces a proposal in
these tables with a measured value, which it then writes back into the tier file with a citation.

## Oracle additions

1. **Schema.** Every tier file validates; each dependency rule has a test that builds the invalid combination and
   checks the resolver's output and its report.
2. **Look values are tier-independent.** A test reads the four tier files and asserts that no look value appears in
   them.
3. **Tier budget.** For each tier, `test:perf` on the reference host at 1080p reports the whole frame at or under the
   tier's budget, on the MVP map's standard camera path.
4. **Ordering.** For every feature with a quality parameter, the tier values are monotonic from `low` to `ultra`
   (more samples, larger maps, higher scale), checked by a test; an exception is listed with its reason.
