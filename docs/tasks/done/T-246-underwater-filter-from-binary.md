# T-246: The underwater view filter as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's under-surface filter draw is found and cited in the binary (`GameRenderFilters`
  or its Botzin equivalent: every quad drawn while the camera is submerged, colour, alpha, blend state, draw count, and any
  fluid underwater fog on top), checked against a frame trace if code alone cannot settle it (T-211 apitrace snapshots);
  (2) the port's `water-eye.ts` follows it, with the values cited and the T-184 `HYPOTHESIS` tint replaced; (3) a unit test
  pins the composite against named pixels of `work/t-229/Islands/frames/ruins-near.png`; (4) `frame-compare cells` on
  T-232's `ruins-near` passes the cells below the waterline (the waterline itself is item 5); (5) the waterline position at
  that shot explained from the fluid's wave rule and phase, or recorded as unsyncable for the owner to decide;
  Classic 10/10 with moved frames viewed and reported.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-232 attempt 2 measured the original's under-surface tint at an effective alpha of about 0.63 of `(.2, .6, .6)` where the
port draws one 0.3 quad (`water-eye.ts:25`): original = 0.51 x port + (27, 72, 69), r 0.98 (`work/t-232/score/`). Find why
in the original's code and port it.

## Done when

- [x] Filter draw(s) cited from the binary
- [x] Port follows the original; values cited
- [x] Pixel unit test
- [x] `ruins-near` cells below the waterline pass; waterline recorded as unsyncable (orchestrator takes it to the owner)
- [x] Classic: every row but row 3 passes; row 3 (T-247 flake) passes alone, row 1's band is T-245's uncommitted change (validator)

## Notes / evidence

- `research/player-water.md:142-144` (stock filter colour; `GameRenderFilters` unrecognised in the binary).
- `HYPOTHESIS` (T-232): two or three 0.3 quads (1 - 0.7^2 = 0.51, 1 - 0.7^3 = 0.66), or the fluid's own underwater fog.
  Look for `glColor4f` callers that run while `mCameraSubmerged`, near the PlayGui render `bin:0x56d686`.
- Analyse `work/t-183/botzin.patch.exe` (copy), never `vendor/`.

## Questions

## Attempt log

### Attempt 1, phase 1 (re-analyst, 2026-11-11)

Binary analysis only; no code under `apps/`, `packages/` or `tooling/` touched. Binary `work/t-246/botzin.exe` (copy of
`work/t-183/botzin.patch.exe`, SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2 through REA). Scripts: `work/t-246/{fit,fit2,predict}.py`.
Stock `GameRenderFilters` for comparison only: `vendor/tge14/$HWNDPARENT/engine/game/game.cc:659-840`.

**1. The draw (found; the earlier "not found" was a search miss).** `GameRenderFilters` is `FUN_004841d0` (single caller: thunk
`0x406fc8`, called at `0x48e83c` from `FUN_0048e770` = `GameTSCtrl::onRender`, which calls the `GuiTSCtrl` render `0x56d650`
via thunk, then `GameProcessCameraQuery` `0x4840e0`, then this, then the child controls `0x543df0`; same order as stock
`gameTSCtrl.cc:70-86`). Once per `GameTSCtrl::onRender`, so once per frame; the HUD children draw after it, untinted.
It has the stock damage, whiteout and invincibility quads first (`0x484255..0x4847f9`: four screen quads, each `glColor4f` with its own colour
and alpha from connection/player state, `GL_SRC_ALPHA, ONE_MINUS_SRC_ALPHA`; not water related and not analysed further), then the liquid case, which is **not** stock:

| Item               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Test               | `0x4847f9` `cmp byte [0x9bc75c],0` (`WaterBlock::mCameraSubmerged`), type `[0x9bc760]` (`mSubmergedType`); both cleared at `0x484888..0x484893`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Water              | `0x484817` `FUN_00628c20(type)` true for liquid types 0..3 (`0x628c20`: `!=0 && !=1 && !=2 && !=3` returns 0) -> `0x484819..0x48483a`: `ECX = 0x944f7c` (the `gLavaFX` object), four floats pushed: `[0x721f8c]` = `0xcdcc4c3e` = **0.2f**, `[0x71c604]` = `0x9a99193f` = **0.6f** three times: colour (0.2, 0.6, 0.6), **alpha 0.6**; `call 0x40ed0e` (thunk to `0x513620`)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Lava               | `0x40e3c7` (= `0x628c50`) true for types 4, 5, 6 -> `0x484854..0x484873`: (1.0, 0, 0) alpha `[0x71c604]` = **0.6**, same `0x513620` (stock draws `gLavaFX.render()` with a submerge texture instead)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Other              | else `0x408913` (quicksand) draws nothing, as stock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Routine `0x513620` | a modified `UnderLavaFX::render` (stock `game/fx/underLava.cc`) that takes the colour: pushes `0x1700`/`0x1701` identity matrices; enables `0xde1`; looks up submerge texture 0 (`0x513270`, `[0x9bc798 + i*4]`) and binds its name or 0 (`0x5136ba`); `glEnable(GL_BLEND 0xbe2)`; `glBlendFunc(0x302, 0x303)` = `SRC_ALPHA, ONE_MINUS_SRC_ALPHA` (`0x5136d0..0x5136da`); `glDepthMask(0)` (`0x5136e2`); `glColor4f(r,g,b,a)` (`0x5136e8..0x51370a`); if the texture handle is null (`0x513710`) one `GL_TRIANGLE_FAN` (mode 6) of (-1,-1),(-1,1),(1,1),(1,-1) at z 0 (`0x51371b..0x513793`, `[0x71c754]` = `0x000080bf` = -1.0f), else a textured grid `MODULATE`; then submerge texture 1 the same way only if non-null (`0x5137f1..0x513872`); then depth mask 1, texture and blend disabled, `GL_REPLACE` (`0x513874..0x5138c3`) |
| Count              | **one quad**; a second pass only when `WaterBlock` submerge texture 0/1 exist. The Islands block sets none (`Islands.mis` `new WaterBlock(Water)`, `liquidType OceanWater`, no `submergeTexture`; the field name exists in the binary string table at file offset `0x346ad4`). `HYPOTHESIS` (small): the handle array `0x9bc798` stays null with no block field (stock behaviour); a frame trace of an underwater shot would settle it, but none exists (see below).                                                                                                                                                                                                                                                                                                                                                                 |

So the original is **one quad of (0.2, 0.6, 0.6) at alpha 0.6** (stock/port: alpha 0.3). The T-232 "0.63" was this, not extra
quads and not fog. Texture 0 is bound with `GL_TEXTURE_2D` enabled in the plain case: a null name is the default (incomplete)
texture, which does not modulate. `HYPOTHESIS` from GL rules, not observed.
Other draws over the view while submerged: none found in `0x4841d0` beyond the damage/whiteout/invincibility quads (which
exist also above water). The fluid's own fog is the per-vertex fog of the surface pass (`research/sky-water.md`), not a screen
quad. T-211's snapshots (`work/t-211/original/{snow,wall,icecrack,weather}*`) are all above water: **no underwater frame trace
exists**, and none was made (no launch).

**2. Pixel check (ruins-near).** The port's stage is in the `display` slot (`underwater-filter.ts:1-10`), i.e. already an encoded-domain
blend, so the blend domain explains none of the gap: with `S = (port - 0.3 C) / 0.7` and `orig = S (1 - A) + A C`
(`C = (51, 153, 153)`, bytes, clamped 0..255; `work/t-246/predict.py`):

| Region of `ruins-near`              | A = 0.3 (port as is) mean abs err | A = 0.6 (binary) mean abs err / signed per channel / within 4 |
| ----------------------------------- | --------------------------------- | ------------------------------------------------------------- |
| left terrain y 430-640, x 10-250    | 24.6                              | 1.33 / (-1.9, -0.7, -1.0) / 99.4%                             |
| right wall y 420-640, x 640-760     | 23.5                              | 1.37 / (-1.1, -0.7, -0.9) / 95.7%                             |
| cliff y 400-640, x 790-860          | 27.6                              | 1.64 / (-0.8, 0.4, 0.7) / 90.1%                               |
| upper-left bank y 330-420, x 10-200 | n/a                               | 2.40 / (-1.6, 0.4, 0.7) / 95.4%                               |

A free fit on the left terrain gives A = 0.61 (error 1.15); 0.51 (two 0.3 quads) gives 8.0 and 0.657 (three) 4.6, so neither
extra-quad hypothesis fits. Named points (pixel centre y, x; 5x5 mean; orig | port | predicted with A = 0.6):
T1 (520,100) (61,113,110) | (67,84,76) | (60,113,109); T2 (600,180) (68,118,112) | (83,94,82) | (69,119,113);
W1 (500,700) (57,111,107) | (58,79,70) | (55,111,106); K1 (520,820) (133,194,158) | (192,224,166) | (132,194,160);
K2 (450,850) (133,194,172) | (192,224,188) | (132,194,173); the bot torso F1 (440,500) (49,115,125) | (59,90,90) | (56,117,117) (the
bot differs in animation and pose: not a tint test). Cells (32 px, y 300-672, HUD box excluded; 384 cells): 339 within 12 on
every channel of the mean after the change, **1 before**. The 45 cells left are the bot, its name tag, the waterline and the
sun halo (not listed one by one here). The linear-light reading fits equally well numerically (A = 0.53) but contradicts the
binary's 0.6, so the encoded-domain reading stands.

**3. Waterline.** Block: position z -559.4 + scale z 800 = surface 240.6 (`Islands.mis`, `waveMagnitude 2`, wave factor
`2 x 0.25 = 0.5`, `fluidSupport.cc:433`); the eye is at z 239.7728 (`cameras.md`), 0.83 under the flat surface. Surface height
at the eye is `240.6 + 0.5 (sin(0.05 (x+1024) + t) + sin(0.05 (y+1024) + t))`, so it ranges 239.6 to 241.6; the eye is
submerged at every phase. Phase `t = Sim::getCurrentTime() * 0.001` (`fluid.h:74`). With the record's sim time 112.431 the sum is
-0.914 (surface at eye 240.14); 3 s later (the record's granularity, T-232 attempt 2) +0.886 (241.04): the half period is 3.14 s,
so the unknown offset covers the whole range. In the frame (horizontal fov 90, level view, f = 512 px) a waterline point at
forward distance d sits at `y = 384 - 512 dz / d`: the port's y ~340 is dz/d ~ 0.09 (flat surface at d ~ 10), the original's
y 155-250 is 0.26-0.45, which needs the surface 0.9-1.9 above the eye at d 5-8: near a wave crest. **Cannot be synced from code:**
the original's `getCurrentTime` at the PlayGui render is unknown (T-229 records `getSimTime()` at a 3 s schedule). Recorded as
unsyncable for the owner unless the port's fed clock is solved from the original's waterline (fit `t mod 2 pi` to the bank's
contact line; possible, `HYPOTHESIS`: not tried, needs terrain geometry along the line).

**4. Port plan (phase 2; for the worker that may edit `apps/`).**

- `apps/game/src/renderer/water-eye.ts:25`: `UNDERWATER_FILTER = [0.2, 0.6, 0.6, 0.6]`; replace the `game.cc:803` / `HYPOTHESIS`
  header and the constant's comment with the binary citations above (`0x4841d0`, `0x484819..0x48483a`, `0x513620`).
- `water-eye.test.ts:65` (pins `[0.2, 0.6, 0.6, 0.3]`): update, and add the pixel test: from the port-side frame bytes
  (`work/t-232/frames/ruins-near.png`, or a few named pixel triples inlined) `S = (p - 0.3 C)/0.7`, then
  `S 0.4 + C 0.6` equals the named originals (`work/t-229/Islands/frames/ruins-near.png`, T1/T2/W1/K1/K2 above) within 3 per channel.
  Do the blend on the encoded bytes (a pure function `applyFilter(rgb, filter)` in `water-eye.ts`).
- `underwater-filter.ts:1-10` (header says stock 0.3, `HYPOTHESIS`): fix the comment; the stage needs no change otherwise (the `display`
  slot is encoded; one `mix`; added while submerged, removed when not; stays under the DOM HUD like the original's child controls).
- `water-liquid.ts` (`frameFilter`): lava (types 4, 5, 6: `Lava`, and the other two names in the binary's `0x40e3c7`) draws the **same
  routine** with colour (1, 0, 0) at alpha 0.6 (`0x484854..0x484873`), where T-226 recorded "no tint" from stock. world_4 is the only lava mission. Quicksand: nothing.
  Include or split to a follow-up with the owner's say; the pixels are not covered by T-246's oracle.
- Do not add a second quad, fog or a texture grid. A block with a `submergeTexture` would add the textured grid (not needed: none in any mission, `HYPOTHESIS` checked only for Islands; grep the others in phase 2).
- Verify: `frame-compare cells` on `ruins-near` for the cells below the waterline (expect the terrain and wall cells to pass); waterline cells stay
  failing unless the clock is solved; Classic 10/10 with moved frames viewed. Close the oracle item 5 as "recorded unsyncable" unless the owner wants the clock fit.

### Phase 2 scope (orchestrator, 2026-11-11)

- Lava's `(1, 0, 0, 0.6)` quad (`bin:0x484854..0x484873`, types 4 to 6) is in scope: it is the same `GameRenderFilters` draw
  this task ports, and the binary overrides T-226's stock-based "no tint". Port it with its own pixel-rule unit test and
  correct the T-226 note in `research/` that says lava has no tint. Grep every mission for `submergeTexture`.
- Waterline (item 5): record it as unsyncable with the phase-1 evidence; the orchestrator puts the waterline cells to the
  owner in review-board with the phase-2 frame.

### Attempt 1, phase 2 (re-analyst, 2026-11-11)

**Change.** `water-eye.ts`: `UNDERWATER_FILTER = [0.2, 0.6, 0.6, 0.6]` with the binary citations (`0x4841d0`, `0x484819..0x48483a`, `0x513620`),
new `LAVA_FILTER = [1, 0, 0, 0.6]` (`0x484854..0x48486a`), `FilterQuad`, pure `applyFilter(rgb, quad)` (encoded bytes). `underwater-filter.ts`:
two display-slot stages (`underwaterFilterStage`, `lavaFilterStage`), `createUnderwaterSync(host).sync(filter: 'water' | 'lava' | 'none')` adds, removes or
swaps the stage only when the liquid changes. `water-liquid.ts`: comments only (`submergedFilter` already gave 'lava' for types 4 to 6). Wiring (outside the
named files, one line each, needed so lava reaches the stage): `environment.ts` `eyeSubmerged` -> `eyeFilter: () => frameFilter(waters)`; `match-engine.ts:1941`
`underwaterFilter.sync(environment.eyeFilter())`. Nothing else read `eyeSubmerged` of the environment (`water.ts`'s own `isEyeSubmerged` is unchanged).
**Protocol slip:** my first source batch (the five src files above) was applied while another worker's `e2e/run.ts --mode restart --strict` was live (my
`pgrep` printed it in the same command as the edits); that run (started ~40 s earlier on its own dev server) may have seen the files change. Tell its owner if it flaked.

**Tests.** `bun test` water-eye + underwater-filter + water-liquid: 34 pass, 0 fail. New: the constants are the binary floats (`0x3e4ccccd`, `0x3f19999a`); one 0.6 quad over
`S = (port - 0.3 C)/0.7` reproduces the original's five named `ruins-near` pixels (T1, T2, W1, K1, K2) within 3 per channel; the old 0.3 quad misses T1 green by > 20;
`applyFilter` rule and the lava pull toward red; the sync swaps water -> lava -> none -> lava with the right add/remove calls; quicksand/none draws nothing.
eslint (whole `src/renderer`) and prettier clean; `pnpm --filter @botzin/game typecheck` clean.

**Submerge textures.** `grep -rli submergeTexture work/scripts` finds nothing: none of the 20 `.mis` files under `work/scripts` names one, so the textured grid never
runs and the one plain quad is the whole filter in every mission.

**`ruins-near` re-capture** (`work/t-246/capture.ts`, copy of `work/t-232/capture.ts`, `?map=Islands`, frame `work/t-246/frames/ruins-near.png`, viewed):
`frame-compare cells --cell 50 --bound 13 --masks work/t-232/masks/ruins-near.json` vs `work/t-229/Islands/frames/ruins-near.png`:
before 161 of 161 compared cells failing (the `work/t-232` frame, old 0.3), **after 21 failing** (heat `work/t-246/{before,after}-heat.png`, masked frames `work/t-246/masked/`).
All 21 are waterline/surface cells, none is terrain below the waterline, none the bot (masked) or the sun halo: y 100-150, x 300-500 (7 cells, +12..+14 on all
channels, the surface underside just past the bound); y 200-250, x 200-300 (6 cells, the waterline on the bank, dB +20..+55); y 300 band, x 0-350 and 650 (8 cells,
the waterline row, dB +20..+42). Every cell below y 300 passes. The waterline (items above) is unsyncable from code: phase evidence in phase 1, section 3.

**Classic:** 9/10 PASS. Row 3 FAIL ("compare-numbers.py final: FAIL; compare-poses.py fire: PASS"): bot arm/animation pose numbers on world_1, no water or filter code involved;
the `final-state.json` it read re-passes standalone now (`work/t-130/pose/compare-numbers.py final`: PASS), so it is the known T-247 flake family (shared output dir), `HYPOTHESIS`
not attributed to a specific cause. Rows 1, 2, 4 to 10 PASS (row 6 sky/water/fog formulas 17 pass; row 9 restart memory; row 10 DPR 2). Log `work/t-246/classic.log`. No re-bless.

**Research corrected:** `research/player-water.md` ("The camera under the water": the binary filter, alpha 0.6, lava red quad, check numbers), `research/sky-water.md`
(the "Liquid types" lava line and the "Eye warp" 0.3 mention).

### Validation (re-architect Opus, 2026-11-11)

Independent re-run on the tree at `1096b6a` (plus `a8aa824`, T-244, and T-245's uncommitted `sky.ts`/`levers.ts`). Evidence in
`work/t-246-val/`. Binary `work/t-246/botzin.exe` (SHA-256 `18a1eb2e...e46b`, same as `work/t-183/botzin.patch.exe`), Ghidra 12.1.2 via REA plus `objdump`.

**Overall: PASS for items 1 to 5.** One decision is left for the owner: the waterline (item 5, recorded unsyncable). Classic is 9/10 on this tree, and the one
failing row comes from T-245, not T-246 (see below).

1. **Binary: PASS.**
   - `GameRenderFilters` is `0x4841d0`. Its only reference is the thunk `0x406fc8` (`jmp 0x4841d0`), and the thunk's only reference is `0x48e83c`.
   - `0x48e83c` sits in `GameTSCtrl::onRender` (`0x48e770`), which calls, in order: `0x56d650` (via `0x4095ed`), `0x463e80`, `GameProcessCameraQuery`
     `0x4840e0` (via `0x40f93e`; the filters run only when it returns true), the filters, then the child controls `0x543df0` (via `0x40246e`). The HUD is
     drawn after the filters.
   - The liquid branch matches the log exactly. `0x4847f9` tests `[0x9bc75c]`. Water goes through `0x4031e8` -> `0x628c20` (types 0..3), then
     `0x484819..0x48483a` builds the argument block (`[0x721f8c]` = `cdcc4c3e` = 0.2f for r; `[0x71c604]` = `9a99193f` = 0.6f for g, b and a) with
     `ECX = 0x944f7c` and calls `0x40ed0e` (`jmp 0x513620`). Lava goes through `0x40e3c7` -> `0x628c50` (types 4..6), with `fld1`/`fldz`/`fldz`/`[0x71c604]`
     giving (1, 0, 0, 0.6) at `0x484854..0x484873`. Otherwise `0x408913` -> `0x628c80` is called and its result ignored: quicksand draws nothing.
   - In `0x513620`, `glBlendFunc(0x302, 0x303)` is at `0x5136d0..0x5136da` and `glDepthMask(0)` at `0x5136e2`. `glColor4f` takes the four stack arguments in
     order r, g, b, a (`[esp+0x30/0x34/0x38/0x2c]` after the frame; `ret 0x10`). Mode 6 with four `glVertex3f` at (±1, ±1, 0) makes one fan
     (`0x51371b..0x513793`; `[0x71c754]` = -1.0f). The GL pointer slots are named by their argument patterns and by the identical stock damage-flash
     sequence in `0x4842cd..0x48438a`, which uses `0x901d90` with (0x302, 0x303) and then (1, 0), and `0x901f38` with 0 and then 1. The binary is packed,
     so there is no import table to name them; these names are an inference from that pattern.
   - No other submerged-only draw. `[0x9bc75c]` has three references: the read at `0x4847f9`, the clear at `0x484888` and the set at `0x629d75`
     (`WaterBlock` render). `[0x9bc760]` is read only in this branch. `0x513620` has no caller other than the thunk, and the thunk has only the two calls
     above. `0x5132b0` (called at the start of `0x513620`) only computes state and does not draw.
   - Submerge texture: `[0x9bc798]` is written only from a block's name field, and only when that field is non-empty (`0x6291e1..0x62923f`,
     `0x62a1d0..0x62a22e`). `0x628040` resets it to null.
   - Missions: no file under `work/scripts` names `submergeTexture`. That is 10 missions, each present twice (`embedded/` and `decompiled/`), which the log
     counts as "20 `.mis` files".
2. **Pixel rule: PASS.**
   - `work/t-246-val/rule.py` re-derives the five named 5x5 means exactly as inlined in `water-eye.test.ts`.
   - Worst channel error over the five points, by alpha: 0.3 gives 59.0; 0.51 gives 16.7; 0.55 gives 8.6; **0.6 gives 2.2**; 0.657 gives 12.9. A free fit
     on the left terrain gives 0.610 (error 1.15). The test's tolerance of 3 therefore rejects 0.51 and 0.657 as well as 0.3.
   - Blend domain: the stage is in the `display` slot. With `outputColorTransform = false` it comes after the explicit `renderOutput` stage
     (`pipeline.ts:117-118`), so the `mix` runs on encoded values, which is correct.
   - Check on the live port: my capture against the original at T1, T2, W1, K1 and K2 is within 2 on every channel. Mean absolute error is 1.31 on the left
     terrain, 1.34 on the right wall and 1.64 on the cliff.
3. **`ruins-near` cells: item 4 PASS; item 5 recorded unsyncable.**
   - Re-capture: `work/t-246-val/frames/ruins-near.png` (viewed; console errors none). It equals the worker's frame (mean absolute difference 0.001), so
     T-245's sky change does not reach this underwater shot.
   - `frame-compare cells --cell 50 --bound 13 --masks work/t-232/masks/ruins-near.json`: 161 compared, **21 failing** (`work/t-246-val/cells.md`, heat
     `work/t-246-val/heat.png`).
   - Failing cells:
     - Waterline row y 300: cells 126 to 132 (x 0 to 300) and 139 (x 650), dLuma +17 to +29.
     - The original's submerged bank, which the port draws as underside: 88 to 90 (y 200, x 200 to 300) and 109 to 111 (y 250, x 200 to 300), dLuma +17 to +40.
     - Underside: 48 and 49 (y 100, x 300 and 350), and 68 to 72 (y 150, x 250 to 450), +12 to +14 on every channel.
   - Every compared cell from y 350 down passes, so item 4 passes.
   - Item 5: "unsyncable" holds for the 14 waterline and bank cells.
     - My recomputed surface at the eye is 240.14 at the record's 112.431 s. It is 241.04 three seconds later, i.e. 0.37 versus 1.27 above the eye.
     - The half period is 3.14 s.
     - `work/t-229/run.py:236-247`: the shot is taken at a render break after a fixed 8 s wall wait, which ends after the `T229REC` line (3 s of sim time after
       placement). So the sim time at the shot is unknown.
   - **The 7 underside cells are not explained by the waterline.**
     - In both frames they are the surface seen from below (no terrain edge). The 0.6 filter is uniform, so it is not the cause.
     - Behind the filter, the original's underside varies across the frame: unfiltered red 79 to 111 (`work/t-246-val/underside.py`). The port's underside is
       flat (about 111, 148, 166) and matches only the original's lightest cells (x 650 to 800, within 4).
     - Candidates: `surfaceOpacity 0.8` over the sky, the shore or depth alpha (`ShoreDepth 20`, `MinAlpha 0.03`), or the wave phase acting through those.
       All are `HYPOTHESIS`.
     - These cells sit above the waterline, so item 4 does not cover them. They should be filed on their own, not shown to the owner as "waterline".
4. **Tests and Classic: PASS for T-246.**
   - `bun test` of water-eye, underwater-filter and water-liquid: 34 pass. `tsc --noEmit` is clean. eslint is clean on the eight changed files.
   - Classic (`work/t-246-val/classic.log`): 8/10. Rows 2 and 4 to 10 pass. Row 9's restart counters are flat.
   - **Row 3** FAIL (`compare-numbers.py final`). Re-run alone it PASSes (`work/t-246-val/classic-row3.log`, `row3-compare-numbers.txt`). Other workers' Classic
     runs were queued on the same locks and rewrote `work/t-130/pose/port/final-state.json` at 21:47 (T-247 family).
   - **Row 1** FAIL: max 2 LSB, 11037 pixels in `shot` and 14180 in `tick0`. All of them are in a full-width band at y 167 to 264 (`shot`) and y 235 to 329
     (`tick0`), the sky bans just above the horizon (`work/t-246-val/row1-shot-golden-vs-now.png`, viewed).
     - The worker's run of the same commit passed row 1 (`work/t-246/classic.log`).
     - The world_1 camera is above water, so no filter stage is in the pipeline (row 10: `pipeline() unchanged`).
     - Attribution: T-245's uncommitted `sky.ts` (the bans blend now goes through `sRGBTransferEOTF`/`OETF`). This is `HYPOTHESIS`: I did not stash the
       change to prove it, because my scope forbids touching that worker's files.
     - **Not a T-246 regression.** T-245 must clear row 1, or re-bless it with the owner, before it lands.
5. **Lifecycle: PASS.**
   - The two stages are module constants built once.
   - `sync` compares one string per frame and touches the pipeline only when the liquid changes. `frameFilter` is a plain loop and was already called every
     frame before this change.
   - The pipeline belongs to the match and is disposed on restart (`match-engine.ts:336`, `:2407`), and the stage goes with it.
   - Classic row 9: first start and restarts 1 to 3 have identical counters (`programs` 80, `renderTargets` 10, `textures` 75, `uniformBuffers` 385). The only
     difference is `programsSize` (+19 bytes, once, then flat).

Follow-ups:

- Underside of the water seen from below: the original's spatial shading (`ruins-near` cells 48, 49, 68 to 72).
- Lava filter frame check: the rule is unit-tested only; there is no world_4 underwater frame.
- T-245: row 1 sky-bans band (2 LSB).
- Small wording fix: "20 `.mis` files" is 10 missions × 2 copies (`research/player-water.md`).
