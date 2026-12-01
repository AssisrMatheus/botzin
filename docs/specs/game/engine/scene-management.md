# Scene management

> **Status:** Partly built (the event bus, T-361; the manager, scope, navigation, registry and params, T-362). Page 5 of the [engine series](index.md). Depends on [`state.md`](state.md),
> [`../../release/versions.md`](../../release/versions.md) and [`engine-and-scene.md`](engine-and-scene.md).

How scenes are named, how one is loaded with its params, how a transition replaces the previous scene, how a newer
request cancels an older one, how a scene hears and says things through its own event bus, and how one scene sends
the player to another.

## Scenes and their params

A **scene** is one screen of the game that owns its own three.js graph: a match, a lobby with a 3D backdrop, the
character customisation turntable, a replay viewer. Each scene has a name and a params type.

```ts
type SceneParams = {
  match: {
    versions: Versions;
    map: string;
    room: RoomRef | null;
    setup: MatchSetup;
  };
  customize: { versions: Versions; userId: string };
  menu: { versions: Versions };
};
```

- **Params are plain data** ([state.md](state.md#state-is-plain-data)): they can be written into a URL, logged, and
  replayed. They never hold an object, a callback or a lease.
- **Every params type has `versions`** ([versions](../../release/versions.md#carrying-the-versions)).
- The exact fields of each scene's params are that scene's own contract and live on its page. Which ones exist (user
  id, map name, room) is still open; this page fixes only the mechanism.

## The registry

`scenes/registry.ts` maps each name to a dynamic import of its module, so a scene's code is fetched only when a player
goes there:

```ts
const sceneModules = {
  customize: () => import('./customize/scene.ts'),
  match: () => import('./match/scene.ts'),
  menu: () => import('./menu/scene.ts')
} satisfies Record<
  keyof SceneParams,
  () => Promise<{ scene: SceneDefinition }>
>;
```

An unknown name is a typecheck error at call sites that pass a literal, and a returned `UnknownSceneError` for a name
read from a URL (`loadSceneDefinition`). The match is its first entry (T-379), in every build: what a build can load
depends on its assets, not on the registry;
`UnknownSceneError` lives in `engine/scenes/scene-definition.ts`, so the registry imports no manager code.

## The scene lifecycle

Every scene module exports one definition with the same hooks; the scene manager is their only caller and always runs
them in this order (the Template Method pattern: the order is fixed, the hooks are the scene's).

```ts
type SceneDefinition<Data> = {
  resolve: (context: ResolveContext, input: unknown) => Promise<Data | Error>;
  planAssets: (data: Data) => AssetPlan;
  create: (context: SceneContext, data: Data) => Promise<Scene | Error>;
  exclusive?: boolean;
};

type Scene = {
  frame: (info: FrameInfo) => void;
  warmUp?: (signal: AbortSignal) => Promise<void>;
  activate: () => void;
  dispose: () => void;
};
```

```text
loadScene(name, input)
  1. resolve(context, input)     validate untrusted input into params, check versions, fetch what the scene needs to plan
  2. planAssets(data)            pure: which bundles block creation, which load in the background
  3. scope.assets.load(plan)     start both lanes; wait for the blocking lane only
  4. create(context, data)       build the graph, views, drivers, store; nothing is drawn yet
  5. warmUp(scene)               compile pipelines before the first visible frame (shader-warm-up.md)
  6. activate()                  attach input, start the scene's frame, publish UI state
  7. previous.dispose()          the old scene goes only now
  8. events: scene:ready
```

- **`resolve` receives `unknown`.** Input may be params the page read from its URL, or come from another scene or
  storage, so `resolve` narrows it and
  returns an `Error` instance on anything it cannot accept. It may fetch (a room's settings, a saved profile) through
  capabilities on its context, under the transition's abort signal.
- **`planAssets` is pure**: a function of the resolved data, so a test checks a plan without a network.
- **`create` may await** what it needs beyond the plan (for example compiling a WebAssembly module from bytes the plan
  loaded), always under the transition's signal.
- **A scene draws nothing before `activate`.** `create` builds; `activate` subscribes to input and publishes its first
  UI state, and the manager then makes the scene's `frame` the loop's one function.
- **Hooks use method syntax** in the type, so a definition over its own `Data` fits the registry's
  `SceneDefinition<unknown, Engine>`. An optional `urlQuery(data)` hook returns the URL-safe params the shell writes
  (see [Navigation](#navigation)). A hook that throws is a failure like a returned `Error`.
- **Once a scene activates, its transition cannot fail.** Disposing the previous scene, writing the URL and the
  `scene:ready` listeners run guarded: an error there goes to `reportError` and the new scene keeps its scope.
- **`loadScene` never rejects.** It resolves with the outcome: `ready`, `aborted` (superseded or disposed), `failed`
  (with the error) or `reloading` (a version mismatch).

- After `scene:ready` is delivered the manager invokes its optional `onReady` observer with the live transition's
  disposer (T-371). The development frame measurement registers its metrics subscription with that disposer. The
  page's development-only comparison switch reaches the engine's warm-up callback and can bypass that one step.

## Transitions

- **One scope per transition.** Each `loadScene` creates a new scope ([engine-and-scene.md](engine-and-scene.md)):
  its own `AbortController`, disposer, asset scope and event bus.
- **A newer `loadScene` supersedes a pending one.** The manager keeps a generation counter. Every step re-checks that
  its transition is still the current one and that its signal is not aborted; a superseded transition disposes its
  scope and any half-created scene and stops with an `AbortError`.
- **An abort is not a failure.** A superseded or disposed transition publishes no `scene:error` and changes no status.
  If its cleanup throws, the transition still aborts its state but returns `failed` with the cleanup error.
- **The new scene activates before the old one is disposed**, so there is never a frame without a scene to draw. The
  previous scene keeps drawing until then.
- **Exclusive scenes trade that for memory.** For two heavy scenes, keeping both alive for the length of a load can
  exceed the GPU memory budget (ADR 0016: 32 MiB of textures on a phone). A definition with `exclusive: true` makes the
  manager dispose the previous scene before step 3; the shell shows its loading overlay meanwhile. The match is
  exclusive; menus are not. **If an exclusive load fails**, nothing is left to draw, so the manager shows the error on
  the shell bus and loads the engine's fallback scene (an engine option, the menu once it exists) with the same
  `Versions`; if the fallback fails too, the error overlay stays.
- **Failure is cleaned up, then reported.** On an error in any step, the manager disposes the pending scene and its
  scope, sets the bus status to `error`, and publishes `scene:error` with the cause, only if the transition is still
  the current one. The failed scope's bus is gone by then, so `scene:error` goes to the previous scene's bus, which,
  if still alive, keeps running.
- **Teardown is guarded.** A failed scene disposer cannot prevent its scope from being disposed, whether the scene
  is active, partially created, superseded or exclusive. Active teardown clears the active reference first, then
  detaches the frame, disposes the scene and disposes its scope. A partial scene is released once; cleanup
  aggregates errors without replacing the original transition failure. Manager disposal also attempts store
  disposal if active teardown fails. After activation, previous-scene cleanup errors go to `reportError`, not to
  the live scene's failure path.
- **Only meaningful UI state crosses to the UI**: the bus gets `status`, the scene name, its `Versions` and the loading
  progress of the blocking lane.

## Versions on every transition

- The manager fills `versions.client` and `versions.assets` from the engine **only when the input has none** (a scene
  navigating within this page). Input that came from outside the page (a URL, a room, a replay, the active-match
  record) keeps its own values, so the check below can see a mismatch. A scene never writes them.
- `resolve` returns a `VersionMismatchError` when the input's `client` or `assets` differ from the engine's. The
  manager answers it with the reload of [versions](../../release/versions.md#when-versions-do-not-fit), not with an
  error screen.
- A scene with a simulation checks in `resolve` that its `sim` version accepts this client and passes the ABI check
  ([versions](../../release/versions.md#the-abi-check)) before it plans any asset.
- The `Versions` a scene was loaded with are in its state and are the ones it passes on when it navigates.
- **The first scene of a page load comes after the active-match check.** If the device holds an active-match record whose
  client is not this page's, the page reloads into that client before any scene loads; if it is this page's and the
  `#` fragment carries the room's secret, the first scene is the match, rejoined with the record's `Versions`
  (INV-RELEASE-002, INV-NET-003, [versions](../../release/versions.md#opening-the-game-during-a-match)).
- **A scene that joins or creates a match** checks the room's client version against the engine's; a different one is
  the reload above, not an error.

## Navigation

A scene sends the player elsewhere with `context.navigate(name, params)`, the only way scenes affect each other.

- It is a command ([state.md](state.md#commands)): the scene's reducer marks `leaving`, emits
  `{ type: 'navigate', name, params }`, and the effect runner calls `context.navigate`. The manager then runs a normal
  transition. If that transition fails, the current scene stays and receives `scene/navigationFailed`, one of the shared
  lifecycle actions every scene's union includes ([state.md](state.md#actions)). `context.navigate` resolves to the
  failure (or nothing), and `runNavigateCommand` performs the command and dispatches the action.
- A scene knows only the names and params types of the scenes it can go to, never their code.
- The page URL follows the active scene: the page writes the scene name and its URL-safe params into the address bar
  (history `replaceState` or `pushState` as the scene chooses), and the first scene of a page load comes from the
  params the page read from its URL ([the shell](../shell.md#the-page-url)): the engine and the scenes never read it.
  The `#` fragment is never rewritten, because it carries room secrets (INV-NET-003). `sceneUrl`
  (`pages/_page.ts`) sets `scene=<name>` and the scene's `urlQuery`, keeps every other query parameter (debug flags)
  and copies the fragment byte for byte; the manager calls an injected `writeUrl` after `scene:ready`, which the engine
  passes to the page's `writeScene` for every scene but the first of a page load.

## The scene event bus

Events belong to one scene, never to the engine.

- **Created per transition** by the manager and handed to the scene through its context; disposed with the scope,
  which also removes every subscription.
- **A closed union**, discriminated by `type`, so a subscriber narrows without casts:

  | Event                                             | When                                                                                                                                                    |
  | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `scene:loading`                                   | Before any blocking asset is requested. Mirrored to the shell bus as `status: loading`, which is where it is observed: the scene has not subscribed yet |
  | `scene:ready`                                     | After loading, creation, warm-up, activation and disposal of the previous                                                                               |
  | `scene:error`                                     | A current transition failed; carries the cause                                                                                                          |
  | `pointer:enter`, `pointer:leave`, `pointer:click` | Discrete picking results ([picking.md](picking.md))                                                                                                     |

  A scene adds its own members to its own bus type; widening it to `{ type: string; detail: unknown }` is not allowed:
  `createEventBus<Event>()` resolves to `never` for a union whose `type` is plain `string`, so it fails typecheck.

- **Subscription is per type**: `on(type, listener)` narrows the listener to that member and returns the unsubscribe
  (`apps/game/src/engine/event-bus.ts`).

- **Delivery uses a stable snapshot of listeners**: a listener added or removed during delivery does not change that
  delivery.
- **Events never cross scenes and never carry per-frame values.** A discrete event that changes what the scene shows
  is dispatched as a scene action, so it is in the scene's state and its log.
- The shell bus ([`../shell.md`](../shell.md#one-bus)) is separate: it lives for the whole page and is the only channel
  to the UI. A scene writes to it through effects; it never hands its own event bus to the UI.

## Tests

- The manager is built from injected dependencies (`createScope`, `createAssets`, `loadDefinition`, `publishStatus`,
  `setFrame`, `warmUp`, `requestReload`, `writeUrl`, `reportError`, the fallback name), so its ordering, supersession, error and abort
  rules are tested with fake scenes and no GPU. Its own state (active scene, pending transition, generation) is a
  reducer in `engine/scenes/state.ts`.
- Each scene's `resolve` is tested with valid input, malformed input and mismatched versions; `planAssets` with plain
  data.

## Covers

- `apps/game/src/engine/scenes/` the scene manager, its state, the transition scope, the definition contract and
  navigation
- `apps/game/src/scenes/registry.ts` the scene registry
- `apps/game/src/scenes/params.ts` every scene's params type; the shell imports this file (types) and the registry, no
  other `scenes/` file
- `apps/game/src/engine/event-bus.ts` the typed per-scene event bus
