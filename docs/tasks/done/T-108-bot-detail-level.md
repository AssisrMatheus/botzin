# T-108: Bot shape detail-level selection

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the detail-level selection for players/mounted images is decompiled (`bin:`; compare
  T-100's TSStatic rule `bin:0x4e0720`, `0x64a1b0`) and explains why the original read `Bot01Shape` at detail level 2
  at both 0.68 and 4.5 units (T-028 attempt 3) while T-107 read level 0 at the draw; (2) the port selects the same level per frame at T-028's pose cameras
  (equal level numbers printed both sides), with a unit test of the rule; (3) `pnpm --filter @botzin/game test` and
  `test:e2e` pass.
- **Attempts:** 1/3
- **Depends on:** T-028, T-100.

## Objective

The port always draws the bot's largest detail; the original drew detail level 2 at both T-028 cameras.

## Done when

- [x] Rule cited and ported; levels equal; tests pass (independent comparison: the orchestrator's)

## Notes / evidence

`docs/tasks/open/T-028-bot12-visual-parity.md` (attempt 3), `docs/research/statics-foliage.md` (LOD rule).

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet)

- **Tried:** (1) Static, REA Ghidra on `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e...`): `bin:0x5cc0d0` (select potential details, calls `0x64a1b0` then `0x647360`, T-100's rule), `bin:0x4beb10` (identical to stock `Shadow::selectShapeDetail`, `shadow.cc:155`: `setCurrentDetail(min(detailMin, mSmallestVisibleDL), 1.0)` when the level is above `detailMin`; `[0x8fc27c]` = 2, `[0x8fc278]` = 1.0 from the file's data), its caller `ShapeBase::renderShadow` `bin:0x4cae90` (three call sites `0x4cb156` bot, `0x4cb1d6` images, `0x4cb288` mount link). (2) One Proton launch under `flock work/.proton.lock` (`work/t-108/capture.py`, derived from T-107's; provenance, with the one write (distance argument 0.68 in frames 3-5), in `work/t-108/provenance.md`): every call of `0x5cc0d0`, `0x647360`, `0x645250` (`setCurrentDetail`), `0x4beb10` and the draw setup `0x633b10` for the bot's and the cannon's instance, in order, six frames (`work/t-108/run/capture.json`, readable form `summary.txt`). (3) Port: `apps/game/src/renderer/shape-detail.ts` (+ test), `match-model.ts`.
- **Findings:** the conflict is timing, not a rule. The draw is level 0 (`setCurrentDetail(0, 0.272)` from `bin:0x5cb943`, pixel size 184.46 at distance 4.6948 = 1.7320508 / 4.6948 * 500); the shadow pass then writes level 2, intra 1.0 into the bot's instance; T-028's read at the next `GuiTSCtrl` render sees that. The cannon is drawn after its shadow write, so a read sees level 0. With the distance argument overwritten to 0.68 the draw is level 0 for both (pixel sizes 1273.6 and 694.0). Mounted images use the owner's distance (`size` 100.519 reproduces at 4.6948). Full table: `docs/research/bot-weapon-rendering.md` "T-108". T-028's 0.68 and 4.5 are both level 0 at the draw; the stretched 800x600 -> 1024x768 frame (mail) changes nothing, the rule already uses the logical 800 width (`DETAIL_VIEWPORT_WIDTH`).
- **Port:** `selectShapeLevel` (the T-100 rule), `createShapeDetail` (`LOD` node, per-frame `update(camera)`), the bot holder as owner and the mounted cannon sized at it; `match-model.ts` keeps all visual levels for `bot01`, `singlecannon`, `assaultrifle` (header facts from the `.dts`, a test re-reads them), other shapes unchanged. At the original distances the port selects level 0 for both shapes (printed both sides: original `ORIGINAL_DRAWS` in `shape-detail.test.ts` from `capture.json`, port `selectShapeLevel` and the node's `level()`); farther it selects coarser levels (0 to 7 for the bot over 4.7 to 4000 units).
- **Oracle:** (1) met: draw rule decompiled and cited, level 2 explained. (2) met: equal level numbers at 4.69 and 0.68 units, bot and cannon (`shape-detail.test.ts`, 9 tests). The port's frames at T-028's two cameras are unchanged by this task (level 0 is what it always drew); no image comparison was needed or made. (3) `pnpm --filter @botzin/game test` 274 pass, 0 fail; `test:e2e` `PASS game e2e`, 108 `ok`, 0 fail, exit 0 (`work/t-108/e2e.log`); `pnpm lint && pnpm format && pnpm typecheck && pnpm test` exit 0.
- **Not done / open:** the original's draw level at a distance beyond 4.7 units for the bot was not read (the rule is T-100's, checked at 4.7 and, by overwrite, 0.68). `HYPOTHESIS`: T-028's Fire frames 5-7 read the cannon at level 2 because it was not drawn in that frame's main pass. The independent comparison is the orchestrator's.
