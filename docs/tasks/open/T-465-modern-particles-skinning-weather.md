# T-465: Modern particles, GPU skinning, texture filtering, view distance, weather (T-450 wave C)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/texture-filter-params.test.ts src/render-kit/stack/view-distance.test.ts src/render-kit/stack/features/particles`
     and `cd packages/graphics-presets && bun test`: 0 fail. They pin: classic and unknown parameters change no
     texture, each level's anisotropy capped by the device, only mipmapped linear sampled images are world textures; the
     view scale clamped to the slider and the haze's start and end moving together; each Particle quality level's setup
     from the tiers table, soft particles and splashes deriving the pre-pass and `low` not; the spark pool in whole
     workgroups; the Modern rain keeping the map's rule; the flash envelope's rise, fall and cap.
  2. `cd apps/game && bun test src/render-kit src/scenes/match/world.test.ts src/scenes/match/validation src/renderer`:
     0 fail apart from `loaded-world.test.ts` when `agent-browser` is not on `PATH` and the `work/t-183/botzin.patch.exe`
     reads missing from a worktree (environment, not failures).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, adapter not `swiftshader`, frames viewed by the worker:
     `cd apps/game && bun run e2e/modern.ts --scenes feature:particles@iceland --poses emitters,horizon,rain --size 2560x1440 --port 4365 --perf-frames 240 --no-triggers --mixes 'classic={}|low={"particleQuality":"low","textureFiltering":"low","viewDistance":"low"}|medium={...medium}|high={...high}|ultra={...ultra}'`
     ends `PASS modern summary: 5/5`, and in the frames: at `classic` the original's drops and no Modern part; `low` the
     composite streaks and no drops; `medium` up the streaks, from `high` flat splash rings on the ground and none on the
     wall, sparks over the fire from `medium`; the checker's far rows sharper at `ultra` than at `classic`.
  5. All-classic unchanged: the all-classic sink frames (`sink:swamp`, `sink:world_1`, every pose) score at least 95 %
     against the wave's batch Classic frames (`work/wt/modern/work/t-450/batch/classic/`) with `frame-compare`, and the
     differences are animated content only (water, clouds, projectiles, signs).
- **Attempts:** 1/3
- **Depends on:** T-453 (pre-pass), T-455 (fog marks), T-461 (`pipeline.liquids.stamp`)

## Objective

Every level of Texture filtering, View distance and Particle quality reaches the frame, with each map's own weather
drawn at the Particle quality level, and `classic` the original's frame.

## Done when

- [x] Texture filtering: `features/texture-filter-params.ts`, `features/texture-filtering.ts`, pipeline
      `setTextureFiltering`, the `textureFiltering` step.
- [x] View distance: `view-distance.ts`, `render-stack.ts` `setViewDistance` and `scaleWithView`, the sink's fog levers
      on top, the `viewDistance` step.
- [x] Particle quality: `features/particles/` (params, mark, feature, embers, rain, flash events), the precipitation's
      Modern streak mode, the match's and the feature scene's `RainHost`, the `particles` step and lever group.
- [x] Weather: iceland's rain (composite, streaks, splashes, ripple stamps), the storm maps' flash lift.
- [x] GPU skinning: checked, documented (nothing on the CPU to move; velocity by r187 code reading).
- [x] `?feature=particles`, `feature:<name>@<map>` in `e2e/modern.ts`, timings below.
- [x] Docs: `quality-tiers.md` ("Texture filtering and view distance as built"), `time-of-day-weather.md` ("Particles
      and weather as built", Covers), `specs/game/scenes/validation.md`, the three level files.
- [ ] Validator verdict.

## Notes / evidence

Per-level GPU timings, `?feature=particles&map=iceland`, the three settings of the mix at the level named, 240 frames at
2560x1440, real GPU (nvidia ampere), final run `work/t-465/final/feature-particles-iceland/perf.<level>.json` (the
earlier `smoke3` run read 0.51, 1.21, 0.77, 0.74, 1.15 ms: the host is shared, so treat a 0.3 ms swing as noise):

| Level   | Frame mean (ms) | p50   | p95   | Scene pass | Pre-pass | Compute |
| ------- | --------------- | ----- | ----- | ---------- | -------- | ------- |
| classic | 0.460           | 0.480 | 0.593 | 0.388      | —        | 0.006   |
| low     | 1.267           | 1.487 | 1.682 | 1.102      | —        | —       |
| medium  | 0.477           | 0.523 | 0.541 | 0.386      | 0.016    | 0.013   |
| high    | 0.533           | 0.587 | 0.604 | 0.441      | 0.016    | 0.015   |
| ultra   | 0.720           | 0.763 | 0.776 | 0.615      | 0.017    | 0.018   |

The composite (`low`) costs about 0.66 ms over Classic in this scene: three full-screen alpha-blended sheets with MSAA 4,
far above the page's 0.02 ms estimate; `ultra` keeps only the far sheet. The thunderstorm sink at all-ultra of the three
settings: GPU 0.85 ms mean (`work/t-465/storm/sink-swamp/perf.json`), 24 additive layers, 24,576 sparks.

## Questions

- 2026-11-20, for the orchestrator: at the merge with `modern-rendering` (`2a2f85e`, T-463): (1) the sparks
  (`embers.ts`) should join bloom through T-463's `markEmittedColour`; an `mrtNode` of their own met a pass without the
  attachment and three emitted an empty fragment output (a WGSL error that dropped the frame), so it was removed;
  (2) `weather.flashLights` can feed `pipeline.localLights`; (3) the feature scene's layers could pass `emits: true`
  for the fire.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

READY FOR VALIDATION, scope items 1 to 6 built with the gaps listed. Branch `modern/particles`, worktree
`work/wt/modern-particles`, nothing committed.

- **Built.** Texture filtering at every level (trilinear plus anisotropy 1/4/8/16 capped by the device, a sweep every
  60 frames for new materials, Classic restored); View distance at every value (far plane, haze start and end, sky
  group scaled about the camera); Particle quality: lit inverse-alpha layers, soft particles from `medium`, sparks over
  additive layers (compute pool), iceland's rain as composite, Modern streaks of the map's rule, splashes on the pre-pass
  depth (upward faces only), ripple stamps; the flash lift from Classic strikes; GPU skinning checked and documented.
- **Frames viewed:** `work/t-465/smoke3/feature-particles-iceland/rain.low.png` (composite streaks, no drops),
  `rain.high.png` (streaks, flat splash rings on the ground, none on the wall, sparks over the fire),
  `work/t-465/smoke2/feature-particles-iceland/emitters.classic.png` against `emitters.ultra.png` (the far checker
  rows sharp at ultra, grey mush at classic), `work/t-465/storm/sink-swamp/strike.png` (the bolt at all-ultra).
- **Classic proof:** `work/t-465/classic/sink-{swamp,world_1}/*.png` against `work/wt/modern/work/t-450/batch/classic/`:
  every pose 95.1 to 100 % at the default tolerance; the diff of `sink-swamp/sky` (96.9 %,
  `work/t-465/classic/sink-swamp/sky.side.png`) is cloud drift, the projectile's place and the sign's turn. The batch
  frames are from an earlier `modern-rendering` tree and animated content differs, so this is a 95 % check, not an
  identical-pixel one.
- **Unverified:** the flash lift on a frame (the strike frame's timing misses the 0.3 s envelope, and under the baked
  model the terrain does not read the ambient light); velocity on a moving bot; ripple stamps on a water frame (iceland
  has no ripple field at Liquid quality `classic`); the streak length against the reference look; allocation (the
  sweeps allocate a `Set` and closures every 60 frames while a Modern level is on).
- **Not built:** mip bias (no WebGPU sampler bias), puddles, wet ground, the rain's fog gain, the flash map, flash
  lights, the flash in the fog volume, "Reduce flashing", bloom for the sparks (T-463's path at the merge).
- **Open bugs:** the composite (`low`) costs about 0.7 ms at 1440p, more than every streak level; splashes sample the
  screen uniformly, so the ground near the camera gets far more rings per square metre than the distance (visible at
  `ultra`, `work/t-465/final/feature-particles-iceland/horizon.ultra.png`); a stratified or world-space placement would
  fix it. `loaded-world.test.ts` fails here for want of a page (agent-browser timed out waiting for a first frame), not
  from this change (unverified). The `import/no-cycle` lint error on `validation/feature.ts` and `registry.ts` comes from
  T-461's `liquids.ts` importing `../feature.ts`, not from this phase.
- **Shared files touched:** `pipeline.ts`, `graphics-settings.ts`, `graphics-levers.ts`, `render-stack.ts`,
  `sky-look.ts`, the feature registry, `quality-tiers.md`, `packages/graphics-presets` (`rules.ts` derive term,
  `particleQuality.json`, `textureFiltering.json`, `viewDistance.json`, two tests), `e2e/modern.ts`, Classic code
  (`particle-layer.ts` mark, `precipitation.ts` optional Modern mode, `lightning.ts` strike note, `world.ts` rain host).

### Attempt 2 (re-architect, 2026-11-20): round 2 on the merge with `modern-rendering` (`2a2f85e`)

READY FOR VALIDATION with one integration defect outside this phase (below). The merge is left in progress, nothing
staged or committed.

- **Conflicts, kept both sides:** `particle-layer.ts` (both imports: T-465's mark and T-463's emits); `graphics-levers.ts`
  (both imports; the `particles` binding and T-463's `localLights` and `emissive` bindings, one unbind list);
  `graphics-settings.ts` (both imports and target members); `pipeline.ts` (both imports, one `createModernOutput`;
  T-463's `localLights` member and `setLocalLights`; the pre-pass stays drawn once at the top level); `world.ts` (both
  imports); `world.test.ts` (both fakes).
- **Merge wiring:** sparks reach bloom through T-463's `markEmittedColour`, and the feature scene's fire `emits`;
  strikes go into T-463's local-light sink as `lightning` lights (its two reserved slots); rain ripples and the match's
  water splashes (`effects/splash.ts` -> `features/liquids/ripple-events.ts` -> `liquids.stamp`, drained before the
  liquids' compute).
- **Look fixes:** a Modern streak is at most about one pixel wide (`0.6 x distance x pixelAngle`) and fades nearer
  than 3 m; splash slots are kept by ground footprint (`(d/40)^2 / max(cos, 0.15)`), so rings are even per square metre;
  `low` is now a cheaper streak variant (3,000 drops): the composite survives as Ultra's far sheet and the compute
  fallback.
- **Built:** the flash map (128/256/512 compute, ground and cloud-deck light in the weather stage), wet ground (medium
  up) and puddles (high, ultra) in a screen stage over the pre-pass, the rain's fog gain (`setRainGain` on the Modern
  fog), `reduceFlashing` (one 0.4 s pulse, lift capped at 0.08), `holdStrike`. Mip bias: decided and recorded, nothing
  replaces it (`quality-tiers.md`).
- **Frames viewed:** `work/t-465/r2-final/feature-particles-iceland/rain.high.png` and `r2-puddles/.../rain.high.png`
  (thin streaks, sparse even rings); `r2-pdebug/.../rain.full.png` (puddles at coverage 1: dark wet bed, sky at the
  grazing distance); `r2-flash/sink-swamp/overview.{noflash,flash}.png` (held strike: overview luma 158.6 -> 181.0, sky
  120.9 -> 146.1; `reduced` 157.1/128.2) and `r2-done-sinks/sink-swamp/overview.flash.png` (107.2 -> 120.4).
- **Timings** (`r2-done/feature-particles-iceland/perf.<level>.json`, 2560x1440, the three settings at the level):
  classic 0.454, low 0.430, medium 0.517, high 0.616, ultra 0.672 ms frame mean; the weather stage is the `Render
  Pipeline` row's growth (0.063 -> 0.18 ms at high and ultra).
- **Console:** 0 `[error]` lines over low to ultra with a held strike on `?feature=particles&map=iceland` and the swamp
  sink (agent-browser session, real GPU).
- **Integration defect, not this phase:** every setting at `ultra` draws a black frame on both sinks, on this tree and
  on the integration tree `work/wt/modern` at `2a2f85e` alone (`work/t-465/r2-base-ultra.log`: `sky luma 2.3`). A
  bisect on the iceland sink: no single setting does it; the eight quality settings together do; without Anti-aliasing
  `ultra` (TRAA) the frame is very dark (luma 19) instead of black. The highest frames above (`r2-done-sinks`) use Particle,
  Shadow, Clouds, Liquid, GI, AO and Reflection quality, Texture filtering and View distance at `ultra`; Volumetrics,
  Anti-aliasing and the output and lens settings stay `classic`.
- **Unverified:** puddles at the default coverage read faintly on the checker (visible at coverage 1); the flash map's
  cloud-deck light (no cloud deck in the captured poses); the flash lights alone (they share the frame with the lift
  and the map); velocity on a moving bot; allocation.
