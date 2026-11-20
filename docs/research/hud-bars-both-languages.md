# The match HUD bars in English and Portuguese: what each draws, measured

> **Status:** Built (T-425 phase 1, 2026-11-20). Static analysis only: the two builds' bar bitmaps
> (`originals/game/lang/en-us/base/client/ui/menu/hud/`, `originals/game-pt-br/lang/pt-br/base/client/ui/menu/hud/`),
> the English decompiled scripts (`originals/scripts/decompiled/`) and the PT-BR build's own HUD scripts, carved from
> its unpacked image and decompiled (below). The original was not launched. Scripts and raw output: `work/t-425/`.

## Sources

- **PT-BR scripts.** `playGui.gui.dso`, `customProfiles.cs.dso`, `chatHud.gui.dso` and `playerList.gui.dso` were carved
  from `work/t-423/unpacked_ptbr.bin` (`work/t-425/scripts/carve_dso.py`: DSO v33 header walk; the same walk over the
  English `playGui.gui.dso` gives the file byte for byte) at `0x3dd960`, `0x406a98`, `0x3c2678`, `0x3dc958`, and
  decompiled with `dso-decompile roundtrip` (4/4 PASS, byte-identical recompile) to
  `work/t-425/decompiled-br/base/client/ui/`. `chatHud.gui` and `playerList.gui` are the same bytes as the English
  files. `playGui.cs`, `chatHud.cs` and `messageHud.cs` did not carve with the English first strings (their string
  tables differ); not compared (`HYPOTHESIS`: their HUD logic is the same).
- **Bitmaps.** English `top.png` 800x40 P, `bottom.png` 800x72 P; PT-BR `top.png` 800x40 P, `bottom.png` 800x70 RGB.
  Views at 3x and 8x: `work/t-425/view/` (`en-*`, `br-*`, `label-*`, `diff-*`).

## What differs between the builds' match HUD

- **The bottom bar's control.** English `bottom` `GuiBitmapCtrl` is `position = "0 529"`, `extent = "800 72"`
  (`script:base/client/ui/playGui.gui:167-168`); PT-BR is `0 529`, `800 70` (PT-BR `playGui.gui:170-171`; the string
  `800 72` is nowhere in the PT-BR image's strings, `work/t-423/strings_ptbr.txt` `0x3dde0d`). Stock `GuiBitmapCtrl`
  stretches the bitmap to its extent unless `wrap` (`vendor/Torque-Marble-Blast-Gold/engine/gui/guiBitmapCtrl.cc:139-144`),
  so both bars draw 1:1: English covers frame rows 529..599 (its last row past the frame), PT-BR 529..598 and leaves
  row 599 to the world (`HYPOTHESIS` until a PT-BR frame shows it: no PT-BR capture exists).
- **Every other HUD control and profile is the same.** The PT-BR `playGui.gui` differs elsewhere only in
  `ShapeNameHud` (`damageFrameColor` `1 0.6 0` against `1 0 0`, `damageRect` `30 3` against `32 4`, `displayProfile[2]`
  `GuiSNDoubleDmgProfile` against `GuiSNItemProfile`, a fourth display slot), which the canvas draws, not the DOM HUD.
  `customProfiles.cs` differs only in the check-box and `ShapeNameHud` profiles. So the live text (fonts, colours,
  rects of the scores, clock, aim values, wind, chat, player list, tray, mounted name) is the same in both languages.
- **The bar art.** PT-BR (v1.16) is a bevelled drawing; English (v1.17) a flat one. Same section geometry, same
  displays, same icons' drawings; different edge and ring colours (probe `work/t-425/surfaces.md`,
  `work/t-425/scripts/surfaces.py`):

| Where (bitmap px)                                  | English                                   | PT-BR                                                         |
| -------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| `top.png` row 0 (each section's top edge)          | metal, 150,152,162 at x 2                 | lit bevel, 194,196,201 at x 2; 184..192 across                |
| `top.png` first column of a section (161, 319)     | metal 134,137,149                         | lit bevel 161,163,172 (x 161), 153..158 (x 319)               |
| `top.png` last column of a section (159, 684, 799) | metal 134..140                            | dark bevel 89,89,91 (x 159), 71,73,81 (x 799); 684 dark       |
| `top.png` dividers 160, 318, 685                   | 64,64,64 (row 0: 73,74,79)                | 0,0,0                                                         |
| `top.png` rows 38, 39 (bottom edge)                | 125..142 metal; row 39 103..163           | row 38 dark 43..56; row 39 0,0,0                              |
| `top.png` row 12 (ring above the displays)         | 103,117,188 (x 40)                        | dark 41,47,88 (recessed)                                      |
| `top.png` row 36 (ring below the displays)         | 94,109,184 (x 40)                         | lit 164,173,215 (recessed)                                    |
| `bottom.png` rows 0..16 at x 159..799 (trough)     | 127 → 120 → 104 → 82 (rows 0, 14, 15, 16) | flat 127,127,127                                              |
| `bottom.png` row 16 at x 0..104 (CHAT header)      | 99..101 metal                             | dark 42,43,47                                                 |
| `bottom.png` row 18 (bar's top edge)               | metal 92..106                             | lit 161..174                                                  |
| `bottom.png` dividers                              | x 105 and 447                             | x 104..105 and 446..447                                       |
| `bottom.png` row 23 / 64 (display rings)           | 67,78,153 / 66,78,149                     | dark 28,33,64 / lit 135,146,200                               |
| `bottom.png` last column, last row                 | x 799 metal 89..95; rows 69..71 metal     | x 799 dark 56..60; row 69 dark 36..42 (the bar's bottom edge) |

## Labels baked in the bars

Measured by `work/t-425/scripts/measure_labels.py` (ink box, ink colour, glyph runs) and `font_words.py` (each word
rendered without anti-aliasing and compared pixel for pixel with the ink), output `work/t-425/labels.md`. Rects are ink
boxes in frame units (`top.png` at 0,0; `bottom.png` at 0,529). Letter gap is the empty columns between glyphs, word
gap between words.

| Label (message)                 | Lang | Text                   | Ink box x,y wxh    | Anchor (measured)                              | Font, size                                | Ink colour        | Halo (both builds alike)                        | Letter / word gap |
| ------------------------------- | ---- | ---------------------- | ------------------ | ---------------------------------------------- | ----------------------------------------- | ----------------- | ----------------------------------------------- | ----------------- |
| team 1 (`hud_red_team`)         | en   | `red team`             | 17,3 36x5          | centred on display 6..63 (centre 35.0)         | 04B_03 8 (`red` exact; `t` 1 px narrower) | 255,0,0           | light, all round, peak +26 at +1,+1, 2 px reach | 1 / 5             |
|                                 | br   | `time vermelho`        | 7,3 56x5           | centred, centre 35.0                           | 04B_03 8 (`vermelho` exact)               | 255,0,0           | same                                            | 1 / 5             |
| team 2 (`hud_white_team`)       | en   | `white team`           | 103,3 43x5         | centred on display 96..153 (centre 124.5)      | 04B_03 8 (`t` narrower)                   | 255,255,255       | dark, all round, -34 at -1,-1, -10 at +2,+1     | 1 / 5             |
|                                 | br   | `time branco`          | 101,3 47x5         | centred, centre 124.5                          | 04B_03 8 (`branco` exact)                 | 255,255,255       | same                                            | 1 / 5             |
| balance (`hud_team_balance`)    | en   | `team balance`         | 213,3 53x5         | centred on the section (centre 239.5)          | 04B_03 8 (`balance` exact)                | 0,0,0             | light emboss, peak +32 at +1,+1                 | 1 / 5             |
|                                 | br   | `equilibrio dos times` | 195,3 80x7 (`q`)   | left 195; centre 235.0, 4.5 px left of English | 04B_03 8 (`equilibrio`, `dos` exact)      | 0,0,0             | same                                            | 1 / 5             |
| clock unit (`hud_clock_unit`)   | both | `s`                    | 772,19 9x12        | same pixels in both                            | Ozone 18 (9x12 box; dotted face)          | 7,25,41 and 0,0,0 | dark glow, -59 at -1,0, -22 at 2 px             | n/a               |
| chat (`hud_chat`)               | both | `CHAT`                 | 68,533 27x8        | right edge 94, same pixels in both             | **Ozone 12, exact (100%)**                | 41,42,47          | none                                            | 1 / n/a           |
| angle (`hud_angle`)             | en   | `angle`                | 20,560 21x7        | left 20 (icon 5..11)                           | 04B_03 8, exact                           | 0,0,0             | light emboss, peak +32 at +1,+1                 | 1 / n/a           |
|                                 | br   | `angulo`               | 20,560 26x7        | left 20 (icon 9..15, 4 px after it)            | 04B_03 8, exact                           | 0,0,0             | same                                            | 1 / n/a           |
| direction (`hud_direction`)     | en   | `direction`            | 15,582 34x5        | left 15 (icon 5..11)                           | 04B_03 8 (`t` narrower)                   | 0,0,0             | light, +12 at +1,+1                             | 1 / n/a           |
|                                 | br   | `direcao`              | 20,582 29x5        | left 20 (icon 9..15)                           | 04B_03 8, exact                           | 0,0,0             | same                                            | 1 / n/a           |
| power scale (`hud_power_scale`) | both | `0` .. `100`           | 116..435, y 553 h5 | each figure at its ink box, same in both       | 04B_03 8, every figure exact              | 255,255,255       | none measurable (the tick row runs through it)  | 1 / n/a           |

- **Font.** Every lowercase label and the power scale are 04B_03 at 8 px, the port's `hud-label` role. The one glyph
  that differs is `t`: the bars' `t` has a 2-pixel crossbar where `04B_03__.TTF` draws 3, so a label with a `t` is
  1 px narrower after it in the bitmap than in the font (one `t` per label at most: within 1 px). `CHAT` is **Ozone 12**,
  not the Pixel Ex New 10 bold the port's `hud-label-strong` role uses today. The unit `s` is Ozone 18, the port's role.
- **Word gap** 5 px is 04B_03's own space (`"a a"` is 4 px wider than `"aa"`), letter gap 1 px its own advance: no
  letter or word spacing beyond the font's.
- **Halo.** Measured in PT-BR against the English pixel at the same place (where English has no ink within 3 px,
  `work/t-425/scripts/shadows.py`, `work/t-425/shadows.md`): the same kind and strength as the English labels, so one
  halo token per label serves both languages.
- **Icons.** `angle` and `direction` icons sit at 5,559 and 5,581 in English and at 9,559 and 9,581 in PT-BR (7x7
  each, same drawing). The stopwatch and the score separator sit at the same rects in both; their pixels differ only
  where the bevel lies behind them.

## What draws each HUD element today (T-425 inventory)

| Element group                                                                               | Drawn by                                                                                                        | Original                                                                                             |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Top bar sections: Score, TeamBalance, MOTDArea, RoundTimer                                  | `@botzin/ui` `hud/score`, `team-balance`, `motd-area`, `round-timer` (CSS surfaces, live labels, glyph digits)  | `top.png` (per language) + `txtTeam1/2Players`, `Equilibrio`, `infoInGameBroadCastList`, `TurnClock` |
| Bottom bar sections: ChatInput header, AimDirection, PowerBar, Inventory (+ InventorySlot)  | `@botzin/ui` `hud/chat-input`, `aim-direction`, `power-bar`, `inventory`, `inventory-slot`                      | `bottom.png` (per language) + `MessageHud`, two `GuiAngleHud`, `Charge`, `InvDlg`, `MountedName`     |
| Scrim panels: GameLeaderboard, ChatWindow                                                   | `@botzin/ui` `hud/game-leaderboard`, `chat-window` (CSS)                                                        | `PlayerListGui` (`hudfill.png`, border array), `MainChatHud` (same bytes in both builds)             |
| Icons                                                                                       | `general` atlas, cropped from the **English** bars (`packages/design-system/src/atlases.json`), `weapons` atlas | `top.png`/`bottom.png` art, `weapons/<item>_n/_d`                                                    |
| Overlays: lag icon, crosshair and target bar, wind speed and unit, centre and bottom prints | `apps/game/src/shell/hud/PureClassicHud.tsx` (bitmaps `lagIcon`, `<weapon>_ch`; cached-glyph text)              | `LagIcon`, `CrossHair`, `WindSpeed`, `WindSpeedUnit`, `CenterPrint`/`BottomPrint`                    |
| Canvas: radar, wind arrow, nameplates and damage numbers                                    | `apps/game/src/scenes/match/hud/` (`radar_base.png`, `compass.png` textures)                                    | `GuiRadarHud`, `GuiWindHud`, `ShapeNameHud` (differs per build, above)                               |

No HUD element requests `top.png`, `bottom.png`, `powerbar.png`, `equilibrioprogress.png` or the `_n`/`_d` slot
pictures (`apps/game/astro.config.mjs` `HUD_IMAGE_URL` admits only `radar_base`, `compass`, `reticle`, `reticleSpot`,
`lagIcon` and `<weapon>_ch`, T-413), but `tooling/asset-pack/src/hud.rs` `HUD_IMAGES` still packs all of them into
`client/ui/hud/`, from the English copy.

## Gaps against the owner's direction (T-425)

1. Label geometry is English only: `GAME_COMPONENTS` labels carry one ink rect each, measured on the English bars, so
   on `/br/` `time vermelho` starts at 17 (bitmap: 7), `equilibrio dos times` at 213 (195), `direcao` at 15 (20).
2. The bars' surfaces are the English art; PT-BR's bevels, black dividers, recessed rings and the 70-unit bottom bar
   (AimDirection, PowerBar, Inventory boxes 2 units shorter) have no tokens.
3. `CHAT` is drawn in Pixel Ex New 10 bold; the bars draw it in Ozone 12 (both languages).
4. The `angle` and `direction` icons sit at English places on `/br/` (PT-BR: 4 units right).
5. The bitmaps the HUD no longer draws are still packed (`HUD_IMAGES`), and no test fails if one is packed or requested.
6. The parity plan has no Portuguese rows and no PT-BR reference crops.
7. Not a gap: the live controls, their fonts, colours and rects are the same in both builds; every label font is one
   the port already declares (04B_03, Ozone in `apps/game/src/styles/fonts.css`), so no new font file is needed.
