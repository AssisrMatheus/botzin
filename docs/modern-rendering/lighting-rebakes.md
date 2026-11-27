# Lighting rebakes

> **Status:** Scheduler and entries 8 and 11 built (T-458, "Ambient as built"); the other entries arrive with their
> phases

How the Modern preset keeps its baked lighting current when the lighting changes during a match: what is static,
what changes and how a change arrives, which bakes each change invalidates, how a rebake is debounced, spread over
frames and blended in, and what it costs. Decisions: [ADR 0028](../adr/0028-event-driven-lighting-rebakes.md) (this
model) and [ADR 0027](../adr/0027-three-mesh-bvh-bake-time-tracing.md) (the static BVH the GI and shadow bakes trace).
The bakes themselves are specified on their pages; this page owns only the scheduling and the dependency table.

## The owner's model (2026-11-14)

- **The map never changes.** Projectiles and explosions never deform terrain, leave craters or change a static
  (T-143, [`../research/terrain-damage.md`](../research/terrain-damage.md)).
- **Lighting changes by event, not by clock:** "the per match bake is actally a per-change bake. In a match, things
  might still change, like, the sun position could change. BUT, it wont be per frame or on real time, but maybe, for
  gameplay purposes, an event might teleport the sun to make a map darker, or add a moon, etc. But it happens once on
  an event in a match. But that means that a match might have any number of changes happening, just that they wont
  be in real time on a clock etc. its an event that might happen, which triggers those rebuilds on a
  debouncer(similar to if the dev are modifying levers/controls)".

## What is static, what is baked, what is per frame

| Kind                      | Changes                                                       | What                                                                                                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Static geometry           | Never in a match                                              | Terrain, interiors (DIF), static shapes; the static BVH (ADR 0027)                                                                                                                                                                                                                                          |
| Geometry-only bakes       | At load; again only when a quality setting changes their size | Terrain sky visibility ([`global-illumination.md`](global-illumination.md) 2); probe placement, relocation and the probes' hit-distance (visibility) tiles (section 3); the puddle mask and the metric water depth texture ([`time-of-day-weather.md`](time-of-day-weather.md) 4.3, [`water.md`](water.md)) |
| Lighting-dependent bakes  | At load, then on each lighting change event (below)           | Sky tables and cube, sky SH and ambient, cloud map B and cloud shadow map, static sun shadow, cached static shadow maps, probe GI, fog colours, exposure                                                                                                                                                    |
| Per frame (truly dynamic) | Every frame                                                   | Bots, projectiles, items, particles and effects; water waves and ripples; clouds drifting with the gameplay wind; sun cascades for dynamic casters; screen-space AO, SSGI and contact shadows; the fog volume; local and flash lights; TAA                                                                  |

Nothing in the "per frame" row is ever baked, and nothing baked depends on it: a bake never reads a bot, a projectile,
the wind's drift or a flash.

## Change events

**Sources** (ADR 0028 Decision 2):

| Source                | Arrives as                                                                                                                                                                                                                                                          | Builds        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| The frame's sky block | `skyRevision` differs from the last one seen ([`time-of-day-weather.md`](time-of-day-weather.md) 1.1). The shell diffs the new `SkySetting` against the last one and sets the bits of the inputs that changed. Covers the setup, `SetSky` and later gameplay events | Every build   |
| A `rebake` lever      | The lever registry calls the lever's write, then the scheduler with the lever's declared input bits (ADR 0019 `apply`, extended by ADR 0028)                                                                                                                        | Debug and dev |
| A quality setting     | A `rebuild` of a bake's storage (a new size or count), then the entry's own bit                                                                                                                                                                                     | Every build   |

**The record** (preallocated once per match, filled in place, never allocated per event):

```ts
/** Bits of the lighting inputs; one per input in the dependency table. */
export const enum LightingInput {
  Sun = 1 << 0, //        sun direction and elevation, and so the moon hand-over below -6 degrees
  Coverage = 1 << 1, //   cloud coverage
  Wetness = 1 << 2, //    rain maps' wetness
  Lights = 1 << 3, //     static lights of the map, and lights a later gameplay event adds
  SkyLook = 1 << 4, //    sky and cloud look levers (grade, colours)
  FogLook = 1 << 5, //    fog look levers
  AmbientLook = 1 << 6, // ambient model and its look levers
  GiLook = 1 << 7, //     probe GI look levers that change the bake (bounce count, ground bounce)
  Size = 1 << 8 //        a bake's storage was rebuilt by a setting; `entries` names which
}

export interface LightingChange {
  revision: number; //    renderer-local, increments per accepted event
  source: 'sky' | 'lever' | 'setting';
  mask: number; //        OR of LightingInput bits, accumulated while debouncing
  entries: number; //     bit per registry entry for `Size` changes
  state: LightingState; // the latest values: a fixed object written field by field
}
```

A second event before the bake starts ORs its mask into the pending record and overwrites `state`: the latest value
of each input wins. The simulation never sees this record (ADR 0028 Decision 12).

## The dependency table (`LIGHTING_DEPENDENTS`)

One registry in `apps/game/src/renderer/features/lighting-rebake.ts` replaces `SKY_DEPENDENTS`
([`time-of-day-weather.md`](time-of-day-weather.md) 3.3). An event runs, in this order, every entry whose inputs
intersect its mask. Each entry writes into storage created at load. "CPU" entries compute a staged value that is
applied at the blend; "GPU" entries run in chunks into a target copy.

| Order | Entry                                                       | Inputs                                              | Kind                              | Page                                                                               |
| ----- | ----------------------------------------------------------- | --------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------- |
| 1     | Light direction, moon hand-over                             | Sun                                                 | CPU                               | [`time-of-day-weather.md`](time-of-day-weather.md) 1.2                             |
| 2     | Sun colour per altitude (ground, cloud base, top)           | Sun                                                 | CPU                               | [`time-of-day-weather.md`](time-of-day-weather.md) 1.3                             |
| 3     | Sky tables, the library cube and its unused PMREM           | Sun, SkyLook                                        | GPU, one chunk per table and cube | [`time-of-day-weather.md`](time-of-day-weather.md) 1.4                             |
| 4     | Cloud map R, G, A (density, thickness, ambient)             | Coverage                                            | GPU, rows                         | [`clouds.md`](clouds.md) 3                                                         |
| 5     | Cloud map B (sun optical depth)                             | Sun, Coverage                                       | GPU, rows                         | [`clouds.md`](clouds.md) 3                                                         |
| 6     | Cloud shadow map (High, Ultra)                              | Sun, Coverage                                       | GPU, rows                         | [`clouds.md`](clouds.md) 8                                                         |
| 7     | Port sky cube (sky plus clouds)                             | Sun, Coverage, SkyLook                              | GPU, one face per chunk           | [`reflections.md`](reflections.md), [`clouds.md`](clouds.md) 9                     |
| 8     | Sky SH and the anchored ambient `up`, `side`, `down`        | Sun, Coverage, SkyLook, AmbientLook                 | GPU (one reduction), then CPU     | [`global-illumination.md`](global-illumination.md) 1                               |
| 9     | Fog colours, water glint colour                             | Sun, Coverage, FogLook                              | CPU                               | [`time-of-day-weather.md`](time-of-day-weather.md) 1.5                             |
| 10    | Exposure                                                    | Sun, Coverage                                       | CPU                               | [`time-of-day-weather.md`](time-of-day-weather.md) 1.6                             |
| 11    | Static sun shadow (terrain and everything static, BVH)      | Sun                                                 | GPU, 64x64 texel tiles            | [`lighting-shadows.md`](lighting-shadows.md) 2                                     |
| 12    | Cached static shadow maps: far cascade, volumetric map      | Sun                                                 | GPU, one map per chunk            | [`lighting-shadows.md`](lighting-shadows.md) 1, [`volumetrics.md`](volumetrics.md) |
| 13    | Probe GI (bounce passes, then the visibility tile on Ultra) | Sun, Coverage, Lights, SkyLook, AmbientLook, GiLook | GPU, probe blocks per bounce      | [`global-illumination.md`](global-illumination.md) 3                               |
| 14    | Wetness                                                     | Wetness                                             | CPU                               | [`time-of-day-weather.md`](time-of-day-weather.md) 4.3                             |
| 15    | Fog densities (rain and storm maps)                         | Coverage, Wetness, FogLook                          | CPU                               | [`time-of-day-weather.md`](time-of-day-weather.md) 4.6                             |
| 16    | Static light list (light buffer's fixed slots)              | Lights                                              | CPU                               | [`emissives.md`](emissives.md), [`lighting-shadows.md`](lighting-shadows.md) 5     |

Order is a dependency order: 13 reads 1, 2, 7 and 8 (its misses read the new sky SH and cube, its hits the new sun),
and the mean transmittance of 4 and 5 (not the moving cloud shadow, "Pitfalls"). An entry whose input bits are not in
the mask is skipped, and its display copy stays as it is.

**Load** runs every entry once, then the geometry-only bakes, behind the loading screen, with no blend. The display
copies are written directly.

Match creation waits for the initial sky tables and cloud cube projection, then the ambient BVH and requested
sky-visibility chunks. It applies the initial lighting changes and waits for the GPU queue before shader warm-up.
Later lighting changes use the frame scheduler. Before a benchmark trial, the loading bake also finishes queued lighting work and commits its final blend. Shader warm-up and GPU completion precede the first timed frame.

## The scheduler

```text
idle ──event──▶ debouncing ──quiet for debounceMs, or maxWaitMs since the first event──▶ baking
baking ──every chunk done──▶ blending ──t reaches 1──▶ idle (or baking, if an event is pending)
baking ──event, less than half the chunks done──▶ debouncing (bake cancelled, its target discarded)
baking ──event, half or more done──▶ baking (event held in the one pending slot)
blending ──event──▶ blending (event held; the next bake blends from whatever is displayed)
```

- **Chunks.** Each GPU entry declares a fixed chunk (a 64x64 tile, a probe block of 256, one cube face, 32 rows). A
  chunk's output does not depend on which frame runs it or how many run together (ADR 0028 Decision 10). Entries
  run in table order. A bounce pass of probe GI starts only when the previous bounce has finished.
- **Budget.** Per frame the scheduler dispatches chunks until their estimated GPU time reaches
  `rebake.frameBudgetMs`. The estimate per chunk comes from one calibration at load: the load bake's chunks are timed
  by wall clock through `queue.onSubmittedWorkDone`, marked approximate, as `recordGpu` already does (ADR 0017 item
  5). No compute result is read back. Dispatches reuse their compute nodes with an offset uniform and
  `renderer.compute( node, dispatchSize )` (`Renderer.js:2877` in r186), with a preallocated size array: no
  allocation.
- **Latency bound.** After each frame the scheduler checks whether the chunks left, at the current budget, finish
  inside `rebake.maxLatencyMs` minus `rebake.blendMs`. If not, it raises the budget for the rest of this bake.
- **CPU entries** compute when the bake starts (they are microseconds) and wait, staged, for the blend.

## The blend

At the start of the blend every GPU entry's display copy is copied to its **previous** copy (one copy per entry that
ran). Then for `rebake.blendMs`, with `t` advanced by the frame's own time (INV-PLATFORM-007) and eased by smoothstep:

| What                                            | How it blends                                                                                                                                                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Baked textures and buffers (entries 4-8, 11-13) | One compute pass per frame per entry that ran, `display = mix( previous, target, t )`, write-only storage, only during the blend. Shaders read the display copy, so no material changes                                        |
| Sky tables (entry 3)                            | The sky background draws from the blended port sky cube for the blend's duration (one tap), then returns to the chosen background mode (ADR 0025 R4). `HYPOTHESIS`: the switch is invisible at `t = 1`; the sky task checks it |
| Uniforms (entries 2, 8-10, 14-16)               | Interpolated in place from the old to the staged value; colours in linear                                                                                                                                                      |
| Light direction (entry 1)                       | Spherical interpolation of the direction, intensity interpolated; at the moon hand-over the light's intensity passes through the night fill's level. Cascades render every frame, so they follow                               |
| Cached static shadow maps (entry 12)            | Not blended: the far cascade and the volumetric map follow the interpolated light direction and re-render on each blend frame, then return to cached                                                                           |

At `t = 1` the display and target roles swap (a reference swap, no copy). With `rebake.blendMs = 0` the swap happens
at the frame boundary after the last chunk, which is the old one-swap mode.

## Levers

Group `rebake` (debug and development builds; production uses the source defaults, INV-LEVERS-001):

| Lever                  | Meaning                                                                  | Range        | Default (proposal) | Apply |
| ---------------------- | ------------------------------------------------------------------------ | ------------ | ------------------ | ----- |
| `rebake.debounceMs`    | Quiet time after the last event before a bake starts                     | 0 to 1,000   | 150                | live  |
| `rebake.maxWaitMs`     | Longest a burst of events can delay a bake                               | 0 to 2,000   | 500                | live  |
| `rebake.frameBudgetMs` | GPU time per frame for chunks, host milliseconds, scaled by device class | 0.25 to 8    | 1                  | live  |
| `rebake.blendMs`       | Crossfade from the old to the new lighting                               | 0 to 2,000   | 600                | live  |
| `rebake.maxLatencyMs`  | Debounced start to end of blend, the bound the budget is raised to meet  | 500 to 5,000 | 2,000              | live  |
| `rebake.trace`         | Log each event, its mask, the entries run, chunks per frame and timings  | boolean      | false              | live  |

A look lever that changes a bake (for example `gi.groundBounce`) declares `apply: 'rebake'` and its input bit. A sky
lever stays a `SetSky` simulation debug command and arrives through the sky block. Both reach the same scheduler, so a
lever sweep exercises the gameplay path.

## Memory

Every entry that blends holds three copies (display, target, previous) in every build, created at load for the
largest level of its setting. Figures are **proposals** from texel and probe counts:

| Entry                                                                    | One copy      | Three copies |
| ------------------------------------------------------------------------ | ------------- | ------------ |
| Static sun shadow, 512² RGBA8 (`r8unorm` is not a core storage format)   | 1 MB          | 3 MB         |
| Port sky cube, 6 x 128², RGBA16F, mips                                   | about 0.5 MB  | 1.5 MB       |
| Cloud map 1024² RGBA8; cloud shadow 512²                                 | 4 MB; 0.25 MB | 12.75 MB     |
| Probe GI irradiance, `high` (12,288 probes, SH9 in 7 RGBA16F texels)     | 0.7 MB        | 2.1 MB       |
| Probe GI irradiance, `ultra` (49,152 probes, 8x8 octahedral RGBA16F)     | about 25 MB   | about 75 MB  |
| Probe hit-distance tiles, `ultra` (16x16 RG16F; geometry-only, one copy) | about 50 MB   | (one copy)   |
| Sky SH buffer                                                            | 144 bytes     | negligible   |

The `ultra` layout dominates, as the reference's two 4096x2048 half-float atlases do (`cap-*`,
[`global-illumination.md`](global-illumination.md), "Cost"). The hit-distance tiles depend on geometry only, so they
are baked once at load and never blended. Core WebGPU has no storage binding for `rg11b10ufloat` (`webgpu-spec`, storage texture formats), so irradiance
stays RGBA16F.

## Pitfalls

- **Wind is not a lighting change.** Clouds drift and the port sky cube updates faces for the wind
  ([`clouds.md`](clouds.md) 9). Bakes read the cloud layer's mean transmittance and the sky at the bake's moment, so
  a drifting cloud never triggers a rebake and a probe never flickers with the wind.
- **Flashes are never baked.** Lightning and explosions are added per frame through the light buffer and the flash
  map ([`time-of-day-weather.md`](time-of-day-weather.md), "One rule for flashes").
- **A light set change rebuilds materials** (`lighting-shadows.md`, "Reasoning" 4). Event lights never add a
  three.js light: they take fixed slots of the light buffer (entry 16) and enter probe GI as data.
- **Classic is untouched.** Classic loads none of this; a sky change still reaches Classic only as the hashed state
  it already ignores ([`time-of-day-weather.md`](time-of-day-weather.md) 1.1, "Classic and Modern fairness").
- **Frame-count seeds break "change and back".** Ray sets are indexed by probe or texel and by ray number only.

## Oracle additions

1. **Scheduler, pure.** Bun tests of the scheduler with a fake clock and fake chunks:
   - a burst of 100 lever events within `maxWaitMs` starts at most two bakes;
   - an event at 30% of a bake cancels it and one at 70% does not;
   - a stream of events every `debounceMs / 2` still completes a bake every `maxWaitMs` plus one bake time;
   - the latency rule raises the budget so a bake that would overrun ends inside `maxLatencyMs`;
   - every entry in the mask runs exactly once per bake, in table order, and no other entry runs.
2. **Registry completeness.** A test lists every lighting-dependent resource the Modern features create (their
   feature contract) and fails if one is not an entry.
3. **Chunking does not change results.** On the real GPU, a rebake with `frameBudgetMs` 0.25 and one with
   everything in one frame give identical display copies for entries 11 and 13 (bitwise, same GPU and driver).
4. **Change and back.** Load at sun A, change to sun B, change back to A: every display copy equals the load's within
   1 LSB per channel.
5. **No pop.** In a fixed frame with the sun moved from the mission's to elevation 5 degrees, the per-frame change of
   mean frame luminance never exceeds a stated bound during the blend, and with `blendMs = 0` it exceeds it once.
   The bound is set from frames inspected by eye (owner rule on re-blessed frames).
6. **No allocation and no growth.** Ten events in a row: heap allocation attributed to the scheduler and the bakes is
   zero after the first, and `renderer.info.memory` after the tenth equals after load. A match restart returns both
   to baseline.
7. **No simulation coupling.** A replay's state hashes are identical with Modern on and off, with ten `SetSky`
   changes in the debug log (the existing determinism check).

## Ambient as built (T-458)

ADR 0028 as reviewed (conditions D1-D5). `features/lighting-rebake.ts` is the scheduler and `LIGHTING_DEPENDENTS` (the
whole table as data, with the task that built each row); `features/ambient.ts` registers entries 8 (sky ambient, CPU:
projects the sky source, anchors it, interpolates the 27 coefficients in place during the blend) and 11 (static sun
shadow, GPU: 4,096-texel chunks into the target buffer, `previous = display` at the blend's start, then
`display = mix( previous, target, t )` per frame by one compute pass).

- **Events.** Until the simulation's sky block exists (M-19), the ambient compares the sun's direction and colour and
  the mission ambient with the last frame's (six compares) and raises `Sun` or `AmbientLook`; the `sky` levers move
  exactly those. An `ambient` lever that changes a bake raises its bit from its write (`TUNING_EFFECT`); no `rebake`
  apply value was added to `packages/levers` (D1).
- **Scheduler.** As specified, plus D4: a start forced by `maxWaitMs` is not cancelled. The budget's chunk estimate is
  calibrated from the load bake's wall time to `onSubmittedWorkDone`. The load bake and a level change run every chunk
  at once (`runNow`) and show the result with no blend.
- **Entry 7 (`sky-cube`, T-466).** The Modern sky's SH: T-460's clouds re-project `skySH` after each sky bake, and the
  materials read it live, so a `sky` lever's change reached the ambient in one frame. `features/ambient.ts` keeps a shown
  and a previous copy (nine `vec4` each, made once); the materials read the shown one. A new projection is a `SkyLook`
  event; the entry has no chunks (the clouds project), `beginBlend` copies shown to previous and `blend( t )` writes
  `mix( previous, skySH, t )` by one 9-thread compute. A new Clouds instance's first projection is shown at once.
  Oracle: `e2e/modern-match.ts --mode skyblend` (the world_1 sink, `sky.elevationOffset` +20: the shown SH starts and
  ends equal to the live one and the blend spans at least 20 frames and 300 ms; measured 55 frames, 605 ms).
- **Not built:** entries 1-6, 9, 10, 12, 14-16 (their phases; 13 is T-464's, below); the sky block source; production builds carry no levers,
  and the scheduler runs on the source defaults there.

## Probe GI as built (T-464)

Entry 13 is built ([`global-illumination.md`](global-illumination.md#probe-gi-as-built-t-464)): `features/probe-gi.ts`
registers `probe-gi` (GPU) when GI quality `high` or `ultra` builds the probes. Its chunks are `bounces x blocks` (probe
blocks of 256): 96 on `high`, 576 on `ultra`. `stage` writes the bake's sun and the probe sky; `runChunk` runs one block
of one bounce (trace, then project); `beginBlend` copies the display copy to `previous`; `blend` writes
`display = mix( previous, target, t )`. Relocation and the Ultra visibility tile are geometry-only and run once at build,
outside the scheduler.

- **Events.** The ambient's change poll now also compares the sun light's intensity (the bake reads it); the `gi` levers
  that change the bake raise `GiLook` (`GI_EFFECT`); a layout or relocation lever rebuilds the probes and runs the load
  bake again.
- **Load.** `scheduler.runNow( GiLook )` runs every chunk at once and shows the result with no blend; the probes then
  fade in over the sky ambient over `rebake.blendMs`.
- **Latency.** The chunk estimate comes from the load bake (0.91 GPU ms a chunk on `high`, 0.39 on `ultra`, 87 and
  223 ms a bake, in the feature scene). At the default `rebake.frameBudgetMs` (1 ms) an Ultra rebake would take about
  3.7 s, so the scheduler raises the budget to hold `rebake.maxLatencyMs` (2 s): about 2.6 ms a frame at 60 fps for the
  frames of a rebake. Whether Ultra may spend that is T-466's call with the all-max budget.
- **Oracle 4** (determinism) holds bitwise for entry 13: the load bake, a second one-frame bake and a rebake chunked at
  `rebake.frameBudgetMs` 0.25 give the same target copy (T-464, `?feature=gi` check, `high` and `ultra`).

## Owner answers (2026-11-14)

1. **Latency in competitive play: accepted.** Each peer draws a lighting change when its own bake finishes, within
   `rebake.maxLatencyMs`. A faster machine may draw it earlier; no shared display tick is needed (owner: "that is
   acceptable").
2. **Gameplay lighting events: future, partly undecided, but the system must support them.** No event is designed
   now. The scheduler, the change record and the dependency table must accept any number of events per match,
   changing any of the inputs (sun, moon, extra lights, sky look), with no code change outside the new event's own
   sim field and its input bits. Each event still becomes a hashed field of the simulation's sky block when it is
   designed; the `Lights` and `SkyLook` bits stay reserved for them.

## Covers

- `apps/game/src/render-kit/stack/features/lighting-rebake.ts` the scheduler, `LIGHTING_DEPENDENTS` and the `rebake`
  levers
- `apps/game/src/render-kit/stack/features/ambient.ts` entries 8 and 11 and the change events
