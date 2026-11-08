# HUD fonts

> **Status:** Partial

The fonts of the in-match HUD (`playGui.gui`). Found 2026-11-08 from the extracted scripts and the HUD images.

Script citations are to `work/scripts/embedded/base/client/ui/customProfiles.cs` (`profiles`) and
`work/scripts/embedded/base/client/ui/playGui.gui` (`playGui`) unless stated. Line numbers are of those extracted files;
[`../research/play-gui.md`](../research/play-gui.md) cites another extraction with different line numbers.

## Two kinds of HUD text

1. **Script text.** A control draws a string with the font its `GuiControlProfile` names (`fontType`, `fontSize`,
   `fontColor`). These are exact.
2. **Baked text.** Labels drawn into the HUD bitmaps `lang/<l>/base/client/ui/menu/hud/top.png` (800x40) and
   `bottom.png` (800x72). The image holds pixels, not a font name. The fonts below were found by rendering the
   candidate font from the game's own cache with the same text and comparing pixels at 6x to 8x zoom (observation, see
   [Evidence](#evidence)). Per language the bitmaps differ (`en-us`, `pt-br`); only `en-us` was compared.

## Script text

| Screen text                                  | Font and size                              | Colour, justify                         | Profile (`profiles` lines)                                             | Control (`playGui` line)                                                          |
| -------------------------------------------- | ------------------------------------------ | --------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Turn clock, counting down 10, 9, 8…          | Ozone 38                                   | black `0 0 0`, right                    | `GuiGLHudTimerText` (233-240)                                          | `GuiClockHud(TurnClock)` (203)                                                    |
| Angle and direction values (`0.0°`)          | Ozone 14                                   | black, right                            | `GuiGLHudAngleText` (242-249)                                          | two `GuiAngleHud` (220, 233)                                                      |
| Team scores, red team                        | Ozone 24                                   | red `255 0 0`, centre                   | `GuiGLHudPlayersTextRed` (269-276)                                     | `GuiTextCtrl(txtTeam1Players)` (291)                                              |
| Team scores, white team                      | Ozone 24                                   | white `255 255 255`, centre             | `GuiGLHudPlayersTextWhite` (278-285)                                   | `GuiTextCtrl(txtTeam2Players)` (306)                                              |
| Wind speed number                            | Pixel Ex New 19                            | green `200 255 0`, centre               | `GuiGLHudWindText` (251-258)                                           | `GuiTextCtrl(WindSpeed)` (359)                                                    |
| Wind unit `KM/H`                             | Pixel Ex New 10                            | green `200 255 0`, centre               | `GuiGLHudWindUnitText : GuiGLHudWindText` (260-267)                    | `GuiTextCtrl(WindSpeedUnit)` (373)                                                |
| Weapon slot number                           | 04B_03 8                                   | white                                   | `GuiBotzin03WhiteTextProfile` (515-520)                                | `PlayGuiItem`, `dynamicObjectsGui.gui` ([play-gui](../research/play-gui.md))      |
| Weapon ammo                                  | 04B_03 8                                   | black, right                            | `GuiBotzin03BlackTextProfile` (521-525)                                | as above                                                                          |
| Mounted weapon name                          | FFF Galaxy Bold 12                         | green `181 255 2`, right                | `GuiBotzin04aRightColorTextProfile : GuiBotzin04TextProfile` (526-547) | `GuiTextCtrl(MountedName)` (402)                                                  |
| Centre messages ("Get ready", "Fim de jogo") | Impact Bold Italic 80 (`.fnf` bitmap font) | white                                   | `CenterPrintTextProfile` (93-98)                                       | `GuiMLTextCtrl(CenterPrintText)` (80); callers `base/server/game.cs:167`, `:1372` |
| Bottom messages (round number, cataclysm)    | Impact Bold Italic 80 (`.fnf`)             | white                                   | `BottomPrintTextProfile` (99-104)                                      | `GuiMLTextCtrl(bottomPrintText)` (112); callers `game.cs:165`, `:243`             |
| Damage numbers over bots                     | Pixel EX 20 (`.fnf`)                       | white                                   | `GuiSNDamageProfile`                                                   | `GuiShapeNameHud(ShapeNameHud)` (34), `displayProfile[0]` (51)                    |
| Heal numbers over bots                       | Pixel EX Green 20 (`.fnf`)                 | white modulation                        | `GuiSNHealProfile`                                                     | `displayProfile[1]` (52)                                                          |
| Item text over bots                          | Impact                                     | see profile                             | `GuiSNItemProfile`                                                     | `displayProfile[2]` (53)                                                          |
| Player list, chat (not HUD bars)             | Arial 14 / 16                              | see [play-gui](../research/play-gui.md) | `GuiDefaultProfile`, `ChatHudMessageProfile` (37-41)                   |                                                                                   |

## Baked text in the HUD bars

| Label                                    | Image        | Font         | Confidence                                                                                             |
| ---------------------------------------- | ------------ | ------------ | ------------------------------------------------------------------------------------------------------ |
| `red team`, `white team`, `team balance` | `top.png`    | 04B_03 (8)   | Observation: glyph shapes match 04B_03 8 rendered from `04B_03_8.gft`                                  |
| `angle`, `direction`                     | `bottom.png` | 04B_03 (8)   | Observation, as above                                                                                  |
| `0 10 20 … 100` charge scale             | `bottom.png` | 04B_03 (8)   | Observation, weaker: the digits are small and blended with the bar                                     |
| `s` after the turn clock                 | `top.png`    | Ozone        | Observation: matches the Ozone `s`, and sits beside the Ozone 38 clock                                 |
| `CHAT`                                   | `bottom.png` | Unidentified | Not 04B_03 or FFF Galaxy Bold (both rendered and compared). Closest look is Pixel Ex New: `HYPOTHESIS` |

## Where the fonts come from

The install ships **no `.ttf`, `.otf` or `.fon` files** (searched the game folder and `work/assets`). It ships Torque's
pre-rendered caches in `base/client/ui/cache/`, each a whole font size with 224 glyphs:

| Family          | Cached `.gft` sizes                           | Bitmap `.fnf` fonts                |
| --------------- | --------------------------------------------- | ---------------------------------- |
| Ozone           | 9, 10, 12, 13, 14, 16, 18, 24, 26, 38         |                                    |
| Pixel Ex New    | 10, 19                                        | `Pixel_EX_20`, `Pixel_EX_Green_20` |
| 04B_03          | 8                                             |                                    |
| FFF Galaxy Bold | 8, 12                                         |                                    |
| DS-Digital      | 9, 14, 18, 26                                 |                                    |
| Impact          | 16, 19, 20, 24, 28, 32; Italic 12, 16, 24, 32 | `Impact_Bold_Italic_80`            |
| Arial           | 10–36; Bold 14, 20, 25; Italic 15, 20, 22     |                                    |
| Tahoma          | 9–20; Bold 10–24                              |                                    |
| Lucida Console  | 12                                            |                                    |

`tooling/gft-convert` turns a `.gft` into a PNG sheet and metrics JSON
([`../../tooling/index.md`](../../tooling/index.md#gft-convert)). Drawing from those sheets is pixel-exact with the
original, so the port needs no TTF. The `.fnf` layout is decoded in
[`../research/asset-formats.md`](../research/asset-formats.md#fnf-answer-to-q11-part-2); authors and licences are in
[`origins.md`](origins.md).

## Evidence

- Profiles: `grep -n fontType work/scripts/embedded/base/client/ui/customProfiles.cs`; controls: `playGui.gui` lines
  above.
- Caches: `ls work/assets/client/ui/cache/`.
- Pixel comparisons, scratch under `work/font-id/` (not committed): zoomed crops `top-labels.png`, `bottom-labels.png`,
  `scale-zoom.png`, `s.png`, `chat-zoom.png`; renders from the caches `candidates.png` (04B_03 8 and Pixel Ex New 10),
  `04b-digits.png`, `ozone.png` (Ozone 14), `galaxy.png` (FFF Galaxy Bold 8 and 12; caches converted with
  `gft-convert` into `work/font-id/conv/`).
