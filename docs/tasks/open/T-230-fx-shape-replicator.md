# T-230: `fxShapeReplicator`: placement, drawing and collision

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when deadcolony's two `fxShapeReplicator`s place their shapes by the original's seeded rule (ported from the
  binary, Rust, deterministic), draw instanced, and the `Interactions 1` set collides in the sim; Rust tests pin placed
  positions against the decompiled rule.
- **Attempts:** 1/3
- **Depends on:** T-224

## Objective

Port the shape replicator used by deadcolony (`rocks`, 100 `rock1.dts` with `Interactions 1`; `LittleRocks`, 70 with
`AlignToTerrain 1`). Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Placement rule (seed, radius, slope, scale, `OffsetZ`) from the binary
- [x] Instanced drawing (unit-tested; no viewed frame yet, see the attempt log)
- [x] Collision for `Interactions 1` (stock creates server shapes then; confirmed in the binary: `RenewShapes` `bin:0x4fa8e0`)

## Notes / evidence

- `deadcolony.mis:339-402`; stock `fxShapeReplicator.cc:465-466` for comparison only.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Approach.** Read `CreateShapes` (`bin:0x4f9f90`, disassembly and decompilation, Ghidra 12.1.2 through REA on `work/bin/botzin.patch.exe`,
  the same SHA-256 as `work/t-183/botzin.patch.exe`), `RenewShapes` `0x4fa8e0`, `onAdd` `0x4fa920`, `QuatF::set(EulerF)` `0x5a9bd0`,
  `QuatF::setMatrix` `0x5aa590`, the `MRandomLCG` vtable `0x73d618` and every float constant the rule uses, against stock
  `fxShapeReplicator.cc`. Findings, addresses and the differences from stock: [`research/shape-replicator.md`](../../research/shape-replicator.md).
  The rule is stock apart from the rotation draw order (z, y, x), the generator's float draw (`2^-31`, as the foliage port) and the
  `deg * pi / 180` conversion. Placement runs on the **server only with `Interactions`**, at `onAdd` (only the objects before the replicator
  in the file exist: in `deadcolony`, the terrain alone), and on **every client** after the whole mission is loaded
  (`StartClientReplication`, `script:base/client/missionDownload.cs:118`), so a client ray also meets the buildings and the interiors and
  refuses those spots (`AllowOnStatics 0`, `AllowOnInteriors 0`): the client's rocks match the server's for the first 17 and then drift
  (the real-data test prints 17 of 100 equal by index). `fxShapeReplicatedStatic` is a `TSStatic`, so a server shape collides like a static.
  The shape being placed sits at the origin in the container during its search; placed shapes are in the container for later rays.
- **Ported.**
  - `packages/sim/src/replicator.rs` (the rule over a `Ground` trait, `ReplicaGround`, the generator, `server_replicas`, `client_replicas`, the flat
    record for the shell), `StaticsWorld::from_content` adds the server's shapes to its statics (casts, polygons, spawn and sweep queries;
    coverage excludes them like any `TSStatic`), `ffi.rs` exports `botzin_sim_replicas_len` and `botzin_sim_replicas_ptr` (client placements).
  - `dts-collision`: `mission_matrix` and `StaticObject::from_matrix` (a shape placed by a computed matrix).
  - Content: schema v9 `maps.<map>.replicators[]` (`game-schema`, `content-import`; omitted when empty, the diff of the fixture is the
    version, the two `deadcolony` replicators and nothing else; schema JSON and fixture regenerated).
  - `sim-derive`: the replicators' shapes are in `blob_keys` (derived and validated like statics) and `derive` resolves a path case-insensitively
    (`Rocks/` is `rocks/` on disk).
  - Renderer: `apps/game/src/renderer/replicated-shapes.ts` (one `InstancedMesh` per shape and material of the largest detail level, matrix equal to
    `placeStatic`'s, `dispose` frees the instance buffers), `sim-wasm.ts` `replicas()`.
- **Tests (PASS).** `cargo test -p botzin-sim --lib replicator` 8/8: the first, second, third and 51st `rocks` and the first, second and 70th
  `LittleRocks` of `work/t-230/rule.py` (an independent worked example written from the disassembly, over a synthetic ground with a tilted
  half so the slope rejection and the retry draws matter) to 5e-4 / 1e-5 / 1e-6, the Park-Miller sequence, retries cost, the surface flags, the
  slope sine, `FixShapeAspect`, the record layout. `cargo test -p botzin-sim --test replicator -- --ignored` 2/2 on the real data: 100 server
  rocks on the terrain (z + 1 = ground height within 0.02, normal z over sin 80 degrees, inside the 200 m ellipse, all hit by a ray through
  their box), 100 client rocks, 70 client little rocks, deterministic. `sim-derive` `deadcolony_derives_and_its_replays_validate` (blob 7 files, 4000
  ticks, native and wasm peers equal at every tick, both validators accept) and the 21 `sim-derive` tests green after rebuilding
  `packages/sim/dist/botzin_sim.wasm`. `bun test src/renderer/replicated-shapes.test.ts` 5/5 (matrix equals the static draw for three
  placements; one draw per shape and material; largest detail only; restart frees the buffers; bad records refused).
- **Hashes.** `world_1` and `iceland`: 3 seeds each, 4000 scripted ticks, final hash and per-tick fold identical between a `git archive HEAD` tree and the
  same tree with this change (`work/t-230/hash-pre.log` = `hash-post.log`, each tree's own content fixture; also equal to T-228's logs).
- **Not done.** (1) No viewed frame: a `deadcolony` frame needs interiors in the renderer (T-238) and the dev asset routes only serve `scene/`
  shapes (`apps/game/astro.config.mjs`); the instanced draw is proved by the unit test, not a screenshot. (2) The shell's shape blob builder and the
  routes do not yet name the replicators' shapes (same open item as T-228's interiors). (3) The instanced draw uses the largest detail level and
  no per-shape fog. (4) Water is not in the placement ground (no mission with a replicator has a `WaterBlock`). (5) No capture of the original's
  shape list exists to pin the positions against (no Proton run was allowed for this task); the positions are pinned against the rule.
