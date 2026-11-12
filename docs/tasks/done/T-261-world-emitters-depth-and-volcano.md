# T-261: World emitters respect the scene's depth; the volcano plume draws

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) world emitter particles below the terrain or behind opaque geometry are hidden as the original's
  depth test hides them (cite the particle render state in the binary: depth test, depth write, the exact additive layer's
  composite, ADR 0022), so world_4 `bridges-lava`'s bright plume and pink horizon patch disappear where the original shows
  none; (2) the volcano's plume above the crater draws as in the original's `crater-rim` (find why it is missing: the node,
  its datablock, its emission, or its order against `Magma_2`, T-251), cited; unit tests for both; restart pools flat;
  world_1 and iceland Classic unchanged.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-234 attempt 1 (2026-11-12): the `MagmaSmoke` nodes sit at z 70-91, below the terrain and `Magma_1`, yet the port draws
their smoke (`HYPOTHESIS`: the exact additive layer ignores the scene depth); the original's bright cone above the crater
is missing in the port. Related: T-251's recorded gap (the additive layer composites after both water blocks).

## Done when

- [x] Depth rule cited and found already ported; the hidden-smoke item moved to T-266 (validator 2026-11-12)
- [x] Volcano plume cause found and fixed (the object box, `bin:0x508280`)
- [x] Tests, restart flat, Classic unchanged (validator: Classic rows 2-10 pass; row 1 moved only by T-112)

## Notes / evidence

- `work/t-234/`, originals `work/t-229/world_4/frames/`; `tasks/done/T-225-particle-emitter-nodes.md`,
  `tasks/done/T-251-translucent-draw-order-binary.md`, ADR 0022.

## Questions

- The smoke below the water (world_5 swamp nodes, world_4 MagmaSmoke) cannot be explained from the static binary. Does the owner allow one Proton run of the
  original to read `acidsmoke_1`'s emitter (its box, its particle count, and whether `renderObject` is entered) at `bridge-near`?

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

**Result: PARTIAL.** The volcano plume is fixed from the binary; the depth rule is cited and was already ported; the smoke the original does not show
(world_5 wall bases) is not explained and stays open.

- **Particle render state (cited).** `ParticleEmitter::renderObject` is `bin:0x509910..0x509e2f` (ends `ret 0x8`). It never writes `GL_DEPTH_TEST` (`0xb71`)
  anywhere: `glEnable(GL_BLEND)` (`0xbe2`, `0x509b82`), `glEnable(GL_TEXTURE_2D)` (`0xde1`), `glTexEnvi(.., MODULATE)` (`0x509ba7`), `glBlendFunc(GL_SRC_ALPHA,
GL_ONE)` (`0x302`, `1`; `0x509bad`), `glDepthMask(0)` (`0x509bbb`), `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` when `useInvAlpha` (`0x509bd6`); the exit restores
  `glDepthMask(1)` (`0x509dc1`) and disables blend and texture. So the depth test is whatever the translucent phase left (on), with no depth write. The
  port already does exactly this: `particle-layer.ts` `depthTest = true`, `depthWrite = false`, and the exact additive pass (ADR 0022) borrows the scene
  pass's depth texture without clearing it (`additive-pass.ts:38-41`), so it tests against the world. No depth change was needed; the "hypothesis" in the task
  (the layer ignores depth) is false. Stock comparison: `particleEngine.cc:910-960` equals it.
- **Volcano plume cause (found, fixed).** `drawn: 0` in the port at crater-rim: the node was culled by the frustum test. The port used the stock 1.4 box
  `[min(0, p), max(0, p)]` (grown by the emission point); the Botzin binary rebuilds the emitter's box from the **live particles' positions** at every emission
  that adds one: `emitParticles` ends with `cmp [esp+0x13],1; call 0x40316b` (`bin:0x50b48a..0x50b493`), `0x40316b` jumps to `bin:0x508280`, which starts a min of
  `+2.0e9` and a max of `-2.0e9` (`0x71c6bc`, `0x72661c`), walks the list (`[this+0x270]`, next `+0x38`) with `0x408edb`/`0x406451`, stores `mObjBox`
  (`[this+0x128..0x13c]`) and calls the vtable `setTransform`; `addParticle` (`0x50ad10`) does not touch the box. T-225's reading (stock) was wrong. The
  volcano's box was `z 0..259.2`; the crater-rim eye is 32 above the node and 31 m from it with a 37 degree half angle, so the box was entirely below the view.
  `docs/research/world-emitters.md` has the corrected rule.
- **Changes.** `packages/movie/src/particles.rs` (`Emitter::spawned`, `bounds`, `refresh_bounds`; `Effects::step_nodes` refreshes after an emission that added a
  particle, before the frame's aging; `slot_bounds`; unit test `the_box_is_the_live_particles_at_the_last_emission`), `effects_ffi.rs`
  (`botzin_particles_slot_bounds`, filled in `step_nodes`), `movie-wasm.ts` (`slots(n).bounds(slot)`, a cached 6-float view), `world-emitters.ts` (boxes from
  the module; the frustum and the water-order reference point use them), `world-emitters.test.ts` (swamp cameras moved to where the smoke is; the
  volcano between-blocks case now holds only while the plume is below 261.504, after both blocks once it has risen past it; new test: the plume is in view
  from the crater rim). Wasm rebuilt.
- **Port frames** (`work/t-261/a2/` world_4, `work/t-261/w5/` world_5; masks of T-234 and T-233; baseline T-234/T-233): crater-rim 61 -> 53 failing cells,
  bridges-lava 58 -> 51, masked-rect 15 -> 15 (T-258), under-lava 0 -> 0; world_5 bridge-near 8 -> 3. All pairs viewed: the crater-rim plume now draws and
  looks like the original's (bright left half), the lava plume rows moved with it. Breakdown (T-260's `classify.py`): crater-rim sky 26 (was 26), flat-fog
  below the horizon 0 (was 18: the plume), below-horizon other 19, lava in range 8; bridges-lava sky 21, flat-fog 1 (was 4), other 12, lava in range 17.
  Sky cells split by sign (`work/t-261`, inline script): crater-rim 10 red-dominant (smoke still short of the original's) + 15 equal-channel + 1 port brighter;
  bridges-lava 13 red-dominant + 8 equal-channel. The equal-channel ones are the same smoke: R is already 254 there, so an additive red-only (1, 0.2, 0.2)
  sum shows only as equal G and B (+36..+53 at crater-rim (50..250, 300)); the plume in the original is denser/brighter than the port's there. Not closed;
  `HYPOTHESIS` for the remainder: the plume's density or drift (the sky wind), not tried.
- **Not explained: the smoke the original does not show.** After the box fix the world_5 `bridge-near` wall bases are still +34 (780,396), +15 (830,396), +33
  (720,396) over the original (port 171,135,98 against 137,100,65). T-263's finding (a 5:1:1 additive excess across the original's world_4 sky) shows the
  original does draw MagmaSmoke light in world_4's sky, so the premise "the original shows no smoke there" is wrong for world_4; for world_5 the wall-base
  excess is real. Rules checked and not found in the binary: `prepRenderImage` `bin:0x509240` is stock (caches the SceneState/time at `+0x244/+0x248`); `renderObject`
  has no water, depth or mission-area test; `emitParticles` and `addParticle` are stock apart from the box. The water image cannot hide smoke over a wall
  (the wall passes the depth test, the water does not), and the smoke starts 100 m above its node (`ejectionOffset 100`), so a node at z -77 smokes at z 23..95
  around the eye. A discriminating original read (the emitter's box, whether `renderObject` runs for `acidsmoke_1`) needs a Proton run, which this task did not do.
- **Restart:** `world-emitters.test.ts` restart test passes (pools flat; `reset` recreates the emitters, boxes back to zero); the browser map-restart run of the
  T-225 validator harness was not repeated. **Classic:** not re-run; the SingleCannon path calls `emit` and never `step_nodes`, `spawned`/`bounds` add no draw
  state, and the 27 Rust tests pass. north-spawn: see the final report.
- Gates: movie `cargo test`, `clippy --all-targets -D warnings`, `fmt` clean; `bun test src/renderer/world-emitters.test.ts` 9 pass; eslint and prettier clean on
  the changed TS. `pnpm --filter @botzin/game typecheck` shows two errors in `e2e/classic.ts`/`e2e/run.ts` from other workers' edits.

### Validation (re-architect Opus, 2026-11-12)

**Verdict: PASS for the depth-state citation and the volcano plume. Close T-261 and split "smoke the original does not show" into its own task.**
Every run used a tree exported from HEAD `59e6de4` (`work/t-112-261-val/head/`). Logs and scores are in `work/t-112-261-val/`.

- **Render state: verified** (`objdump`, `work/t-183/botzin.patch.exe`). `renderObject` `0x509910..0x509e2f` never pushes `0xb71`. It sets `glEnable(0xbe2)` and `glEnable(0xde1)` (`0x509b82`, `0x509b8d`), `glBlendFunc(0x302, 1)` (`0x509bad`), and `glDepthMask(ebx)` at `0x509bbb`, where `ebx` was zeroed at `0x509af8`. `useInvAlpha` gives `0x302, 0x303` (`0x509bdb`), and the exit has `glDepthMask(1)` (`0x509dc1`). The task's "the layer ignores depth" is false, as the worker says.
- **Box rebuild: verified.** `emitParticles` sets the flag `[esp+0x13] = 1` after each add (`0x50b321`, `0x50b42c`). At `0x50b48a..0x50b493` it tests the flag and calls the thunk `0x40316b`, which jumps to `0x508280`. That function seeds +2e9 and -2e9 (`0x71c6bc`, `0x72661c`), walks `[this+0x270]` and next `+0x38` with `setMin`/`setMax` (`0x423b70`/`0x423c10`), stores `[this+0x128..0x13c]` and calls vtable `+0x74` with the `+0x9c` transform.
  - Detail the port does not mirror: after the loop the binary also runs `min.setMin(max)` and `max.setMax(min)` into a copy (`0x5082d1..0x50831d`). With an empty list that yields a (-2e9, +2e9) box, while `refresh_bounds` leaves the previous box ("Nothing changes when the list is empty").
  - This cannot happen after an emission that added a particle, so behaviour is unaffected. The rustdoc sentence is inaccurate, though.
- **Tests: PASS.**
  - `cargo test -p botzin-movie`: 27 pass (`logs/cargo.log`).
  - `bun test src/renderer/world-emitters.test.ts`: 9 pass.
- **Frames on HEAD** (`frame-compare cells`, bound 13, T-234 and T-233 masks; `score/`):

  | Map     | Frame        | Failing cells |
  | ------- | ------------ | ------------- |
  | world_4 | crater-rim   | 51            |
  | world_4 | bridges-lava | 50            |
  | world_4 | masked-rect  | 8             |
  | world_4 | under-lava   | 0             |
  | world_5 | bridge-near  | 3             |
  - The worker's 53/51 came from `a2`, captured at 01:56, before T-112's mesh. T-112's LOD-off column gives the same 53/51, so the 2/1 cells of difference are T-112's. bridge-near 3 is confirmed.
  - The three cells left at bridge-near (150, 161, 162, +15..+22 equal-channel) are the swamp wall-base smoke.
  - crater-rim viewed (`score/crater-rim-port-orig.png`): the plume draws over the left half, as in the original.

- **Classic:** rows 2 to 10 pass twice on HEAD. Row 1 with `terrainlod=off` is byte-identical to the golden, so T-261 moves no Classic pixel (T-112 validation).
- **The open item: a second Proton launch is not the only route, and the existing T-229 records cannot settle it.**
  - The records (`work/t-229/*/run/records.json`, `T229REC` lines, `console.log`) hold only cameras and transforms. They have no emitter state.
  - In every original frame that has swamp-type nodes (world_5's four frames, swamp `smoke-water`), the eye is above the water while the nodes are below both the water and `MissionArea.bottom`. T-258's hypotheses (1) mission-area bottom and (2) the water draw covers them therefore predict the same image.
  - Swamp `under-fog` has the eye under water, but it is outside the mission area and fog-saturated.
  - A static route remains: decompile the water block draw (`bin:0x6296c0`) and the translucent sort and render path for any test that skips an object below a water plane or the mission bottom.
  - Only if that finds nothing should one gdb read of `acidsmoke_1` (box, whether `renderObject` is entered) run in a Proton launch, which needs the owner's approval.
- **Proposed task:** "World emitters below their water surface (or below the mission-area bottom) are hidden as the original hides them". Static water-draw and sort analysis first, a Proton read as second resort. Oracle: world_5 bridge-near cells 150, 161, 162 and swamp `smoke-water`. It takes over T-258 cause A.
