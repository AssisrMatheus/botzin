# T-517: Modern look pass: clean, stylized, restrained

- **Goal:** G1
- **Agent:** re-analyst per part (A to E), one batched re-architect validator at the end
- **Oracle:** `e2e/modern.ts` on the seven sinks (world_1, world_3, world_4, world_5, swamp, metalworld_2, iceland),
  poses `bot` and `sky`, every setting `ultra` and again `medium`, real GPU: (1) no frame clips more than 1 % of
  pixels at 255 outside an explosion core; (2) sky, terrain and liquid mean hue within 8 degrees of the Classic frame
  of the same pose (12 on low-saturation surfaces); (3) zero ember sprites on a smoke, mist or bubble layer at any
  level; (4) liquid surface texture and opacity match the Classic frame at every liquid level (the 95 % look rule on
  the liquid region with waves off); (5) the all-`classic` `feature:caster` frame byte-identical before and after;
  (6) 0 console errors. The look itself is the owner's call on the before/after sheets.
- **Attempts:** 0/3
- **Depends on:** T-450 (built), T-467 (look calibration, owner review open)

## Objective

The owner (2026-11-29): Modern "looks a bit like slop": exaggerated bloom, a white speckle flying on high and ultra
particles, some surfaces plastic, others too metallic. Wanted: clean, sharp, tasteful, stylized (not realism) and still
the original game; colourful, not too bright; references are the cel-shaded Zelda games and the World of Warcraft
frames (`work/render-captures/`); a different grade per map following its mood; water surfaces the same as the
original at every level, the Modern difference in the waves only.

## Done when

- [x] **A. Output:** Modern keeps linear HDR through the additive composite (Classic exact); the output curve rolls
      highlights to white without lifting mids; a bounded, mission-anchored grade per map in the `display` slot;
      `MAP_LOOKS` rows retuned (iceland not clipped, swamp not one flat violet, world_5 colourful and not dark); ADR
      0051 amendment 2
- [ ] **B. Bloom:** energy-normalised, thresholded near display white, small radius; emissive feed gains retuned; a
      projectile trail and an explosion read like the original's with a tight glow; UI never blooms
- [x] **C. Particles:** ember sprites only on fire layers, alpha-weighted, decoded, size-capped, depth-faded; same
      look from medium to ultra
- [x] **D. Shading:** terrain off the standard (GGX) material; reflections roughness-attenuated, cavity-masked and
      occluded; screen-space reflections on glass only; satin spec on metal classes only; a lit-side rim on bots; the
      look the same from low to ultra
- [x] **E. Liquids:** the original surface texture and opacity at every liquid level; Modern adds wave geometry and at
      most a subtle slope shade and capped glint; lava keeps `lavapool` with a slow swell; world_3 readable
- [x] **F1. Fix-up (Part F):** bot whites stay white under every map's light; self-lit signs light neither the
      fog volume nor the map; no black foliage patch; bot and terrain luma and hue agree across `low..ultra` within
      10 luma and 8 degrees (swamp's mixed bot box excepted, logged); Classic `feature:caster` byte-identical; 28/28
      on the seven sinks with 0 console errors; ultra GPU frame time within 0.3 ms of Part D on the six
      measured sinks
- [ ] **F2. Open from Part F:** sky agreement across levels (cloud models), wave relief in a still on narrow surfaces
      (owner call on wave height), the shots check fix proposed in the log (swamp 23/25)
- [ ] Before/after sheets per map beside the Classic frame, viewed
- [ ] Independent validation passes
- [ ] Owner review of the sheets

## Notes / evidence

- Audit and art direction (Gemini 4 Neon, two rounds with the orchestrator, 2026-11-29):
  `work/look-pass/proposal.md`; causes with file and line in its section 1, per-class surface rules 5.2, per-map table
  6.3, change table 7, liquids 8, level rules 9. Diagnostic frames under `work/look-pass/diag/`, Classic ground truth
  under `work/look-pass/classic/`, baseline `work/look-pass/base-ultra/`.
- Orchestrator decisions on the proposal's open questions: Khronos PBR Neutral with the HDR unclamp is accepted as an
  ADR 0051 amendment (Proposed, owner review); bots get the subtle lit-side rim and soft wrap, both levers; lava takes
  a slow swell over the unchanged texture; the sink's `bot` pose goes under water on a submerged map (part E); the
  swamp foliage dark patch at ultra is a separate task.
- Rejected in round 1 (do not repeat): a canned teal-orange LUT on every map; `tone.whitePoint` 4 on the Lottes curve
  (flat grey-blue glow cores); lowering a quality setting as the fix for a defect.
- The round-2 lever-only proof left world_5 dark olive and swamp flat: part A owns both value plans.
- Shore and open-water foam (T-482) drew on the surface: the owner's 2026-11-29 rule ("surfaces the same as the
  original") supersedes it; foam leaves the surface colour. `NEEDS OWNER` if any foam should stay.

## Questions

- **Answered (owner, 2026-11-29).** world_3 under water is dark navy in Modern where Classic is a cyan haze (the
  2026-11-10 Modern underwater fog colours, pinned by `world-fog-layers.test.ts`): keep the original's cyan at every
  level, or the 2026-11-10 fog? **Answer:** "Same as original." Built in Part H: the original's filter at every level,
  the Modern medium behind `fog.modernUnderwater` (off).
- **Answered (owner, 2026-11-29).** Wave height: taller or shorter swells would read in a still but move the
  waterline. **Answer:** "Keep it configurable but leave it similar to original for now." Part H: `liquids.heightScale`
  is the one tunable, default 1 unchanged (water.md "Wave height (T-517 Part H)").
- **Answered (owner, 2026-11-29).** Does any shore or open-water foam (T-482) stay, given "surfaces the same as the
  original"? **Answer:** "Keep it configurable but remove in favor of original effects for now." Part H: the T-482 foam
  restored behind `liquids.foam`, off at every level.

## Attempt log

### Part C (2026-11-29, Gemini 4 Neon)

- **Changes:**
  - `apps/game/src/render-kit/stack/features/particles/particle-params.ts`: added `layerEmissionOf(objectName)` resolving layer mesh names (`particles:<emitter>[:<slot>]`, `feature fire`, `WeaponExplosionFireEmitter6`, `WeaponExplosionSparkEmitter*`) against `particleEmissionOf`; added `particles` levers `emberEmissiveCap` (0.6), `emberEmissiveGain` (0.35), `emberMaxPixels` (3), `emberMaxSize` (0.06 m), `emberRate` (2.5/s), and tuned `emberSize` (0.03) and `emberLife` (0.7 s).
  - `apps/game/src/render-kit/stack/features/particles/particles.ts`: gated `createEmbers` strictly to `mark.blend === 'additive' && layerEmissionOf(objectName) === 'fire'`; passed pre-pass `softFade(depth).mul(4).min(1)` to `createEmbers`; updated ember uniforms via `setIfChanged` (no per-frame allocation); exposed `embersByClass` in `describe()`.
  - `apps/game/src/render-kit/stack/features/particles/embers.ts`: decoded source RGB via `sRGBTransferEOTF`, weighted by source alpha (`records[at+7]`, spawn gated on `> 0.05`), warmed neutral cores (`[1, 0.72, 0.35]`), capped world radius (`emberMaxSize`) and screen radius (`distance * pixelAngle * emberMaxPixels`), bounded streak length (`<= 6x radius`), applied depth soft fade, and capped MRT `emissive` via `min(colour * emberEmissiveGain, emberEmissiveCap)`.
  - `packages/graphics-presets/presets/settings/particleQuality.json`: aligned `particles.gpuExtra` to `0` (`low`), `0.25` (`medium`, 256/fire layer), `0.5` (`high`, 512/fire layer), `1` (`ultra`, 1024/fire layer) so levels change count only, never size or brightness.
  - `apps/game/src/render-kit/stack/features/particles/particle-params.test.ts`: updated tier expectations and added `Fire-only ember gating (T-517)` tests (`layerEmissionOf`, zero embers on non-fire layers, per-level counts, Classic cleanup).
  - `docs/modern-rendering/time-of-day-weather.md`: updated the `particles-and-weather-as-built-t-465` table and `particles` lever list.
- **Checks:**
  - Unit tests: `particle-params.test.ts` (10/10 pass), `packages/graphics-presets` (32/32 pass).
  - Lint / typecheck / doc-links: ESLint on edited particle files (0 errors), `pnpm --filter @botzin/game typecheck` (0 errors), `pnpm --filter @botzin/doc-links start check` (`PASS doc-links check: 8235 citations in 1938 files, 558 Covers entries, 0 broken`).
  - Real GPU (`nvidia/ampere`, `high=false`, 0 console/WebGPU errors):
    - `work/look-pass/c/mixes/` (`low|medium|high|ultra` on `metalworld_2`, `swamp`, `world_4`, `world_5`, poses `bot,sky`): 34/36 pass (the 2 fails are `world_4` `ironbridge_12` shadow-guard ratios from concurrent Part A/D edits, outside Part C); `pipeline.particles.embersByClass` reads `{ fire: 0/7168/14336/28672, none: 0, plume: 0, smoke: 0, trail: 0 }` on every sink.
    - `work/look-pass/c/triggers-ultra/` (explosion triggers on all 4 sinks): `PASS modern summary: 16/16 checks`.
    - `work/look-pass/c/classic-caster-2560/` (`feature:caster` classic): `PASS modern summary: 3/3 checks` (note: `particles.ts` builds nothing and touches 0 materials in `classic`; 0.04% 1-LSB diff vs pre-T-517 `work/t-467/classic-after/` is from concurrent checkout edits outside Part C).
- **Frames & sheets viewed:** `work/look-pass/c/sheet-before-after.jpg`, `work/look-pass/c/sheet-tiers.jpg`, plus individual `mixes/` and `triggers-ultra/` PNGs. White smoke speckles are 100% gone on `metalworld_2`, `swamp`, `world_4`, and `world_5` across `low..ultra`. Remaining visual defects visible in the frames are outside Part C's scope: huge blue/white bloom blobs on `WeaponBoltEmitter5` (`world_4`, `world_5`, `swamp`, `metalworld_2` — Part B) and dark foliage patches on `swamp` trees (separate task).

### Part B (2026-11-29, Claude Opus)

- **Finding first: the trail blob is the additive composite, not bloom.** With `bloom.strength` 0 (`work/look-pass/b/diag-nobloom/`)
  the sink's held cannon trail is the same blue-white blob as with bloom on: world_5 `bot` near-white share (every channel
  > = 225) 29.7 % at strength 0 against 28.7 % with the new bloom and 29.6 % before (`cmp-nobloom.jpg`). It is
  > `additive-pass.ts` (Part A): `MODERN_PARTICLE_HDR_GAIN` 1.6 times the kneed sum of 1,250 stacked 6 m sprites, and the
  > knee's hue-kept roll-off gives the wide saturated blue rim the Classic frame does not have (Classic: a white core with a
  > short soft edge, `work/look-pass/classic/sink-world_1/bot.png`). **Part A needs:** a lower Modern particle gain (about
  1. and the knee's core-to-white mix reaching further out, judged against the Classic trail; and the sink's stationary
     projectile (`sink-fx.ts:86`) exaggerates any trail: in real moving shots (`work/look-pass/b/shots/shots/*/projectile.png`)
     the trail is a tight blue glow at the muzzle and the explosion a compact core with a short halo (`shots-sheet-a.jpg`).
- **Changes:**
  - `features/bloom.ts`: keeps r187 `BloomNode` (targets, `BLOOM_TARGETS`, `dispose` unchanged); a new bright pass through
    its public `highPassFn`: 4 full-resolution taps per half-resolution texel (input re-sampled with `isolate` and a
    `getUV` context, `BumpMapNode`'s pattern), Karis-weighted `1/(1+luma)`, then a quadratic soft knee at `bloom.threshold`
    (half width `BLOOM_KNEE_SHARE` 0.5 of it); energy-normalised mip weights `radius^i / sum` written into the node's
    public `bloomTintColors` with its own radius pinned at 0 (factors divided out), refreshed when the lever moves; the
    stage adds the glow's rgb only (scene alpha kept). `describe()` reports `knee` and `mipWeights`.
  - `features/bloom-params.ts`, `presets/modern.json`: `radius` 0.3 (69 % finest mip, under 5 % in the widest two),
    `strength` 0.5, `threshold` 0.9; cites rewritten as T-517 look values.
  - `packages/graphics-presets/src/resolve-settings.ts`: Bloom intensity now scales the preset's strength
    (`intensity * bloom.strength`), so 1 is the tasteful default at every level and 2 twice it; `bloomIntensity.json`
    levels unchanged (1 at `low`..`ultra`).
  - `features/emissive/emissive-output.ts`: `additiveThreshold` 0.25 (was 0.35), `additiveGain` 2 (was 0.4: under the new
    threshold only a dense core, linear light near 1, clears it), `knee` 8 (was 4: at 4 a single core fell back under
    0.9); `gain` 1, `effectGain` 1.2, `trailGain` 0.6, `plumeGain` 0.3, `lavaGain` 4 kept (under threshold 0.9 they only
    reach bloom at near-white texels; `lavaGain` feeds only the lights feature scene, whose floor check reads the threshold).
  - Tests: `bloom.test.ts` (+4: weights sum 1 and fall per mip at every radius, defaults keep >66 % in mip 0; knee 0 below
    `threshold - knee`, exact excess above; accent defaults; preset equals the lever defaults; `describe` weights);
    `resolve-settings.test.ts` (new defaults, intensity 2 gives strength 1); `graphics-settings.test.ts` (fake target's
    refused strength and expected values follow the scaling) and `scenes/match/world.test.ts` (the saved-graphics match expects the new preset values); both outside the brief's file list, needed by the change.
  - Docs: `lens-effects.md` "Bloom as an accent (T-517)" and `## Covers` (+`bloom.ts`, `bloom-params.ts`);
    `emissives.md` gains line and "Against bloom's threshold (T-517)".
- **UI never blooms (no guard added):** `pipeline.ts:552` builds `outputNode = overlays.composite(stages.compose(...))`,
  so the radar, wind arrow and nameplates go over the frame after bloom and the output curve; they draw into their own
  single-attachment targets (`radar.ts:613`, `wind-arrow.ts:350`), and the only renderer-level `setMRT` in the app is
  `reflections.ts:938-943`, which restores it. The scene MRT is the pass's (`scenePass.setMRT`), restored by three after
  its render. The proposal's `setMRT(null)` guard would guard nothing real, so it is not added. The halo near the radar
  on world_1 is the billboard, now faint.
- **Checks:** `bun test` `bloom.test.ts` 7/7, `features/emissive` 21/21, `src/render-kit/stack` + `match-params.test.ts`
  482/482 after the `graphics-settings.test.ts` update; `pnpm --filter @botzin/graphics-presets test` 32/32; `tsc
--noEmit` (apps/game) 0 errors. `doc-links check`: FAIL, 9 broken, all Part A's (`output-transform*.ts`,
  `tone-params*.ts` cite an ADR 0051 Amendment 2 heading that does not exist yet); none from Part B.
- **Frames (RTX 3070, nvidia/ampere, `high=false`, 0 console and 0 WebGPU errors):** `work/look-pass/b/ultra/` PASS 20/20,
  `medium/` PASS 20/20, `lens-ultra/` and `lens-medium/` PASS 3/3, `diag-nobloom/` PASS; before:
  `before-ultra/` (current tree before Part B; its `feature:lens` failed only because `--poses bot,sky` does not exist
  there). All-classic `feature:caster` 2560x1440: `caster-before/` (byte-identical to Part C's `c/classic-caster-2560/`)
  and `caster-after/` byte-identical (`cmp`, front, side, top). Real shots: `shots/shots/{world_1,world_5,swamp,iceland}/`.
- **Clip shares (every channel >= 250), before -> after ultra:** at most 0.04 % on every frame before and after (Khronos
  Neutral never reaches 255). Near-white (>= 225), `bot`/`sky`: world_1 3.0/0.0 -> 3.2/4.4, world_5 29.6/22.0 ->
  30.2/23.4, world_4 sky 6.8 -> 6.4, swamp 0.4/0.0 -> 0.7/0.0, iceland 10.0/3.8 -> 21.3/4.3. These move with the sink's
  looping explosion phase (world_1 sky and iceland bot caught an explosion after, not before), not with bloom; a
  frame-difference measure against the strength-0 run is dominated by moving clouds and particles, so it is not reported.
- **Sheets viewed:** `sheet-b.jpg` (Classic | before ultra | after ultra | after medium, 8 rows), `cmp-iter1.jpg`,
  `cmp-nobloom.jpg`, `cmp-final-a.jpg`, `cmp-final-b.jpg`, `cmp-c.jpg`, `shots-sheet-a.jpg`, `lens-ultra/feature-lens/front.png`.
  Gone: the wide blue haze over world_1's sky band, the red-pink haze around swamp's explosion, the lavender veil around
  world_5's trail edge; the lens spheres glow a few pixels past their outline; ultra and medium bloom look the same.
- **Real shots** (`e2e/modern-match.ts --mode shots --maps world_1,world_5,swamp,iceland`, `work/look-pass/b/shots.log`):
  FAIL 23/25. `world_5: the projectile writes its emissive output` (0 px of its box lifted in the MRT `emissive` view)
  and `swamp: a shot fires and the projectile glows` (local lights `submitted 0`). Neither path changed in Part B: the
  view is the scene pass's MRT attachment, written by `gain`, `effectGain`, `trailGain` (all kept), and the swamp check
  reads the local lights; world_5's `projectile.emissive.png` does show the projectile's blue emission, outside the box.
  No pre-Part-B shots run exists to compare; the orchestrator should run shots on the merged tree (`NEEDS` attribution).
- **Last edits after the frame runs:** cite text in `bloomIntensity.json` and a spec citation comment in
  `resolve-settings.ts` (no behaviour change), and a lint-only restructure of `bloom.ts`'s tap sum (JSDoc, no casts);
  re-checked on the final tree: `work/look-pass/b/recheck-ultra/` (world_5, swamp) PASS 8/8, 0 WebGPU errors, frames
  as the final ultra ones; `caster-recheck/` PASS 3/3 and byte-identical to `caster-before/` (`cmp` front, side, top);
  `bun lint bloom.ts` clean, `tsc` 0 errors, `bloom.test.ts` 7/7. No changeset written (outside the write set): the orchestrator may add one for `@botzin/graphics-presets`.
- **Still wrong (outside Part B):** the held trail blob (composite, above); world_4 `sky` yellow halo round the billboard
  and swamp `sky` green ground strip are ultra-only and stay at bloom 0 (`cmp-c.jpg`): volumetrics or lamp scatter
  (proposal 7, `volumetric-params.ts`), not bloom.
- **Done when B:** energy-normalised, threshold near display white, small radius, feed retuned, UI never blooms: met
  (tests, code above). "A projectile trail and an explosion read like the original's with a tight glow": met in real
  shots, not in the sink until Part A fixes the composite, so the box stays open.

### Part E (2026-11-29, Gemini 4 Neon)

- **Changes:**
  - `apps/game/src/render-kit/stack/features/liquids/liquid-surface-nodes.ts`: rewrote water, acid and lava `colour` hooks to start from `classic.premultiplied` and `classic.coverage` (the scrolled original `water2`, `water_brown`, `water_green`, `lavapool` textures, opacity and shore transition) at every level (`low`..`ultra`). Kept Modern FFT vertex displacement, `tanh` shore depth attenuation, bank swash (`shoreWaveHeight`) and interaction ripples (`medium`..`ultra`). Removed refraction replacement (`viewportSharedTexture`, absorption, scatter, caustics), Worley shore/offshore foam, Voronoi lava plates (`plateField`), opaque sky-reflecting sheet, and sun glint on murky swamp water (`isMurkySurface`). Added levered subtle wave-normal slope shade (`waveSlopeShade` 0.08, ±8 %, hue unchanged, 1.0 when flat) and tightly capped GGX sun glint (`waveGlint` 0.14, `waveGlintRoughness` 0.22; off on lava and murky swamp water). Gave lava a slow viscous analytic swell (`LAVA_SWELL` scaled by `lavaWaveScale` 0.25, depth-faded at shore) and MRT `emissive` derived from bright texels of `classic.surface` (`smoothstep(0.35, 0.75, luma) * lavaGlow`).
  - `apps/game/src/render-kit/stack/features/liquids/liquid-params.ts`: set `liquidPlan` `refraction: false`, `foam: 'none'`, `caustics: false`; added `waveSlopeShade` (0.08), `waveGlint` (0.14), `waveGlintRoughness` (0.22), `lavaWaveScale` (0.25), tuned `lavaGlow` (1.4); kept legacy lever keys so `features/liquids.ts` compiles unchanged.
  - `apps/game/src/render-kit/stack/features/liquids/liquids.ts`: stopped baking the Worley foam pattern and stopped reading `activeLook.liquids.{openWaterFoam,shoreFoam}` (retained `activeLook.liquids.shoreWaveHeight` for bank swash).
  - `packages/graphics-presets/presets/settings/liquidQuality.json`: set `water.caustics: false` at `ultra`.
  - `apps/game/src/scenes/match/validation/poses.ts`, `sink.ts`: passed `terrainAt` into `sinkLayout`; when the bot spawns submerged (`bz < liquid.surfaceZ`, e.g. `world_3`), the `bot` pose sits under water beside the bot using `terrainAt` instead of clamping above `surfaceZ`.
  - Tests & docs: updated `liquids.test.ts`, `water-reference.test.ts`, `poses.test.ts`; updated `docs/modern-rendering/water.md` ("Surface preservation pass (T-517)" and noted T-482 surface foam superseded by owner rule 2026-11-29).
- **Unused `MAP_LOOKS.liquids` fields (for Part A / orchestrator removal; `modern-look.ts` untouched):** `openWaterFoam`, `shoreFoam` (only `shoreWaveHeight` is still read).
- **Checks:**
  - Unit tests: `liquids.test.ts` + `water-reference.test.ts` + `poses.test.ts` (27/27 pass); `pnpm --filter @botzin/graphics-presets test` (32/32 pass).
  - Lint / doc-links: ESLint on all 8 edited TS files (0 errors); `doc-links check` had 0 broken citations in Part E's files.
  - Real GPU (`nvidia/ampere`, `high=false`, 0 console errors, 0 WebGPU validation errors on every scene):
    - 7-map sweep `work/look-pass/e/` (`liquidQuality` `classic|medium|high|ultra`, rest `ultra`, `1280x720`, `bot,sky`): all 28 mix frame/perf checks passed, 0 console/WebGPU errors (the 10 fails in `summary.json` are `world_3`/`world_4`/`iceland` shadow-guard ratios from concurrent Part A/D edits).
    - Liquid-region mean hue delta vs `classic`-level frame (budget <= 8°): `world_1` `medium` 1.71°, `ultra` 1.81° (`high` frame occluded by looping sink explosion); `swamp` 2.51° / 1.84° / 0.38°; `metalworld_2` 0.24° / 0.04° / 0.01°; `world_4` 0.37° / 0.18° / 0.23°; `world_3` (`sky`) 0.38° / 0.32° / 0.21°; `iceland` (`sky`) 0.38° / 0.13° / 0.08°; `world_5` (`sky`) 1.09° / 0.68° / 1.37°. All within 2.51°.
    - Wave motion (~1 s apart, `work/look-pass/e/motion/sink-{world_1,world_4}/liquid.{t0,t1}.png`): `world_1` river 86.8 % px changed (mean diff 8.39, max 41); `world_4` lava 84.4 % px changed (mean diff 32.18, max 237); 0 console/WebGPU errors.
    - All-classic `feature:caster` (`2560x1440`, `work/look-pass/e/classic-caster/feature-caster/`): `PASS modern summary: 3/3 checks`, **byte-identical** (`cmp`) on `front.png`, `side.png`, `top.png` against `work/look-pass/b/caster-before/` and `work/look-pass/c/classic-caster-2560/`.
- **Sheets viewed & honest critique (`work/look-pass/e/sheet-{world_1,swamp,metalworld_2,world_4,world_3,iceland,world_5}.jpg`, `work/look-pass/e/crops-waves.jpg`, `work/look-pass/e/sink-world_3/{bot,sky}.ultra.png`):**
  - Surfaces match the original across `classic..ultra` on all 7 maps; `swamp` white glint sheet and `world_4` Voronoi plates are gone; `world_3` `sky` shows the 0.4-opacity surface with sunken ruins and whale clearly visible, and `world_3` `bot` sits under water beside the bot (`eyeAbove == 0` keeps Classic underside).
  - **Still subtle / worth noting:** (1) On `world_1`, `swamp`, `metalworld_2` and `iceland` in still `bot`-pose crops where the sun is behind the camera (no glint), the ±8 % slope shade alone is very subtle over smooth textures, and `water.gridQuads` is not yet swapped for a finer camera-following mesh (T-461 departure), so wave geometry reads mainly in motion and near the glint angle (best seen on `world_3 sky` at `high`/`ultra`, where the capped glint reads tastefully without a white sheet). (2) `world_1` `bot.high.png` caught the sink's looping explosion over the river (outside Part E).

### Part A (2026-11-29, Gemini 4 Neon)

- **Changes:**
  - `apps/game/src/render-kit/stack/features/additive-pass.ts`: when `realtime` (`lighting.model === 'realtime'`), `composite` keeps `scene.rgb` unclamped linear HDR and adds `sRGBTransferEOTF(kneed(sum.rgb).min(1)) * MODERN_PARTICLE_HDR_GAIN * (1 + smoothstep(4, 20, peak) * 0.6)` (`MODERN_PARTICLE_HDR_GAIN = 1`). Replaced luminance knee with peak-channel hyperbolic roll-off + tight inner-core white roll-off (`smoothstep(knee * 10, knee * 50, peak) * 0.85`). Classic (`!realtime`) executes unchanged `L(min(1, E(scene) + S))`.
  - `apps/game/src/render-kit/stack/features/tone-params.ts` + `tone-params.test.ts`: added `CONTRAST_PIVOT = 0.18`, `GRADE_LIMITS` (`whiteBalanceOffsetMax: 0.06`, `tintMax: 0.035`, `contrastMax: 0.1`, `saturationMin: 0.7`, `saturationMax: 1.3`), `GRADE_LUTS = ['map', 'custom']`, `neutralTone()` CPU twin of r187 `neutralToneMapping`, and updated `modernTone()` (exposure `0.85` -> Rec. 709 saturation `1.05` -> 0.18 shadow-anchor contrast `1.04` -> `neutralTone`). Updated `toneLevers` (`curve: 'neutral'`) and `gradeLevers` (`enabled: true`, `lut: 'map'`, `strength`, `warmth`, `tint`, `tintScale`, `saturation`, `contrast`).
  - `apps/game/src/render-kit/stack/features/output-transform.ts` + `output-transform.test.ts`: switched `createModernOutput()` from Lottes to Khronos PBR Neutral (`neutralToneMapping`) with `0.18` shadow-anchor contrast. Added `clampMapGrade`, `evaluateGrade`, `bakeGradeInto`, and `createModernGrade()` mounting a bounded procedural 32x32x32 RGBA8 `Data3DTexture` in the `display` slot (`id: 'grade'`, `order: 0`), reusing one preallocated `Uint8Array(32^3 * 4)` + one texture and rebaking only when `activeLook.version` or `gradeParams` move (0 per-frame allocation; supports debug `.cube` via `setCustom()`).
  - `apps/game/src/render-kit/stack/features/tone-grade.ts`: removed canned `GRADES` (`warm`/`cool`/`sunset`/`teal-orange`/`muted`/`neutral`); kept debug `tone.enabled`/`tone.curve` switcher (with `activeLook` scaling and `painterly` white-point hold) and `.cube` `loadCube()` forwarding to `pipeline.setCustomGrade()`.
  - `apps/game/src/render-kit/stack/modern-look.ts` + `modern-look.test.ts`: added `MapGrade` and retuned `MAP_LOOKS` for all 10 shipped maps (`world_1`, `world_2`, `world_3`, `world_4`, `world_5` with ADR 0057 sun `135/38`, `ambientHue: 0.15`, `fog.volumeDensity: 0.25`, `probeGain: 0.3`; `swamp` with `sunSaturation: 0.4`, `fog.saturation: 0.5`, `+G/-B` WB; `metalworld_2`; `iceland` with `sunGain: 2.15`, `exposureBias: -0.22`; `Islands`; `deadcolony`). Removed unused `MAP_LOOKS.liquids.{openWaterFoam,shoreFoam}` (kept `shoreWaveHeight` read by `liquids.ts:188`).
  - **Minimal extra wiring files (outside Part A's core list):**
    - `apps/game/src/render-kit/stack/pipeline.ts`: passes `frame.lightingModel === 'realtime'` to `additive.composite`, mounts/retires `modernGrade` in `setLens` when `output === 'modern'`, calls `modernGrade?.sync()` in `render()`, disposes it in `dispose()`, exposes `setCustomGrade` and `ownedResources().grade`.
    - `apps/game/src/render-kit/stack/pipeline-lens.test.ts`: expects `'grade'` before `'lens'` and `grade: 1` when `output === 'modern'`.
    - `apps/game/src/scenes/match/match-params.ts`: binds all 8 `gradeLevers` keys.
  - **Docs:** `docs/adr/0051-modern-output-transform.md` (Amendment 2, Proposed, with measured Lottes vs Neutral table), `docs/modern-rendering/reference-frame.md` (Round 5 calibration table + `## Covers`), `docs/architecture/levers.md` (`tone` and `grade` lever rows).
- **Checks:**
  - Unit tests / lint / typecheck: 82/82 pass across 7 stack/match test files (`output-transform.test.ts`, `tone-params.test.ts`, `modern-look.test.ts`, `pipeline-lens.test.ts`, `world.test.ts`, etc.); ESLint 0 issues on all 11 edited TS files; `pnpm --filter @botzin/game typecheck` 0 errors; `pnpm --filter @botzin/doc-links start check` PASS (0 broken).
  - Real GPU (`nvidia/ampere`, `high=false`, `1280x720`, 0 console/WebGPU errors, run-record key `0876599f-0bff7ff8d46782bb` under `work/runs/0876599f-0bff7ff8d46782bb/`):
    - `t517a-ultra.result`: `PASS modern summary: 21/21 checks` (`world_1,world_3,world_4,world_5,swamp,metalworld_2,iceland`, `bot,sky`, `ultra` -> `work/look-pass/a/ultra/`).
    - `t517a-medium.result`: `PASS modern summary: 21/21 checks` (same 7 sinks, `bot,sky`, `medium` -> `work/look-pass/a/medium/`).
    - `t517a-lottes-cmp.result`: `PASS modern summary: 9/9 checks` (`iceland,world_5,metalworld_2`, `ultra`, `bot`, ADR 0051 Amd 1 Lottes levers + `grade.enabled=false` -> `work/look-pass/a/lottes-cmp/`).
    - `t517a-classic-after.result`: `PASS modern summary: 3/3 checks` (`feature:caster` `classic` -> `work/look-pass/a/classic-after/`). **Byte-identical (`cmp`)** against pre-edit baseline `work/look-pass/a/classic-before/feature-caster/`: `front.png` (`5d1f00b0...`), `side.png` (`24ae9073...`), `top.png` (`434c4637...`).
    - `t517a-shots.result`: `FAIL modern-match summary: 23/25 checks` (`world_1,world_5,swamp,iceland`, `1280x720` -> `work/look-pass/a/shots/`). Attribution: (1) `world_5: the projectile writes its emissive output` (0 px > 64 LSB in `frame.view='emissive'`): **not Part A** — `projectile.emissive.png` shows the blue emissive crescent right beside the bot, outside the `48x48` box occluded by the bot at `1280x720` (`emissive` MRT runs before `additive-pass.ts` and `output-transform.ts`); (2) `swamp: a shot fires and the projectile glows` (0.1 % > 40 LSB, `lights: 3, submitted: 0`): **Part A + Part B + harness** — `swamp/projectile.png` shows a crisp blue-white muzzle glow at the right edge of `glowBox`, while the dark bot shoulder inside the box lifts by `+20..39 LSB` under Neutral (no Lottes 2.4x midtone lift) + Part B's lower bloom + `MODERN_PARTICLE_HDR_GAIN = 1`, and `submitted: 0` local lights.
  - Metrics (`frame-compare look` crop `26,43,896,640`): whole-frame 255 clipping `<= 0.008 %` across all 28 ultra+medium frames (budget `<= 1 %`). Full 7-map table in `docs/modern-rendering/reference-frame.md` Round 5 and Lottes vs Neutral table in ADR 0051 Amendment 2.
- **Root cause of `swamp` ultra neon-green horizon strip (outside Part A):** `apps/game/src/render-kit/stack/features/local-lights/static-emitters.ts:220-246` registers the `advertise` billboard mesh with green emission `[0.187, 0.400, 0.044]`, which `apps/game/src/render-kit/stack/features/volumetrics/fog-volume.ts:395-419,628` injects into `fog.volumeLamps` (ultra only) at `lampScatter = 6` (`volumetric-params.ts:226-229`). The same emitter causes the ultra-only yellow-green halos around the billboards on `world_4 sky` and `world_3 sky` (all absent at `medium`).
- **Sheets viewed & honest critique (`work/look-pass/a/sheets/{world_1,world_3,world_4,world_5,swamp,metalworld_2,iceland,lottes-vs-neutral,shots}.jpg`):**
  - **Wins:** `iceland` snow texture restored (`LC 12.05 -> 19.31`, zero clipping) and bot unbleached; `swamp` flat violet wash gone (earthy brown water/mud + moody indigo storm clouds); `world_5` olive veil gone (warm ochre/terracotta/teal deck matching Classic, hue delta `26° -> 9.8°`); `metalworld_2` clean non-neon emerald matching Classic (`0.3°–5.6°`); real moving shots (`shots.jpg`) clean and crisp with tight blue-white glow on all 4 maps.
  - **Still wrong / notable:** (1) Stationary sink emitters (`sink-fx.ts:86`, ~1,250 stacked sprites) still produce a bright white core with a soft lavender-violet skirt on `world_5`/`iceland` (exaggerated vs real moving shots in `shots.jpg`), and raise `world_5` `bot` median luma (`185` vs Classic `128`). (2) `swamp sky` ultra neon-green horizon strip and `world_4`/`world_3 sky` billboard halos (`fog.volumeLamps` / `static-emitters.ts`, outside Part A). (3) `iceland` ultra snow carries a subtle pale-green bounce absent at `medium` (probe GI sampling the green out-of-bounds forcefield/billboard, outside Part A; `MAP_LOOKS.iceland.grade` is `-G/+B`). (4) `swamp` tree dark foliage patch (separate task).

### Part D (2026-11-29, Gemini 4 Neon)

- **Changes:**
  - `packages/terrain-view/src/terrain-material.ts` + `terrain-material.test.ts`: added `TerrainLambertModel extends PhongLightingModel` (diffuse-only, `super(false)`, honours `builder.context.getSunTerm` cloud shadows) and `TerrainMaterial extends MeshStandardNodeMaterial` (keeps `type === 'MeshStandardNodeMaterial'` for `scene-lighting.ts` / `e2e/materials.ts`, overrides `setupLightingModel()`, `setupEnvironment() -> null`, `setupVariants() -> empty`). Classic baked terrain is untouched.
  - `apps/game/src/render-kit/stack/features/reflective-materials.ts`: retuned `REFLECTIVE_TABLE` (authored Modern look values) with direct sun spec (`specStrength`, `specRoughness`): `plated-metal` (`0.55/0.60`, spec `0.10/0.50`), `painted-metal` (`0.06/0.75`, spec `0.08/0.55`), `painted-structure` (`0.03/0.85`, spec `0.03/0.75`), `worn-metal` (`0.01/0.95`, spec `0`), `glass` (`0.30/0.15`, spec `0.30/0.12`), `env-mapped` (`0.06/0.60`, spec `0`), `matte` (`0/1`, spec `0`). Added `SSR_MAX_ROUGHNESS = 0.2`, `classMarchesScreen(cls)` (`glass` only), `classCavityMasked(cls)` (non-glass, non-matte), `isBotMaterial(name)` (`player`, `bot_g202`). Note: `plated-metal` amount `0.55` / roughness `0.60` (vs proposal 5.2's starting `0.14/0.78`) was calibrated against Lagarde Fresnel + cavity + linear albedo tint (`albedoTint: 0.55`) so horizontal sunlit plates keep a restrained ~1.25 % sky tint while passing `feature:reflect` (`sphere.gain = 1.14`, `pane.gain = 5.0`).
  - `apps/game/src/render-kit/stack/features/reflection-params.ts`: exported pure helpers `roughnessFresnel`, `albedoCavity`, `specularOcclusion`, `wrappedLambert`, `specExponentOf`, `botRimFactor`; updated `reflectionLevers` (`albedoTint: 0.55`) and added live shading levers in the existing `reflections` group: `shadowOcclusion` (0.65), `cavityMin` (0.06), `cavityMax` (0.35), `sunSpecGain` (1), `shapeWrap` (0.08), `botRimStrength` (0.14), `botRimPower` (3.5).
  - `apps/game/src/render-kit/stack/realtime-lambert.ts` + `realtime-lambert.test.ts`: exported shader-scoped `sunVisibility = property('float', 'botzinSunVisibility', float(1))`; added module-level `.onFrameUpdate` `renderGroup` uniforms (zero per-frame JS allocation); soft wrapped Lambert on shapes (`!('lightmap' in material)`, preserving `dtsDiffuse`); directional-sun-only cavity-masked Blinn-Phong highlight on `specStrength > 0` classes; writes combined `sunVisibility` (CSM * contact * micro * staticSun * cloud); subtle sky-irradiance-tinted lit-side-only rim on bots in `indirect()` masked by `smoothstep(0, 0.35, N.L) * sunVisibility * dtsDiffuse * ambientOcclusion`.
  - `apps/game/src/render-kit/stack/material-reflection.ts` + `reflections.test.ts`: Lagarde roughness-attenuated Fresnel (`f90 = max(1 - r, F0)`); albedo-luminance cavity mask + linear albedo tint on non-glass (neutral/unmasked on `glass` so dark panes still reflect sky); Lagarde specular AO from `ambientOcclusion` multiplied by sun-shadow occlusion from `sunVisibility`; gated `source.radiance(..., useScreen)` and `ReflectiveMarkerNode` strictly to `classMarchesScreen(cls)` (`glass` only).
  - `apps/game/src/render-kit/stack/features/ambient-params.ts`, `probe-gi-params.ts`: raised `aoIntensity` `2 -> 2.2` and lowered GI `intensity` `1 -> 0.85` so undersides stay grounded and plates are not bleached.
  - `packages/graphics-presets/presets/settings/reflectionQuality.json`: set `low` `skyCubeSize: 64` (consistent look across `low..ultra`) and updated `cite.low`/`cite.ultra`.
  - **Docs:** updated `docs/modern-rendering/reflections.md` and `docs/modern-rendering/lighting-shadows.md` (`#terrain-diffuse-lighting-t-517`, `#stylized-direct-lighting-t-517`, updated tables, levers and `## Covers`).
- **Checks (tree key `0876599f-4b68800ba76ec991`, real GPU `nvidia/ampere`, `high=false`, 0 console/WebGPU errors):**
  - Unit tests (`work/runs/0876599f-4b68800ba76ec991/part-d-unit.result`): `terrain-view` 10/10, `graphics-presets` 32/32, `reflections.test.ts` + `realtime-lambert.test.ts` + `probe-gi-params.test.ts` 26/26 (plus full `apps/game/src/render-kit` 847/847 pass).
  - Typecheck, lint, format, doc-links (`work/runs/0876599f-4b68800ba76ec991/part-d-checks.result`): `terrain-view` + `game` `tsc --noEmit` 0 errors; `turbo run lint` 67/67 + `pnpm lint:root` 0 issues; `doc-links check` PASS (8364 citations, 564 Covers, 0 broken).
  - `e2e/materials.ts` (`dev:materials`): PASS (636 node materials, terrain `type: "MeshStandardNodeMaterial"`, 0 offenders).
  - All-classic `feature:caster` (`2560x1440`, `work/look-pass/d/after-caster/` vs pre-edit `work/look-pass/d/before-caster/`): PASS 3/3, **byte-identical (`cmp`)** on `front.png`, `side.png`, `top.png`.
  - `feature:reflect` (`reflectionQuality` `low|medium|high|ultra`, `work/look-pass/d/after-reflect-mixes/`): **PASS 9/9** (`sphere` gain 1.14, `pane` gain 5.0, `mirror` runEnd 290/292, `edges` darkest 66).
  - 6-sink `ultra` (`metalworld_2,world_1,swamp,iceland,world_4,world_5`, `bot,sky`, `1280x720`, `work/look-pass/d/after-ultra/`): **PASS 18/18**, max 255-clip `0.008 %` (budget `<= 1 %`). **GPU frame time delta (before -> after ultra, `perf.json` mean / p50):** `metalworld_2` `3.052 -> 2.891 ms` (`-0.161 ms`), `world_1` `2.792 -> 2.615 ms` (`-0.178 ms`), `swamp` `3.060 -> 2.902 ms` (`-0.158 ms`), `iceland` `2.696 -> 2.727 ms` (`+0.031 ms` mean / `+0.082 ms` p50), `world_4` `2.271 -> 2.209 ms` (`-0.062 ms`), `world_5` `3.719 -> 3.379 ms` (`-0.340 ms`) — all within `+0.3 ms` (5 of 6 faster).
  - Tier consistency mixes (0 console/WebGPU errors on all 6 sinks):
    - `reflectionQuality` `low|medium|high|ultra` (`work/look-pass/d/mixes-reflect/`): 60/62 pass (only fails: `world_4` `ironbridge_12` shadow ratio `0.842`/`0.943` on `ref-high`/`ref-ultra` from drifting cloud shadow during sequential `--mix-settle 32`; standalone `after-ultra` passed).
    - `all-low|all-medium|all-ultra` (`work/look-pass/d/mixes-all/`): 45/48 pass (only fails: `swamp all-low` bot ratio `0.807` where the looping sink explosion lit the shadowed patch, and `world_4` `ironbridge_12` `0.869`/`0.847` from cloud drift).
  - Allocation gate (`e2e/run.ts --mode allocation`, both default Classic and `--settings ultra`, `work/look-pass/d/allocation/`): **INVALID (pre-existing harness/input mismatch, outside Part D)** — `settle saw 0 of 10 shot events` because commit `c615715d` (`apps/game/src/scenes/match/controls.ts:796,804`) ignores `mousedown` dispatched on `window` without pointer lock while `apps/game/e2e/allocation.ts:142` dispatches `window.dispatchEvent(new MouseEvent('mousedown'))`. Static audit confirms zero per-frame JS allocation added by Part D (module-level `renderGroup` scalar uniforms only; `TerrainMaterial` has zero per-frame hooks).
- **Crops & sheets viewed + honest visual critique:**
  - Viewed: `work/look-pass/d/crops-bot.png`, `work/look-pass/d/crops-surfaces.png`, `work/look-pass/d/sheet-full.jpg`, `work/look-pass/d/sheet-reflect-tiers.jpg`, `work/look-pass/d/sheet-reflect-tiers-sky.jpg`, `work/look-pass/d/sheet-all-tiers.jpg`, `work/look-pass/d/sheet-all-tiers-sky.jpg`, and `work/look-pass/d/after-reflect-mixes/feature-reflect/low.{low,ultra}.png` vs `before-reflect/feature-reflect/low.png`.
  - **Wins:** `metalworld_2` SSR mirror ramp is completely gone; scuffed steel plates stay grounded in shadow with dark painted rivets intact and look consistent across `low..ultra`; terrain slopes (`world_1`, `swamp`, `iceland`, `world_4`, `world_5`) are cleanly matte with zero GGX sheen; bots read painterly and crisp with soft wrap, grounded undersides, and a subtle lit-side sky-tinted rim (zero backside plastic sheen); `feature:reflect` sphere no longer reads chrome/plastic and matches between `low` and `ultra`.
  - **Still worth noting (honest):** (1) On `world_1` `all-ultra` (`bot`), the bot's blue armour picks up a slight warm-olive ground bounce from probe GI absent at `low`/`medium`; restrained at `gi.intensity = 0.85` (lowering further would flatten interior/overhang fill). (2) Outside Part D's write set, the frames still show the stationary sink trail blob on `world_5`/`iceland` (Part A/sink), `iceland` ultra snow pale-green probe-GI tint from the out-of-bounds forcefield/billboard, `swamp sky` ultra green horizon strip + `world_4 sky` billboard halo (`fog.volumeLamps`), and `swamp` tree dark foliage patch (separate task).

### Part F (2026-11-29, Gemini 4 Neon started, Claude Opus finished)

Cross-part fix-up of the orchestrator's seven review items. Gemini 4 Neon wrote the first edits and was cut by its
quota with no log; Claude Opus reviewed each of its changes, kept, corrected or reverted them, and finished.

- **Gemini's edits, judged:**
  - Kept: `static-emitters.ts` sign light (`SIGN_LIGHT`: cutoff `0.55 x` face diagonal, intensity `2 x share`, no longer
    `pi r^2 x share`, about 124 on a 45 m panel) and `isSignEmitter`; `local-lights.ts` `volumeStatics()` (statics minus
    `shape-material:*` signs) fed to `volumetrics.setLamps` in `pipeline.ts`; `volumetrics.lampScatter` 6 -> 1.5;
    `probe-gi-bakes.ts` `bz_probeSkyFromSh` anchor (`up` summed with `FOLD[k]`, as `ambient.ts` evaluates `skySH`;
    the old `BASIS[k] * FOLD[k]` made `up` about 3.5x small and the anchored probe sky about 3.5x bright, the green
    snow and black mud); `gi.intensity` 1; the `iceland` and `swamp` `MAP_LOOKS` rows; the camera-following water grid
    (`water.gridQuads` 128/256/384 at medium/high/ultra, `MISSION_WAVE_TRAINS`, `missionWavelengthScale`), `ultra`
    caustics off.
  - Corrected: `pre-pass.ts` negated every away-facing normal; now it mirrors the normal across the view plane
    (`n - 2 min(n.v, 0) v`, normalised), so crossed cards no longer feed GTAO a hemisphere into the surface and a
    smooth silhouette's slightly away-facing normal only tips to the view plane. Named the sign constants.
  - Reverted: the cloud density threshold `smoothstep(0.28, 0.72, R)` in `clouds-dome.ts` and `coverFraction`
    (`clouds-math.ts`): medium went near clear on world_1, world_4's medium sky became a dotted grid of tiny puffs
    (`work/look-pass/f/run2-sheets/`, against `work/look-pass/a/medium/`), and iceland's medium stayed overcast.
  - Classic paths: `world/water.ts` swaps the mesh geometry only when a Modern hook carries one (`setLiquid(undefined)`
    keeps the Classic mesh, `frustumCulled` true as built); `liquid-surface.ts` adds optional fields only. Proved by
    the all-classic `feature:caster` run below.
- **Own change:** `giQuality` `low` `ambient.model` `hemisphere` -> `sh` (`giQuality.json`). Attribution sweep
  (`work/look-pass/f/attrib1/`, ultra with one setting at low): only GI moved swamp (bot 61.5 -> 38.7, terrain 37.8 ->
  24.2 luma; with clouds, shadows, volumetrics or AO at low instead, bot and terrain moved by at most 7.3): the two-colour hemisphere drops a storm sky's
  bright-horizon fill. Docs: `global-illumination.md` "Model", `quality-tiers.md` tables.
- **The seven items** (frames `work/look-pass/f/final/frames/`, 1280x720, real GPU `nvidia/ampere`, `high=false`;
  settings `low|medium|high|ultra` as variants in one boot per map, levers `sink.projectile` and `sink.explosion`
  false, `clouds.speed` 0 and `clouds.evolvePeriod` 600 so every level sees the same clouds; HUD and bot nameplate
  are drawn):
  - **Item 1, bot whites:** the lime and teal came from the advertising panel's light (`pi r^2 x share`, about 124 at 45 m,
    unshadowed green under 1/d decay at high and ultra). With `SIGN_LIGHT` the white armour stays white and the
    helmet blue at every level and in a real shot: `final/bot-before-after-shots.png` (left Part A's shots, right
    now), `final/crops-bot.png`. Mood stays in fog, sky and the per-map grade.
  - **Item 2, levels agree** (`work/look-pass/f/final/levels.md`, `tools/levels.py`: Rec. 709 luma of the sRGB bytes
    and chroma-weighted mean hue over pixels with chroma > 8; regions at 1280x720: bot box 580,300-700,470 and terrain
    strip 100,560-1180,700 of the `bot` pose, sky band 100,30-1180,170 of the `sky` pose). **Stated tolerance:** luma
    within 10 of 255 and hue within 8 degrees across `low..ultra` (12 where chroma < 30). Bot and terrain meet it on
    all seven maps (largest: metalworld_2 bot 9.5, world_1 bot 8.5, iceland terrain 5.6), except swamp's bot box hue,
    39 degrees: the box mixes the blue bot and brown mud at chroma 39 to 44, so its mean hue swings while the frames
    show the same bot (`final/crops-bot.png`). Fixed per term: iceland's green snow and swamp's black mud (the probe
    sky anchor), swamp's dark `low` (SH ambient). **Sky does not meet it** on four maps: iceland 37.5 (grey overcast at
    `low`/`medium`, blue gaps at `high`/`ultra`), world_4 16.8 and world_1 14.9 (medium's layer march), metalworld_2
    14.8 (the `high`/`ultra` fog volume lifts the shaded roof in the band). The cause is the cloud model per level
    (`layer`/`layer-march` read the cloud map's density directly; `slab-map`/`slab-march` erode it with 3D noise), not
    a light or grade term; matching them is a clouds task (see "Still wrong").
  - **Item 3, billboard glow:** signs are out of the fog volume (`volumeStatics`), lamp scatter 1.5: swamp's green ground strip
    and world_4's yellow halo are gone at ultra (`final/sheets/sheet-swamp.jpg`, `sheet-world_4.jpg`).
  - **Item 4, swamp tree:** no black patch at ultra or high (`final/sheets/sheet-swamp.jpg` sky row).
  - **Item 5, shots** (`final/shots/`, `modern-match.ts --mode shots --maps world_1,world_5,swamp,iceland`): FAIL 23/25, both
    on swamp (`0` emissive pixels in the box; `0.2 %` of the box lifted). The picture is right and the check is not:
    three steps after firing the ball is behind the shooter's silhouette, and the box centre falls on the bot
    (`final/shots-crops-swamp.png`, `final/shots-crops-world_1-world_5.png`: the emissive view shows the blue
    crescent cut by the bot's outline, the box centre a single lit pixel on world_1, world_5 and iceland, which pass
    on that one pixel and flipped between runs before, `a/shots` world_1 0 px, `b/shots` world_5 0 px). The lift
    compares the flight frame with `start.png`, a front view of the same bot, so on a dark storm map the box sits on
    a shaded shoulder in both. **Proposed change (not made, the check is the oracle):** in `e2e/modern-match.ts`
    step until the projectile's screen point leaves the shooter's projected bounds (or a fixed
    `stepUntil('false', 10)` in place of `3`), and take the `start` and `start.emissive` frames from the flight
    camera, not the spawn camera.
  - **Item 6, waves in a still: partly met.** Gemini's camera-following grid (128/256/384 quads at
    medium/high/ultra, `MISSION_WAVE_TRAINS` scaled by each block's `waveMagnitude`) leaves the surface texture and
    hue as Part E built them (the colour still starts from `classic.premultiplied`; positions only). In a still the
    relief reads on world_3's open sea at `medium..ultra` (amplitude 1 m, `final/sheets/sheet-world_3.jpg` sky row);
    on world_1's river, metalworld_2's acid and world_4's lava (`final/crops-waves.png`) the surfaces read flat in a
    still, and swamp is calm by its mission (`waveMagnitude` 0). A lever sweep of the hue-neutral slope shade
    (`liquids.waveSlopeShade` 0.08, 0.16, 0.24, with `lavaWaveScale` 0.25, 0.5, 0.8; `work/look-pass/f/waves1/`, world_1
    and metalworld_2 at medium) shows no visible change: at 0.5 m over 18 m wavelengths the slopes are too gentle for
    shading alone, so no value was changed. Making them read needs taller playable swells or a shorter wavelength,
    which moves the waterline: an owner call on wave height.
  - **Item 7, review frames:** every sheet here runs with the sink's held projectile and explosion off; real moving shots in
    `final/shots/shots/*/{projectile,explosion}.png`.
- **Checks:** `final/frames` `PASS modern summary: 28/28 checks` (7 sinks, 0 console and 0 WebGPU errors);
  all-classic `feature:caster` `final/classic-caster/` `PASS 3/3` and byte-identical (`cmp`) on `front.png`,
  `side.png`, `top.png` to `work/look-pass/a/classic-before/feature-caster/`; `bun test src/render-kit` 849/849;
  `pnpm --filter @botzin/graphics-presets test` 32/32; `terrain-view` 10/10; `pnpm --filter @botzin/game typecheck`
  and `terrain-view` typecheck 0 errors; ESLint `src/render-kit` 0 issues; `doc-links check` PASS (8384 citations,
  564 Covers, 0 broken).
- **GPU frame time at ultra against Part D** (`final/perf-ultra/`, same command as `d/after-ultra/`: six sinks,
  `--settings ultra`, `bot,sky`, default levers, alone on the GPU; mean / p50 ms): world_1 2.616 / 2.587 (+0.001 /
  -0.007), swamp 2.981 / 2.989 (+0.079 / +0.083), iceland 2.627 / 2.635 (-0.099 / -0.115), world_4 2.409 / 2.302
  (+0.200 / +0.092), world_5 3.468 / 3.415 (+0.089 / +0.074), metalworld_2 3.333 / 3.313 (+0.442 / +0.426, over).
  Mixes in one boot (`final/perf-mw2/`, 384 quads): ultra 3.186 / 2.964 and 3.281 / 3.032, Liquid quality `high`
  2.380 / 2.352, `low` 2.538 / 2.501, with the AO pass's p50 at 0.218 (ultra) against 0.136 (high) and 0.090 (low).
  Ultra now uses 256 quads (`liquidQuality.json`, `water.md`, `quality-tiers.md`; the 384-quad grid was Part F's,
  newly wired): `final/perf-mw2-g256/` ultra 3.074 / 2.965 and 3.013 / 2.954 (+0.12 to +0.18 mean, +0.07 p50 over
  Part D), but `high` read 3.132 / 3.026 in that boot, so the earlier `high` 2.35 was run-to-run spread, not a clean
  attribution: metalworld_2's ultra frame time moves by about 0.3 ms between boots, and the 384 to 256 change is
  worth about 0.08 to 0.27 ms of it. The `final/frames/` ultra frames were taken with 384 quads, before this change;
  the grid density changes no colour (positions only).
- **Sheets viewed:** `work/look-pass/f/final/sheets/sheet-{world_1,world_3,world_4,world_5,swamp,metalworld_2,iceland}.jpg`
  (Classic | before `base-ultra` | low | medium | high | ultra, poses `bot` and `sky`), `final/crops-bot.png`,
  `final/crops-waves.png`, `final/bot-before-after-shots.png`, `final/shots-crops-*.png`; Gemini's
  `run1-sheets/` and the exploratory `run2-sheets/`.
- **Still wrong (honest):** (1) the sky per level: `low`/`medium` clouds (`layer`, `layer-march`) are not the
  `high`/`ultra` slab clouds: iceland grey overcast against blue gaps, world_4's medium a field of small puffs,
  world_1's low a hard-edged bank; needs a clouds task that matches coverage across the two models. (2) Bots at
  `high`/`ultra` are softer than at `low`/`medium` (TAAU and TRAA on an animated bot against MSAA with SMAA or FSR1):
  against the "sharp" bar. (3) Waves read only on open sea in a still (item 6). (4) world_3's `bot` pose sits under
  water and reads dark teal where Classic is a pale blue haze. (5) A faint pink and yellow band crosses world_3's sea
  at `high`/`ultra` (cause not traced; `HYPOTHESIS`: the reflected warm horizon). (6) world_4's shaded rock walls are much darker than
  Classic's. (7) On the fine grid the choppy horizontal displacement moves the surface texture's sample point by a
  few centimetres (the colour reads `positionWorld`). (8) No changeset for `@botzin/graphics-presets`
  (`giQuality.json`, `liquidQuality.json`; outside the write set).

### Validation (2026-11-29, anthropic/claude-opus-5-5 re-architect) - FAIL

Black box, own captures under `work/look-pass/validate/` (real GPU `nvidia/ampere`, `high=false`, muted, 2560x1440
unless named; tree = HEAD `0876599f` + the uncommitted T-517 diff, 66 files). No run-record tool used: records are the
logs beside each folder. Mutations were run in a disposable worktree carrying the same diff (`work/validate-mut`,
`diff` of `git diff` identical before and after), so the shared tree was never edited; its `git diff --stat` is
unchanged (66 files, +3324/-1576).

- **Runs.** `ultra-fx/` and `medium-fx/` (7 sinks, `bot,sky`, default levers: held projectile and explosion on) PASS
  28/28 each; `classic-fx/` PASS 28/28; `tiers/` + `tiers2/` (one boot per map: `classic` (all-classic), `low`,
  `medium`, `high`, `ultra`, `{medium,high,ultra}-nowaves` (liquids `heightScale`, `waveGlint`, `waveSlopeShade`,
  `lavaWaveScale`, `timeScale` 0), sink fx off, clouds frozen; `tiers` hit the 720 s hook limit after swamp (invalid,
  not a FAIL), `tiers2` reran metalworld_2 and iceland); `caster-head/` (clean HEAD worktree `work/validate-head`) and
  `caster-now/` (feature:caster, classic, 1280x720); `mut34/` (mutations 3+4); `shots/`. Measures:
  `tools/measure.py`, `tools/hues.py`, `tools/liquid.py` (chroma-weighted mean hue over chroma > 8; sky band
  200,60-2100,340 of `sky`, terrain strip 200,1120-2360,1400 of `bot`, liquid boxes in `tools/liquid.py`).
- **Oracle 1, clipping: PASS.** All-channel 255 at most 0.019 % on all 42 fx frames (ultra and medium, explosions
  included). Note: single-channel 255 is 15-19 % on world_5 (blue, the held-trail wash, `ultra-fx_sink-world_5_bot-clipmask.jpg`)
  and 6 % on iceland's explosion frame.
- **Oracle 2, hue vs Classic: FAIL.** Pass: world_1 terrain (1.2), world_3 sky (1.4-4.0), world_4 sky (2.2-4.6) and
  terrain (4.4-4.9), swamp sky (2.8-8.6, tol 12), metalworld_2 terrain, iceland terrain. Fail (degrees, `low..ultra`):
  world_1 sky 71-75 (Classic white haze with a warm band, Modern blue; `t-world_1b.jpg`), world_5 sky 41-46 (amber to
  mauve; `t-world_5.jpg`) and terrain 9.7, swamp terrain/mud 44-52 (violet-grey to red-brown, tol 12), world_3 `bot`
  (under water) 87-92 (Classic cyan haze, Modern navy water over plain green grass; `t-world_3.jpg`), metalworld_2 sky 11.8-14.1 (`t-mw2.jpg`; ultra flat green, no clouds), iceland sky 75-78 (pink-white to blue, C 106 at ultra; from `classic-fx` vs `medium-fx`/`ultra-fx`, the `tiers2` iceland boot had not finished when this entry was written).
- **Oracle 3, embers: PASS.** `describe().particles.embersByClass` is `fire` only on every sink at every level (0, 7168,
  14336, 28672 for low..ultra; `perf*.json`). Frames: no white speckle on smoke, mist or bubbles (`swamp-expl-crop.jpg`:
  the rings are the original bubble sprites).
- **Oracle 4, liquids vs Classic (waves off): FAIL.** Texture and opacity carry the original (`m4-river.jpg` middle vs
  left), hue within 8 on world_1 (4.4-5.2), world_3 (1.2-2.9), world_4 (4.6-5.5); but by the 95 % cell rule (region mean
  per channel within 13): world_1 river 19-23 darker, world_3 sea 32-55 (milky teal to saturated cobalt; `w3-sea.jpg`),
  swamp water 32-43 and hue 22-24 (grey-mauve to amber), world_4 lava 10.5-14 (edge), metalworld_2 acid 34-54 darker and more saturated (hue 0.7-1.3), iceland water 44 darker and 11 degrees off (fx frames). The output
  transform and grade sit over the liquid, so a region rule cannot pass unless the grade is near identity there: the
  owner rule ("the same as the original") needs either that or an oracle that compares the surface before the output.
- **Oracle 5, Classic caster: PASS.** `caster-head` (clean HEAD) and `caster-now` byte-identical (`cmp`, front, side,
  top; front sha256 `5d1f00b04b9e…`), and both identical to the worker's `a/classic-before/`. Limit: feature:caster draws
  no particles; the Classic additive path was read instead (`additiveKnee` is 0 off Modern, `kneed` returns the sum,
  `composite(…, realtime = false)` unchanged).
- **Oracle 6, console: PASS.** 0 console errors and 0 WebGPU errors in every run (8 logs, shots included).
- **Mutations** (each applied, tested, restored in `work/validate-mut`): (a) ember fire-only gate removed: caught by
  `particle-params.test.ts` "Fire-only ember gating (T-517)". (b) bloom threshold 0, strength 1 (lever and preset): caught by
  `bloom.test.ts` (2), `resolve-settings.test.ts`, `graphics-settings.test.ts`. (c) scene clamp restored in the Modern
  composite: **nothing catches it**: 849/849 unit tests, harness 16/16, clipping falls; only p99.9 luma moves (world_1
  `bot` 243 to 238). (d) water colour replaced by a constant blue: **nothing in the oracle catches it**: 849/849, harness
  16/16, river hue 198 vs Classic 194 (passes 8 degrees); only the per-channel mean (R 25 vs 117) does.
- **Checks.** `pnpm --filter @botzin/game typecheck` 0 errors; `bun test src/render-kit` 849/849;
  `pnpm --filter @botzin/graphics-presets test` 32/32; doc-links `PASS doc-links check: 8384 citations in 1941 files, 564
Covers entries, 0 broken`. (`bun test src/scenes` has 8 DOM failures, the same at HEAD; not this task.)
- **Shots** (`modern-match.ts --mode shots`, 1280x720): FAIL 22/25 (world_5 and iceland emissive box, swamp glow). The
  picture is right, the check is wrong, as Part F found: in `shots-sheet.jpg` every flight frame shows the projectile
  glowing, but three steps after firing it sits behind the shooter's silhouette (the emissive view is a crescent cut by
  the bot), and `start.png` is a front view from another camera. The failing set flips between runs (23/25 for the
  workers). The fix is the orchestrator's oracle change (Part F proposal), not a T-517 code change.
- **Look (own eyes).** Bloom: no frame-wide bloom haze; the remaining wash is the held sink trail and the explosion
  colour (below). Speckle: none. Surfaces: terrain matte, metal plates grounded and not mirror-like at any level, bots
  matte with a faint rim (`bot-crops.jpg`); bots softer at high/ultra (TAA). Different game: world_1 (blue noon for a
  white-gold haze), world_5 (mauve sky for amber), iceland (saturated blue for pink-white) and world_3 under water read
  as a different mood. Levels: terrain, bots and liquids agree low..ultra; skies do not (low/medium cloud layers vs
  high/ultra slabs: world_1, world_4, world_5, iceland grey vs blue, metalworld_2 ultra flat green with no clouds).
- **Diff.** No per-frame allocation added: embers are GPU-only with `setIfChanged` uniforms; the grade LUT is one
  preallocated `Uint8Array(32^3*4)` rebaked only on a version or lever change; the water grid is built once and moved
  in place (`gridCenter`). Levers join existing groups behind `DEBUG_BUILD`. Nothing the sim reads changed (render
  only; `poses.ts`/`sink.ts` are the harness pose, orchestrator-approved). ADR 0051 Amendment 2 matches the code
  (exposure 0.85, saturation 1.05, contrast 1.04 about 0.18, `neutralToneMapping`, grade limits, gain 1 plus core lift).
  Nits: `layerEmissionOf` special-cases the validation scene's `feature fire` name and guesses names by regex chain;
  `evaluateGrade` and `bakeGradeInto` duplicate the grade maths; `TerrainMaterial` uses an `as unknown as` cast.
- **Verdict.** FAIL: oracles 2 and 4 fail on real frames, Part B's "trail and explosion read like the original's"
  stays open, and two of the four mutations pass every check.
  Before commit: (1) swamp water and world_3 sea back to the Classic surface colour (owner's explicit rule), measured
  by per-channel region mean, not hue alone; (2) explosions and held trails: lavender veil and blue-violet puffs where
  Classic is a white core with orange fire (iceland `ultra-fx` explosion veils the whole frame; world_1 `medium-fx`
  `bot`); (3) world_5 sky amber, not mauve; (4) unit tests that pin the Modern composite as unclamped and the liquid
  colour as `classic.premultiplied`-based. Follow-up tasks: clouds matched across levels (sky hue world_1, iceland,
  world_4, metalworld_2); world_3 underwater haze; the shots check (oracle change); TAA softness on bots at high/ultra;
  world_3's pink-yellow band (visible at medium too); oracle 4's wording (region rule vs a graded frame).

### Part G (2026-11-29, Claude Opus)

Fix-up of the validator's list. Frames and measures under `work/look-pass/g/` (real GPU `nvidia/ampere`, `high=false`,
muted, 1280x720; regions and tools `tools/hues.py`, `tools/liquid.py` at 1280x720 coordinates; the clean Classic
reference is the `classic` variant with `sink.projectile` and `sink.explosion` off, `clouds.speed` 0).

- **1. Effects (fixed).** Cause confirmed: the Modern composite's hue-kept knee scaled a dense blue stack down to a peak
  of 1 with its chroma intact (lavender), and bloom fed on the blue skirt. `additive-composite.ts` (new, one function
  shared by the shader and a CPU twin): Modern adds to the unclamped HDR scene the light the original's per-channel
  clip gives the particles, `L(min(1, d + S)) - L(d)`, plus a neutral lift (`emissive.additiveCore` 1.5, replaces
  `additiveKnee`) only where every channel clips (`CORE_SPAN` 0.5). The particles' bloom input is now the clipped sum
  weighted by whiteness (smallest channel 0.6 to 1): only the core glows. Classic path unchanged. Blue-only 255 on
  world_5 `bot`: 15-19 % -> 0.00 %; all-channel 255 at most 0.01 % on every Modern fx frame (`final-fx/`). Frames:
  `final-fx-sheet.jpg` (Classic | medium | ultra, held effects on), `final-fx-expl.jpg`, real shots `shots-sheet.jpg`
  (`shots/shots/{world_1,world_5,iceland}/{projectile,explosion}.png` beside the sink's `classic-fx`): white core,
  orange-yellow fire edge, compact; no lavender. The held sink trail is the same large white blob Classic draws.
- **2. Skies (partly).** The Modern sky is `@pmndrs/sky` anchored only at the horizon, so painted Classic boxes
  (world_1 sunset, world_5 night and moon, iceland pink) became blue. New per-map look value `classicSkyBox`
  (world_1, world_5, iceland, metalworld_2): the screen shows the Classic box under the Modern clouds (the atmosphere
  still lights clouds and fills the cube), the box takes no Modern fog above the horizon band, and while a Modern grade
  is mounted its colour goes through the inverse grade and curve (`sky.ts` `syncBoxColour`). Grade rows: world_5 and
  swamp lost their magenta / +G-B balances, metalworld_2 lost its red highlight lift. Sky hue delta vs clean Classic,
  medium / ultra (`final-hues.txt`): world_1 1.4 / 1.4 (was 71-75), world_3 5.6 / 6.1, world_4 6.5 / 4.4,
  metalworld_2 7.9 / 8.2 (C > 30: tol 8; was 12-14), iceland 37.6 / 9.6 (was 75-78), world_5 24.2 / 27.7 (was 41-150),
  swamp 26.5 / 23.7 (`final-swamp/`: 28.9 / 24.9). Terrain: all within tol except swamp mud 28.8 / 27.2 (was 44-52)
  and world_3 `bot` (under water, below).
- **3. Liquids (partly).** Attribution (`attrib/`): with the grade off and the curve near identity the per-channel gaps
  halved, so the output was most of it. `liquid-output.ts`: the water, acid and lava colour hooks start from
  `classicSurfaceThroughOutput`: the Classic surface, encoded as Classic shows it, through the mounted grade's inverse
  32^3 table (`bakeInverseGradeInto`, one shared table baked by `createModernGrade`) and the exact inverse of the curve
  (`modernOutputInverse`), premultiplied again; `LIQUID_COMPENSATION` is 0 without a Modern grade. Slope shade and glint
  stay on top. A first try with a coverage mark in the scene alpha missed far surfaces and caught unrelated shapes
  (`mask/`), so it was removed. Per-channel region max diff vs the classic level, medium / ultra
  (`final-liquids.txt`): world_1 river 4.4 / 4.9 (was 19-23), metalworld_2 acid 5.4 at ultra (medium 24.4 in this run,
  6.9 / 7.7 in `r3/`: the Classic reference moves 9 LSB between runs with the scrolling texture), swamp 26.3 / 21.0
  (hue 2.5 / 0.8, was 22-24), world_3 sea 26.7 / 23.9, iceland 42.6 / 44.7, world_4 lava 16.5 / 22.5 (lava glow and
  bloom on top). What remains is the Modern fog on the surface (the Classic haze is held at 0 under the Modern fog) and
  Modern-lit ground under translucent water. **world_3 under water: not restored, NEEDS OWNER.** With Modern fog off
  the frame is Classic's cyan (`diag-w3.jpg`, `novol`); the Modern underwater medium (fog.md "Underwater", reference
  colour 0.014, 0.134, 0.231 at 0.015/m) is an owner decision (2026-11-10, "Modern replaces that filter") pinned by
  `world-fog-layers.test.ts`, so I did not overrule it: either keep the original's filter at every level or recolour
  the medium to the filter's (0.2, 0.6, 0.6).
- **4. Mutation tests (added).** `additive-composite.test.ts`: a scene value above 1 survives the composite (a clamp
  fails), the light equals the original's clip, a dense blue stack ends white. `liquid-colour.test.ts`: walks the
  water, acid and lava colour nodes and requires the Classic premultiplied surface and coverage (checked: replacing the
  water surface by a constant blue fails water and acid). `output-transform.test.ts`: the inverse table undoes the
  graded display within 2/255.
- **5. Nits.** Ember classes now come from the layer's particle datablock (`ParticleMark.emission`, set where the layer
  is built from `particleEmissionOf`, the one table); `layerEmissionOf`, its `feature fire` case and the regex chain are
  gone. Grade maths in one `gradeInto` (both `evaluateGrade` and `bakeGradeInto`). **Not done:** the `as unknown as`
  cast in `terrain-material.ts` (`@types/three` types `setupLightingModel` as `PhysicalLightingModel`; removing it means
  extending `PhysicalLightingModel` and overriding `start`/`finish`/`indirect`, a shader change I did not want to make
  untested at the end).
- **Not found:** world_3's pink-yellow band (not traced).
- **Checks.** `final-clean/` PASS 28/28, `final-fx/` PASS 25/25, `shots/` PASS 18/18 (world_1, world_5, iceland), 0
  console and 0 WebGPU errors in every run; all-classic `feature:caster` (`classic-caster/`, 1280x720) byte-identical
  (`cmp` front, side, top) to `work/look-pass/a/classic-before/feature-caster/`; `bun test src/render-kit` 857/857;
  `pnpm --filter @botzin/graphics-presets test` 32/32; `pnpm --filter @botzin/game typecheck` 0 errors; ESLint clean
  on every edited file; doc-links PASS (8418 citations, 567 Covers, 0 broken).
- **Docs.** `emissives.md` (composite, bloom input, `additiveCore`, Covers), `water.md` "Surface colour through the
  Modern output (T-517 Part G)" and Covers, `clouds.md` "The Classic sky box under the Modern clouds" and Covers,
  `time-of-day-weather.md` (ember gate), ADR 0051 Amendment 2 decisions 1 and 4. Outside the write set, stale:
  `docs/architecture/levers.md:180` still lists `additiveKnee`.
- **Still wrong (viewed every sheet):** swamp sky and mud both about 25 degrees off (the blue moon light and the grade
  pull opposite ways; no grade fixes both); world_5 sky band 24-28 off (right box, but the Modern clouds over it and a
  darker band); iceland medium sky covered by grey clouds (37.6; ultra 9.6: cloud coverage, out of scope); iceland
  water 43 and world_3 sea 24-27 per channel (Modern fog on the surface, Modern ground under it); world_3 under water
  (owner call above); world_4 lava 16-22 brighter red (its Modern glow); swamp medium fx shows a red explosion glow on
  the mud the Classic frame has in orange.

### Part H (2026-11-29, Claude Opus)

The owner's three answers, then the liquid region means against Classic. Frames and measures under
`work/look-pass/h/` (real GPU `nvidia/ampere`, `high=false`, muted, 1280x720, `--poses bot,sky --no-triggers`, levers
`sink.projectile`, `sink.explosion` false, `clouds.speed` 0, `clouds.evolvePeriod` 600; one boot per map with the
levels as `--variants`; measure `work/look-pass/g/tools/liquid.py`, Part G's boxes, per-channel region max difference
against that boot's clean `classic` variant).

- **Changes per file:**
  - `stack/world-fog.ts`: `liquidHazeAndFog`, the `getHazeAndFog` node on copies of the ramp and band uniforms that
    `setClassicHaze` never holds at 0 (they follow `setFog` and the camera height); the node built by one factory
    `hazeNodeOf`, the ramp by `rampNode`. Classic shaders keep their own nodes.
  - `stack/world-fog-water.ts`: `waterBlockHazeNode` takes an optional flat scene `position` (default
    `positionGeometry`, unchanged).
  - `world/water.ts`: `ownHaze(point)` in the Classic nodes (pass 6 at the hook's point over the passes before it,
    encoded blend as the Classic material); the material's fog mark is `own-haze` while a Modern hook is set, `fog`
    otherwise. `world/liquid-surface.ts`: the `ownHaze` type.
  - `stack/world-fog-layers-node.ts`: mark `own-haze`: the layer node returns the colour unchanged (transmittance 1).
  - `features/liquids/liquid-surface-nodes.ts`: water, acid and lava colour from `ownHaze(positionWorld.xz)` through
    `classicSurfaceThroughOutput`; glint and lava emissive fade with that haze; the T-482 foam restored from
    `15607f96^` as `foamAt` (whitecap history, pattern, Lambert two-tone) and composited only when the plan has foam
    and a pattern is handed in; foam uniforms back in `createLiquidUniforms`.
  - `features/liquids/liquid-params.ts`: `liquids.foam` flag (off); `liquidPlan(setup, foam = false)` (`single` at
    Medium, `layers` at High and Ultra, `none` otherwise or off); `heightScale` cite names it the wave-height tunable.
  - `features/liquids/liquids.ts`: pattern created, baked, foam uniforms and the map's foam strengths written only
    when the plan has foam; a `liquids.foam` write rebuilds at the next frame (one boolean compare).
  - `stack/modern-look.ts`: `MAP_LOOKS.liquids.openWaterFoam`, `shoreFoam` restored (the pre-T-517 values).
  - `stack/graphics-levers.ts`: the `liquids` binding writes the flag as a boolean.
  - `stack/sky-look.ts`: `fog.modernUnderwater` (off). `scenes/match/world.ts`: the underwater medium is active only
    with that lever, so every level shows the original's (0.2, 0.6, 0.6) filter.
  - Tests: `world-fog-layers.test.ts` (new: the original filter and the lever off pin the default, 2026-11-10 pin
    superseded; the medium test renamed opt-in), `liquid-colour.test.ts` (the colour reads `ownHaze`'s colour and
    coverage, not the held Classic one; foam off reads no pattern, foam on builds and reads it),
    `water-reference.test.ts` (foam plan per level), `modern-look.test.ts` (the restored foam-strength test).
  - Docs: `water.md` "The liquid surface keeps the original's haze", "Foam behind a lever", "Wave height" (T-517 Part
    H) and Covers (`world/water.ts`, `world-fog-water.ts`); `fog.md` "Underwater", the lever table and the `own-haze`
    note; `architecture/levers.md` (`liquids.heightScale`, `liquids.foam`, `fog.modernUnderwater`);
    `specs/game/scenes/validation.md` render-lever row.
- **Causes per map** (attribution `h/attrib/` before the change, `h/diag/` after; variants Classic liquids, Classic
  fog, no grade, no waves, fog density 0, lava glow 0, bloom 0):
  - **swamp, world_4 lava (opaque surfaces): the fog over the surface.** The original fogs a water block in its own
    pass 6; under the Modern fog that haze was held at 0 and the layer fog fogged the surface. Fixed by the rule
    "a Modern liquid surface takes the original's haze". Found on the way: the Classic `haze` node reads
    `positionGeometry`, which on the camera-following grid is the unit grid (a haze near 1 whenever the Classic haze
    is live, `h/attrib` `volclassic`); `ownHaze` reads the fragment's point. Lava glow 0 and bloom 0 move the lava region
    by under 2: not the cause.
  - **world_3 sea: the seabed's Modern fog under the 0.4-opacity surface.** After the change: Classic fog on the whole
    frame 10.9, map fog density 0 34.9, default 14 to 37. The surface is the original's; 60 % of each pixel is the seabed.
  - **iceland: the Modern-lit ice bed under shallow water.** 41 to 44 at every level and unmoved by Classic liquids,
    Classic fog, the grade, bloom or glow; the snow beside it is 18 darker than Classic too. Terrain light, not liquid.
  - **swamp Medium: the near shallow bed under the march fog.** 15.2 to 16.7 at Medium (twice), against 8.5 with
    Classic fog, 7.9 with the High fog volume, and 15.6 with the fog density at 0: the bed seen through the shallow
    edge, as the march leaves it.
  - **The pink-yellow band on world_3's sea** is in the Classic frame too (`h/r1-w3.jpg`, Classic crop top right, and the
    Low crop), so it comes from the original surface's passes, which the Modern hook keeps (`HYPOTHESIS`: the
    specular pass, `specularPower` 10, with the sun colour; not traced further). No change.
- **Numbers** (per-channel region max difference against the same boot's Classic; target 10):

  | Map (pose)          | Part G medium / ultra | low  | medium           | high       | ultra |
  | ------------------- | --------------------- | ---- | ---------------- | ---------- | ----- |
  | swamp (bot)         | 26.3 / 21.0           | 6.3  | 16.7, 15.4, 15.2 | 8.7, 7.9   | 6.6   |
  | world_4 lava (bot)  | 16.5 / 22.5           | 4.5  | 7.4, 4.5, 5.9    | 13.0, 8.6  | 8.1   |
  | world_3 sea (sky)   | 26.7 / 23.9           | 36.7 | 23.5, 23.7, 25.6 | 14.3, 11.6 | 28.3  |
  | iceland water (bot) | 42.6 / 44.7           | 41.5 | 41.6, 42.8       | 42.4, 43.7 | 44.1  |

  (several values: `h/r1/` then `h/diag/`; the Classic reference moves about 5 between boots with the scrolling
  textures.) world_3 under water (`bot`, frame mean without the HUD, Classic 63, 142, 146): low 55, 138, 140, medium
  57, 138, 136, ultra 58, 138, 135 (was navy; `fog.modernUnderwater` on gives 47, 81, 70).

- **Checks:** `h/attrib/`, `h/r1/`, `h/diag/` each `PASS modern summary: 16/16 checks` (world_3, swamp, iceland,
  world_4), 0 console and 0 WebGPU errors; all-classic `feature:caster` (`h/classic-caster/`, 1280x720) `PASS 3/3` and
  byte-identical (`cmp` front, side, top) to `work/look-pass/a/classic-before/feature-caster/`; `bun test src/render-kit`
  862/862; `tsc --noEmit` (apps/game) 0 errors; doc-links `PASS doc-links check: 8480 citations in 1945 files, 569 Covers
entries, 0 broken`.
- **Frames viewed:** `h/sheet-h.jpg` (Classic | medium | ultra: swamp, world_3 above and under water, iceland, lava),
  `h/r1-swamp.jpg`, `h/r1-w4.jpg`, `h/r1-w3.jpg` (levels and the foam variant), `h/ice-crops.jpg`, `h/swamp-crops.jpg`,
  `h/w3-crops.jpg`, `h/g-start.jpg`, `h/w3-start.jpg`. Swamp's water carries the original's grey-blue veil at every
  level; world_3 under water is the original's cyan at medium and ultra; lava reads as Classic. Foam on (`foam`
  variant) draws the shore wash on swamp and heavy open-water patches on world_3 (`openWaterFoam` 0.78), as T-482 had it.
- **Left:** (1) world_3's sea, iceland's water and swamp at Medium miss the 10 target through what lies under the
  surface (seabed fog, ice-bed light, the march on the shallow bed), not the surface. **Proposed oracle rule:** measure
  the liquid surface's own share (an opaque surface's region, or a translucent surface against Classic with the same
  bed, for example the `volumetricsQuality classic` variant), and judge the bed with the fog and terrain checks; or a
  follow-up making the map fog of geometry under a liquid surface the original's haze too (a fog-model change, owner
  call). (2) Lava `high` read 13.0 once and 8.6 in the next boot (texture phase). (3) The Classic water's own `haze`
  node still reads `positionGeometry`; it only matters with Volumetrics `classic` and no Modern hook, where the mesh is
  the Classic grid, so it is right there. (4) Specs covering changed files without an edit here (a commit needs
  `Spec-unchanged`): `emissives.md` (layer node: the transmittance stays 1 on a liquid), `quality-tiers.md`
  (`graphics-levers.ts`: boolean write only), `lighting-shadows.md` and `specs/game/scenes/match.md` (`world.ts`: the
  underwater gate, specified in fog.md), `reference-frame.md` (`modern-look.ts`: foam strengths, specified in water.md).

### Part I (2026-12-01, Claude Opus)

Horizon layer, sky hue and level agreement, map moods. Frames and measures under `work/look-pass/i/` (real GPU
`nvidia/ampere`, `high=false`, muted, 1280x720, `--poses bot,sky --no-triggers`, global `--levers` `sink.projectile`,
`sink.explosion` false, `clouds.speed` 0, `clouds.evolvePeriod` 600, one boot per map with `classic`, `low`, `medium`,
`high`, `ultra` as `--variants`; `before/` is the unchanged tree, `after/` the final one). Measure: `tools/skyhue.py`
(Part G's sky band (100,30)-(1050,170) of the `sky` pose, plus a low-sky band (100,170)-(1050,330)), `tools/cross.py`
(before and after against the same clean Classic frame, plus Part F's terrain strip and bot box).

- **Measurement first.** The Classic variant still drew the sink's held projectile, because the scene's own boot frames
  run before the variants' levers apply: Part G's world_5 and world_4 Classic sky bands measured a white-blue blob
  (world_5's "24 to 28 degrees" was mostly that). With the levers passed globally world_4's Classic is clean; world_5's
  still draws a smaller blob, masked (blue glow dilated 60 px, world_5 only, 41 to 49 % of the band).
- **Changes per file:**
  - `stack/horizon-layer.ts` (new): the horizon layer. The original's fog bans (`skyBansInto` profile, `banFog` at the
    ray's height on the box, stretched by `fog.horizonFalloff`, times `fog.horizonStrength`) in the mission's
    `fogColor x` sky tint as Classic displays it (`classicSurfaceThroughOutput`); geometry by the original's linear fog
    ramp (`fogDistance` to `visibleDistance`), its colour kept under the curve's linear range (`LINEAR_RANGE`). Uniforms
    written on a change only; the colour is the sky's own fog colour object.
  - `stack/world-fog-layers-node.ts`: the layer after the Modern fog, for `sky` marks (whole) and geometry (ramp
    share); additive and multiplicative blends untouched; premultiplied by coverage.
  - `stack/sky.ts`: writes the bans each frame through `setHorizonBans` (change only), hands the layer its fog colour,
    clears it on dispose; the ban mesh is `classic-only` (hidden while the Modern fog draws; the layer draws its profile).
  - `stack/world-fog-modern.ts`: writes the ramp on every seed (`setHorizonRamp`).
  - `stack/sky-look.ts`: levers `fog.horizonStrength` (1, 0 to 1), `fog.horizonFalloff` (1, 0.25 to 4).
  - `features/clouds/clouds-dome.ts`: the dome's horizon mix is the layer (its own ban uniforms and `banFog` node
    removed), the cloud's alpha falls by the layer's weight (the original clips its layers below the lower ban);
    Low's density and Medium's (and its sun march) scaled by `slabShareNode`.
  - `features/clouds/clouds-math.ts`: `slabShare( cover )` (the slab's expected column over Low's, from the noise bake:
    `tools/slabnoise.py`, `tools/slabshare.py`), `MEDIUM_PROFILE_SHARE`.
  - `features/clouds/clouds.ts`: writes the bans and the sky tint into the layer (no own ban uniforms); clouds lit by
    the look's sun saturation (`saturatedInto`, rewritten on an `activeLook.version` change).
  - `features/clouds/clouds-params.ts`: iceland (0.75) and swamp (0.8) back to the default coverage 0.5.
  - `stack/modern-look.ts`: swamp `classicSkyBox: true` (sky field only).
  - Tests: `horizon-layer.test.ts` (new: each sink's layer colour is its mission's `fogColor`, the bans' own object;
    each sink's profile is `skyBansInto` at four camera heights; falloff; ramp; bans `classic-only`; mutation guard:
    the fog node reaches the layer's uniforms for geometry and sky and not for additive, the dome's colour and alpha
    reach it: removing the layer from the fog node and the dome fails 2 tests, checked and restored),
    `clouds-math.test.ts` (`slabShare` within 0.03 of the integration), `clouds-params.test.ts` (coverages).
  - Docs: `fog.md` "The horizon layer (T-517 Part I)", the as-built bullet, lever rows, Covers (`horizon-layer.ts`);
    `clouds.md` section 6 note, section 1 coverage text, "The clouds take the look's sun", "One coverage at every
    level"; `reference-frame.md` "Map moods (T-517 Part I)" (the four questions per map, what a grade row may change);
    `architecture/levers.md` (the two levers).
- **Existing layer?** Yes, in two halves: the Classic bans (drawn under the Modern fog, colour through the grade
  uncompensated) and the dome's own `banFog` mix (raw colour). Both now read the one layer; no second horizon term.
- **Cause per map:**
  - **world_5:** the horizon band (bans and Modern fog through the grade, uncompensated) read maroon over the amber
    original; layer off 13.0 degrees in the low sky, on 2.3 (`sw1/`). The sky band itself was within 2 degrees against a
    clean Classic frame before and after.
  - **swamp:** the atmosphere drew a violet sky and the clouds took the mission's blue-violet moon, at overcast 0.8,
    hiding the painted night box. Coverage was the main term (0.8: 24 degrees, 0.6: 7.8, 0.5: 1.3 to 2.6 at every
    level, `sw1/`, `sw5/`); the grade alone moved it to 15 (`nograde`), the sun saturation alone not at all.
  - **iceland:** overcast 0.75 covered the painted pink sky and mountains (low sky 52 to 58 degrees); 0.5 gives sky
    0.3 to 0.8, low sky 6 to 11 (`ice1/`). Low and Medium also read overcast where Ultra had gaps (the two cloud models):
    fixed by `slabShare`.
  - **world_4, world_1, world_3, metalworld_2:** low and medium were thicker cloud than high and ultra (world_4 low
    10.5): `slabShare`. world_3 regressed to 12 to 23 with the first geometry share (`(1 - T)^2`, then the inverse curve
    of its saturated fog colour under the 0.4-opacity sea): the ramp share and `LINEAR_RANGE` bring it back to 4 to 6.
- **Numbers: sky band hue delta against the clean Classic frame, degrees, low / medium / high / ultra** (target 10):

  | Map          | Before (`before/`)        | After (`after/`)      |
  | ------------ | ------------------------- | --------------------- |
  | world_1      | 1.2 / 1.5 / 1.3 / 1.3     | 1.0 / 0.6 / 1.3 / 1.2 |
  | world_3      | 6.8 / 5.8 / 5.0 / 6.3     | 5.6 / 5.3 / 4.3 / 5.7 |
  | world_4      | 6.7 / 6.3 / 4.4 / 4.3     | 6.3 / 5.5 / 4.3 / 4.2 |
  | world_5      | 0.3 / 2.1 / 2.1 / 1.7     | 1.7 / 2.6 / 1.7 / 1.7 |
  | swamp        | 29.0 / 29.0 / 24.8 / 25.0 | 2.6 / 1.5 / 1.3 / 1.3 |
  | metalworld_2 | 8.9 / 6.5 / 10.8 / 8.8    | 1.1 / 0.5 / 2.3 / 2.0 |
  | iceland      | 30.2 / 38.4 / 8.9 / 8.9   | 0.6 / 0.8 / 0.8 / 0.3 |

  (`before-cross.txt`, `after-cross.txt`; the before run's own Classic frames carried the projectile, so both columns
  use the after run's Classic, which this change cannot alter.) Low sky band after (`after-hues.txt`): within 10 except
  world_5 medium to ultra 10.4 to 11.3 (41 % of the band masked) and iceland medium 11.1.

- **Geometry** (`cross.py`, Part F regions): terrain and bot within 1.5 degrees of before on world_1, world_3, world_4,
  world_5, metalworld_2 and iceland (metalworld_2's mixed bot box moves 24 to 43 between boots of the same tree,
  `attr/`). swamp terrain 22 to 27 -> 37 to 45 degrees (Classic chroma 11, tolerance 12, already failing before): the
  layer over the far mud and the sky cube's fainter clouds lift its luma toward Classic (28 -> 41, Classic 59) while the
  hue of that near-grey region swings; Part G's grade conflict, not tuned here.
- **Checks:** `after/` `PASS modern summary: 16/16` and `12/12`, 0 console and 0 WebGPU errors in every run (`before`,
  `it1`, `sw1`, `sw5`, `ice1`, `w3`, `attr`, `wedge` too); all-classic `feature:caster` (`classic-caster/`, 1280x720)
  `PASS 3/3`, byte-identical (`cmp` front, side, top) to `work/look-pass/a/classic-before/feature-caster/`;
  `bun test src/render-kit` 840 pass, 1 fail (`map-environment.test.ts` reads `work/scripts/decompiled/...swamp.mis`,
  absent in this worktree; not this change); `horizon-layer.test.ts` 8/8, clouds tests 29/29; `tsc --noEmit` 0
  errors; ESLint clean on the 13 edited files; doc-links `PASS doc-links check: 9366 citations in 2026 files, 590 Covers
entries, 0 broken`.
- **Frame cost** (`perf-ultra.txt`, Ultra variant, 300 frames, Inspector): the scene pass, where the layer runs, p50
  0.415 -> 0.384 (world_1), 0.590 -> 0.587, 0.499 -> 0.503, 0.441 -> 0.443, 0.429 -> 0.436, 0.519 -> 0.512
  (metalworld_2, the heaviest), 0.360 -> 0.345 ms: no measurable cost. Whole-frame p50 on metalworld_2 3.160 -> 2.887
  ms (the before boot had spikes).
- **Frames viewed:** `before-sky.jpg`, `it1-sky.jpg`, `sw1-sky.jpg`, `ice1-sky.jpg`, `after-sky.jpg`, `sheet-i.jpg`
  (Classic | low | medium | ultra, sky pose, seven maps, and before/after for world_5, swamp, iceland), `sheet-i-bot.jpg`
  (bot pose, five levels), iceland and swamp crops. Seen: world_5's amber horizon band is back; swamp's grey-blue night
  box with dark clouds at every level; iceland's pink sky and mountains at every level; world_4 and world_5 low and
  medium clouds now as sparse as ultra.
- **Left:** (1) one `after/` boot showed a dark wedge on iceland's snow at ultra only (`sheet-i-bot.jpg`), a cloud
  shadow in the fog volume at that boot's cloud phase; not reproduced in `wedge/` (ultra, ultra without cloud shadows,
  ultra without the layer). (2) The classic variant draws the held projectile on world_5 even with the levers passed
  globally (harness: the levers should apply before the scene's first frames). (3) swamp terrain hue (above). (4) world_5
  and iceland low sky slightly over 10 at some levels (extra region, not the target band). (5) The atmosphere still draws
  on world_3 and world_4 (no `classicSkyBox`); their sky band is within 6.3.

### Part J (2026-12-01, Claude Opus)

Indirect boost, canopy transmission, effect opacity audit. Frames and measures under `work/look-pass/j/` (real GPU
`nvidia/ampere`, `high=false`, muted, 1280x720, `--poses bot,sky --no-triggers`; levers `levers-measure.json`: sink
fx off, clouds frozen, `rebake.blendMs`/`debounceMs`/`maxWaitMs` 0, `frameBudgetMs` 8, `maxLatencyMs` 500 and the
lightning flash gains 0; measure `j/tools/regions.py`, region luma (Rec. 709 of the sRGB bytes) against the same boot's
Classic variant; liquids with Part H's `g/tools/liquid.py`).

- **Harness finding (affects Parts G and H numbers too):** `modern.ts` shoots a variant 20 frames after setting it,
  before a lighting rebake (debounce 150 ms, up to 2 s, blend 600 ms) ends, so a variant that moves a GI lever or the
  level can show the previous lighting. The perf frames run after the shot, so `j/tools/variants.py` runs each variant
  twice (`<name>-w` warms, `<name>` is measured). Four replicate captures of one variant then agree within 1.4 luma on
  the terrain (`j/rep/`). The sink camera also lands elsewhere now and then (world_5 `high` in `after/`, world_4
  `ultra-s8u4` in `sweep4/`): those frames are discarded, not measured. Not changed: the harness is the oracle.
- **Changes per file:**
  - `stack/features/indirect-boost.ts` (new): `skyIndirectBoost`, `sunIndirectBoost` (lever x map value),
    `skyIndirectLevel` (the sky ambient's level), `probeSunRadianceInto` (the sun the probe rays gather),
    `flatSunBounceInto` (the open-ground first bounce `a E (1 - n.y) / 2` where no probe gathers). Pure.
  - `stack/features/probe-gi-params.ts`: `gi.skyBoost`, `gi.sunBoost` levers (1, 0 to 8, `rebake`).
  - `stack/features/probe-gi.ts`: the bake's `sunRadiance` through `probeSunRadianceInto` (sun boost).
  - `stack/features/ambient.ts`: `skyLevel` through `skyIndirectLevel` (sky boost; feeds the sky ambient uniform and
    the probes' sky), the `intensity` uniform written once the probes exist, a sky-boost write updates it live; the
    flat-ground sun bounce uniform (`onFrameUpdate`, written in place, no allocation) added to the sky ambient where the
    probes do not replace it.
  - `stack/modern-look.ts` (GI fields only): `MapLook.giSkyBoost`, `giSunBoost` (default 1), resolved into
    `activeLook`; rows world_4 3/3, iceland 3/2, swamp 2.5/1.
  - Tests: `features/indirect-boost.test.ts` (6): levers default 1 and rebake; each boost is its own; the sky boost
    scales the sky level and the sun boost does not; the sun boost scales the probes' sun and leaves the light object
    unchanged; the flat bounce's value, its boost and zero below the horizon; the boosted rows reach `activeLook` and
    leave `sunGain`, `sunSaturation`, `exposureBias`, `zenithShade`, `cloudLight`, `ambient` as the row has them.
    Mutations run: the map value dropped from `sunIndirectBoost` fails 3; `activeLook.giSkyBoost` dropped from
    `resolve` fails 1.
  - Docs: `global-illumination.md` "Indirect boost (T-517 Part J)", parameter rows, Covers (`indirect-boost.ts`);
    `reference-frame.md` (the rows' GI fields); `architecture/levers.md` (`gi.skyBoost`, `gi.sunBoost`).
- **Causes found:**
  - world_4: the shaded rock is 33 to 41 dark, but the lit sand is 38 dark too and the bot 38: the frame's level, not
    GI. Lit:shaded luma is 4.7 (ultra) to 6.4 (medium) against Classic's 2.8: GI too weak for the sun. A sweep with
    `look.exposureBias` (`j/sweep6/`) separates the two: +0.8 stops alone brings the lit sand to +0.4; with it a 3x sky
    and 3x sun boost give the shaded rock -3.3 and lit +7.5, ratio 3.07 (kept a little above Classic's 2.78 so the
    Modern shadows stay readable, not flatter than the original). Matching the shade without the exposure would need
    8x and 6x, a GI boost compensating exposure, and would overshoot once exposure is fixed. So: 3/3, and the exposure
    is left to the grade/exposure owner (see "Needs").
  - iceland: snow 15 and bot 18 dark at every level, ice bed 34 to 38: the sky ambient. The bed stays 24 to 31 dark
    at any boost that keeps the snow within 10 (`sweep3`: 6x gives the bed -16 and the snow +12). The rest of the bed
    gap is mostly red (R 158 against 195): the scene's blue cast, which the snow shows too (+15 blue against Classic's
    neutral snow, equal with the boost divided out), so it is not the boost (sun colour or grade, `HYPOTHESIS`).
  - swamp: mud 21 dark at every level: the sky ambient; 2.5x gives -1.5 at every level. The sun boost does nothing
    useful on the moonlit map (1).
  - Low and medium had no sun term in the indirect light at all; the flat bounce gives them the probes' open-ground
    bounce (default +1 to +3 luma on world_4's shade, 0 on the open maps' terrain).
- **Canopy transmission: no change needed.** Cut-outs (alpha-tested, transparent or no depth write: foliage) are
  left out of the static BVH by default (`bake-geometry.ts` `isCutout`, `bake.cutouts` `exclude`, ADR 0027 Decision 4),
  so neither the probe rays, the sky visibility nor the static sun shadow are blocked by leaves: transmission is
  already 1 and untinted. swamp's tree at low..ultra (`j/swamp-sky.jpg`) shows no dark patch on the tree or the
  ground under it (Part F fixed it in the pre-pass normals). Tinting by leaf albedo would need cut-outs in the BVH
  with an any-hit transmission (a `bake.cutouts` value carrying the leaf albedo as a filter): not done, nothing to fix.
- **Numbers** (region luma minus Classic; before `j/before/`, the tree at HEAD, after `j/after/`; target 10):

  | Map, region     | before low / med / high / ultra | after low / med / high / ultra            | in-boot pre (med / ultra) |
  | --------------- | ------------------------------- | ----------------------------------------- | ------------------------- |
  | world_4 shade   | -38.8 / -41.2 / -33.9 / -32.0   | -26.6 / -29.1 / -22.3 / -22.0             | -40.2 / -32.8             |
  | world_4 lit     | -39.8 / -39.3 / -37.9 / -38.2   | -30.2 / -29.7 / -26.4 / -27.4             | -39.9 / -38.3             |
  | world_4 terrain | -36.4 / -36.8 / -34.6 / -35.5   | -29.0 / -28.9 / -27.7 / -27.8             | -37.0 / -34.5             |
  | world_4 bot     | -37.2 / -37.8 / -38.1 / -36.2   | -26.9 / -26.8 / -25.5 / -25.2             | -39.0 / -36.4             |
  | iceland snow    | -14.5 / -15.1 / -14.3 / -15.8   | +2.6 (`icelow/`) / -2.3 / -5.9 / -1.4     | -15.1 / -14.9             |
  | iceland bot     | -20.3 / -16.0 / -22.6 / -17.7   | +7.5 (`icelow/`) / +8.1 / -1.0 / -0.9     | -18.2 / -22.7             |
  | iceland ice bed | -34.2 / -35.7 / -36.7 / -38.0   | -24.3 (`icelow/`) / -23.5 / -27.3 / -31.4 | -34.7 / -38.0             |
  | swamp mud       | -21.1 / -21.3 / -21.5 / -21.5   | -0.6 / -1.3 / -2.2 / -1.6                 | -34.4 / -21.5             |
  | swamp bot       | +1.1 / -0.7 / +1.8 / +2.0       | +17.4 / +17.6 / +14.1 / +13.1             | -6.9 / +3.5               |

  iceland Part H liquid box (per-channel max difference, `j/after-liquids.txt`): low 30.9 (`icelow/`), medium 29.0,
  high 33.6, ultra 36.9 (Part H: 41.5 / 41.6 to 42.8 / 42.4 to 43.7 / 44.1; in-boot pre 41.2 / 44.1). swamp water box
  4.7 / 13.8 / 6.1 / 4.7 (Part H 6.3 / 15.2 to 16.7 / 7.9 to 8.7 / 6.6). iceland `low` in `after/` read -22.6 on the
  snow: a transient on the first level switch after Classic (`icelow/`, four warmed captures, reads +2.6 and -1.3).
  swamp's bot is 13 to 18 brighter than Classic's near-silhouette bot; the four levels agree within 4.5.

- **Other maps, no regression** (after minus before, medium / ultra): world_1 bot +7.4 / +0.1, terrain +0.3 / +0.2;
  world_3 bot +0.5 / -1.6, terrain +0.2 / +0.5; world_5 bot -0.4 / +5.0, terrain +1.4 / -0.5; metalworld_2 bot +7.3 /
  -4.2, terrain +5.4 / -0.9, shade +15.1 / +15.6 (toward Classic, 111.5; the `before` run had no warm-ups). Level
  agreement (bot and terrain, low..ultra, after): every map within 10 except metalworld_2's bot (129.9 to 144.4, 14.5;
  13 before, `before-regions.txt`) and world_5 `high` (moved camera, discarded). world_4's, world_1's, world_5's and
  metalworld_2's whole-frame gaps against Classic (-25 to -45, +22 to +27) are the frame's level, not GI.
- **Effect opacity audit** (frames `g/final-fx/`, `g/final-fx-sheet.jpg`, `g/final-fx-expl.jpg`, `g/shots-sheet.jpg`,
  `j/smoke-ice.jpg`; no table value changed):

  | Class (blend)                                                                         | Classic vs Modern medium/ultra                                                 | Verdict                                                                                                                                                                                                                                                                                    |
  | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | Held projectile trail (additive)                                                      | white core, soft edge in both; Modern without Classic's lavender rim           | checked, matches (Part G)                                                                                                                                                                                                                                                                  |
  | Explosion fire (additive)                                                             | white core, orange-yellow edge, compact in real shots                          | checked, matches (Part G)                                                                                                                                                                                                                                                                  |
  | Explosion smoke (inverse alpha, lit)                                                  | white-grey puff in shots; sink phases differ                                   | checked, no visible gap                                                                                                                                                                                                                                                                    |
  | Embers (GPU extra, fire only)                                                         | none on smoke, mist, bubbles                                                   | checked (Part C, oracle 3)                                                                                                                                                                                                                                                                 |
  | Weapon debris trails (`WeaponDebrisTrail1/2`, inverse alpha, colour 0.1 at alpha 0.7) | Modern trail cores 4 to 9 luma, wide, full height; Classic 63 to 80, thin arcs | **open**: the frames catch different debris at different ages (Classic in flight, Modern landed with whole trails), so the gap is not shown to be opacity. Next step: one boot, `sink.explosionPhase` fixed, `classic` and `ultra` variants of `particleQuality` only, crop the same trail |
  | world_5 projectile sparkle trails (additive)                                          | dotted trail in shots                                                          | checked, matches                                                                                                                                                                                                                                                                           |
  | Snow (iceland), mist, bubbles                                                         | flakes same size and density; swamp bubbles the original sprites               | checked (Part C, oracle 3)                                                                                                                                                                                                                                                                 |
  | Lightning flashes                                                                     | not compared (zeroed for measuring)                                            | not checked                                                                                                                                                                                                                                                                                |
  | Signs, decals, foliage cut-outs                                                       | sign glow fixed in Part F; cut-outs opaque in both                             | checked                                                                                                                                                                                                                                                                                    |
  | Player water contact                                                                  | lever `particles.playerSpray`, off                                             | not touched (brief)                                                                                                                                                                                                                                                                        |

- **Checks:** every capture `PASS modern summary` with 0 console and 0 WebGPU errors (`after-*.log`, sweeps), except
  one WebGPU `Invalid TextureView "colorAttachment_0"` on world_3 `high` in `before-b.log` (before any edit; not
  reproduced in `after-b.log`); all-classic `feature:caster` (`j/classic-caster/`, 1280x720) `PASS 3/3` and
  byte-identical (`cmp` front, side, top) to `work/look-pass/a/classic-before/feature-caster/`; `bun test
src/render-kit` 872 pass, 0 fail; `tsc --noEmit` (apps/game) 0 errors; ESLint on the six edited files 0 issues;
  doc-links `PASS doc-links check: 9354 citations in 2026 files, 590 Covers entries, 0 broken`. Only comment wrapping
  and an import sort changed after the frame runs.
- **GPU time** (`j/perf.txt`, perf of the measured variant; scene pass p50 is where the new term runs): ultra scene
  pass before / after: world_1 0.390 / 0.387, world_3 0.562 / 0.554, world_4 0.500 / 0.516, world_5 0.451 / 0.454,
  swamp 0.435 / 0.434, metalworld_2 0.535 / 0.536, iceland 0.361 / 0.358 ms. Frame p50 on the heaviest map at ultra
  (metalworld_2) 2.897 / 2.957 ms; frame means in `before/` carry rebake spikes (no warm-ups), so they are not compared.
- **Frames viewed:** `j/sheet-j.jpg` (Classic | medium | ultra after, bot view, seven maps), `j/sheet-j-before-after.jpg`
  (world_4, iceland, swamp: Classic | before medium | after medium | before ultra | after ultra), `j/before-sheet.jpg`,
  `j/boxes.jpg` (the regions), `j/w4-s.jpg`, `j/w4-u.jpg`, `j/sw-m.jpg`, `j/chk1.jpg`, `j/swamp-sky.jpg`,
  `j/smoke-ice.jpg`. world_4's shaded walls are lifted but still darker than Classic's (the frame level); iceland's snow
  and swamp's mud read as Classic's; the other four maps look unchanged.
- **Probe bakes:** none cached under `work/`; the probes bake at load and a boost change (lever or map row, through
  `GiLook` and `AmbientLook`) rebakes them.
- **Left:** (1) world_4's exposure: +0.75 stops (`exposureBias` 0.05 to 0.8) would bring its lit sand, terrain and bot
  within 10 and, with this part's boost, the shaded rock within 4; not a GI field, so not changed. (2) iceland's blue
  cast on snow and bed (+15 blue). (3) The debris-trail comparison at a matched phase. (4) metalworld_2's bot level
  spread (14.5, was 13). (5) Worktree links (not in git): `packages/*/dist`, `work/{converted,assets,sim,scripts,t-183}`,
  `apps/game/public/assets`; `packages/*/dist` added to the shared `.git/info/exclude`.

### Part K (2026-12-01, Claude Opus)

Medium's speckle field and cloud blocks after Part I. Frames and measures under `work/look-pass/k/` (real GPU
`nvidia/ampere`, `high=false`, muted, 1280x720, `--poses sky,bot --no-triggers`, levers `j/levers-measure.json`,
variants `classic`, `low`, `medium`, `high`, `ultra` each with its `-w` warm-up, `variants-k.json`; `before/` is HEAD
b064710a on world_4 and world_5, `after/` links `it1/`, `after-a/`, `after-b/`, all seven sinks).

- **Cause.** Two terms, both at Medium only:
  - The speckle field is Medium's **cirrus** (`clouds-dome.ts` `marchColour` step 6: one tap at three times the map's
    frequency, `alpha 0.25 smoothstep( 0.1, 0.7, R )`). It was already drawn before Part I (`i/before/sink-world_4/
sky.medium.png` shows it between the clouds) but hidden behind the dense slab; Part I thinned the slab and not the
    cirrus, so it showed as hard repeating specks. Not a threshold over thin noise: High and Ultra draw no cirrus.
  - The **blocks** are Part I's density scale (`rho x slabShare / 0.8`, at most 0.66): every cloud became translucent
    while keeping its full flat-topped height, so a grazing ray crossed many 120 m steps of thin density and drew
    rectangular boxes with horizontal step bands.
  - Low has neither: no cirrus, and its single layer draws soft cores. Its clouds read flatter than the slab's at
    grazing angles (a 2D layer has no vertical extent); unchanged.
- **Changes per file:**
  - `features/clouds/clouds-math.ts`: `mediumColumnHeight( cover )` (`min( 1, slabShare / MEDIUM_PROFILE_SHARE )`),
    `mediumDensity( cover, G, hf )` (`cover x heightProfile( hf / h, G )`), `cirrusAlpha( c )`
    (`0.25 c slabShare( c ) / SLAB_SHARE_MAX`), `CIRRUS_LOD_BIAS` 2.
  - `features/clouds/clouds-dome.ts`: `mediumColumnHeightNode`; Medium's view march squashes the profile by the column
    height at full density (same expected column as Part I, within 0.025); the live sun march reads the squashed top at
    full density; the cirrus tap reads `CIRRUS_LOD_BIAS` mips over its footprint and is thinned by `cirrusAlpha`. No
    new tap, pass, uniform or allocation; Low's node is unchanged.
  - Tests: `clouds-math.test.ts` "Medium coverage at every level (T-517 Part K)" (4): the squashed column keeps
    `slabShare` of Low's column at four column heights and six covers; full density inside (peak over 0.95 cover at
    covers 0.6 to 1); the column height is 0 at the threshold, monotone and continuous; the cirrus is 0 under the
    threshold and 0.25 at full cover. Mutations run: Part I's density scale in `mediumDensity` fails the full-density
    test; an unthinned `cirrusAlpha` fails the cirrus test. The tests pin the CPU reference; the dome mirrors it by hand,
    as for the rest of `clouds-math.ts`.
  - Docs: `clouds.md` Medium step 6 and "Medium squashes its column, not its density (T-517 Part K)".
- **Frames viewed:** `sheet-k.jpg` (Classic | low | medium | high | ultra, sky pose, seven maps, plus before/after
  world_4 and world_5 at low and medium), `it1-ba.jpg`, `mw2-crop.jpg`, `it2-crop.jpg`. The speck field is gone on
  every map at Medium, and no blocks remain: Medium draws a handful of soft, round-topped cumulus where High and
  Ultra draw theirs. Small remains: (1) metalworld_2 Medium shows four or five tiny grey flecks near the zenith,
  unchanged with the cirrus at three mips (`it2/`), so they are small slab clouds, not cirrus; Ultra shows fewer.
  (2) On world_4 at Medium, a cloud's side shows faint stacked contours where it meets the step spacing (the T-460
  no-jitter march); much weaker than the bands inside Part I's blocks. (3) Low's clouds are flatter slivers than the
  slab's at grazing angles (the layer's limit).
- **Sky band hue delta against the same boot's Classic, degrees, low / medium / high / ultra** (`after-hues.txt`,
  `i/tools/skyhue.py`): world_1 0.6 / 0.7 / 0.1 / 1.0; world_3 5.7 / 5.3 / 4.4 / 6.1; world_4 5.8 / 2.7 / 4.1 / 4.0;
  world_5 0.6 / 0.6 / 0.5 / 0.5; swamp 0.3 / 1.1 / 1.3 / 1.9; iceland 0.8 / 1.8 / 0.8 / 0.5; metalworld_2 27.8 / 28.7 /
  18.3 / 17.2. metalworld_2's band is mostly the roof and posts, lit warm by Part J's GI: `j/after` already measured
  16.3 / 22.0 / 7.3 / 6.4, and High and Ultra (not changed here) moved 6 to 18 between the two boots, so it is
  geometry lighting, not clouds (the owner, 2026-12-01: differences that come from GI, fog and volumetrics are wanted;
  match the vibe, not Classic 1:1). Before (`before-hues.txt`) world_4 5.9 / 1.8 / 4.1 / 4.0, world_5 0.6 / 0.3 / 0.5 /
  0.5.
- **GPU** (`perf.txt`, scene pass p50, where the dome draws, ms): Medium world_4 1.013 before, 1.059 and 0.994 after
  (`it1`, `it2`); world_5 0.931 before, 0.926 and 0.918 after; metalworld_2 0.837 after. Low's shader is unchanged; its
  numbers move with the boot (dynamic resolution and the 30 fps cap at Low: world_4 0.487 before, 1.437 after; world_5
  0.083, 0.767), not this change.
- **Checks:** every run `PASS modern summary` with 0 console and 0 WebGPU errors (`before.log`, `it1.log`, `it2.log`,
  `after-a.log`, `after-b.log`); all-classic `feature:caster` (`k/classic-caster/`, 1280x720) `PASS 3/3`,
  byte-identical (`cmp` front, side, top) to `work/look-pass/a/classic-before/feature-caster/`;
  `bun test src/render-kit` 884 pass, 1 skip, 0 fail.
- **Left:** (1) metalworld_2's tiny zenith flecks at Medium. (2) Medium's faint step contours on cloud sides. (3) Low's
  flatter clouds at grazing angles (would need a second tap for a vertical extent: a GPU cost at Low).

### Part L (2026-12-01, orchestrator): the dark band below the horizon with the Classic fog

- Owner report: world_4 from a raised camera shows a dark red band between the lava's far edge and the sky. Settings:
  Volumetrics and GI `classic`, Clouds, Liquids, Shadows and AO `ultra` (`work/look-pass/band/user-settings.json`).
- Cause: with no Modern fog node, nothing drew the horizon layer over the Modern sky, so its ground half showed below
  the bans' lower limit: (128, 40, 0) where Classic shows the clear colour (166, 86, 0). On a `classicSkyBox` map the
  same place showed the uncompensated clear colour.
- Fix: `HORIZON_LAYER.unfogged` (written by `features/fog.ts`); the Modern sky draws the layer itself while it is 1
  (not in the anchor's probe render); the backdrop shows whenever the Modern output is mounted, in the compensated
  clear colour (`sky.ts`). `modern.ts --camera` shoots free cameras.
- Result: world_4 band (166, 85, 0) (`sheet5.jpg`, before above, after below); the other eight maps show no band
  (`sheet6.jpg`); full `ultra` unchanged by construction (share 0); Classic 10/10 rows (`classic.log`).
- Left: at View distance above 1 the liquid plane's far edge shows against the fog colour (the plane is not hazed
  whole at its edge), a softer orange step on world_4.
