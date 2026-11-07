# The in-match HUD (`playGui`)

> **Status:** MVP complete (T-141). Positions measured against `work/t-028/run/stop-6.png`; radar, chat, player list, lag icon,
> trajectory reticle and the 3D wind arrow are not ported. `HYPOTHESIS` items are marked.

`script:` paths are under `work/scripts/decompiled/`. Authored root is 800x600 (`script:base/client/ui/playGui.gui:8`).

## Controls and images

| MVP element      | Control (`playGui.gui` line of `position`)                                                                                                                | Authored rect                                                | Image or font                                                                                                                             | Fed from                                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar          | `GuiBitmapCtrl(top)` `:157`                                                                                                                               | 0,0 800x40                                                   | `lang/<l>/base/client/ui/menu/hud/top.png` (800x40)                                                                                       | none                                                                                                                                                                                                                  |
| Bottom bar       | `GuiBitmapCtrl(bottom)` `:171`                                                                                                                            | 0,529 800x72                                                 | `.../menu/hud/bottom.png` (800x72; carries the 0..100 charge scale and the slot tray)                                                     | none                                                                                                                                                                                                                  |
| Score (teams)    | `GuiTextCtrl(txtTeam1Players/2)` `:326`, `:341`; set by `clientCmdSetGameScore` (`script:base/client/game.cs:15-20`)                                      | 9,10 and 97,10, 53x28                                        | Ozone 24, red `255 0 0` and white, centred (`GuiGLHudPlayersTextRed/White`, `script:base/client/ui/customProfiles.cs:234-249`)            | `hud.teamScores` (DeathMatch sends team scores, `script:base/server/game.cs:1314-1320`)                                                                                                                               |
| Team balance     | `GuiProgressCtrl(Equilibrio)` `:278`                                                                                                                      | 170,15 138x18                                                | `equilibrioprogress.png` (138x18, red stripes over transparent; the white stripes are `top.png`)                                          | `eq = team1 / total`, 0.5 at 0 (`game.cs:1316-1319`), computed in `PureClassicHud` from `teamScores`                                                                                                                  |
| Turn clock       | `GuiClockHud(TurnClock)` `:200`, `format = "SS"`; `PlayGui::setTurnClock` (`script:base/client/playGui.cs:44-47`)                                         | 716,-1 48x38                                                 | Ozone 38, black, right-justified (`GuiGLHudTimerText`, `customProfiles.cs:202-209`); the "s" is in `top.png`                              | `hud.clockRemainingMs`, whole seconds rounded up (`HYPOTHESIS`)                                                                                                                                                       |
| Whose turn       | no control: the clock runs only for the active client (`TurnClock.setRunning`, `playGui.cs:46-47`) and the weapon tray belongs to the controlled bot      |                                                              |                                                                                                                                           | `hud.turnClient` stays in the debug panel                                                                                                                                                                             |
| Angle, direction | two `GuiAngleHud` `:250`, `:264`, `axis = 0` and `2`                                                                                                      | 54,556 and 54,578, 36x14                                     | Ozone 14, black, right (`GuiGLHudAngleText`, `:210-217`)                                                                                  | active bot pose pitch and yaw (radians), shown as degrees with one decimal and a degree sign (the unit is `HYPOTHESIS`; capture shows `0.0°` and `180.0°`)                                                            |
| Charge           | `GuiChargeProgressCtrl(Charge)` `:187`, profile bitmap `powerbar.png` (`customProfiles.cs:118-122`)                                                       | 116,560 320x28                                               | `powerbar.png` (320x28, yellow to red stripes)                                                                                            | `hud.power` 0..1 (`packages/sim/src/image.rs:209`), image clipped to `width x power` (`HYPOTHESIS`: clip, not stretch)                                                                                                |
| Weapon, ammo     | `PlayGui::updateInv` (`playGui.cs:57-96`) builds one `PlayGuiItem` (`script:base/client/ui/dynamicObjectsGui.gui:583`, 34x41) per tray in `InvDlg` `:350` | 455,552 340x41; item at x = 1                                | `base/client/ui/weapons/<strlwr className>_d.png` (34x41); slot number `04B_03` 8 white at (4,-3), ammo `04B_03` 8 black right at (13,-3) | `mountedWeapon` (content key lowercased), `hud.ammo`; slot number is always 1 in the MVP                                                                                                                              |
| Wind             | `GuiWindHud` `:367` (3D `windarrow.dts`), `WindSpeed` `:391`, `WindSpeedUnit` `:404`; `clientCmdSetWind` (`game.cs:49-55`)                                | arrow 707,389 81x81; speed 721,470 53x28; unit 723,492 50x28 | Pixel Ex New 19 and 10, `200 255 0`, centred (`customProfiles.cs:218-233`)                                                                | `hud.windSpeed`: `mCeil(ST x 3.6 x 2)` with unit `KM/H` (`$SpeedUnit[0]`, `game.cs:44-45`, default pref assumed). The arrow is an SVG stand-in, rotated by the wind vector (`HYPOTHESIS`; the original renders a DTS) |
| Radar            | `GuiRadarCtrl` `:416`, `radar_base.png`, `compass.png`                                                                                                    | 661,52 128x128                                               | copied, not drawn                                                                                                                         | not in the MVP list                                                                                                                                                                                                   |

## Layout rule (ADR 0018 Decision 4)

The box is the largest centred 4:3 rectangle of the stage; the canvas fills the whole stage, so the margins show the 3D
view. Control rectangles are `relative` (`horizSizing`/`vertSizing = "relative"`), so each edge is the authored edge times
`box / 800x600`, truncated (`classic-layout.ts`). Fonts are never scaled: glyph spans use the converted `.gft` metrics at
their own pixel size, placed as `GuiControl::renderJustifiedText` does (stock `guiControl.cc`). At 800x600 every control sits on
its authored pixel; at 1024x768 the box is the stage and bitmaps stretch by 1.28, as the original's stretched frame.

## Measurement (oracle item 3)

`work/t-141/capture-port.ts` (dev run, `?match&debug&clock=manual&script=fire`, debug panels hidden) saves
`work/t-141/cap/port-1024.png` and `side-by-side-1024.png` against the original capture `work/t-028/run/stop-6.png`
(1024x768, the 800x600 frame stretched; `nameplate-hud.md` "GUI pixels"). `work/t-141/measure.py` takes each element's ink
bounding box by colour in the same region of both images (`cap/measure-1024.txt`):

| Element                           | Largest edge difference (left, top, bottom; right apart)                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| team 1 and 2 score digits         | 3 px (right 2)                                                                                                      |
| pitch and direction text          | 2 px (right 0)                                                                                                      |
| team balance red fill             | 1 px (right 0)                                                                                                      |
| turn clock digits                 | right edge 0 px; left 22 px only because the port's clock read 0 (one digit) against the original's 10 (two digits) |
| wind speed, unit                  | centre 9.5 px (digits differ: 36 against 15) and 0.5 px; top 2 px and 1 px                                          |
| top and bottom bars, charge track | identical images at identical rectangles (bars by construction)                                                     |

Everything is within 10 px. The original's text is stretched by 1.28 in that capture while the port's is unscaled
(owner answer 2, ADR 0018), so glyph heights differ by up to 3 px.

## Gaps (not blocking the oracle)

- Charge shows empty in the capture (power 0 when idle); fill rule is `HYPOTHESIS` until a charging capture exists.
- The images are copied by hand (`cp` from the install into `work/converted/client/ui/hud/`, listed in the task's attempt log); a
  repeatable tool is T-141's follow-up if the owner wants one.
- The score element shows team totals; the oracle step in `apps/game/e2e/mvp.ts` reads `data-testid` containing `score`
  (`hud-score-team1`, `hud-score-team2`) and compares digits with per-client scores, which equal the team totals while each
  team has one client (MVP).
