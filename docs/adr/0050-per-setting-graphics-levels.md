# 0050. Per-setting graphics levels with `classic`, the settings resolver, the `lighting` seam and the `resolve` slot

- **Status:** Proposed (re-architect, T-451, 2026-11-20); needs the independent review. Amends ADR 0018 Decisions 1.1,
  1.3 and 2.3, and replaces the "Classic is not a level" reasoning of `modern-rendering/quality-tiers.md`.
- **Date:** 2026-11-20

## Context

- **ADR 0018 (Proposed)** gives one preset schema with three ids, `classic`, `modern` and `custom` (a base plus
  overrides), features as modules on fixed seams, and a `lighting` **slot** for screen-space AO, GI and reflections as a
  colour stage (Decision 2.3, never built: `STAGE_SLOTS` in `apps/game/src/render-kit/stack/pipeline-stages.ts` was
  `scene, volumetrics, godrays, bloom, output, display`).
- **The Modern spec** (`docs/modern-rendering/`) asked for this amendment as roadmap ADR A (M-01): per-setting quality,
  one level file per setting, a resolver with dependency rules (`quality-tiers.md`), AO/GI/contact shadows/fog volume
  as inputs to the scene pass rather than colour stages, and a `resolve` slot so bloom and the tone curve see the
  anti-aliased image (`frame.md`, "How features plug in"; `karis-2014-taa`).
- **The owner's decisions of 2026-11-20** (`docs/tasks/open/T-450-modern-rendering.md`, "Scope rules" and "Settings"):
  1. `classic` is a level of every setting that fits; levels run `classic` < `low` < `medium` < `high` < `ultra`;
     `classic` is exactly the original game and today's port; every setting at `classic` is the Classic preset;
     players mix levels freely. This replaces `quality-tiers.md`'s "Classic is not a level".
  2. The settings are 23 named controls: four checks, eight sliders, eleven dropdowns (T-450's table, with Clouds
     quality added by the owner the same day).
  3. Ultra is the most the port supports, not realism; the target is about 70 to 80 fps at 2560x1440 on the host
     (RTX 3070) with everything at its highest level, shadows allowed at medium to high. This replaces the 60 fps
     number of `frame.md`'s all-on rule.
  4. No settings UI in this milestone: settings are levers and console commands only (INV-LEVERS-001, -002).
- **three.js r187 facts** (installed `apps/game/node_modules/three`): a pass takes a context node merged with the
  renderer's (`src/nodes/display/PassNode.js:354` `contextNode`, `:970-984` `_getContextNode`, cached on the pass's
  `version`); materials call the context hooks `getAO` (`src/materials/nodes/NodeMaterial.js:1066`), `getGI`
  (`:1034`) and lights `getShadow` (`src/nodes/lighting/AnalyticLightNode.js:233`); `builtinAOContext` and
  `builtinGIContext` (`src/nodes/core/ContextNode.js:261, 295`) are the stock shape of such contributions. The
  compatibility-mode flag is `WebGPUBackend.compatibilityMode` (`src/renderers/webgpu/WebGPUBackend.js:258`).
- **Invariants.** INV-LEVERS-001 keeps Classic's values fixed by evidence; that holds, because the `classic` level of
  every setting carries Classic's values and a test pins all-classic to `presets/classic.json`. INV-LEVERS-002: the
  settings are levers and console commands in debug builds only. INV-STRUCTURE-005: the package is configuration of the
  renderer, TypeScript like ADR 0018 Decision 1.2. No invariant conflicts.

## Decision

1. **Levels.** Every setting has the five levels `classic`, `low`, `medium`, `high`, `ultra`, in that order. `classic`
   is the original game as the port draws it today. A setting whose quality has no Classic counterpart still has a
   `classic` level that means "as the original" (no depth of field, no lens effects, bloom 0, the map's view
   distance). A level that turns a feature off says so with `null` parameters; there is no separate `off` level. The
   preset `id` is `classic` exactly when every setting holds its `classic` value, and `modern` otherwise. `custom`
   (ADR 0018 Decision 1.1) is retired as a concept: every choice is per setting. The schema keeps the id until the
   `?preset=` debug switch is replaced by the settings (no consumer outside the debug path reads it).
2. **The settings and their files.** One JSON file per setting under
   `packages/graphics-presets/presets/settings/<id>.json`, validated by `schema/setting.schema.json`: `control`
   (`dropdown`, `slider` or `toggle`), `levels` (each level a flat map of dotted parameter paths to values; every level
   owns the same keys; no parameter is owned by two settings), a `cite` per level, the feature `page`, a slider's
   `range`, and `built` (which values the renderer builds today). A slider or check drives one parameter: a number or
   flag sets it, a level name sets that level's value. The 23 settings, what each level drives, and which values are
   proposals are in `quality-tiers.md`, "The settings". Settings that the old page had and the owner's list does not are
   folded in: local lights into Shadow quality, fog into Volumetrics quality (clouds are their own setting, Clouds quality: owner, 2026-11-20, after this ADR was drafted), weather and extra GPU particles
   into Particle quality, bloom's on/off into Bloom intensity (0 is off), and render scale into Target resolution and
   Dynamic resolution.
3. **The resolver.** `resolveSettings(choice, { device, fallback })` in `packages/graphics-presets/src/
resolve-settings.ts` is pure: it normalises each value (an unknown setting or refused value is an error value),
   expands every setting, runs the dependency rules of `src/rules.ts` in order, adds the derived parameters
   (`prePass.scale`, `depthPyramid`, `scenePass.emissive`, `scenePass.velocity`), and projects the result onto ADR
   0018's `GraphicsPreset` (the shape the render stack consumes: `render.msaaSamples`, `lighting`, `fog.model`,
   `features.aa`, `features.bloom`). A combination that cannot run is **adapted, never refused**, and each change is a
   report entry (rule, reason, setting, parameter, from, to). A value whose feature is not built is accepted, resolved
   and reported `not-built`; only built parameters reach the frame. Device facts (`compute`, `compatibility`) are read
   once after `renderer.init()` and passed in as data. All-classic resolves to exactly `presets/classic.json`.
4. **Seams (amends ADR 0018 Decision 2.3).** There is **no `lighting` slot**. A feature on the `lighting` seam returns a
   context contribution (`LightingFeatureInstance`, `apps/game/src/render-kit/stack/features/feature.ts`): context
   hooks (`getAO`, `getGI`, `getShadow`, or named values) that the pipeline merges into `scenePass.contextNode`
   (`pipeline.addLighting` / `removeLighting`) in the fixed order `shadow`, `ao`, `gi`, `volume`
   (`lighting-contributions.ts`). `getAO` and `getGI` chain in that order; any other key has one owner, and a second
   owner is refused. With no contribution the pass keeps `contextNode = null`, the Classic frame. A **`resolve` slot**
   sits between `godrays` and `bloom`, in linear HDR, for TRAA/TAAU and the FSR 1 upscale. The slots are `scene`,
   `volumetrics`, `godrays`, `resolve`, `bloom`, `output`, `display`. The feature contract of existing features
   (`FeatureInstance`, `GraphicsFeature`) is unchanged.
5. **Levers and commands.** One lever group, `graphics`, with one lever per setting (`graphics.<setting>`): a select of
   the five levels for a dropdown, a number over the range for a slider, a flag for a check; each default is the
   `classic` value. A feature's own parameters, added by its phase, go in a group named after its feature
   (`shadows.mapSize`), because a lever path has exactly one dot (`packages/levers/src/schema.ts`). The match binds the
   group over its world's settings (`createGraphicsSettings`, `render-kit/stack/graphics-settings.ts`) and exposes
   `window.botzin.graphics` (`get`, `set`, `setMany`, `applyToAll`, `export`, `report`, `list`, `params`, `preset`),
   both in debug sessions only.
6. **Target.** Every setting at its highest level holds about 70 to 80 fps at 2560x1440 output on the host, with Shadow
   quality allowed at `medium` or `high` for that check. The frame budget is 12.5 to 14.3 ms; the GPU share is stated
   in `frame.md`, "The all-max rule". Dynamic resolution is the valve, not the plan.
7. **First-run choice** (ADR A's `detect-gpu` comparison) is **deferred**: with no settings screen there is no first
   run to choose for. It is decided by the task that adds the player's settings, within ADRs 0050 to 0059 or later.

## Why

- **`classic` as a level, not a separate preset.** The owner's rule. It also removes a branch: the render stack sees
  one preset shape whatever the mix, and the Classic fidelity contract (ADR 0018 Decision 3) is pinned by one test
  (all-classic equals `classic.json`). The rejected alternative, Classic as a preset with Modern levels beside it
  (`quality-tiers.md` before), made "Classic shadows with Modern fog" impossible to express.
- **Flat parameter maps in level files** over the nested preset shape. Independence (oracle addition 2) and the rules
  need per-parameter ownership and diffs; nested objects would need a path walker for each. The projection onto the
  nested `GraphicsPreset` is one function, so the render stack did not change.
- **Adapt and report over refuse.** A refused combination would make the "apply to all" buttons and free mixing fail
  on cheap devices; the reference game adapts the same way (`quality-tiers.md`, "Reasoning").
- **Context contributions over a colour slot.** AO and GI modulate the indirect light inside materials, which a
  colour stage after the scene pass cannot do without darkening direct light; r187 already has the hook
  (`builtinAOContext`, `builtinGIContext`). The rejected `lighting` slot is ADR 0018 Decision 2.3.
- **One `graphics` group of 23 levers** over one group per setting: a group name has no dot, so `graphics.<setting>`
  as a path needs one group; the 4-8 per group guidance (levers.md) is not enforced and the console reads the paths.
- **Folding the old settings** keeps the owner's list as the only list. Local lights fold into Shadow quality because
  the shadowed-local-light option needs the shadow maps and both are direct light. Clouds were first folded into Volumetrics; the owner
  made them their own setting, Clouds quality, the same day.

## Consequences

- Later phases add a feature by: writing its node code on its seam, setting `built` in its setting's level file,
  replacing proposal values with measurements (citing the measurement), and extending `toPreset` (or the stack's
  apply) when the feature needs a field the preset does not carry yet.
- `presets/modern.json` and `?preset=modern` stay as the debug "Modern so far" switch until the settings replace them;
  the controller and the switch both call `pipeline.setFeatures`, so the last caller wins.
- The e2e materials check (`apps/game/e2e/materials.ts`) lists the slots, so it now names `resolve`.
- The owner may restate a level's meaning; values are data, so that is a level-file change with its tests.
