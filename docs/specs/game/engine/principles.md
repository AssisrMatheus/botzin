# Principles

> **Status:** Planned. Page 0 of the [engine series](index.md): every other page applies it. Owner rules, 2026-11-17.

The rules every page of the series follows, in priority order. When two conflict, the earlier one wins, and the
deviation is written down where it happens.

## 1. Performance first

Low or no allocation and high frame rate come before decoupling and before readability.

- **The frame path allocates nothing in the steady state.** It reads state, samples, and writes into objects created
  ahead of time (AGENTS.md: "Allocate nothing per frame or tick").
- **The action path may allocate**: a click, a sim event, a loaded bundle, a scene transition. It runs a few times per
  second.
- **Where a cleaner structure costs frame-path work, keep the faster code** and write the contract in the spec, not in
  the code's shape. A recorded deviation names the rule it overrides and why.
- Performance is measured, not assumed: a claim that something is faster cites a run (the allocation test of T-214,
  frame metrics, the Inspector).

## 2. Purely functional

The code is written as functions over data. There are no classes, except `Error` subclasses and third-party base
classes we must extend (a three.js `Material` or `Node`), as
[`best-practices/typescript.md`](../../../best-practices/typescript.md) already requires.

- **Data is plain and immutable.** State, actions, effects, params, manifests and versions are plain objects and
  arrays, replaced and never mutated ([state.md](state.md#state-is-plain-data)).
- **Logic is pure functions.** Reducers, selectors, plans, compatibility checks, layout and timing rules take
  everything they need as arguments (time included) and return a value. They read no clock, no randomness and no
  hidden state.
- **Effects are described, then performed.** A pure function returns or emits a description of what should happen; the
  owner of the resource performs it ([state.md](state.md#effects)). This is the functional core and imperative shell
  split.
- **Composition, not inheritance.** Behaviour is combined by passing functions and plain records of functions
  (capabilities), never by extending a type.
- **Closures hold private state** in a `create*` factory, the functional stand-in for an object: the factory is the
  only code that can reach it.

### Where mutation is allowed

Pure functional code that allocates a new value for every change cannot meet rule 1 at sixty frames per second. So
mutation is allowed, and only, in these places:

1. **Buffers and objects an owner created and holds**: typed arrays, bone matrices, three.js objects, GPU buffers, audio
   nodes, pools. The frame code writes into them in place.
2. **A factory's own private bindings**: the current state reference of a store, a generation counter, a free list.
3. **Caller-owned queues cleared by length** (`effects.length = 0`).

Mutation is never visible to pure code: a pure function never receives a buffer it can mutate, and never sees a value
change under it. This is the same arrangement as a functional language's runtime, which mutates the DOM or memory
behind pure code.

## 3. Decouple for reuse, not for readability

- **Split code when two users need it**: a second scene needs a view, a second app needs the store. Then the shared part
  moves out ([file-layout.md](file-layout.md#strategy)).
- **Do not split code only to make it shorter or prettier.** A scene that is one longer file with its parts wired
  directly is preferred over a scene spread across layers that call each other per frame.
- **Coupling inside an owner is fine.** A scene's driver, views, rig and effects may know each other; the scene is the
  boundary that hides them (the Mediator role, [patterns.md](patterns.md#used)).
- **Coupling across owners goes through data**: params, actions, effects, events, manifests. Never through reaching into
  another owner's objects.

## 4. SOLID, in functional form

SOLID is kept, translated to functions and data.

| Principle                 | Here                                                                                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Single responsibility** | One subject per file and per function ([file-layout.md](file-layout.md#strategy)). A reducer decides; an effect runner performs; a view draws; a driver chooses. None does another's job                                         |
| **Open/closed**           | Closed unions with exhaustive `switch`: adding an action, effect or scene is a new case the compiler forces every consumer to handle. Extension by new data or new functions passed in, not by editing a working function's body |
| **Liskov substitution**   | A factory that satisfies a contract is substitutable everywhere the contract is used. The inert engine handle (no WebGPU) has the same shape and promises as the real one, so callers never branch                               |
| **Interface segregation** | Narrow capability records: a kit factory receives only the capabilities it uses (a disposer, a viewport, a camera), never the whole engine context                                                                               |
| **Dependency inversion**  | Capabilities are injected, never imported: the scene registry is passed to the engine, bases and versions are passed at boot, the asset scope is handed to a scene. Pure code depends on types only                              |

## 5. DRY is not a goal

- Repeating a few lines in two places is acceptable when sharing them would add a dependency between owners, an
  indirection on the frame path, or a call per frame.
- **The specs are where knowledge is not repeated**: one fact, one page ([`docs/index.md`](../../../index.md), rule 3).
  Two pieces of code that implement the same rule cite the same spec heading, so a reader finds both from the spec
  (`doc-links refs`).
- What must never be duplicated is a **rule from the original game** or a **simulation value**: those have one source
  (the sim, the content pack, a ported data table) and every user reads it.

## 6. When a check fails, find out why

The refactor is expected to change some things. A failing test, gate or oracle is a question, not a target to force
green (owner, 2026-11-17).

1. **Diagnose first.** Find the cause: the change under test, an older bug it exposed, an unstable measurement, or a
   rule the new design no longer shares.
2. **A regression is fixed.** If the new code broke something the old rule rightly expects (a frame that no longer
   matches the original, a sim value that changed, allocation on the frame path), the code changes.
3. **A reasonable change is proposed, not hidden.** If the rule itself no longer fits the design (a test pinned to an
   old file layout or call order, a frame-time figure the warm-up moved, a lever name, an expectation the new
   ownership makes obsolete), write down why, propose the new rule, and change the test or oracle with that reason in
   the task. Do not contort the code to keep an expectation that no longer makes sense, and do not loosen a tolerance
   to hide a real difference.
4. **Some rules stay with the owner.** A golden re-bless, a parity tolerance, a simulation value and any invariant change
   only with the owner's approval; the proposal goes to the owner with the evidence, and other work carries on.

## 7. Specs and code point at each other

The structure lives in the specs as much as in the code. A spec lists the code it governs in `## Covers`; the code cites
the spec heading it implements (`// spec: docs/<path>.md#<heading>`), and the commit gate keeps them together
([`architecture/doc-links.md`](../../../architecture/doc-links.md)). A coupling chosen for speed is acceptable because
the spec states the contract the code no longer shows by its shape.
