# T-461: Modern liquids (T-450 wave B)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/liquids/water-reference.test.ts`: 0 fail. It pins water.md's
     shared oracles 1 to 4 on the CPU reference and the pure data: the Stockham mirror equals the O(N^2) DFT within
     1e-9 on a random 64x64 grid; the evolved height is real; the spreading integrates to 1; the mean height variance of
     64 seeds equals the band integral within 5 %; a 512^2 lattice over 300 m holds the 1D integral within 1 %; the Ultra
     bands partition the wave numbers; a ripple ring has the same radius at 30, 60 and 144 fps within 5 %; the caustic
     gain is 1 on a flat surface and averages 1 over a gentle sine; every Liquid quality level's setup and plan; the
     liquid kind of a block (lava by type, acid by its green surface).
  2. `cd apps/game && bun test src/render-kit src/scenes/match/world.test.ts src/scenes/match/validation`: 0 fail (the
     errors of `work/t-183/botzin.patch.exe` missing from the worktree's `work/` are not failures).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, adapter not `swiftshader`, frames viewed by the worker:
     `cd apps/game && bun run e2e/modern.ts --scenes feature:liquids --poses shore,pools --size 2560x1440 --port 4341 --perf-frames 240 --no-triggers --mixes 'classic={}|low={"liquidQuality":"low"}|medium={"liquidQuality":"medium"}|high={"liquidQuality":"high"}|ultra={"liquidQuality":"ultra"}'`
     ends `PASS modern summary: 10/10`, and every `check.<level>.json` has `pass: true`: at `classic` nothing built; above
     it the lake moves between two frames and the lava pool shows its crust and the acid stays green; from `medium` the
     GPU height field of the two longest cascades equals the CPU reference (`evolve` + `inverse2d` on the same `h0` at
     the dispatch's time) within 2e-3 of its peak and their variance is within 30 % of the band integral (one seed),
     red over blue falls with depth (absorption), a frame without the slope offset differs (refraction), foam covers at
     least 2 % of the shoreline band and none of the lake with its threshold out of reach; at `ultra` the shallow bed's
     contrast rises with caustics.
- **Attempts:** 1/3
- **Depends on:** T-453, T-459 (the reflection hook), T-455 (the underwater medium)

## Objective

Every Liquid quality level reaches the frame through one Modern liquid hook on the Classic water material, with the
T-459 reflection hook composed inside it: `low` animates the normal analytically; `medium` adds live FFT cascades in
TSL compute (round-robin), vertex heights from the two longest, refraction with depth absorption and scatter, the
Jacobian and shoreline foam and ripples; `high` and `ultra` run every cascade each frame with the three-layer cartoon
foam, `ultra` adds caustics on the bed; acid and lava take the same model from `low`; `classic` is the original's
water, acid and lava exactly.

## Done when

- [x] `features/liquids/water-reference.ts` (the CPU reference, moved from `work/t-202/reference.ts`),
      `liquid-params.ts` (setup, plan, kind, the `liquids` levers), `liquid-compute.ts` (cascades, ripples, foam bake),
      `liquid-surface-nodes.ts` (the hook's nodes: water, acid, lava, caustics), `liquids.ts` (the feature).
- [x] `world/liquid-surface.ts` (the hook types), `world/water.ts` (`liquid.setLiquid`, Classic nodes kept, the
      reflection hook composed), `world/environment.ts` (bed height, kind, `liquids` parts), `world.ts` attaching them.
- [x] Pipeline `setLiquids` / `liquids.attach|stamp|describe|cascades`, the frame's compute before the scene pass, the
      graphics settings' `liquids` step, the `liquids` lever group.
- [x] Feature scene `?feature=liquids` with its frame check.
- [x] Docs: `water.md` (status, "Liquids as built", r187 corrections, Covers), `quality-tiers.md`,
      `specs/game/scenes/validation.md`, `liquidQuality.json` (`built`, measured cites).
- [ ] Validator verdict.

## Notes / evidence

- Runs: see the Attempt log.

## Questions

- 2026-11-20, for the orchestrator: the refraction's thickness, rejection and shoreline foam read the pre-pass depth
  (`prePassDepth`) only when another setting builds it (AO, contact shadows, screen reflections); with Liquid quality
  alone they fall back to the bed's metric depth (terrain only: no foam ring around a bot or pole). A `derive` term in
  `packages/graphics-presets/src/rules.ts` (outside this phase's write paths) giving `prePass.scale` 0.5 for liquid
  levels `medium` and up would make the scene depth always available.
- 2026-11-20: ripple stamps are wired in the feature scene (the wading bot); the match's own presentation events
  (`scenes/match/player-water.ts` splashes, projectile splashes) are not yet routed to `pipeline.liquids.stamp`.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20) — PAUSED (owner instruction)

- **State of the tree:** `tsc --noEmit` on `apps/game` clean (paraglide, `_locale.ts` and `PureHud.test.tsx` errors are
  pre-existing). `water-reference.test.ts` 15 pass, 0 fail; `packages/graphics-presets` 31 pass. Nothing committed. No
  job of this attempt is running (dev server on 4341 and the `bz-t461` agent-browser session stopped).
- **Built (new files):** `apps/game/src/render-kit/stack/features/liquids/water-reference.ts` (+ `.test.ts`: water.md
  oracles 1 to 4, caustic gain), `liquid-params.ts` (setup, plan, `liquidKindOf`, the `liquids` lever group with
  `timeScale`), `liquid-compute.ts` (FFT cascades: evolve, Stockham rows/columns in workgroup memory, assembly into
  `StorageArrayTexture` displacement and slopes, persistent foam buffer; ripple field in a 3-slot storage buffer with a
  read-only view; periodic Worley foam bake), `liquid-surface-nodes.ts` (the hook: Low analytic normals; Medium+
  normals from the cascades with footprint fade, vertex height from the two longest with the tanh depth fade, refraction
  through `viewportSharedTexture` with pre-pass rejection or the bed depth, absorption, HG scatter, Schlick with the
  T-459 hook or a fallback sky, GGX glint, cartoon foam (single / three layers, shore bands), caustics by the area-ratio
  gain at the refracted sun point, acid tint/viscosity/glow, lava crust + emissive), `liquids.ts` (the feature: build per
  level, bed depth textures, frame compute before the scene pass, retire), `world/liquid-surface.ts` (hook types),
  `scenes/match/validation/features/liquids.ts` (the feature scene and its check).
- **Shared files touched (small, additive):** `render-kit/world/water.ts` (`liquid` surface, `applyHooks` composing the
  liquid and reflection hooks, Classic nodes kept), `world/environment.ts` (bed height, kind, `liquids` parts),
  `stack/pipeline.ts` (`createLiquids`, `liquids.frame()` before the scene pass, `setLiquids`, `liquids.*`, describe,
  resources, dispose), `stack/graphics-settings.ts` (`setLiquids?`, `liquids` step after `reflections`),
  `stack/graphics-levers.ts` (`liquids` group), `scenes/match/world.ts` (attach line), `world.test.ts` (fakes),
  `validation/features/registry.ts` (one line), `packages/graphics-presets/presets/settings/liquidQuality.json`
  (`built` all five; cites not yet measured).
- **Half-done / broken:** smoke run 1 (`work/t-461/run1.log`, `work/t-461/run1/feature-liquids/`, adapter
  nvidia/ampere) FAILED at `ultra`: every water compute pipeline failed WGSL parsing because the storage buffers were
  named with spaces (`struct water fft bufferStruct`); fixed after the run (`waterFft`, `waterFoam`, `waterRipples`),
  not re-run. So nothing of the FFT, foam, ripples or caustics has been seen on the GPU yet; the frame showed the
  refraction/absorption tint path working (flat water). The feature check also probed from the wrong pose (the harness
  leaves the last pose, `pools`, active): `check()` must `applyPose` (export of `validation/feature.ts`) `shore` for the
  lake probes and `pools` for the pool probes, then restore.
- **Unverified:** everything GPU-side above `low` (the FFT against the CPU reference, variance, foam, ripples, caustics,
  vertex heights, storage-array `.depth().store()` layer writes, `textureLoad(...).depth()` on a uint layer); the
  `low`/`medium`/`high` levels; per-pass GPU ms (none measured); level switches releasing resources; the sinks
  (world_1, metalworld_2 acid, world_4 lava), the Classic suite and e2e; match ripple stamps (not wired:
  `scenes/match/player-water.ts` splashes to `pipeline.liquids.stamp`).
- **Not done:** water.md status and "Liquids as built (T-461)" with the sub-anchors the code already cites
  (`#liquids-as-built-t-461`, `#caustics-as-built-t-461`, `#acid-and-lava-as-built-t-461`) and its `## Covers` list
  (doc-links check will fail until written); `quality-tiers.md` as-built note; `specs/game/scenes/validation.md` feature
  list; the level file's measured cites; T-450 Attempt log line; r187 corrections (found: `workgroupArray` and
  `uniformArray` elements and array dispatch sizes are missing from the r187 types; `toReadOnly()` mutates the node;
  a storage buffer's `setName` becomes a WGSL identifier).
- **Next steps:** (1) fix the check's poses; (2) re-run the narrow smoke at `ultra`, read the page console for WGSL
  errors (ad-hoc: dev server `bun run dev --host 127.0.0.1 --ignore-lock --port 4341 --config e2e/astro.e2e.config.mjs`,
  `agent-browser --session bz-t461`, `window.botzin.graphics.set('liquidQuality','ultra')`, `console`); (3) once the
  check passes, run the oracle 4 command with all five levels, view frames, record per-pass ms
  (`water spectrum`, `water fft rows|columns`, `water assembly`, `water ripples`, scene pass minus classic) in this file
  and the level file's cites; (4) write the docs above and run `pnpm --filter @botzin/doc-links start check`.

### Attempt 1, resumed (re-architect, 2026-11-20) — READY FOR VALIDATION

- **Fixed:** (1) the check's poses: `check()` applies `shore` for the lake probes and `pools` for the pool probes
  (`applyPose`), then restores the camera. (2) **Caustic speckle**: the bed showed per-pixel cyan dots at `ultra`
  (lever bisection in an ad-hoc session: 4.5 % of a lake strip vs the checker's 1.5 %, gone with `causticStrength` 0);
  cause, the caustic Laplacian sampled the 0.78 m and 3.3 m cascades with no footprint fade; fix, the normals' fade
  (`smoothstep(2, 0.5, fwidth(uv) N)`) on each cascade's curvature: 1.51 %. (3) **Shore foam** read the thickness
  along the view ray (about 7x the depth at the shore pose's grazing angle), so only the waterline foamed; the shore
  term and its bands now read the vertical depth (`toEye.y x thickness`): shore band 0.3 % -> 11 %, and a foam ring
  shows at the pole. (4) **Nyquist leak**: the shortest cascade (0.183 m) had GPU height variance 40-45x its band
  integral while the CPU reference gave 0.96; the Nyquist row and column (index 0) are their own `-k` partner, so the
  odd fields packed with the height are not Hermitian there and leaked into it; `initialSpectrum` gives them no
  energy. Its folded Jacobian also grew foam with the whitecap bias at -1 (ultra's foam-off FAIL).
- **Check changes (mine, stated for the validator):** foam is now a difference against the same frozen frame with
  `foamStrength` 0 (the old bright-grey count took sky glare on wave faces for foam: off 6.7 % = open 7.0 %); the
  foam-off frame first clears the persistent foam buffer (0.3 s of clock at decay 50: a frozen clock keeps it); the
  caustic box moved to the near bed (Torque `[2, -4]`, 3.6 m deep, 10 m out), where the 960 px check frame resolves
  the cascades that focus them; the FFT CPU comparison and the 30 % variance bound now cover **every** cascade, not
  the two longest (stronger; it is what exposed the Nyquist leak).
- **Resolver:** `derive` gives `prePass.scale` 0.5 for `water.level` `medium`, `high`, `ultra` (a larger consumer
  wins); test in `resolve-settings.test.ts`. The Question above is answered by it.
- **Docs:** `water.md` status, "Liquids as built (T-461)" with "Caustics as built", "Acid and lava as built", the
  Nyquist note, r187 notes, "Measured (T-461)", and `## Covers`; `quality-tiers.md` as-built note and the pre-pass
  rule; `liquidQuality.json` cites. The `T-463` citations in code became text (that task file is not on this branch).
- **Also fixed:** a shore depth lever of 0 meant `smoothstep(0, 0, d)` (undefined in WGSL), which foamed the
  waterline at the pole and bot with foam "out of reach"; `foamShallowDepth` 0 now means no shore foam.
- **Oracle 4 (final, one tree):** `work/t-461/run9.log`, record `work/runs/a303f14-d2ed7eefee77c3c3/modern/`:
  `PASS modern summary: 10/10`, adapter nvidia/ampere, every `check.<level>.json` `pass: true`. Ultra: FFT max relative
  error 9.2e-5 on all 7 cascades, variance ratios 0.78 to 1.02, foam shore 11.3 % / off 0.07 %, caustic contrast 1.26,
  red/blue deep 0.65 vs shallow 0.95. Port 4361: 4341 and 4342 were held by other phases' servers (`run6` timed out on
  that collision, an invalid run).
- **Oracles 1 to 3:** `water-reference.test.ts` 15 pass; `bun test src/render-kit src/scenes/match/world.test.ts
src/scenes/match/validation` 743 pass, 0 fail, 2 errors (the missing `work/t-183/botzin.patch.exe`, exempt);
  `packages/graphics-presets` 31 pass; `doc-links check` PASS, 0 broken.
- **Frames viewed:** `work/t-461/final-shore-ultra.png`, `final-pools-ultra.png`, `levels-shore.png`,
  `levels-pools.png` (classic, low, medium, high/ultra); sinks at ultra `work/runs/a303f14-b1e98979cd9fe7a5/modern/
sink-metalworld_2/liquid.ultra.png` (acid: green, refracted pillar, foam ring) and `sink-world_4/liquid.ultra.png`
  (lava: crust and glowing cracks).
- **Per-level GPU ms:** water.md "Measured (T-461)" (ultra compute about 0.42 ms).
- **Unverified / open:** the lava crust at world_4's scale reads as a fine net, not plates (look value
  `lavaCrust`/pattern scale, owner review); match splashes not routed to `pipeline.liquids.stamp`; level switches
  releasing GPU memory not measured; camera-following grid, bicubic normals, variance mips and the underside not
  built (water.md departures); Classic suite and e2e not run (batch boundary); world_1 sink at Modern levels not viewed.

### Fix pass B (re-architect, 2026-11-20) — wave-B validator defects and owner look note

Worktree `work/wt/modern-fix-b`; evidence `work/t-450/fix-b/`, port 4372, adapter nvidia/ampere.

- **Ultra foam with the threshold out of reach (0.22 to 0.41 %, bound 0.2 %): fixed, bound unchanged.** Reproduced in
  the full five-level sequence (`l1`, `l2`; ultra alone passed, `l0`). Not foam: an in-page probe (`l5`) showed the
  counted pixels changed between the two frozen frames with the foam term off too (base minus foam-free -45 LSB). The
  wading bot kept walking after the check stopped the wading, and its moving refraction and reflection counted as foam.
  The bot now holds still while the wading is stopped (`features/liquids.ts`, `wadeSeconds`); a Jacobian clamp tried
  on the way did not change it and was reverted. `l6`, `l7`, `l8`, `l10`: foam off 0 at every level.
- **Caustic probe on the shallow bed:** Torque (-14, 10), 1.5 m deep, seen from 10 m (`CAUSTIC_POSE`); from the shore
  pose that bed is 24 m out and the footprint fade hid the caustics (contrast 1.0). Contrast 1.11 to 1.37 (bound 1.05).
- **Shore foam look:** solid only at the waterline, a broken lace of the pattern's walls beyond it, semi-transparent
  (0.85 to 0.45) and gone by about 0.3 m of depth; swamp `swamp-foam.png` (before / after), `item5-after.png`.
- **Lava look:** the pattern in world units (`lavaScale` 40 m a tile, plates of about 5 m), the melt from the Classic
  surface textures alone (`LiquidClassicNodes.surface`, no specular or environment pass: the blue-white specks), opaque
  inside the shore edge, the Classic haze blended in the encoded domain (dark plates under Classic fog, `lv.png`).
  Under the Modern fog the plates still take world_4's orange in-scatter (fog look, not this phase).
- **Water compute only where read:** `surfaceReadsWaves`; world_4 at Liquid `ultra` lists no `water *` pass (was
  0.53 ms of means, `lw4/sink-world_4/perf.liq-ultra.json`); swamp unchanged (0.40 ms).
- **Owner look note:** deeper defaults, absorption 0.45 / 0.14 / 0.08 per metre, scatter `#0e4650`.
- **Oracle 4 on this tree (`l10`):** `PASS modern summary 10/10`, every `check.<level>.json` `pass: true` (ultra: foam
  shore 12.0 %, off 0; caustics 1.109). Final re-run after the look note, `l11`: `PASS modern summary 10/10`, ultra foam shore 12.4 %, off 0, caustics 1.308, red/blue deep 0.646 vs shallow 1.009.
- **Unverified:** the lava under the Modern fog at the owner's eye; match splashes; level-switch memory.

### Fix pass B, follow-up on the merge with `modern-rendering` 9282f745 (re-architect, 2026-11-20)

- Conflicts kept both sides: `water.ts` (the upstream reflection `object: mesh` and HUD hiding; this side's
  `surface` lava input), `validation/features/liquids.ts` (`applyPose` from `../apply-pose.ts`; the held bot and the
  shallow caustic probe). T-465's rain and splash stamps are kept.
- Shore foam narrowed and softened (owner): it fades over `foamShoreBand` (4 m) of distance from the waterline (the
  bed's depth over its slope) as well as by depth, opacity 0.5 to 0.8, cell edges ramp over at least 0.08 of the field;
  the sun glint path is kept. Swamp at all-`ultra`: `work/t-450/fix-b/q-max-sheet.png`.
- Merged-tree smoke (port 4372, nvidia/ampere): liquids oracle `q-liq` 11/11 (medium shore 3.7 %, ultra 5.0 %, foam
  off 0, caustics 1.10), 0 console errors; swamp and world_1 all-`ultra` `q-max` 6/6, 0 console errors.

### Final-validator fix wave, agent 2 (re-architect, 2026-11-21)

Tree `work/wt/modern-fix-b`, real GPU, port 4372, evidence `work/t-450/fix-b/`.

- **Shore foam 0 % at medium to ultra: FIXED.** Reproduced: `liq1` foam.shore 0 at every level; with the shore levers
  opened wide (`liqp2`, levers inside the mix: `--levers` is reset by `--mixes`) the band drew grey, not white. Causes:
  (1) T-467's foam light `/ pi` fits only the real-time sun (intensity pi); under the baked model (intensity 1, the
  feature's default Shadow `classic`) the foam got a third of a white surface; (2) the foam was mixed in before the
  surface's shore fade-in and faded out with the water at the waterline. Now: light over the sun's own intensity
  (`u.sunIntensity`), times `foamBrightness` 1.6 (new lever), capped hue-preserving at 0.95 (never clips); the foam is
  composited after the shore fade with its own fade over a tenth of it. Band width unchanged. `liq2`: oracle 11/11,
  shore foam 2.27 / 2.89 / 2.80 % at medium / high / ultra, off 0, 0 console errors. Frame `liq2-sheet.png` (viewed:
  a thin soft white line at the waterline). All-classic shore and pools frames match the validator's base-tree `t461`
  classic frames except the wading bot's walk pose (`shore-classic-diff.png`).
- **world_4 lava reads as a net: FIXED (look; owner's eye pending).** The baked foam pattern drew two wall networks,
  one at twice the other's frequency. Now a procedural Voronoi crust: plates `lavaScale` 6 m with a bent domain, cracks
  `lavaCrack` 0.25 m (renamed from `lavaCrust`), orange rim and yellow core, emissive only in the cracks, crust a fixed
  dark red-brown; cracks thinner than a pixel fade to their mean coverage (no net at distance). A first version with
  chained `select` nodes picked the nearest cell wrongly on the GPU (wedges and solid yellow areas; the CPU replica of
  the same sums was clean, `edge-cpu.png`): rewritten as a `Fn` with `toVar`/`If`. Opacity six times the Classic
  coverage (three let the sand show through in wedges). Frames viewed: `lava-crop3.png` (feature pool),
  `w4lava-sheet.png` (world_4 liquid, overview, fx at ultra), `w4lv-sheet.png` (glow 2.5 / 0 / no bloom).
- **Open, not mine:** at all-ultra the world_4 crust reads orange-red. Bisected with a black crust colour
  (`w4bis`): Liquid `ultra` alone (61, 29, 0) (the Classic fog), plus Volumetrics `ultra` (120, 33, 0); every other
  setting adds under 8. The fog volume's orange in-scatter over world_4's dense fog veils the crust as it does the
  ground; Volumetrics belongs to agent 1.
- **Final run (2026-11-21, `liqF`, formatted tree):** 11/11; shore foam 2.57 / 2.69 / 2.74 % at medium / high / ultra,
  foam off 0, lava pool luma 80 (was 170: the crust is now opaque and dark), 0 console errors. **Unverified:** the
  foam's look under the real-time model at swamp all-`ultra` beyond the `fx` frames (`swamp-fx5.png`: a thin white line
  at the waterline); the owner's eye on the lava.
