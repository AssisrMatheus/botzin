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

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS** on the oracle as written. Ghidra (REA, `work/t-183/botzin.patch.exe`, SHA-256 `18a1eb2e...e46b`) and objdump confirm every citation:
  `0x5dff30` calls the sort `0x5ddf50`, `buildTranslucentBSP` `0x5defe0`, opaque `+0x18`, begin `+0x3c`, `renderNode(root)`, end `+0x48`; `0x5ddf50` qsorts the
  plane list `+0x24` with thunk `0x4080c1` -> `0x5dd510`, which returns -1 when `a.+0x50 > b.+0x50` (largest area first); `renderNode` `0x5dfc60` tests
  `plane . eye < [0x71c578]` (= 0.0): front `+0x14`, image `+0x18`, back `+0x16`, else back, image, front; leaf point images by distance (`+0x54`, compare
  `0x5dd560`); `insertIntoNode` `0x5decc0` sets corner bits for `d >= 0`, `0xf` front, `0` back, split: sum `< 0` renders in the back side, else the front;
  `insertRenderImage` `0x5deb40` type 4 -> `+0x24`, 3 -> `+0x30`, 6 -> `+0x3c`, else `+0x48`, not translucent -> `+0x18`; point descent `plane . ref < 0` back;
  water `0x6296c0`: `ebp = 4` into `+0xc`, translucent 1, plane `(0, 0, 1, -[+0x504])`, area `0.5 * |cross|` into `+0x50`; emitter `0x509240`: type 3, then
  `0x407072` -> `setImageRefPoint` `0x5dd900` (closest box point to the eye) and `0x401424` -> `0x5deb40`.
- Port: `insert` (`>=` front), point and eye sides (`>=` front) and `watersBefore`/`waterRank` reproduce that walk; hand-checked for world_4 at eye 300
  (Magma_1, volcano, Magma_2: water orders 0/2, emitter 1), 220 (M1, M2, volcano: after) and 150 (M2, M1: 2/0), and for one block (unchanged). The
  `world-emitters.test.ts` world_4 case runs the real module (`loadWorldEmitters`, WASM, mission data) and asserts those orders; the water meshes are stand-in
  objects, so the `match-engine.ts` index pairing with `environment.tuning.waters` is not under test. `bun test src/renderer/translucent-order
src/renderer/world-emitters`: 22 pass, GC trace `real 0` scavenges (`work/t-229-251-val/t-251-bun.log`); the probe covers `watersBefore` only, `waterRank` is
  allocation-free by reading (module-scope helpers, no closure).
- Latent: `AFTER_WATER_ORDER = 5` is above every water order only while a map has at most 3 water blocks (world_4 has 2, every other map 1 or 0).
- **Exact-additive gap: not a blocker for T-251, but it is not invisible as the log's `HYPOTHESIS` says.** `VolcanoSmoke` is additive (`useInvAlpha = "0"`,
  `chimneyfire.cs:8`) and `exactAdditive` defaults to on (`effects-params.ts`), so in the default build the between-blocks order applies to no emitter on
  world_4: the volcano smoke still composites after Magma_2. In the original Magma_2 (translucent, drawn after) blends over the smoke wherever they overlap on
  screen, including particles that rose above its surface. T-251's oracle is the order rule, which is ported and pinned; whether the difference fails the
  95% look rule belongs to T-234's crater-rim frame check (already noted there). If that region fails, file "Split the exact additive composite at water ranks
  (world_4 volcano smoke under Magma_2)".
