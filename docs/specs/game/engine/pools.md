# Pools

> **Status:** Partly built (T-384: the object pool and the match's projectile and item view pools). Page 12 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md).
> Memory rules: AGENTS.md "Allocate nothing per frame or tick", [`best-practices/threejs.md`](../../../best-practices/threejs.md#memory-leaks-and-object-pools).

How short-lived things (projectile views, debris, decals, audio voices, damage text) are reused instead of created and
garbage-collected.

## Two kinds

| Kind                      | For                                                                            | Shape                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fixed-capacity buffer** | Many small, uniform things: particles, decals, debris                          | Typed arrays sized once, a free list of indices, drawn by one instanced or storage-buffer draw (`render-kit/effects/particle-layer.ts` today) |
| **Object pool**           | Fewer, heavier things with their own objects: projectile views, voices, labels | `createPool({ create, reset, dispose, maxRetained })`                                                                                         |

Prefer the buffer. An object pool is for things that need their own three.js objects or audio nodes.

## The object pool

- `acquire()` returns a **handle** to an idle object, the most recently released first (it was reset when released), or
  builds one when none is idle. An empty pool **creates**; it never steals an object in use and never makes the caller
  handle exhaustion. `get(handle)` is the object, or `undefined` once the handle is stale.
- `release(handle)` runs `reset` once and keeps the object idle, or disposes it without a reset when `maxRetained` idle
  objects are already kept. A handle that is not out (a second release, one kept after its slot was reused, one naming no
  slot) throws: it is an aliasing bug.
- `createPool({ create, reset, dispose, maxRetained, size, name, log })`: `size` objects are built up front, so the
  scene's expected peak costs nothing later; `log` and `name` carry the growth message.
- `idle()`, `out()` and `size()` (idle plus out) are the counts a restart check reads.
- `maxRetained` bounds **idle** objects, not objects in use. Omitting it retains every released object, which is
  allowed only when the caller already caps how many can be out at once.
- **Disposing the pool disposes every object, idle or out.** So a pool belongs to the scope that outlives its objects:
  the scene, never a shorter one.

## Handles

A slot in a pool or a column set is reached through a **handle**: the slot index and the slot's generation, packed into
one number (for example the low 20 bits the index, the high bits the generation). Releasing a slot increments its
generation, so a handle kept after its slot was reused no longer matches, and the owner treats it as gone instead of
reaching another element's data. Picking ids, parent columns, asset-lease records and pooled views all use handles.
The pattern is koota's entity id ([koota.md](koota.md)). A generation that would overflow retires its slot.

The object pool's packing is the low 20 bits the slot index and the next 10 the generation (a small integer, so `acquire`
makes no heap number); a slot whose generation reaches 1024 is retired (its object disposed).

## Rules

- **Pools are created in `create`** and sized there for the scene's expected peak (a match: the projectiles and
  explosions the original can have in flight), so the steady state allocates nothing.
- **Acquire and release on the action path** or at a crossed boundary (an effect starts, a projectile is removed), not
  as a per-frame routine.
- **Growth is logged.** A pool that creates past its expected peak logs once with its size, so a wrong estimate is
  visible. Building to replace an object a `maxRetained` bound freed, while fewer than `size` are held, is not growth.
- **A match restart returns pools to baseline.** Tests that add a pool check that its size and the GPU memory it holds
  return to their values from before the match after a restart.
- **The match's pools** (T-384): `scenes/match/driver.ts` builds a projectile-view pool (holders wearing the plain ball), a shape-view pool (empty holders for the effects' own shape, sized only when the effects exist) and an item-view pool at `create`,
  each sized, and bounded by `maxRetained`, at the original's in-flight peak read from the content
  (`scenes/match/data/in-flight-data.ts`: items `fieldItems.maxItems` = `$Game::MaxItems` 4, `script:base/server/game.cs:6`;
  projectiles the largest `numProjectiles` of the weapons, 1 in the shipped content, `HYPOTHESIS`: a volley is in flight
  together). The driver takes a view when an entity appears, gives it back when it disappears and disposes both pools with
  itself; a spawn builds no view, so `createShapeView` is off the spawn path. A pooled holder's `reset` restores what a
  fresh one has (shown, at the origin, unturned, wearing its ball, the ball's shadow flags cleared, an item holder
  empty). The sizes are `driver.pools()`.

- **The audio voice pool** (T-387): `render-kit/audio/voice-pool.ts` is a `createPool` of `{ gain, panner }` nodes kept
  wired to the destination, 16 built up front, cap 64 voices out at once (a start past it is logged and dropped), a
  source node made per start and detached when it ends; disposing the sound player stops and disconnects every voice.
  `createMatchAudio(...).voices()` gives `{ idle, size }` for the restart check: after disposal both are 0, and a second
  match builds no more voices than the first.

## Covers

- `apps/game/src/render-kit/pools/object-pool.ts` the object pool: handles with generations, `maxRetained`, growth log, disposer (T-384)
- `apps/game/src/render-kit/audio/voice-pool.ts` the audio voice pool (T-387; also listed in audio.md)
