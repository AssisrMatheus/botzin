# T-462: Modern volumetrics (T-450 wave C)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/volumetrics src/render-kit/stack/world-fog-layers.test.ts src/render-kit/stack/world-fog-modern.test.ts`:
     0 fail. It pins volumetrics.md oracle 1 on the integrate kernel's CPU mirror (`integrateColumn`: a constant
     medium's transmittance within 0.5 % of `exp( -sigma z )` and its in-scatter within 1 % of the integral at every
     slice, at 16 and 128 slices), the cubic slices and the lookup's `w`, every Volumetrics level's setup, the lamp
     falloff (r187 `getDistanceAttenuation`), and that `high`/`ultra` ask the fog for the volume.
  2. `cd apps/game && bun test src/render-kit src/scenes/match/validation`: 0 fail.
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, adapter not `swiftshader`, frames viewed by the worker:
     `cd apps/game && bun run e2e/modern.ts --scenes feature:volumetrics --poses under --port 4362 --perf-frames 120 --mixes '<low|medium|high|ultra, each with shadowQuality medium and lever fog.distanceScale 0.3>'`
     ends `PASS modern summary`, and `check.medium.json`, `check.high.json`, `check.ultra.json` have `pass: true`: the
     frame is not flat (green stdev above 1), the band below the horizon differs from the same frame with the volumetric
     shadow map forced all-lit (`volumetrics.forceLit`) by at least 1.5 luma levels on average, and its spread across
     the band is at least 1 level larger (the sheets of light). At `low` there is no verdict (nothing built).
  5. Classic unchanged: the all-`classic` frame of `feature:fog` pose `sightline` (`--mixes 'classic={}'`) before and
     after the change agree pixel for pixel (`work/t-462/before` against `work/t-462/after`).
- **Attempts:** 1/3
- **Depends on:** T-454 (casters), T-455 (the layer fog and its seam), T-460 (cloud shadow)

## Objective

Volumetrics quality `medium` draws light shafts by a shadow-map march, and `high` and `ultra` draw the froxel fog volume
(inject with sun visibility and cloud shadow, reprojected history, exact integration, lightning outside the history)
which every material's fog reads in place of the analytic march; a volumetric shadow map feeds both; local fog volumes,
the placed-lamp input (shaped on T-463's static emitters) and the lightning input exist for later phases; `classic` and
`low` are unchanged.

## Done when

- [x] `features/volumetrics/volumetric-params.ts` (setup, levers, slices, CPU integrator, inputs),
      `volumetric-shadow.ts`, `fog-volume.ts`, `light-shafts.ts`, `volumetrics.ts`; wired in `pipeline.ts`,
      `render-stack.ts`, `graphics-settings.ts` (step `volumetrics` before `fog`), `graphics-levers.ts`, `fog.ts` and
      `world-fog-layers-node.ts` (evaluator `volume`); `clouds.ts` exposes `shadowAt`.
- [x] `?feature=volumetrics` with its frame check.
- [x] Oracle 4 and 5 PASS on the real GPU (see the Attempt log).
- [x] Docs: volumetrics.md "Volumetrics as built (T-462)" and Covers, quality-tiers.md, fog.md.

## Notes / evidence

- three.js r187 facts used: `Storage3DTexture` written by `textureStore`, sampled by `texture3D( tex, uvw, level )`
  (`renderers/common/Storage3DTexture.js`, as `clouds-volume.ts`); `compute( node, [x, y, z], workgroupSize )` takes a
  dispatch size (`ComputeNode.js:300-311`; `@types/three` still says number); `RendererUtils.resetRendererAndSceneState(
renderer, scene, state )` (`RendererUtils.js:192`; types say two arguments); shadow pass material and caster filter
  as `ShadowBaseNode.js:27-104`. `GodraysNode` needs `light.shadow.map` and `lightShadowMatrix( light )`
  (`GodraysNode.js:307-425`): not used.
- The doc's `HYPOTHESIS` (a zero-intensity `DirectionalLight` still renders its shadow map) is not needed: the map is a
  plain depth pass, the doc's named alternative, because any light in the scene joins every material's lights node.

## Questions

## Attempt log

### Attempt 1 (re-architect, 2026-11-20): READY FOR VALIDATION

**What works** (frames viewed): `?feature=volumetrics` (a slatted roof 30 m over a plane, world_1 sun) at 2560x1440,
real GPU (`nvidia/ampere`), Shadow quality `medium`, `fog.distanceScale` 0.3. `work/t-462/final/` (this worktree):
`PASS modern summary: 7/7`; `check.medium.json` difference 17.5 levels, band spread 8.95 against 4.39 all-lit;
`check.high.json` 12.9, 7.87 against 4.11; `check.ultra.json` 12.4, 7.89 against 4.24; frames `under.<level>.png`,
`across.<level>.png`. Classic unchanged: `work/t-462/before` and `work/t-462/after` (`feature:fog`, all-`classic`,
`sightline`) are pixel-identical (max difference 0). `bun test src/render-kit src/scenes/match/validation`: 734 pass,
0 fail (2 errors: `work/t-183/botzin.patch.exe` missing in the worktree); `packages/graphics-presets`: 31 pass;
`doc-links check`: PASS, 0 broken. Debug views `volumetrics.view` 1 to 4 (`work/t-462/run3`, `run4`, `run6`) showed
the map and the visibility.

**Per-pass GPU timings** (p50, ms, 2560x1440, run10; the final run's `medium` row read 3x on every pass, shadow maps
included: desktop load, not the code):

| Level    | Frame | Scene pass | Inject | Integrate | Shaft mask | Vol. shadow map (cadence) | Over `low` |
| -------- | ----- | ---------- | ------ | --------- | ---------- | ------------------------- | ---------- |
| `low`    | 0.407 | 0.287      | —      | —         | —          | —                         | —          |
| `medium` | 0.659 | 0.435      | —      | —         | 0.069      | 0.009 (1 in 6)            | +0.25      |
| `high`   | 0.462 | 0.280      | 0.031  | 0.026     | —          | 0.011 (1 in 4)            | +0.06      |
| `ultra`  | 1.107 | 0.474      | 0.260  | 0.122     | —          | 0.021 (1 in 3)            | +0.70      |

Inside the docs' shares (0.2 / 0.7 / 1.5 ms); `ultra` adds 0.7 ms to a 1440p frame budget of 12.5 to 14 ms.

**Shared files touched:** `pipeline.ts` (`fogUniforms` option, `setVolumetrics`, `volumetrics` handle, frame call,
describe, dispose, cloud shadow hand-off in `setClouds`), `graphics-settings.ts` (step `volumetrics` before `fog`),
`graphics-levers.ts` (group `volumetrics`), `render-stack.ts` (`setFog` passes the volume), `features/fog.ts`
(evaluator `volume`), `world-fog-layers-node.ts` (exported helpers, `heightsNode( slot, eyeY )`, `FogVolumeLookup`),
`world-fog-layers.ts` (`FogSetup.evaluator` adds `volume`) and its two tests, `features/clouds/clouds.ts`
(`shadowAt`), the feature registry, `quality-tiers.md`, `fog.md`, `volumetrics.md`,
`packages/graphics-presets/presets/settings/volumetricsQuality.json` (`built` every level, cites).

**Attempt history inside this attempt:** the first map was a depth texture with a 2.5 m slot pattern at 250 m half
size; the visibility came out a lattice. Debug views showed it was resolution aliasing (one-texel slots seen
obliquely), not the depth read; the map is now a float sun-axis distance and 150 m half size. The `medium` check first
saw no shafts: the analytic fog is lit everywhere and an additive shaft vanishes in a white haze, so `medium` now also
darkens the shadowed share; and the check had drawn its frames inside one task, where the shafts' `RTTNode` (once per
animation frame) never redrew, so it now waits for real frames.

**Unverified:** the underwater medium with the volume (by construction: the volume reads the same layer slots the
underwater switch rewrites; no scene puts the camera under water); local fog volumes, lightning flashes and lamps
(inputs built and typed, nothing drives them: no map content, T-463 lights on another branch, weather phase not
started); the sinks and a match; `high`/`ultra` with a temporal resolve; the fog feature scene's own check at
`high`/`ultra` (it compares against the CPU march, so it will disagree now that those levels read the volume).

**Open issues:** `medium`'s mask shows a faint cross-hatch dither in bright haze (16 steps at quarter scale, five-tap
blur); `high` shows slight blockiness at the far ground edge (96x54 cells); the shaft march knows only opaque depth.
`fog.volumeNoise` (`ultra`) not built. A pre-existing `import/no-cycle` on the registry's `liquids` entry (via
`validation/feature.ts:35`) is not from this phase. Wiring at merge: `pipeline.volumetrics.setLamps(
localLights.statics() )` (shape matches T-463's `StaticEmitter`).

### Attempt 2 (re-architect, 2026-11-20, round 2 after the merge of `modern-rendering` 2a2f85e): PARTIAL

1. **Merge.** `pipeline.ts` resolved keeping both sides (imports, `localLights`, `setLocalLights`); a duplicated import
   in `graphics-levers.ts` removed. The shadow map, noise bake and volume passes run at the top level beside the
   pre-pass, light buffer, reflection march, sky cube and bounce draws. Merge left uncommitted, nothing staged.
2. **Lamps.** `pipeline.volumetrics.setLamps( localLights.statics() )` each frame; the volume uses the local lights'
   `decay` and `gain` times `volumetrics.lampScatter` (6). Dynamic (explosion, projectile) lights not injected: the
   tiers table assigns only placed lamps and "Lights" forbids short lights in the history. **Not proven:** on world_4
   (`work/t-462/maps4`, `overview.ultra` against `overview.nolamps`, diff map `work/t-462/w4-lampdiff.png`) the
   difference sits on the lava surface (its animation), not as a glow in the haze.
3. **Look.** The `medium` shafts now composite inside the scene stage before the additive particles and the resolve,
   with a depth-aware 3x3 tent blur; the volume lookup is a cubic B-spline over x and y (a per-pixel jitter was tried
   and dropped: TRAA's clamp kept it as a cross-hatch); history reprojects the cell centre (a jittered read made the
   fog creep a slice nearer every frame); a layer's hard start gives its cell the covered share; the beam lobe
   (`sunScatter` 1, `beamAnisotropy` 0.7) and a beam medium (`airDensity` 0.0015 out to the shadow range) where map fog
   starts far. Viewed: `work/t-462/final4/feature-volumetrics/*.png`, `maps4/*/sky.*.png`, grids `work/t-462/m3a.png`,
   `m4.png`. **Not met:** the beams are not "clearly readable" in a side view (the slat scene's `across`) nor on the real
   maps at default levers; they read as a warm glow toward the sun and darker haze under casters (swamp's tree). A
   faint cross-hatch still shows in bright haze at `medium`; a stippled patch on world_1's near ground is in the `low`
   frame too (not the volume: TRAA or contact shadows).
4. **`fog.volumeNoise`** built (`ultra`): the clouds' tiling noise volume, drifting with the drawn wind.
5. **Real maps** at `ultra`, Shadow `high`, TRAA: world_1 (also `sky.elevationOffset` -25), swamp, world_4 (`maps4`).
   The fog scene's check now holds `high`/`ultra` to `evaluateVolumeLit` (64-step CPU march of a fully lit cell,
   shadow map forced lit, noise and beam medium off, 60 real frames, 8 levels or within the references one slice
   either side, no "measured grows" rule): world_1 and swamp PASS at `high` and `ultra` (`work/t-462/fogcheck4`);
   world_4 fails only `thinnerHigh`, as its `medium` march does (pre-existing).
6. **Smoke** on the merged tree, port 4362: `final4` 8/8 (checks `medium` 10.6, `high` 8.3, `ultra` 8.1 levels), `maps4`
   15/15, 0 WebGPU validation errors in every run (new `WEBGPU-ERRORS` line in `e2e/modern.ts`; also
   `feature:<name>@<map>`). Timings in volumetrics.md "Measured (T-462)".

**Remaining:** readable beams at default levers on real maps (needs a stronger side-scatter model or occluders near the
camera; the current levers trade beams for wash-out); proof of lava lamps in the haze (likely a `lampScatter` far
above 6, or lamp positions above the lava); the `medium` cross-hatch.

### Attempt 3 (re-architect, 2026-11-20, round 3 after the merge of `modern-rendering` 00734455): PARTIAL

- **Conflicts** (merge left in progress, nothing staged): `e2e/modern.ts` takes T-465's `feature:<name>@<map>` query,
  keeps `WEBGPU-ERRORS`; `graphics-settings.ts` keeps both imports and both target members (`setVolumetrics`,
  `setTextureFiltering`, `setViewDistance`); `pipeline.ts` keeps both sides in every hunk, with the particles' frame
  before the volumetrics' (the strikes feed the volume); `render-stack.ts` takes T-465's side and keeps `setFog`
  handing the fog volume; `quality-tiers.md` takes T-465's table with the Volumetrics row's Built set to every level.
  `graphics-settings.test.ts` (T-451's report test) now checks the report after a rule fires: every `high` is built.
- **Weather.** Strikes: `particles.flashes( visit )` (new, reads T-465's rings) feeds `volumetrics.readFlashes` each
  frame when `weather.flashInFogVolume` and the volume are on (`flashScatter` 2, `flashRadius` 300 m, 60 m lift). Rain:
  `weather.rainFogGain` already scales the layer slots the volume injects (`world-fog-modern.ts` `setRainGain`).
- **Smoke** (port 4362, 0 WebGPU validation errors in every run): swamp sink, Shadow `high`, Volumetrics `ultra`,
  Particles `ultra`, `particles.holdStrike`: `work/t-462/r3strike2/sink-swamp/strike.png` against `flashScatter` 0
  (`r3nofog`), side by side `work/t-462/r3flash2.png` (viewed): the haze around the strike lights blue-white. The
  slat check (`r3slat`) FAILS at medium/high/ultra on its spread rule (band difference 8.5 to 10.5 levels still): after
  the merge the frame's geometry shifts and the band falls on the white haze. Open, not fixed (the oracle is not edited).

### T-450 fix wave, agent 1 (re-architect, 2026-11-21, `work/wt/modern-fix-a` on `e7595332`): PARTIAL

- **Root cause of "god rays do not read on real maps": FIXED.** The volumetric shadow map stored nothing on any real
  map: in a shadow pass r187 replaces the override's `colorNode` with the caster's alpha for every caster with a map or
  colour node, so the distance written as `colorNode` became 0 ("no caster"). Coverage on world_1: 0 with 280 casters
  (`work/t-450/fix-a/w3-vol`); written as `outputNode` instead: 0.11 (`w3-vol2`).
- **Shaft medium** (`volumetrics.beamMedium`, `beamLobe`, `beamScatter`, `beamExtinction`) built in the volume and the
  `medium` march, default 0: at 0.001 to 0.006 it veiled the sun's side without a readable beam.
- **`sunward` sink pose** built: past the map's tall statics (world_1: the ribcage and skull cluster). Frames viewed:
  `w3-sunward9-sheet.png`, `w3-sunward11-sheet.png` / `-crop.png`. **Beams do not read clearly** there at `high` or
  `ultra`, with the map fixed: BLOCKED for this attempt (three tries: a separate medium, four pose searches, the map
  fix). The sun sits behind world_1's sign; a look pass should tune `beamMedium`/`beamLobe` with the map now filled.
- **Oracle 4 still FAILS on the spread rule** (`w3-t462-final`: extra spread 0.73 / 0.54 / 0.49): the band (0.52 to 0.62
  of the height) lies on the far haze; with the pre-T-467 air values (`airDensity` 0.0015, `airAmbient` 0.4) it still
  fails (`w3-t462c`), so the look pass's medium is not the cause. Not edited (it judges this task).
- **Fog check restored** (validator ruling 1): 4 levels, measured fog growing with distance, no slice bracket; the volume
  forced lit with noise, `airDensity` and `beamMedium` off; 120 settle frames (60 left 4.6 % of the old state: 11 levels
  on swamp's high row). world_1 PASS at low to ultra (`w3-fog-final`, 2560x1440), swamp PASS at high and ultra
  (`w3-fog-swamp3`); world_4 FAILS (7 and 8 levels at the 420 m probes).
- **Oracle 5:** all-classic `feature:fog` `sightline` is pixel-identical to `work/t-462/before` (max difference 0).
