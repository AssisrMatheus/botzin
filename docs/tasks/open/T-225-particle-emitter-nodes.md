# T-225: `ParticleEmitterNode` world emitters from the mission data

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every `ParticleEmitterNode` of a loaded mission draws from its `ParticleEmitterNodeData`,
  `ParticleEmitterData` and `ParticleData` datablocks read from the content (no per-emitter constants); Rust or TS parity
  tests pin the emission (period, variance, offset, theta/phi, velocity, lifetime, size and colour keys, gravity, wind)
  against the stock `particleEmitter.cc` rules as confirmed in the binary; a restart leaves pool and GPU counts flat
  (`e2e/run.ts --mode restart`); `world_1` and `iceland` frames unchanged.
- **Attempts:** 1/3
- **Depends on:** T-224 (datablocks in the content)

## Objective

Draw the world emitters (volcano, magma, swamp and acid smoke, bubbles, exhaust) that missions place as
`ParticleEmitterNode`s, on the particle path the port already has (`packages/movie/src/particles.rs`, `smoke-trail.ts`). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Node, emitter and particle datablocks read from the content
- [x] Emission rule cited (binary addresses; stock source for comparison only)
- [x] GPU path (instanced or compute), no per-frame allocation, pool owner and cleanup
- [x] Order against water and other translucent passes (swamp nodes sit below the water surface)

## Notes / evidence

- Datablocks: `base/server/chimneyfire.cs` (`VolcanoSmoke` :1-67, `AcidSmoke` :68-100, `swampSmoke` :101-135,
  `Bubbles` :156-168, `ExaustSmoke` :169-199).
- Users: world_2 (3), world_3 (10), world_4 (5), world_5 (5), swamp (4), metalworld_2 (4).
- Random emission passes on code and data parity (owner rule for random effects).

## Questions

## Attempt log

### Attempt 1 (2026-11-11, re-analyst Sonnet): implemented, awaiting independent validation

Findings (full page: [`research/world-emitters.md`](../../research/world-emitters.md)):

- `ParticleEmitterNode::advanceTime` is `bin:0x505f30` and equals stock: axis = transform applied to `(0,0,1)`, point = column 3, velocity = axis * `[+0x27c]`,
  `(U32)(dt * [datablock+0x40] * 1000.0)` ms, then `emitParticles(point, point, ...)` via thunk `0x406505` -> `0x50b1e0` (T-172: equals stock). Prep: `ParticleEmitter::prepRenderImage`
  `bin:0x509240` makes one sort-type-3 translucent image (`insertRenderImage` `0x5deb40` four lists, `insertIntoNode` `0x5decc0` stock BSP). `renderNode` order is `HYPOTHESIS` (stock source).
- The emitter box starts at the origin and holds the node position (`updateBBox(pos)` takes the emission point), so the reference point and the order against water are
  computable from the node and the eye alone. Swamp/metalworld_2 smoke is drawn before the water when the eye is above it (covered by the water), after when below.
- Code: Rust `Node`, `Effects::place/step_nodes/render_slots_into` and FFI (`botzin_particles_place/step_nodes/slots_prepare/slot_records/slot_counts`), `world-emitter-data.ts`
  (content -> inputs, stock defaults, refusals), `world-emitters.ts` (a layer per node, per-slot regions, order, frustum, pools), `translucent-order.ts`; hook in `match-engine.ts`
  (load, advance x2, draw, reset, dispose, `resources().worldEmitters`, warm); lever `effects.worldEmitters`.
- Tests: `cargo test -p botzin-movie` particles 15 pass (new: node axis, timeMultiple, cone and offset, integrator closed form, keys, slots, reset replay); `bun test` `world-emitter-data` (22),
  `world-emitters` (7, real wasm), `translucent-order` (9); `tsc` clean; eslint clean on touched files.
- Not done or limits: world maps' real frames (map tasks); an emitter between two water blocks is drawn after them; quantisation of colours/sizes/times/velocities in the network packing not applied.
