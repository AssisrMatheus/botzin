# T-103: Terrain base pass (detail off) matches the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the terrain base pass (material blend, lightmap, colour scale; detail off) is settled from
  the binary (`bin:` citations) with no fitted constant; (2) with `$pref::Terrain::enableDetails 0` on the original and
  detail off in the port at the same camera (read from the original, port placed with `?match&debug&camera=`), the four
  near points in `work/t-102/ratios-run4.txt` (or equivalents documented there) are within ±10% per channel; (3) an
  agent that did not write the change records the comparison; (4) `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Oracle revision (2026-10-31, re-architect, from the T-102 blocked review; the text above is kept unchanged):**
  T-102 closed on the detail split and handed over its absolute checks. PASS now also requires: **(2b)** with the
  port's detail pass on, the same four points within ±10% per channel of the original's details-on capture
  `work/t-102/run4-0-1.png` (T-102 item 4b); **(5) clamp ordering:** cite from `TerrainRender::renderBlock`
  (`bin:0x6255ac`) the pass order of base, detail (`bin:0x626baf` → `bin:0x65c880`, blend `bin:0x65c96a`) and fog,
  then make `scene-lighting.ts` clamp `lit · detailFactor` to `[0, 1]` in the encoded domain at the point the original's
  8-bit framebuffer would (today `scene-lighting.ts:170-172` clamps only `lit`), before fog and any output tone
  mapping, with a pure test where `lit · factor > 1`; **(6) regression guard:** the port on/off quotient at the four
  points stays within ±10% of the original's (T-102 `ratios-run6.txt`, re-measured on the new captures).
  Oracle item (3) covers these too.
- **Attempts:** 3/3
- **Depends on:** T-102 (done 2026-10-31; evidence in `work/t-102/`).

## Objective

T-102's natural-camera split found the port's detail-off terrain off by up to −16% / +24% per channel against the
original's detail-off frame (port off/original off 1.013/0.916/0.839 … 1.075/1.163/1.237).

## Done when

- [ ] Base pass cited; detail-off ratios within ±10%; review recorded; tests pass
- [ ] (2b) Detail-on absolute ratios within ±10%; (5) detail clamp ordering cited and implemented; (6) quotient guard holds

## Notes / evidence

`work/t-102/ratios-run4.txt`, `work/t-102/provenance.md`, `docs/research/world-lighting.md`.

## Questions

## Attempt log

### Attempt 1 — 2026-10-31

- **Tried:** compared stock `terrain/blender.cc:533-807`, REA/Ghidra on `work/unpacked/botzin.patch.exe` (`bin:0x602860`, `bin:0x603190`, `bin:0x603e02`), and three temporary detail-off UV/orientation variants. Captures in `work/t-103/`; the original run-4 pair and its unsynchronized camera provenance are in `work/t-102/`. All experimental renderer edits were restored. Independent comparison of the unflipped variant: `docs/mail/T-103.md`.
- **Oracle:** FAIL. Best diagnostic variant (UV offset and flip removed) gives 1.020/1.029/1.050, 1.069/1.061/1.096, 1.023/1.077/1.162, 1.022/1.024/1.111. The base draw's GL state and actual generated texels are still unsettled. Runtime validation requires a read-only launch; `pgrep -fa 'umu-run|winedbg|wineserver'` showed T-101's active capture, so the brief forbids launching while it runs.
- **Next:** once T-101 ends, read the active base draw's texture environment and generated texture/coordinates on a separate display, then implement the binary-supported reconstruction and independently compare its captures. No fitted correction.
- **Checks:** `pnpm --filter @botzin/game test` PASS (166 tests); `pnpm --filter @botzin/game test:e2e` PASS on a clean rerun (`work/t-103/e2e-clean.log`). `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm test` PASS (`work/t-103/*-final.log`).

### Note (2026-10-31, re-architect, T-102 blocked review)

T-102 passed on the detail split: port on/off within 2.6% (9×9) and 3.3% (15×15) of the original's at all four
points, with the binary combine `clamp(dst·(2·T·c + 1 − c))`. Absolute ratios from `port-on/off-run6.png` against
the run-4 pair: on/on 1.021/0.928/0.830, 1.146/1.121/1.102, 1.051/1.132/1.206, 0.998/1.033/1.115; off/off
1.013/0.916/0.839, 1.125/1.102/1.093, 1.075/1.163/1.236, 0.995/1.023/1.116. The on error follows the off error, so
fixing the base pass should fix both; do not touch the detail factor in `terrain-detail.ts` to close (2b). Items (2b),
(5), (6) added to the Oracle above. Also open, not in this oracle: the shadows-on material (`scene-lighting.ts:175`)
gets no detail factor; the orchestrator decides whether it joins this task.

## Note (2026-10-31, orchestrator)

Also in scope when T-103 edits `scene-lighting.ts`: the shadows-on terrain material (`scene-lighting.ts:175`) gets no
detail pass yet; give it the same cited detail formula so enabling shadows later (ADR 0015) does not change the
terrain's look.

### Attempt 2 — 2026-10-31

- **Tried:** one read-only Proton/WineDbg launch on :117 after a clear process check, with hardware breakpoint at the base draw. The proxy disconnected without stopping; no GL state or base texels were read. Cleanup, hashes and exact provenance: `work/t-103/provenance.md`; the slot release was sent to `docs/mail/orchestrator.md`. Static `bin:0x625fee–0x625ffd` selects `GL_REPLACE`; base draw `bin:0x62696a`, conditional fog draw `bin:0x626a17`, detail setup `bin:0x626baf`, detail draws `bin:0x626bd1`/`bin:0x626bee`. The non-multitexture fog draw precedes detail, and the multitexture base has fog on unit 1; do not claim the original applies fog only after detail.
- **Change:** clamp encoded base multiplied by detail before port fog/output; add a pure saturation check; apply the detail factor to the shadows-on dynamic material's diffuse input. Shadows-on uses dynamic lighting after this input and has not been proven equivalent at saturation. No fitted base correction was retained.
- **Oracle:** FAIL: independent results in `docs/mail/T-103.md`. Detail-off ratios 1.013/0.916/0.839, 1.125/1.102/1.093, 1.075/1.163/1.237, 0.995/1.023/1.116; detail-on 1.021/0.928/0.830, 1.146/1.121/1.102, 1.051/1.132/1.206, 0.998/1.033/1.115. The on/off quotient guard passes at 1.007/1.013/0.989, 1.019/1.018/1.008, 0.977/0.974/0.975, 1.003/1.010/0.999. The run-4 original camera drifted and frame reads were unsynchronized.
- **Next:** a separately authorized original read with a method that does not terminate WineDbg at the hardware breakpoint is needed to observe colour-space state and generated base texels; retain the single-launch restriction for this attempt.
- **Additional diagnostic:** raw encoded-domain layer filtering with detail off gave 1.010/0.905/0.820, 1.123/1.101/1.090, 1.074/1.161/1.231, 0.994/1.022/1.113. This did not close the mismatch; it was reverted (`work/t-103/provenance.md`).
- **Checks:** `pnpm --filter @botzin/game test` PASS (166 tests); `pnpm --filter @botzin/game test:e2e` PASS (`work/t-103/attempt2-e2e.log`). The completion chain passed (`work/t-103/attempt2-{lint,format,typecheck-all,test}.log`).

### Attempt 3 — 2026-10-31

- **Tried:** static only, no original launch. Disassembled the blender end to end (`bin:0x602860` dispatcher, `bin:0x603190` blend, `bin:0x603b2b` lumel step, `bin:0x603e02` 1x1 variant, constants `bin:0x904c04-0x904c84`) and wrote `work/t-103/ref_base.py`, a bit-level reference of the level-0 chunk texel (grid flags, alpha deltas, PMULHW blend, lumel lanes, RGBA5551 pack) from the real `.ter`, material PNGs and the live-verified lumel dump `work/t-093/original-terrain.rgb5551`. `work/t-103/ref_points.py` ray-casts the 9x9 windows from the run-4 camera: the reference is 0.97-1.03 of the original detail-off frame at all four points (no flip), 0.85-1.34 with the material image flipped. `work/t-103/port_model.py` reproduces the old port capture only with the layer flip plus a half-square shift (x/capture 0.94-1.02), so those are the two causes.
- **Terms settled:** (a) the port tiled the layers from the mesh UV, which sits on texel centres, i.e. half a square off (`bin:0x602a46`: the source square is `(x & 7)` squares in, texel 0 at the square corner); (b) the KTX2 layers were sampled v-flipped, but compressed three.js textures have row 0 at v=0 and the blender copies rows in order (`bin:0x602b24` call chain, `blender.cc:addSourceTexture`); (c) the original writes RGBA5551: texel byte `4 * floor(t * lane / 65536)` then `c5 = byte >> 3` (`bin:0x603cbd-0x603d1a`, constants `bin:0x904c64-0x904c7c`), a mean loss of about 2 bytes before and 3.5 after; the port takes the mean of the floor, `c5 - 1/2`, smooth because the framebuffer interpolates the texels. GL base draw is `GL_REPLACE` (attempt 2), so no RGB scale applies; framebuffer colour space needs no term: the encoded 8-bit reference already matches. The base blend is `2 * sum(floor(t * a / 512))` (`bin:0x603190`), alpha ignored for squares with one flagged material (`bin:0x602aa4` jump table).
- **Change:** `scene-lighting.ts` (layer UV, flip, 5-bit mean quantisation `terrainBaseChannel`, pure test) and `packages/terrain-view/src/terrain-material.ts` (same layer mapping for the shadows-on material). No constant is fitted.
- **Oracle:** ratios from my captures (`work/t-103/a3-v1-off.png`, `a3-v1-on.png`, `ratios-a3.txt`; run-4 read camera): detail-off 1.012/1.012/1.012, 1.051/1.033/1.036, 1.002/1.041/1.086, 1.006/0.996/1.045; detail-on 1.021/1.027/1.005, 1.070/1.049/1.040, 0.979/1.015/1.058, 1.008/1.005/1.044; quotient guard 1.009/1.015/0.993, 1.018/1.016/1.004, 0.977/0.975/0.974, 1.003/1.010/0.999. All within +-10%. **Item (3), the independent comparison, is still to be done by an agent that did not write the change**; items 1, 2, 2b, 5, 6 pass on my measurements.
- **Checks:** `pnpm --filter @botzin/game test` PASS (167 tests); `test:e2e` PASS (`work/t-103/attempt3-e2e.log`, 94 ok, 0 failed); `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` PASS (`work/t-103/a3-*.log`).

## Independent comparison (2026-10-31, re-architect; wrote none of the change)

**Verdict: PASS.** Items (1), (2), (2b), (3), (5) and (6) hold, and item (4) holds on the unit run plus the attempt-3 e2e log. The task can close.

- **Captures (own):** I captured the current tree from two scratch copies of `apps/game`. One copy was unchanged (detail on). In the other, `terrainDetailFactor(detail)` was replaced by `undefined` (detail off). Both ran on their own dev servers (ports 4471/4472) with an agent-browser session at 1024×768 and `?match&debug&clock=manual&script=fire&camera=-150.9303,-275.8508,80.6000;-150.9303,-274.8508,80.6000;90h`. The repo's `scene-lighting.ts` was never edited, so there was nothing to revert. The copies were deleted afterwards, the browser and servers were closed, and the copied `src/` was diffed identical to `apps/game/src` before the bypass. Script, frames and crops are in `work/t103rev-scripts/` (`capture.ts`, `measure.py`, `rev-{off,on}.png`, `zoom.png`). Both frames are byte-identical to the worker's `work/t-103/a3-v1-{off,on}.png` (`cmp`), so the port render is deterministic and the worker's captures are the current code.
- **Ratios** (port/original per R/G/B, against `work/t-102/run4-0-0.png` off and `run4-0-1.png` on; quotient = (port on/off)/(original on/off)):

  | Point     | 9×9 off           | 9×9 on            | 9×9 quotient      | 15×15 off         | 15×15 on               | 15×15 quotient    |
  | --------- | ----------------- | ----------------- | ----------------- | ----------------- | ---------------------- | ----------------- |
  | (130,450) | 1.012/1.012/1.012 | 1.021/1.027/1.005 | 1.009/1.015/0.993 | 1.005/1.011/1.005 | 1.037/1.049/1.036      | 1.031/1.038/1.030 |
  | (230,500) | 1.051/1.033/1.036 | 1.070/1.049/1.040 | 1.018/1.016/1.004 | 1.050/1.032/1.035 | 1.030/1.011/1.002      | 0.981/0.980/0.968 |
  | (425,530) | 1.002/1.041/1.086 | 0.979/1.015/1.058 | 0.977/0.975/0.974 | 1.003/1.043/1.089 | 1.013/1.051/**1.1001** | 1.010/1.008/1.010 |
  | (850,490) | 1.006/0.996/1.045 | 1.008/1.005/1.044 | 1.003/1.010/0.999 | 1.009/0.997/1.037 | 1.002/0.994/1.030      | 0.994/0.998/0.994 |

  The oracle windows are the 9×9 windows of `ratios-run4.txt`. All 9×9 values are within ±10%: the worst are off 1.086 and on 1.070, and the quotient is within 2.6%. The 15×15 cross-check passes everywhere except blue on/on at (425,530), which is 1.1001, 0.0001 over the limit. I read that as noise at the edge: the original's run-4 pair has a camera that drifts a few hundredths of a unit, unsynchronised frames and a moving red light (`work/t-102/provenance.md`). It is not a fail of the defined check.

- **Windows:** in `zoom.png` (80×80 crops, 9×9 and 15×15 outlined) every window is plain slope in all four frames. None contains the bot, the red glow (in the original-on frame it starts right of x≈570), foliage, the bone horn or HUD.
- **Code evidence checked** (`work/t-102/disasm-text.txt` of `work/unpacked/botzin.patch.exe`, plus `objdump -s` of GLP1):
  - `bin:0x602a06`: `movzx edx,[ecx+edx*8+6]` reads the square's material flag word.
  - `bin:0x602a46`: `and eax,7; shl eax,cl (cl=2·log2)` gives a source offset of `(x&7)` whole squares. Texel 0 sits at the square corner, which supports the half-square UV shift.
  - `bin:0x602aa4`: a jump table on the flagged-material count. The one-material case (`0x602ab7`) takes the source pointer with no blend.
  - `bin:0x603190`: the PMULHW per-lane alpha blend (`0x60344a…0x6034c9`).
  - `bin:0x603b2b` → `0x603cbd-0x603d1a`: `pmulhw` by the lumel lane, `packuswb`, `paddw`+`paddusb` (×4, saturating), then pack by mask/`pmaddwd` with `0x904c6c` = `00f8` words, `0x904c64` = `2000,0008`, `0x904c74` = `f800`, `psrld 6`, `pslld 1`, `por 0x904c7c` = alpha bit 1. That is RGBA5551 with `c5 = byte >> 3`.
  - The v-flip removal rests on row order (`bin:0x602b24` chain). `ref_points.py` re-run by me gives 0.97-1.03 unflipped and 0.85-1.34 flipped against the original-off frame, so the flip direction is decided by the original's frame through a code-derived reference. No fitted constant: `TERRAIN_LUMEL_SCALE`, `255/8`, `0.5` and `31` all follow from the pack above.
- **Approximations (worker-flagged, accepted, not oracle failures):**
  1. The 5-bit step is modelled as the mean of the floor (`−0.5` then `/31`, smooth), not the per-texel floor. It is unbiased on average, but per-texel banding is not reproduced.
  2. The shadows-on material (`packages/terrain-view/src/terrain-material.ts:54-83`) gets the layer UV and flip fix but not the 5-bit step, so turning shadows on (ADR 0015) will shift the terrain slightly (about +2 bytes per channel). This should be a follow-up task, not a blocker here.
- **Item (4):** `pnpm --filter @botzin/game test` re-run by me: 167 pass, 0 fail. I did not re-run e2e; `work/t-103/attempt3-e2e.log` is all ok.
- **T-099:** its blocked review and T-102 note say it moves to `done/` once T-103 passes, so T-099 can now move to `docs/tasks/done/`. Its distant patch already passed (attempt 2).

## Closed (2026-10-31, orchestrator)

PASS by independent comparison (T-103 review): base, detail-on and on/off quotient within ±10% at all four points
(9×9), every cited term confirmed in the disassembly, game tests 167 pass. T-099 closes with it (its item 3 was the
absolute check T-103 settled). Follow-up for the shadows-on terrain material's 5-bit step: T-104 (parked, shadows are
post-MVP).
