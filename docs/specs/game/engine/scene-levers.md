# Levers in scenes

> **Status:** Built (T-391: the groups bind at `activate`; T-393: `DEBUG_BUILD` gates the seam, the GPU timing and the dev parsers). Page 16 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md).
> Rules: INV-LEVERS-001, INV-LEVERS-002. How levers are built: [`architecture/levers.md`](../../../architecture/levers.md), ADR 0019.

How lever groups follow the lifetime of the scenes and kits they tune. This page adds only the lifecycle; the lever
contract, the registry and the console commands are on the levers page.

## Rules

- **The registry is engine-level**, and exists only in a debug build (`DEBUG_BUILD`). A production build contains no
  registry, no group and no command (INV-LEVERS-002).
- **Groups follow the scene scope.** Validation scenes bind at activation. The exclusive match binds during creation,
  after the previous scene has been disposed. It applies the page's URL settings before the initial bakes and
  shader warm-up. The scope's disposer unbinds the groups on an abort, a failure or a scene change. Engine groups
  are bound once by the engine.
- **Group names stay as they are today.** Kit and engine groups keep their current names (`camera`, `fog`, `sky`,
  `lighting`, `output`, ADR 0019's L2 names), so existing `?levers=` URLs and `apps/game/e2e/levers.ts` keep working.
  Only a group that exists for one scene alone is prefixed with the scene's name (`customize.turntable`). Renaming the
  existing groups would need its own task and a migration of those URLs and checks.
- **Lever schemas are `<module>-params.ts`**, the convention the code follows today (`renderer/camera-params.ts`:
  `defineLevers('camera', …)`); ADR 0019 planned `*.levers.ts`, and the code chose `-params.ts`. A schema is pure data
  and may ship; the binding call sits behind the debug gate, so production code never reaches the registry.
- **Defaults are the source values.** A chosen value becomes permanent only by being written back into source
  (INV-LEVERS-001).
- **A player setting and a lever over one value (T-537).** Where a production player setting drives a value that a lever
  also exposes, the setting writes it in every build and an explicit lever write overrides the setting until the page
  reloads; the lever reads the value in use. The binding is a small cell beside the schema, not a plain `cell`
  (`groundDropModeCell` in `render-kit/animation/ground-drop-params.ts`, for the
  [Foot IK setting](animation.md#foot-ik-setting); `positionalModeCell` in `render-kit/audio/audio-params.ts`, for the
  [Positional audio setting](audio.md#positional-audio-setting), T-554).
- **No lever changes what the simulation reads in a networked match** (INV-LEVERS-001). Sim content levers exist only in a
  local debug match scene.
- **As built (T-391).** The page (`shell/Game.tsx`) installs the registry in a debug session before the engine
  (`debug/levers.ts` `installLevers`, which binds the engine's `test` and `materialMaps` groups) and passes its binder to the
  engine as `debug.levers` (`EngineLevers`). A scene reads `context.debug?.levers`:
  with none (no debug session, or a production build, where the registry module is never imported) it binds nothing and
  throws nothing. The match (`scenes/match/scene.ts` `bindScopedLevers`) binds the groups of `scenes/match/match-params.ts`
  (`bindMatchLevers`, listed by `MATCH_LEVER_GROUPS`) during startup and registers each unbinder on the scene scope.
  `installLevers` returns `ready()`, which the page calls after activation to mount the Inspector panel. The panel lists
  the groups present when it mounts. Today the match also binds the render-kit groups it
  drives (`skyBans`, `skyClouds`, `bloom`, `tone`, `grade`, `missionAreaWall`) because it still owns the pipeline; they
  move to the engine's list when an engine-owned stack exists.
- **The `graphics` group (ADR 0050, T-451).** `bindScopedLevers` also binds `graphics` (`render-kit/stack/graphics-levers.ts`,
  `bindGraphicsLevers`) over the world's settings (`MatchWorld.graphics`), on the same scope's disposer; it is not in
  `MATCH_LEVER_GROUPS` because it binds a per-match object, not a module record. The debug seam builds
  `window.botzin.graphics` (`debug/graphics-commands.ts`) and the definition exposes it as `graphics` at `create` and
  once more on the scene's first frame: the page builds `window.botzin` from its own key list after the load resolves
  (`shell/Game.tsx`, out of the milestone's scope), so a seam exposed at `create` alone would be missing on the first
  load (T-450, "Questions").

- **The validation scenes' groups (T-452).** The kitchen sink and the feature scenes
  ([`scenes/validation.md`](../scenes/validation.md#render-levers)) bind, at their `activate`, the render-side `sky`,
  `fog` and `weather` groups (`render-kit/stack/sky-look.ts`, `bindSkyLookLevers`) and the sink its own `sink` group,
  on the scope's disposer like the match's; unbinding resets their values and applies the mission's look again. The
  match binds none of them; it only reads `sky.cloudCover` and `sky.cloudSpeed`, whose defaults draw the original.
  `matchSceneOf` also exposes the `perf` probe and every seam a body names (`seams`), and re-exposes them on the first
  frame, as it does `graphics`.

## Generated material maps

The engine exposes internal controls for generated surface maps. `normal`, `roughness` and `height` independently enable generated maps.
All three start off. `normalMethod` selects `learned` (NormalV3, the default) or `sobel` without enabling normals.
The renderer reads the initial snapshot and subscribes to subsequent changes. An enabled channel uses the generated
map only when the source material leaves that channel free. The renderer requests only the selected normal variant.
The shading controls `bumpScale`, `normalStrength`, `relief` and `specular` default to 1. They adjust the appearance of enabled maps without triggering downloads.
The debug registry exposes these parameters under `materialMaps` for the duration of the debug session.

## Covers

- `apps/game/src/engine/textures/material-map-settings.ts` the internal renderer parameters
- `apps/game/src/engine/textures/material-map-params.ts` the debug lever definitions and bindings

- `apps/game/src/scenes/match/match-params.ts` the lever groups the match binds, and `bindMatchLevers`
- `apps/game/src/engine/lever-cell.ts` the binding over one key of a params record
- `apps/game/src/debug/levers.ts` `installLevers`: the registry, the engine's groups, `ready`
- `apps/game/src/scenes/match/debug-seam.ts`, `gpu-timing.ts` the debug-only seam and GPU timing behind `DEBUG_BUILD` (T-393)
- `apps/game/src/scenes/match/scene.ts` `loadDebugParts`: the debug-only loads, and the return that keeps them out of a
  production build
