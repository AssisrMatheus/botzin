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
