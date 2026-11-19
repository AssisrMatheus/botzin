# What we learn from koota

> **Status:** Planned. Companion to the [engine series](index.md); read it after page 8 ([render-kit.md](render-kit.md)).
> Owner decision, 2026-11-17: koota is not a dependency; we learn from it when a problem calls for it.

[koota](https://github.com/pmndrs/koota) is pmndrs's entity-component-system (ECS) state library for real-time apps and
games (ISC licence; v0.6.6 read on 2026-11-17 from its README and release notes). AGENTS.md asks for pmndrs libraries
first when one fits; this page records why it is not used, and what this design takes from how it wins performance and
how it organises data.

Facts below marked **(koota)** come from its README and release notes; the rest is this project's analysis. Where the
README says nothing (for example how much `updateEach` allocates), the claim is an inference until a spike measures it.

## Why it is not a dependency

- **The simulation already owns the game's entities.** Bots, projectiles and items are Rust/WASM state
  (INV-STRUCTURE-005). Mirroring them into a TypeScript ECS each tick is the duplication ADR 0031 rules out.
- **Its convenient paths allocate.** An inline query returns a new array per call; reading a schema trait builds a
  snapshot object (koota); the per-entity callback form likely builds an argument record per entity (inferred).
  Adding or removing a trait moves the entity between archetypes. Fine on the action path, not on the frame path
  ([principles.md](principles.md#1-performance-first)).
- **Its arrays are plain JS arrays** in the README's illustration, not typed arrays.
- **It would be a second state model** beside the reducers of [state.md](state.md), with no snapshot, determinism or
  iteration-order guarantee in its docs, and with three.js objects inside its traits.
- **It is pre-1.0**: a minor version is a breaking change (koota, v0.5.0 notes), and one maintainer cuts nearly every
  release.
- **Not every value should be a trait** (owner). koota models every piece of data, down to one position, as a trait
  attached to an entity at run time. Here an owner declares its data as named columns grouped by what they describe
  (a bot view's transform, its pose, its flags), and decides its composition in code when it creates the element. Data
  is not attached and detached at run time to change what something is.

## How it wins performance, and what we take

| koota                                                                             | Here                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scalar data stored as one array per field, structure of arrays (koota)            | **Columns in typed arrays.** A kind of element keeps its per-instance numbers in `Float32Array`/`Uint8Array` columns indexed by a dense slot, sized at `create`                                                                                                                                                                               |
| An entity is a number encoding an id and a generation; ids are recycled (koota)   | **Generation-checked handles.** A slot handle is the slot index plus the slot's generation; reusing a slot bumps the generation, so a stale handle (a picking id, a lease, a pooled view) is caught, never silently reused ([pools.md](pools.md#handles))                                                                                     |
| Raw store access for hot loops, bypassing checks and events (koota's `useStores`) | The frame path indexes columns directly; checks and events live on the action path                                                                                                                                                                                                                                                            |
| Cached queries; inline queries pay a hash each call (koota)                       | Lists of what to update are built once in `create`, or rebuilt on a structural change on the action path, never per frame                                                                                                                                                                                                                     |
| Hoist per-entity callbacks to module scope; prefer `for…of` to `forEach` (koota)  | Frame code is plain indexed loops over columns; no closure is created per call or per element                                                                                                                                                                                                                                                 |
| Added, Removed and Changed trackers, reset after each read (koota)                | **Appeared and disappeared lists.** The match driver compares each tick's sim frame with the previous one and fills two preallocated lists, which the scene drains on the action path to mount and unmount views ([render-kit.md](render-kit.md#appeared-and-disappeared)). "Changed" is a version counter per slot, not a shallow comparison |
| An exclusion tag that takes an entity out of every query (koota `IsExcluded`)     | A flag column (hidden, culled, not pickable) that loops skip; the element never moves between lists                                                                                                                                                                                                                                           |

## How it organises data, and what we take

| koota                                                                            | Here                                                                                                                                               |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| One world per app, holding entities (koota: "Typically you only need one world") | One scene owns its elements; the engine holds no element                                                                                           |
| World traits: singletons that are not in queries (koota)                         | Scene-wide resources on the scene context (render stack, rig, pools)                                                                               |
| Traits as the unit of data                                                       | Named columns and records declared by the owner, grouped by what they describe; composition chosen in code at creation                             |
| Relations with targets and `autoDestroy` (koota)                                 | Parent and child elements are the scene's own: a parent column and the disposer's order ([render-kit.md](render-kit.md#parent-and-child-elements)) |
| `onAdd`, `onRemove`, `onChange` callbacks (koota)                                | Appeared and disappeared lists, drained once per tick; no callback per element                                                                     |
| Actions bound to the world (koota `createActions`)                               | Commands and the owner's effect runner ([state.md](state.md#commands))                                                                             |
| React hooks read the world (koota `useTrait`, `useQuery`)                        | The Solid HUD reads only the shell bus ([`../shell.md`](../shell.md#one-bus))                                                                      |

## Not taken

- Every value as a trait, and adding or removing traits at run time to change what an element is.
- A generic relation engine (wildcards, relation filters, ordered relations).
- Change detection by shallow comparison of values.
- Hooks as a way into state.

Each stays "not used for now". If a scene ever holds many shell-owned elements whose makeup changes often (a 3D lobby
with hundreds of interactive items, an effect editor), koota's own approach, or koota itself, is worth a spike: its
raw-store path and its callback path measured against our column loops under the allocation gate (T-214), recorded in
an ADR with pmndrs listed first.
