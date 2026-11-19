# The original's UI look: surfaces, colours, type and pictures, measured

> **Status:** Built (T-409, 2026-11-19). Read-only measurement of the original's bitmaps (Pillow pixel reads) and GUI
> scripts, and of saved frames of the original; the original was not launched. The port's contract built on this:
> [`../specs/ui/design-system.md`](../specs/ui/design-system.md). Scratch scripts and zoomed sheets:
> `work/t-409/` (`sample.py`, `profile.py`, `sheets/*.png`), never committed.

Paths: bitmaps under `originals/game/` (`top.png` and `bottom.png` are
`lang/en-us/base/client/ui/menu/hud/{top,bottom}.png`; the language copies are byte-identical,
[`languages.md`](languages.md)); scripts under `work/scripts/decompiled/base/client/ui/` (`profiles` is
`customProfiles.cs`). Coordinates are image pixels; `top.png` sits at frame `0,0` and `bottom.png` at `0,529`
(`script:playGui.gui:149-172`).

## Sources

| Kind         | Used                                                                                                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scripts      | `customProfiles.cs` (every Botzin profile: fonts, sizes, colours, bitmaps), `defaultProfiles.cs` (stock defaults), `playGui.gui`, `chatHud.gui`, `playerList.gui`, `dynamicObjectsGui.gui`, `creditsMenuGui.gui`, `loadingGui.gui`, `../playGui.cs` |
| HUD bitmaps  | `top.png`, `bottom.png`, `base/client/ui/powerbar.png`, `equilibrioprogress.png`, `hudfill.png`, `playerlistHudBorderArray.png`, `lagIcon.png`, `weapons/*_{n,d,ch}.png`                                                                            |
| Menu bitmaps | `lang/en-us/base/client/ui/menu/{common,lobby,login,options,main_menu,buddylist,serverlist,avatar}/` (buttons `b*_n/_h/_d/_i`, backgrounds `bg_*`), `base/client/ui/botzin{Window,Scroll,Check*}.png`                                               |
| Frames       | `work/t-175/a800-turn.png` (the original at native 800x600, match start), `work/t-175/a800/s000..s048.png` (same run), `work/t-042/run2-login.png` and `run2-lobby.png`, `work/t-105/run1/menu.png` (login and lobby, 1024x768)                     |
| Fonts        | [`../fonts/usage.md`](../fonts/usage.md), [`../fonts/hud.md`](../fonts/hud.md), [`../fonts/sources.md`](../fonts/sources.md), [`gft-fonts.md`](gft-fonts.md)                                                                                        |

## Surfaces

### Metal bars

- The top bar's faces are nearly flat with faint horizontal brushing: per-row means differ by up to 4 levels of 255
  and each row varies by at most 10 (`top.png` 66..94, rows 0..12 and 31..38). Each section darkens from left to
  right: Score `#8e919b` (0,22) to `#838692` (159,24); TeamBalance `#868995` (161,25) to `#767a8c` (317,25); MOTD
  `#7d808c` (319,20) to `#6f727e` (684,20); RoundTimer `#6f727e` flat.
- Section dividers are 1-pixel `#404040` columns at x 160, 318, 685; the bar's bottom row is `#6e6f76` (30,39).
- The bottom bar is darker: `#686b76` (CHAT header and AimDirection, `bottom.png` 50,6), PowerBar `#656873` (106,45) to
  `#5e616b` (446,45), Inventory `#5e616b`. Its rules are black: column 105 (rows 0..71), column 447, row 17.

### Displays (the blue screens)

Every display in both bars has the same edge structure, measured on Score's second box (`top.png` 96..153 x 13..35):

| Ring | Top (col 125) | Left (row 24) | Right (row 24) | Bottom (col 125) |
| ---- | ------------- | ------------- | -------------- | ---------------- |
| 1    | `#819cb5`     | `#487093`     | `#154571`      | `#0d2c48`        |
| 2    | `#588ab7`     | `#3b76ad`     | `#2168aa`      | `#1b5a92`        |
| 3    | `#3380c6`     | `#2b7cc6`     | `#2986d9`      | `#2881d1`        |

Outside the edge a glow ramps over 4 pixels from the metal to `#5e6db8` (row 24, x 92..95; rows 9..12 above). The
other displays repeat the rings within 8 levels (MOTD `#819eb8` top, RoundTimer `#819fbb`, AimDirection `#809ab1`).
Faces: Score `#2b8be1`, TeamBalance `#2b8de4`, MOTD `#2d92ee`, RoundTimer `#2d96f4`, AimDirection `#2a7fcd`, tray tab
`#2a86da`. The faces brighten slightly from left to right across the top bar.

Display boxes: Score `6..63` and `96..153` x `13..35`; TeamBalance `167..311 x 13..35`; MOTD `325..678 x 3..35`;
RoundTimer `691..793 x 3..35`; AimDirection `53..97 x 24..41` and `46..63`; PowerBar `113..439 x 24..63`.

### The RoundTimer notch

The clock display's face starts at y 5 from x 714 but only at y 25 left of x 707, with a curved step between x 707 and
713 (first bright row per column: 707:24, 708:23, 710:22, 711:21, 712:19, 713:18, 714:7). The top-left of the display
is cut for the stopwatch icon (`693,2 15x17`).

### TeamBalance gauge

The gauge (`script:playGui.gui:226-232`, `GuiProgressCtrl(Equilibrio)` at 170,15 138x18) is stripes of 5 pixels with
2-pixel gaps that show the display face (`top.png` row 25: 170..174 stripe, 175..176 `#2b8de4`, period 7). Each stripe
shades across as `e3 ee f9 ff f9` (white, `top.png` 177..181) and the red fill (`equilibrioprogress.png` row 9,
`e30000 ee0000 f90000 ff0000 f90000`) uses the same factors: the shading is a multiplier on the team colour, 0.89,
0.933, 0.976, 1, 0.976. The top four rows are darker (white column 172: `d1 dc ea f4` then `f9`; red column 3:
`d2 dd ee f9` then `ff`).

### PowerBar meter

The display face alternates 2 dark and 1 light columns, `#246db2` and `#2a80d0` (`bottom.png` row 30, period 3), with
two dotted tick rows at rows 27-28 and 59-60 (2 pixels `#0b2034`, 1 pixel face). The fill bitmap `powerbar.png`
(320x28, drawn at 116,560 by `GuiChargeProgressCtrl`, `playGui.gui:175-181`) paints 2 of every 3 columns, its gaps
show `#2a7fce`, and it runs `#fffc00` (x 1) to `#ff7a00` (x 160) to `#ff0000` (x 316), uniform down each column.

### Chat trough and header

The chat input strip (`bottom.png` 106..799 x 0..16) is flat `#7f7f7f` with a 3-pixel inner shadow on its left
(106..108: `#525252 #686868 #787878`) and bottom (rows 16, 15, 14 the same) and none on the top or right.

### Leaderboard frame

`playerlistHudBorderArray.png` (22x12, separator colour `#0600ff` at 0,0; pieces per [`play-gui.md`](play-gui.md#rules))
draws a 1-pixel `#cccccc` line on the top, left and right, an 8-row foot (`#cccccc`, then `#4a5962`, `#2e3f49`, `#0e212d`, `#0e212d`, `#0c1c26`,
`#0a1720`, then `#cccccc`), and a bottom-right corner piece whose right edge steps one pixel per row: a
45-degree chamfer over 8 pixels. The fill is `hudfill.png`: every pixel black at alpha 100.

### Tray slots

A weapon's tray image (`weapons/<item>_n.png` and `_d.png`, 34x41, drawn at `456 + 34i, 552`, `playGui.cs:57-96`)
holds the whole slot: metal at `0..12 x 0..13`, the tab at `13..32 x 0..13` (rings as a display), the field at
`0..32 x 14..40`, and a metal column at x 33. Idle (`_n`): blue tab, black field with the weapon picture glowing
blue. Mounted (`_d`): lime tab and field `#a1da2b` with lime rings (column 25: top `#a3b381`, `#97b558`, `#91bf33`;
bottom `#95ca28`, `#658a1b`, `#32440d`) and the weapon darker. `bottom.png`'s empty slots sit one pixel left of the weapon images
(tab ring at 468, field 455..487); `HYPOTHESIS` that the item origin is `InvDlg` x 455 + 1.

### Menus

Login and lobby (`bg_login.png`, `bg_lobby.png`, frames in Sources): brushed-steel panels with 4-pixel round corners
(`bg_lobby.png` 5,1) and feet, azure display panels `#008feb` with an indigo rim `#3c458e`, a cyan input bar
`#00bdff`, a dark brushed backdrop `#2f3444` to `#181c28`. Buttons (`menu/common/b01_n.png` 69x22) are a vertical
silver ramp `#e7e4ea` (row 0), `#dedae1`, `#b4b1b7` (row 11), `#9d989d` (row 18), `#545054` (row 21) with dark label
text; hover (`_h`) turns the label `#0000ff` on a darker face; inactive (`lobby/b01_i.png`) greys it to `#a6a6a6`.
Windows draw no frame of their own (`botzinWindow.png`'s pieces are transparent apart from the close button): every
menu frame is painted into its full-screen background. Headings use a dotted LCD face with a small grille mark.

## Colours from the profiles

Chat (`profiles:1-45`): text `255 245 19`, highlight `40 231 240`, edit highlight `225 231 0`, message base
`44 172 181`, codes 1..6 `4 235 105`, `219 200 128`, `77 253 95`, `255 245 19`, `200 200 50 200`, `255 100 100`.
HUD: clock and angle black (`:202-217`), wind `200 255 0` (`:218-233`), team scores `255 0 0` and white (`:234-249`),
mounted weapon name `181 255 2` (`:463-466`). Leaderboard rows: white, team 1 `255 0 0` (`HudTextProfile`, `:58-66`).
Disabled text `128 128 128` (`:10`). Team red is also `top.png` 29,3 ("red team") and team white 109,3.

## Typography

| Use                           | Font, size (profile)                                                       | Source                                                              |
| ----------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Clock                         | Ozone 38, black, right                                                     | `GuiGLHudTimerText`, `profiles:202-209`                             |
| Clock unit `s` (baked)        | Ozone; ink 7x12; size 26 is `HYPOTHESIS`                                   | `top.png` 774,19                                                    |
| Team scores                   | Ozone 24, team colours, centred                                            | `profiles:234-249`                                                  |
| Aim values                    | Ozone 14, black, right                                                     | `profiles:210-217`                                                  |
| Wind figure, unit             | Pixel Ex New 19 and 10, `200 255 0`                                        | `profiles:218-233`                                                  |
| HUD labels (baked), slot text | 04B_03 8                                                                   | [`../fonts/hud.md`](../fonts/hud.md), `profiles:433-446`            |
| `CHAT` (baked)                | unidentified, 8 rows tall, `#292a2f`; Pixel Ex New 10 bold is `HYPOTHESIS` | `bottom.png` 68,4 27x8                                              |
| Mounted weapon name           | FFF Galaxy Bold 12, `181 255 2`, right                                     | `profiles:447-466`                                                  |
| Default, leaderboard          | Arial 14                                                                   | `defaultProfiles.cs:17-18`                                          |
| Chat lines                    | Arial 16                                                                   | `profiles:33-45`                                                    |
| Broadcast line                | Tahoma 14, black                                                           | `GuiBotzin01EditTextProfile`, `profiles:371-382`; `playGui.gui:253` |
| Centre and bottom prints      | Impact Bold Italic 80 (`.fnf`)                                             | `profiles:82-91`                                                    |

The `fontShadow` profiles draw a black copy then the colour copy 1 pixel up and left (`bin:0x4e5660`,
[`gft-fonts.md`](gft-fonts.md#drawing-stock-dgldrawtext)). The engraved labels on metal (`team balance`, `angle`,
`direction`) show a light pixel under strokes (observation, `work/t-409/sheets/labels.png`; offset `HYPOTHESIS`).

## Baked labels

Ink boxes (image pixels), found by colour thresholds over each label's region:

| Image        | Text           | Box                                                                  | Colour                |
| ------------ | -------------- | -------------------------------------------------------------------- | --------------------- |
| `top.png`    | `red team`     | 17,3 36x5                                                            | `#ff0000`             |
| `top.png`    | `white team`   | 103,3 43x5                                                           | `#ffffff`             |
| `top.png`    | `team balance` | 213,3 53x5                                                           | `#010102`, emboss     |
| `top.png`    | `s`            | 774,19 7x12                                                          | `#071929` darkest dot |
| `bottom.png` | `CHAT`         | 68,4 27x8                                                            | `#292a2f`             |
| `bottom.png` | `angle`        | 20,31 21x7                                                           | black, emboss         |
| `bottom.png` | `direction`    | 15,53 34x5                                                           | black, emboss         |
| `bottom.png` | `0` .. `100`   | rows 24..28; x 116, 144, 175, 207, 239, 271, 303, 335, 367, 399, 424 | white                 |

The degree marks in the aim displays are 4x4 rings at 91,27 and 91,49, not text. Every one of the 238 images under
`lang/<l>/base/client/ui/menu/` carries text (buttons, panel headings, `on`/`off` badges, lobby plates); viewed by
group, `work/t-409/sheets/{buttons,bg,misc}.png`.

## Pictorial art

Images that are pictures rather than surfaces or text: the stopwatch (`top.png` 693,2 15x17), the separator `X`
(72,16 14x14, `#5b5a5a` with `#3c3d42` edges), the angle and direction icons (`bottom.png` 5,30 and 5,52, 7x7, black
on metal), the lag icon (`lagIcon.png`, 32x32, opaque), and per weapon (30 items, `base/client/ui/weapons/`) the tray
pictures `_n` and `_d` and, for 19 items, the crosshair `_ch` (32x32 with alpha; `rocktelauncher`, a misspelt name, has only `_ch`; 77 files in all).
None of them carries text. The HUD bitmaps have no transparency (`top.png` palette with no `tRNS`; `_n.png` likewise),
so an icon cut from them keeps the colour it sat on.

## Motion and timing

Stock `GuiBitmapButtonCtrl` swaps state images on the frame the state changes (`guiBitmapButtonCtrl.cc:144-155` in
the Marble Blast tree; suffixes `_n _h _d _i` at `:106-116`). The credits list scrolls linearly (`creditsMenuGui.gui:127-140`,
50 s from `:153`, 80 s from `../dynamicTexts.cs:390`, a 10 ms schedule). The loading bar ticks every 100 ms
(`loadingGui.gui:84-94`). The mounted weapon name hides 2 s after a change (`../playGui.cs:92`). The charge advances a
fixed step every 32 ms tick ([`physics.md`](physics.md), [`sim-core.md`](sim-core.md)).

## Gaps

- No saved frame of the original at 800x600 shows: power charging or full, a mounted slot, non-zero scores, a balance
  other than 0.5, a broadcast line, a running clock, a red leaderboard row, coloured chat codes, an open chat input
  (`work/t-175/a800/s000..s048` checked by pixel tests). The menus exist only as 1024x768 frames.
- The `CHAT` font and the `s` size are `HYPOTHESIS`; the menu buttons' hover and pressed faces are not measured.
