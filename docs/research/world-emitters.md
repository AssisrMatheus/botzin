# World particle emitters: `ParticleEmitterNode` (T-225)

> **Status:** Built (2026-11-11). Code: `packages/movie/src/particles.rs` (`Node`, `Effects::step_nodes`), `apps/game/src/effects/world-emitter-data.ts`
> (datablocks from the content), `apps/game/src/renderer/world-emitters.ts` (layers, order, pools), `renderer/translucent-order.ts`.

## What a map places

Nodes from the content pack (`environments.<map>.objects`, T-224): world_3 10 (`BubblesEmitterNode`), world_4 5 (`VolcanoSmoke*`, `MagmaSmoke*`),
world_5 5 (`AcidSmokeEmitter`, `swampSmokeEmitter`), swamp 4 and metalworld_2 4 (`swampSmokeEmitter`); `world_1`, `iceland`, `Islands` and
`deadcolony` have none (`world_2` is not in the pack, T-239). Datablocks: `base/server/chimneyfire.cs` (`script:base/server/chimneyfire.cs:1`
`datablock ParticleData(VolcanoSmoke)` and on). Every field is read from the content; a field the script leaves out takes the stock
constructor's default (`particleEngine.cc:137`, `:456`; `particleEmitter.cc:18`), and `dragCoeffiecient` (misspelt) is ignored as in `datablocks.ts`.
The emitter datablocks the missions use all leave `overrideAdvance`, `orientParticles` and the `useEmitter*` flags at the default; a map that sets
one is refused by the reader (an error value), not guessed.

## The node (`bin:0x505f30`, `ParticleEmitterNode::advanceTime`)

Read from the disassembly (`work/t-183/botzin.patch.exe`, objdump; the REA address form is the VA):

| Step                 | Binary                                                                                            | Stock `particleEmitter.cc:180`                                 |
| -------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| parent `advanceTime` | `call 0x40dcb5` (thunk to `0x485650`)                                                             | `Parent::advanceTime(dt)`                                      |
| axis                 | `(0, 0, 1)` at `[esp+0x14..0x1c]`, `mulV` by the matrix at `this+0x9c` (`0x40690b` -> `0x49e4c0`) | `emitAxis(0,0,1); getTransform().mulV(emitAxis)`               |
| point                | `[edi+0xc]`, `[edi+0x1c]`, `[edi+0x2c]` (column 3)                                                | `getColumn(3, &emitPoint)`                                     |
| velocity             | `[esi+0x27c]` (the node's `velocity`) times the axis                                              | `emitAxis * mVelocity`                                         |
| ms                   | `[datablock+0x40] * dt * 1000.0` (`0x7212c0`), `fistp` with round to zero                         | `(U32)(dt * timeMultiple * 1000.0f)`                           |
| emit                 | `call 0x406505` (thunk to `0x50b1e0`) with start = end = point                                    | `mEmitter->emitParticles(emitPoint, emitPoint, axis, vel, ms)` |

So a node is stock: it emits along its transform's **Z** axis (the mission's `rotation` is an axis and an angle in degrees; world_3's turned bubbles
rotate about Z, so the axis stays up). The emitter's own `advanceTime` is `bin:0x509f30` (T-172); `emitParticles` `0x50b1e0`, `addParticle` `0x50ad10`,
the key interpolation `0x508410` are T-154/T-172's findings and are reused unchanged: the Rust rules are the same ones the dirigible and
the SingleCannon use, with the T-172 lifetime quantisation (`clientLifetime`, `>> 5 << 5`: 7000 ms reads back 6976, variance 250 reads 224).
Order in a frame: node first, then the emitter's age (a node is on the process list before its emitter, which joins at its first particle,
`particleEngine.cc:1296`: `HYPOTHESIS`, the list order).

Port rules that are not the original's: the frame's milliseconds are whole and the fraction is carried to the next frame (the original truncates each
`dt * 1000`, which at 144 Hz would run the emitters 14% slow); `timeMultiple` is applied to an exact integer frame, not a float `dt` (no f32 noise);
`0.01..=100` clamp is stock `ParticleEmitterNodeData::onAdd` (`HYPOTHESIS` in the binary).

Not applied (`HYPOTHESIS`, each below 1% of the value): the network packing of the other datablock fields (`ParticleData::packData`, `particleEngine.cc:528`:
colours 7 bits, sizes 14, key times 8, velocities in hundredths).

## Where the particles are: the box and the draw order

`ParticleEmitter::prepRenderImage` is `bin:0x509240`: when `isObjectRendered` (`0x4048ef`) holds it makes ONE image of `0x60` bytes, `isTranslucent = 1`,
sort type 3 (point) with the reference point of `setImageRefPoint` (`0x407072`), and inserts it (`0x401424` -> `0x5deb40`). `SceneState::insertRenderImage`
(`0x5deb40`) files translucent images into four lists by sort type (4 plane `+0x24`, 3 point `+0x30`, 6 begin `+0x3c`, else end `+0x48`), and `insertIntoNode`
(`0x5decc0`) is the stock BSP insertion (`mask == 0xf` front). So the stock translucent BSP is in the binary; `renderNode` (a node draws the side the eye is not on, then
its own image, then the eye's side, `sceneState.cc:393`) is `HYPOTHESIS` from the stock source (not read in the binary).

- The emitter's object box starts as the point at the origin (`SceneObject` ctor) and grows to hold each **emission point** (`updateBBox(pos)` with the
  node's position, not the offset particle: `particleEngine.cc:1220`, `:1265`). A node's box is therefore `[min(0, p), max(0, p)]` on each axis.
- The reference point is the box's closest point to the eye (`Box3F::getClosestPoint`); the water images are sorted by polygon area, largest first
  (`cmpPlaneImageFunc`), each a node whose plane is the surface `z = position.z + scale.z` (`waterBlock.cc:497`).
- Result for the maps: swamp and metalworld_2 nodes (z -76.8 to -91.6, boxes up to z 0) are always behind the surface (40.3 and 33.7); with the eye above, the
  smoke is drawn **before** the water, so the water covers it (swamp `surfaceOpacity 1`); with the eye under the surface it is drawn after. world_3's bubbles
  are under its 291.8 surface (boxes z 0 to 199). world_4's MagmaSmoke boxes (z up to 90.6) are under Magma_1 (192); the volcano node (z 259.2) straddles it, so its
  order depends on the eye height.
- The port: `translucent-order.ts` runs the BSP walk; an emitter drawn before every water block is a scene-pass mesh with `renderOrder -1` (water is 0); any other is
  drawn after it, on the exact additive layer (ADR 0022: composited after the whole scene, which is what an image after the water gives) when that is on. An
  emitter between two water blocks (0 < before < N) is drawn after them (limitation: the water meshes have no per-block order here). The box is also the
  frustum test (`isObjectRendered`).

## GPU path, pools, levers

One Rust effect per emitter datablock with a slot per node (so the nodes share one generator as the engine's emitters share `sgRandom`); `step_nodes` emits and ages
every slot in one call and writes each slot's records into its own fixed region (`botzin_particles_slots_prepare`, `..._step_nodes`, `..._slot_records`,
`..._slot_counts`); the shell reads cached views and copies each region once into the node's storage buffer (`particle-layer.ts` with `recordCount`), so a frame
allocates nothing. Each node is its own instanced draw (the engine sorts one image per emitter). Pools: one handle per datablock, one storage buffer and mesh per node,
`reset` (a match restart) empties them and reseeds, `dispose` frees all; `resources().worldEmitters` reports `{ nodes, effects, particles, storageBuffers, drawn }`.
Lever: `effects.worldEmitters` (draw on/off).

## Evidence

- Rust: `packages/movie/src/particles.rs` tests (node axis from `AngAxisF`, `timeMultiple`, the first particle at `ejectionOffset` inside the cone, the
  stock integrator over five 100 ms steps against its closed form, key interpolation, per-slot regions, reset replay).
- TS: `world-emitter-data.test.ts` (every value against the script and the stock defaults, counts per map), `world-emitters.test.ts` (steady-state counts, order,
  layers, frustum, restart flatness, wind), `translucent-order.test.ts`.
- A frame: see the task's attempt log (throwaway patched snapshot under `work/t-225/`).
