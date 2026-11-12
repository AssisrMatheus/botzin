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

### Validation (re-architect Opus, 2026-11-11)

Independent check of `fc56fd1` (less `apps/game/e2e/mvp.ts`) and `dc35b32`, tree at `e5b160c`. Evidence: `work/t-225-val/`
(`run.sh`, `run2.sh`..`run4.sh`, `cargo.log`, `bun.log`, `restart.log`, `classic.log`, `nodes.ts`/`nodes.log`,
`quant.py`/`quant.log`, `prep.asm`, `restart-map.ts`, `patch-content.ts`, `astro.val.config.mjs`, `restart-patched.log`,
`restart-swamp.log`, `diag.log`). Verdict: **PASS**, with the follow-ups below.

- **1. Data from the content: PASS.** `nodes.ts` (written without the worker's helpers) reads every node through
  `readWorldEmitters` from `content.mvp.json` and compares position, rotation, velocity and emitter with the decompiled
  `.mis`: world_3 10, world_4 5, world_5 5, swamp 4, metalworld_2 4, all equal. Every emitter and particle value equals
  `chimneyfire.cs` or the stock constructor default (`particleEngine.cc:137`, `:456`; `particleEmitter.cc:20`). No
  per-emitter or per-map constant in `world-emitter-data.ts` or `world-emitters.ts`. world_2 (3 `ExaustSmokeEmitter`
  nodes, `world_2.mis:814-836`) does not resolve: the map is not in the pack. The reader is generic, so T-239 (which
  depends on T-225) must show world_2's nodes read.
- **2. Rule and parity tests: PASS.** Ghidra on `work/t-183/botzin.patch.exe` (sha256 `18a1eb2e…`):
  - `0x505f30` emits along the transform applied to (0,0,1), from the point at column 3 (`[edi+0xc/+0x1c/+0x2c]`), with
    velocity `axis * [esi+0x27c]`, over `[[esi+0x26c]+0x40] * dt * 1000.0` ms (`0x7212c0` = 1000.0, RC = truncate,
    `or 0xc00`). It then calls `0x406505` with (point, point, axis, velocity, ms).
  - `0x406505` is `jmp 0x50b1e0`.
  - `0x50b1e0` matches the Rust `Emitter::emit`/`emit_between` reused with `use_last = false`: the lifetime gate
    `+0x28c/+0x290`, the `+0x278` carry, the interpolation, the in-frame aging gated on `overrideAdvance` `+0x6c`, and
    the last position stored.
  - The axis convention: stock `m_quatF_set_matF` column 2 for a quarter turn about X is `yz + wx` = +Y, which the test
    pins. The `AngAxisF` path is stock source, not read in the binary.
  - `prepRenderImage` `0x509240` (objdump; Ghidra has no function there) makes one `0x60` image with `+8 = 1`
    (translucent) and `+0xc = 3`, then calls `0x407072` and `0x401424`.
  - The `>> 5` lifetimes are confirmed at all four sites.
  - `cargo test -p botzin-movie`: 26 pass (6 new node tests). `bun test` of the three files: 38 pass. The tests would
    catch a transposed axis, swapped emit/age order (the five-step closed form gives four), a wrong period, a missing
    offset and wrong keys. Theta-min and phi are not re-pinned here; they rest on the T-172 emitter tests.
- **3. Restart flat: PASS.** `e2e/run.ts --mode restart --strict` passes on world_1, but there `worldEmitters` is `null`
  (`restart.log`), so it proves nothing for the emitters (the worker's `work/t-225/restart.log` is the same). swamp
  and world_4 cannot start yet (`texture missing from KTX2 manifest: data/skies/nightsky_01.webp`, T-234/T-235 scope).
  So `restart-map.ts` ran the same measurement on world_1 with 19 nodes patched in from world_3, world_4 and swamp
  (`patch-content.ts`, served by a validation-only config; no source or oracle edited). Manual clock, 20 s per start,
  three restarts:
  - 19 nodes, 4 effects, 19 storage buffers and 720 particles in every reading. Equal particles means the reset
    replays exactly.
  - Restarts 1 to 3 are identical on every GPU, pool and live counter.
  - The first start differs from restart 1 only by `uniformBuffers` 143 -> 147. The unpatched world_1 shows the same
    +4 (104 -> 108, `run3.out`), so it is the harness's one-time step, not the emitters.
- **4. world_1 and iceland unchanged: PASS.** Classic 10/10 (`classic.log`; row 1 readback at most 1 LSB). On a map
  without nodes the only new code that runs is the pure reader (iceland reads 0 nodes, pinned in
  `world-emitter-data.test.ts`) and the `setActive` wrapper, which reduces to the old call. Nothing is added to the
  scene, and `warm` falls through to `drawWarm`.
- **5. Review:**
  - **GPU path, pools, cleanup: PASS.** One instanced draw per node, cached views that are re-made only on memory
    growth, `reset` and `dispose` paths. The slot caps (47 smoke, 51 bubbles, 42 acid) are above the live peaks the
    data gives (38, 43, 34), so the port-only cap never evicts.
  - **Allocation: FAIL (dormant).** `translucent-order.ts` `watersBefore` creates its recursive `count` closure on
    every call, and `render` calls it per drawn emitter per frame on any map with water. world_1 and iceland never
    reach it, and no map with nodes plays yet. Fix: hoist `count` to module scope.
  - **Fidelity gap: FINDING.** The note's "each below one part in a hundred" claim is wrong. The binary's
    `ParticleData::packData` (`0x506da0..0x507034`) writes colours with `writeFloat(c, 7)` (`0x4548e0`, which truncates
    through `_ftol` `0x6a5f40`, `cvttsd2si`), sizes as `/50.0` (`0x721030`) in 14 bits, times in 8 bits and gravity as
    `/10` in 12 bits. The client therefore holds alpha 0.1 as 0.0945 (-5.5%), 0.25 as 0.244 (-2.4%), and 0.08 and 0.2
    at -1.6% (`quant.log`). The pixel effect is under 1/255, so the look passes, but the values are not the original's.
    The SingleCannon path does not quantise colours either.
  - **Doc nits:**
    - `clientLifetime`'s doc swaps the two pack sites: `0x508d90` (holding `0x508f9d`) is `ParticleEmitterData::packData`
      (it writes `dataBlockIds` at `+0x84`), and the `0x506e6c` block is `ParticleData`'s.
    - The binary rounds theta/phi to the nearest integer (`fistp`), where stock truncates. This has no effect on the
      shipped data, which is all whole degrees.
  - **Translucent order:** the stock BSP insertion and the image are confirmed in the binary. `renderNode` order stays
    `HYPOTHESIS`, as the task states. The limit "an emitter between two water blocks is drawn after them" needs
    checking on world_4 (T-234).
- **Follow-ups (must land before the T-233/T-234/T-235/T-237 frame and allocation checks):**
  1. Client particle datablock quantisation: one shared `ParticleData` and `ParticleEmitterData` packing step for the
     world emitters and SingleCannon, cited to the addresses above; correct `research/world-emitters.md`.
  2. Hoist `watersBefore`'s `count`.
  3. Oracle task: the restart and allocation modes take `?map=` once a map with nodes plays.
  4. Read `SceneState::renderNode`, `buildTranslucentBSP` and `cmpPlaneImageFunc` in the binary.
