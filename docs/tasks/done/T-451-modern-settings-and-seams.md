# T-451: Modern settings and seams (T-450 base phase 1)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd packages/graphics-presets && bun test src`: 0 fail (schema, rules, independence, look values, ordering, and
     all-classic equals `presets/classic.json`; quality-tiers.md "Oracle additions" 1, 2, 3, 6, 8).
  2. `cd apps/game && bun test src/render-kit/stack src/scenes/match/scene.test.ts src/scenes/match/scene.compose.test.ts src/scenes/match/match-params.test.ts src/scenes/match/world.test.ts`:
     0 fail (`STAGE_SLOTS` with `resolve`, the lighting contribution list, the settings controller, the `graphics`
     levers and commands).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. Real-GPU smoke (agent-browser, adapter not `swiftshader`), `?match&debug&inspector`: the Classic match draws;
     `window.botzin.graphics.export()` says `classic` and `window.botzin.graphics.preset()` equals `classic.json`; the
     pipeline's `describe()` has the slots `scene, volumetrics, godrays, resolve, bloom, output, display`, stages
     `scene, (inspector,) output`, no MRT and no `lightingContributions`; `set('shadowQuality','high')` returns
     `[{kind:'not-built',...}]`; `set('bloomIntensity',1)` adds the `bloom` stage and MRT `emissive`;
     `levers.set('graphics.aoQuality','medium')` is `ok`; the Inspector shows "Levers: graphics"; `applyToAll('classic')`
     returns `[]` and the pipeline is back to the Classic description.
- **Attempts:** 1/3
- **Depends on:** T-450 (parent)

## Objective

Every graphics setting of T-450's list is a lever with five levels (`classic` to `ultra`, all-classic being the Classic
preset), resolved by a pure, tested resolver into the preset the render stack consumes, and the render stack has the
two seams later phases plug into: the `lighting` context contribution and the `resolve` slot. No rendering feature is
built here.

## Done when

- [x] ADR 0050 (amends ADR 0018; roadmap ADR A) records the owner's 2026-11-20 decisions, cites evidence and rejected
      alternatives; `adr/index.md` lists it.
- [x] `quality-tiers.md` states, for each of the 22 controls, what each level means and drives, up to which level, and
      what is built; `frame.md`, `index.md`, `roadmap.md`, `dynamic-resolution.md`, `global-illumination.md` no longer
      contradict it (Classic as a level, the all-max target).
- [x] `packages/graphics-presets`: `schema/setting.schema.json`, `presets/settings/<id>.json` (22), `src/settings.ts`,
      `src/rules.ts`, `src/resolve-settings.ts` and their tests (oracle 1).
- [x] `graphics.<setting>` levers and `window.botzin.graphics` in debug sessions; unbuilt settings resolved and
      reported `not-built` (oracle 2, 4).
- [x] `resolve` slot and the `lighting` contribution seam; existing feature contract unchanged; Classic description and
      frame unchanged apart from the slot list (oracle 2, 4).
- [ ] Validator verdict.

## Notes / evidence

- Run records: `work/t-451/graphics-presets-test.log`, `work/t-451/render-kit-test.log`,
  `work/t-451/doc-links-check.log`, `work/t-451/smoke/smoke.log` with frames `1-classic.png`, `2-bloom-shadowshigh.png`,
  `3-classic-again.png` (adapter `nvidia/ampere`, real GPU, 1280x720, worktree `work/wt/modern`, dev server on 4351).
- Mutation check run while building oracle 1: setting `shadowQuality` ultra cascades to 2 and its classic
  `lighting.model` to `realtime` made the ordering and all-classic tests fail; restored.
- **three.js r187 facts** used (installed source): `PassNode.js:354` `contextNode`, `:970-984` `_getContextNode`
  cached on the pass `version` (hence `scenePass.needsUpdate = true` after a change); `NodeMaterial.js:1034` `getGI`,
  `:1066` `getAO`; `AnalyticLightNode.js:233` `getShadow`; `ContextNode.js:182` `context( value )`, `:261, 295`
  `builtinAOContext`, `builtinGIContext`; `WebGPUBackend.js:258` `compatibilityMode`; `examples/jsm/tsl/display/` has
  `TAAUNode.js`, `TRAANode.js`, `FSR1Node.js`, `SMAANode.js`, `SharpenNode.js`, `DepthOfFieldNode.js`, `MotionBlur.js`,
  `ChromaticAberrationNode.js`.
- **Outside the brief's write list:** `apps/game/e2e/materials.ts` (its check lists the slots; now names `resolve`;
  T-450's scope allows `apps/game/e2e`).
- **Not run** (per the brief): Classic, e2e and MVP suites. The e2e materials check's slot line changed with this task.
- Pre-existing failures in this sparse worktree, not from this task: `pnpm --filter @botzin/game typecheck` reports the
  missing generated `__generated__/paraglide/*` (`src/shell`, `src/pages`); Bun tests that read `work/scripts/` or
  swamp content (`map-environment.test.ts`, `mission-audio.test.ts`, `hud-events.test.ts`, `chat-net.test.ts`,
  `map-scenery.test.ts`) fail to load. None of them imports a file this task changed.

## Questions

- 2026-11-20, for the orchestrator: `shell/Game.tsx` builds `window.botzin` from the keys `match`, `net`,
  `resources`, so a seam a scene exposes at `create` is missing on the first load. T-451 re-exposes `graphics` on the
  match's first frame (`scenes/match/scene.ts`, `matchSceneOf`). A one-line shell change (spread every exposed seam into
  the handle) would remove that workaround; the shell is outside the milestone's scope.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** ADR 0050; rewrote `quality-tiers.md` (22 settings, five levels each, parameter tables, rules, schema,
  levers, oracle additions, Covers); fixed `frame.md` ("How features plug in", the all-max rule, Covers), `index.md`,
  `roadmap.md`, `dynamic-resolution.md`, `global-illumination.md`, `research/heckel-articles.md`; specs
  `render-kit.md`, `scene-levers.md`, `match.md`; `architecture/levers.md`. Code: the level files, schema, loader,
  rules, resolver and tests in `packages/graphics-presets` (`preset.schema.json` gains `taau` and fog `layers`);
  `render-kit/stack/{graphics-settings,graphics-levers,lighting-contributions}.ts` with tests, `STAGE_SLOTS` with
  `resolve`, `pipeline.addLighting/removeLighting`, `LightingFeatureInstance`; `debug/graphics-commands.ts`; the match
  world owns the settings, the debug seam builds the commands, `withLevers` binds `graphics`.
- **Result:** oracle 1 to 4 pass (logs above).
- **Decisions to check:** local lights folded into Shadow quality, clouds into Volumetrics, weather into Particles;
  taste settings hold one Modern default at every level; `render.maxRenderDpr` fixed at 1.75; the `graphics` group has
  22 levers (one dot per path); the first-frame re-expose of `graphics`.
- **Next:** the validator; then T-452.

### Validation (2026-11-20, Opus re-architect) - PASS

- **Citations.** three.js r187 lines checked in `apps/game/node_modules/three` (0.187.0): `PassNode.js:354` `contextNode`,
  `:970` `_getContextNode`, `NodeMaterial.js:1034` `getGI`, `:1066` `getAO`, `AnalyticLightNode.js:233` `getShadow`,
  `WebGPUBackend.js:258` `compatibilityMode`: all match. `doc-links check`: `PASS doc-links check: 5168 citations in
  1217 files, 266 Covers entries, 0 broken`; `refs packages/graphics-presets/src/resolve-settings.ts` lists
  `quality-tiers.md` Covers.
- **Oracle.** `cd packages/graphics-presets && bun test src`: 29 pass, 0 fail (incl. all-classic equals `classic.json`,
  monotonic with the listed exceptions, 23 level files). Game tests of the touched files: 766 pass, 2 fail, both
  T-452's (see T-452). Batch run record `work/runs/1bc0cc2-9820a485f10c6f9a/modern-batch-classic.result` (`PASS modern
  summary: 15/15 checks`, nvidia/ampere, key valid for the clean tree at 1bc0cc2).
- **Classic unchanged / dispose.** Live match `?match&debug&map=world_1`, nvidia/ampere: the Classic `describe()` is
  stages `scene, output`, `mrt []`, no `lightingContributions`, no `model`, slots with `resolve` (the only change from
  1ac58c6, matching the one-line diff of `e2e/materials.ts`). `applyToAll('ultra')` then `applyToAll('classic')` three
  times: programs 57, render targets 14, uniform buffers 346 back to baseline every cycle; textures 72 -> 76 (+0.19 MB)
  after the first real-time switch and flat after (the terrain's lit material uploaded on first use, not growth;
  `work/t-450/cycle.out`, `cycle2.out`). Per setting: bloom returns exactly; `aoQuality`/`reflectionQuality` alone
  allocate nothing.
- **Settings vs page.** Mechanical cross-check of the 56 parameter-table rows of `quality-tiers.md` against
  `presets/settings/*.json` (`work/t-450/tables.py`): every value matches (the only parser misses are two-parameter
  cells, checked by hand). 23 controls (4 checks, 8 sliders, 11 dropdowns incl. Clouds quality) as T-450's table.
- **Diff.** In scope. Production build (`astro build`, `work/t-450/prod-dist`): no `graphics-commands`, perf probe or
  sink code; lever schemas ship inert as the existing groups do, binding needs `context.debug` (INV-LEVERS-001 holds).
- **Verdict.** PASS. Fix when ADR 0050 is accepted: its line 21 still says "22 named controls ... ten dropdowns"; lines
  51 and 101 and the page say 23 and eleven.
