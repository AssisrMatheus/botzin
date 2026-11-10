# Roadmap

> **Status:** Planned

The order in which the Modern features should be built after the MVP, the tasks that would build them with their
oracles, the decisions that need an ADR first, and the questions only the owner can answer. Task numbers are left to
the orchestrator; the labels `M-01` and so on exist only on this page.

## Prerequisites (before any Modern feature task)

1. **The MVP is done** and Classic's fidelity suite passes (ADR 0018 proposal (c), `test:classic`). Every task below
   proves Classic is unchanged with it.
2. **Draw-call headroom.** The Modern frame submits the opaque list up to seven times (pre-pass, up to four cascades,
   planar reflection, scene pass), and `WebGPURenderer` pays per draw on the CPU (`three-issue-30560`). Static props
   are instanced or batched first (`best-practices/threejs.md`, "Draw calls, instancing and animation").
3. **A decision on the three.js version.** Several fixes the Modern features want landed on three.js `dev` after
   r186: a resolution scale for SSGI (`three-pr-35229`), the dark-silhouette fix at reduced AO resolution
   (`three-pr-35361`), and TAA nodes that no longer overwrite camera view offsets (`three-pr-35313`). Upgrading is
   its own task with the Classic readback as its oracle; the Modern tasks below say which of them depend on it.

## Build order

The order puts first what the most other features need, and what the reference look depends on most:

| #    | Feature                                                                                                  | Why here                                                                                 | Tier reached    | Depends on       |
| ---- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------- | ---------------- |
| M-01 | Seams and settings: the `lighting` context seam, the `resolve` slot, the per-setting schema and resolver | Every later feature plugs into these                                                     | all             | ADR A            |
| M-02 | Real-time sun: cascaded shadows, baked term off, terrain horizon shadow                                  | The look's largest single difference from Classic; shafts and fog volume need the shadow | all             | M-01             |
| M-03 | Sky ambient and terrain sky visibility                                                                   | Free per frame, and what makes shade read as shade                                       | all             | M-01             |
| M-04 | Pre-pass and screen-space AO                                                                             | Second-largest contribution to the reference look; introduces the pre-pass others reuse  | `medium` and up | M-01, M-03       |
| M-05 | Analytic fog: height layers and sun in-scatter                                                           | The reference frames' mood is mostly fog colour; no per-frame cost                       | all             | M-01             |
| M-06 | Temporal AA and upscaling                                                                                | Unlocks the cheaper temporal modes of AO, SSGI, contact shadows and shafts               | `high`, `ultra` | M-01             |
| M-07 | Dynamic resolution and first-run tier choice                                                             | Lets `low` hold the phone budget; needs the upscale paths                                | all             | M-06             |
| M-08 | Water reflection: sky cube, screen-space march, depth pyramid                                            | Water is in every map                                                                    | all             | M-04             |
| M-09 | Light shafts and the volumetric shadow map                                                               | Sun shafts are a signature of the reference frames                                       | `medium` and up | M-02             |
| M-10 | Fog volume (froxels)                                                                                     | The highest-quality fog; largest new compute system                                      | `high`, `ultra` | M-02, M-05, M-09 |
| M-11 | Local lights: light buffer and pool                                                                      | Explosions and shots lit; the reference's light-buffer design                            | all             | M-01, M-04       |
| M-12 | Tone curve and colour grading                                                                            | Needs an ADR; the reference's curve and LUT are much of its look                         | all             | ADR B            |
| M-13 | Contact shadows                                                                                          | Detail on top of M-02                                                                    | `high`, `ultra` | M-02, M-04       |
| M-14 | Probe GI traced in compute                                                                               | The reference's ambient is dynamic probe GI; the largest single look and cost item       | `high`, `ultra` | M-02, M-03, M-04 |
| M-15 | Planar water fallback, clustered lights for transparents, optional shadowed local light                  | `ultra` refinements                                                                      | `ultra`         | M-08, M-11       |
| M-16 | Screen-space bounce (SSGI), optional near field                                                          | `ultra` refinement; best after a three.js upgrade                                        | `ultra`         | M-14, M-06       |
| M-17 | Water surface (FFT waves, flow, foam, ripples, refraction, absorption)                                   | The owner wants the reference's water                                                    | all             | M-08, M-05       |
| M-18 | Sky and clouds                                                                                           | In scope (owner); clouds also feed reflections, GI misses and fog                        | all             | M-05, M-08       |

## Proposed tasks

Each carries the shared oracles of [`frame.md`](frame.md), "Oracles every feature task carries" (feature contract,
Classic to Modern to Classic memory, Classic readback, `test:perf` per tier), plus the additions on its feature
page. Below is only what is specific.

| Label | Agent                               | Objective (one sentence)                                                                                                                                                | Oracle, specific part                                                                                                           |
| ----- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| M-01  | re-architect, then re-analyst       | Extend `GraphicsFeature` with context contributions, add the `resolve` slot, and add the per-setting levels to `packages/graphics-presets` with the dependency resolver | Schema and resolver tests of [`quality-tiers.md`](quality-tiers.md); Classic `describe()` unchanged; `STAGE_SLOTS` test updated |
| M-02  | re-analyst                          | Light the Modern preset with the mission's sun casting cascaded shadows, the baked term removed, and a terrain horizon-shadow texture                                   | [`lighting-shadows.md`](lighting-shadows.md), oracles 1-4                                                                       |
| M-03  | re-analyst                          | Sky ambient from the skybox and a terrain sky-visibility texture that follows craters                                                                                   | [`global-illumination.md`](global-illumination.md), oracles 1-4                                                                 |
| M-04  | re-analyst                          | A depth and normal pre-pass and `ssao` / `gtao` feeding the ambient term                                                                                                | [`ambient-occlusion.md`](ambient-occlusion.md), oracles 1-4                                                                     |
| M-05  | re-analyst                          | A Modern `FogModel`: exponential height fog with two layers and a sun in-scatter lobe, in every material                                                                | [`fog.md`](fog.md), oracles                                                                                                     |
| M-06  | re-analyst                          | TRAA and TAAU as the resolve stage, FSR 1 for scaled MSAA, velocity for every moving kind                                                                               | [`temporal-aa.md`](temporal-aa.md), oracles 1-4                                                                                 |
| M-07  | re-analyst                          | The resolution controller and the first-run tier measurement                                                                                                            | [`dynamic-resolution.md`](dynamic-resolution.md), oracles 1-4                                                                   |
| M-08  | re-analyst                          | Water reflection hook with sky, linear and pyramid screen-space tiers                                                                                                   | [`reflections.md`](reflections.md), oracles 1-4                                                                                 |
| M-09  | re-analyst                          | Sun shafts by shadow-map march at reduced resolution, from a dedicated volumetric shadow map                                                                            | [`volumetrics.md`](volumetrics.md), shafts oracles                                                                              |
| M-10  | re-analyst                          | The froxel fog volume in compute with temporal reprojection, read by every material's fog                                                                               | [`volumetrics.md`](volumetrics.md), volume oracles                                                                              |
| M-11  | re-analyst                          | Local lights from the simulation's presentation events: the instanced light buffer on tiers with the pre-pass, a batched pool on `low` and for transparents             | [`lighting-shadows.md`](lighting-shadows.md), oracles 5-6, and the pool/buffer falloff agreement                                |
| M-12  | re-architect (ADR), then re-analyst | Choose and build the Modern output transform: exposure, tone curve, colour LUT                                                                                          | The ADR's comparison frames; Classic still `NoToneMapping`                                                                      |
| M-13  | re-analyst                          | Contact shadows into the sun's shadow                                                                                                                                   | A thin-contact frame check: a stated darkening under a bot's feet with the feature on                                           |
| M-14  | re-analyst                          | Probe GI: a terrain-following probe grid, a compute tracer over the heightfield and prop proxies, hysteresis update, shading through the GI context                     | [`global-illumination.md`](global-illumination.md), oracles 1-8                                                                 |
| M-15  | re-analyst                          | Planar fallback, clustered lights for transparents, an optional shadowed local light                                                                                    | Each feature page's additions                                                                                                   |
| M-16  | re-analyst                          | `ssgi` added to probe GI on `ultra` for the near-field bounce                                                                                                           | [`global-illumination.md`](global-illumination.md), oracle 5 with `probes+ssgi` against `probes`                                |
| M-17  | re-analyst                          | The Modern water surface per [`water.md`](water.md)                                                                                                                     | [`water.md`](water.md), oracles                                                                                                 |
| M-18  | re-analyst                          | Sky and clouds per [`clouds.md`](clouds.md)                                                                                                                             | [`clouds.md`](clouds.md), oracles                                                                                               |

Each task cites the capture passes it studied and records the reference's cost for that feature next to its own
measurement (`research/modern-shading-references.md`, "How to use them").

## Decisions that need an ADR

| ADR | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Before     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| A   | **Amend ADR 0018:** a `lighting` feature contributes to the scene pass's context (AO, GI, contact shadow, fog volume), not a colour stage; a `resolve` slot between `godrays` and `bloom`; per-setting quality (one level per setting, one level file per setting, replacing the `custom` id) and the resolver's dependency rules ([`frame.md`](frame.md), "How features plug in"; [`quality-tiers.md`](quality-tiers.md)). First-run detection compares `detect-gpu` (pmndrs, the first candidate under the owner's rule) with a measured benchmark                                                                                                              | M-01       |
| B   | **Tone mapping and grading for Modern** (ADR 0015 Decision 4 requires an ADR with a comparison). The reference applies a CPU-set exposure, a filmic per-channel curve after a square root, delivered as a 256-entry table, then a 32x32x32 colour LUT; no automatic exposure on the GPU ([`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), sections 4 and 6). Candidates: r186's AgX and Neutral operators, and a table-driven curve with a LUT (`three-lut3d`). Classic stays `NoToneMapping`. The comparison frames come from the `tone` and `grade` debug levers, which already implement the candidates (`../architecture/levers.md`) | M-12       |
| C   | **three.js version** past r186, if the upgrade task's readback passes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | M-16       |
| D   | **Timestamp queries in production builds** for the resolution controller (today a debug-build setting)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | M-07       |
| E   | **Later optimisations with a measurement gate**: the scene pass reusing the pre-pass depth with an equal-depth test; a screen-space sun-shadow mask as the reference uses; the reference's direction-indexed reflection cube; a depth mip chain for AO. Each is adopted only with an on-minus-off measurement                                                                                                                                                                                                                                                                                                                                                     | after M-10 |

## Owner answers (2026-11-10)

1. **Tone curve.** The owner asked what the reference's tone looks like; the answer is in
   [`reference-frame.md`](reference-frame.md), "Tone and grade". The choice for Modern stays open until ADR B, which
   compares the reference's curve with three.js's operators on port frames.
2. **Phones.** A phone defaults to Classic. The player can still switch to Modern and set every setting anywhere from
   `low` to `ultra` ([`quality-tiers.md`](quality-tiers.md), "Choosing the first settings").
3. **Underwater look.** Modern replaces the original's flat filter with the tinted underwater medium and light shafts
   ([`fog.md`](fog.md), "Underwater"). Classic keeps the filter.
4. **Water.** The Modern water surface is in scope and should look the same as the reference shots: FFT waves, foam,
   shoreline, flow and ripples ([`water.md`](water.md)).
5. **Clouds.** In scope. Every level looks realistic; the low level uses a lighter cloud technique
   ([`clouds.md`](clouds.md)).
6. **Quality is per setting, not global.** Each setting (shadows, AO, lighting, effects, clouds, reflections and so
   on) has its own level, so a player tunes what suits their machine. A one-click "apply to all" is a convenience,
   not the model ([`quality-tiers.md`](quality-tiers.md)).

Second round, the same day:

7. **Foam look:** "cell shaded ish, cartoon ish". Flat foam shapes with crisp antialiased edges, two tones, growing
   and shrinking with the foam amount; a baked procedural pattern ([`water.md`](water.md), "Foam look and pattern").
   The ambientCG photographic set is not used.
8. **Medium water:** "best looking with best performance". Medium moves the Classic grid's vertices up and down with
   the two longest wave cascades (one vertex fetch, about 16,000 vertices) ([`water.md`](water.md), Decision 7).
9. **Cloud drift:** "with gameplay wind". The drift follows the server's wind (re-rolled every 2 to 5 minutes),
   eased so a re-roll never makes the sky jump ([`clouds.md`](clouds.md), section 5).
10. **Cloud shadows and lighting:** "best looking with best performance, might also accept real time lighting
    (voxelized/chunkified), for real time lighting sunrise/sunset/rain/thunder". Cloud shadows come with the
    real-time sun (M-02), with no earlier seam ([`clouds.md`](clouds.md), section 8). A moving sun (sunrise,
    sunset) and weather (rain, thunder) are being specified on their own page; it lists what changes on the pages
    that assumed a fixed sun.
11. **Sky under the clouds** (`@pmndrs/sky`, `SkyMesh` or the painted dome): not answered yet; a moving sun favours a
    physically based sky. Still an ADR.

## Not in this spec

Hardware ray tracing (WebGPU has none), path tracing, depth of field, motion blur and the Modern HUD frame (ADR 0018
Decision 4.3) are not covered here.
