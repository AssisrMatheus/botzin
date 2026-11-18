# World particle emitters: `ParticleEmitterNode` (T-225)

> **Status:** Built (2026-11-11). Code: `packages/movie/src/particles.rs` (`Node`, `Effects::step_nodes`), `apps/game/src/scenes/match/data/world-emitter-data.ts`
> (datablocks from the content), `apps/game/src/scenes/match/world/world-emitters.ts` (layers, order, pools), `render-kit/effects/translucent-order.ts`.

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
(`0x5decc0`) is the stock BSP insertion (`mask == 0xf` front). **Confirmed in the binary (T-251, 2026-11-12, Ghidra on `work/t-183/botzin.patch.exe`):**
`renderCurrentImages` is `bin:0x5dff30`; it calls the three sorts (`0x5ddf50`; the plane list `this+0x24` with `cmpPlaneImageFunc` `0x5dd510`, `x = b.polyArea(+0x50) - a.polyArea`,
`-1` for `x < 0`, so the largest area first), `buildTranslucentBSP` (`0x5defe0`: every plane image through `insertIntoNode`, then each point image descends from the root
by `plane . poly[0] < 0` back, else front, into the leaf's list `+0x10`, chained through `+0x5c`), then draws the opaque images (`+0x18`), the begin images (`+0x3c`),
`renderNode` (`0x5dfc60`, on the root `this+8`) and the end images (`+0x48`). `renderNode`: eye `plane . eye < 0.0` (`0x71c578` = 0.0) draws the front subtree, the node's image
(`+0x18` of the node, when set), then the back subtree; otherwise the back, the image, the front; a leaf sorts its point images by squared eye distance (farthest first) and draws them.
`WaterBlock::prepRenderImage` is `bin:0x6296c0` (`isTranslucent` 1, sort type 4, plane `(0, 0, 1, -mSurfaceZ)` from `+0x504`, polygon from the object box times the scale through
`objToWorld`, `polyArea` = half of the diagonals' cross product). `setImageRefPoint` is `bin:0x5dd900` (the eye `+0x118` to object space, divide by the scale, the box's closest point,
times the scale, back to world, into `poly[0]`). All of it equals stock (`sceneState.cc:55`, `:353`, `:393`, `:978`).

**The order for an emitter point P (reference z) against one water surface Z (`renderNode` above):** eye above or on the surface (`eye >= Z`): P below Z is drawn BEFORE the water, P at or above Z
after it. Eye below Z: P at or above Z is BEFORE the water, P below it after. (Same side as the eye: after; the other side: before.) Two blocks: the larger polygon is the root, the other
is its front child when its surface is `>=` the root's; each node draws the side the eye is not on first, so an emitter has between 0 and 2 water images before it.

- **The emitter's object box is the bounds of its live particles (T-261, 2026-11-12; corrects the T-225 reading).** Stock 1.4 grows the box by the emission
  point (`updateBBox(pos)`, `particleEngine.cc:1220`, `:1265`), which gave `[min(0, p), max(0, p)]` per axis; the **Botzin binary does not**. At the end of
  `ParticleEmitter::emitParticles` (`bin:0x50b1e0`) a flag (`[esp+0x13]`, set after each `addParticle` call, `bin:0x50b321`, `0x50b42c`) makes it call
  `0x40316b`, a thunk to `bin:0x508280`: that function starts a min of `+2.0e9` and a max of `-2.0e9` (`bin:0x71c6bc`, `0x72661c`), walks the particle list
  (`[this+0x270]`, next at `+0x38`) growing both by each particle's position (`0x408edb`, `0x406451`), stores the pair in `mObjBox` (`[this+0x128..0x13c]`)
  and calls the vtable `setTransform` (`+0x74`) with the matrix at `+0x9c`. It is the only caller; `addParticle` (`bin:0x50ad10`) never touches the box
  (its tail is `call 0x40b749`, the colour/size fill). So the box is the bounds of the **live particles at the last emission that added one** (stale
  between emissions, so smoke that has risen since is outside it for up to one period). Marble Blast's "we just feed it individual particles now"
  (`particleEngine.cc:1226`) is the same idea. Port: `Emitter::refresh_bounds` (`particles.rs`), `botzin_particles_slot_bounds`, `slots(n).bounds(slot)`,
  read by `world-emitters.ts` for the frustum test and the reference point of the water order. Consequence for the volcano plume: the box of `volcano_smoke`
  was `z 0..259.2`, wholly below the crater-rim eye's view (the eye is 32 above the node, 31 m from it, vertical half angle 37 degrees), so the old
  rule never drew it; now its box reaches the top of the smoke.
- The reference point is the box's closest point to the eye (`Box3F::getClosestPoint`); the water images are sorted by polygon area, largest first
  (`cmpPlaneImageFunc`), each a node whose plane is the surface `z = position.z + scale.z` (`waterBlock.cc:497`).
- (Superseded by the box rule above; the figures below use the old box.) Result for the maps: swamp and metalworld_2 nodes (z -76.8 to -91.6, boxes up to z 0) are always behind the surface (40.3 and 33.7); with the eye above, the
  smoke is drawn **before** the water, so the water covers it (swamp `surfaceOpacity 1`); with the eye under the surface it is drawn after. world_3's bubbles
  are under its 291.8 surface (boxes z 0 to 199). world_4's MagmaSmoke boxes (z up to 90.6) are under Magma_1 (192); the volcano node (z 259.2) straddles it, so its
  order depends on the eye height (T-251 below).
- **world_4 (two blocks, T-251):** root `Magma_1` (area 2048 x 2048, surface 192), front child `Magma_2` (128 x 128, surface 261.504). The `MagmaSmoke` nodes (z <= 90.582) are behind
  both: eye >= 192 draws them before both blocks, eye < 192 after both. The volcano node (z 259.195, reference z = eye clamped to 0..259.195, so always behind Magma_2 and in front of Magma_1 for
  eye >= 192): eye >= 261.504 gives Magma_1, the smoke, then Magma_2 (**between the blocks**: the lava of the crater covers the smoke below its surface); eye in 192..261.504 gives Magma_1, Magma_2,
  the smoke; eye < 192 gives Magma_2, Magma_1, the smoke. Pinned in `translucent-order.test.ts`.
- The port: `translucent-order.ts` runs the BSP walk (it equals the binary rule above); an emitter drawn before every water block is a scene-pass mesh with `renderOrder -1` (water is 0); any other is
  drawn after it, on the exact additive layer (ADR 0022: composited after the whole scene, which is what an image after the water gives) when that is on. **Between two water blocks (T-251):** each frame `world-emitters.ts` sets every water mesh's `renderOrder` to `2 * waterRank` (its place in `renderNode`'s order for the eye, `translucent-order.ts` `waterRank`) and an emitter with `before` water images ahead of it (`0 < before < N`) to `2 * before - 1`, so the volcano node draws between Magma_1 and Magma_2 for an eye above both (before 0: order -1; after all: 5). The water meshes are wired from `match-engine.ts` (`environment.tuning.waters[i].mesh`). Pinned by `world-emitters.test.ts` (world_4, three eye bands) and `translucent-order.test.ts`. Whether the smoke below Magma_2's surface is then hidden by it depends on the water blending, not on the order (not checked: `HYPOTHESIS`). Gap: an emitter on the exact additive layer (ADR 0022) composites after the whole scene, so a between-blocks emitter there is still drawn after both blocks. The box is also the frustum test (`isObjectRendered`).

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
