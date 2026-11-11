# T-225: `ParticleEmitterNode` world emitters from the mission data

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every `ParticleEmitterNode` of a loaded mission draws from its `ParticleEmitterNodeData`,
  `ParticleEmitterData` and `ParticleData` datablocks read from the content (no per-emitter constants); Rust or TS parity
  tests pin the emission (period, variance, offset, theta/phi, velocity, lifetime, size and colour keys, gravity, wind)
  against the stock `particleEmitter.cc` rules as confirmed in the binary; a restart leaves pool and GPU counts flat
  (`e2e/run.ts --mode restart`); `world_1` and `iceland` frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-224 (datablocks in the content)

## Objective

Draw the world emitters (volcano, magma, swamp and acid smoke, bubbles, exhaust) that missions place as
`ParticleEmitterNode`s, on the particle path the port already has (`packages/movie/src/particles.rs`, `smoke-trail.ts`). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] Node, emitter and particle datablocks read from the content
- [ ] Emission rule cited (binary addresses; stock source for comparison only)
- [ ] GPU path (instanced or compute), no per-frame allocation, pool owner and cleanup
- [ ] Order against water and other translucent passes (swamp nodes sit below the water surface)

## Notes / evidence

- Datablocks: `base/server/chimneyfire.cs` (`VolcanoSmoke` :1-67, `AcidSmoke` :68-100, `swampSmoke` :101-135,
  `Bubbles` :156-168, `ExaustSmoke` :169-199).
- Users: world_2 (3), world_3 (10), world_4 (5), world_5 (5), swamp (4), metalworld_2 (4).
- Random emission passes on code and data parity (owner rule for random effects).

## Questions

## Attempt log
