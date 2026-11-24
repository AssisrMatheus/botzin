# Modern rendering

> **Status:** Planned

The specification for the **Modern** graphics preset's rendering features, to be built after the MVP
(`requirements.md` G1, "Graphics presets"; ADR 0018). Nothing here exists in code yet, except bloom and the preset
switch (T-132). The pages give, for each feature: why it is wanted, what the reference frames do, the technique chosen
and the ones rejected, the parameters and their four quality tiers, a TSL code sketch against three.js r186, the cost
budget and how it is measured, and the oracle a task should carry.

## The target

- **The look** is the one in `vendor/render-captures/`: a stylised, hand-painted game with coloured height fog, sun
  shafts, soft cascaded shadows, contact ambient occlusion, tiered water reflection, bloom and a filmic curve
  ([`reference-frame.md`](reference-frame.md)). It is **not** path-traced realism, and nothing here needs
  ray-tracing hardware, which WebGPU does not expose.
- **The cost** is the reference's too: its whole frame is 10.5 to 14 ms of GPU time on an RTX 3070 at 2720x1288. Two
  features are large (probe GI, 3 to 6 ms; the fog volume, 1.6 to 1.9 ms); every screen-space effect is under about
  1 ms ([`reference-frame.md`](reference-frame.md), "Cost by feature"). A feature that cannot fit its share of the
  tier's budget ([`frame.md`](frame.md), "GPU budget") is cut or moved up a tier.
- **Every parameter is a user setting, per feature.** Each of the 23 settings (T-450's list: shadow, liquid,
  reflection, AO, GI, volumetrics and particle quality, anti-aliasing, depth effects, texture filtering, the resolution
  and frame-rate controls, the camera and lens controls, bloom intensity, view distance) has its own levels,
  `classic`, `low`, `medium`, `high`, `ultra`; `classic` is the original game, and every setting at `classic` is the
  Classic preset (owner, 2026-11-20; ADR 0050). The player mixes levels freely ([`quality-tiers.md`](quality-tiers.md)).
  Phones start in Classic.
- **70 to 80 frames per second with everything at its highest level (owner, 2026-11-20; was 60 fps, 2026-11-17).**
  With every setting at its highest level, the game holds about 70 to 80 fps on the host (RTX 3070) at 2560x1440,
  shadows allowed at medium to high. The top level of a setting is therefore sized to fit beside every other
  top level, not as an option that may break the frame; each effect has a player setting to turn down
  ([`quality-tiers.md`](quality-tiers.md)), and dynamic resolution is an accepted way to hold the rate
  ([`dynamic-resolution.md`](dynamic-resolution.md)). The budget and its check are in [`frame.md`](frame.md),
  "The all-max rule".
- **Classic is not touched.** Every feature is a module that the `classic` level of its setting does not load. A disabled feature is out of the
  render graph and owns no resources (ADR 0015 Decision 3, ADR 0018 Decisions 5 and 6), so the Classic fidelity
  contract (ADR 0018 Decision 3) is unaffected by anything on these pages.

## Rules these pages follow

- **Implementation base:** three.js r186 `WebGPURenderer` and TSL only (ADR 0002, INV-PLATFORM-001). GPU compute uses
  TSL compute nodes first (ADR 0017). Every three.js fact cites the installed source by `path:line`
  ([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md)).
- **Screen space before ray tracing (owner, 2026-11-17).** A per-frame lighting effect (reflections, contact
  shadows, ambient occlusion, the near-field bounce) is screen-space first. Rays against world geometry are valid
  in three places only: **global illumination**; a setting whose **ray count is low**; and **warm-up and baking**
  spread over frames (at load, after a lighting change). They are never the real-time direct lighting. The static
  BVH (ADR 0027) and the rebake scheduler ([`lighting-rebakes.md`](lighting-rebakes.md)) are that third case.
- **The map never changes, and lighting changes only by event** (owner, 2026-11-14; T-143, ADR 0028). No crater,
  no static change. What depends on geometry alone is baked once at load; what depends on lighting is baked at load
  and again after each lighting change event, debounced, in chunks, blended in
  ([`lighting-rebakes.md`](lighting-rebakes.md)). Older wording of "once per match" or "at load" on a page reads
  "at load and on each lighting change".
- **Nothing here feeds the simulation** (INV-LEVERS-001, ADR 0018). Lighting, fog and reflections are presentation.
  The simulation's terrain heights are an input to some passes and are never written by them.
- **The captures are a reference for technique, not a source of code.** No shader, texture or image from them enters
  the repository (`architecture/vendor.md`). Code sketches on these pages are written against three.js from the cited
  papers.
- **Numbers are of three kinds, and each page says which:** measured in the captures (cited by frame, pass and event),
  published by a cited source, or a **proposal** of this spec that the implementing task must measure and may change.
  A proposal is never cited as a fact by a later page.
- **Sources:** every external source has a row in [`references.md`](references.md), and the research notes it came
  from are kept in [`research/`](research/index.md).

## Pages

| Page                                               | Covers                                                                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [`references.md`](references.md)                   | The source register: captures, three.js files, papers, engine docs, community sources                                                      |
| [`reference-frame.md`](reference-frame.md)         | What the reference frames do: pass order, targets, techniques and GPU cost per pass                                                        |
| [`frame.md`](frame.md)                             | The Modern frame: pass order, buffers and formats, how features plug into the ADR 0015 seams, budgets                                      |
| [`quality-tiers.md`](quality-tiers.md)             | The per-setting quality levels, every parameter's values, the settings schema, first-run choice                                            |
| [`lighting-shadows.md`](lighting-shadows.md)       | Real-time sun and local lights, cascaded shadow maps, filtering, contact shadows                                                           |
| [`ambient-occlusion.md`](ambient-occlusion.md)     | Screen-space ambient occlusion                                                                                                             |
| [`global-illumination.md`](global-illumination.md) | Sky ambient, the static BVH, terrain sky visibility and probe GI baked against it, screen-space bounce                                     |
| [`lighting-rebakes.md`](lighting-rebakes.md)       | Lighting change events, the dependency table of every bake, debounce, frame budget, blend, memory                                          |
| [`reflections.md`](reflections.md)                 | Water reflection (sky, screen-space, planar) and screen-space reflections on other surfaces                                                |
| [`emissives.md`](emissives.md)                     | What glows: the emissive attachment and its consumers, an inventory of the original's glowing sources, the pass and its oracle             |
| [`fog.md`](fog.md)                                 | Analytic distance and height fog with sun in-scatter, underwater fog                                                                       |
| [`water.md`](water.md)                             | The Modern water surface: FFT waves, flow, foam, ripples, refraction and absorption                                                        |
| [`clouds.md`](clouds.md)                           | Sky and clouds, from a lighter realistic technique at Low to raymarched clouds                                                             |
| [`time-of-day-weather.md`](time-of-day-weather.md) | The sky state in the simulation, the sky (ADR 0025), anchored colours, each map's weather and fog modernised, lightning                    |
| [`volumetrics.md`](volumetrics.md)                 | The froxel fog volume, light shafts (god rays), local fog volumes                                                                          |
| [`raymarching.md`](raymarching.md)                 | The shared raymarch toolkit: jitter, step budgets, reduced resolution, depth-aware upsampling                                              |
| [`temporal-aa.md`](temporal-aa.md)                 | Temporal anti-aliasing, temporal and spatial upscaling, sharpening                                                                         |
| [`dynamic-resolution.md`](dynamic-resolution.md)   | The resolution controller and its signals                                                                                                  |
| [`compute-and-threads.md`](compute-and-threads.md) | Compute dispatch shapes (1D, 2D, 3D), storage resources, workers and WebAssembly threads                                                   |
| [`lens-effects.md`](lens-effects.md)               | The output transform (ADR 0051), bloom intensity, depth of field, motion blur, chromatic aberration, lens distortion, camera FOV and shake |
| [`roadmap.md`](roadmap.md)                         | Build order, proposed tasks with oracles, decisions that need an ADR, open questions for the owner                                         |
| [`research/`](research/index.md)                   | The research notes behind these pages, with their own source registers                                                                     |

## Reading order

1. [`reference-frame.md`](reference-frame.md), to see the look and what it costs.
2. [`frame.md`](frame.md) and [`quality-tiers.md`](quality-tiers.md), for the structure every feature shares.
3. The feature page for the task at hand, then [`roadmap.md`](roadmap.md) for its place in the order.
