# Pools

> **Status:** Planned. Page 12 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md).
> Memory rules: AGENTS.md "Allocate nothing per frame or tick", [`best-practices/threejs.md`](../../../best-practices/threejs.md#memory-leaks-and-object-pools).

How short-lived things (projectile views, debris, decals, audio voices, damage text) are reused instead of created and
garbage-collected.

## Two kinds

| Kind                      | For                                                                            | Shape                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Fixed-capacity buffer** | Many small, uniform things: particles, decals, debris                          | Typed arrays sized once, a free list of indices, drawn by one instanced or storage-buffer draw (`effects/particle-layer.ts` today) |
| **Object pool**           | Fewer, heavier things with their own objects: projectile views, voices, labels | `createPool({ create, reset, dispose, maxRetained })`                                                                              |

Prefer the buffer. An object pool is for things that need their own three.js objects or audio nodes.

## The object pool

- `acquire(key)` returns an idle object, the most recently released first, or creates one when none is idle. An empty
  pool **creates**; it never steals an object in use and never makes the caller handle exhaustion.
- `release(key)` runs `reset` and keeps the object idle. Acquiring a key already out, or releasing one not out, throws:
  both are aliasing bugs.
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

## Rules

- **Pools are created in `create`** and sized there for the scene's expected peak (a match: the projectiles and
  explosions the original can have in flight), so the steady state allocates nothing.
- **Acquire and release on the action path** or at a crossed boundary (an effect starts, a projectile is removed), not
  as a per-frame routine.
- **Growth is logged.** A pool that creates past its expected peak logs once with its size, so a wrong estimate is
  visible.
- **A match restart returns pools to baseline.** Tests that add a pool check that its size and the GPU memory it holds
  return to their values from before the match after a restart.
