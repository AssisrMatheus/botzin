# T-324: The bot casts its shadow in deadcolony captures as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the port's bot shadow at deadcolony `bda-spawn` (and every other map frame where the original
  shows one) is drawn as the original's, from the original's shadow code and data (cited; stock TGE `Shadow` /
  `ShapeBase::renderShadow` compared), with a test, and the shadow cells under the bot pass the cell rule at 800x600
  (`apps/game/e2e/map-capture.ts`, run-record with a summary line; real GPU when a monitor is attached, else
  SwiftShader by the owner's 2026-11-16 decision, adapter recorded).
  **Amended by the orchestrator, 2026-11-16 (evidence moved, attempt 1):** the shadow's darkening is 8-10 luma, under
  the 13/255 cell bound, so the cell rule passes (0 of 209 unmasked) with the shadow absent and cannot decide this
  task alone. Also required: a test that interior materials take the projected-shadow receiver (stock
  `Shadow::smShadowMask = TerrainObjectType | InteriorObjectType`, `shadow.cc:17`), and the mean luma of the shadow
  band at `bda-spawn` (x 450-650, y 520-560, 800x600, `--bot-unmasked`) within 3 of the original frame's
  (`work/t-229/deadcolony/frames/bda-spawn.png`), measured with a tool and saved under `work/t-324/`. The owner
  judges the look in the review pass.
- **Attempts:** 1/3
- **Depends on:** T-299 (capture timing), T-269 (shadow warm-up; a candidate cause)

## Objective

The owner saw no bot shadow in the port's deadcolony frames (2026-11-16 review); find why and draw it as the original.

## Done when

- [x] Which map frames show the original's bot shadow and which port frames lack it, listed
- [x] Cause cited (capture warm-up, caster or receiver rule, interior or terrain receiver)
- [x] Port or capture fix with a test
- [x] Shadow cells pass (cell rule 0 failing unmasked; band mean +2.57 luma)

## Notes / evidence

- Owner, 2026-11-16 (second review, `work/review-2026-11-16-second/review-result.json`, item `deadcolony-bda-spawn`):
  "rocks-terrain is indeed failing. Also bot shadow is missing."
- Frames: `work/review-2026-11-16-second/maps/deadcolony/` (port, SwiftShader, HEAD `efc0a66`), originals
  `work/t-229/deadcolony/frames/`, Proton frame `work/t-289/proton/frames/bda-spawn.png`.
- Candidate (`HYPOTHESIS`): T-269 (the per-caster warm-up marks a caster warmed before it drew); the bot box is masked in
  map scores, so the shadow cells may sit inside the mask: check the masks first.

## Questions

- **2026-11-16 owner (third owner review 2026-11-16 (`work/review-2026-11-16-third/review-result.json`, real-GPU 800x600, served remotely)):** item `t324-bot-shadow`: approve: the bot shadow on interiors (bda-spawn, metalworld_2).
- **2026-11-16 owner (third owner review 2026-11-16 (`work/review-2026-11-16-third/review-result.json`, real-GPU 800x600, served remotely)):** item `deadcolony-after-t301-t324`: approve (all four deadcolony shots).

## Attempt log

### Attempt 1 (re-analyst, 2026-11-16)

- **Masks first:** the map's `bot` mask (415,292,209x284 at 1024x768) covers the feet and the shadow band (y 520 to 560), so
  the default score cannot see it. Unmasked (`--bot-unmasked`, real GPU, `work/runs/936d084-8c1c5d64d8dcdf56/t324-deadcolony-bda-spawn-bot-unmasked.result`):
  PASS, 0 failing of 209 cells, because the gap is about 8 to 10 luma, under the bound 13. Mean luma port minus original
  under the feet: +8.7, +8.3 (y 520-540, x 450-550), +10.8, +10.2 (y 540-560, x 550-650); elsewhere within +-3
  (`work/t-324/before/diff.png`, original minus port, x6). So the cell rule cannot fail on this shadow at 800x600; the owner's
  eye is right and the oracle is too loose here.
- **Frames:** the original shows the shadow in `work/t-229/deadcolony/frames/bda-spawn.png` (and `work/t-289/proton/frames/bda-spawn.png`
  is the same frame the scores use). The port lacks it in `work/review-2026-11-16-second/maps/deadcolony/bda-spawn.800.png` and
  `work/t-324/before/bda-spawn.800.png`. The other three frames put the bot on terrain (`cameras.md`: bdd-flare "terrain",
  rocks-terrain "terrain slope", bdb-lightning next to interiors); I did not check their bot-box luma (`HYPOTHESIS`: they are fine).
- **Cause (not T-269):** the receiver. At `bda-spawn` the bot stands on `bda.dif` (`T-238` row bda-spawn: terrain 134.4, bot 142.2).
  Stock `Shadow::smShadowMask = TerrainObjectType | InteriorObjectType` (`vendor/tge14/$HWNDPARENT/engine/game/shadow.cc:17`,
  `Shadow::collisionCallback` via `findObjects(smShadowMask...)` line 403; `docs/research/shadows.md` "Receivers"). The port multiplies the
  shadow only into the terrain material (`applyTerrainLightmap`, `match-engine.ts:541`); `projected-shadow-view.ts:20` says interiors are
  not ported ("no map of the Classic set has one", now false: deadcolony has 8). T-269's warm-up marks a caster warmed only
  after drawing with a parent; it concerns uniform buffers, not the receiver.
- **Not fixed:** the fix is the receiver node in the interior material (`interior-materials.ts`, `match-interiors.ts`,
  `match-engine.ts`), outside this attempt's write list; filed in `docs/mail/orchestrator.md`. No code changed.
- Frames saved: `work/t-324/before/` (the "before" is HEAD `936d084`, clean tree, so no export needed).

### Attempt 1, continued after the orchestrator's grant (re-analyst, 2026-11-16)

- **Fix:** `projectedShadows.receiver` is multiplied into the lightmapped interior material's lit colour before the haze mix
  (`interior-materials.ts` `LightmappedMaterial.shadow`, cache key tells shadowed from plain), passed through
  `convertLightmappedMaterials`, `createMatchInteriors` (`light.shadow`), `loadMatchInteriors` and `match-engine.ts`; stale comment at
  `projected-shadow-view.ts:20` fixed. Test: `match-interiors.test.ts` "a lightmapped interior takes the projected shadows receiver"
  (bun test 27+ pass). Interiors without an atlas (shape-lit) do not take it: none on deadcolony or metalworld_2 (`HYPOTHESIS`, not checked).
- **Band measure** (`work/t-324/measure.py`, `measure.txt`; 1024x768 scored frame, x 450-650, y 520-560, mean luma port minus original
  `work/t-289/proton/frames/bda-spawn.png`): before +6.05, after +2.57 (within 3). Run records:
  `work/runs/936d084-0a57b41a66f94d40/t324-bda-spawn-after.result` (PASS, 0 failing cells, unmasked, real GPU),
  `work/runs/936d084-5de5611b771961df/t324-deadcolony-all-bot-unmasked-after.result`, `work/runs/936d084-8c1c5d64d8dcdf56/t324-deadcolony-bda-spawn-bot-unmasked.result` (before).
- **Other frames, before/after pairs under `work/t-324/before*`, `after*`:** deadcolony bdd-flare, bdb-lightning, rocks-terrain: 0 pixels
  moved (failing cells unchanged: 0, 7, 25; the 7 and 25 are pre-existing, rocks-terrain is T-301). metalworld_2 (bot on the deck,
  `before-metalworld_2/` vs `after-metalworld_2/`): platform-pier, platform-far and dirigible-sky darken only in a patch at the feet
  (x 418-717, y 490-538, mean -11 to -30 luma) and inside-acid is unchanged; failing cells identical (28, 14, 53, 113 with the bot
  unmasked). Whether the original darkens those patches was not compared. Classic maps (`world_1`, `iceland`) have no interior: no change.
- Harness note: the capture runs failed 4 times with `window.botzin` undefined whenever another worker's edit or my own `eslint --fix`
  hot-reloaded the dev server; a quiet tree passes.

### Validation (2026-11-16, Opus re-architect) - PASS

- **Citations.** Stock `Shadow::smShadowMask = TerrainObjectType | InteriorObjectType` (`vendor/tge14/$HWNDPARENT/engine/game/shadow.cc:17`,
  bits 2 and 3 in `objectTypes.h`, so `0xC`). Botzin's own binary (unpacked `work/bin/botzin.patch.exe`, objdump): the global at
  `bin:0x8fc274` holds `0x0000000c`, between `smGenericShadowDim` (`0x8fc270` = 32) and `smShapeDetailScale` 1.0f, `smShapeDetailMin` 2,
  `smSmallestVisibleSize` 6.0f, `smGenericRadiusSkew` 0.4f (the stock initialiser order); its only code reference is
  `bin:0x4bf851 mov edx,[0x8fc274]`, then `push esi; push 0x403418; push edx; call 0x40213a` (`findObjects(mask, collisionCallback, this)`,
  stock `shadow.cc:403`). No write to it found. So the original receives on interiors: the rule is right. Blend: stock draws
  `GL_ZERO, GL_ONE_MINUS_SRC_COLOR` over the already fogged framebuffer with the colour scaled by `1 - fog` (`shadow.cc:425-460`); the
  port multiplies the lit colour before the haze mix, so the fog part `F * h` is not darkened. That is the same deviation the terrain
  receiver has, already recorded (`docs/research/shadows.md` "Port", last paragraph), small at bda-spawn's near range.
- **Oracle.** `work/runs/936d084-0a57b41a66f94d40/t324-bda-spawn-after.result`: `PASS ... 0 failing cell(s)`, unmasked, `ADAPTER [real]
nvidia/ampere`; started 18:38:59Z, after the last T-324 edit (18:38:49Z), so valid for the T-324 diff (the key moves only with T-301 and
  T-285 edits). Before: `work/runs/936d084-8c1c5d64d8dcdf56/...bot-unmasked.result` PASS 0 (the cell rule's blindness, as the amendment says).
  All-frames: `work/runs/936d084-5de5611b771961df/...after.result` FAIL 32 = bdb-lightning 7 + rocks-terrain 25. Band (my own numpy,
  the oracle's original `work/t-229/deadcolony/frames/bda-spawn.png`): before +5.85, after **+2.37** (worker's +2.57 is against the t-289
  frame; both within 3). The originals are 1024x768, so the band coordinates are the scored frame's (the 800 capture upscaled; mean
  abs difference 0.08), not 800x600 as the oracle line reads. Test: `bun test src/renderer/match-interiors.test.ts` 9 pass.
- **Frames.** bda-spawn original, before, after (crops and x6 diff): the port's shadow now falls right of the feet where the original's
  is, same shape; the right sub-band still +3.6 (port about 60% of the original's darkening). metalworld_2 (`work/t-229/metalworld_2/frames/`
  vs `before-` and `after-metalworld_2/`): in the pixels the receiver moved, the original is darker than the before port by 12.7
  (platform-pier), 8.9 (platform-far), 37.6 (dirigible-sky), while the surrounding box is not (-13.6, -0.4, -6.9); after: -1.7, +5.8
  (port slightly darker), -7.6. The original does draw a deck shadow there (plainly visible left of the bot in dirigible-sky), so the
  new patches are correct, not extra. bdb-lightning: the 7 failing cells are all inside the bot box (x 400-600, y 300-550) with mixed signs
  (-25 to +19), the port's bot sits about 25 px left and 20 px lower than the original's: bot placement/pose, not a shadow, and
  pre-existing (0 pixels moved before/after). bdd-flare and rocks-terrain: bot on terrain, unchanged.
- **Diff.** Clean: no per-map constant, no allocation per frame, cache key splits shadowed from plain, presentation only. Gaps for the
  commit, not blocking: `docs/research/shadows.md` "Receivers" still says "No interior of the port's maps ... so the port draws terrain
  receivers only" (stale after this task); interiors without an atlas (`convertNodeMaterials`) take no receiver, `HYPOTHESIS` that none
  exist on deadcolony or metalworld_2.
- **Verdict.** PASS. Follow-up candidate (owner's eye decides): the residual +3.6 in the right half of the band may come from the
  pre-haze placement; the exact form multiplies the hazed colour by the receiver.
