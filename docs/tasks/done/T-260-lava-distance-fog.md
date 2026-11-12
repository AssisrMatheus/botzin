# T-260: Distant lava fogs as the original's does

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the original's fog of a lava (or any liquid) surface with distance is cited from the binary (the
  fluid render path's fog: per-vertex haze, the fog colour, any liquid-type exception) and ported with a unit test of
  named inputs, and world_4 `crater-rim` and `bridges-lava` far-lava cells pass the cell rule (`work/t-234/` masks and
  capture); Islands, world_5 and iceland water frames do not get worse; Classic stays 10/10.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-234 attempt 1 (2026-11-12): the port draws the distant `Magma_1` surface exactly at the fog colour `(166,86,0)`; the
original shows `(254,120,29)` (`bridges-lava`) and `(254,167,80)` (`crater-rim`). `HYPOTHESIS`: the original does not fog
lava to the fog colour (or fogs it differently from water). Roughly 100 failing cells.

## Done when

- [x] Cited rule from the binary (attempt 1: lava is fogged exactly as water; no liquid-type branch)
- [x] Port and test (no render change is needed; `water-lava-fog.test.ts` pins the rule with named inputs)
- [x] world_4 far-lava cells pass; other water frames not worse; Classic 10/10 — closed as refuted (validator 2026-11-12): the cells are not this task's cause; they move to T-261

## Notes / evidence

- `work/t-234/`, originals `work/t-229/world_4/frames/`; T-226 (liquid looks), T-204/T-244 (fog volumes and consumers).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): hypothesis refuted; no lava fog defect; cells unchanged (FAIL of the cell clause, for a reason outside the water code)

- **Cited rule (binary `work/t-183/botzin.patch.exe`, sha256 `18a1eb2e...`).** `fluid::Render` `bin:0x607e20` has two paths: the depth-map path (`this+0xcc != 0` and multitexture) and the single-texture path `bin:0x608ee7..0x6092a0`, which Magma_1 and Magma_2 take (`UseDepthMask 0`, `world_4.mis:520`, `:552`). The single-texture path ends with the same fog phase as stock `fluidRender.cc:760-780`: `glDisable(GL_TEXTURE_2D)`, `glBlendFunc(0x302, 0x303)`, `glColorPointer(4, GL_FLOAT, 0x5c, vertices + 0x34)` (the vertex fog colour and alpha), `glDrawElements` guarded by `*(this+0x238)` (`m_ShowFog`). `fluid::fluid` `bin:0x6097c0` sets `m_ShowBaseA` `+0x228`, `m_ShowBaseB` `+0x22c`, `m_ShowLightMap` `+0x230`, `m_ShowEnvMap` `+0x234`, `m_ShowFog` `+0x238` to 1 (`MOV EBX,1` `0x609822`; `MOV [ESI+0x238],EBX` `0x6098c7`), as stock `fluidSupport.cc:49`. Nothing branches on `liquidType` in `fluid::Render`; `m_Opacity` (`+0xb8`) is the clamped `surfaceOpacity` = 1 on the single-texture path, so the lava texture is drawn opaque (twice, the second rotated 30 degrees, `bin:0x608f75..0x609090`) and the fog phase then blends `fogColor` at alpha `getHazeAndFog` per vertex, exactly as water (stock `fluidQuadTree.cc:897-900`; `WaterBlock::renderObject` passes the scene's `getFogColor()`, `waterBlock.cc:640`). No second pass, no lava exception, no per-liquid brightness. The port's pass 6 (`water.ts`, `world-fog-water.ts`) already does this for both paths.
- **Why the hypothesis fails (pixels).** Camera matrices from `cameras.md` (camera forward = matrix column 1, level, up = z; 1024x768, 90 degrees, centre (512, 384)); `work/t-260/lavaray.py` casts each pixel's ray against the two lava planes (Magma_1 z 192, x/y -512..1536; Magma_2 z 261.504, x 0..128, y -288..-160).
  - `bridges-lava`: eye z 219.48 looks along -y, and Magma_1 ends at y = -512, 197 ahead. **No pixel's ray hits Magma_1 beyond 280 units** (0 pixels at 300-500, 0 beyond 500). The named pixels of the diagnosis, rows y 340-380, x 800-1000, are above the horizon (row 384), so no ray from the eye can reach a plane 27 below it: they are far terrain or sky, never lava. Original there is `(254,118,27)`, `(254,112,22)`, `(250,102,16)`; port `(166,86,0)` = the sky `fogColor` `.65 .337 0` x 255 rounded up (`mRealFogColor`).
  - `crater-rim`: the Magma_1 plane is hit beyond 500 by 44257 unmasked pixels below the horizon (port mean `(164,91,9)`, original `(231,155,73)`), and Magma_2 (the crater, 0-150 away, haze 0 because it is inside the fog distance) matches within 10: port mean `(155,119,79)` against original `(148,112,74)` (mean absolute difference 10.4). The lava the port draws and the original draws agree where the lava is close.
  - Decomposition of the flat `(166,86,0)` pixels (`work/t-260/classify.py`): crater-rim 100462 pixels, bridges-lava 17946. In 99.8 % (crater-rim, 100233) and 99.9 % (bridges-lava, 17925) the original is >= the port in all three channels, with a mean `(218,133,47)` and `(238,112,22)` and a standard deviation of 40 to 44 (not flat): the original shows the fog colour plus a varying brighter layer, never a darker lava. A texel x opacity x haze blend of lava can only give a colour between the lava texel and the fog colour, and the original is above the fog colour in R by 50 to 90, so it is not the lava; haze at those pixels is 1 (past the visible distance, `bin:0x5df920` returns 1 before the volumes), so a lava pixel there would be exactly `(166,86,0)`.
  - The failing cells by what the ray sees (before = after, the port frames are unchanged): `crater-rim` 61 cells = 26 sky above the horizon, 18 flat fog colour below it, 7 other, 10 near the bottom where the lava plane is in front of terrain; `bridges-lava` 58 cells = 23 sky above the horizon, 4 flat fog above it, 12 other below, 19 at the foreground (the port's bright plume of the T-234 diagnosis B). The whole sky above the horizon is also darker in the port by 40 in R at cells 34-58 (`(500,60)`: original `(254,125,16)`, port `(115,66,26)`), far from any water.
  - Visual cross-check: `work/t-260/crop-bl.png` (original above, port below) shows the original's distant terrain and the ironbridge pillar tinted red-pink with a soft orange haze, the crater-rim original shows the volcano's cone-shaped plume across the left half; the port has neither. `HYPOTHESIS` (not isolated): additive `MagmaSmoke` and `volcano_smoke` emitter light adds the brightness over a fog-coloured base; this is T-261's scope (and the unexplained sky brightness may be the same layer or the cloud layer of `sky_redsky`, `HYPOTHESIS`).
- **Port volume haze on the lava (not wrong, worth knowing).** `bridges-lava`: the eye is 22.48 above volume 1's top (197) and 27.48 above the lava, so the ray crosses 5 of the volume's 7: haze = ramp + `D * 5 / 27.4824 / 20` = 0.0091 D, fully fogged from about 110 units (`water-lava-fog.test.ts`). `HYPOTHESIS`: the original's lava within 110-280 units is therefore also nearly the fog colour; no pixel of the two frames shows that lava unoccluded, so this stays untested.
- **Change.** No renderer change. Added `apps/game/src/renderer/water-lava-fog.test.ts` (4 tests: Magma_1's look from the mission data; the haze of lava vertices at named distances against the hand-worked band arithmetic; fully fogged lava equals `(166,86,0)`; the two instruction patterns of `fluid::fluid` read from the executable when present). `bun test` of the file: 4 pass. Prettier, eslint, tsc clean on it. Work files: `work/t-260/` (`capture.ts` = T-234's with a `LEVERS` hook, `lavaray.py`, `classify.py`, `crop-bl.png`, `nowater/` one capture with a lever id that did not match: the water "draw water" control is an Inspector parameter, not a registry lever, so that capture is identical to T-234's and proves nothing).
- **Scores.** Cell rule (50 px, bound 13, `work/t-234/masks`): crater-rim 61 failing, bridges-lava 58 failing before and after (no render change, frames not re-captured). Islands, world_5 water frames and Classic 10/10: not re-run, nothing they draw changed; this attempt moved no render file.
- **Verdict.** The cell clause of the oracle does not pass, and cannot by a lava-fog change: the cells it names do not show lava. Proposed follow-ups: (1) T-261 takes the additive emitter glow and the volcano plume as its cause for the flat-fog and sky cells (add this attempt's table to its notes); (2) a new task for the sky darkness at the top of both frames if T-261 does not close it (`sky_redsky.dml` cloud layers, sun flare; the port sky is 40 R darker where nothing else is drawn). Task stays open for the validator to decide whether to close it as "refuted, rule cited and tested" or leave it for the cells after T-261.

### Validation (re-architect Opus, 2026-11-12)

**Verdict: close as refuted (rule cited, pinned); the cell clause moves to T-261.**

- Citations re-read with `objdump` on `work/t-183/botzin.patch.exe` (sha256 `18a1eb2e...`, equal to `work/bin/`): `fluid::fluid`
  writes 1 to `+0x228..+0x238` (`MOV EBX,1` `0x609822`, `MOV [ESI+0x238],EBX` `0x6098c7`); the single-texture path of
  `fluid::Render` ends with `glBlendFunc(0x302, 0x303)` `0x6091eb`, `glColorPointer(4, GL_FLOAT, 0x5c, verts+0x34)` `0x609206..0x609218`,
  and `glDrawElements` guarded by `cmp [esi+0x238],0` `0x609229`. No liquid-type read in `0x608ee7..0x6092a0`. Confirmed.
- `bun test src/renderer/water-lava-fog.test.ts`: 4 pass (with `world4-sky-texel.test.ts`, 20 pass). The test exercises port code
  (`hazeAndFog`, `fogFactorOf`, `lookOf`) and reads the instruction bytes behind `describe.skipIf`.
- The ray argument (no `bridges-lava` pixel meets Magma_1 beyond 280; the named pixels are above the horizon) makes the cell
  clause unreachable by a lava change. T-261 already owns those cells (its attempt 2 moved `crater-rim` 61 -> 53, flat-fog 18 -> 0).
- Close with the cell box unticked and a pointer to T-261; reopening needs a far-lava cell that fails after T-261 lands.
- Re-run log: `work/t-230-255-val/fluid-single.asm`.

### Closed as refuted (orchestrator, 2026-11-12)

The Opus validator confirmed the cited rule and the pinning test; the failing cells are not caused by what this task
named and belong to T-261 (world_4 emitter light). Closed as refuted, not as a pass of the cell rule.
