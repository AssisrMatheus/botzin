# Font usage

> **Status:** Partial

Every font the original's scripts name, and what uses it. Built 2026-11-08 from the extracted scripts
(`work/scripts/embedded/`) by `work/font-id/scripts/usage.py` (scratch, not a tool yet); full output with every
control in `work/font-id/usage.txt`. Paths below are relative to `work/scripts/embedded/base/client/ui/` unless they
start with `base/`.

## How fonts are chosen

- A `GuiControlProfile` names `fontType` and `fontSize`; a profile declared `Name : Parent` inherits what it does not
  set, and one with no font takes `GuiDefaultProfile`'s (Arial 14; stock `guiTypes.cc`). A control names its
  profile (`profile = "..."`).
- Rich text (`GuiMLTextCtrl`) can switch font inline with `<font:Name:size>`.
- The engine draws from the cache `<face>_<size>.gft` in `client/ui/cache/`, or a `.fnf` when the name ends in `.fnf`
  ([`hud.md`](hud.md#where-the-fonts-come-from)).
- "No use found" means no `.gui` or script line names that profile; the engine or a dynamic name could still use it.

## Display fonts

| Font and size                  | Profile (`customProfiles.cs` line)                              | Used by                                                                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ozone 38                       | `GuiGLHudTimerText` (233)                                       | HUD turn clock `TurnClock` (`playGui.gui:205`)                                                                                                                                   |
| Ozone 26                       | `GuiBotzin02cTextProfile` (497)                                 | Options screen values: `DisplayDriver`, `ScreenResolution`, `BitDepth`, `ScreenShotType`, `AudioDriver` (`optionsMenuGui.gui:315-624`)                                           |
| Ozone 26                       | `GuiBotzin02eTextProfile` (505)                                 | Text boxes: create-game name and password (`creategameDlg.gui:104`, `:121`), input message box (`MessageBoxInputDlg.gui:100`)                                                    |
| Ozone 24                       | `GuiGLHudPlayersTextRed`, `...White` (269, 278)                 | HUD team scores `txtTeam1Players`, `txtTeam2Players` (`playGui.gui:293`, `:308`)                                                                                                 |
| Ozone 18                       | `GuiBotzin02bTextProfile` (488)                                 | Loading progress text (`loadingGui.gui:41`); key-remap and recordings lists (`optionsMenuGui.gui:684`, `:823`)                                                                   |
| Ozone 18                       | `GuiBotzin02bCenterTextProfile` (492)                           | Lobby server name (`gameLobbyGui.gui:505`)                                                                                                                                       |
| Ozone 14                       | `GuiGLHudAngleText` (242)                                       | HUD angle and direction values, two `GuiAngleHud` (`playGui.gui:222`, `:235`)                                                                                                    |
| Ozone 14                       | `GuiBotzin02nameCenterTextProfile` (484)                        | Bot name on the avatar screen (`avatarMenuGui.gui:305`)                                                                                                                          |
| Ozone 12                       | `GuiBotzin02EditTextProfile` (447)                              | Login nick, password, clan (`loginGui.gui:113-152`); find-contact nick and ID (`findContactsDlg.gui:34`, `:52`)                                                                  |
| Ozone 12                       | `GuiBotzin02aCenterTextProfile` (479)                           | Lobby bot name, mission, turn time, bot count (`gameLobbyGui.gui:188-394`); shop item name (`dynamicObjectsGui.gui:177`)                                                         |
| Ozone 9                        | `GuiBotzin02CenterTextProfile`, `...LeftTextProfile` (467, 471) | Small labels in shop and item templates (`dynamicObjectsGui.gui:293-423`)                                                                                                        |
| Pixel Ex New 19                | `GuiGLHudWindText` (251)                                        | HUD wind speed `WindSpeed` (`playGui.gui:361`)                                                                                                                                   |
| Pixel Ex New 10                | `GuiGLHudWindUnitText` (260)                                    | HUD wind unit `KM/H` (`playGui.gui:375`)                                                                                                                                         |
| Pixel EX 20 (`.fnf`)           | `GuiSNDamageProfile` (568)                                      | Damage numbers over bots, `ShapeNameHud` `displayProfile[0]` (`playGui.gui:51`)                                                                                                  |
| Pixel EX Green 20 (`.fnf`)     | `GuiSNHealProfile` (573)                                        | Heal numbers over bots, `displayProfile[1]` (`playGui.gui:52`)                                                                                                                   |
| 04B_03 8                       | `GuiBotzin03TextProfile` (509)                                  | 13 small black labels in the shop and inventory templates (`dynamicObjectsGui.gui:61-465`)                                                                                       |
| 04B_03 8                       | `GuiBotzin03WhiteTextProfile`, `...BlackTextProfile` (515, 521) | Weapon tray slot number and ammo (`dynamicObjectsGui.gui:654`, `:668`)                                                                                                           |
| FFF Galaxy Bold 12             | `GuiBotzin04TextProfile` (526)                                  | Avatar stats `HTVal`, `STVal`, `IQVal`, `SPVal` (`avatarMenuGui.gui:362-401`); shop item stats `ShopItemHT/ST/IQ/DX` (`dynamicObjectsGui.gui:191-233`)                           |
| FFF Galaxy Bold 12             | `GuiBotzin04RightColorTextProfile` (541)                        | Avatar experience values `NUVal`, `HTValxp` … `SPValxp` (`avatarMenuGui.gui:349-453`)                                                                                            |
| FFF Galaxy Bold 12             | `GuiBotzin04Left/RightTextProfile` (533, 537)                   | Shop template labels (`dynamicObjectsGui.gui:247`, `:261`)                                                                                                                       |
| FFF Galaxy Bold 12             | `GuiBotzin04aRightColorTextProfile` (546)                       | HUD mounted weapon name `MountedName` (`playGui.gui:404`)                                                                                                                        |
| DS-Digital 14                  | `GuiBotzin05TextProfile` (551)                                  | Player stats `PlayerHT`, `PlayerST`, `PlayerIQ`, `PlayerDX` on the info screen (`InfoGui.gui:47-89`). The cache is Arial ([origins](origins.md#ds-digital-is-arial-in-the-game)) |
| Impact Bold Italic 80 (`.fnf`) | `CenterPrintTextProfile`, `BottomPrintTextProfile` (93, 99)     | Centre and bottom messages (`playGui.gui:82`, `:114`): "Get ready", round number, cataclysm, "Fim de jogo" (`base/server/game.cs:165-1372`)                                      |
| Impact 28                      | `GuiSNItemProfile` (578)                                        | Item text over bots, `displayProfile[2]` (`playGui.gui:53`)                                                                                                                      |
| Impact 20                      | `GuiGLCenterTextProfile` (190)                                  | Key-remap prompt `OptRemapText` (`remapDlg.gui:29`). Six more Impact 19/20 profiles: no use found                                                                                |
| Impact Italic 12, 16, 24, 32   | `GuiGL03/05/06/07GreenTextProfile`, `GuiBotzin01eTextProfile`   | No use found                                                                                                                                                                     |

## Body fonts

| Font                    | Profiles  | Used by                                                                                                                                                                                                                            |
| ----------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arial 14 (the default)  | 60        | Most menus and dialogs: info screen (`InfoGui.gui`, 28 controls), options (14), HUD (12: chat, player list, help), lobby (12), buddy and message boxes (12), help list, player list, chat, save-file, end-game, server list, login |
| Arial 16                | 4         | Chat messages (`ChatHudMessageProfile`, `chatHud.gui`), end-game dialog                                                                                                                                                            |
| Arial 12, 13, 24, 36    | 5         | Login screen (12); others: no use found                                                                                                                                                                                            |
| Arial Bold 14, 25       | inline    | End-of-match summary text built in `base/server/game.cs:1489-1490`; "OFFLINE" news banner (`loginGui.gui:249`)                                                                                                                     |
| Arial Italic 15, 20, 22 | 3         | One inventory template label (22, `dynamicObjectsGui.gui`); others: no use found                                                                                                                                                   |
| Tahoma 14               | 4         | Buddy list (`GuiBuddyListTextProfile`), server list, lobby, kick-player dialog, message boxes, one HUD control                                                                                                                     |
| Tahoma Bold 10 to 20    | 7         | Lobby (10), info and login (11), shop and info (12), headings in server list, credits, help, lobby, login, find-contacts (14), shop (16, 20), message box titles (18)                                                              |
| Lucida Console 12       | 1, inline | The console (`GuiConsoleProfile`, `defaultProfiles.cs:438`; Courier New on macOS); end-of-match score table (`base/server/game.cs:1500`)                                                                                           |

## Cached sizes no profile names

Some caches exist without a profile at that size (for example Ozone 10, 13, 16; Impact 16, 24, 32; Arial 10, 15, 20,
22): they were built when the original ran, so something requested them (a `<font:>` tag in server text, an engine
default, or an earlier script version). Not traced.
