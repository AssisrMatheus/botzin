# Engine, scenes and assets

> **Status:** Partly built. The pages whose code has landed have a `Covers` section (T-361 onwards); the others are
> planned. Each page gains one, and the code gains its `// spec:` citations, in the commit that builds it
> ([`architecture/doc-links.md`](../../../architecture/doc-links.md)). Decisions: [ADR 0031](../../../adr/0031-engine-and-scene-architecture.md),
> [ADR 0032](../../../adr/0032-sim-client-and-asset-versions.md).

How the browser game is organised around three.js once it has more than one screen: one engine per page, scenes that
manage themselves, the state, events and asset lifecycle a scene is built from, and the rendering code every scene
reuses so that a menu, a character customisation screen and a match draw the same way.

The match was one factory, `createMatchEngine` in `renderer/match-engine.ts`, that created the renderer, the scene,
the pipeline, the objects and its own animation loop; T-393 deleted it, and `scenes/match/scene.ts` now composes the
modules it was cut into. These pages describe that split.
They do not schedule that work; tasks do.

## Reading order

Each page depends on the ones before it. Read them in this order.

| #   | Page                                                     | Covers                                                                                                                           |
| --- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 0   | [`principles.md`](principles.md)                         | The rules every page follows: performance first, purely functional, decouple for reuse, SOLID in functional form, DRY not a goal |
| 1   | [`elm-architecture.md`](elm-architecture.md)             | The Elm architecture: what it is, its benefits and costs, and what this design adopts, adapts and does not use for now           |
| 2   | [`state.md`](state.md)                                   | Reducer-shaped state for anything discrete and action-rate: actions, effects, commands, the store, purity by file name           |
| 3   | [`../../release/versions.md`](../../release/versions.md) | The sim, client and assets versions, how they require each other, and how they travel                                            |
| 4   | [`engine-and-scene.md`](engine-and-scene.md)             | What the engine owns for the whole page, what each scene owns, the frame loop, disposal                                          |
| —   | [`renderer-backends.md`](renderer-backends.md)           | Backend selection, the WebGPU shell, the WebGL 2 Classic fallback shell, and testing a backend                                   |
| 5   | [`scene-management.md`](scene-management.md)             | The scene registry, params, transitions, supersession, the per-scene event bus, navigation                                       |
| 6   | [`asset-bundles.md`](asset-bundles.md)                   | What an asset bundle is, how bundles sit in versioned CDN folders, manifests and addressing                                      |
| 7   | [`asset-loading.md`](asset-loading.md)                   | The asset runtime and scene asset scope: blocking and deferred lanes, leases, readiness, GPU caches                              |
| 8   | [`render-kit.md`](render-kit.md)                         | The render stack from a preset, shape templates and views, materials, terrain and interiors                                      |
| 9   | [`animation.md`](animation.md)                           | Shared per-shape animation data, per-instance pose state, thread mechanics, drivers                                              |
| 10  | [`shader-warm-up.md`](shader-warm-up.md)                 | Compiling a scene's pipelines before it is shown                                                                                 |
| 11  | [`camera-rigs.md`](camera-rigs.md)                       | Camera controllers a scene creates and owns                                                                                      |
| 12  | [`pools.md`](pools.md)                                   | Object pools and fixed-capacity buffers for short-lived things                                                                   |
| 13  | [`effects.md`](effects.md)                               | Particles, debris, decals, splashes, shakes: effect kits without decisions                                                       |
| 14  | [`audio.md`](audio.md)                                   | One audio context per engine; listener, voices and loops per scene                                                               |
| 15  | [`picking.md`](picking.md)                               | Pointer hit tests for menus, customisation and the match                                                                         |
| 16  | [`scene-levers.md`](scene-levers.md)                     | How lever groups follow a scene's lifetime                                                                                       |
| 17  | [`file-layout.md`](file-layout.md)                       | Folders, where each file goes, what each may import, naming of folders, files and symbols; how today's files move                |
| —   | [`koota.md`](koota.md)                                   | What we learn from koota (pmndrs's ECS) about performance and organisation, and why it is not a dependency; read after page 8    |
| —   | [`patterns.md`](patterns.md)                             | The design patterns the series uses now, and those not used yet with when they would fit; read after page 5                      |

## Principles

[`principles.md`](principles.md) is the rule set every page follows, in priority order: performance first (nothing
allocated on the frame path), purely functional code with mutation only in buffers an owner holds, decoupling for
reuse rather than for readability, SOLID in functional form, DRY left to the specs, and a failing check diagnosed
before anything is changed to pass it. In short, for this series:

- **A scene manages itself.** It gets the engine's shared capabilities and its params and decides everything else.
  Scenes affect each other only by navigating with params ([scene-management.md](scene-management.md#navigation)).
- **Two paths.** The action path (a few times per second) may allocate; the frame path never does. The reducer
  machinery of [`state.md`](state.md) is action-path only.
- **The shell holds no game rules** (INV-STRUCTURE-005). The simulation is Rust in WebAssembly and owns match state.
- **One renderer, one GPU device per page** ([engine-and-scene.md](engine-and-scene.md#one-renderer-per-page)).
- **Every version travels** with every scene transition ([`../../release/versions.md`](../../release/versions.md#carrying-the-versions)).

## Design patterns

[`patterns.md`](patterns.md) names the patterns this series uses (Facade, Template Method, Command, Observer, Mediator,
Strategy, Flyweight, Prototype, Proxy, Adapter, Memento, Object Pool) and the ones not used for now (Singleton, State
objects, Composite behaviour trees, Chain of Responsibility, Iterator, Visitor, Decorator, Bridge, Abstract Factory,
Builder), each with the
risk the [refactoring.guru catalogue](https://refactoring.guru/design-patterns/catalog) lists and how this design
guards against it, without classes and without per-frame allocation. Nothing on that page is forbidden: a pattern not
used now is adopted when a new feature fits it.

## Where the code will live

[`file-layout.md`](file-layout.md) places every piece: `apps/game/src/engine/`, `render-kit/` and `scenes/<name>/`,
what each may import, the naming scheme, and how today's files move there.
