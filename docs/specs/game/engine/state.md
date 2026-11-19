# State: reducers for the cold path

> **Status:** Partly built (the store and the purity zone, T-361). Page 2 of the [engine series](index.md). Decision: [ADR 0031](../../../adr/0031-engine-and-scene-architecture.md).

A general pattern for **discrete** state in the TypeScript shell: plain data, changed only by typed actions folded
through a pure reducer, with side effects described as data and run by the impure code that owns the resources. It is
the Elm architecture under Redux names, deliberately cut down so it never costs anything per frame; what it takes
from Elm and what it leaves is on [elm-architecture.md](elm-architecture.md).

The pattern is not tied to scenes. Any owner of discrete, action-rate state may use it, and should, unless it has a
reason recorded beside its code. The shell bus between the UI and the renderer already does
([`../shell.md`](../shell.md#one-bus), `apps/game/src/shell/game-bus.ts`).

## When to use it

Use it when **all** of these hold:

1. The state changes at action rate: on a click, a message, a loaded bundle, a timer boundary, a transition. A few
   times per second at most, not every frame or every tick.
2. The state is plain data, and the shell owns it (it is not the simulation's, and it is not a GPU or audio resource).
3. Something needs to see or react to its changes: a UI, a log, a test, another part of the same owner.

Never use it for state that changes every frame or every tick, for simulation state, or for resources:

| Fits the pattern (action path)                                          | Never in a reducer (frame path, or owned elsewhere)                                    |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A lifecycle phase: `resolving`, `loading`, `ready`, `leaving`, `failed` | Simulation state: positions, health, turns. The sim owns it; the frame reader reads it |
| Params and the [versions](../../release/versions.md) something runs     | Poses, bone matrices, animation thread times                                           |
| Readiness: which deferred bundles arrived, what is still pending        | Camera transform, orbit angles, drag deltas                                            |
| Discrete input: hover target, selection, an open menu, a chosen option  | Interpolated values, particle state, per-frame sound mixing                            |
| Commands in flight: leave, join, save, connect                          | GPU objects, audio nodes, asset leases, disposers                                      |
| Diagnostics to report: asset integrity failures, a refused peer         | Anything another store already holds                                                   |

The match's state is the simulation's. Nothing copies sim state into a reducer: that would allocate per tick and
duplicate rules the sim owns (INV-STRUCTURE-005). A store beside the sim holds only what its owner decides: its phase,
its params, what it is waiting for.

The same line holds for scenes without a simulation. A scene's reducer holds presentation and I/O state only: what is
shown, selected, loading or pending. A rule of the game (which parts or weapons a bot may take, what an item costs,
what a choice unlocks) comes from WebAssembly or the content pack, and the reducer only records the answer
(INV-STRUCTURE-005).

### Users

| Owner                 | Status                      | State it keeps                                                                                            |
| --------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------- |
| The shell bus         | Built (`shell/game-bus.ts`) | Renderer status, HUD settings, viewport, match HUD values                                                 |
| Each scene            | Planned                     | Phase, params, versions, readiness, discrete input, commands                                              |
| The scene manager     | Planned                     | The current and pending transition, its generation                                                        |
| The scene asset scope | Planned                     | Planned references, readiness outcomes, blocking-lane progress                                            |
| Later candidates      | Not designed                | A network session's connection state, a lobby's room list, settings, a replay browser, an account session |

A later candidate adopts the pattern by following this page; it does not need a change here. Where a candidate has
needs this page does not cover (persistence, cross-tab sync), its own spec adds them on top.

## Purity by file name

The file name says which side of the purity line a file is on, so a lint zone can enforce it and a diff shows it
without opening the file. The names are fixed in [`file-layout.md`](file-layout.md#files).

- **By default an owner has one pure file, `state.ts`**, holding its state type, initial state, action union, effect
  union, reducer and selectors: one module built around one central type, as the Elm guide advises
  ([elm-architecture.md](elm-architecture.md#practices-from-the-guide-this-design-follows)). A few hundred lines in it
  is fine.
- **It splits only when it grows unwieldy**, into the other fixed names below, never by habit. Splitting by layer for
  its own sake is the separation the guide warns against.
- In a folder shared with other code, the pure file is `<owner>.state.ts` (`scope.state.ts`), and its split parts
  `<owner>.<kind>.ts`.

| File           | May import                                                           | Owns                                                                        |
| -------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `state.ts`     | types only, or all of the below in one file                          | the state type and `initial*State(params)`; by default everything below too |
| `actions.ts`   | types only                                                           | the action union                                                            |
| `effects.ts`   | types only                                                           | the effect and command union                                                |
| `reducer.ts`   | state, actions, effects                                              | the reducer                                                                 |
| `selectors.ts` | state types; plain numeric helpers only from another pure-named file | `select*` reads                                                             |
| any other file | anything, three.js included                                          | resource ownership, dispatch wiring, the effect runner                      |

Pure files never import `three`, the engine, the asset runtime or audio, and never read `Date.now`, `performance.now`,
`Math.random`, `setTimeout` or `setInterval`. Time reaches a pure file only as an argument. An ESLint zone keyed on
these file names enforces it (`apps/game/eslint.config.mjs`, T-361): `@typescript-eslint/no-restricted-imports` lets a
pure file import values only from a relative path to another pure-named file and everything else only with
`import type`; `no-restricted-globals` refuses `Date`, `performance`, `crypto`, `setTimeout`, `setInterval`,
`requestAnimationFrame` and `queueMicrotask`; `no-restricted-properties` refuses `Math.random`, `Date.now` and
`performance.now`. Tests (`*.test.ts`) are outside the zone. Because lint cannot tell a plain numeric helper from an
impure module, a helper a selector needs is written in the pure file itself or in another pure-named file (T-361). Every other file is the impure side: the owner's factory, its effect
runner, its frame code.

## State is plain data

1. **It survives `JSON.parse(JSON.stringify(state))` unchanged.** No `Vector3`, no `Object3D`, no `AudioBuffer`, no
   lease, no `Map` keyed by object identity. A test asserts the round trip for each scene's state.
2. **It is replaced, never mutated.** A reducer returns the same reference when nothing changed, so a subscriber can
   compare references.
3. **Nothing is derivable.** A value computed from other fields is a selector, not a field.

> If a GPU device, an audio context or a clock is needed to observe it, it is not state.

Resources (objects, materials, leases, voices, unsubscribe functions) live in the impure code, keyed by what is in
state. Derived values (projections, ratios, sprite frames) are computed in selectors or in the frame code.

## Actions

- **One union per scene**, delivered whole to that scene's reducer. There are no per-slice namespaces and no slice
  machinery: a scene's state is small, and one flat reducer is less code than a composition of slices.
- **Type strings are namespaced by owner**: a scene's own actions use the scene's name (`match/turnBannerShown`,
  `customize/partChosen`), the manager's use `manager/` (`manager/transitionStarted`). **Shared lifecycle actions**
  that the manager, the asset scope or navigation dispatch into any scene use `scene/`, and every scene's union
  includes them: `scene/ready`, `scene/bundleArrived`, `scene/bundleFailed`, `scene/navigationFailed`,
  `scene/leaveRequested`. A fact that already happened is in the past tense (`bundleArrived`, `leaveSucceeded`); a
  request is named as one (`leaveRequested`).
- **Written as plain object literals** with a discriminating `type`. No generated action creators and no `.match`
  helpers: a literal union with an exhaustive `switch` gives the same type safety with no runtime code. This is the
  main place this design saves boilerplate.
- **Payloads are plain data** and are never restated from another contract. An action that carries a sim fact carries
  the frame record's own fields or its id, never a hand-written copy of its shape.
- **One intake path.** A scene's initial params and every later update go through the same reducer, so a scene
  rebuilt from params and a scene played forward cannot drift apart.

## The reducer

```ts
type Emit<Effect> = (effect: Effect) => void;
type Reducer<State, Action, Effect> = (
  state: State,
  action: Action,
  emit: Emit<Effect>
) => State;
```

- Returns state alone, like a React reducer. The one extra parameter, `emit`, pushes effects into a queue the caller
  owns. Returning `{ state, effects }` was rejected: one wrapper object per dispatch for the common case that emits
  nothing.
- The `switch` ends with a `default` that assigns the action to `never`, so a new action that no case handles fails
  typecheck.
- Each case is a short named function, exported so a test calls it directly.

## Effects

An effect is a plain-data description of something the reducer cannot do itself: create an object, start a sound,
publish an event, write to the shell bus, navigate. Three tests, all required:

1. **Plain data.** Names, indices and ids resolved ahead of time; never an object reference.
2. **The reducer needs no value back.** A value needed before deciding is resolved first and passed in the action. A
   result that arrives later is a [command](#commands).
3. **Deferrable and droppable.** It is safe to run a moment later, or not at all (muted audio, a disposed scene).

Effects have no identity and no order beyond their position in the queue. The impure code that owns the queue runs
them right after the dispatch that emitted them, then clears the queue by setting its `length` to 0, never by
allocating a new array.

## Commands

A command is an effect whose outcome comes back as an action: `{ type: 'requestLeave', onSuccess: 'scene/leaveSucceeded',
onFailure: 'scene/leaveFailed' }`. The reducer marks the request as pending in state and emits the command; the runner
does the asynchronous work and dispatches the named outcome.

- **Commands run on the action path only.** An async continuation never mutates anything the current frame already
  read.
- **Cancellation is state.** If the outcome is no longer wanted, the reducer ignores it because state has moved on. No
  `AbortController` is threaded through a reducer.
- **Outcomes are ordinary actions**, so a test replays a command by dispatching its outcome, without any I/O.
- **Asset loading is not a command.** It has its own lifecycle ([asset-loading.md](asset-loading.md)); readiness reaches
  a reducer as an ordinary action (`scene/bundleArrived`).

## The store

`createStore(initialState, reducer, effects, options)` is the whole runtime, about fifty lines (`apps/game/src/engine/store.ts`).
`effects` is the caller-owned queue the reducer's `emit` pushes into; `options.freeze` overrides the build default
(tests set it):

- `getState()`, `dispatch(action)`, `subscribe(listener)` (returns its unsubscribe), `dispose()`.
- `dispatch` runs the reducer and, only when the reference changed, notifies listeners from a stable snapshot (a
  listener added or removed during delivery does not change that delivery).
- In development builds, each accepted state is frozen (`freezeInDev`), on the action path only. Freezing replaces what
  Immer would give and is never applied on the frame path, where frozen objects can slow property access.
- Notification is synchronous. A per-dispatch option may defer and coalesce it to a microtask; no call site uses it
  until a notification storm is measured.
- After `dispose`, `dispatch` does nothing and `subscribe` adds nothing.

## The frame path never dispatches per frame

The frame code reads state through selectors that take time as an argument and return primitives or existing
references. It dispatches only when a boundary is crossed, which happens a few times per second at most (a scheduled
moment reached, a timeline finished). A frame where nothing crosses a boundary dispatches nothing and allocates nothing.

Scheduled things (a delayed sound, a timed transition) are **state, not timers**: a due time stored in state, checked
by the frame code against the frame clock. `setTimeout` and `setInterval` are not used for anything a scene presents,
because they read a different clock, keep running when the loop stops, and need clearing on every teardown path.

## Selectors

- Named `select*`. Plain functions, hand-written.
- **No memoisation library.** A selector that takes the frame time has a cache hit rate near zero.
- A selector returns a primitive or a reference already in state, never a new object.

## Tests

- Colocated Bun tests beside the module. A reducer test needs no GPU, no audio and no mocks.
- `foldActions(reducer, initialState, actions)` returns `{ state, effects }` with its own collector: the body of most
  tests.
- Each scene state passes the JSON round trip.
- Commands are tested by dispatching their outcome actions.

## Not used for now

These are left out of the current design because nothing needs them yet. None is forbidden: a later owner that fits
one adopts it and says so in its own spec. The one hard limit is the frame path, which never allocates (AGENTS.md).

| Alternative                                        | Why it is not needed yet                                                                           | Would fit when                                                                                                                                      |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A reducer per entity (bot, projectile) with slices | Match entities are the simulation's; a store per entity costs a store, a queue and a callback each | Entities the shell owns and that change at action rate (lobby players, inventory slots, chat threads)                                               |
| Slices inside one reducer                          | Today's owners have small state; one flat reducer is less code                                     | An owner's state grows into independent regions; each slice stays pure and the combiner returns the same reference when no slice changed            |
| The frame as an action                             | It would dispatch and allocate every frame                                                         | Never per frame; a low-rate clock (once per second, a countdown) may be an action                                                                   |
| One root model for the whole app                   | Each scene's state lives and dies with the scene                                                   | State that must outlive scenes (session, settings) gets its own store at engine level, as the shell bus is                                          |
| Generated action creators, slice factories         | A literal union with an exhaustive `switch` does the same with no runtime code                     | An owner has many actions derived from an external contract (a network message union), where generating them avoids restating payloads              |
| Immer, Redux Toolkit, middleware, thunks, devtools | The hand-written store is about fifty lines and the shell bus shows it is enough                   | A measured need: deeply nested cold-path state where spread updates become error-prone, or a devtools timeline for a complex flow, in a debug build |
| Effects parked in state (`pendingEffects`)         | `emit` into a caller-owned queue does the job without a transient outbox in state                  | Effects must survive a reload (an offline queue), where persisting them is the point                                                                |
| A memoised selector library                        | Its hit rate is near zero against a monotonic clock                                                | An expensive derived value on the action path or in the UI, read many times between changes                                                         |

## Covers

- `apps/game/src/engine/store.ts` the store, `deepFreeze` and the `foldActions` test helper
- `apps/game/eslint.config.mjs` the purity zone over pure file names
