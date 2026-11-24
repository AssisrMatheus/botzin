# Original Botzin!!! lobby and match flow

> **Status:** Partial

The original has two distinct gathering places. `ServerListMenuGui` lists rooms and carries public chat for the selected channel. `GameLobbyGui` belongs to one game server and holds its roster, loadouts, mission and Ready controls. A player can visit the shop from the channel list. Entering a room disables the avatar/shop shortcut. See `client/ui/ServerListMenuGui.gui:189–241` and `client/gamelobby.cs:9–35`.

Script paths below start at `originals/scripts/decompiled/base/`. The diagrams follow the shipped scripts. The four archived frames are observations from earlier original-client runs. The live runs below distinguish the transitions observed on the local OpenMASE service from the other branches in the diagrams.

## What the original displayed

![Four archived game frames showing offline login, the room, mission loading and play](../../work/original-lobby-flow/original-frames.jpg)

Read across each row. The login frame displays **OFFLINE** above the login fields. The room puts a bot preview and inventory on the left, two team columns on the right, the mission preview below the model and chat along the bottom. The loading panel overlays that room. In play, terrain fills the viewport between the upper score and wind displays and the lower HUD. The saved file named `run2-ready.png` already shows play. Full frames from the earlier T-042 run: [login](../../work/t-042/run2-login.png), [room](../../work/t-042/run2-lobby.png), [loading](../../work/t-042/run2-world.png), [play](../../work/t-042/run2-ready.png). These file names identify individual states, without establishing which clicks or server responses occurred between them.

## Login, navigation and shop

```mermaid
flowchart TD
  Login -->|Online GUI initialization accepted| Main
  Login -->|Single-player offline branch| Host[Host game]
  Main -->|Choose channel| List[Server list and public chat]
  Main -->|Avatar shortcut| Shop[Shop and inventory]
  List -->|Avatar shortcut when active| Shop
  Shop -->|Back| Main
  Main -->|Settings| Options
  Options -->|Close from main menu| Main
  List -->|Create| Create[Name and optional password]
  Create -->|Host| Host
  Host --> Room[Game lobby]
  List -->|Join selected server| Room
```

- **Login.** Connect and the login fields call `TryMaseTCPConnect`. The single-player control sets `$SinglePlayer` first. While connecting, the script disables Connect, account creation, nick and password. The successful online GUI answer opens the main menu and starts the buddy connection. The offline branch directly hosts when single-player is set. See `client/ui/loginGui.gui:58–149,217–231` and `mase.cs:131–145,838–849`.
- **Main menu.** The NOVICE, ADVANCED and PRO panels pass channel numbers 1, 2 and 3. The fourth passes the G2 mission type, 888. For a numbered button, the active test is literally `allowedLevel >= UserInfo.level`. The promotion button is enabled by the promotion flag or offline mode. The separate InfoGui strip opens Avatar, buddies, options, credits, help or quit. See [difficulty rooms](difficulty-rooms.md), `client/ui/mainMenuGui.gui:21–86,102–153`, `main.cs:486–491` and `client/ui/InfoGui.gui:181–266`.
- **Shop.** Avatar opens with WEAPON selected. The other four English tabs read ARMOR, ITEM, ENGINEERING and DRONE. The catalog tiles carry an icon, description, four attributes, price and payload. A stock-tracked selection also requests item information. Owned items occupy a separate inventory, beside a model preview and attribute controls. Online Buy checks credits before asking for confirmation. The English DELETE button calls the sell handler, which asks for confirmation only for a sellable item. Save sends attribute and equipped-item changes. Back returns to the main menu. The offline Buy branch adds the selection directly to inventory, so it cannot verify an online transaction. See `client/ui/avatarMenuGui.gui:44–128,255–312,585–620,675–719,1056–1111`.
- **Channel and room selection.** The channel requests its public messages. Online channel 888 checks for an owned generation-two bot and can return to Main with a message. A row selection enables PLAY (the join handler) and clears the previous password. Double-click also joins. A locked room prompts for a password. Create pre-fills the last host name, uses a lock toggle for the password field and requires at least two trimmed name characters. Hosting sets the maximum to ten. See `client/ui/ServerListMenuGui.gui:34–85,189–241,401–437` and `client/ui/creategameDlg.gui:126–177`.

![Original background artwork for main menu, avatar shop, server list, create game, options and Esc](../../work/original-lobby-flow/surface-art.jpg)

These are six shipped background bitmaps before the engine draws buttons, list rows, text or the avatar model. Search the original English installation under `originals/game/` for `bg_menu_main.png`, `bg_avatar.png`, `bg_serverlist.png`, `bg_creategame.png`, `bg_options.png` and `bg_esc.png`, respectively.

Help and Credits each return to Main with Back. Help builds its list on wake. Credits scrolls its list and starts over at the bottom. Buddies opens a dialog with contact search, removal and private messages. The English asset sheet also identifies the visible captions PLAY, DELETE, EXIT LEVEL and EXIT GAME. See `client/ui/helpMenuGui.gui:32,72–81`, `client/ui/creditsMenuGui.gui:32,66–81`, `client/ui/buddyListDlg.gui:33–67,114–172` and the [archived menu artwork index](../../work/menu-contact.png).

## Ready, start and settings

The room initially offers one bot per player, a 15-second turn and wind on. The host can change the mission, turn time, bot count and wind, and access Kick. Each player chooses a bot and inventory, changes team and signals Ready. An invalid inventory triggers a popup. Ready is confirmed by the server, which also updates the roster indicator. The confirmed state disables Change Team. Start requires the admin, an active lobby and every connected client ready. Secure builds additionally require equal team sizes when more than one client is connected. Starting closes new connections and loads the selected mission. See `server/gamelobby.cs:1–36,143–166,314–382` and `client/gamelobby.cs:92–168,175–232,243–293,365–393`.

The creation dialog sets the maximum to ten human connections (`base/client/ui/creategameDlg.gui:159`). A new connection joins the smaller team, with a random team on a tie. A waiting player may switch to a team with fewer than five humans. A three-player room can fill its fourth seat, but cannot start a secure match while the teams are unequal. The bot-count setting gives **each human** one or two copies of their chosen bot. Four humans per team therefore start with four or eight bots per side. See `base/server/gamelobby.cs:29–30,67–68,168–200,303–340` and the secure-build check in [script research](scripts.md).

Mission setup shuffles each team’s human roster independently and builds the turn order by alternating teams. For each human, it creates the configured number of bots. The match’s side-swap flag, the map’s team and neutral spawn points, and the spawn score decide placement. When a player leaves the game, their active turn passes on, their score stays in the dropped-client list, their bots are removed, and the game checks the team outcome. See `base/server/game.cs:437–462,508–538,794–835,1062–1163`.

Options opens to Video. Its five panels cover video, audio, keys, mouse/miscellaneous and recordings. The controls initialize from current preferences, including screenshot format, output driver, volumes, sensitivity and gamma. Closing saves preferences. Main-menu Settings replaces the canvas content. In-match Settings pushes a dialog and leaves the Esc dialog underneath. The close handler checks whether AvatarTOP is active to decide whether to restore Main or pop Options. See `client/optionsMenuGui.cs:1–35,132–210,676–693` and `client/ui/ingameDlg.gui:67`.

## Esc, results and a second match

```mermaid
flowchart TD
  Room -->|Admin starts after all ready| Play
  Play -->|Release Esc| Esc[In-game dialog]
  Esc -->|Resume or close| Play
  Esc -->|Options| Settings
  Settings -->|Close| Esc
  Esc -->|Abandon and confirm during active stage| End[endMission]
  Play -->|Solo verdict requires zero remaining bots| Solo[Fim de jogo]
  Play -->|Multiplayer finish| Score[Request MASE score]
  Score -->|Score reply and complete text| Results[Results overlay]
  Solo -->|End delay| End
  Play -->|Finish schedules endMission after 10 s| End
  End --> Room
```

Esc opens on key release. Its controls include resume/close, settings, buddies, quit and leave/end. Quit asks for confirmation. EXIT LEVEL chooses a confirmation by run stage: a positive stage offers to end the mission, otherwise to disconnect. See `client/default.bind.cs:6–41,629` and `client/ui/ingameDlg.gui:33–135`.

A finish verdict schedules mission end after ten seconds. In a normal one-player DeathMatch the last bot respawns, and the single-client check overrides the round and score limits while any bot remains. The solo message below is conditional on a zero-bot verdict. See [the match flow](match-flow.md) and `server/game.cs:743–789,1251–1274`. With one initial client it displays the literal Portuguese text **Fim de jogo**. With multiple initial clients it requests MASE scoring. The reply builds rows for player, points (DeathMatch) or active bots (Survival), enemies, bonus and credits. The client collects lines, then opens a 430 × 270 scrollable overlay on receipt of `[done]`. The timer starts independently of the reply. Mission teardown returns connected clients to the room and clears each client's Ready flag, order, player count, score and kills. A second start therefore requires Ready again. See `server/game.cs:5,1301–1312,1414–1481`, `client/game.cs:27–42`, `client/ui/endGameDlg.gui:1–57`, `server/missionLoad.cs:86–119` and `server/gamelobby.cs:37–64,355–373`.

## Interaction states and languages

![Original English and Brazilian Portuguese Ready button artwork, normal, hover, down and inactive](../../work/original-lobby-flow/ready-states.png)

The room binds Ready to `menu/lobby/b04` as a ToggleButton. Both language packs supply normal grey, blue hover, blue down and embossed grey inactive artwork. English paints **READY** into the bitmap and Brazilian Portuguese paints **PRONTO**. Separate files hold message text: `MsgEndMissionTitle` is “Abandon Mission” / “Abandonar Missão” and `MsgLeaveServerTitle` is “Disconnect” / “Desconectar”. See `client/ui/gameLobbyGui.gui:107–123`, `originals/game/lang/en-us/base/client/ui/menu/lobby/b04_{n,h,d,i}.png`, the corresponding `originals/game-pt-br/lang/pt-br/` tree, `originals/game/lang/en-us.lng:241–244` and `originals/game-pt-br/lang/pt-br.lng:210–213`.

**HYPOTHESIS for the engine paint order.** The stock Torque reference picks normal at rest, highlight under the pointer, depressed while held or toggled on, and inactive when disabled. It falls back to normal for missing hover/inactive artwork and to hover for a missing down texture. This explains why pressed and persistently selected can share artwork. The game's own scripts independently establish the logical selection by applying the Ready reply and toggling the roster mark. Verifying the depressed-to-selected transition requires pointer-down, release and pointer-away frames. See `vendor/Torque-Marble-Blast-Gold/engine/gui/guiBitmapButtonCtrl.cc:106–120,139–155` and `client/gamelobby.cs:157–169,243–260`.

## Live OpenMASE walkthrough, 2026-11-24

The English run used the v1.17 working copy, GE-Proton10-34 and the local OpenMASE service described in `work/openmase-local/READY.md`. The client ran in a private Xvfb display in `botzin.slice` under the shared Proton lock. The operator used ordinary mouse and keyboard input. The PNGs are 800 × 600 captures of the game area. No console commands, memory writes or game-rule changes were used. The account was level 1 and was the only connected player in its room. Reused setup frames show [login](../../work/openmase-local/evidence/openmase-01-login.png) and the [authenticated main menu](../../work/openmase-local/evidence/openmase-03-main-menu.png).

| Action in the English client                                                  | Visible response and evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open Avatar, select G1 Guided Missile, click Buy, then No                     | The default Weapon tab showed the catalog, avatar and inventory. The dialog named the exact item. No dismissed it, and selecting Armor replaced the catalog. [Avatar](../../work/original-lobby-flow/en/01-avatar.png) · [Buy confirmation](../../work/original-lobby-flow/en/03-buy.png) · [Armor](../../work/original-lobby-flow/en/04-armor.png)                                                                                                                             |
| Open Options, visit each tab, click Back                                      | The captions were Video, Audio, Keys, Mouse and Games. Games displayed Recorded Games. Back restored the channel chooser. [Video](../../work/original-lobby-flow/en/05-video.png) · [Audio](../../work/original-lobby-flow/en/06-audio.png) · [Keys](../../work/original-lobby-flow/en/07-keys.png) · [Mouse](../../work/original-lobby-flow/en/08-mouse.png) · [Games](../../work/original-lobby-flow/en/09-games.png) · [Back](../../work/original-lobby-flow/en/10-main.png) |
| Enter Novice, click Update, then click the first grid cell                    | The client joined public chat room 1. The master replied with zero servers on both queries. The grid stayed empty after the click. A populated row, selection and guest join require another advertised room. [Channel](../../work/original-lobby-flow/en/11-channel.png) · [After the click](../../work/original-lobby-flow/en/12-row.png) · [Client events](../../work/original-lobby-flow/en/events.txt)                                                                     |
| Open Create, click the password lock, click it again, create the default room | The dialog displayed BOTZIN SERVER. The lock lit on the first click. The host entered the room on white with G1 Babyboy, four equipped items, 5/10 cargo, wind enabled, one bot, 15 seconds and Brave River. [Create](../../work/original-lobby-flow/en/13-create.png) · [Lock](../../work/original-lobby-flow/en/14-lock.png) · [Host room](../../work/original-lobby-flow/en/16-room.png)                                                                                     |
| Change team, Ready, move away, click Team, then Start                         | The roster moved to red. Ready turned the roster text green. Team was greyed and clicking it left the player on red. Start loaded Brave River. [Red team](../../work/original-lobby-flow/en/17-team.png) · [Disabled Team](../../work/original-lobby-flow/en/22-disabled.png) · [Loading datablocks](../../work/original-lobby-flow/en/25-esc.png)                                                                                                                              |
| Release Esc, open Options, Back, Cancel                                       | The five buttons read EXIT LEVEL, EXIT GAME, BUDDYLIST, OPTIONS and CANCEL. Options opened Video. Back exposed the Esc dialog over the running match, and Cancel restored play. [Esc](../../work/original-lobby-flow/en/27-esc.png) · [Options](../../work/original-lobby-flow/en/28-esc-options.png) · [Back](../../work/original-lobby-flow/en/29-back-esc.png) · [Cancel](../../work/original-lobby-flow/en/30-resume.png)                                                   |
| Lose the solo bot in deep water                                               | Chat reported the death, the red score fell and the bot respawned. The game continued after four deaths, at −8 points. See the [first death](../../work/original-lobby-flow/en/35-view.png), [score after four deaths](../../work/original-lobby-flow/en/38-abandon.png) and `server/game.cs:742–789,1251–1274`.                                                                                                                                                                |
| Esc, Exit Level, Yes, Ready and Start again                                   | The dialog asked “Do you want to leave this mission?” Yes returned the host to red in the same room with “waiting...”, Team enabled and Start grey. Ready again enabled Start and the second match opened at 0–0 with one bot. [Confirmation](../../work/original-lobby-flow/en/38-abandon.png) · [Returned room](../../work/original-lobby-flow/en/39-room-return.png) · [Second match](../../work/original-lobby-flow/en/44-restarted.png)                                    |

The second Ready sequence distinguishes pointer input from the server response. At [rest](../../work/original-lobby-flow/en/39-room-return.png), Ready was grey. On [hover](../../work/original-lobby-flow/en/40-hover.png) and while [held](../../work/original-lobby-flow/en/41-held.png), it was blue and the roster still showed “waiting...”. After [release and moving the pointer into the empty team column](../../work/original-lobby-flow/en/42-selected-away.png), Ready stayed blue, the roster switched to “ready”, Team became embossed grey and Start became legible. These captures establish the visible states of this control. The stock engine fallback order above remains a hypothesis.

### Brazilian Portuguese host and multiplayer limits

A second, sequential launch used the same executable, localhost service, GE-Proton prefix and seeded account. Its separate working copy under `work/original-lobby-flow/pt-client/` added the original Brazilian Portuguese language tree and `lang.bin`. The launcher changed only its game directory and passed `-lang pt-br`. The host began on red. The main menu showed NOVATO and TORNEIOS, the room called the map RIO BRAVO, and the roster changed from orange “aguardando” to green “pronto”. PRONTO remained blue with the pointer away and TIME became grey. In both locales, the 72 × 22 Ready rectangle at (650, 444) was pixel-identical between hover and held at the same pointer position. [Main menu](../../work/original-lobby-flow/pt/01-main.png) · [Rest](../../work/original-lobby-flow/pt/06-host.png) · [Hover](../../work/original-lobby-flow/pt/07-hover.png) · [Held](../../work/original-lobby-flow/pt/08-held.png) · [Selected, pointer away](../../work/original-lobby-flow/pt/09-selected-away.png)

Both runs exercised the native client and its listen server against a local emulator. The Portuguese client received a one-entry master reply after the English host had exited. Its channel grid still displayed no playable row in the captured frame. A master reply count alone does not establish an available peer. Neither run had a guest or an opposing human player. [Channel grid](../../work/original-lobby-flow/pt/04-room.png) · [Portuguese client events](../../work/original-lobby-flow/pt/events.txt)

The shipped client sends MASE score request 18 and processes answer 20. The local OpenMASE revision `d28c7d8` declares both types, but its MASE request dispatcher has no ScoreRequest case. The default branch logs the incoming payload. Its separately declared ScoreAnswer composer emits BroadcastAnswer. This is a source finding about the emulator. There was no multiplayer score exchange in either capture, so reply latency, the results overlay and guest controls remain unobserved. See `mase.cs:9–10,161–164,774–792`, `vendor/Botzin.OpenMASE/src/main.go:163–319`, `src/protocol/defs.go:34,79` and `src/protocol/packets/game.go:9–21` under that vendor tree.

After ending the Portuguese mission through [the localized confirmation](../../work/original-lobby-flow/pt/13-abandon.png), the host [returned to the room](../../work/original-lobby-flow/pt/14-return.png). Voltar issued a [server search](../../work/original-lobby-flow/pt/15-leave.png). The channel Avatar shortcut opened [Shopping](../../work/original-lobby-flow/pt/25-avatar.png) and Voltar from Shopping restored the [main menu](../../work/original-lobby-flow/pt/26-after-shop.png). The main strip also opened the empty [Amigos dialog](../../work/original-lobby-flow/pt/20-buddies.png), [Créditos](../../work/original-lobby-flow/pt/21-credits.png) and [Ajuda](../../work/original-lobby-flow/pt/22-help.png).

No solo “Fim de jogo” message appeared. Normal solo DeathMatch respawn accounts for the continued play. Neither the English nor Portuguese Exit Level confirmation requested scoring. The verified restart is the explicit end-mission path.

```mermaid
flowchart LR
  Room[Host waiting] -->|Ready and Start| First[Brave River]
  First -->|Deep water| Respawn[Score falls and bot respawns]
  Respawn -->|Esc then Exit Level then Yes| Returned[Same room, waiting]
  Returned -->|Ready again| Ready[Team disabled and Start enabled]
  Ready -->|Start| Second[Brave River, score 0–0]
```
