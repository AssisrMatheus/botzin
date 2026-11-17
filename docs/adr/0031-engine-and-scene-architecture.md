# 0031. Engine and scenes: one renderer per page, self-managing scenes, reducers only on the action path, shared rendering code instead of an actor framework

- **Status:** Accepted with changes R1-R10 (independent re-architect review, 2026-11-17); R1-R10 applied to the specs
  the same day ([Review](#review-2026-11-17)).
- **Date:** 2026-11-17

## Context

- **Owner request, 2026-11-17.** The game will have several scenes besides the match (character customisation, a 3D
  menu, others), each a black box that receives params (a user id, a map name; not decided) and decides everything
  inside itself. Rendering must be reusable so that those scenes draw exactly like the match while behaving
  differently. Performance and low allocation come before decoupling: "I rather have the code more coupled and highly
  performatic than split it and lose performance." Where code is coupled for speed, the contract is written down
  (spec to code, code to spec).
- **Owner rules, later the same day.** The code is purely functional. Low or no allocation and high performance come
  before decoupling done for its own sake or for readability; decoupling is for code that will be reused. DRY is not a
  goal (the specs carry shared knowledge); SOLID is. The Elm architecture is the reference for the state design, with
  its benefits and costs stated.
- **The port today.** `createMatchEngine` (`apps/game/src/renderer/match-engine.ts`, about 3 500 lines) creates the
  renderer, the scene, the pipeline, the objects and its own `setAnimationLoop`. Assets are fetched file by file
  (`dev-assets.ts`, `ktx-textures.ts`, `match-scene-objects.ts`, `audio/match-audio.ts`) with no cache, priority or
  cancellation. The shell bus (`shell/game-bus.ts`) is already a pure reducer with plain-data state
  ([`specs/game/shell.md`](../specs/game/shell.md#one-bus)).
- **What already holds.** The simulation is Rust in WebAssembly and owns match state (INV-STRUCTURE-005,
  INV-PLATFORM-002). The shell reads it in place from a fixed binary frame (ADR 0024). Drawn motion is at the frame rate
  (INV-PLATFORM-007). Nothing may allocate per frame or tick (AGENTS.md). Rendering is three.js on WebGPU only
  (INV-PLATFORM-001).
- **The reference design studied.** A data-driven three.js engine organised as the Elm architecture under Redux names:
  reducers per scene and per entity (with slices, generated action creators, and an update callback and effect queue
  per entity), scenes run through a fixed lifecycle by a scene manager, a per-scene event bus, and reference-counted
  asset bundles with blocking and background lanes. Its per-entity reducers exist because that engine has no local
  simulation and rebuilds entity state from server events. The port has a local simulation. The owner asked that the
  specs carry everything a developer needs without that project, so it is not cited; what was taken from it is written
  out in full in [`state.md`](../specs/game/engine/state.md),
  [`scene-management.md`](../specs/game/engine/scene-management.md) and
  [`asset-loading.md`](../specs/game/engine/asset-loading.md).
- **pmndrs first.** AGENTS.md asks for a pmndrs library as the first candidate wherever one fits. koota, pmndrs's ECS
  state library, was read on 2026-11-17 (README and release notes, v0.6.6) and is the first alternative below.
- **Design patterns read for this decision**: the refactoring.guru catalogue, summarised with what each one costs here
  in [`specs/game/engine/patterns.md`](../specs/game/engine/patterns.md).

## Decision

1. **One engine per page, one `WebGPURenderer` (one GPU device).** The engine owns the canvas, renderer, frame loop,
   viewport, pointer source, asset runtime, GPU content caches, audio context, versions, scene manager and shell-bus
   binding. It owns no camera and no scene content ([engine-and-scene.md](../specs/game/engine/engine-and-scene.md)).
2. **Scenes are self-managing black boxes.** Each owns its three.js `Scene`, cameras, render stack instance, store, event
   bus, asset scope, views, drivers, pools and lever groups. The engine's loop calls exactly one function per frame,
   the active scene's `frame`, and the scene decides its update order. Scenes affect each other only by navigating with
   plain-data params.
3. **The scene manager** runs a fixed lifecycle (resolve, plan assets, load the blocking lane, create, warm up shaders,
   activate, dispose the previous scene), with one abortable scope per transition, supersession by a newer request,
   and an `exclusive` option that disposes the previous scene first when two would exceed the memory budget
   ([scene-management.md](../specs/game/engine/scene-management.md)).
4. **Reducer-shaped state for discrete, action-rate state, never for the frame path.** Plain-data state, a literal
   action union with an exhaustive `switch`, `(state, action, emit) => state` with effects pushed into a caller-owned
   queue, commands whose outcomes come back as actions, and purity enforced by file name. The pattern is generic: scenes,
   the scene manager and the asset scope are its first users, and later owners of similar state adopt it without a new
   decision ([state.md](../specs/game/engine/state.md)).
5. **No actor framework for match entities, for now.** No per-entity store, slices, generated creators or per-entity
   update callback for bots, projectiles or items: they are the simulation's, and a driver per scene reads the sim frame
   and writes into views in one flat loop. This is not a ban on per-entity state: entities the shell itself owns and
   that change at action rate (lobby players, inventory slots) may use the state pattern per entity when a feature
   needs it ([state.md](../specs/game/engine/state.md#not-used-for-now)).
6. **Rendering is reused as code.** A render kit of factories and plain functions (render stack from a graphics preset,
   shape templates and views, animation data and mechanics, camera rigs, effect kits, pools, picking) that each scene
   instantiates and drives ([render-kit.md](../specs/game/engine/render-kit.md)). Views have write methods and no
   behaviour; drivers hold the behaviour.
7. **Asset bundles and their lifecycle.** Bundles named by logical name in versioned, immutable CDN folders; an engine
   runtime with prioritised fetches, de-duplication, one retry, a decode bound, reference counts and grace eviction; a
   scene scope with blocking and deferred lanes, readiness as values, and run-time leases; GPU content caches shared
   across scenes ([asset-bundles.md](../specs/game/engine/asset-bundles.md),
   [asset-loading.md](../specs/game/engine/asset-loading.md)).
8. **File layout by owner, then domain.** `apps/game/src/engine/` (one per page), `render-kit/` (shared rendering
   code), `scenes/<name>/` (everything only that scene uses), with import zones between them, fixed names for the pure
   state files, kebab-case modules named after what they create, and no barrels, `index.ts`, `utils.ts` or `types.ts`
   dumping grounds. Code moves into the kit when a second scene needs it, and into a package when a second app does
   ([file-layout.md](../specs/game/engine/file-layout.md)).
9. **Principles, in priority order**: performance first; purely functional, with mutation only in buffers and objects an
   owner holds and never visible to pure code; decouple for reuse, not readability; SOLID in functional form; DRY left
   to the specs ([principles.md](../specs/game/engine/principles.md)). The Elm architecture is adopted as the state
   design's lineage, with each of its features marked adopted, adapted or not used for now
   ([elm-architecture.md](../specs/game/engine/elm-architecture.md)).

10. **The shell holds no game rules in any scene.** A scene's reducer holds presentation and I/O state only; a rule of
    the game (which parts a bot may take, what an item costs) comes from WebAssembly or the content pack
    (INV-STRUCTURE-005, [state.md](../specs/game/engine/state.md#when-to-use-it)).

### Review, 2026-11-17

The independent `re-architect` review accepted this ADR with changes R1-R10, all applied to the specs the same day:

| Id  | Change                                                                                                                              | Where                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| R1  | Import zones match the composition: `shell/Game.tsx` imports the registry; the GPU cache is generic and takes builders from the kit | `file-layout.md`, `asset-loading.md`                  |
| R2  | GPU memory baseline asserted after a cache flush; the cache budget, its accounting and eviction defined                             | `asset-loading.md`, `engine-and-scene.md`             |
| R3  | Shader warm-up uses a visible, unculled warm-up group and an offscreen frame through the stack; `compileAsync` is only a head start | `shader-warm-up.md`                                   |
| R4  | Effect and sound triggers in preallocated queues; the visual queue named the effect trigger queue; frame metrics allocation-free    | `effects.md`, `audio.md`, `engine-and-scene.md`       |
| R5  | One action namespace rule: `<scene>/…`, `manager/…`, and shared `scene/…` lifecycle actions in every scene's union                  | `state.md`, `scene-management.md`, `file-layout.md`   |
| R6  | The sim's fixed tick inside a scene's `frame`, `alpha` from the fixed loop, hidden tabs open                                        | `engine-and-scene.md`                                 |
| R7  | Lever schemas are `<module>-params.ts` as in the code; existing group names kept; groups follow the active scene                    | `scene-levers.md`, `camera-rigs.md`, `file-layout.md` |
| R8  | Versions filled only when absent; a failed exclusive load falls back to a named scene                                               | `scene-management.md`                                 |
| R9  | The INV-STRUCTURE-005 line for scenes without a simulation                                                                          | Decision 10, `state.md`                               |
| R10 | The terrain is drawn from the sim release's derived heights, not the `.ter`                                                         | `asset-bundles.md`                                    |

## Why

| Alternative                                                                                             | Why it lost                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [koota](https://github.com/pmndrs/koota) (pmndrs ECS state library, listed first under the pmndrs rule) | The game's entities are the simulation's, so an ECS in the shell would mirror sim state each tick; its convenient paths allocate (per-call query arrays, snapshot objects, archetype moves); plain arrays rather than typed arrays; a second state model beside the reducers; pre-1.0 with breaking minors; and the owner does not want every value modelled as a trait. Owner, 2026-11-17: not a dependency; learn from it when a problem calls for it ([koota.md](../specs/game/engine/koota.md)) |
| A `WebGPURenderer` per scene                                                                            | A device per renderer: every pipeline, texture and transcode rebuilt per scene switch, with a compile stall; output settings could drift, breaking "draws like the match"                                                                                                                                                                                                                                                                                                                           |
| The reference design's actors with per-entity reducers                                                  | Duplicates the simulation's state and rules in TypeScript (INV-STRUCTURE-005) and costs a store, a queue and a callback per entity, with allocation per tick                                                                                                                                                                                                                                                                                                                                        |
| Generated action creators and slice factories                                                           | Runtime code and type machinery that a literal union with an exhaustive `switch` replaces at no runtime cost                                                                                                                                                                                                                                                                                                                                                                                        |
| Keep `createMatchEngine` and add scenes beside it                                                       | Each new scene would copy renderer setup, loading and lighting, and drift from the match's look                                                                                                                                                                                                                                                                                                                                                                                                     |
| A general entity-component system in TypeScript                                                         | The simulation is the entity system; a second one in the shell would mirror sim state every tick                                                                                                                                                                                                                                                                                                                                                                                                    |
| Redux Toolkit or another state library                                                                  | Generated plumbing, Proxy-based state (Immer) and middleware for problems the shell does not have; the shell bus already shows the hand-written store is enough                                                                                                                                                                                                                                                                                                                                     |
| A scene-graph framework (a React three.js renderer)                                                     | Per-object reconciliation and callbacks per frame; the shell keeps React for the DOM HUD only (shell spec)                                                                                                                                                                                                                                                                                                                                                                                          |

## Consequences

- `createMatchEngine` is cut into engine, render kit and the match scene, in tasks with their own oracles; the match's
  visual parity goldens and the allocation test (T-214) must keep passing through the cut.
- New scenes cost a `scenes/<name>/` folder with its hooks, its state and its driver; their rendering is the kit's.
- `tooling/asset-pack` must produce bundles with manifests and an index (its own task).
- Two scenes can be alive during a non-exclusive transition; GPU memory peaks then, which is why `exclusive` exists.
- Every page in `specs/game/engine/` is `Planned`; each gains a `Covers` section when its code lands.
- What must stay true: one renderer per page; no reducer dispatch per frame; no sim state copied into shell state; a
  scene reaches another only by navigation; every scene resource is registered with its scene's disposer.
- Patterns and techniques this decision does not use are not used **for now**; a later feature that fits one adopts it
  in its own spec ([patterns.md](../specs/game/engine/patterns.md#not-used-for-now)).
