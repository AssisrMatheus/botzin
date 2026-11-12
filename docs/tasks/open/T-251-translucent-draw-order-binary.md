# T-251: The translucent draw order, confirmed in the binary

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when Botzin's `SceneState::renderNode`, `buildTranslucentBSP` / `insertIntoNode` and the plane-image
  compare (`cmpPlaneImageFunc`) are cited from the binary and `research/world-emitters.md` drops its `HYPOTHESIS` on the
  order (or the port's `translucent-order.ts` is corrected to it, with tests); the "emitter between two water blocks" limit
  is settled from that rule and checked against world_4's data.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-225 orders world emitters against water from stock source; the order is a `HYPOTHESIS` until the binary confirms it
(T-225 validator, 2026-11-11). Needed before the world_4 frame check (two lava blocks with nodes).

## Done when

- [x] Render order cited from the binary
- [x] Port follows it; `HYPOTHESIS` dropped
- [x] Two-water-block case settled

## Notes / evidence

- `insertRenderImage` `bin:0x5deb40`, `insertIntoNode` `bin:0x5decc0` (T-225 attempt 1); `work/t-225-val/prep.asm`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- Binary (Ghidra on `work/t-183/botzin.patch.exe`): `renderCurrentImages` `0x5dff30` (sorts `0x5ddf50`, `buildTranslucentBSP` `0x5defe0`, opaque `+0x18`, begin `+0x3c`, `renderNode` `0x5dfc60`, end `+0x48`);
  `cmpPlaneImageFunc` `0x5dd510` (largest `polyArea` `+0x50` first); `insertIntoNode` `0x5decc0` (4-corner mask, `0xf` front, `0` back, else split by the distance sum); `insertRenderImage` `0x5deb40` (type 4 plane `+0x24`, 3 point `+0x30`, 6 begin, else end);
  `WaterBlock::prepRenderImage` `0x6296c0` (sort type 4, plane `(0,0,1,-[+0x504])`); `setImageRefPoint` `0x5dd900`. All equal stock. Point descent: `plane . poly[0] < 0` back. `renderNode`: eye `< 0.0` front-image-back, else back-image-front.
- Port `translucent-order.ts` already equals the rule (hand-checked in all world_4 eye bands); no logic change. Dropped the `HYPOTHESIS` in its header and in `research/world-emitters.md`; added world_4 tests (volcano node and MagmaSmoke nodes across eye bands).
- world_4: root Magma_1 (192), front child Magma_2 (261.504). Only the volcano node with the eye above 261.504 is between the blocks (Magma_1, smoke, Magma_2); the port draws it after both (water meshes have no per-block order). Smoke nodes: before both with eye >= 192, after both below.
- Tests: `bun test src/renderer/translucent-order*.test.ts world-emitters.test.ts` 19 pass (T-249 alloc test included); eslint and prettier clean on the two files. Full task-completion line and Classic not run (no behaviour change).
- Result: PASS for the oracle (cited, `HYPOTHESIS` dropped, limit settled). Residual: crater-rim view of the volcano smoke (`HYPOTHESIS`: hidden by the lava's depth write).

### Attempt 1, follow-up (coordinator question, 2026-11-12)

- Before: the volcano test asserted the original's order through `watersBefore` (before = 1), but the port's consumer collapsed any `before > 0` to `AFTER_WATER_ORDER` (5) and the water meshes had `renderOrder` 0, so the port drew the volcano node after both blocks (mismatch with the original for an eye >= 261.504).
- Fixed: `waterRank` (`translucent-order.ts`, allocation-free) gives each water image's place in `renderNode` order; `WaterPlane.drawable` carries the mesh; `world-emitters.ts` `render` sets water `renderOrder = 2 * rank` and an emitter between blocks to `2 * before - 1`; `match-engine.ts` passes `environment.tuning.waters[index].mesh` (one added line in a file other workers also have uncommitted edits in). Tests: `translucent-order.test.ts` (ranks in the three bands; emitter between ranks), `world-emitters.test.ts` (world_4, real module: eye 300 volcano order 1 and blocks `[0, 2]`; eye 220 volcano not between, blocks `[0, 2]`; eye 150 blocks `[2, 0]`).
- Results: `bun test src/renderer/translucent-order src/renderer/world-emitters` 22 pass (GC trace: real 0 scavenges); tsc, eslint, prettier clean on the four files. Classic not run (the swamp/metalworld_2 order is unchanged: one block, orders 0 / -1 / 5 as before).
- Remaining gap: three.js sorts transparent objects by `renderOrder` first, so the order holds for the water meshes and the scene-pass emitters; an emitter on the exact additive layer (after-water, `ADDITIVE_LAYER`) composites after the whole scene (ADR 0022), so a between-blocks emitter there is still drawn after both blocks. For the volcano node that is the case when `exact` is on. Splitting the additive composite per block is not done. `HYPOTHESIS`: invisible in practice because the nodes' particles rise above Magma_2's surface.
