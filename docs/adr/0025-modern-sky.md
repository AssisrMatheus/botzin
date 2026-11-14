# 0025. Modern sky: `@pmndrs/sky` 0.6.0, baked once per match at a fixed view height; a custom TSL Hillaire sky is the fallback

- **Status:** Accepted with conditions R1-R9 (2026-11-10, reviewer: re-architect, independent review; see "Review");
  superseded in part by [0028](0028-event-driven-lighting-rebakes.md) once accepted (sun and sky bakes per lighting change
  event, not once per match).
  Proposed by the orchestrator, 2026-11-10, deciding at the owner's delegation: "I don't know which is best, you
  decide which one based on the requirements: parallelism, webgpu, performant, no or little allocation".
- **Date:** 2026-11-10

## Context

- **What the Modern preset needs from a sky** ([`../modern-rendering/time-of-day-weather.md`](../modern-rendering/time-of-day-weather.md)):
  a physically based sky under the Modern clouds for a sun **fixed for the match** but placed by the match setup
  (owner, 2026-11-10: "sun won't move in real time, but we might have a match where it's at X position and another
  match where it's at Y, for the same map"; "time doesn't pass in real time, it's developer set"), from dawn through
  night; the sun's colour at any altitude (the clouds' base and top, the ground) from the same atmosphere; an ambient
  for the clouds, terrain and probe misses; a sky cube of 64 to 128 per face for reflections (`reflections.md`); and
  a horizon colour for the fog. Because the sun is fixed per match, every sky table bakes **once at load**; the
  per-frame cost (the sky pixels' lookups) matters more than the bake.
- **Owner rules that bind it.** Prefer pmndrs when one fits, list it first and reject it only for a stated reason
  (`AGENTS.md`, owner 2026-11-07); a library only with an ADR comparing at least one alternative; three.js r186
  WebGPU and TSL only (INV-PLATFORM-001, ADR 0002); allocate nothing per frame (`best-practices/threejs.md`, "Memory
  leaks and object pools"); nothing the renderer computes feeds the simulation. The owner's own criteria for this
  choice: parallelism, WebGPU, performance, no or little allocation.
- **Painted dome dropped.** Per-match sun positions rule out a hand-painted sky per hour (owner direction via the
  orchestrator, 2026-11-10).
- Source keys below are rows of [`../modern-rendering/research/time-of-day-weather.md`](../modern-rendering/research/time-of-day-weather.md),
  section 0.

### Evidence: `@pmndrs/sky` 0.6.0 (tag `v0.6.0`, 2026-10-13; npm 0.6.0)

- **Package.** MIT; peer `three >=0.186.0` with CI on 0.186.x; React and R3F peers optional (`peerDependenciesMeta`);
  `sideEffects: false` (`pmndrs-sky-pkg`). Pre-1.0 with breaking releases (0.2.0 to 0.6.0 between 2026-10-06 and
  2026-10-13 by the tag dates); the repository notes it relies on some three.js internals for compile warm-up
  (`pmndrs-sky-claude`, "compileIntoTarget").
- **What it computes.** Hillaire's EGSR 2020 tables (`hillaire-2020`): transmittance 256x64, multi-scattering 32x32,
  sky-view 192x108, and an optional 32x32x32 aerial-perspective volume (`pmndrs-sky-luts`, `resolutions.ts`). The
  three 2D tables render as full-screen quads into `RenderTarget`s with WGSL pixel functions wrapped by `wgslFn` on
  WebGPU and a TSL path for its WebGL fallback (`TransmittanceLUT.ts:21-189`, `SkyViewLUT.ts:24-277`,
  `backends/wgsl/luts.ts:1-30`). The aerial-perspective volume is a TSL compute pass, a 1D dispatch over 32,768 cells
  in workgroups of 64, run **every frame** when haze is wired, "~1ms on a mid-tier GPU" by its own comment
  (`AerialPerspectiveLUT.ts:65-70`, `:220-222`, `:375`).
- **When it bakes.** `update()` is dirty-driven and "does nothing unless something is dirty" (`SkyAtmosphereBaker.ts:809-819`).
  A sun change re-bakes the sky-view table (0.2 ms), the cube faces (0.3 ms) and a PMREM; measured about 9 ms with
  three's PMREM, 1.09 ms for its own compute PMREM on r186's atlas, M5 Pro (`pmndrs-sky-roadmap`, `pmndrs-sky-pmrem`).
  **The camera height also dirties it:** `setCamera`, called by `Sky.update( camera )` every frame, marks the sky-view
  table stale after 1 m of height change and the cube after 100 m (`SkyAtmosphereBaker.ts:420-445`). An artillery
  camera that climbs and dives would re-render the table often and the cube with its PMREM now and then.
- **Allocation.** Scratch vectors reused in `setCamera` ("a reused scratch vector is safe", `SkyAtmosphereBaker.ts:463`);
  grade tables "allocated once and rewritten in place" (`pmndrs-sky-claude`). Not profiled here.
- **What it exposes that the port needs.** `setSunDirection( { elevation, azimuth } )` (`Sky.ts:454`); a CPU twin of
  the transmittance table, `transmittanceToSun( altitudeKm, cosZenith, params )`, with no GPU readback
  (`pmndrs-sky-transmit`); stars as sprites plus a baked Milky Way (about 0.05 ms at 4K on its authors' machine,
  `pmndrs-sky-roadmap`); a moon, moonlight and a night fill (`pmndrs-sky-ambient`); keyframed "grades" to art-direct
  the colours. **Not exposed:** spherical harmonics. Its image-based light is a PMREM, which the port's diffuse
  materials do not need.

### Evidence: three.js r186 `SkyMesh`

Preetham's analytic model evaluated per sky pixel (`three-skymesh-r186`): turbidity, Rayleigh, Mie uniforms
(`SkyMesh.js:58-128`); a sun intensity that cuts off near 90 degrees and a `sunfade` that darkens toward the horizon
(`:176-199`), so no twilight below the horizon and no night; a procedural cloud layer scrolled by unbounded `time`
(`:332-335`). No tables, no compute, no allocation, no transmittance or irradiance output, nothing to share with the
clouds' sun colour. Built in, so no dependency.

### Evidence: a custom TSL implementation of Hillaire 2020

The paper's three tables (`hillaire-2020`) and its MIT reference code (`hillaire-sky-src`, HLSL) are small enough to
write as three TSL compute passes, 2D dispatches in `8 x 8` workgroups with write-only storage textures
(`compute-and-threads.md`), baked once at load: transmittance 256x64 at 40 steps (0.66 million samples), multi-
scattering 32x32 with 64 directions of 20 steps (1.3 million), sky-view 192x108 at 30 steps (0.62 million); under
1 ms in total on a desktop GPU (**estimate** from the counts). Per frame: one sky-view tap and a sun disc per sky
pixel. Nothing allocated after load, WebGPU only, and the tables are the port's own nodes, so the clouds can read the
transmittance table per pixel. It has no stars, moon, night fill or grades; those would be written too. The cost is
code to write and test: about 600 lines (**estimate**) and a parity test against a reference.

### Comparison

| Criterion (owner's first)                | `@pmndrs/sky` 0.6.0                                                                                | r186 `SkyMesh`                    | Custom TSL Hillaire                      |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------- |
| Parallelism                              | 2D tables as fragment passes; AP volume in 1D compute; all baked once here                         | Per-pixel analytic                | 2D compute, `8 x 8`; baked once          |
| WebGPU                                   | WebGPU first; carries a WebGL fallback path the port never uses                                    | Yes (TSL)                         | WebGPU only                              |
| Per-frame cost with a fixed sun          | One sky-view tap, sun disc, grade tap, star sprites; nothing else if the view height is held fixed | Preetham arithmetic per sky pixel | One sky-view tap, sun disc               |
| Load cost                                | LUTs 0.2 ms plus cube 0.3 ms (M5 Pro), PMREM avoidable                                             | None                              | Under 1 ms (estimate)                    |
| Allocation per frame                     | None seen in the paths read; to be profiled                                                        | None                              | None by construction                     |
| Below the horizon, night                 | Twilight from the tables, stars, moon, night fill                                                  | No                                | Twilight from the tables; night to write |
| Transmittance for the cloud's sun colour | Yes, CPU twin                                                                                      | No                                | Yes, table and a CPU twin                |
| Irradiance or SH for the ambient         | No (PMREM)                                                                                         | No                                | To write (same as with the library)      |
| Licence, maintenance                     | MIT; active, pre-1.0, fast-moving                                                                  | MIT; core                         | Ours; MIT reference                      |

## Decision

1. **Adopt `@pmndrs/sky`, pinned to exactly 0.6.0**, as the Modern sky: its sky mesh as the background, its tables,
   its sun disc, stars, moon and night fill. Configured for this game:
   - **Sun set once per match** with `setSunDirection` from the match setup's time preset (the mission's own sun when
     none is set), then baked by one `update()` during loading. A developer's `sky` lever change (debug and
     development builds; owner, 2026-11-10) calls `setSunDirection` and `update()` once more, as one entry of the
     spec's re-bake registry (`time-of-day-weather.md` section 3.3); nothing is driven by time.
   - **The view height held fixed.** The sky is updated with a proxy camera at the map's mean terrain height, never
     the gameplay camera, so the sky-view table and the cube are not re-rendered while the artillery camera climbs
     and dives (`SkyAtmosphereBaker.ts:420-445`). On a 2 km map the sky's change over the camera's height range is
     below what the eye sees (**HYPOTHESIS**, checked by the first task with two frames at the range's ends).
   - **No haze or aerial perspective** (the Modern fog owns distance, `fog.md`), so no per-frame compute.
   - **No PMREM and no environment slot:** `attach( scene, { background: true, environment: false } )`. The port
     renders its own sky cube from the sky mesh plus the clouds and reduces it to spherical harmonics in compute.
   - **Its CPU `transmittanceToSun`** gives the sun's colour at the ground, the cloud base and the cloud top, once per
     match.
2. **The fallback is a custom TSL implementation of Hillaire 2020** (three compute passes, same tables, same CPU
   twin interface), switched to if any trigger below fires. The port's consumers (clouds, fog, ambient, exposure) read
   only the sun colour function, the sky mesh, the sky cube and the SH, so the switch changes one module.
3. **r186 `SkyMesh` is rejected** for the Modern sky: no twilight below the horizon and no night, which per-match
   dawn, dusk and night presets need, and no transmittance to share with the clouds.

**Triggers for the fallback.** (a) A heap profile of 600 frames with the sky attached shows allocation in the sky's
`update` path; (b) a three.js upgrade the port needs breaks the pinned version and no compatible release exists;
(c) the load-time bake exceeds 50 ms on the Low class, measured; (d) a sky pixel costs more than the custom
version's single table tap plus 50%, measured by `test:perf` on minus off.

## Why

- **pmndrs first, and it fits.** With the sun fixed per match, the library's two weak points for this game stop
  mattering: its tables render as fragment passes rather than compute, and its PMREM is expensive, but both run once
  at load (or never, for the PMREM). Its per-frame work with the view height held is a table lookup per sky pixel,
  the same as the custom version, which meets the owner's performance and allocation criteria.
- **It brings the night.** Stars as sprites with a baked Milky Way, the moon, moonlight and a readable night fill are
  done and measured (`pmndrs-sky-roadmap`, `pmndrs-sky-ambient`); the custom route would rewrite them.
- **It shares the atmosphere with the clouds.** Its CPU transmittance is the exact function the clouds' sun colour per
  altitude needs (`pmndrs-sky-transmit`), so sky and clouds agree at dawn and dusk.
- **The risks are bounded.** It is pre-1.0 and uses three internals; pinning one version and a written fallback with
  measurable triggers keeps the port from depending on its release pace. Its WebGL path is dead code here, not a
  rendering path (ADR 0002 stays true: the port never creates a WebGL renderer).
- **`SkyMesh` loses on capability**, not cost: it is the cheapest per pixel but cannot draw twilight or night.
- **Custom loses on scope for now:** it would be the better fit on paper (compute, no fallback code, no extra
  dependency), but it costs a parity-tested implementation plus a night sky before the first Modern frame.

## Consequences

- `apps/game` gains `@pmndrs/sky` 0.6.0 as an exact dependency (installed with `pnpm --filter @botzin/game add`),
  loaded behind `DEBUG_BUILD` with the other Modern modules until the settings screen ships it. Classic never imports
  it.
- The first sky task carries: the fixed-view-height check (two frames), the heap profile (trigger a), the load-time
  bake measured on the Low class (trigger c), and `test:perf` of the sky pixels (trigger d).
- The port owns the sky cube render and its SH reduction (2D compute), the fog's horizon colour, the exposure and the
  sun's colour per altitude, reading the library only through `setSunDirection`, the mesh and `transmittanceToSun`.
- An upgrade of the library is its own task, with these four checks as its oracle.
- `roadmap.md`'s open question 11 (the sky under the clouds) is answered by this ADR once accepted.

## Review

**Verdict: Accepted with conditions** (2026-11-10, reviewer: re-architect, independent review). Primary sources read:
`@pmndrs/sky` 0.6.0 from `npm pack` (its `gitHead` is tag `v0.6.0`, commit `5a72017`) and the GitHub sources at that
tag; three.js r186 `SkyMesh.js` as installed (`three` 0.186.1); Hillaire 2020 (EGSR PDF, Table 2). No invariant
conflict: the library never creates a renderer, its WebGL branches run only on a WebGL backend, which the port never
has (INV-PLATFORM-001, ADR 0002), and nothing it computes reaches the simulation. The choice stands: the library is
the pmndrs candidate, fits WebGPU and TSL, and with a fixed sun its tables and cube are load-time work. Several
claims about what the port can configure are wrong at 0.6.0, so the conditions below amend Decision 1 and must be
met by the first sky task (M-19). Paths are `src/` at `v0.6.0`.

**Confirmed.** Dirty-driven `update()` (`SkyAtmosphereBaker.ts:806-891`). `setSunDirection` (`Sky.ts:454`). The
2D tables are `QuadMesh` fragment passes with `wgslFn` pixels on WebGPU (`TransmittanceLUT.ts:21`, `:102`;
`SkyViewLUT.ts:24`, `:185`; `MultiScatterLUT.ts:42`, `:153`). The AP volume is a TSL compute, 1D in groups of 64,
only when the caller runs `updateAerialPerspective()` (`AerialPerspectiveLUT.ts:65`, `:220-222`, `:375`;
`SkyAtmosphereBaker.ts:961-964`). MIT (`LICENSE`). React and R3F peers are optional (`peerDependenciesMeta`); the
`.` entry imports only `three/webgpu`, `three/tsl` and `three/addons/tsl/display/GaussianBlurNode.js` (present in
r186), never `react`. Stars are instanced sprites with a baked Milky Way (`SkyStars.ts:1-30`; ROADMAP "+0.05 ms at
4K"). `SkyMesh` r186: Preetham uniforms, a `cutoffAngle` of pi/1.95 with `sunfade`, and clouds scrolled by `time`
(`SkyMesh.js:58-128`, `:176-199`, `:330-335`): no physical twilight and no night sky, so rejecting it holds.

**Conditions.**

- **R1. `transmittanceToSun` is not public at 0.6.0.** `src/index.ts` does not export `core/sunTransmittance`,
  `dist/index.mjs:1` lists no such export, and `package.json` `exports` allows no deep import; only `SkySun` uses it
  internally, at the camera's altitude only (`SkySun.ts:405-420`). The port ports the function (MIT, cite
  `core/sunTransmittance.ts:32-83` at `v0.6.0`, 40 steps, offset 0.3) into its renderer code, fed from
  `sky.baker.atmosphereParams`, with a parity test against the library's values (the research's `check.ts` table or
  the library's GPU transmittance table). Decision 1's last bullet and the Consequences' "reading the library only
  through ... `transmittanceToSun`" are amended accordingly.
- **R2. The PMREM cannot be turned off.** The baker always builds `SkyPmrem` (`SkyAtmosphereBaker.ts:269`), which
  allocates its target and compiles raw-WGSL compute pipelines on the renderer's device at construction
  (`SkyPmrem.ts:159-162`, `:208`); every cube bake marks it dirty and runs it (`SkyAtmosphereBaker.ts:879`, `:886`).
  `environment: false` only leaves `scene.environment` alone (`Sky.ts:388`). Read "no PMREM" as "PMREM unused": one
  pass of about 1.1 ms on r186's atlas (`SKY_PMREM_SPEC.md`) per bake, at load and on a lever change, counted in
  trigger (c). Keep the cube as small as the chosen background mode allows (`SkyPmrem` needs a power of two of at
  least 16, `SkyPmrem.ts:146-155`).
- **R3. Turn the aerial perspective off at construction:** `enableAerialPerspective: false`. It defaults to `true`
  (`Sky.ts:182`), which allocates the 32x32x32 storage texture and compiles its compute at load
  (`SkyAtmosphereBaker.ts:218`, `:802`) even if nothing ever dispatches it.
- **R4. Name one background mode.** `attach( scene, { background: true } )` puts the library's raw cube (default
  `cubeSize = 256`, `Sky.ts:168`) in `scene.background` (`Sky.ts:392`): each sky pixel is then a cube tap. The live
  mesh (`baker.createSkyMesh()`, `SkyAtmosphereBaker.ts:723`) taps the sky-view table per pixel, plus
  transmittance-to-space, the grade and the Milky Way at night (`SkyAtmosphereMesh.ts:574-709`). Decision 1 names
  both ("its sky mesh as the background" and `background: true`). The first task picks one and records why. With
  the live mesh, use `attach( scene, { background: false, environment: false } )` and a 16-per-face library cube
  (R2).
- **R5. Lights stay ADR 0015 Decision 5's.** `SkyMoon` (`SkyMoon.ts:121`, `:286`), `SkyAmbient` (`SkyAmbient.ts:110`,
  `:157`), `SkyMoonlight` and `SkySun` each add a three.js light, and a changed light set rebuilds materials
  (`time-of-day-weather.md` section 9). No library light enters the scene. The moonlight and the night fill are the
  port's, through its one `DirectionalLight` and its ambient, as `time-of-day-weather.md` D5 and section 1.2 already
  say. The port may copy the library's values (thresholds -6 and 3 degrees). From the library, Decision 1 keeps the
  sun disc, the stars and the Milky Way. The moon disc is a child of `SkyMoon`'s light (`SkyMoon.ts:123`): take it
  from the library only if it can be shown without attaching that light; otherwise the port draws it.
- **R6. A per-frame call pattern that allocates nothing.** `Sky.update( camera, opts = {} )` allocates an object
  per call when `opts` is omitted (`Sky.ts:746`). The stars follow the camera given to `Sky.update`
  (`Sky.ts:781`; `SkyStars.ts:281-283`, dome radius `far / 2`), so a fixed-height stand-in camera would offset them
  by up to `atan( dh / ( far / 2 ) )`. Pattern: `Sky.update( fixedHeightCamera, SHARED_OPTS )` only at load and on
  a `sky` lever change; per frame, only `sky.stars.stars.update( gameplayCamera, pixelRatio )`. Trigger (a) is
  measured with this pattern.
- **R7. Measurable triggers.** (a) CDP allocation tracking with stacks over 600 frames: 0 bytes attributed to the
  library's frames. (c) The ADR's "Low class" is not one of the classes in `quality-tiers.md` ("Machine classes and
  budgets"). Name the class and the machine, and measure the bake passes' GPU time with `trackTimestamp` on a real
  GPU (ADR 0012; SwiftShader timings do not count), apart from the async shader compile's wall clock. (d) There is
  no custom sky to compare against: the first task builds a stand-in TSL background (one 192x108 table tap plus the
  sun disc) as the baseline, and measures both full-screen on the real GPU (Claude in Chrome, INV-PLATFORM-006
  exception).
- **R8. The fixed view height and the sun direction have oracles.** The view-height `HYPOTHESIS` is checked by a
  look comparison (`validation.md`, 95%): at the lowest and highest camera heights, the sky rendered at the
  gameplay height against the sky at the fixed height, with 95% of sky pixels within a tolerance the task states.
  A unit test checks that the sky's sun vector (`sky.mesh.sunDirection`) matches the lighting seam's sun from the
  same preset, because `setSunDirection`'s azimuth is a compass bearing from `north` unless `raw` is set
  (`Sky.ts:442-461`).
- **R9. Install and lifetime.** `pnpm --filter @botzin/game add -E @pmndrs/sky@0.6.0`: without `-E`, pnpm writes a
  caret range. Ship the MIT notice with the bundle: `dist` carries no licence banner, and the shared chunk is
  327 KB raw, 83 KB gzipped. Either one `Sky` lives across match restarts, re-aimed with `setSunDirection`, or a
  restart passes the leak check in `best-practices/threejs.md` ("Memory leaks and object pools").

**Corrections to the text (not blocking).** Releases: 0.2.0 and 0.3.0 came out on 2026-09-08, and 0.4.0 to 0.6.0
between 2026-10-06 and 2026-10-13 (`npm view @pmndrs/sky time`). Hillaire 2020 Table 2 gives the sky-view table as
200x100 at 30 steps; 192x108 is the reference code's and the library's size. The height thresholds are
`max( 1 m, 0.5% of altitude )` for the sky-view table and `max( 100 m, 2% of altitude )` for the cube
(`SkyAtmosphereBaker.ts:424`, `:440`); a drift of the sun's zenith also dirties the cube (`:416`). The first bake
renders all three tables plus the cube and the PMREM: every dirty flag starts set (`:271-275`), not only the
sky-view's 0.2 ms. The library's PMREM uses raw WebGPU compute, outside TSL, on the renderer's device, at bake time
only. The stars' twinkle reads `performance.now()` (`SkyStars.ts:280`). This is presentation only and acceptable,
but "nothing is driven by time" holds only for the bakes. `time-of-day-weather.md` D3 and section 1.4 repeat "no
PMREM" and should follow R2 when M-19 is written.
