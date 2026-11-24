# T-450: Modern rendering (milestone, parent)

- **Goal:** G1
- **Agent:** re-architect (one Opus agent per phase; orchestrator: main loop)
- **Oracle:** every phase's own oracle (a feature scene, the kitchen-sink scene or a match; frame checks and
  Inspector timings), then the closing phase T-466 (all-max frame at 2560x1440 on the host, allocation profile,
  one batched Opus validator)
- **Attempts:** 0/3
- **Depends on:** T-132 (done), T-360 (done)

## Objective

Build the Modern preset's rendering from [`docs/modern-rendering/`](../../modern-rendering/index.md) (the oracle), in
phases, with every graphics setting a lever that will later be a user setting.

## Where the work happens

- Branch `modern-rendering`, integration worktree `work/wt/modern` (sparse: `apps packages tooling docs patches`).
  Nothing lands on `main` until the owner merges. Other work is running on `main` in the shell and the UI components.
- Base phases run one at a time in the integration worktree. Parallel phases each get a scope-only worktree
  `work/wt/modern-<phase>` on branch `modern/<phase>` cut from `modern-rendering`; the orchestrator merges.
- Ids reserved for this milestone, so they cannot collide with `main`: tasks T-450 to T-479, ADRs 0050 to 0059.

## Scope rules (owner, 2026-11-20)

- **Touch only the engine and the three.js canvas path:** `apps/game/src/{engine,render-kit,renderer,scenes,debug}`,
  `apps/game/e2e`, `packages/graphics-presets`, `packages/levers`, `docs/`. **Never** `apps/game/src/shell`,
  `src/pages`, `packages/ui*`, `packages/design-system`, `packages/i18n`, `apps/storybook`.
- **The simulation is not touched.** Rendering and simulation stay decoupled. If a phase finds the frame lacks a
  value rendering needs, it writes the need under "Questions" here and carries on with a render-side lever. The sky
  state in the simulation (roadmap M-19 `SkySetting`, `SetSky`) is therefore deferred: sun, wind, clouds and
  weather are render-side levers for now.
- **No settings UI.** Settings are Inspector levers and console commands only (INV-LEVERS-001, INV-LEVERS-002).
- **Classic is a level of every setting that fits** (owner, replaces "Classic is not a level" in
  `quality-tiers.md`): levels run `classic`, `low`, `medium`, `high`, `ultra`; `classic` is exactly the original
  game and today's port. Every setting at `classic` is the Classic preset; players mix levels freely.
- **Ultra is the most we support, not realism.** The look is the reference frames'
  ([`reference-frame.md`](../../modern-rendering/reference-frame.md), `vendor/render-captures/`, exports under
  `work/modern-rendering/`).
- **Target: about 70 to 80 fps at 2560x1440 on the host (RTX 3070) with everything at its highest level**, shadows
  allowed at medium to high (replaces the 60 fps all-on rule's number in `frame.md`).
- **Reflections are not only for water (owner, 2026-11-20):** metal, glass and other reflective materials reflect
  too, by an amount T-459 decides per material. The original's data (environment-mapped materials) is a hint, not
  the gate: where it has none, the phase improvises and adds reflection where it applies, as authored Modern look
  values.
- **Classic code may change, its result may not (owner, 2026-11-20):** a phase may change Classic bindings and code
  when the Classic preset (every setting at `classic`) still looks and behaves exactly the same; it proves it with a
  before/after all-`classic` frame.
- **Allocation:** canvas rule of `AGENTS.md`; profiled only between grouped phases, never blocking a phase.

## Settings (levers now, user settings later)

The settings phase (T-451) decides what each level drives and writes it into `quality-tiers.md`:

| Control  | Setting                                                                                                        |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| Check    | Dynamic resolution; Limit fps; Chromatic aberration; Lens distortion                                           |
| Slider   | Target resolution (dynamic off); Target fps; Camera FOV; Camera shake; Motion blur amount; Resample            |
|          | sharpness; Bloom intensity; View distance                                                                      |
| Dropdown | Anti-aliasing; Depth effects (depth of field); Texture filtering; Shadow quality; Liquid quality (water,       |
|          | acid, lava); Reflection quality; AO quality; GI quality; Volumetrics quality; Clouds quality; Particle quality |

## Validation

1. A **feature scene** per element (a body of water for water, and so on).
2. The **kitchen-sink scene**: world_1, a bot, a particle emitter, everything laid out statically and driven by
   levers (sun, wind, clouds, lighting), no match simulation.
   **One kitchen sink per element family (owner, 2026-11-20)**, each on a map that has the element, built by T-452
   as one scene parameterised by map: the base one on world_1 (water), a **thunderstorm** one (swamp or deadcolony:
   lightning, storm fog, in-cloud flashes), a **lava** one (world_4: magma, hot rock, glow) and an **acid** one
   (metalworld_2). Each lays out the map's own elements plus the bot and the emitter, with levers to trigger what
   the match would (a strike, a flash).
3. A **match**, like the e2e run.

**No full harness run inside a phase (owner, 2026-11-20, said twice).** A phase's oracle is one narrow real-GPU
smoke (one scene, one pose, the settings it built) plus the Bun tests beside its pure code. Full runs (every sink,
every pose, every settings mix, a match) happen in batches at wave boundaries and at the end, run by the
orchestrator. A phase lists what it left unverified in its Attempt log.

The Classic goldens and the default e2e compare Classic and are not this milestone's oracle; a phase must not change
what Classic draws (every setting at `classic`). Validate in batches, with the Inspector, serialized timings and
logs; Needle tools and Claude in Chrome are available for real-GPU timing.

## Phases

Base, one at a time (each depends on the one before):

| Task  | Phase                                                                                                     |
| ----- | --------------------------------------------------------------------------------------------------------- |
| T-451 | Settings and seams: ADR 0050 (amends 0018), per-setting levels with `classic`, resolver, level files,     |
|       | `graphics.*` levers and console commands, the `lighting` context seam and the `resolve` slot              |
| T-452 | Validation base: kitchen-sink scene, feature-scene scaffold, sky/sun/wind levers, serialized GPU timings, |
|       | a `--mode modern` harness that captures frames and timings per settings mix                               |
| T-453 | Frame backbone: HDR scene pass with MRT (output, emissive, velocity), pre-pass (depth, normal), depth     |
|       | pyramid, the real-time lighting model in every material (sun, no shadows yet, baked term off)             |

Wave A, in parallel after T-453:

| Task  | Phase                                                                                                    |
| ----- | -------------------------------------------------------------------------------------------------------- |
| T-454 | Sun shadows: cascades, filters, static sun shadow / terrain horizon, contact shadows (M-02, M-13)        |
| T-455 | Analytic fog: height layers, sun in-scatter, underwater medium (M-05)                                    |
| T-456 | Resolve and resolution: MSAA/FXAA/TRAA/TAAU, FSR 1 and sharpness, dynamic resolution, target resolution, |
|       | fps limit and target (M-06, M-07)                                                                        |
| T-457 | Output and lens: ADR 0051 tone curve and grade, bloom intensity, chromatic aberration, lens distortion,  |
|       | motion blur, depth of field, camera FOV and shake (M-12)                                                 |

Wave B, in parallel after wave A:

| Task  | Phase                                                                                                      |
| ----- | ---------------------------------------------------------------------------------------------------------- |
| T-458 | Ambient: sky ambient, static BVH, sky visibility, rebake scheduler, screen-space AO (M-03, M-04; T-317 to  |
|       | T-320)                                                                                                     |
| T-459 | Reflections: sky cube, screen-space march, depth-pyramid march, planar fallback (M-08, M-15)               |
| T-460 | Sky and clouds, with render-side sky-state levers (M-18, the render half of M-19)                          |
| T-461 | Liquids: the Modern water surface (waves, foam, flow, ripples, refraction, absorption, caustics), acid and |
|       | lava (M-17)                                                                                                |

Wave C, in parallel after wave B:

| Task  | Phase                                                                                      |
| ----- | ------------------------------------------------------------------------------------------ |
| T-462 | Volumetrics: light shafts, the froxel fog volume, god rays, local fog volumes (M-09, M-10) |
| T-463 | Local lights and emissives (M-11, M-21)                                                    |
| T-464 | Probe GI and screen-space bounce (M-14, M-16; T-321)                                       |
| T-465 | Particles, GPU skinning, texture filtering, view distance, weather (M-20)                  |

Closing:

| Task  | Phase                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------ |
| T-466 | All-max frame at 1440p measured and tuned to the target, allocation profile, restart memory, docs, the |
|       | batched validator, handoff                                                                             |

Each phase agent files its own child task file from `template.md` (id above) with a PASS/FAIL oracle, works only its
phase, appends its Attempt log, and leaves the tree for the orchestrator to review and commit.

## Notes / evidence

- The docs name three.js r186; the installed version is r187. A phase checks every three.js fact against
  `apps/game/node_modules/three/` and corrects the page it follows.

## Questions

- 2026-11-20 (T-451): `shell/Game.tsx` builds `window.botzin` from a fixed key list (`match`, `net`, `resources`), so a
  seam a scene exposes at `create` is missing on the first load. T-451 re-exposes `graphics` on the match's first frame;
  spreading every exposed seam into the handle (one line in the shell, outside this milestone's scope) would remove the
  workaround.
- 2026-11-20 (T-458): GI and AO quality above `classic` with Shadow quality `classic` (the baked lighting model) draw
  nothing of the ambient (the baked materials have no ambient or indirect term), but the resolver reports them built.
  A rule `ambient-needs-realtime-lighting` in `packages/graphics-presets/src/rules.ts` (outside the phase's write paths)
  would report it; the pre-pass the AO level derives is then built for nothing. Answered: written in T-458 attempt 2.

- 2026-11-20 (T-457): ~~in the real-time lighting model an HDR emissive draws light blue~~ Answered by the wave-A
  validator: it was T-457's own curve, which fell past white; fixed in T-457 attempt 2 (ADR 0051, the white-point
  hold).
- 2026-11-20 (T-457): the dev server in a `work/wt/*` worktree does not reload edited modules (Vite's watcher appears
  to ignore paths under `work/`); restart it after an edit. The harnesses start their own server and are unaffected.

## Milestone state (2026-11-21, T-466)

| Task                                                                 | State                                                                                                         |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| T-451, T-452, T-453, T-456, T-457                                    | Done                                                                                                          |
| T-454, T-455, T-458, T-459, T-460, T-461, T-462, T-463, T-464, T-465 | Built and merged; validator fixes applied (`modern/fix-a`, `modern/fix-b`); waiting for the batched validator |
| T-466                                                                | Closing phase built (part 1 `02ce46a2`, part 2 in `modern/fix-a`); waiting for the batched validator          |
| T-467                                                                | Look calibration merged (`ec97b6e4`); the owner's eye is its final judge                                      |

Open for the owner:

- The batched Opus validator over T-454 to T-467, and the independent reviews of ADRs 0050, 0051, 0054, 0055, 0056.
- Look items: god rays do not read on real maps (T-462); lava crust plates at the sink's scale (T-461); swamp's shore
  foam at Liquid `ultra` reads like snow (T-461); iceland brighter at GI `ultra` and the bounce's default intensity
  (T-464); puddles faint at default coverage (T-465).
- `STATIC_SUN_SHADOW_BUILT` stays false (T-466, `lighting-shadows.md`): flipping it needs a near-field look check.
- Timing: the all-highest frame at 2560x1440 is inside the 70 to 80 fps target on the shared host (handoff 2); a
  Claude in Chrome timing under load, and the Ultra GI rebake dip of ADR 0056, are not measured yet.

## Attempt log

### T-451 (re-architect, 2026-11-20)

Settings and seams built: ADR 0050, `quality-tiers.md` rewritten for the 22 settings with `classic` levels, level files,
resolver and rules in `packages/graphics-presets`, `graphics.<setting>` levers and `window.botzin.graphics`, the
`lighting` contribution seam and the `resolve` slot. READY FOR VALIDATION; details in
[`T-451`](T-451-modern-settings-and-seams.md).

### T-452 (re-architect, 2026-11-20)

Validation base built: kitchen sink (`?match&debug&inspector&sink&map=<map>`, no sim tick), feature-scene registry
(`?feature=caster`), render-side `sky`/`fog`/`weather` levers and the `sink` group, `window.botzin.perf.snapshot()`,
`e2e/modern.ts`. Narrow real-GPU smoke PASS; the batch run covers the rest. READY FOR VALIDATION; details and the
unverified list in [`T-452`](T-452-modern-validation-scenes.md).

### T-453 (re-architect, 2026-11-20)

Frame backbone built: `pipeline.setFrame` from the resolver's `lighting.model`, `prePass.scale`, `depthPyramid` and
`scenePass.velocity` (nothing in all-classic); the pre-pass, the `rg32float` min/max depth pyramid (one named compute
per level), MRT `velocity`, the typed `pipeline.frameInputs`, the real-time lighting model in terrain, shapes, bots and
interiors (sun from the `sky` levers, hemisphere ambient, baked terms off), and `frame.view` debug views. Narrow
real-GPU smoke on the world_1 sink; the batch run covers the rest. READY FOR VALIDATION; details and the unverified list
in [`T-453`](T-453-modern-frame-backbone.md).

### T-454 (re-architect, 2026-11-20)

Sun shadows built: r187 `CSMShadowNode` subclassed (per-cascade biases, radius and depth range in metres, refit on
projection change, detached from the sun's light node on a level change), filters `pcf`/`pcf-wide`/`pcss`, contact
shadows as a fixed-step march on the `lighting` seam's `getShadow`, the `shadows` lever group, interiors, scene objects
and foliage registered as casters, `?feature=shadows` with frame probes. Narrow real-GPU smoke on that scene per level;
the batch run covers the sinks. READY FOR VALIDATION; details and the unverified list in
[`T-454`](T-454-modern-sun-shadows.md).

### T-455 (re-architect, 2026-11-20)

Analytic fog built: the layer model seeded per map from its mission (`world-fog-layers.ts`), the closed form (`low`) and
march (`medium`) in one scene fog node over the lighting's sun, every material kind (marks for water, interiors,
particles, trails, skybox), the Classic haze held at 0 through its uniforms while Modern draws, the underwater medium in
place of the water filter, 8 Modern `fog` levers, `high`/`ultra` falling back to the march, and `?feature=fog` with a
probe-panel frame check. Narrow real-GPU smoke PASS (scene pass +0.002 ms low, +0.156 ms medium at 2560x1440).
READY FOR VALIDATION; details, shared files and the unverified list in [`T-455`](T-455-modern-analytic-fog.md).

### T-456 (re-architect, 2026-11-20)

Resolve and resolution built: the Anti-aliasing levels (MSAA 4 + FSR 1, + SMAA, TAAU, TRAA) in the `resolve` slot before
bloom and the HUD overlay composite, RCAS from Resample sharpness, the render scale (Off, Fixed, Auto) with the
dynamic-resolution controller and its trace, the frame cap in the engine loop, `?feature=resolve` and `e2e/modern.ts
--mixes`. Narrow real-GPU smoke 8/8 PASS; the temporal family now draws the scene once per frame (it drew twice).
READY FOR VALIDATION; details, questions and the unverified list in
[`T-456`](T-456-modern-resolve-and-resolution.md).

### T-457 (re-architect, 2026-11-20)

Output and lens built: ADR 0051 (the reference-fitted Lottes curve on the real-time model, exposure 0.7, no grade
shipped), `lens-effects.md`, depth of field (gaussian half, bokeh half and full), motion blur, the `lens` display stage,
Camera FOV and shake through `renderer/camera-taste.ts`, the `lens` lever group, `feature=lens`, `modern.ts --variants`,
in-slot stage `order`, the canvas HUD composited after `display`, and one scene draw per pipeline render (bloom drew
the scene twice). READY FOR VALIDATION; details in [`T-457`](T-457-modern-output-and-lens.md).

### T-460 (re-architect, 2026-11-20)

Sky and clouds built at Clouds quality `low` and `medium`: `@pmndrs/sky` 0.6.0 works on r187 (live mesh, anchored to
each map's fog colour, re-baked on a sky-lever change), the baked cloud map, the layer and the layer march drifting with
the frame's gameplay wind, cloud shadows on the real-time sun through the `lighting` seam (`getSunTerm`), the `skyCube`
frame input, `?feature=sky` and `e2e/modern-sky-check.ts`. High and Ultra not built (reported `not-built`). Narrow
real-GPU smoke PASS; the batch run covers the rest. READY FOR VALIDATION; details and the unverified list in
[`T-460`](T-460-modern-sky-and-clouds.md).

Attempt 2: High (time-sliced slab sky maps) and Ultra (quarter-resolution slab march, history under TRAA/TAAU) built,
with the slab's cloud shadow, Medium's cirrus, the `skySH` frame input, the sky-to-fog hook and `sky.atmosphereSun`;
night sky deferred. Ultra +0.94 ms, High +0.41 ms whole-frame GPU mean at every setting `ultra` (2560x1440). READY FOR
VALIDATION; details in [`T-460`](T-460-modern-sky-and-clouds.md).

### T-458 (re-architect, 2026-11-20)

Ambient and AO built: ADRs 0027 and 0028 reviewed and accepted with conditions (T-317), the static BVH (terrain at full
resolution from its heights, statics, interiors; own build thread; dynamic import), the rebake scheduler and
`LIGHTING_DEPENDENTS` with entries 8 and 11, terrain sky visibility and the static sun shadow as BVH bakes in storage
buffers, the sky ambient (hemisphere, SH9 anchored to the mission, a `SkyRadianceSource` the sky phase replaces), r187
SSAO/GTAO on the `lighting` seam, `getShadow` chaining, `?feature=ambient`. Narrow real-GPU smoke PASS at two mixes;
the batch run covers the rest. READY FOR VALIDATION; details, questions and the unverified list in
[`T-458`](T-458-modern-ambient-and-ao.md).

### T-459 (re-architect, 2026-11-20)

Reflections built: the reflection hook on every liquid surface (lava excluded), the sky cube source over the map's
Classic sky, the linear and depth-pyramid marches in one reduced-scale pass, the planar fallback at `ultra`, and (owner
addition) reflective shape and interior materials by an authored class table with sky cube at `low` to `high` and the
shared march at `ultra`; `reflections` levers, `?feature=reflect` with its frame check. Narrow real-GPU smoke 10/10 PASS
(frame on minus classic: +0.02, +0.17, +0.38, +0.98 ms). READY FOR VALIDATION; details, shared files and the
unverified list in [`T-459`](T-459-modern-reflections.md).

Attempt 2 (after merging `modern/ambient`): the reflections sample T-460's `skyCube` above Clouds `classic`; worn metal
down to a faint tint; `ultra` cut to scale 0.75, 96 iterations, planar 0.25 (0.59 ms per-pass sum, inside 1.0 ms);
the r187 `PassTextureNode.clone` fix also in `frame-view.ts`.

### T-466 (re-architect, 2026-11-21)

Part 1 (`02ce46a2`): Classic failures split and fixed, `e2e/modern-match.ts` (shots, motion, memory), allocation cut,
ADR 0056, `STATIC_SUN_SHADOW_BUILT` decided. Part 2 (`modern/fix-a`): every leak of the memory oracle fixed (Liquids,
Clouds, the library sky's targets and its warm-up's render-target restore), rebake entry 7 (`sky-cube`) with its
`skyblend` oracle, the local-lights pool and particles refactored, `e2e/modern.ts` respects a level's frame cap.
Details, keys and the residue in [`T-466`](T-466-modern-closing.md).

### Fix wave after the final validator, agent 1 (re-architect, 2026-11-21, `work/wt/modern-fix-a` on `e7595332`)

- **Ranked defect 1 (Volumetrics `high` + Shadow `low`): FIXED.** Cause: the sun flare sat under the `sceneObjects`
  caster root; three's shadow pass evaluates a caster's colour for its alpha, and the flare's `viewportSharedTexture`
  copied the volumetric map (`r32float`) and the cascade map into the one shared frame texture every frame: the
  `copyFramebufferToTexture` format error and the white frame. Fix: `userData.shadowless` (`scene-lighting.ts`
  `SHADOWLESS`) on the flare. Reproduced (`w3-pairs-mut`: 21 problems) and gone.
- **`e2e/modern.ts --pairs`** (`modern-pairs.ts`, tests): 73 distinct mixes of Shadow, Volumetrics, AA, Reflection, GI,
  AO at classic/low/high. world_1, final tree: 73/73 drawn, 0 console or WebGPU errors (`w3-pairs-final`, sheet
  `w3-pairs-sheet.png`); undoing the flare fix fails it.
- **Ultra DoF pills (world_4): FIXED.** The sky leaves the bokeh (CoC 0 from 98 % of the far plane) and takes a
  quarter-size Gaussian (`lens.ts`); `w3-w4-dof-sheet.png`, `w3-w4-dof2-sky.png`. About 0.3 GPU ms.
- T-454, T-458, T-462: see their logs. All-classic unchanged (`feature:fog` pixel-identical).
- **Unverified:** the pair sweep on the other three sinks; GPU timings were taken while another agent shared the GPU
  (all-highest frame mean, ms: world_1 6.47, swamp 11.06, world_4 6.19 to 7.36, metalworld_2 9.56, iceland 9.39;
  swamp's `volumetrics: inject` reads 1.67 ms against world_1's 0.22, cause not traced).
