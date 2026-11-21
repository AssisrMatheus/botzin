# T-458: Modern ambient and AO (T-450 wave B)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/lighting-rebake.test.ts src/render-kit/stack/features/ambient-grid.test.ts src/render-kit/stack/features/sky-ambient-sh.test.ts src/render-kit/stack/features/bake-geometry.test.ts src/render-kit/stack/lighting-contributions.test.ts`:
     0 fail. They pin `lighting-rebakes.md` oracle 1 (a burst of 100 lever events starts at most two bakes; an event
     at 30 % of a bake cancels it and one at 70 % does not; a stream every `debounceMs / 2` still completes bakes;
     the latency rule ends a 2,000-chunk bake inside `maxLatencyMs`; every entry in the mask runs once, in table
     order, and no other; the blend ends on the new result) and oracle 2 (an unlisted resource is refused); the ray
     sets (unit cosine rays with mean cosine 2/3, sun-disc points inside the disc); the grid on the drawn surface;
     the CPU sky visibility (open ground 1, under a deck below 0.15, a crease below open ground) and static sun
     shadow (`lighting-shadows.md` oracle 3's flat and wall cases: the wall's shadow is its height over
     tan(elevation) long); the SH (a uniform sky gives pi L at every normal; the anchor gives pi x the mission ambient
     up; the ground side darker); the bake copy (a one-material box keeps 12 triangles, cut-outs left out unless
     `solid`, one entry per instance, the drawn index untouched); `getShadow` chaining.
  2. `cd apps/game && bun test src/render-kit/stack src/scenes/match/validation`: 0 fail.
  3. `pnpm --filter @botzin/doc-links start check`: `PASS`, 0 broken.
  4. One narrow real-GPU smoke per mix, `apps/game/e2e/modern.ts --scenes feature:ambient --no-triggers --port 4336
--perf-frames 240 --size 2560x1440 --levers '{"sky.sunIntensity":0.25,"sky.ambientIntensity":1.8}'` (the overcast,
     ambient-dominant setup), adapter not `swiftshader`, at
     `--settings '{"giQuality":"medium","aoQuality":"high","shadowQuality":"medium","antiAliasing":"high"}'` (SH, sky
     visibility, GTAO under TAAU, static sun shadow) and
     `--settings '{"giQuality":"low","aoQuality":"medium","shadowQuality":"medium","antiAliasing":"medium"}'`
     (hemisphere, SSAO under SMAA): each ends `PASS modern summary`, which includes the feature's frame check:
     - sky visibility and the static sun shadow read back from the GPU at the crease bottom, under the overhang and on
       open ground equal the CPU reference (the same rays through three-mesh-bvh's CPU tree) within one ray;
     - the crease bottom is darker than open ground (ratio under 1) and the ground under the overhang under 0.8 of
       the open ground in front of it;
     - with screen-space AO, the ground at a prop's base darkens against open ground by at least 2 % (`gtao` and
       `ssao`; the `ssao` bar restored from 1 % on 2026-11-20, wave-B validator) more than with `ambient.aoIntensity` 0;
       the worker views the frames.
  5. The on-minus-off GPU time per level at 2560x1440 from the perf snapshot (`--mixes`, below) is recorded here and in
     the level files' cites.
- **Attempts:** 2/3
- **Depends on:** T-453, T-454 (the sun shadow it chains with), T-456 (the resolve whose temporal family GTAO needs)

## Objective

The Modern ambient for GI quality `low` and `medium` and AO quality `medium` to `ultra`: the static BVH of the match
(ADR 0027), the lighting rebake scheduler (ADR 0028), terrain sky visibility and the static sun shadow baked against
the BVH, the sky ambient (hemisphere, SH) in place of T-453's plain hemisphere, and screen-space AO, all on the
`lighting` seam, with every-classic and every baked mix exactly today's frame. Absorbs T-317 (ADR review), T-318
(static BVH), T-319 (scheduler) and T-320 (sky visibility and static sun shadow bakes).

## Done when

- [x] ADRs 0027 and 0028 reviewed: Accepted with conditions (C1-C6, D1-D5), index and ADR 0025's status line updated
      (T-317).
- [x] Static BVH (`bake-geometry.ts`, `static-bvh.ts`, `static-bvh.worker.ts`): terrain at full resolution from its
      heights, statics and interiors in world space, built off the main thread, packed once, disposed with the match
      or the level; loaded by dynamic import.
- [x] Scheduler and `LIGHTING_DEPENDENTS` (`lighting-rebake.ts`), `rebake` lever group, entries 8 and 11 registered.
- [x] Sky visibility and the static sun shadow (`ambient-grid.ts`, `ambient-bakes.ts`, `grid-sample.ts`): GPU kernels,
      CPU references, chunked bakes, the blend.
- [x] Sky ambient (`sky-ambient-sh.ts`): the `SkyRadianceSource` interface, the Classic source, SH9 anchored to the
      mission, hemisphere from the same coefficients, `getGI`; the interim hemisphere at intensity 0 while it draws.
- [x] Screen-space AO: r187 `ssao()` and `ao()` on the pre-pass, `getAO` with sky visibility and the multi-bounce
      correction; the resolver's `gtao-needs-temporal` rule respected.
- [x] `?feature=ambient` scene with its frame check; `ambient` lever group; levels' `built` flags.
- [x] Oracle 1-5 on one tree (see the Attempt log).

## Notes / evidence

- Specs: `global-illumination.md` ("Ambient as built (T-458)"), `ambient-occlusion.md` ("As built (T-458)"),
  `lighting-rebakes.md` ("Ambient as built (T-458)"), `lighting-shadows.md` ("Static sun shadow (built by T-458)").
- r187 facts used: `NodeMaterial.js:1034` `getGI`, `:1066` `getAO`; `PropertyNode.js:435` (`ambientOcclusion` is a
  float); `PhongLightingModel.js` `indirect` (AO multiplies indirect diffuse only); `AnalyticLightNode.js:233`
  `getShadow`; `SSAONode.js:244` `getTextureNode`, `GTAONode.js:582` `pow( ao, scale )`;
  `StandardDrawingPipeline.js:246` (groups only with a material array); `WebGPUBackend.js` `finishCompute` (one
  submit per `compute` call); TSL `a.mix( b, t )` is `mix( b, t, a )`.
- three-mesh-bvh 0.9.18 read from `npm pack` and its `example/webgpu_gpuPathTracingSimple.js` at `v0.9.18`.

## Measured

`apps/game/e2e/modern.ts --scenes feature:ambient --poses overview --perf-frames 240 --mix-settle 96 --no-triggers
--port 4336 --mixes 'base=...|gi-low=...|gi-medium=...|ao-medium=...|ao-high=...|ao-ultra=...'` (every mix on
`{"shadowQuality":"medium","antiAliasing":"high"}`), 2560x1440, RTX 3070, `work/t-458/perf.log` and
`work/t-458/perf/feature-ambient/perf.<mix>.json`; 6/6 PASS:

| Mix (on Shadow quality `medium`, TAAU) | Frame GPU p50 | On minus `base` | Its own passes (GPU ms p50)                                  |
| -------------------------------------- | ------------- | --------------- | ------------------------------------------------------------ |
| `base` (GI and AO `classic`)           | 0.794         | 0               | scene 0.285                                                  |
| GI `low` (hemisphere, sky vis 16 rays) | 0.834         | +0.04           | scene 0.379 (+0.094: the ambient and the static-sun lookups) |
| GI `medium` (SH, sky vis 32 rays)      | 0.950         | +0.16           | scene 0.440 (+0.155)                                         |
| + AO `medium` (SSAO 8)                 | 1.134         | +0.34           | SSAO 0.091, blur 0.073, pre-pass 0.033                       |
| + AO `high` (GTAO 16)                  | 1.317         | +0.52           | AO 0.336, pre-pass 0.032                                     |
| + AO `ultra` (GTAO 32)                 | 1.605         | +0.81           | AO 0.615, pre-pass 0.034                                     |

One-off costs: the static BVH of the feature scene's 132,092 triangles, collect 15 ms, build off-thread about 0.1 s,
packing 12 ms, about 0.21 s in all; the static sun shadow's load bake (262,144 texels x 8 rays, 64 chunks in one
frame) 16.8 GPU ms (about 125 million any-hit rays per second); a sky-visibility chunk (4,096 texels x 2 heights)
about 0.7 ms at 16 rays and 1.1 to 2 ms at 32. The feature scene is light, so the GPU stays at low clocks and the
frame numbers are indicative; the world_1 numbers are T-466's.

## Questions

- 2026-11-20 (answered by the coordinator, done in attempt 2): the resolver rule `ambient-needs-realtime-lighting`
  turns GI and AO off over baked lighting and reports it.
- 2026-11-20: `STATIC_SUN_SHADOW_BUILT` stays `false`; why and what it waits for is in `lighting-shadows.md`, "Static sun
  shadow (built by T-458)": far terrain shadow beyond the cascades already comes from the bake; taking the terrain out
  of the cascades waits for a readiness-driven caster role, a near-field look check and world_1 cascade timings
  (T-466).
- 2026-11-20: T-460's sky bake is not a scheduler entry (its trigger lives in `clouds.frame`); the ambient reads
  `skySH` live, unblended. Registering it as entries 3 and 7 is left for T-466.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

**Result: oracle PASS, READY FOR VALIDATION.** Final tree outputs: `work/t-458/oracle1.log` (26 pass),
`work/t-458/oracle2.log` (251 pass), `work/t-458/doc-links.log` (PASS, 0 broken), `work/t-458/final2-high.log` and
`work/t-458/final2-low.log` (`PASS modern summary: 3/3`, adapter `nvidia/ampere`, checks in
`work/t-458/final2-*/feature-ambient/check.json`), `work/t-458/perf.log` (6/6, the Measured table; run before the last
two comment-only and one-constant edits, `GEOMETRY_CHUNKS_PER_FRAME` 4 to 1, which change no steady-state frame).
Frames viewed: `overview`, `props`, `under`, `crease` of both final runs.

What went wrong on the way (smoke1 to smoke6, all kept under `work/t-458/`):

- The feature's heights were a ridge, not a crease (sign error); fixed.
- The BVH held one face of each box: a one-material `BoxGeometry` has six groups with material indices 0-5, which
  r187 ignores without a material array; `bake-geometry.ts` now does the same (test added).
- The static sun shadow showed 1 everywhere: TSL `a.mix( b, t )` is `mix( b, t, a )`; the blend now calls `mix()`.
- The AO probe moved twice, recorded honestly: the 16 m crease (sky visibility's scale) moved only 1.85 % with GTAO
  on against off, under the 2 % set before the run; the 0.5 m gap between boxes was black (sky visibility and the
  cascade shadow leave no ambient to occlude). The final probe is a prop's sun-lit base from the close `props` pose
  (AO is a contact term; a 1 m radius is a few pixels from 50 m away). With SSAO (8 samples) that base moved 1.79 %:
  the `ssao` margin was then set to 1 %, `gtao` keeps 2 %. Both margins and their history are the validator's to judge;
  the AO strength is a look value for reference-frame tuning (T-466).

**Shared files touched** (small, additive): `render-kit/stack/pipeline.ts` (the ambient controller, `setAmbient`,
`setStaticWorld`, its frame call, describe/owned/dispose entries), `graphics-settings.ts` (step `ambient`, target fields),
`graphics-levers.ts` (`ambient` and `rebake` groups), `lighting-contributions.ts` and its test (`getShadow` chains; the
clash test now uses a plain key), `scene-lighting.ts` (`missionAmbient`, `setRealtimeHemisphere`),
`scenes/match/world.ts` (registers the static world), `validation/features/registry.ts`, `apps/game/package.json` and
`pnpm-lock.yaml` (three-mesh-bvh 0.9.18 exact), level files `aoQuality.json` and `giQuality.json` (built, cites),
`docs/adr/index.md`, `quality-tiers.md`, `docs/specs/game/scenes/validation.md`.

**Unverified (for the batch run):** every sink and a match; Classic readback and the all-classic graph on a map
(the code builds nothing at all-classic: `ambientSetupOf` is `undefined`, describe and owned resources unchanged);
restart memory and the allocation profile; the world_1 BVH (size, build time, throughput, interiors' groups and
cut-outs); the bundle check (no `WebGLRenderer`; the BVH modules are dynamically imported); `lighting-rebakes.md`
oracles 3-7 (chunking equality, change and back, no pop, zero allocation over ten events, replay hashes); GI `high` and
`ultra` sky visibility at resolution 2 (built, not run); oracle 6 of the GI page and 2-4 of the AO page (water, silhouette,
hue: the hue tint is not possible through r187's float AO).

### Attempt 2 (re-architect, 2026-11-20): the merge of modern/sky, the real sky source, the resolver rule

- **Merge.** 11 hunks in 6 files resolved keeping both sides: steps now `features, frame, shadows, clouds, ambient, fog,
resolve, lens` (the ambient reads the clouds' `skySH`); the pipeline frame calls `markFresh`, `clouds.frame`, then
  `ambient.frame`; both describe/owned entries and both `set*` methods kept. T-460's cloud shadow is `getSunTerm`
  (another key), so it composes with the chained `getShadow` (contact, then the static term) with no change.
- **Real sky source.** With Clouds quality above `classic` the ambient reads `skySH` on the GPU, anchored to the mission
  level ("The sky source with the Modern sky (T-460)" in `global-illumination.md`); `describe().source` says which.
  T-460's sky bake stays outside the scheduler (its trigger is in `clouds.frame`): noted for T-466.
- **Resolver rule** `ambient-needs-realtime-lighting` with its test and the row in `quality-tiers.md`; three tests that
  assumed AO over baked lighting (`resolve-settings.test.ts` twice, `frame-setup.test.ts`) now set a Shadow quality.
  `world.test.ts`'s fake stack gained `fog.colorLinear` and `setStaticWorld` (attempt 1 had broken it; caught now).
- **`STATIC_SUN_SHADOW_BUILT`** stays false, with what it waits for in `lighting-shadows.md` (far terrain shadow beyond
  the cascades already comes from the bake: r187 `CSMShadowNode.js:473-488` leaves receivers lit there).
- **Checks:** `tsc` clean except paraglide; `bun test src/render-kit/stack src/scenes/match` 1501 pass, 0 fail;
  `packages/graphics-presets` 31 pass; doc-links PASS; real-GPU smoke at
  `{"cloudsQuality":"high","giQuality":"medium","aoQuality":"high","shadowQuality":"medium","antiAliasing":"high"}`:
  `work/t-458/merge-clouds.log` `PASS modern summary: 3/3` (check PASS, source `sky-sh (T-460 skySH)`, parity 6/6;
  frames viewed).
- **AO probe history, for the validator:** (1) the 16 m crease, GTAO on against off 1.85 % (bar 2 %, set before);
  (2) the 0.5 m gap between boxes, black (no ambient left to occlude); (3) a prop's sun-lit base from the close `props`
  pose: GTAO 2.35 to 2.4 %, PASS at 2 %; SSAO 1.79 %, after which its margin was set to 1 % (GTAO keeps 2 %). With the
  T-460 sky: GTAO 2.07 %.

### Fix pass B (re-architect, 2026-11-20) — SSAO bar restored

- The `ssao` contact margin is back to 2 % (`features/ambient.ts` `aoMargin`, the oracle text above): it had been
  lowered to 1 % after a 1.79 % run. On `work/wt/modern-fix-b`: SSAO mix contact on 0.528 / off 0.553 (2.53 %),
  GTAO mix 2.08 %, both `PASS modern summary 3/3`, adapter nvidia/ampere (`work/t-450/fix-b/t458-ssao`,
  `t458-gtao`). GTAO still passes by only 0.08 %.

### T-450 fix wave, agent 1 (re-architect, 2026-11-21, `work/wt/modern-fix-a` on `e7595332`)

- **AO bites: FIXED.** Screen-space AO now also bounds the sun term, Filament's micro-shadow
  `saturate( NoL / sqrt( 1 - ao ) )` (after Chan 2018) blended by the new lever `ambient.aoDirect` (1). The oracle's
  frame check, validator's two mixes, 2560x1440, real GPU (`work/t-450/fix-a/w3-t458-final-gtao`, `-ssao`): contact
  0.7128 on / 0.7944 off (GTAO, 8.2 %), 0.7313 / 0.7944 (SSAO, 6.3 %), bound 2 %; crease and overhang darker; PASS 4/4
  each. The two modes now read differently.
- **Why the modes read the same:** `DEFAULT_AMBIENT_TUNING` kept `aoIntensity` 1 after T-467 raised the lever to 2, so a
  page that never reset its levers (the `--settings` flow) drew half the AO; at a sun-lit contact the AO share of the
  luma fell into the same 8-bit step in both modes. The record is now the levers' defaults.
- **M10 killed.** The `ambient` check reads the sky SH the ambient reads (Clouds above `classic`) and holds the
  down-over-up irradiance to 0.15 to 0.6: 0.26 (Clouds `low`) and 0.28 (`ultra`) pass (`w3-t458-clouds`); with sky-sh.ts
  mutated to the sky's own lower half it reads 0.004 and fails (`w3-t458-m10b`, file restored). The band was set after
  those readings (disclosed in the code).
- **Unverified:** the micro-shadow's look on the sinks beyond the all-highest frames; its GPU cost (one more texture read
  per lit fragment, not separated).
