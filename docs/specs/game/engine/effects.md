# Effects

> **Status:** Planned. Page 13 of the [engine series](index.md). Depends on [`render-kit.md`](render-kit.md),
> [`asset-loading.md`](asset-loading.md) and [`pools.md`](pools.md).

Particles, explosions, debris, splashes, decals, footprints and camera shake as **kits without decisions**: they know
how an effect looks and moves once started; the scene decides when one starts.

## Kits and triggers

- An effect kit is a factory the scene calls in `create` (`createParticleLayer`, `createDebris`, `createDecals`,
  `createSplash`, `createCameraShake`, the pieces in `apps/game/src/effects/` today). It owns its buffers or pool, its
  materials and its draws, and returns `start(slot)` (reading one trigger slot), `update(info)` and `dispose`.
- **The trigger is the scene's.** In the match, the driver reads the sim frame's events (`shotFired`, `explosion`,
  `killed`) and starts effects; in the customisation scene, a button previews a weapon's muzzle effect. A kit never
  reads the sim, the bus or a URL.
- What an effect looks like for a given event (which emitters, which debris, which sound) is ported data from the
  original, kept as data beside the kit (`explosion-director.ts` and `effects-params.ts` today), and cited.

## The trigger queue, drained once per frame

The **effect trigger queue** is a different thing from the reducer's effect queue ([state.md](state.md#effects)): it
holds visual effects to start, written on the frame or tick path, so it allocates nothing.

- **Preallocated slots.** The queue is a fixed capacity of trigger records created with the scene (typed arrays, or
  records reused in place), plus a count. A trigger writes its fields into the next slot (kind, position, an index into
  the effect's variants resolved at load, never a path) and bumps the count. No object literal is created per trigger.
- The scene drains the queue **once per frame at a fixed point**, after the drivers and before render, then sets the
  count to 0. Draining together lets a kit decide globally (merge two explosions on the same spot, cap the count)
  instead of first come, first served.
- **Full is a drop.** A trigger that finds the queue full is dropped and, in development, counted; the capacity is sized
  for the scene's expected peak ([pools.md](pools.md#rules)).
- **Effects are droppable.** A trigger whose kit's bundle is not ready, whose pool is full past its cap, or whose scene
  is disposing is dropped and, in development, counted.

## Time and randomness

- Effects that follow sim state are drawn between the last two ticks at the frame's fraction; presentation-only motion
  advances by the frame's own time (INV-PLATFORM-007).
- Where the original's look depends on its random sequence (the particle engine's shared `sgRandom`, seeded 1), the kit
  keeps its own seeded generator in the same order as the original, so a frame compares with the original's. Otherwise
  a kit's randomness is its own seeded generator, never `Math.random` in a pure file.
- Nothing an effect computes feeds the simulation.

## Camera shake

Shake is an effect that writes an offset the camera rig adds after its own update. The rig owns the camera; the shake
kit owns only its offset.

## Covers

- `apps/game/src/render-kit/effects/` the effect mechanics placed in the kit so far: `smoke-trail.ts` (the GPU driver of a smoke trail) and `translucent-order*.ts` (the order of translucent drawables among emitters)
