# File layout

> **Status:** Partly built (the import zones, T-361). Page 17 of the [engine series](index.md); read it after the others, because it places every
> piece they describe. Workspace rules: [`architecture/workspaces.md`](../../../architecture/workspaces.md). Code
> rules: [`best-practices/typescript.md`](../../../best-practices/typescript.md).

Where the engine, the render kit and the scenes live in `apps/game/src/`, what each folder may hold and import, how
files and symbols are named, and how today's files move there. It keeps the conventions the app already follows
(kebab-case files, tests beside their module, `.ts` import extensions, no barrel files, `<module>-params.ts` lever
schemas) and adds
what the series needs.

## Strategy

1. **Folders by owner, then by domain.** The top level says who owns the code (the page's engine, the shared render
   kit, one scene, the DOM shell); inside, folders group one domain (assets, animation, camera). A reader finds a file
   by asking "who owns this, and what is it about", never "which layer is it".
2. **A scene's code stays together.** Everything only one scene uses lives in that scene's folder: its lifecycle hooks,
   state, driver, data tables and tests. This is the coupling the series asks for (performance before decoupling),
   made visible in the tree.
3. **Shared means used by two scenes.** Code moves from a scene folder into the render kit when a second scene needs it,
   not before. Code moves from the app into a package under `packages/` when a second app needs it (INV-STRUCTURE-001:
   an app never imports another app).
4. **One subject per file**, as for docs. A file named after one thing exports that thing and what only it needs. When a
   file's description needs "and", it splits.
5. **One central type per module, purity visible in the file name.** An owner's pure state is one `state.ts` until it
   grows (the Elm guide's "modules built around a central type",
   [elm-architecture.md](elm-architecture.md#practices-from-the-guide-this-design-follows)). The pure files of
   [`state.md`](state.md#purity-by-file-name) have fixed names, so a lint zone can enforce them and a diff shows them.

## The tree

```text
apps/game/src/
  pages/                  Astro routes, and beside them the only code that reads or writes the page URL:
                          _page-params.ts (the URL into params) and _page.ts (the page's capabilities);
                          [locale]/index.astro renders the shell's island (T-418)
  shell/                  Solid HUD, the shell bus, viewport tracking: the DOM side (exists)
  engine/                 one per page: no scene content, no game rules
    engine.ts             createEngine, the facade
    loop.ts               the frame loop and frame metrics
    disposer.ts
    store.ts              createStore, freezeInDev
    event-bus.ts          the typed per-scene bus
    webgpu.ts             renderer creation, the WebGPU check (moved from renderer/ by T-377)
    webgpu-error.ts       the refusal the shell tests for without loading three.js
    ktx-textures.ts       the one KTX2 loader and the pack's texture selections (moved from render-kit/shapes/ by T-379)
    viewport.ts           applies the shell's measured size to the renderer
    pointer.ts            the coalesced pointer source
    audio-context.ts      the one AudioContext, created on the first gesture
    versions/
      versions.ts         the Versions type and parsing                       (pure)
      compatibility.ts    range and ABI checks                                (pure)
      release-files.ts    fetching and validating release.json, client.json, releases.json
    scenes/
      scene-manager.ts    the lifecycle runner (Template Method)
      state.ts            the manager's state, actions, effects, reducer      (pure)
      scope.ts            one transition's scope: signal, disposer, asset scope, bus
    assets/
      asset-runtime.ts    fetch queue, decode pool, bundle cache, wired together
      fetch-queue.ts
      decode-pool.ts
      bundle-cache.ts     reference counts, dependencies, grace eviction
      asset-scope.ts      one scene's leases and lanes
      scope.state.ts      the scope's state, actions and reducer               (pure)
      readiness.ts        the Readiness type                                  (pure)
      manifest.ts         index and manifest validation
      gpu-cache.ts        a generic content-keyed lease cache; builders come from render-kit/
  render-kit/             shared rendering code; decides how things look, never what they do
    stack/                render stack from a preset: pipeline, lighting, fog, sky
      features/           pipeline stage features (today renderer/features/)
    shapes/               shape templates, shape views, detail levels, materials
    animation/            per-shape animation data, pose state, thread mechanics, the sampler
    world/                terrain, interior and static views, the water and the foliage (T-389)
    camera/               generic rigs: turntable, fixed
    effects/              effect kits: smoke trail, translucent order (T-389); particle layer, debris, decals, footprints, splash, shake, blow-up, player water (T-386)
    audio/                voice pool, listener binding, sound player: starts, emitter and tracked loops (T-387)
    picking/              the picker
    pools/                object pool, fixed-capacity slot buffer
    interpolation.ts      lerp, blendPose, toScene (T-386)
  scenes/
    registry.ts           scene name -> dynamic import
    params.ts             SceneParams: every scene's params type              (pure)
    match/
      scene.ts            the SceneDefinition: resolve, planAssets, create
      resolve.ts
      plan-assets.ts                                                         (pure)
      state.ts            the scene's state, actions, effects, reducer, selectors (pure)
      driver.ts           sim frame -> views, once per frame
      effect-triggers.ts  the match's effect triggers over the kits (T-386; not effects.ts, a pure reducer name)
      audio.ts            the match's audio: cues from the tables per tick, thunder, blimp loop, mission sounds (T-387)
      audio/              what reads the sim for sound: footsteps, water sounds, mission audio, the listener's follow rule (T-387)
      singlecannon-effects.ts  the cannon's effects built from the kits and the match's data
      explosion-director.ts
      world.ts            the match's world: the stack, shadows, map world, models, scenery, foliage; its disposer and its part of a frame (T-389)
      world/              what only the match draws of its map: scene objects, sun flare, replicas, precipitation, projected shadows, emitters (moved from renderer/ by T-389)
      camera-rig.ts       the match's ported camera
      frame.ts            the match's frame and draw (T-393)
      tick-fanout.ts      the tick's order: sound, effects, HUD (T-393)
      activation.ts       activation and viewport sync (T-393)
      teardown.ts         the two teardowns (T-393)
      warm-up.ts          the match's warm-up frames (T-393)
      footprint-textures.ts  the footprint kit's textures (T-393)
      debug-seam.ts, gpu-timing.ts  debug builds only, dynamic imports behind DEBUG_BUILD (T-393)
      sim/                sim module, fixed tick loop, frame reader, tick inputs, the boot files `sim-files.ts` (T-389) (moved from match/ by T-376)
      net/                rollback session wiring for this scene (moved here from net/ and match/ by T-376)
      data/               ported presentation tables: audio, weapon images, effect parameters; datablocks.ts, world-emitter-data.ts, effects-params.ts (T-386)
      match-params.ts
    customize/
    menu/
  debug/                  debug-build-only code: levers, console commands, inspector (exists)
```

Folders that do not exist yet (`customize/`, `menu/`) appear when their scene is specified and built; they are listed
only to show where they go.

## What each top-level folder may import

| Folder        | May import                                                                                                                                                                                             | Never imports                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `shell/`      | `shell/`, `@botzin/*` data packages; `engine/engine.ts` by dynamic import only; `shell/Game.tsx` alone imports `scenes/registry.ts`, which holds only dynamic imports; `scenes/params.ts` (types only) | `render-kit/`, any other `scenes/` file, `three` (statically) |
| `engine/`     | `engine/`, `three/webgpu`, `@botzin/*` packages                                                                                                                                                        | `render-kit/`, `scenes/`, `shell/` Solid components           |
| `render-kit/` | `render-kit/`, `engine/` (types and context), `three/webgpu`, `@botzin/*`                                                                                                                              | `scenes/`, `shell/`                                           |
| `scenes/<a>/` | its own folder, `scenes/params.ts`, `render-kit/`, `engine/`, `@botzin/*`                                                                                                                              | another scene's folder, `shell/` Solid components             |
| `debug/`      | anything                                                                                                                                                                                               | (it is only reached behind the debug-build gate)              |

- The engine does not import the registry: the composition root (`shell/Game.tsx`) passes `scenes/registry.ts` to
  `createEngine`, so `engine/` stays free of any scene. The registry holds only dynamic imports, so this one static
  import pulls no scene code or three.js into the first chunk.
- The engine does not import the render kit either. The GPU content cache in `engine/assets/` is a generic
  content-keyed lease cache; the code that needs a template passes the key and a builder from `render-kit/`
  ([asset-loading.md](asset-loading.md#gpu-content-caches)).
- A scene reaches another scene only through `scenes/params.ts` types and `context.navigate`
  ([scene-management.md](scene-management.md#navigation)).
- Enforced by `import/no-restricted-paths` zones and `import/no-cycle` (over `engine/`, `render-kit/` and `scenes/`)
  in `apps/game/eslint.config.mjs`, beside the purity zone of [`state.md`](state.md#purity-by-file-name) (T-361). The
  plugin is `eslint-plugin-import` under its own `import` name, as the shared config loads it, not `import-x`. The
  config reads the folders under `scenes/` from disk and adds one zone per scene, so a new scene is covered when its
  folder appears. A glob zone (`shell/**/*.tsx`, the Solid components) cannot share a zone with plain paths, so it has
  its own. The shell's dynamic `import()` of the engine is allowed: no zone stops `shell/` from reaching `engine/`.
- `render-kit/effects/` and `render-kit/audio/` import nothing from `@botzin/snapshot`, types included: a kit only drains
  the trigger queue the scene fills, so it reads no sim ([effects.md](effects.md#kits-and-triggers), T-394). A
  `no-restricted-imports` block in `apps/game/eslint.config.mjs` enforces it.

## Naming

### Folders

- kebab-case.
- **Plural** for a collection of peers (`scenes/`, `effects/`, `pools/`), **singular** for one domain (`engine/`,
  `animation/`, `camera/`).
- A scene folder is named exactly as the scene's registry key (`match`, `customize`, `menu`).

### Files

| Kind                          | Name                                                                                            | Example                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| A module                      | kebab-case noun of what it creates or holds                                                     | `shape-view.ts` exports `createShapeView`                           |
| An owner's pure state         | `state.ts` in the owner's folder, holding state, actions, effects, reducer and selectors        | `scenes/match/state.ts`                                             |
| Its parts, once it grows      | `actions.ts`, `effects.ts`, `reducer.ts`, `selectors.ts` beside it                              | `scenes/match/reducer.ts`                                           |
| Pure state in a shared folder | `<owner>.state.ts`, split as `<owner>.<kind>.ts`                                                | `engine/assets/scope.state.ts`                                      |
| A unit test                   | the module's name plus `.test.ts`, beside it                                                    | `shape-view.test.ts`                                                |
| A lever schema                | `<module>-params.ts` calling `defineLevers`, pure data (ADR 0019; the convention the code uses) | `renderer/camera-params.ts`, `scenes/customize/turntable-params.ts` |
| A scene's definition          | `scene.ts`                                                                                      | `scenes/customize/scene.ts`                                         |
| A scene's driver              | `driver.ts`, or `<what>-driver.ts` when a scene has several                                     | `scenes/match/driver.ts`, `scenes/match/animation-driver.ts`        |
| A ported data table           | `<what>-table.ts` or `<what>-data.ts`, cited, in `data/`                                        | `scenes/match/data/audio-table.ts`                                  |
| A Solid component             | PascalCase `.tsx`, only under `shell/`                                                          | `CenterPrint.tsx`                                                   |
| A registry                    | `registry.ts`, never `index.ts`                                                                 | `scenes/registry.ts`                                                |

- **No `index.ts`** in new folders: it hides which module a file imports and tends to grow into a barrel.
  `renderer/features/index.ts` (a table of features) is renamed `registry.ts` when it moves.
- **No `utils.ts`, `helpers.ts` or `common.ts`.** A helper is named after what it does and lives beside its users.
- **No `types.ts` dumping ground.** A type lives in the module that owns it; contracts shared by several scenes have a
  named file (`scenes/params.ts`, `engine/assets/readiness.ts`).

### Symbols

| Kind                | Form                                                                                        | Example                                                |
| ------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Factory             | `create<Thing>`                                                                             | `createAssetScope`, `createOrbitRig`                   |
| Selector            | `select<Value>`                                                                             | `selectPhase`                                          |
| Pure frame function | a verb                                                                                      | `samplePose`, `advanceThreads`                         |
| Error               | `<What>Error`, an `Error` subclass                                                          | `VersionMismatchError`                                 |
| Action type         | `<owner>/<camelCase>`, past tense for facts                                                 | `scene/bundleArrived` (shared), `customize/partChosen` |
| Scene event         | `<noun>:<verb>`                                                                             | `scene:ready`, `pointer:click`                         |
| Lever group         | today's names for kit and engine groups; `<scene>.<module>` for a group one scene alone has | `camera`, `fog`, `customize.turntable`                 |
| Bundle logical name | `<kind>/<original id>`, the original's id kept verbatim                                     | `maps/world_1`, `bots/bot01`                           |

- Named exports only; no default exports outside Astro files.
- Imports name the file with its `.ts` extension, as the app does today.

## Specs and code

Each folder has one governing page in this series. When a folder's code lands, the page gains a `## Covers` entry for
it, and the code's items cite the page with `// spec: docs/specs/game/engine/<page>.md#<heading>`
([`architecture/doc-links.md`](../../../architecture/doc-links.md)).

| Folder                                                     | Governing page                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `engine/` (root files)                                     | [`engine-and-scene.md`](engine-and-scene.md)                                   |
| `engine/store.ts`, pure files everywhere                   | [`state.md`](state.md)                                                         |
| `engine/versions/`                                         | [`../../release/versions.md`](../../release/versions.md)                       |
| `engine/scenes/`, `scenes/registry.ts`, `scenes/params.ts` | [`scene-management.md`](scene-management.md)                                   |
| `engine/assets/`                                           | [`asset-loading.md`](asset-loading.md), [`asset-bundles.md`](asset-bundles.md) |
| `render-kit/stack/`, `shapes/`, `world/`                   | [`render-kit.md`](render-kit.md)                                               |
| `render-kit/animation/`                                    | [`animation.md`](animation.md)                                                 |
| `render-kit/camera/`, `scenes/*/camera-rig.ts`             | [`camera-rigs.md`](camera-rigs.md)                                             |
| `render-kit/effects/`                                      | [`effects.md`](effects.md)                                                     |
| `render-kit/audio/`, `engine/audio-context.ts`             | [`audio.md`](audio.md)                                                         |
| `render-kit/picking/`                                      | [`picking.md`](picking.md)                                                     |
| `render-kit/pools/`                                        | [`pools.md`](pools.md)                                                         |
| `scenes/<name>/`                                           | that scene's own spec, written when the scene is specified                     |

## Moving today's files

The current folders map onto the tree as the match is cut out of `renderer/match-engine.ts`. Each move happens in the
task that cuts that piece, with its tests moving beside it; nothing moves on its own.

| Today                                                                                                                                                                                                                                      | Goes to                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer/engine.ts` (demo scene), `renderer/webgpu.ts`                                                                                                                                                                                    | `engine/`; the demo becomes a scene or is retired                                                                                                                                                                                                                                                                     |
| `renderer/match-engine.ts`                                                                                                                                                                                                                 | done (T-393): `scenes/match/scene.ts` composes `frame.ts`, `tick-fanout.ts`, `activation.ts`, `teardown.ts`, `warm-up.ts`; `debug-seam.ts` and `gpu-timing.ts` behind `DEBUG_BUILD`                                                                                                                                   |
| `renderer/pipeline.ts`, `renderer/features/`, `scene-lighting.ts`, `world-fog*.ts`, `sky*.ts` (every `sky` module)                                                                                                                         | `render-kit/stack/`                                                                                                                                                                                                                                                                                                   |
| `renderer/match-model.ts`, `match-scene-objects.ts` (shape loading), `shape-detail.ts`                                                                                                                                                     | `render-kit/shapes/`                                                                                                                                                                                                                                                                                                  |
| `renderer/clip-sampler.ts`, `body-animation.ts`, `thread-pose.ts`                                                                                                                                                                          | `render-kit/animation/`                                                                                                                                                                                                                                                                                               |
| `renderer/bot-animator.ts`                                                                                                                                                                                                                 | mechanics to `render-kit/animation/bot-pose.ts`, choices to `scenes/match/animation-driver.ts` (T-383)                                                                                                                                                                                                                |
| `renderer/image-animation.ts`                                                                                                                                                                                                              | `scenes/match/data/image-animation-table.ts` (T-383)                                                                                                                                                                                                                                                                  |
| `renderer/match-statics.ts`, `match-interiors.ts`, `mission-area-wall.ts`                                                                                                                                                                  | `render-kit/world/`                                                                                                                                                                                                                                                                                                   |
| `renderer/webgpu-error.ts`                                                                                                                                                                                                                 | `engine/` (T-377)                                                                                                                                                                                                                                                                                                     |
| `renderer/shape-light.ts`, `dts-diffuse.ts`, `terrain-detail.ts`, `interior-ambient.ts`, `scalar-uniform.ts`                                                                                                                               | `render-kit/stack/` (T-377)                                                                                                                                                                                                                                                                                           |
| `effects/additive-pass.ts`                                                                                                                                                                                                                 | `render-kit/stack/features/` (T-377)                                                                                                                                                                                                                                                                                  |
| `renderer/node-materials.ts`, `static-detail.ts`, `ktx-textures.ts`                                                                                                                                                                        | `render-kit/shapes/` (T-377)                                                                                                                                                                                                                                                                                          |
| `renderer/torque-nodes.ts`                                                                                                                                                                                                                 | `render-kit/animation/` (T-377)                                                                                                                                                                                                                                                                                       |
| `renderer/world-environment.ts`, `environment.ts`, `map-environment.ts`, `world-foliage.ts`, `interior-materials.ts`, `interior-fog.ts`                                                                                                    | `render-kit/world/` (T-377)                                                                                                                                                                                                                                                                                           |
| `renderer/dev-inspector.ts`, `uniform-groups.ts`, `frame-diff.ts`                                                                                                                                                                          | `debug/` (T-377)                                                                                                                                                                                                                                                                                                      |
| `effects/`                                                                                                                                                                                                                                 | `render-kit/effects/` (T-386); `explosion-director.ts`, `singlecannon-effects.ts` to `scenes/match/`, `datablocks.ts`, `world-emitter-data.ts`, `effects-params.ts` to `scenes/match/data/`, the snapshot-reading parts of `footprints.ts` and `singlecannon-effects.ts` to `scenes/match/effect-triggers.ts` (T-386) |
| `renderer/decals.ts`                                                                                                                                                                                                                       | `render-kit/effects/` (T-386)                                                                                                                                                                                                                                                                                         |
| `match/interpolation.ts`                                                                                                                                                                                                                   | `render-kit/` (T-386, Q9)                                                                                                                                                                                                                                                                                             |
| `audio/audio-table.ts`, `ambient-table.ts`                                                                                                                                                                                                 | `scenes/match/data/`                                                                                                                                                                                                                                                                                                  |
| `audio/listener.ts`, `match-audio.ts`                                                                                                                                                                                                      | split (T-387): `engine/audio-context.ts`, `render-kit/audio/{listener,voice-pool,sound-player}.ts`, `scenes/match/audio.ts`, `scenes/match/audio/listener.ts`                                                                                                                                                         |
| `audio/footsteps.ts`, `water-sounds.ts`, `mission-audio.ts`                                                                                                                                                                                | `scenes/match/audio/` (T-387: they read the snapshot or the content; the kit plays)                                                                                                                                                                                                                                   |
| `match/` (sim, fixed loop, frame reader, inputs, HUD wiring)                                                                                                                                                                               | `scenes/match/sim/`, `scenes/match/`                                                                                                                                                                                                                                                                                  |
| `match/camera-rig.ts`                                                                                                                                                                                                                      | `scenes/match/camera-rig.ts`                                                                                                                                                                                                                                                                                          |
| `net/`, `match/net-driver.ts`                                                                                                                                                                                                              | `scenes/match/net/` until a second scene needs a connection                                                                                                                                                                                                                                                           |
| `shell/`, `debug/`, `pages/`                                                                                                                                                                                                               | stay                                                                                                                                                                                                                                                                                                                  |
| `renderer/water.ts`, `water-clock.ts`, `water-depth.ts`, `water-eye.ts`, `water-liquid.ts`, `water-mask.ts`, `water-reflection.ts`, `underwater-filter.ts` (and tests)                                                                     | `render-kit/world/` (T-389)                                                                                                                                                                                                                                                                                           |
| `renderer/foliage.ts`, `foliage-placement.ts`, `foliage-wasm.ts` (and tests)                                                                                                                                                               | `render-kit/world/` (T-389)                                                                                                                                                                                                                                                                                           |
| `renderer/smoke-trail.ts`, `translucent-order.ts`, `translucent-order-alloc-probe.ts` (and tests)                                                                                                                                          | `render-kit/effects/` (T-389)                                                                                                                                                                                                                                                                                         |
| `renderer/match-scene-objects.ts`, `world-scene-objects.ts`, `world-effects.ts`, `movie-pose.ts`, `map-scenery.ts`, `scene-objects.test.ts`, `effects.test.ts`                                                                             | `scenes/match/world/` (T-389)                                                                                                                                                                                                                                                                                         |
| `renderer/sun-flare.ts`, `sun-flare-blend.ts`, `sun-flare-params.ts` (and tests)                                                                                                                                                           | `scenes/match/world/` (T-389)                                                                                                                                                                                                                                                                                         |
| `renderer/match-replicas.ts`, `replicated-shapes.ts`, `precipitation.ts`, `projected-shadow.ts`, `projected-shadow-view.ts`, `world-emitters.ts` (and tests)                                                                               | `scenes/match/world/` (T-389)                                                                                                                                                                                                                                                                                         |
| `renderer/gui-font.ts`, `nameplate.ts`, `nameplate-rules.ts`, `radar.ts`, `radar-params.ts`, `wind-arrow.ts`, `wind-arrow-params.ts`, `wind-arrow-pose.ts`, `trajectory-aid.ts`, `trajectory-aid-params.ts`, `world-labels.ts` (and tests) | `scenes/match/hud/` (T-388; Q9)                                                                                                                                                                                                                                                                                       |
| the pure half of `renderer/gui-font.ts` (`glyphOf`, `glyphLayout`, `parseGuiFontMetrics`)                                                                                                                                                  | `shell/hud/gui-font-metrics.ts` (T-388; the shell never imports `scenes/`)                                                                                                                                                                                                                                            |

`scenes/match/effects.ts` named in T-386 would be a pure file by name (lint zone `PURE_KINDS`); the module is
`effect-triggers.ts`.

The projected shadows go to the scene, not the kit, because `projected-shadow-view.ts` draws with `renderer/camera-look.ts`
and only the match draws them (the kit test scene `debug/kit-frame.ts` imports them from the scene, a `debug/` file may).
The boot fetches are `scenes/match/sim/sim-files.ts` (new); `parseDevFogStart` no longer exists (T-379 made the fog
start a param), so there is nothing to place.

## Outside the app

- **Sim, formats and data** stay in their packages (`packages/sim`, `packages/snapshot`, `packages/terrain`,
  `packages/game-schema`, …). The index, manifest and release-file schemas go in `packages/game-schema` beside the
  content schemas.
- **Release and bundle tooling** is Rust under `tooling/` (INV-STRUCTURE-006): bundles in `tooling/asset-pack`, release
  files in a release tool when one is specified.
- **End-to-end harnesses** stay in `apps/game/e2e/`; a scene adds its checks there (`e2e/<scene>.ts`).
- **CDN folders** follow [asset-bundles.md](asset-bundles.md#cdn-layout) and
  [versions](../../release/versions.md#serving). Nothing is served publicly yet: release tooling writes them into the
  git-ignored local CDN directory `work/cdn/` (`sim/`, `client/`, `assets/`), served locally exactly as a CDN would
  serve them ([local now, CDN later](../../release/versions.md#local-now-cdn-later)). The dev server's `/__dev/` routes
  serve the `dev` version from the working tree.

## Open

1. Whether `net/` becomes engine-level (a connection that survives lobby to match) or stays per scene. Decided when the
   lobby scene is specified.
2. Whether the generic engine pieces (`store.ts`, `disposer.ts`, `event-bus.ts`, `engine/assets/`) move to a package
   once tooling or a second app wants them.

## Covers

- `apps/game/eslint.config.mjs` the import zones between `engine/`, `render-kit/`, `scenes/` and `shell/`
