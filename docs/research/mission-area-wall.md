# The mission-area wall: distance falloff and blend (T-207)

> **Status:** Built (attempt 2). Code: `apps/game/src/renderer/mission-area-wall.ts`; levers
> `apps/game/src/renderer/mission-area-wall-params.ts`.

The original draws `MissionArea.Texture` (`wire.png`) as four vertical quads on the edge of the area's rectangle. The renderer is
`bin:0x497cc0` (called from the world-render hook `bin:0x48320b`; field offsets and the quad layout are in
[`scene-objects.md`](scene-objects.md#missionarea-wall-t-207-investigation)). This page answers one owner question (2026-11-11): how the
wall's opacity and colour depend on the distance, and why the port's wall looked muted up close.

## The distance rule (code, then capture)

`bin:0x497cc0`, per side, in draw order y-min, y-max, x-min, x-max (`objdump -d -M intel` on `work/unpacked/botzin.patch.exe`):

| Address                          | Instruction                                                                                                     | Meaning                                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `0x497deb..0x497dfd`             | `fld [esp+0x28]; fsub [esp+0x18]; fstp; fld; fabs`                                                              | `d = abs(cam - edge)` along the side's own axis                                                                                        |
| `0x497e09..0x497e13`             | `fld [0x725694]; fld d; fcom st(1)`                                                                             | compare with the float 40.0                                                                                                            |
| `0x497e19..0x497e1e`             | `test ah, 5; jp 0x497f2c`                                                                                       | skip the side when `d` is not below 40                                                                                                 |
| `0x497e29..0x497e33`             | `fdiv qword [0x725688]; fld1; fsubrp`                                                                           | `a = 1 - d / 40.0` (double 40.0)                                                                                                       |
| `0x497e1c`, `0x497e3b..0x497e4a` | `fld1` (kept in st1); `fstp [esp+0xc]` = a; `fst [esp+8]`, `fst [esp+4]`, `fstp [esp]` = 1.0; `call [0x901e80]` | `glColor4f(1, 1, 1, a)`: three arguments are the `fld1` value, the fourth is `a` (matches the captured `glColor4f(1, 1, 1, 0.754451)`) |

So the colour is white and the distance changes only the alpha, linearly from 1 at the edge to 0 at 40 units: no clamp, no curve, no
colour term. `cam` is the control object's eye (`bin:0x4085f3` with no `pos`: [`camera.md`](camera.md)); the render camera differs with the
chase camera. Constants: `0x725694` = 40.0f, `0x725688` = 40.0 (double), `0x725680` = 32.0f (UV extent).

Capture check, the six `wall-*` shots of T-211 (`work/t-211/original/wall-<shot>/calls.txt`, the `glColor4f` before the `GL_QUADS` whose first
vertex is `(144, -408, 53)`; eye = translation of `record.json` `view_matrix`, area `-176 -408 320 320`, so the x-max edge is at 144):

| Shot            | Eye x     | Distance to x = 144 | `1 - d / 40` | Captured `glColor4f` alpha |
| --------------- | --------- | ------------------- | ------------ | -------------------------- |
| `wall-face-10`  | 134.17804 | 9.82196             | 0.754451     | 0.754451                   |
| `wall-face-20`  | 124.18484 | 19.81516            | 0.5046210    | 0.5046211                  |
| `wall-face-35`  | 109.19590 | 34.80410            | 0.1298975    | 0.1298975                  |
| `wall-angle-10` | 134.07385 | 9.92615             | 0.7518463    | 0.7518463                  |
| `wall-angle-20` | 124.19578 | 19.80422            | 0.5048944    | 0.5048944                  |
| `wall-angle-35` | 109.24950 | 34.75050            | 0.1312376    | 0.1312376                  |

All six agree to 1e-6 (the other three sides are 135 to 310 units away and are not drawn: one wire quad per frame). Parity test:
`mission-area-wall.test.ts`, "the captured wall alphas". The port's alpha rule was therefore already right; the owner's "stronger and
greener up close" is not in the falloff.

## What made the port muted: the blend domain

State at the wall draw (`state-summary.json` of each shot): `GL_BLEND` on, `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, `GL_MODULATE`, depth test on
(`LEQUAL`) and write on, `GL_ALPHA_TEST` off, `GL_FOG` off, `GL_LIGHTING` off, `GL_CURRENT_COLOR` `(1, 1, 1, a)`, texture 32 x 32 RGBA8 with min
`LINEAR_MIPMAP_NEAREST`, mag `LINEAR`, repeat. The texture the card holds is `wire.png` byte for byte (level 0 of the dump equals the file
mirrored top to bottom, which is how apitrace writes images; the texels are `(55, 216, 39, 104)` at the line centre).

The original blends into an 8-bit framebuffer whose bytes are sRGB-encoded: `out = dst * (1 - a) + texel * a` on the stored values, with
`a = fade * texelAlpha / 255` (`GL_MODULATE`). The port's scene target is linear light and encodes only at the output, so a fixed-function
blend (what attempt 1 used) composites the line's dark green in linear light, where it weighs almost nothing: the lines come out paler and
greyer. The gap grows with `a`, which is why it shows up close and not from a distance.

Evidence, `work/t-207/blend_check.py` (the frame's replay with apitrace `glretrace -s -S`, as `work/t-211/post.py`; snapshots at the call before
the wall's `glBegin` and at its `glEnd`, `work/t-207/replay/<shot>/snap-*.png`): it rasterises the quad (captured matrices, plane `x = 144`,
UV `u = (y + 408) / 320 * 32`, `v = (300 - z) / 247 * 32`), takes the bilinear `wire.png` texel, and predicts every changed pixel both ways.

| Shot            | Changed pixels | Encoded blend: mean error / within 2 | Linear blend: mean error / within 2 |
| --------------- | -------------- | ------------------------------------ | ----------------------------------- |
| `wall-face-10`  | 45,289         | 0.62 / 100.0%                        | 13.88 / 21.5%                       |
| `wall-face-20`  | 41,476         | 0.60 / 100.0%                        | 10.78 / 23.8%                       |
| `wall-face-35`  | 34,675         | 0.63 / 100.0%                        | 3.53 / 34.3%                        |
| `wall-angle-10` | 45,804         | 3.65 / 81.8%                         | 13.68 / 23.4%                       |
| `wall-angle-20` | 45,309         | 3.28 / 79.8%                         | 10.03 / 25.3%                       |
| `wall-angle-35` | 38,211         | 1.40 / 87.7%                         | 3.16 / 43.1%                        |

(The angle shots view the wall obliquely, where the script samples level 0 and the card picks a mip level; the encoded blend still beats the
linear one in every shot.) Unit pixels with the exact bytes: `mission-area-wall.test.ts` `PIXELS`.

## What the port does

`createMissionWall` draws the one `missionAreaWall` mesh with no fixed-function blend: its node material reads the frame drawn so far
(`viewportSharedTexture`, one shared copy per frame, taken when the wall draws), encodes it, mixes in the texel's raw bytes by `a`, decodes and
writes the result (frame alpha kept), depth test on, depth write off, and `renderOrder = 1000` (after water, particles and precipitation,
matching `bin:0x48320b` at the end of the 3D frame so the wall never stops water behind it). Fragments with `a <= 1/512` (empty gaps and
faded-out sides) are discarded so `NoBlending` never overwrites MRT `emissive` or `velocity` behind the wall. The mesh is marked `SHADOWLESS`
so Modern sun shadows never cast from it, and `markEmittedColour` writes the linear wire lines times `a` and `emissiveGain` into the Modern
MRT `emissive` attachment (ignored in Classic). Levers (`missionAreaWall` group, dev builds): `encodedBlend` (default on; off composites in
linear light, the attempt-1 look, for A/B), `fadeDistance` (default 40) and `emissiveGain` (default 2, Modern bloom scale). Assumes the Classic
output encode (plain sRGB); the Modern tone and grade stages run after and see the result.

Port frames at 800 x 600 for the A/B, `work/t-207/a2b/` (encoded) and `work/t-207/a2lin/` (lever off), same sim and camera:

| Shot            | Wall pixels, mean dRGB port - original, encoded | Same, linear (lever off) | Cell rule, encoded | Cell rule, linear |
| --------------- | ----------------------------------------------- | ------------------------ | ------------------ | ----------------- |
| `wall-face-10`  | (-0.7, +2.4, -3.5)                              | (+12.1, +5.9, +12.4)     | 1 failing cell     | 11                |
| `wall-face-20`  | (-3.8, -0.1, -4.5)                              | (+6.8, +2.1, +8.6)       | 3                  | 2                 |
| `wall-angle-10` | (+0.3, +2.2, -2.0)                              | (+14.3, +5.1, +14.8)     | 0                  | 3                 |
| `wall-angle-20` | (+2.2, +3.6, +0.4)                              | (+11.1, +4.9, +12.0)     | 1                  | 2                 |

The cells that still fail on the walls (face-35, angle-35 and the one cell on face-10, face-20 and the snow_rock spots) are not the wall:
the port draws very large soft snowflakes near the camera (a haze behind the bot in `wall-face-35` and `wall-angle-35`) that the original
does not, and the sky left of the radar differs on the snow_rock spots (cell 43). The lever-off run shows the same cells.
