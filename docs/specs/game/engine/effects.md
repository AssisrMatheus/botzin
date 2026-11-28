# Effects

> **Status:** Built (T-386: the kits in `render-kit/effects/`; the match's triggers and the drive order in `scenes/match/`; T-393: the tick fan-out and the stepped path age them in `tick-fanout.ts`, the frame draws them in `frame.ts`; T-394: the effect trigger queue in `scenes/match/trigger-queue.ts`, the sim reads out of the kits). Page 13 of the [engine series](index.md). Depends on [`render-kit.md`](render-kit.md),
> [`asset-loading.md`](asset-loading.md) and [`pools.md`](pools.md).

Particles, explosions, debris, splashes, decals, footprints and camera shake as **kits without decisions**: they know
how an effect looks and moves once started; the scene decides when one starts.

## Kits and triggers

- An effect kit is a factory the scene calls in `create` (`createParticleLayer`, `createDebris`, `createDecals`,
  `createSplash`, `createCameraShake`, the pieces in `apps/game/src/render-kit/effects/`:
  `particle-layer`, `debris`, `splash`, `camera-shake`, `blow-up`, `decal-queue`, `decals`, `footprints` (the ray, the corners and the
  print hook), `water-volume`, `effect-shapes`, `effect-clips`, `hypot`, `random` (T-386)). It owns its buffers or pool, its
  materials and its draws, and returns `start(slot)` (reading one trigger slot), `update(info)` and `dispose`.
- **The trigger is the scene's.** In the match, the driver reads the sim frame's events (`shotFired`, `explosion`,
  `killed`) and starts effects; in the customisation scene, a button previews a weapon's muzzle effect. A kit never
  reads the sim, the bus or a URL.
- What an effect looks like for a given event (which emitters, which debris, which sound) is ported data from the
  original, kept as data in the scene that uses it (the match's: `scenes/match/data/datablocks.ts`, `world-emitter-data.ts`,
  `effects-params.ts` and `scenes/match/explosion-director.ts`, T-386), and cited. The shapes a kit takes (`Vector`,
  `DebrisBlock`, `SplashBlock`) live in the kit (`render-kit/effects/effect-blocks.ts`); the match's data files re-export them, so a
  kit imports nothing from `scenes/`.
- **The match's triggers** are `scenes/match/effect-triggers.ts` (T-386; not named `effects.ts`: that name is a pure
  reducer part, [state.md](state.md#purity-by-file-name)). `createCannonTriggers` reads the snapshot and the events on the tick
  they arrive (the wind, the control object, each projectile's trail, `explosion`, `destroyed`, `boobyTrapExploded`) and starts
  the kits' effects once, in that order; `createMatchLightning` wires the map's strikes (the bridge, the ground ray); and
  `createMatchEffects` drives the parts in the body's order (a tick: lightning, cannon, footprints; time: cannon, world
  emitters, decals; a restart: cannon, emitters, decals, footprints; the end: lightning, cannon, emitters, decals). The effect trigger
  queue below is built (T-394): `createMatchEffects` makes it (`scenes/match/trigger-queue.ts`, 4096 slot records of
  eight number fields, `kind`, `index`, `x`, `y`, `z`, `a`, `b`, `c`, never read with `??`) and hands it to the cannon's
  effects, which write explosions, splashes and the projectile emitters' `begin` into it by an index resolved at load (the
  explosion's position in its datablock list, the emitter's position in the layer names); the footprint steps write their
  prints into it too. The sim reads moved with the triggers: `blow-up-point.ts` (the entity lookup of a blow-up's point)
  and `player-water.ts` (the bot's water rules over `EntityView`) live in `scenes/match/`, and `render-kit/effects/`
  imports nothing from `@botzin/snapshot` (a lint zone in `apps/game/eslint.config.mjs`, types included).
- The decals' per-frame clock (`decals.ts` `age`, `decal-queue.ts` `pace`) is an `MsClock` instance, not a `{ ms: 0 }`
  literal: V8 shares one hidden class among all one-key `ms` literals, and the UI's tailwind-merge makes
  `{ ms: scaleMargin() }`, which tags the field so each double written to it is a new heap number (T-415).
- A projectile's shape handle (`acquireProjectile`'s `{ place, release }`) is made once per pooled projectile visual with
  the pool (`projectileHandles`), not per shot: the driver's `place` calls `place` every frame, and with a new object
  per shot a collection threw `place`'s optimised code away, so the next shot ran it in Sparkplug (T-419).

### Bot destruction and footfalls

On a destroyed player the match resolves the explosion and optional debris shape from its loaded definition.
Each rigid piece of a G2 debris shape has its own lifetime and bounce count. On its final bounce it settles flat
and fades during its last second. Restart releases the pieces. Footsteps and Modern water spray read triggers from the selected body animation.
Classic wading emits foam and droplets continuously where the player bounding box intersects the surface. Each stream
uses the elapsed whole milliseconds of the client clock to compute its speed-dependent emission time. Fractional browser milliseconds carry into the next Classic frame.
On a qualifying downward crossing, Classic starts the player splash rings at the crossing and emits bubbles for the first 0.4 seconds.
The locally created splash has its client ghost bit clear, so its spray and mist emitter slots stay empty. The five player water particle datablocks use the original local client's
packed and unpacked colors, sizes, key times, motion coefficients and lifetimes. [Original water rules](../../../research/player-water.md#the-bots-water-rules-stock-player).
[Original effects](../../../research/death-effects.md).

The `swamp-player-water` e2e mode walks a controlled bot through Swamp, presses jump, and samples visible particle instances at the descending crossing. The other bot stays on dry ground.

## The trigger queue, drained once per frame

The **effect trigger queue** is a different thing from the reducer's effect queue ([state.md](state.md#effects)): it
holds visual effects to start, written on the frame or tick path, so it allocates nothing.

- **Preallocated slots.** The queue is a fixed capacity of trigger records created with the scene (typed arrays, or
  records reused in place), plus a count. A trigger writes its fields into the next slot (kind, position, an index into
  the effect's variants resolved at load, never a path) and bumps the count. No object literal is created per trigger.
- The scene drains the queue at fixed points that all precede the frame's render, never mid-way through an emission; the
  drain points are listed under "Where it drains, and why that keeps the ages" below. Draining together lets a kit decide
  globally (merge two explosions on the same spot, cap the count) instead of first come, first served.
- **Full is a drop.** A trigger that finds the queue full is dropped and, in development, counted; the capacity is sized
  for the scene's expected peak ([pools.md](pools.md#rules)).
- **Effects are droppable.** A trigger whose kit's bundle is not ready, whose pool is full past its cap, or whose scene
  is disposing is dropped and, in development, counted.

- **Where it drains, and why that keeps the ages.** A frame runs its ticks first (`simLoop.advance`) and then ages the effects
  once by the frame's milliseconds (`matchEffects.advance`); an effect started on any tick of the frame is therefore aged by the
  same frame time whichever tick started it. What the original's order fixes is the start order: the particle engine's shared
  random sequence is drawn by the trail emissions, splashes and explosions in the order the ticks run, and a splash must be
  started before the trail segment that follows it, and a projectile's emitter slot is needed by the trail in the same
  tick. So the queue drains at three points that all precede the frame's render: before a splash's or an emitter's start is
  followed by the emission that needs it (that write drains at once), after the cannon's triggers of each tick, and at the head
  of the frame's time advance (`createMatchEffects.advance`), which is the once-per-frame fixed point; footprints, which draw
  nothing random, wait for it. A second drain finds nothing. The queue is FIFO, so the order within each drain is the order the
  triggers were written. (Sounds drain once per frame, in `frame.ts` `draw`, after the world and before the HUD and render.)
- **Parity test.** `effect-triggers.test.ts` runs a two-tick frame (a shot crossing the water on the first tick with an
  explosion, a trail emission on the second) through the real triggers and `createMatchEffects` and compares the order of
  starts and trail emissions with the direct-call path. The queued path runs the real starts (`effect-starts.ts`: explosion, splash, emitter begin, debris
  explosion) over recording kits, and further tests pin the values each write carries (a G2 bot's footprint through the
  queue against the direct print, a restart dropping pending footprints).

## Time and randomness

- Effects that follow sim state are drawn between the last two ticks at the frame's fraction; presentation-only motion
  advances by the frame's own time (INV-PLATFORM-007).
- Where the original's look depends on its random sequence (the particle engine's shared `sgRandom`, seeded 1), the kit
  keeps its own seeded generator in the same order as the original, so a frame compares with the original's. Otherwise
  a kit's randomness is its own seeded generator, never `Math.random` in a pure file.
- Nothing an effect computes feeds the simulation.
- The match's warm-up stage starts the cannon triggers from a synthetic row of events (`stageStart`, `stageAdvance`,
  `stageEnd` in `effect-triggers.ts`) and puts every kit's pools, lights, queue and render random state back to what
  they were before it (`Random.state` then `reset`), so the first real effect draws as it would without the stage
  ([`shader-warm-up.md`](shader-warm-up.md#the-stage), T-503).

## Camera shake

Shake is an effect that writes an offset the camera rig adds after its own update. The rig owns the camera; the shake
kit owns only its offset.

## Covers

- `apps/game/e2e/swamp-player-water.ts` checks the Classic player emitters in a live Swamp match.

- `apps/game/src/render-kit/effects/shape-debris.ts` splits the selected debris model into independently moving pieces (T-486).

- `apps/game/src/render-kit/effects/` the effect mechanics: the smoke trail and the translucent order (T-389); the particle layer, debris, splash, camera shake, blow-up, decal queue and decals, footprints, water volume, effect shapes and clips, `hypot`, `random` and `effect-blocks` (T-386)
- `apps/game/src/render-kit/interpolation.ts` `lerp`, `blendPose` and `toScene`, the frame's blend of two states (moved from `match/` by T-386, owner Q9)
- `apps/game/src/scenes/match/effect-starts.ts` the write and start sides of the cannon's explosion, splash, emitter-begin and debris-explosion triggers (T-394)
- `apps/game/src/scenes/match/effect-triggers.ts` the match's effect triggers: the cannon's, the footprint steps, the lightning wiring and the drive of the parts (T-386)
- `apps/game/src/scenes/match/singlecannon-effects.ts` the match's cannon effects, built from the kits and the match's datablocks (T-386)
- `apps/game/src/scenes/match/explosion-director.ts` the match's explosion rules over its datablocks (T-386)
- `apps/game/src/scenes/match/tick-fanout.ts`, `frame.ts` the tick fan-out and the frame that age and draw the effects (T-393)
- `apps/game/src/scenes/match/trigger-queue.ts` the preallocated trigger queue: fixed slot records written in place, FIFO drain, drop on full logged once, disposal (T-394)
- `apps/game/src/scenes/match/blow-up-point.ts`, `apps/game/src/scenes/match/player-water.ts` the sim reads that moved out of the effect kits (T-394)
