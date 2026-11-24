# T-454: Modern sun shadows (T-450 wave A)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/sun-shadows.test.ts src/render-kit/stack/features/sun-shadow-params.test.ts src/scenes/match/validation/features/shadows-layout.test.ts e2e/modern-frames.test.ts`:
     0 fail. They pin what each Shadow quality level asks of the sun's shadow (cascades, map size, distance, fade,
     filter, contact scale; none at `classic` or with a baked model), which changes rebuild, the per-cascade values
     (texel, radius keeping the softness in metres, normal and depth bias, depth range), that all-classic leaves the
     pipeline description, resources, sun and renderer untouched, that each level puts a `CSMShadowNode` on the sun with
     its values, turns the shadow map and the registered casters on and (high, ultra) adds the `contact-shadows`
     lighting contribution, that low -> ultra -> classic three times replaces the cascades (the sun's `dispose` event
     each time) and restores the Classic state, that a distance change is live, that contact shadows without a pre-pass
     are refused with nothing changed, the `shadows` lever group, the scene's predicted shadow and probes, and the
     harness's probe luma.
  2. `cd apps/game && bun test src/render-kit src/scenes/match/world.test.ts src/scenes/match/validation`: 0 fail
     except the two known failures that are not this task's (`src/debug/dev-inspector.test.ts` from T-452, and
     `water-liquid.test.ts` reading `work/t-183/botzin.patch.exe`, absent from a worktree).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, `apps/game/e2e/modern.ts --scenes feature:shadows --levers '{"sky.elevationOffset":-10}' --perf-frames 240 --no-triggers --port 4331`
     at 2560x1440, adapter not `swiftshader`, once per level (`--settings classic` and
     `'{"shadowQuality":"<level>"}'` for low, medium, high, ultra), each ending `PASS modern summary`:
     - `PROBE feature-shadows/near`: ratio inside/outside 1.000 +- 0.02 at `classic` (no shadow) and at most 0.90 at
       every other level (the column's shadow lands where the live sun predicts); `overview` at most 0.90 for medium,
       high and ultra (`low` ends at 40 m, beyond the overview's probe, so its ratio there is 1);
     - the worker views `near`, `overview` and `contact` per level: the column, the bot, the mound (terrain
       self-shadow) and the checker screen (holes lit: alpha test in the shadow pass) cast; no acne or grain on the
       ground;
     - on-minus-off GPU ms per level from `perf.json` (the level's frame mean minus `classic`'s, and its shadow-map
       and contact rows) recorded below and in `shadowQuality.json`'s cites.
- **Attempts:** 3/3
- **Depends on:** T-453

## Objective

The sun casts real-time shadows at every Shadow quality level above `classic`: cascaded shadow maps for every caster
kind, the level's filter, biases and softness as levers, contact shadows on `high` and `ultra` through the `lighting`
seam, all following the `sky` levers' sun; `classic` stays today's frame and graph.

## Done when

- [x] Cascades (r187 `CSMShadowNode`, subclassed) with per-cascade bias, normal offset, radius and depth range in metres;
      refit on projection change; a replaced level detached from the sun's light node and disposed after a frame
      (`features/sun-shadows.ts`, `features/sun-shadow-params.ts`).
- [x] Filters `pcf` (r187), `pcf-wide` (9-tap weighted), `pcss` (blocker search + penumbra-sized PCF).
- [x] Contact shadows (`features/contact-shadows.ts`) on the `lighting` seam's `getShadow`, sun only, faded with
      distance.
- [x] The pipeline's `setShadows`, applied by the graphics controller after the frame; `shadows` lever group.
- [x] Casters: interiors, scene objects and foliage registered (`scenes/match/world.ts`); terrain, statics, bots,
      items, projectiles already were. Static sun shadow hook (`STATIC_SUN_SHADOW_BUILT`, `terrainCastsInCascades`)
      left for T-458; local lights left for T-463.
- [x] Feature scene `?feature=shadows`; harness probes and `--port`.
- [x] Docs: `lighting-shadows.md` "Sun shadows as built" with `Covers`, r187 corrections; `quality-tiers.md`;
      `specs/game/scenes/validation.md`; `architecture/levers.md`; `shadowQuality.json` built levels and cites.
- [ ] Validator verdict.

## Notes / evidence

Run outputs under `work/t-454/` (worktree `work/wt/modern-shadows`): `<level>.log`, `<level>/feature-shadows/*.png`,
`perf.json`, `probes.json`.

Narrow real-GPU smoke, `feature:shadows` on world_1's sun lowered 10 degrees (`sky.elevationOffset` -10, elevation
15), 2560x1440, `nvidia/ampere` (RTX 3070), 240 frames at the `overview` pose, Inspector GPU timings
(`work/t-454/perf-summary.log`; logs `work/t-454/<level>.log`). The frame means are vsync-capped at 60 fps with the GPU
mostly idle, so whole-frame on-minus-off differences are noise-level; the shadow-specific rows are the cost:

| Level     | Shadow maps (GPU ms, sum) | Contact (GPU ms)                  | Frame mean, on minus `classic` | `near` probe in/out | `overview` probe in/out           |
| --------- | ------------------------- | --------------------------------- | ------------------------------ | ------------------- | --------------------------------- |
| `classic` | none                      | none                              | 0 (1.230 ms)                   | 55.2 / 55.2 = 1.000 | 55.1 / 55.1 = 1.000               |
| `low`     | 1 x 1024: 0.032           | none                              | +0.40                          | 75.9 / 97.6 = 0.777 | 96.7 / 96.7 = 1.000 (beyond 40 m) |
| `medium`  | 2 x 1024: 0.051           | none                              | +0.25                          | 0.777               | 75.9 / 96.7 = 0.785               |
| `high`    | 3 x 2048: 0.104           | 0.125 (scale 0.5); pre-pass 0.158 | +0.29                          | 0.777               | 0.785                             |
| `ultra`   | 4 x 2048: 0.135           | 0.446 (scale 1); pre-pass 0.145   | +0.75                          | 0.777               | 0.785                             |

The contact term, isolated (`ultra` against `ultra` with `shadows.contactFade` 5, `contact` pose): 99.95 % of pixels
within 2 LSB; the differing ones are at the bot's feet, its arm and torso creases and the column's base
(`work/t-454/contact-diff.png`, viewed). r187's own `SSSNode` march measured 0.96 ms at `ultra` and drew grain over the
whole ground (`work/t-454/try-ultra*`, first attempt), which the port's march replaced.

## Questions

None.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** `features/sun-shadow-params.ts` (level -> sun shadow, rebuild rule, `shadows` levers, per-cascade values),
  `features/sun-shadows.ts` (`SunCascades` over r187 `CSMShadowNode`; `pcf-wide`, `pcss` filter nodes set per cascade;
  detach through the sun's `dispose` event), `features/contact-shadows.ts` (fixed-step biased march on r187 `SSSNode`'s
  pass), `pipeline.setShadows` / `shadowTuning` / `setShadowTuning`, `graphics-settings.ts` (shadows after the frame,
  rolled back with it), `graphics-levers.ts` (`shadows` group), `world.ts` (interiors, scene objects, foliage
  registered), feature scene `shadows` + `shadows-layout.ts`, the stage's `gpu`, `e2e/modern.ts` `--port` and probes,
  `modern-frames.ts` `probeLuma`. Docs: `lighting-shadows.md` (status, "Sun shadows as built", measured, `Covers`, r187
  line corrections), `quality-tiers.md`, `specs/game/scenes/validation.md`, `architecture/levers.md`, T-450 log.
  `shadowQuality.json`: low..ultra built, cites carry the measurements.
- **Result:** oracle 1 PASS (`work/t-454/oracle1-tests.log`, 22 pass); oracle 2 PASS (`work/t-454/unit-tests.log`, 576
  pass, 0 fail; the known `work/t-183` ENOENT error only); oracle 3 PASS (`work/t-454/doc-links.log`, 0 broken);
  oracle 4 PASS (`work/t-454/smoke.log`: six runs `PASS modern summary`, adapter `nvidia/ampere`; probes above; frames
  viewed: column, bot, mound and checker screen cast at every level, holes lit, no acne or grain after the contact fix;
  `low` cuts the mound's shadow at 40 m as designed).
- **First-try failures fixed in this attempt:** the screen stood edge-on to the sun (turned to face it); the first
  `overview` probe sits beyond `low`'s 40 m (pose `near` added); r187 `SSSNode` grain and 0.96 ms (own march); a lever
  write before the first build threw (`updateFrustums` guard).
- **Outside the stated scope (orchestrator to accept):** marking Shadow quality built made two T-451 tests that used it
  as their "not built" example fail; their example is now `cloudsQuality` (`packages/graphics-presets/src/resolve-settings.test.ts`,
  `apps/game/src/render-kit/stack/graphics-settings.test.ts`), 29 and 7 pass. `shadowQuality.json` was edited after the
  smoke (`built` and cites only: they change the report, not the frame).
- **Unverified (for the batch run):** every sink and a match (terrain lit material, interiors with and without atlas,
  DTS statics, items, projectiles, foliage on world_1, skinned bot poses while animating); shadow stability under
  camera motion (oracle 2 of the page); the Classic frame on the GPU after a Modern -> Classic switch (Bun lifecycle
  tests only) and restart memory; `renderer.info` programs after a level change; cost on a real map (draw-call bound,
  `three-issue-30560`); the projected bot shadow doubling on atlas interiors; Android's manual-compare path; the
  allocation profile; bias and softness values on the steepest terrain (defaults chosen on the feature scene).
- **Decisions to check:** level `built` flags cover the sun shadow while `lights.*` stay unread until T-463; replacing
  cascades via the sun's `dispose` event (r187 `AnalyticLightNode` listener) rather than a wrapper node; the port's own
  contact march instead of r187's; contact faded out by 30 m; tuning values (softness 0.12 m, normal bias 1.5 texels,
  depth bias 0.05 m, contact 0.6 m / 0.3 m / 0.002 per m) are look values, not the reference's.
- **Next:** the validator.

### Validation (2026-11-20, Opus re-architect, wave A batch) - FAIL

- **Citations.** `doc-links check` 0 broken; r187 `CSMShadowNode`/`SSSNode` use read in `sun-shadows.ts`,
  `contact-shadows.ts`.
- **Oracle.** Feature smoke re-run per level (`work/runs/a5e707b-6c213380d4a427fa/modern-wave-a-shadows-<level>.result`):
  all PASS; `near` 1.000 / 0.779 at every level above classic; `overview` 1.000 at low (40 m), 0.779 above. Sinks:
  `.../9d2d42c-6f6a8cb44b679662/modern-batch-wave-a-max.result`, isolation `.../modern-wave-a-iso.result`,
  `.../modern-wave-a-w4iso.result` (its one FAIL is my out-of-range `contactFade` variant; the rest ran).
- **Frames.** `work/t-450/wave-a/sheets/shadows.png` (all levels, 3 poses): every caster casts, holes lit, no acne;
  `mw2-bot-shadow2.png`: one bot shadow on the interior, no doubling; `w4-shadows.png`; `mw2-grain.png`.
- **Diff.** Scope clean; no per-frame allocation found; all-classic graph and memory equal to the base batch except
  `lighting.registered`.
- **Verdict.** FAIL. Shadow quality `high` or `ultra` on the world_4 sink at the `emitter` or `liquid` pose turns the
  canvas into one flat colour rgb(16,20,24) (luma 19.4, stdev 0, HUD gone) and the page never recovers, all-classic
  included (`work/t-450/wave-a/w4iso/sink-world_4/emitter.high.png`, `iso/sink-world_4/*.traa-classic.png`); `low` and
  `medium` draw. The renderer keeps drawing and timing, so something persistent is poisoned (contact shadows are the
  only difference between medium and high). Next attempt: find and fix it, then show `sink:world_4` at high and ultra
  drawing all poses and a following all-classic variant drawing. Also check the dither grain on metalworld_2's shadowed
  platform at wave-A-max (`mw2-grain.png`, not isolated). Camera-motion stability stays unmeasured.

### Attempt 2 (re-architect, 2026-11-20, integration tree)

- **Cause (found live, world_4 sink, `ultra`, `liquid` pose):** the contact pass ran from its texture node's
  `updateBefore` inside the scene pass; its depth input drew the pre-pass, which renders the same scene with the same
  camera and so rebuilt the render list the scene pass was iterating. The scene pass threw (`TypeError: Cannot
destructure property 'object' of 'renderList[i]'`, `Renderer._renderObjects`), skipped `PassNode`'s render-target
  restore, and from then on every frame's output quad drew into the scene pass's own MSAA target while sampling it
  (`[Texture "output"] usage (TextureBinding|RenderAttachment)`), so the canvas stayed at the page background, all-classic
  included. Not a NaN: the contact target is R8 unorm.
- **Fix:** `contact-shadows.ts`: the march is built once outside any graph, `updateBeforeType` NONE, `renderNow` draws
  it; `sun-shadows.ts`: materials sample `texture(contact.output)` (no `updateBefore`), `beforeFrame` draws the pass;
  `pipeline.ts` `render`: `beforeFrame` before `pipeline.render()`, and a `finally` that restores the render target a
  throwing frame left behind. Docs: `lighting-shadows.md` (contact paragraph).
- **Registration at classic:** `register` only records the role while shadows are off (no traversal, no flag, no
  material update); new test `registering casters at all-classic touches no mesh flag and no material`. Kept.
- **Result:** `bun test src/render-kit/stack/sun-shadows.test.ts src/render-kit/stack/pipeline-frame.test.ts
src/render-kit/stack/features`: 0 fail (two new tests). Smoke `e2e/modern.ts --scenes sink:world_4 --poses
emitter,liquid --no-triggers --port 4331 --mixes 'high=...|ultra=...|classic={}'` in one page: `PASS modern summary
3/3`, adapter `nvidia/ampere`, luma emitter 216/223/218, liquid 101.5/101.7/99.8 (was 19.4), frames viewed: high and
  ultra draw with cascade shadows, the following all-classic frame draws with the Classic projected bot shadow
  (`work/t-454/attempt2-w4.log`, `work/t-454/attempt2-w4/sink-world_4/*.png`). No GPU validation error in the live page
  after the fix.
- **Unverified:** the other sinks after this change; metalworld_2's grain (`mw2-grain.png`); camera-motion stability.

### Validation (second pass) (2026-11-20, Opus re-architect, df026f6) - FAIL

- **Oracle.** `work/runs/df026f6-6f6a8cb44b679662/p2-w4.result` and `p2-shadows-ultra.result`: PASS. world_4 at high and
  ultra draws `emitter`, `liquid` and `bot` with the HUD, and the following all-classic variant draws
  (`work/t-450/wave-a/p2/w4-sheet.png`). Contact pass once per frame (`SSS` 0.535 ms); `contact` frame equal to attempt
  1's within 2 LSB on 100 % of pixels (`p2/contact-compare.png`); probes 0.779. Bun tests and `tsc` clean.
- **Frames.** `p2/w4-sheet.png`, `p2/contact-compare.png`, `p2/grain-iso.png` (metalworld_2 bot pose at medium, high,
  ultra, wave-A-max).
- **Verdict.** FAIL, one gap: the metalworld_2 grain is real and comes from the shadow filter. A fine static dither
  covers the penumbra on the shadowed platform at `ultra` (pcss), lighter at `medium`, and TRAA at wave-A-max does not
  remove it because the pattern is the same every frame (`p2/grain-iso.png`). The oracle asks for no grain. Next attempt:
  remove the visible pattern (per-frame rotation that the temporal resolve averages, or a smoother kernel) and show the
  metalworld_2 `bot` pose at medium and ultra with and without TRAA. `high` also shows a stair-stepped shadow edge there.

### Attempt 3 (re-architect, 2026-11-20, worktree `work/wt/modern-gaps`, branch `modern/gaps` from `87bf0c4`)

- **Cause of the grain (from the filter code):** every filter rotated its Vogel disc per pixel by
  `interleavedGradientNoise( screenCoordinate )` (r187 `PCFShadowFilter` for `pcf`, the port's `pcss`), with no frame
  term, so each penumbra pixel saw a different 1/5 or 1/16 of the edge and the dither was the same every frame: TRAA
  cannot average it. `pcf-wide` spaced a 3x3 grid by the radius (up to 17 texels on `high`'s first cascade): three
  stair steps. Shadow-map resolution was not the cause (texels of about 5 mm against a 12 cm softness: the radius in
  texels was the problem, not too few texels).
- **Fix (`features/sun-shadows.ts`):** one fixed Vogel disc for every pixel and frame, no noise. `pcf` 16 and
  `pcf-wide` 32 hardware 2x2 comparisons on it (`pcf` is now the port's filter, no longer r187's); `pcss` 24 raw loads
  on the disc of the largest penumbra (24 texels), 32 comparisons on the penumbra disc. A first try kept the `pcss`
  search at `tan( sun ) x 8 m`: without the noise it showed a hard saw-tooth where the search stopped finding the caster
  but the wider filter disc did not (`work/gaps/after/`, `ultra`), fixed by searching the full largest disc. Simulated
  on a straight edge: at most 2.5 % (16 taps, 2 to 6 texels) and 1.1 % (32 taps, 17 to 24 texels) of the shadow depth
  off a smooth ramp. Docs: `lighting-shadows.md` (filter table, "Filters").
- **Evidence (real GPU `nvidia/ampere`, 2560x1440, metalworld_2 `bot` pose; `e2e/modern.ts --scenes
sink:metalworld_2,sink:world_4 --poses bot,sky --variants work/gaps/variants.json`, `PASS modern summary 6/6`):**
  crops at 100 % `work/gaps/mw2-before.png` against `work/gaps/mw2-after2.png` (low, medium, high, ultra, with and
  without TRAA; viewed): the dither on medium and ultra and the stepped edge on high are gone, every level draws one
  smooth ramp. High-frequency luma energy in the penumbra crop (`work/gaps/grain.py`, std of luma minus its 3x3 mean;
  the texture's own detail is about 2.3): low 2.50 -> 2.31, medium 2.68 -> 2.30, high 2.33 -> 2.31, ultra 2.74 -> 2.30;
  with TRAA medium 1.99 -> 1.74, ultra 2.36 -> 1.72. `ultra` + TRAA drew no platform shadow before and draws it now.
- **Cost (scene pass p50 at the harness's perf pose, `work/gaps/perfcmp.py before after2`):** +0.00 to +0.05 ms on
  both sinks at every level; one earlier run showed +0.23/+0.32 ms at low/medium on metalworld_2 that the rerun did not
  repeat. Frame totals are vsync-capped and vary by up to 1 ms between runs of the same tree (`classic` itself).
- **Tests:** oracle 1 files 58 pass 0 fail; oracle 2 728 pass 0 fail (the `work/t-183` exe errors only); doc-links
  `PASS ... 0 broken`; `tsc` clean.
- **Unverified:** camera-motion stability of the fixed disc (a fixed kernel does not shimmer by construction, not
  measured); the cost at a match pose with more shadowed screen.

### Wave-B fix (re-architect fix agent, 2026-11-20, worktree `work/wt/modern-fix-a`, base `2a2f85e`)

- **Stair-stepped edges at Shadow `medium` from above: FIXED.** Reproduced on the `gi` scene's `bleed` pose
  (`work/t-450/fix-a/gifeat-base/feature-gi/bleed.png`, `shadowgi-before-sheet.png`: medium toothed, high smooth).
  Cause: `medium`'s second cascade is 187 m over 1024 texels (0.18 m) against a 0.12 m softness, so the radius sat on its
  one-texel floor, and the low sun stretches each texel along the ground into ~1 m teeth. A softness sweep on that view
  (`shadowgi-sweep-sheet.png`) showed teeth at 1 and 1.3 texels and one ramp at 2 and 2.6; the floor is now 2 texels
  (`sun-shadow-params.ts` `MIN_FILTER_TEXELS`, test updated).
- **Grain check added:** the `shadows` scene's `check()` measures the column shadow's side edge from the `near` pose
  with the ambient off at the canvas size (`edgeGrain`, bound 0.02 set before the run, tests on a synthetic ramp and
  IGN dither). Base 0.0033 PASS (`shadows-base2`); mutation M2 (per-pixel IGN rotation) 0.0212 FAIL (`shadows-m2b`).
  The margin over the bound is thin (6x the base, 1.06x the bound): a stronger contrast or a tighter bound set by the
  validator would make it robust.
- **Unverified:** the floor's effect on `low`/`high` cascades' look beyond the `gi` view (softer far edges by design);
  oracle 4 probes re-run at medium only (`PROBE` ratio 0.803, unchanged).

### Owner defect "no shadows at all-highest" (re-architect fix agent, 2026-11-20, `work/wt/modern-fix-a` on `9282f745`)

- **Casting and receiving work.** World_1 sink, Shadow `high` alone: the bones cast long shadows on the sunlit ground
  (`work/t-450/fix-a/shrefl-crops.png`); the bot casts on an interior deck (metalworld_2, `g5a-mw2.png`) and on terrain
  (world_1 0.41 to 0.43 bot-shadow ratio once the sun is off the slope's back); terrain casts (`view-highsun.png`).
  Every caster group under the world roots carries `castShadow` (bones, skull, interiors, foliage, bot meshes).
- **Why the all-highest frames show none.** (1) The missions' suns are low (world_1 25, iceland 15, swamp 10 degrees
  behind the zenith: `elevation = "170"`) and the sink's bot poses look at slopes facing away from them: unlit ground
  shows no cast shadow. (2) At all-highest on world_1 the bot's shadow ratio is 0.944 against 0.58 without Clouds and
  0.59 without GI, unchanged with `clouds.shadowStrength` 0 (`guard13`): the fill from the Modern sky's SH through the
  sky ambient and the probe GI flattens the sunlit/shadowed difference (the sun/ambient balance: the look agent's).
  (3) On iceland and swamp Clouds `ultra` (map coverage 0.75, 0.8) covers the bot's ground (iceland 0.36 to 0.41 without,
  0.93 with).
- **Guard added:** `sink.shadowCheck()` (`validation/shadow-probe.ts`, spec validation.md "The harness"), bound 0.8.
  Readings: world_1 0.43 / 0.41 / 0.94 (low / high / all), swamp 0.48 / 0.48 / 0.76, metalworld_2 0.48 / 0.61 / 0.60,
  iceland 0.41 / 0.36 / 0.93: the all-highest mix fails on world_1 and iceland.
- **Not fixed here:** the fill balance and the cloud coverage (other agents' scopes, reported); "beside a building"
  in the guard (the bot only).

### T-450 fix wave, agent 1 (re-architect, 2026-11-21, `work/wt/modern-fix-a` on `e7595332`)

- **Saw-tooth at Shadow `medium`: FIXED.** Reproduced on the `gi` scene's `bleed` pose with GI `high` (the validator's
  mix). Two causes: the static sun shadow (one or two metres per texel) entered under the `min` from 80 % of the
  cascades' reach and drew its texels over the cascade edge (the large teeth); it now fades in across the cascades' end
  only (95 % to 110 % of `shadows.distance`, `ambient.ts`); the fine teeth left were the cascade texel steps at 16 taps
  on a 2-texel disc: `pcf` takes 24 taps, the floor is 2.5 texels. Frames viewed: `work/t-450/fix-a/w3-item4-bleed-sheet.png`
  (before, static fade, high), `w3-item4-taps-zoom.png` (16 against 24 taps).
- **Guard made strict.** The verdict is the mission's own sun, over the predicted shadow footprint (0.6 to 2.2 m up,
  0.7 m across), not the darkest of nine suns within 4 m; `--guard-search` keeps the nine suns as a diagnostic; a sun
  under 5 degrees gives no verdict (a dusk mix finished in 24 s, `w3-dusk`). `shadow.<mix>.json` adds `groundSunFacing`
  and a `why` when the ground faces away. Mission-sun readings, 2560x1440, real GPU (`w3-final-a`, `-b`, `-c`):

  | Sink             | low   | medium | all-highest                                                             |
  | ---------------- | ----- | ------ | ----------------------------------------------------------------------- |
  | world_1 (25 deg) | 0.997 | 1.000  | 0.992 (ground N.L -0.08: the bot stands on a slope turned from its sun) |
  | swamp (10 deg)   | 0.777 | 0.725  | 0.876                                                                   |
  | world_4          | 0.839 | 0.740  | 0.558                                                                   |
  | metalworld_2     | 0.383 | 0.398  | 0.344                                                                   |
  | iceland (15 deg) |       |        | 0.893 (N.L 0.17)                                                        |

  The strict guard fails world_1 at every level (placement: no cast shadow can show on its ground at 25 degrees),
  swamp and iceland at all-highest, world_4 at `low`. Not fixed here: the sink's bot is the simulation's tick-0 bot;
  the cloud cover and the dim low suns are other scopes.

- **Oracle 4** on the final tree (`w3-t454-<level>`): classic near/overview 1.000/1.000; low 0.413/1.000; medium, high,
  ultra 0.413/0.415; grain 0.0039 / 0.0022 / 0.0069 / 0.0070 (bound 0.02); 0 console errors.
- **Unverified:** the cost of 24 taps (not separated from shared-GPU noise); the guard on deadcolony.
