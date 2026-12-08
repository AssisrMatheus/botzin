# Classic out-of-match menus

> **Status:** Partial

## Control layout

Numbered inventory illustrations, shop tiles, mission banners and bot preview portraits use the original PNGs at Classic texture quality. Other texture settings use the reviewed PNGs at the same layout dimensions. Their image elements request lazy loading and asynchronous decoding. Both locale routes use the shared catalog artwork.

The browser tab shows the localized room list, waiting, ready, in-match or results status ahead of the game name.

The Avatar shop draws each 159 × 160 purchase tile with the active language’s `avatar/slot01` bitmap from `BuyItemBtn`. Its normal, hover and pressed frames contain the stat icons and the cargo and credit captions. The selected item keeps the pressed frame. The item illustration occupies the original 83 × 83 slot at (5, 6).

The shop describes the ten weapon classes in section 5.1 of the archived English and Portuguese FAQs. Hovering a documented weapon displays its published attack, range, weight and description in the page language. The hint follows the pointer and anchors to the tile on keyboard focus.

The progress control's profile selects its gauge. The lobby cargo gauge uses the four colour bands of
`bulkprogress.png` across twenty square-ended segments. Avatar attribute gauges use the blue columns of
`avatarprogress.png`. Both fill the original borderless control rectangle (`customProfiles.cs`,
`gameLobbyGui.gui` and `avatarMenuGui.gui`).

The shared Options menu exposes Video, Audio, Keys and Misc in the lobby and during a match.

The Misc panel adds one port-only row below Sensitivity: Precision. The original has no such control (`optionsMenuGui.gui:652-720` declares only the Sensitivity row), so the shell injects it into `Miscpanel` (`precision-row.ts`) 40 units below the original row: the caption at x 262, y 109, the dec and inc arrows at x 404 and 736, y 109, and a meter at x 429, y 111 (302 × 16). The caption is the localized `Precision` in dark navy Ozone capitals, matching the painted SENSITIVITY label. The arrows reuse the `options/dec` and `options/inc` art and step the `precision` device preference by 10 percentage points like Sensitivity, clamped to 10..100; the meter only shows the value and, like the Sensitivity meter, is not clickable. The default is 50. Precision is the share of the mouse and pad look sensitivity kept while the precision binding is held during aiming. The row shows in the lobby and the in-match Options, wherever Misc shows.

The 187 × 136 room card uses the active language’s `serverlist/bs01` normal, hover and pressed bitmaps. A selected room keeps the pressed face. The room name, map, player count, turn time and bot count occupy the text slots in `dynamicObjectsGui.gui`’s `ServerListServerBtn`. The mission preview overlays the 80 × 60 map window, with `lock_n.png` above it for password-protected rooms.

The server list omits the original Update button (`ServerListMenuGui.gui:41-58`, command `ServerListMenuGui.queryServers();` at x 478): the room list refreshes itself ([directory spec](../networking/classic-directory.md#directory-and-room-membership)). Back (x 382 in the original) takes the Update slot at x 478, so the bar reads empty, empty, Back, Create (x 574), Play (x 670). `server-list-bar.ts` hides the control by its command and moves Back by its command, with no hard-coded indexes.

A host sees room setting edits immediately. While the directory acknowledges an edit, unrelated controls keep their enabled state and keyboard focus. Further edits use the displayed values. Ready waits for the latest settings to be acknowledged, and a rejected update restores the directory values.

The browser presents the original client's 800 × 600 menu frame. The Rust asset pack reads nested GUI declarations in source order. Each control keeps its enclosing control's index, source line, class, name and fields. Coordinates are relative to the enclosing control. Unnamed siblings are distinct controls. The shell maps original commands to explicit actions and renders localized text and interactive DOM elements on the shared UI layer. Black fills the margins around the centered menu frame. Only the menu frame scales. Match rendering has its own preset.

Classic uses the match HUD's component architecture. Shared controls and surfaces live in `packages/ui` as pure Solid components. Interactive controls compose the installed ui-sdk Solid primitives. Tailwind utilities, cva recipes and design-system tokens supply their appearance. Each component has a mirrored Storybook story and a server-rendering case. The shell binds localized content, original control geometry, actions and session state. Classic menu components do not introduce standalone stylesheets.

A fixed button caption uses its original font size while it fits. Longer captions scale uniformly inside the available text area after padding and icons, including after a locale or viewport change.

Classic dialog title bars show the 15 × 15 X from `menu/buddylist/b03`. Its accessible name uses the active language. In `findContactsDlg.gui`, the 284-unit Add Friend panel inherits the 400-unit message box’s x=380 placement. The port corrects that overflow by keeping the X five units inside the panel’s right edge, at local x=264 and y=5. The bottom Close action keeps its localized caption.

Classic notices center the original 400 × 178 message-box frame in the menu. The blue display holds the message, and the lower strip holds the actions. The X and Escape dismiss the notice. The top-bar Exit runs `quit();` (`base/client/ui/InfoGui.gui:266`), which quits the original. The port is a browser tab, so Exit does what Back does from wherever the player is: it closes an open shell dialog or notice first, then runs the open screen's own Back control (`go_back`, `packages/classic-menu/src/state.rs`), so side effects match. The Create dialog closes, the room list, Avatar, Options, Credits and Help return to the main menu, and the lobby leaves its room through the session. Only on the main menu with nothing open does Exit close the tab; a tab the page did not open refuses that, so the page then navigates to `about:blank`. In a match, Exit Game asks the original localized quit question (`ingameDlg.gui:135`). Confirming Exit Game reserves the multiplayer seat and closes the tab, with the same blank-page fallback. Exit Level uses the separate mission prompt.

The free shop adds or removes the selected item immediately. The original offline buy path also adds directly. Online purchases and all permitted removals originally asked for confirmation. The port skips the removal prompt because players can reacquire the item for free (`base/client/ui/avatarMenuGui.gui:1078–1111`). Inventory restrictions still report the reason an action failed.

The English and Brazilian Portuguese lobby backgrounds have different blue fields beside the painted AVATAR heading. The selector fits the active background, and a sandbox badge reserves space beside the room title. The HT, ST, IQ and DX numbers on guns have independent origins. In the room they start at x 79, 103, 127 and 151. In Avatar they start at x 75, 95, 118 and 137. The shop puts those same four readings in a right-aligned column ending at x 147, at y 10, 31, 53 and 74. These coordinates are relative to the item button. Inventory names and categories use Ozone, and their stat values use 04B_03, following `dynamicObjectsGui.gui` and the corresponding `customProfiles.cs` declarations.

Avatar exposes all ten playable bots without a purchase. Clicking a bot row or either preview arrow changes the selection. Avatar and lobby previews loop the original idle clip on a black background. Dragging turns the camera around the bot; switching bots restores the front view.

The private local input is the original client GUI directory. Run `pnpm --filter @botzin/asset-pack start menu-layout` to produce `work/converted/client/ui/menu-layout.json`. This file records declarative controls. Script-created rows, inventory entries and button availability depend on live session data.

`CreateGameDlg` includes a localized Sandbox mode toggle (`Sandbox mode` / `Modo sandbox`, unchecked by default on each open) in its lower-left bevel slot. Rooms created in Sandbox mode display a localized visual badge on their channel listing card (`ServerCard`) and in the pre-match lobby header (`GameLobbyGui`) for both host and guest across rounds. Normal rooms omit the badge.

## CPU seats in the room

[CPU players](../game/cpu-players.md#room-screen) (ADR 0061). Under each team's players and CPU rows, the host sees the **Add CPU** card while that team has a free slot (players and CPUs together fewer than five). It has the size and art of a player card, dimmed like an empty slot, with the label `Add CPU` and no other text. A click turns the card into three rows, **Novice**, **Advanced** and **Pro**, inside its own rectangle (no popup), at once with no fade; choosing one adds a CPU to that team (`RoomAddCpu` in `packages/ui/src/menu/room/`, wired by `RoomVisuals.tsx` and `MenuContainer.tsx`). A CPU row is a player card named `CPU <n> (<difficulty>)`, numbered per room in list order, always ready, with no stats; the host's row has a `×` remove control (`Remove CPU`). Guests see the rows and never the card or the control, and nobody sees either while a round is running. No instruction text or glyph legend is drawn. The start check is the directory's: CPUs count for the equal-teams rule, and the local Start button still needs only the host's own ready state and valid loadout (`can_start` reads the local seat alone).

## Menu audio

The guest menu streams the original `bgm/theme.ogg` on the music channel. It retries playback on user activation when browser autoplay is blocked. Navigation between screens preserves the loop. Entering a match releases the soundtrack to the match, and returning to the menu restarts the theme. The original selects the alternate G2 theme only after a MASE promotional login (`base/main.cs:4`, `base/mase.cs:465`, `base/client/ui/mainMenuGui.gui:117–120`).

Enabled buttons use the original `buttonOver.wav` on pointer entry and activation. The original profile assigns it to hover and leaves button-down empty (`base/client/ui/defaultProfiles.cs:33–34`). Activation reuses the recording for click, touch and keyboard feedback. The master and effects sliders set its gain. Changing a volume plays the original `testing.ogg` on that channel without overlapping another preview (`base/client/optionsMenuGui.cs:621–642`). Mute applies to all three sounds. The master, music and effects bars start at 25% on a fresh profile and keep saved values. Clicking or dragging anywhere on one of these bars sets that percentage from the pointer position (0 at the left edge, 100 at the right); the arrow buttons beside each bar keep stepping through the WASM menu.

## Credits

The Credits control opens the original localized list from `base/client/dynamicTexts.cs`. The English and Brazilian Portuguese lists include all 117 rows in authored order. The first scroll lasts 80 seconds. Subsequent passes take 50 seconds using the distance and reset from `base/client/ui/creditsMenuGui.gui`. Back returns to the opening menu.

- **Rows.** `createCredits` adds 25 `"."` rows from one loop, then 92 rows: the game and its sites, the G2 crew, the G2 logotype, the G1 crew, the personal thanks and the special thanks. `asset-pack menu-layout` expands the loop. It resolves each `$Str::DynTexts*` from the locale's `.lng` file. Both lists keep the original's spacing and the indent of `'Furious'`.
- **Portuguese text.** The Portuguese table (`originals/game-pt-br/lang/pt-br.lng`) is v1.16. It translates every credit except the three v1.17 headings `DynTextsGeneration01`, `DynTextsGeneration02` and `DynTextsLogo`. Those three rows keep the original English text from `en-us.lng`; no Portuguese for them exists in the original. The v1.16 Portuguese engine had its own one-crew list without them (`work/t-423/strings_ptbr.txt` around `0x3f1a91`).
- **Layout.** The list sits in the original's 740 × 358 slot at 21,199, over the locale's `bg_credit` art. `GuiBotzin01bTextProfile` is Tahoma Bold 14 in black. Its cache cell is 14 high (`Tahoma_Bold_14.gft`), so a row is 16 (`GuiTextListCtrl`, cell height + 2). Text starts 4 in from the row's left edge. The browser draws the face at 12 px, where `= LEONARDO DE ABREU BRANCO =` measures 214.75 against the cache's 215 advance (`--game-typo-credits-size`).
- **Scroll.** The list moves up linearly by `rowCount × 20 + 350`. That is 2690 for 117 rows, which carries the 1872-high list past the top before each restart, as the original does. When a pass ends, the list returns to the top and starts the next pass. Leaving the screen and coming back restarts the 80-second pass (`CreditsMenuGui::onSleep`).
- **Pointer and keys.** The row under the pointer is drawn in `GuiDefaultProfile`'s `fontColorHL` (32 100 100). A clicked row is selected, filled with `fillColorHL` (220 220 220) across the widest row plus 8. With the list focused, the arrow keys move the selection, as `GuiTextListCtrl` does. The original binds no Escape on this screen. Back is the screen's own button (`Canvas.setContent(mainMenuGui)`), and it can be reached with Tab and activated with Enter.
- **Accessibility.** The list is a labelled listbox. Blank rows still take a click but are hidden from screen readers.

## Lobby invites

Any seated player can use **Share**, an icon button drawn in the room name's dotted style at the right end of the room name in the pre-match lobby (its accessible name is the localized "Share"; the sandbox badge sits just left of it). The clipboard link opens the room's directory listing on the same client, simulation and channel. A fresh browser creates its usual guest profile and joins an open room directly. A locked room asks for its password. The link includes the sharing seat’s nickname, the localized map name and the number of human players seated when Share was pressed. The public game route uses those values for its localized invitation title and description. The card image is the same mission banner and texture quality shown inside the lobby. A public, read-only image route serves that PNG from the client’s pinned asset bundle. Joining still uses the directory’s current admission rules. If clipboard access fails, the player can select and copy the displayed link. A browser already holding a seat resumes it and explains when the invite targets another room.

## Match return

If the directory reports that the room expired while the tab was disconnected, the client closes the match and returns to the channel listing.

The public match address contains the client version and the directory round ID in `match`. The admitted player receives kit, teams, rules and seeds from the directory over HTTPS POST. Reload restores the assignment with the saved seat.

A match entered through the menu supplies its HUD bus to its menu owner. A lone room owner who is ready may start from the room's Start control on either team; the round runs locally without waiting for a peer, omits the reconnect notice on reload, and reopens the same room on Exit Level or round end with Ready cleared and room settings, mode and kit preserved. Escape opens the original in-game dialog on key release. Opening a menu releases pointer lock and clears held and queued gameplay input. The menu owns keyboard, mouse buttons, mouse movement and scrolling through Options and confirmations until the last panel closes. A restored multiplayer match shows the reconnect notice and accepts Escape while waiting for its first simulation frame. In a multiplayer round, Exit Level returns the player to the lobby. Start reclaims the same seat for up to 150 seconds. The remaining players keep playing, including during host transfer. The results rows come from the match HUD and use the tab stops from `base/server/game.cs:1427–1436`. The original ten-second end delay returns the participants without another click. Before tick 0 of a ranked match the menu sends the seat's `match/rank-key` registration to the room directory and never waits on it ([`classic-directory.md`](../networking/classic-directory.md#ranked-key-registration), T-528). The Bonus and Créditos columns come from the room directory's answer to the ranked match report: 0 until it arrives or for a match that awards nothing, and an answered award shown pending as `(+21)` ([`match-report.md`](../networking/match-report.md#results), T-528). Direct match URLs continue to open the match shell independently.

The results panel occupies the original 430 × 270 border control at (175, 165) in the 800 × 600 menu frame. The black fill has alpha 100/255 and the player-list frame has a clipped lower-right corner and a dark foot (`endGameDlg.gui`, `customProfiles.cs:67–70`, `hudfill.png`). The first label begins at the 5% margin. The next four columns begin at text-control offsets 130, 190, 250 and 310. The cached Arial Bold 25, Arial Bold 14 and Lucida Console 12 fonts have 24-, 14- and 12-pixel line cells. The title markup leaves one blank title line before the headings. The text scrolls vertically when it exceeds the panel.

In a sandbox room (solo or multiplayer), any seated player can open **Esc → Sandbox**. The controls use the match's roster and loaded content. Players can add or remove bots, grant weapons, drop supplies by a selected bot, choose the next player or repeat a turn. The normal room's Escape dialog omits these controls. Sandbox rounds are ineligible for ranked validation.

## Chat markup

Sent global and room chat lines render inline Markdown ([ADR 0059](../../adr/0059-chat-markdown-parser.md)). Typing is
unchanged: the field is plain text, with no toolbar and no preview, and the directory stores and returns exactly what
was sent, within its 240-character bound. Only the transcript renders it. Global lobby chat renders in the channel
lobby's bottom blue transcript (`ServerLobbyChatList`), while nicknames and match chat stay plain.

| Typed                                                             | Shown                                                       |
| ----------------------------------------------------------------- | ----------------------------------------------------------- |
| `**strong**`                                                      | **strong**                                                  |
| `*emphasis*` or `_emphasis_`                                      | _emphasis_                                                  |
| `~~strike~~`                                                      | ~~strike~~ (one tilde stays literal)                        |
| `` `code` ``                                                      | `code`, its content literal (no markup, no colour inside)   |
| `[label](https://example.com)`                                    | a link labelled _label_                                     |
| `<https://example.com>`, `https://example.com`, `www.example.com` | a link showing the address; trailing punctuation stays text |
| `[color=#RRGGBB]text[/color]` or `[color=#RGB]…[/color]`          | _text_ in that colour                                       |

- Pieces nest: `**bold *and italic***`, colour around formatted text, formatting inside a link label. Colour tags pair
  only inside one element, so `[color=#f00]**a[/color]**` stays literal.
- Links open in a new tab with `rel="noopener noreferrer nofollow"`. Only absolute `http:` and `https:` targets become
  links; `javascript:`, `data:`, `mailto:`, relative and protocol-relative targets show as typed.
- Literal input: block syntax (headings, lists, quotes, fences), raw HTML, images, unmatched delimiters, unknown colour
  values and empty or unpaired colour tags show exactly as typed. A backslash escapes a delimiter or a colour tag.
- Nothing is inserted as HTML: every string becomes a text node, and the colour reaches CSS only as a validated hex
  value in `--chat-color`.

The recent news panel opens with a welcome in the player's language. It shares the bulletin with the match HUD and uses inline colour markup for the red game name.

## Touch-only small screens

A touch-only device (no mouse, trackpad or pen; `apps/game/src/shell/touch/touch-only.ts`) keeps the same menu art,
control positions and flow. Desktop, every device with a fine pointer and every touch screen at least 480 px on its
short side keep the contained 800 × 600 frame unchanged. Only a very small touch-only stage changes:

- **Landscape, height under 480 px:** the frame scales to the stage's width (`frameFitWidth`,
  [the Classic frame](behaviours.md#the-classic-frame)) and the stage scrolls vertically with native touch panning.
  844 × 390 gives scale 1.055 and 243 px of pan. A notice or dialog that opens scrolls the frame's centre into view.
- **Portrait, width under 480 px:** the contained frame stays under a rotate hint.
- A match mounted from the menu sits outside that scroller.

On every touch-only stage, taps act without delay and without double-tap zoom, page pinch is blocked, lists, logs and
text areas scroll natively and keep their overscroll, controls show no iOS callout, tap highlight or text selection
(fields and selectable text keep selection), the stage follows the dynamic viewport height, and a focused text field
is scrolled to the centre of what the on-screen keyboard leaves visible (`--touch-keyboard` shortens the scroller).
A 500 ms finger press on a control with a `title` shows that title in a tooltip until the finger lifts, and the held
press does not activate the control. Every touch rule sits under `html[data-touch-only]`, and the menu loads its
touch chunk (`shell/touch/menu-touch.ts`) only on a touch-only device.

## Login screen

`LoginScreen` (`packages/ui/src/menu/LoginScreen.tsx`) is the original `loginGui.gui` as a pure 800 × 600 form over `bg_login.png`. Coordinates are measured from the Portuguese art (listed in the file's header comment). Display-coloured boxes hide the baked LOGIN, SENHA and LEMBRAR SENHA labels, and the localized labels use the dotted heading face. It has four modes:

- Login: row 3 is the remember-me checkbox, and the display carries a FORGOT PASSWORD? link.
- Register: row 3 is the confirm-password field, and a required E-MAIL row sits at the foot of the big display. After registering, the screen returns to login with the "check your e-mail" notice ([accounts](../networking/accounts.md#e-mail-verification)).
- Forgot: the username only.
- Reset: the username from the link, read-only, then the new password twice.

The big display shows the status line (a failure, or `Conectando...` while a request runs) above the message of the day, where the
original showed its news (owner, 2026-11-28). In forgot and reset modes that space holds the mode's own short copy
instead. The captcha slot holds the Turnstile widget, which shows only when
Cloudflare asks for an interaction. The strip reads NEW ACCOUNT, LOGIN, GUEST in login mode and BACK, then CREATE, SEND or SAVE, then GUEST in the other modes. Enter submits LOGIN or CREATE while the form is valid and idle. The status line is white bold, like the original's `LoginGUIStatus` text. The labels, the remember-me caption and the forgot link use the art's black Ozone pixel face (8 px capitals, regular weight). No instruction text is drawn. `GuestIcon` is the dot-matrix guest glyph on the Share icon's grid. `NicknameEditor` takes an optional `account` action that fills the strip's free segment.

The container (`apps/game/src/shell/classic-menu/LoginContainer.tsx`) draws the Portuguese v1.16 art in both
languages (owner, 2026-11-28). When the account service does not answer `GET health`, the word OFFLINE is never drawn (owner, 2026-11-28): LOGIN and
CREATE then stay disabled; GUEST always works. While a request runs the display reads the original's
`Conectando...` status in the page's language. A failed attempt shows its reason in the display. The top bar marks a
guest with `GuestIcon` beside the nickname. The nickname editor offers LOG IN to a guest outside a room and LOG OUT to
a logged-in player ([accounts](../networking/accounts.md)).

## Onboarding

A player whose local profile has not chosen a starting experience sees `OnboardingScreen`
(`packages/ui/src/menu/onboarding/`) over the menu before anything else: after LOGIN or GUEST on the login screen, and
also on a page that skips the login screen, such as a room link (owner, 2026-12-02, T-549). The menu behind it is inert
until a choice is made. It never opens during a match or over the login screen, and a spectator never sees it. It also
never opens on the WebGL 2 fallback, which draws Classic only
([renderer backends](../game/engine/renderer-backends.md#the-webgl-2-shell)). The screen is drawn in the Credits screen's place: the top bar stays (inert), and the locale's
`bg_credit` frame sits at 0,158 with its baked title covered by the frame's own metal and no Back button. One heading
and two cards, Classic and Modern, are centred in the list's 740 × 358 slot at 21,199. Each card has a title, a
thumbnail, a description, a list of starting settings and its own button; only the button chooses.

| Choice  | Video settings (`playerVideoSettings`)                                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classic | Every setting at its `classic` level: the same write as the Options screen's "Classic settings" button                                                                                                        |
| Modern  | Every setting at its `medium` level and every effect switch on, except geometry detail 2, resample sharpness 0.2, bloom intensity 0.15, dynamic resolution off and motion blur 0. The frame limiter stays off |

A profile with no saved graphics settings, such as a spectator or a room-link guest who never saw the screen, plays
with the Modern values (owner, 2026-12-02). Nothing is saved for it, so a later choice or any Options edit takes over.
A debug page (`?debug`) keeps the renderer's Classic start.

Both choices leave Foot IK on. Classic stores Positional audio off and Modern stores it on (T-554). A choice is one settings transaction (`applyPlayerGraphicsSettings`), then the profile
field `onboarding` records it, and the screen never opens again for that profile. When the browser refuses storage,
the choice holds for the page. A profile without the field takes the device-wide key `botzin.onboarding.v1` as its
answer; the browser harnesses set it, so they play as a player who already chose. Camera settings are not changed.

The two thumbnails (`apps/game/src/shell/classic-menu/onboarding/classic.webp`, `modern.webp`) are frames of the port
itself, without the HUD: one posed scene on the world_1 bridge (Bot1 with the double cannon and a shield and a
repair drone, the blimp behind), captured once per choice with that choice's settings.

## Account standing and the room gate

For a logged-in player, InfoGui's points and ranking come from the account's committed standing (ADR 0062): points
shown as `max(0, points)` with the pending sum in brackets (`612 (+18)`), and the rank (`—` when unranked); a guest
keeps the local values. The NOVICE, ADVANCED and PRO buttons keep the original rule, a room opens only when its
`allowedLevel` is at least the player's level (`script:base/client/ui/mainMenuGui.gui:131-147`). Unlike the original,
a closed room's button stays clickable and opens the menu notice explaining the player's level, the highest level the
room takes and the rooms still open (owner, 2026-11-30). The directory enforces the same rule from the account
service's seat ticket and answers `level_restricted`, shown as the generic level notice
([classic directory](../networking/classic-directory.md)). Room cards show each player's patente badge
(`level_0N.png`) and rank, and CPU cards Novice `level_01`, Advanced `level_05`, Pro `level_09`.

## Rank

The top bar's fifth button is **Rank**, not Help (owner, 2026-12-02): it opens the screen that was the Help screen
(`helpMenuGui`, same `bg_help` background, the 764 × 358 slot at 21,199, the same Back button) and fills the slot with the
ranking instead of the help text (`MenuAction::OpenHelp` and `MenuScreen::Help` keep their names in the state machine).
The original's help list is no longer shown. [ADR 0063](../../adr/0063-rank-screen-virtual-list.md).

The two borderless columns sit within the blue inset of the Help artwork. Standing labels wrap in the narrower left column.

- **Left half.** The player's patente badge, enlarged from the room card's 13 × 34 art by whole steps so its pixels stay
  square, beside the shared position, the name and the points (`max(0, points)`); under it the next patente's badge with
  the points still missing, absent at the top badge. A guest sees the first badge and a short log-in line, a signed-in
  player with no committed match the first badge and "Unranked".
- **Right half.** One full-height listbox of everyone ranked, one 60-unit row each (position, badge, name, points, lifetime matches, wins, losses and win percentage among tracked outcomes), virtualized
  with TanStack Virtual's core. It opens with the player's row in the middle; pages of 50 load as rows come into view
  above and below ([accounts](../networking/accounts.md#progression), `ranking?around=me` then `ranking?offset=`), and a row
  whose page is on the way is a skeleton, so the scrollbar never moves. The player's own row is in the accent colour.
  Arrow keys, Home, End and the page keys move the keyboard row; the list takes focus with Tab.
- **Hover and focus card.** The row under the pointer, or the keyboard row, shows its **room player card**
  (`RoomTeamRoster`, `bare`): the red team card with the name and the patente badge only, no ready mark, ranking number
  or stats. It sits in a reserved 163 × 42 slot under the standing, so showing it moves nothing.
- **States.** Loading shows skeleton rows; a failed first load shows the message and Try again; an empty ranking shows
  its message. A guest reads the same live ranking from the top. No instruction text is drawn.

The pure board is `RankBoard` (`packages/ui/src/menu/rank/`), fed by `RankContainer`
(`apps/game/src/shell/classic-menu/`), which owns the account calls and the page cache (`rank-pages.ts`).

## Covers

- `packages/ui/src/menu/rank/` draws the Rank board; `RankBoard.test.tsx` checks centring, windowing, the hover card, states and server rendering.
- `apps/game/src/shell/classic-menu/RankContainer.tsx` loads the ranking; `RankContainer.dom.test.tsx` checks the first page, lazy paging, the guest and the failure; `rank-pages.ts` holds the page arithmetic (`rank-pages.test.ts`).
- `packages/ui/src/menu/LoginScreen.tsx` draws the login and register form; `LoginScreen.test.tsx` checks it.
- `packages/ui/src/menu/GuestIcon.tsx` draws the guest glyph; `GuestIcon.test.tsx` checks it.
- `packages/ui/src/menu/onboarding/OnboardingScreen.tsx` draws the onboarding screen; `OnboardingScreen.test.tsx` checks it.
- `apps/game/src/shell/classic-menu/OnboardingContainer.tsx` supplies its text and art and applies the choice
  (`onboarding/experience.ts`, `onboarding/art.ts`); `OnboardingContainer.dom.test.tsx` checks both choices.
- `apps/game/src/shell/classic-menu/LoginContainer.tsx` holds the login screen's state.
- `apps/game/src/shell/classic-menu/login-screen.dom.test.tsx` checks the first screen, the absent service, guest play and a
  refused login.
- `apps/game/src/shell/touch/menu-fit.ts` chooses the menu frame's fit on touch-only small screens.
- `apps/game/src/shell/touch/menu-touch.ts` gives the menu native touch.
- `apps/game/src/shell/touch/keyboard.ts` keeps a focused field above the on-screen keyboard.
- `apps/game/src/shell/touch/long-press.ts` shows a control's hover tooltip on a long press.
- `apps/game/src/shell/touch/touch.css` holds the menu's native touch rules.
- `apps/game/src/shell/classic-menu/menu-audio.ts` plays the original guest theme and control sounds.
- `apps/game/src/shell/classic-menu/menu-audio.dom.test.tsx` checks playback, gain and button event routing.
- `apps/game/src/shell/leave-guard.ts` asks before the tab is left and bypasses it for the page's own navigations.
- `apps/game/src/shell/leave-guard.test.ts` checks the prompt, the bypass, the frame skip and the tab close.
- `apps/game/src/shell/classic-menu/exit-back.dom.test.tsx` checks the top-bar Exit against each screen's Back.
- `tooling/asset-pack/src/menu_layout.rs` extracts the control trees.
- `tooling/asset-pack/src/menu_text.rs` resolves the Help and Credits rows per locale.
- `packages/ui/src/menu/room/RoomShareButton.tsx` draws the dot-matrix Share icon button beside the room name.
- `packages/ui/src/menu/CreditsList.tsx` draws, selects and scrolls the Credits list.
- `apps/game/src/shell/classic-menu/precision-row.ts` injects the port-only Precision row into the Misc panel.
- `apps/game/src/shell/classic-menu/server-list-bar.ts` hides the original Update button and moves Back into its slot.
- `apps/game/src/shell/classic-menu/server-list-refresh.dom.test.tsx` checks the server-list bar and the focus, visibility and hidden-tab refresh rules.
- `apps/game/src/shell/classic-menu/credits.ts` gives the Credits scroll from the original scripts.
- `packages/ui/src/text/FitLabel.tsx` fits localized captions to their available text area.
- `packages/ui/src/menu/` places DOM controls in source order.
- `packages/ui/src/menu/chat-markup.ts` parses a sent chat line into its allowlisted inline pieces.
- `packages/ui/src/menu/ChatMarkup.tsx` renders those pieces; `ChatTranscript.tsx` opts in with `markup`.
- `apps/game/src/shell/classic-menu/` binds the control trees to Rust, guest discovery, global and room chat, the match and the score table.
- `apps/game/e2e/classic-menu.ts` exercises two localized sessions.
- `apps/game/e2e/local-player-profile.ts` exercises saved identity, inventory and settings across tab lifetimes.
- `apps/game/src/engine/graphics-benchmark.ts` selects and verifies the settings on both maps.
- `apps/game/src/scenes/match/benchmark-bridge.ts` warms and measures the visible match.
- `apps/game/src/engine/player-graphics.ts` validates and applies the production settings allowlist.
- `apps/game/src/debug/option-bindings.ts` resolves pre-match debug choices against live scene bindings.

## Running the browser flow

Build the classic menu WASM with `pnpm --filter @botzin/classic-menu build`, then run `pnpm --filter @botzin/asset-pack start menu-layout`. The local game host serves the generated GUI and localized art at its private development asset route. A private static host can serve the generated menu files under the URL set in `PUBLIC_BOTZIN_MENU_ASSETS`. The versioned game and simulation assets still follow the normal game setup.

Run `pnpm --filter @botzin/game dev` and open `/en/game/` and `/br/game/` in two independent browser profiles. Enter the same channel, create a named room in one profile and select it in the other. Both players can set up their kits and vote Ready. The host selects the mission, wind, bot count and turn length and starts the round. A match entered from the menu requests the Modern renderer preset. Esc opens the match controls. End Game shows each participant's points and kills. Guest matches grant zero account bonus and credits. Both players return to the room for another round.

The development server hosts discovery and signaling locally. A separately hosted build uses a same-origin directory and configured signaling. Simulation and inputs travel over the match transport. See [Classic room discovery](../networking/classic-directory.md) and [the original-client walkthrough](../../research/original-lobby-flow.md).

## Two-player acceptance

With the private development host running, execute `pnpm --filter @botzin/game test:classic-menu http://127.0.0.1:4321/ ../../work/classic-menu-cycle`. The two muted browser profiles independently discover, create and join a room, change all four match settings, vote ready, start a match, display scores in both languages, return, play another round and remove the room. The test checks distinct network seats, confirmed ticks and desync status.

[English room](../../../work/classic-menu-cycle/room-en.png) · [Portuguese room](../../../work/classic-menu-cycle/room-br.png) · [English results](../../../work/classic-menu-cycle/results-1.png) · [Portuguese results](../../../work/classic-menu-cycle/results-br-1.png)

## Options access

Classic scroll areas retain native wheel, keyboard and thumb dragging. Their shared skin follows the 15-pixel buttons, beveled thumb and grooved track in `base/client/ui/botzinScroll.png`, named by `GuiGLScrollProfile` in `base/client/ui/customProfiles.cs`. The 62-pixel news panel uses a slim thumb with no end buttons and shows it only when the message overflows. The additional settings cover the baked-in labels within the blue face of the Options backdrop, leaving its shaded sides and lower rim visible.

The Avatar screen's attribute points and totals scale down, right-aligned, to fit their slots; a three-digit value never ends in an ellipsis. The five Options tabs reserve five pixels on either side of each caption. Selected dropdown text fits beside the arrow, and sliders reserve a separate column for the reading. Setting names can wrap in the label column. Editable fields keep native cursor movement and horizontal scrolling.

Tabs with additional controls show a More settings button in the original Options bar. It opens a scrollable, keyboard-accessible view in the same blue display. The original controls are the default view. The same tabs and groups are available when Options opens before a match or from the in-game menu. Additional settings apply on edit and refresh the displayed values when the write completes.

Open **More settings** in Video or Miscellaneous to switch between the original controls and the scrollable parameter groups. The owner approved player-facing levers in production on 2026-11-24. The Video tab groups display, world quality and lens settings. Depth of field is disabled and omitted from these controls and the benchmark. The Video tab also has an Animation group with **Foot IK** (T-537): an on/off player setting kept in the same player settings as the lobby drawer's switch, not a renderer setting, and applied to a running match at once ([animation spec](../game/engine/animation.md#foot-ik-setting)). The Video tab also has an Audio group with **Positional audio** (T-554): the same kind of player setting, applied to a running match at once ([audio spec](../game/engine/audio.md#positional-audio-setting)). The Miscellaneous tab includes field of view and camera shake. The device stores only reviewed presentation settings, checked against the renderer's setting types, supported levels and ranges at both load and write. These controls apply on match entry and while playing.

The [settings table](../../modern-rendering/quality-tiers.md#the-settings) defines the control type. Slider bounds and increments come from the setting definition. Dragging or using arrow keys previews the reading and commits the setting on release. The slider component also accepts a pair of bounds when a caller defines an interval. Each current production graphics setting takes a single value.

Opening the menu with `?debug` in a development or debug build additionally exposes the editable scene levers. Pre-match edits last for the tab session. The matching scene bindings apply them after creation. The production player setting allowlist excludes unrestricted camera movement, view distance, radar, targeting, visibility overrides, simulation commands, readbacks and instrumentation. Debug console access remains build-gated.

## Graphics benchmark

Trials ignore disabled graphics settings in incoming profiles. Depth of field stays off throughout calibration.

On the WebGL 2 fallback the benchmark measures the Classic look and tries only the frame cap and the texture settings;
it saves no other look setting
([renderer backends](../game/engine/renderer-backends.md#the-webgl-2-shell)).

The Classic settings button beside Run benchmark applies the Classic preset to every Video control and saves those values for the current player.

Video’s More settings view launches a local benchmark from a user gesture. Keep the browser window open and unminimized. Players can switch tabs or applications. A hidden document suspends frame sampling until visible again. While the benchmark runs, the menu consumes game input and requests the browser’s native close or reload confirmation.

A full-window match frame shows the teams firing on Brave River and Swamp. Over the live match, a centered, responsive Classic dialog (metal `Panel` around a blue `Display`) shows the title, a loading spinner, trial progress, the wall-clock time elapsed since the run began as m:ss, and the keep-open notice. The spinner stays still under reduced motion, the clock stops with the dialog, and only progress changes are announced, never each second. Both maps use the current client and assets. It leaves the parent menu in possession of the player profile. The benchmark tries the reviewed Video settings on the running renderer, waits for warm-up and baking, and targets a frame budget of roughly 14.3 ms. Effect trials run at a fixed render scale with the frame cap off. The benchmark tests dynamic resolution and frame limiting after choosing effects to keep adaptive scaling from hiding their cost. Each map contributes 1,000 final frame intervals at the chosen settings. Only a completed run applies and saves its final settings together. On success, Options closes and a large, scrollable Classic dialog opens over the restored main menu (or the current match for in-game Options). The dialog lists the settings and shows each map’s frame-rate trace, average FPS, 1% low and 0.1% low. Back to menu ends the results view. An interrupted or failed run releases the input and navigation guards.

## Local player profiles

The newest game tab or installed window holds the browser profile’s active session. Opening another transfers the seat and displays a session-moved notice in the previous tab. Player ID, nickname, avatar, inventory, equipment, attributes, XP, balances and points persist independently of live room membership. Graphics, audio, mouse and keyboard preferences use the same player namespace. Existing device-wide preferences seed a profile that has no saved value. Room credentials belong to that browser profile and survive reload and takeover.

The profile keeps its most recent 32 completed normal-room scoreboards under its own `rounds.v1` storage key. Each entry records the public round ID, the player's seat and the simulator's two score lines, including signed match scores and kills. The results dialog can recover the same round after a reload. A rollback must confirm the terminal score before it is recorded. An early exit, a lost peer or a sandbox run produces no completed record.

Account points come from the saved player profile. The original `base/mase.cs:443-458` reads them from the MASE user-data packet. The original `base/server/game.cs:1341-1483` sends kills, remaining bots and team outcome to MASE and reads signed bonus and credit values from its answer. The vendored OpenMASE declares those packet types but provides no award handler. Local round scores and kills therefore remain separate from account points, XP and balances.

The top-bar nickname opens a one-field editor. Save or Enter applies a valid trimmed name to this guest. Cancel or Escape keeps the previous name. In a room, the directory confirms the new name and clears readiness before the local profile commits it.

## Leaving the page

The page registers a `beforeunload` handler (`apps/game/src/shell/leave-guard.ts`, installed once by `GameIsland`) so the browser asks before the tab is closed, reloaded or navigated away; the original had no such prompt. Only the top-level window is guarded: the graphics benchmark's local match frame is not, because the parent already prompts for the whole run. The page's own navigations (release reloads, match launches, the offline update) go through `allowLeave` and never prompt. The Exit fallback to `about:blank` is not one of them, so it prompts.

The player profile shows the selected bot’s small portrait beside its name. The avatar, shop and room screens resolve their item, bot and armor art at the active texture quality. The Classic setting uses the original art directory. Reviewed images are lazy and confined to the picture surfaces.
