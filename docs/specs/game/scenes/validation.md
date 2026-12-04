# Validation scenes

> **Status:** Built (T-452). Debug builds behind `?debug` only. Part of the Modern milestone's validation base
> ([T-450](../../../tasks/open/T-450-modern-rendering.md), "Validation"). Follows the engine series:
> [scene-management.md](../engine/scene-management.md), [scene-levers.md](../engine/scene-levers.md),
> [engine-and-scene.md](../engine/engine-and-scene.md); the frame's measuring rules are
> [`modern-rendering/frame.md`](../../../modern-rendering/frame.md#measuring).

The scenes every Modern phase validates with, and the numbers it reads from them: the **kitchen-sink scene** (one
map's whole world, a bot, a looping emitter, an explosion and a strike on demand, named camera poses, no match
simulation), the **feature scenes** (one rendering element on a small stage), the render-side **sky, fog and weather
levers**, the **perf snapshot** and the **`e2e/modern.ts` harness**. No Modern rendering feature is built here; a
later phase adds its feature and checks it in these scenes.

## Routing

The page loads one scene by name, the match (`shell/Game.tsx`, outside the milestone's scope). So a validation scene is
asked for through the match's params: the page (`pages/_page-params.ts`) reads `?sink` or `?feature=<name>` into
`MatchDebugParams.devScene` (`DevSceneRequest`, `scenes/params.ts`), and the match's definition hands its body to
`scenes/match/validation/route.ts` when the request is present, the build is a debug build and the page is a `?debug`
session. The match's `resolve`, assets, lever binding and seam exposure are shared. The route is a dynamic import behind
the build gate, so a production build holds none of the validation code and always plays the match.

| URL                                               | Draws                                      |
| ------------------------------------------------- | ------------------------------------------ |
| `?match&debug&inspector&sink&map=<map>`           | the kitchen sink of `<map>`                |
| `?match&debug&inspector&feature=<name>[&map=<m>]` | feature scene `<name>`, lit by `<m>`'s sun |

`&inspector` is needed for per-pass GPU times (below). When the page can load any registered scene, `sink` and
`feature` become registry entries with params of their own and `devScene` goes (T-450, "Questions").

The code sits inside the match's folder (`scenes/match/validation/`) because it runs the match's own composition and
modules: a scene reaches another scene's code only through `scenes/params.ts` and `navigate` (the lint zone), and the
match's definition passes its composition in (`MatchComposition`), so nothing there imports the scene module back.

The match's definition (`matchSceneOf`) exposes, besides `match`, `net` and `resources`, every seam a body names
(`graphics`, a validation scene's `sink` or `feature`) and the `perf` probe of a body that describes its pipeline, and
exposes them again on the first frame, because the page builds `window.botzin` from its own key list after the load.

## The kitchen-sink scene

`scenes/match/validation/sink.ts` runs the match's own composition (`composeMatch`) over the match's modules with four
captures and one change: the sim loop's driver is the **still driver** (`still-sim.ts`). It is the match's tick
driver over a real session, so the bots stand where the simulation's tick-0 state puts them, but `advanceBlock` returns
the tick-0 snapshot every frame: no tick runs, no turn starts, nothing the simulation owns changes. The frame still
steps the animation, the effects, the world emitters, the lightning and the camera on the frame clock. So the sink draws
exactly what the match's world boot builds for the map: terrain, interiors, statics and scene objects, liquids, sky,
fog, precipitation, the map's world emitters and its `Lightning` (which only fires on demand: its schedule runs on sim
ticks).

The sink adds, once the tick-0 snapshot exists:

- **The layout** (`poses.ts`, pure), from the map's own data: the first bot of the snapshot, the mission's
  `Sun.azimuth`, the first liquid block and the ground under each point (a vertical ray over the session's terrain and
  statics, raised to a liquid surface above it). Named poses `bot` (on the sun's side of the bot, looking at its chest; when the bot stands below a liquid surface, as on world_3, the eye stays under that surface beside it, T-517),
  `emitter`, `liquid` (from above the bot at the nearest point of the liquid block, at least 25 m out), `sky` (from the
  bot's head towards the sun, over the horizon), `overview` (60 m out and 45 m up), `fx` (the static effects) and
  `sunward` (T-450 fix wave, the light shafts: 1.8 m over the ground looking toward the sun past the map's tall
  statics, pitched up 0.6 of the sun's elevation; the casters are the drawn static shapes at least 8 m tall within
  100 m of the bot, the one with the most others within 25 m and its cluster, world_1's ribcage and skull; the eye
  stands where the line to the sun crosses them at 0.6 of their height, stepped 0.3 of that distance across the sun's
  line; found on the first `setPose('sunward')`, once the world has drawn; without such statics, 12 m on the bot's far
  side from the sun). Each pose is the dev camera's
  text (`x,y,z;tx,ty,tz;90h`, Torque axes, the original's 90 degrees horizontal), so a Classic match opened with
  `?camera=<text>` draws from the same eye.
- **One looping emitter** beside the bot: the map's first world-emitter datablock (on a map without one, swamp's
  `swampSmokeEmitter`) as one more `ParticleEmitterNode`, loaded by the world emitters' kit and advanced and drawn by the
  sink's frame before the match's.
- **The triggers.** `explode()` hands the match's effects one tick's `explosion` event of the cannon's weapon at the
  layout's point, as a real shot would; `strike()` calls the debug seam's `strike(x, y)` (the map's `Lightning`, the
  stock one on a map without).
- **The seam** `window.botzin.sink`: `poses()`, `setPose(name | 'match')`, `explode()`, `strike()`, `describe()`.

The four variants are one scene on four maps: `world_1` (water), `swamp` (the thunderstorm: `Lightning(LightBoltz)`,
water, smoke emitters; deadcolony has the storm too but no liquid), `world_4` (two `Lava` blocks, volcano and magma
smoke) and `metalworld_2` (its liquid block and smoke). Every map's content is in the worktree's linked
`work/sim/dev/<map>/` and `work/assets`. The bots are the match's tick-0 setup (two in a local setup).

## Feature scenes

`scenes/match/validation/features/registry.ts` maps a `?feature=` name to a dynamic import of a module exporting `feature`,
a `FeatureDefinition` (`description`, `build(stage)`). Adding a feature scene is one file and one line there.
`scenes/match/validation/feature.ts` builds the stage: the Classic render stack (`createRenderStack` on the Classic preset)
lit and fogged by the map's own `Sun` and `Sky` (`?map=`, world_1 by default; read from the content through
`loadSimFiles`, no session is created), the fog colour as the background, the per-setting graphics state (ADR 0050),
the render-side levers, the match's render-scale cap (`maxRenderDpr`, which also sizes the renderer), the three.js
Inspector under `?inspector` (through the match's own `loadDebugParts`, handed in with the match's composition, so
only the match scene imports the Inspector module), and the seam `window.botzin.feature` (`poses()`, `setPose(name)`, `describe()`). `build` adds the
feature's objects, registers their release on `stage.disposer` and returns its named poses (eye and target, Torque axes,
`FeaturePose`; the stage places the camera itself, so only the debug seam parses dev-camera text) and an optional
`update(seconds)`. In a debug session the stage also hands `levers`, the binder, for a feature's own lever
group (unbound on the stage's disposer). The shell needs `match`, `net` and `resources` to build `window.botzin`, so the feature scene
hands placeholders for the first two and `renderer.info.memory` as `resources()`.

The example is `caster`: a box and a sphere on a 40 m plane, registered with the scene lighting as casters and a
receiver (Classic draws no shadows), poses `front`, `side` and `top`.

`ambient` (T-458, [`global-illumination.md`](../../../modern-rendering/global-illumination.md#ambient-as-built-t-458))
is a 512 m terrain block of 2 m squares with a 6 m crease, a 12 m slab overhang on a column and close props,
registered as the pipeline's static world (`pipeline.setStaticWorld`) so the BVH and the bakes trace them; poses
`overview`, `props`, `under`, `crease`. Its check reads the sky-visibility and static-sun buffers back against the CPU
references and measures the crease, the overhang and a prop's base against open ground, AO on and off.

`shadows` (T-454) is the sun shadow phase's: the match's bot, an 8 m column, an alpha-tested checker screen turned to the
map's sun and a 5 m mound on a 120 m ground, all casters and receivers, poses `overview`, `near` and `contact`. Its
`describe()` gives `probes`: screen fractions of a ground point inside the column's shadow predicted from the live sun
and one 4 m beside it (`features/shadows-layout.ts`), `null` when off screen; the stage hands the engine's GPU content
cache as `gpu` for the bot's lease ([`lighting-shadows.md`](../../../modern-rendering/lighting-shadows.md#sun-shadows-as-built)).
A feature may also return `check()`, a frame check it runs on itself; the seam exposes it as
`window.botzin.feature.check()` and the harness records its result. `fog` (T-455,
[`fog.md`](../../../modern-rendering/fog.md#the-modern-fog-as-built)) is a sightline from a plateau over a drop into a
valley with a water body, and two rows of black probe panels at 120 to 420 m, at 6 m and 70 m; its check reads each
panel's centre from a 960-pixel-wide frame and compares it with the CPU evaluator of the level drawn (within 4 levels
per channel), and checks the fog grows with distance and, under a height term, thins on the high row. Poses
`sightline` and `valley`. At Volumetrics `high` and `ultra` (the fog volume, T-462) the reference is a 64-step CPU march
over the layers a fully lit volume cell draws (`volumetric-params.ts` `volumeLitLayers`), the volumetric shadow map is
forced lit and the drifting noise and the beam medium are off while 60 real frames settle the history, and a probe
passes within 8 levels of the reference or between the references one slice nearer and one slice farther (the volume
resolves a layer's hard start only to its slice); the measured colour need not grow with distance there (the beams vary
it with the angle to the sun), the reference's fraction must. `volumetrics` (T-462, [`volumetrics.md`](../../../modern-rendering/volumetrics.md#volumetrics-as-built-t-462))
is a slatted roof 30 m over a plane under the map's sun; its check reads a band of rows below the horizon with the
volumetric shadow map as built and forced all-lit (`volumetrics.forceLit`, 60 real frames each) and passes when the
frame is not flat, the band differs by at least 1.5 levels and its spread is at least 1 level larger. Poses `under`
and `across`.

`reflect` (T-459, [`reflections.md`](../../../modern-rendering/reflections.md#reflections-as-built-t-459)): a still water
body (the Classic water material, single-texture path, no waves) under a bright camera-centred gradient dome, a lakebed,
and a shore shelf with a red 8 m pole, a yellow box, the match's bot, a `metalplate4` sphere and a tilted `WIND-OWA` pane
(classed by name like map materials). It attaches the water and the dome to `pipeline.reflections`. Poses `low` (eye
2.5 m over the water) and `edges`. Its check reads a 960-pixel-wide frame: the pole's red in the water at the analytic
mirror pixel and the end of its red run within 8 rows of the mirrored top (at the levels that march; none elsewhere), no
black pixel and no row step above 6 levels in the bottom 6 % and the side columns of the water, and each reflective
material's luminance against the same frame with `materialAmount` 0 (sphere at least 1 level, pane 3; none in Classic).

`particles` (T-465, [`time-of-day-weather.md`](../../../modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465)):
an unlit mipmapped checker ground 400 by 2000 m (the texture filtering check toward the horizon), a wall, a smoke column
(inverse-alpha) and a fire (additive) drawn by the real particle layer over records the scene writes each frame, and,
with `&map=iceland`, the map's snow through the match's flake shader. Poses `emitters`, `horizon` and `rain`. The
harness stages it under another map as `feature:particles@iceland`.

`resolve` (T-456): the anti-aliasing worst cases against the sky, unlit so every lighting level draws them alike:
two poles and twelve wires 1 to 6 cm thick (sub-pixel at the `far` pose), eight bars 2 to 30 degrees off the
horizontal, a lattice of light bars, and two alpha-tested grilles of round holes (one turned 45 degrees). Poses
`front`, `far` and `grille`. Its group `resolveScene` holds `panDegreesPerSecond` (default 0, a still frame): the camera
turns about the vertical at that rate, for the temporal resolve's motion.

`lens` (T-457, [`lens-effects.md`](../../../modern-rendering/lens-effects.md#oracle)): checker boards at 1.5 m, 10 m
and 60 to 120 m on a checker ground, three glowing spheres, and a block circling at 40 m/s against the sky; pose
`front`. The `lens` and `tone` lever groups are bound by the match for every feature scene, and the stage fits the camera to
the player's Camera FOV (`renderer/camera-taste.ts`).

`sky` (T-460) is the sky and clouds phase's: a 4 km flat ground with a faint 20 m checker (8 % contrast, so a patch
without the column still reads as drawn) and a 60 m column, both lit by the real-time Lambert model the game's materials
use, poses `overview`, `zenith` (straight up), `ground` and the eight `ground<compass>` patches 1 km around it
(straight down from 250 m; the shadow check pools all nine) and `horizon` (east, the column out of view). The feature stage tells the pipeline the map's sky facts (`setSkyHost`) and
writes its clock and the `weather` levers' wind into `pipeline.skyFrame` each frame (calm without the override);
`e2e/modern-sky-check.ts` scores its frames ([`clouds.md`](../../../modern-rendering/clouds.md#sky-and-clouds-as-built)).

## Render levers

`render-kit/stack/sky-look.ts` declares three groups, bound while a validation scene is active (unbound with it, which
restores the mission's look). Every value is relative to the map's own, so the defaults draw the mission exactly and a
reset returns to it. They drive only what exists today; the Modern phases extend the same groups (T-460 the sky state,
T-465 the weather). Nothing reads or writes the simulation.

| Lever                                                                                                                                | Drives today                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sky.azimuthOffset`, `sky.elevationOffset`                                                                                           | the sun direction (`setSunLight`: DTS shading and the lights; the baked terrain light stays)                                                                    |
| `sky.sunColour`, `sky.sunIntensity`                                                                                                  | the sun colour, multiplied and scaled                                                                                                                           |
| `sky.ambientColour`, `sky.ambientIntensity`                                                                                          | the ambient term                                                                                                                                                |
| `sky.groundShare`                                                                                                                    | real-time lighting only (T-453): the hemisphere ambient's ground colour as a share of its sky                                                                   |
| `sky.cloudCover`                                                                                                                     | the cloud layers' alpha scale (0 hides them)                                                                                                                    |
| `sky.cloudSpeed`                                                                                                                     | the cloud layers' scroll speed scale                                                                                                                            |
| `sky.turbidity`                                                                                                                      | Modern sky only (T-460): the `@pmndrs/sky` Mie scale; a write re-bakes the sky                                                                                  |
| `sky.atmosphereSun`                                                                                                                  | on (default): a lever-moved sun's colour through the atmosphere, `Sun.color x T(0, mu) / T(0, mu0)` (T-460); the mission's elevation keeps the mission's colour |
| `fog.distanceScale`, `fog.visibleScale`, `fog.colour`                                                                                | the fog model's start, end and colour (`setFog`); the Modern distance layer is reseeded from them                                                               |
| `fog.densityScale`, `sunWeightScale`, `anisotropy`, `ceiling`, `ceilingFalloff`, `skyAffect`, `marchSteps`, `underwaterDensityScale` | the Modern layer fog only (T-455, [`fog.md`](../../../modern-rendering/fog.md#levers-the-fog-group-sky-lookts))                                                 |
| `fog.modernUnderwater` (off)                                                                                                         | the Modern underwater medium in place of the original's filter (T-517 Part H)                                                                                   |
| `weather.windOverride`, `weather.windAzimuth`, `windSpeed`                                                                           | the drawn wind of the sink's frozen snapshot (emitters, drops, cannon particles, wind arrow)                                                                    |

`sky.cloudCover` and `sky.cloudSpeed` are read by the sky in every scene; at their defaults (1) the match draws bit for
bit as before. The scene's own group `sink` holds `sink.pose` (a pose name, or `match`), and the triggers
`sink.explode` and `sink.strike`: flags that read `false`, and writing `true` fires once.

**The static weapon effects** (T-463, owner 2026-11-20, `scenes/match/validation/sink-fx.ts`): every sink holds a
projectile in space 5 m to one side of the bot and 2.5 m up, flying in place at 10 m/s along the layout's `flight`
(towards the bot, so its trail streams away and stays short), and replays an explosion on the ground beside it on a loop. Both go through the match's own paths: the
projectile is one more entity of the still snapshot (`still-sim.ts` `setExtraEntities`), so the driver draws its shape
(SingleCannon) or ball (another weapon) and submits its light, and the effects' triggers start and feed its trail from
the snapshots the sink hands them every 32 ms of render time; the explosion is the tick event an impact raises
(SingleCannon's drawn explosion; another weapon's light, `explosion-flashes.ts`). Nothing ticks the simulation. Levers:
`sink.projectile` and `sink.explosion` (on or off), `sink.weapon` (any of the 28 weapons of the original's datablocks;
the bot's mounted weapon by default), `sink.explosionPeriod` (seconds per loop, 3) and `sink.explosionPhase` (-1 runs;
0 to 1 replays the explosion and steps every effect to that share of the period, then holds the effects' frame clock
for a capture). The `fx` pose frames both, the projectile on the left, the explosion on the right and the bot between them, and is one of the harness's sink poses.
Its frame turns round its anchor in 45 degree steps, the sun's side first, and takes the first whose eye needs no
lift over the ground, whose explosion lands on the anchor's own floor, and whose sight lines to the explosion, the
projectile and the anchor stay above the ground (`groundAt`, sampled over their first 90 %). The anchor is the bot,
then the emitter point, then points 12 and 24 m around the bot, each only where nothing stands over it; none: the
bot's sun-side frame (T-450 final validator: metalworld_2's bot stands under a deck roof, and the sun-side eye stood
over that roof and saw neither effect). The explosion sits 5 m to the side and 1.5 m toward the eye, inside its light's
6 m radius on the camera's side, so at dusk its light shows on the bot's visible side.

## Measurement

`window.botzin.perf` (`debug/perf-snapshot.ts`, `perf-stats.ts`) exists in every debug session whose body describes its
pipeline (the match, the sink, the feature scenes). `snapshot(frames?)` returns one plain-data record:

| Field                           | From                                                                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gpu.passes[]`, `gpu.frameMs`   | the three.js Inspector's resolved frames: per render or compute call, its name and GPU ms (`RendererInspector.js` `resolveTimestamp`), summed per name per frame; `source: 'none'` and `why` without `?inspector` |
| `cpuFrameMs`, `frameIntervalMs` | the engine loop's frame metrics (`loop.onMetrics`), a fixed ring of the last 600 frames                                                                                                                           |
| `fps`                           | from the intervals: `mean`, `p50`, `low5` (95th-percentile interval), `low1` (99th)                                                                                                                               |
| `render`                        | the last frame's `renderer.info.render`: draw calls, triangles, points, lines, render calls                                                                                                                       |
| `memory`                        | `renderer.info.memory`                                                                                                                                                                                            |
| `renderSize`, `adapter`         | the canvas and pixel ratio; `GPUDevice.adapterInfo`                                                                                                                                                               |
| `graphics`, `pipeline`          | the resolved settings (`{ id, settings, report }`) and `pipeline.describe()`                                                                                                                                      |

Summaries are nearest-rank percentiles (`p50`, `p95`, `p99`), mean, min and max. `reset()` empties the windows;
`samples()` counts them. The probe writes two numbers into fixed rings per frame and allocates nothing else there.

**Stutter capture (T-552).** `window.botzin.stutter` (`debug/stutter-capture.ts`, `stutter-log.ts`) exists in every
debug session of a debug build: the shell installs it behind the literal build gate and `?debug` before the engine
creates its GPU device, and the match feeds it, so a production build holds none of it (INV-LEVERS-002). Between
`start(label?)` and `stop()` it records every frame (start, main-thread ms, interval, JS heap) in preallocated rings, and
as plain records: each game event with its sim tick (the tick fan-out's tap) and field items appearing and leaving, the
player's key, pointer and wheel inputs, `mark(text)` notes for commands, long frames (`long-animation-frame` with script
attribution, else `longtask`), slow input events, network requests (`resource` timing), and the GPU calls that can hitch
(pipeline and shader-module creation, a repeat creation with its JS stack, texture creation and uploads, buffer writes
of 1 MB or more, audio and image decodes) with their synchronous duration. It never writes to the console while
recording; `dump(from, max)` pages the JSON lines out after `stop`. `e2e/stutter.ts` plays a guest room of Pro CPU seats
at the onboarding "Modern graphics" preset with Ultra textures on the real clock and saves the capture. Its
`--mode teleport` opens a sandbox match as the same guest instead (two clients of two bots, `items=TeleportGun`, every
seat on the scripted trigger), so every turn is a teleport, and kills the last living bot every second look
(`window.botzin.sim.kill`), so the run also holds deaths and the respawns after them: Pro CPUs rarely teleport, and only a
sandbox takes simulation debug commands. `e2e/stutter-analyse.ts` lists the frames in the 500 ms after each event kind against the whole run's distribution.

## The harness

`apps/game/e2e/modern.ts` opens each scene of `--scenes` (default the four
sinks and `feature:caster`) at `--size` (default 2560x1440) with `--settings` (a level applied to all, or JSON set over
all-classic) and `--levers` (JSON for `levers.setMany`), takes one frame per pose (`--poses a,b` for some; `--no-triggers` skips the
trigger frames) (the sink adds `explosion`, and
`strike` on a storm map) with the DOM over the canvas hidden, checks each is drawn (`modern-frames.ts`: mean luma at
least 12, at least half the pixels not dark, and a luma standard deviation of at least 1, so a flat one-colour canvas
fails), judged on the scene without the canvas HUD: the scene's seam (`sink.sceneStats()`, `feature.sceneStats()`,
`scene-stats.ts`) reads its own frame back through the render stack with no overlay layer at the canvas's size (twice, keeping the
second: a first read-back can hold a stale frame) and gives the same three numbers (T-450 wave-B fix: the radar, wind arrow and nameplates drawn over a black or flat scene kept the screenshot
above the bounds), fires the triggers through the `sink` levers, records a feature's own `check()` as `check.json` (one verdict), then writes the perf
snapshot over `--perf-frames` frames (default 300) and checks it complete. `--compare-classic` opens a Classic match at
the world_1 sink's `sky` pose (`?camera=`) and passes when at least 95 % of pixels agree within 12 LSB per channel.
Lifecycle as every harness: the slice, muted, real GPU, `--timeout` (default 900 s), sessions and server stopped on
every exit. Output under `--out`, by default `work/runs/<key>/modern/`: `<scene>/<pose>.png`, `<scene>/perf.json`,
`summary.json`, and the line `PASS|FAIL modern summary: ...`. `e2e/modern-sky-check.ts --on DIR --off DIR` (T-460)
scores two `feature:sky` runs, clouds on and `clouds.coverage` 0: the cover share of the `overview` sky, the ground's
cloud-shadow ratio pooled over the nine ground patches, the horizon band against the mission's fog colour, and (with
`--dusk`, `--noon`) the R/B of every cloud pixel at a dusk and a high sun; one `CHECK` line each and `PASS|FAIL modern-sky summary`. A feature scene whose `describe()` has `probes` gets one
`PROBE <scene>/<pose> inside=<luma> outside=<luma> ratio=<r>` line per frame and `<scene>/probes.json` (the mean luma of
a 15x15 square at each, `modern-frames.ts` `probeLuma`). `--port N` fixes the dev server's port (parallel worktrees).

Under `--mixes` on a sink, every mix whose Shadow quality builds a sun shadow also runs the sink's sun-shadow guard
(`sink.shadowCheck()`, `validation/shadow-probe.ts`; T-450 wave-B shadow fix, made strict by the T-450 fix wave). Its
verdict is the **mission's own sun**: the lighting settled, the camera looks down at the bot from across the sun's
direction, and the frame is read with the bots shown and again with their materials hidden (the match's driver sets
the holders' own visibility every frame); over the ground where the live sun lays the bot's shadow (the shadows of its
points 0.6 to 2.2 m up, 0.7 m either side across the sun), off the bot's own pixels, the darkest ratio of the two is the
bot's shadow. The scene fails when it is above 0.8 (the bot casts no shadow that reads); `shadow.<mix>.json` (with
`pointRatio` at the predicted point and `groundSunFacing`, the ground's N.L to the sun there, and a `why` when the ground
faces away from the sun) and `shadow.<mix>.png` (the check's own view) are kept. A sun at or under 5 degrees casts no
short shadow: no verdict (a dusk mix neither fails nor hangs). `--guard-search` adds a diagnostic, never the verdict: the
same reading with the sun at 45, 60 and 75 degrees at the mission's azimuth and 120 and 240 degrees from it (`search` in
the JSON; an elevation past 90, swamp's 170, is reached from the far side). The guard first waited for nothing and took
the darkest of those nine suns within 4 m of the feet; the final validator ruled that lenient (it passed when any
placement read). Before each read it waits for the lighting to settle (the same condition as the harness's
`LIGHTING_SETTLED`) and draws 32 frames so a temporal resolve's history lets go of the last view (T-467). The harness
starts the guard and polls its result from the page, since it can run longer than one evaluation may take.

`--pairs [settings]` (T-450 fix wave, `modern-pairs.ts`) sweeps mixed levels on each scene in one page: every distinct
mix of two of the settings (default Shadow, Volumetrics, Anti-aliasing, Reflection, GI and AO quality) at
`--pair-levels` (default `classic,low,high`) on top of all-`classic`, 73 mixes (all-classic, 12 singles, 60 pairs). Per
mix: the levers reset, the lighting settled, `--mix-settle` frames, one frame of the first pose (`bot` on a sink,
`<pose>.<mix>.png`), the drawn check on the HUD-free scene and the console problems logged since the mix's marker; one
verdict per mix and `<scene>/pairs.json`. It found the final validator's ranked defect 1 (Volumetrics `high` with Shadow
`low`: a `copyFramebufferToTexture` error every frame) and fails on it when the fix is undone.

Every scene also keeps its page's console (T-450 wave-B fix, `modern-console.ts`): after the scene, `agent-browser console
--json` and `errors --json` go to `<scene>/console.json` with the problems found, and one verdict fails the scene on any
console `error` (three.js reports an uncaptured WebGPU error as one: `WebGPURenderer: Uncaptured WebGPU
GPUValidationError: ...`), any `warning` that names WebGPU or a GPU error, and any page error. Under `--mixes` the
harness logs `modern-harness: mix <name>` into the page console before each mix, and each problem names the last such
marker (`[mix r+traa] error: ...`).

`--mixes 'name=<json>|name=<json>'` (T-456) runs several settings mixes in one page instead of the pose and trigger
flow: each mix starts from the lever defaults (`levers.reset`, T-467: a mix never inherits the one before it) and is set
over all-classic (a `"levers"` key goes to `levers.setMany`); the harness waits for the Modern lighting to settle (the
ambient's BVH built, its rebake scheduler idle with nothing pending, the probe GI baked: `LIGHTING_SETTLED`, T-467; at
once in Classic), as it also does after each pose of the pose flow, then `--mix-settle` frames are drawn
(default 64, so a temporal history converges), each pose is taken as `<pose>.<mix>.png` with the edge measure
(`edgeStats`: pixels whose luma step to the right or lower neighbour is above 150 of 255, a full jump an anti-aliased
edge spreads over two or more pixels), then `perf.<mix>.json`; a mix with `limitFps` is judged by its fps (within 5 %
of its target) instead of the GPU record. `--port N` pins the dev server's port. Every scene ends with one
`WEBGPU-ERRORS <scene>: <n>` line (T-462): how many of the console check's problems (below) are uncaptured GPU errors,
which three's `onError` logs; the console check's verdict is the one that fails the scene.

`--variants FILE` (T-457, `modern-variants.ts`) measures several settings mixes in the same boot: the file is a JSON list
of `{ name, settings?, levers? }`; for each, after the scene's own frames and snapshot, the harness resets every lever,
sets every setting to `classic`, applies the variant, takes `<pose>.<name>.png` per pose and `perf.<name>.json`, and
writes `<scene>/variants.json` (GPU frame ms and per-pass GPU ms per variant) and one more verdict line.

## The match harness (T-466)

`apps/game/e2e/modern-match.ts` checks a real match (not the kitchen sink) at every setting's highest level
(`graphics.applyToAll('ultra')`), on the real GPU, at `--size` (default 2560x1440), in one of eight modes:

- `shots` (default maps world_1, iceland, swamp): the manual clock with the scripted shot (`?clock=manual&script=fire`),
  stepped by `match.advance(96)` with a frame between steps. Frames `start`, `projectile` (three steps after the
  projectile appears, then 24 frames) and `explosion` (the first step with an explosion in the effects pool). The shot
  passes when the projectile is on screen, the pipeline draws more local lights than before the shot, and at least 5 %
  of its 1/30-height box is brighter than in the `start` frame by more than 40 LSB (`brighterShare`; an absolute luma bar
  failed swamp's darker look, whose halo is plain in the frame); the explosion when it draws more local lights than before
  the shot. Both write their own emissive output (T-450 final validator: zeroing the effect and fire emission gains,
  mutation M8, survived every other check): the projectile in flight lights at least one pixel of its box by more than
  64 LSB in the `emissive` view at `frame.viewStretch` 1 against the same view before the shot (the MRT attachment the
  scene-pass emitters write; M8 leaves none), and the explosion lights at least 0.2 % of the frame by more than 24 LSB
  in the `particleEmissive` view against the same view after it (its layers are additive: their output is the additive
  pass's sum, bloom's input). A storm
  map (swamp, deadcolony) adds `match.strike` beside the bot and four steps (0.38 s: every bolt past its render delay of
  at most 0.25 s, none faded), and passes when bolt segments are drawn. Every map ends with the console check
  (`modern-console.ts`).
- `motion` (world_1, real clock): motion blur, depth of field and camera shake set to `classic`, the camera frozen
  13 m to the side of the controlled bot, which the dev pose (`match.pose`) runs back and forth along its heading
  (`run` sequence, 4 m/s, legs of 10 m). The velocity view (`frame.view` `velocity`) must mark the bot's box (at least
  5 % moving, five times the box 6 m above it, which is at most 2 %; `movingShare`: red or green off 128 by more than 6).
  The ghost check takes a frame once the bot is 4.5 to 7 m into a leg and compares the path 1.5 to 3.5 m behind it with
  the same pixels after the bot stops and 90 frames converge (`boxDifference`): the share of pixels off by more than 24
  LSB must stay within the same measure 3 m higher plus 0.02.
- `memory` (world_1, manual clock): the owned counters of `window.botzin.resources()` (`renderer.info.memory`, the
  features' and effects' pools, the scene's children and holders, the live listeners and timers, the `SkyViewLUT` render
  objects; not per-context render objects, uniform groups or programs, which follow what was drawn) after a settle to
  every field item, at all-highest, then after three HUD restarts (restarts 2 and 3 equal restart 1), then over three
  cycles that take every setting to its highest level and back one by one, then all at once up and back (cycles 2 and 3
  equal cycle 1, whose one-time caches are reported, not gated). Console problems are counted per phase.
- `skyblend` (T-466, rebake entry 7): the world_1 kitchen sink at all-highest (the `sky` levers live there), 30 idle
  scheduler frames, then `sky.elevationOffset` +20. The page follows `match.rebakeState()` once per frame with no
  read-back (a read-back per frame stalled the page and the blend, driven by frame time, crossed in two frames) and
  reads the shown and live sky SH (`match.ambientRead('skySh' | 'skyShLive')`) before the change and once the
  scheduler is idle again. PASS: shown equals live before and after, the live SH moved, `sky-cube` is a scheduler
  entry, and the blend spans at least 20 frames and 300 ms.
- `cycle` (T-450 final validator; maps from `--maps`): the map's kitchen sink at all-highest, at noon and at dusk
  (`sky.elevationOffset` 35 and -22): Clouds quality classic, low, medium, high, ultra and back to classic twice, once
  settled (90 frames a level) and once fast (2 to 45 frames, so a level is torn down inside its compile, its anchor
  readbacks or its first bakes), then six reset-and-rebuild mixes (`levers.reset`, all-classic, Clouds and Shadow
  `ultra` in one call, as `modern.ts --mixes` does). PASS: no console error, WebGPU validation message or page error.
- `drift` (T-450 final validator): `feature:sky`'s `groundWide` pose (straight down from 400 m), wind overridden to
  azimuth 60 and speed 4, `clouds.speed` 10, at Clouds low, medium, high and ultra on the real-time lighting model.
  Two frames 3 s apart and one with the coverage at 0; the on/off ground ratio, 8-pixel blocks (`ratioMap`), must move
  between them by the clouds' integrated scroll (`describe().feature.clouds.offset` around each screenshot, times the
  tile) within 25 % or 2 blocks plus the reads' spread, the best match under 0.6 of the unmoved one (`bestShift`); the
  scroll must run along the wind (cosine 0.996) at wind x `clouds.speed` within 15 %. First, before any wind is set
  (each level change rebuilds the clouds at scroll 0, so one offset) and at coverage 1, each level's mask must
  correlate with low's at 0.9 or more, both with shape (spread 0.02).
- `leaks` (diagnostic): each setting away and back twice from all-classic (`--base ultra`: from all-highest to
  `classic` and back); the counters that changed over the second round trip and the console problems it added.
- `probe` (diagnostic): all-highest, the page expression in `--before FILE`, one restart, then `--expression FILE`,
  printed as `PROBE <json>`; `--sink` opens the kitchen sink on the real clock instead (no settle, no restart).

The memory mode settles on the gated counters only (render objects and uniform groups follow what was drawn: swamp's
lightning moves them). Two dev-only seam members serve leak hunts: `match.memoryCensus()` (the textures
`renderer.info` counted since its first call, by kind, name and size; `memoryCensus(name)` gives their creation stacks)
and `match.ambientRead(which)` / `match.rebakeState()` (the ambient's buffers and the rebake scheduler's state).

Output under `--out`, by default `work/runs/<key>/modern-match/`: `<mode>/<map>/*.png`, `*.json`, `console.json`, one
`PASS|FAIL` line per check and `PASS|FAIL modern-match summary: ...`. Lifecycle as every harness (T-281). The pure
measures are in `e2e/modern-match-checks.ts`, frames 8-bit RGB as `decodePng` gives them.

`e2e/allocation.ts --settings <level>` (T-466) profiles a match at that level for every setting: the page opens with
`?debug` (the settings handle) and the level is applied after READY. It is a profile, not the gate: the gate stays the
all-classic match without the debug handle, and the debug handle's own sites (`src/debug/`) are read apart.

## Covers

- `apps/game/src/scenes/match/validation/route.ts` the routing of a `devScene` request
- `apps/game/src/scenes/match/validation/sink.ts` the kitchen sink
- `apps/game/src/scenes/match/validation/still-sim.ts` the still driver
- `apps/game/src/scenes/match/validation/sink-fx.ts` the sink's static projectile and explosion (T-463)
- `apps/game/src/scenes/match/validation/poses.ts` the sink's layout and poses
- `apps/game/src/scenes/match/validation/levers.ts` the `sink` lever group
- `apps/game/src/scenes/match/validation/feature.ts` the feature stage
- `apps/game/src/scenes/match/validation/apply-pose.ts` placing a feature camera at a pose
- `apps/game/src/scenes/match/validation/features/registry.ts` the feature registry
- `apps/game/src/scenes/match/validation/features/caster.ts` the example feature
- `apps/game/src/scenes/match/validation/features/shadows.ts` the sun shadow phase's feature
- `apps/game/src/scenes/match/validation/features/shadows-layout.ts` its layout and probes
- `apps/game/src/scenes/match/validation/features/fog.ts` the fog feature and its frame check
- `apps/game/src/scenes/match/validation/features/reflect.ts` the reflection feature scene
- `apps/game/src/scenes/match/validation/features/particles.ts` the particles, texture filtering and view distance feature scene
- `apps/game/src/scenes/match/validation/features/resolve.ts` the anti-aliasing feature (T-456)
- `apps/game/src/scenes/match/validation/features/ambient.ts` the ambient feature and its frame check (T-458)
- `apps/game/src/scenes/match/validation/features/lens.ts` the output and lens feature (T-457)
- `apps/game/src/scenes/match/validation/features/sky.ts` the sky and clouds phase's feature
- `apps/game/e2e/modern-sky-check.ts` the sky scene's frame checks
- `apps/game/src/render-kit/stack/sky-look.ts` the `sky`, `fog` and `weather` groups
- `apps/game/src/debug/perf-snapshot.ts` the perf probe
- `apps/game/src/debug/perf-stats.ts` its numbers
- `apps/game/src/debug/stutter-log.ts` the stutter capture's record buffer (T-552)
- `apps/game/src/debug/stutter-capture.ts` the stutter capture (T-552)
- `apps/game/e2e/stutter.ts` the stutter capture's harness (T-552)
- `apps/game/e2e/stutter-analysis.ts` the stutter capture's per-event analysis (T-552)
- `apps/game/e2e/stutter-analyse.ts` its command line (T-552)
- `apps/game/e2e/modern.ts` the harness
- `apps/game/e2e/modern-pairs.ts` the harness's pair sweep (T-450 fix wave)
- `apps/game/e2e/modern-frames.ts` the harness's frame numbers
- `apps/game/e2e/modern-console.ts` the harness's console check (T-450 wave-B fix)
- `apps/game/src/scenes/match/validation/shadow-probe.ts` the sink's sun-shadow guard points (T-450 wave-B shadow fix)
- `apps/game/src/scenes/match/validation/scene-stats.ts` the scene's HUD-free frame numbers (T-450 wave-B fix)
- `apps/game/e2e/modern-variants.ts` the harness's variants (T-457)
- `apps/game/e2e/modern-match.ts` the match harness (T-466)
- `apps/game/e2e/modern-match-checks.ts` its pure measures (T-466)
