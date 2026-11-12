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

- [ ] Filter draw(s) cited from the binary
- [ ] Port follows the original; values cited
- [ ] Pixel unit test
- [ ] `ruins-near` cells below the waterline pass; waterline explained or recorded
- [ ] Classic 10/10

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
