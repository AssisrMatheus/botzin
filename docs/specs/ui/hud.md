# Match HUD elements

> **Status:** Built (T-413). The eleven HUD elements of the T-403 brief as pure components in `@botzin/ui`
> (`packages/ui/src/hud/`), their containers in `apps/game/src/shell/match-hud/`, the HUD events the sim glue derives
> (`apps/game/src/scenes/match/hud-events.ts`), and the Classic scale layer they anchor in. Checked by the colocated
> rendering and server-rendering tests, the containers' DOM tests on the tween clock, the stories as Bun tests, lint,
> typecheck and both apps' builds. Story snapshots run (T-415): all 75 stories match their blessed baselines, and the
> [parity snapshots](#parity-snapshots) against the original's crops pass at 95% except the rows T-422 owns (Score,
> RoundTimer, MOTD broadcast, Inventory, InventorySlot). Decision record for the events:
> [ADR 0040](../../adr/0040-hud-events-between-sim-glue-and-ui.md).

The in-match HUD of the original's `playGui` (`script:base/client/ui/playGui.gui`, 800x600), rebuilt as real DOM
elements styled by the design system ([`design-system.md`](design-system.md)) on the shared blocks of
[`components.md`](components.md). Radar, wind compass and player plates are drawn by the renderer in the canvas and are
not here; the lag icon, crosshair, wind speed and prints stay in the shell's Classic overlays
([`../game/shell.md`](../game/shell.md#the-match-hud)).

## Owner rules this page applies

From T-403 ("Owner brief" and "Questions", 2026-11-19): pure, data-driven, deterministic elements (INV-UI-001) with
`preset` (`classic` built, `modern` reserved) and `theme` (`original`); containers in the app feed them from the shell
store and the event bus the game uses; the sim never updates an element per frame, it reports events and the element
tweens with anime.js, the original's timing and easing; no bitmaps for surfaces, frames or labels; pictorial art from
per-context atlases; no baked text, every string a message; the match HUD anchored and DPI/zoom scaled through
`@botzin/ui-behaviours`; team colours the original's red and white, overridable; team labels keep the original
wording after a colour override; weapon pictures keep their slot field as packed in the atlas; Classic zoom keys step the
UI scale (ADR 0035 Decision 4, option B).

From T-425 (owner, 2026-11-20): the match UI looks just like the original in each language, its bars re-created in CSS
and its baked labels live HTML text at the original's place, font, colour, shadow, size and spacing; `/br/` follows the
PT-BR build's bars (ADR 0044). No bar, panel, gauge or slot bitmap is packed for the HUD or requested by it: kept by
`tooling/asset-pack/src/hud.rs` `no_hud_image_is_a_bar_or_panel_bitmap` and
`apps/game/src/shell/match-hud/no-panel-bitmaps.test.ts`.

## Elements

Left to right, top to bottom. Every rectangle is the design system's map (`GAME_COMPONENTS`, frame units); every element
is a box of its measured size with its parts placed inside it ([Geometry](#geometry)), exported from its own entry
`@botzin/ui/hud/<folder>`, and has a story `HUD/<Name>` and a colocated test and cases file.

### Score

`top.png` 0..160 x 0..39. Two displays with each team's total (`txtTeam1Players`, `txtTeam2Players`,
`playGui.gui:267-287`, Ozone 24, centred), the labels `red team` and `white team` (messages `hud_red_team`,
`hud_white_team`, baked in `top.png`), the separator icon (`general` atlas `score-separator`).

| Prop                       | Meaning                                                                   |
| -------------------------- | ------------------------------------------------------------------------- |
| `team1`, `team2`           | Each team's total                                                         |
| `team1Label`, `team2Label` | Override a label; the default keeps the original's wording                |
| `digitFont`                | The `Ozone_24` bitmap font for the totals ([digit glyphs](#digit-glyphs)) |

A group named by `port_aria_score`. A total swaps its text, as the original's text controls do. Container:
`ScoreContainer`, from `state.match.teamScores`; it carries `data-testid="hud-score"`, under which the MVP oracle reads
each team's total (`[data-team]`, `e2e/mvp.ts` step 5, T-415).

### TeamBalance

`top.png` 161..317 x 0..39. A gauge of team 1's share (the `Equilibrio` progress control, `playGui.gui:278-279`):
team 1's colour over team 2's, striped (`Gauge` `stripes`), under the embossed label `team balance`
(`hud_team_balance`).

| Prop               | Meaning                                                                              |
| ------------------ | ------------------------------------------------------------------------------------ |
| `balance`          | 0 to 1: `team1 / total`, 0.5 with no points (`script:base/server/game.cs:1316-1320`) |
| `duration`, `ease` | A tween of a new balance; default 0, the original's swap                             |
| `title`            | Overrides the label (the meter's accessible name)                                    |

Container: `TeamBalanceContainer` (`hud-rules.ts` `teamBalance`).

### Anonymous feedback

The lower-right match button and the two-line menu label to the right of the yellow mascot open the same Classic modal. On narrow stages the button sits at the right end of the existing chat strip. The dialog takes keyboard focus while the match continues. Each edit saves the subject and Markdown source together in browser storage, shared across both languages. Closing, offline play and submission errors preserve the draft. A confirmed submission clears the submitted draft. The [accounts worker](../networking/accounts.md#routes) stores the anonymous report with separate JSON objects for settings and effective lever values in every build. Debug sessions include live overrides. The localized Give feedback title sits in the metal header above the Subject and Message fields. Send dismisses the dialog immediately. An optional screenshot includes the game view after dismissal, fitted within 1280 × 720.

### MOTDArea

`top.png` 319..685 x 0..39. The broadcast display: the `infoInGameBroadCastList` text list (`GuiMLTextCtrl` in a
`GuiScrollCtrl` at 326,4 351x30, text at 1,1, Tahoma 14, `playGui.gui:237-265`). Its text arrives only from the MASE
server's public-message packet, appended on its own line (`script:base/mase.cs:825-828`, `buddy.cs:274-277`); offline
there is none, which is why the original's start frames show an empty box.

| Prop    | Meaning                                                                                                                                                                 |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lines` | The broadcast lines, oldest first: from the top, and once they overflow the newest stays in view at the bottom. A long line wraps to two rows, then ends in an ellipsis |

A polite `log` named by `port_aria_broadcast`. Container: `MotdContainer`, from `motd/broadcast` events (none sent yet),
keeping the last 40 (`HYPOTHESIS`, the chat log's bound). The classic menu's recent news panel shares this page's broadcast lines and seeds them with the localized `menu_motd` message; direct offline match launches start empty. Both panels show the game name in red in the welcome message and keep server broadcasts as plain text. During a match, activating the HUD panel opens the full bulletin in the Classic single-button message box. Its scrollable text can be selected and copied, and its [chat markup](classic-menu.md#chat-markup) opens web links in a new tab. New broadcasts appear while it is open. The match continues behind the dialog, which owns input until the player dismisses it with OK, the close button or Escape.

### RoundTimer

`top.png` 686..799 x 0..39. The turn clock (`TurnClock`, `GuiClockHud`, 716,-1 48x38, `format = "SS"`,
`playGui.gui:186-200`): whole seconds left, two digits, rounded up (`HYPOTHESIS` on the rounding), Ozone 38, beside the
stopwatch icon (`general` `stopwatch`) and the unit `s` (`hud_clock_unit`). The display's notched outline is the design
system's one inline SVG (`ROUND_TIMER_NOTCH_PATH`, `ROUND_TIMER_RINGS`: the face, three 1-unit rings per side and a
blurred glow, at 692,3 102x33 with a 7-unit step corner, measured on `top.png`, T-415 fix).

| Prop        | Meaning                                                                    |
| ----------- | -------------------------------------------------------------------------- |
| `clock`     | `{ remainingMs, running }` as last set; a new object restarts it           |
| `unitLabel` | Overrides the unit                                                         |
| `digitFont` | The `Ozone_38` bitmap font for the seconds ([digit glyphs](#digit-glyphs)) |

While `running` it counts down from `remainingMs` to 0 on its own, linearly, and holds at 0 (`tweenValue`, INV-UI-001):
the original's server sets the clock once (`clientCmdSetTurnClock`, `script:base/client/game.cs:6-12`) and the control
counts down on the client (`botzin.patch.exe` `FUN_004e3840`, `FUN_004e3980`). A `timer` named by
`port_aria_round_timer`. Container: `RoundTimerContainer`, from `clock/set` events; the shell's pause holds it.

### GameLeaderboard

The player list (`PlayerListGui`, `script:base/client/ui/playerList.gui`) at 0,39 160x190: a scrim in a hairline frame
with an 8-unit foot and a chamfered corner (`Frame`), the header `MsgPlayerListMsg` (`lang/en-us.lng:239`, yellow,
Arial 14 at 7,2 of the fill, its 14-unit cell centred in the 18-unit control) and one row per player in columns at 0,
89 and 133 (`playerList.gui:68`) of the list at 3,60, 16 units a row (stock `guiTextListCtrl`), team 1's rows in team 1's
colour (`\x02`, `customProfiles.cs:62`). The text sits 3 units into each cell and the header starts at 8: there the
browser's glyphs land on the original's ink (7, 95, 139 and 9; `work/t-417/frames/turn-running-mounted-slot.png`, T-415
fix).

| Prop     | Meaning                                                |
| -------- | ------------------------------------------------------ |
| `rows`   | `{ id, name, points, botz, team }` in the list's order |
| `header` | Overrides the header line                              |

A `list` named by `port_aria_player_list`. Container: `LeaderboardContainer`: rows from the client lines
(`player-list.ts` `playerListRows`: connected clients sorted on `order`, `@` before the admin), shown while the list is
pushed (`F2`, T-161).

### ChatWindow

The chat log (`MainChatHud`, `chatHud.gui:58-136`) at 19,445 435x80: a scrim (`chatHud.gui:75-83`, 1,1 433x78) and the
message vector, Arial 16, `lineSpacing 0`: the first row at the top, and once the rows are taller than the window,
scrolled to its bottom (`chatHud.cs:131`, `ChatScrollHud.scrollToBottom`). The log uses a reversed column holding one block of lines. The match HUD uses a non-shrinking block with an auto bottom margin to keep short logs at the top and overflowing logs at the newest line. Players can scroll back through history. New lines return the viewport to the bottom unless the pointer is over the log and the reader has scrolled up. Leaving the log resumes following the newest line. Each line in its colour code's
tone (`ChatHudMessageProfile`, `customProfiles.cs:41-52`: entry 0 `fontColor`, 1 to 6 `fontColors[1..6]`; the tokens
`--game-color-fg-message-*`). Lines wrap at the width (`HYPOTHESIS`: CSS word wrapping for the engine's message vector).

| Prop    | Meaning                                                       |
| ------- | ------------------------------------------------------------- |
| `lines` | `{ colour, text }`, oldest first (`chat-rules.ts` `readLine`) |

A polite `log` named by `port_aria_chat_log`; its element keeps `data-testid="hud-chat"` for `e2e/map-capture.ts`.

### ChatInput

`bottom.png` 0..799 x 0..17: the `CHAT` header (`hud_chat`, Ozone 12, pixel for pixel in both builds' bars, T-425) and
the recessed trough. While open, the
message line (`MessageHud`, `chatHud.gui:1-50`, frame at 103,529): the prompt `ALL:` or `TEAM:` (`MsgGameMsgAll`,
`MsgGameMsgTeam`) 14 units in, the field 6 after it (`messageHud.cs:11`, `:36-39`), its text 3 units into the field as
stock `GuiTextEditCtrl` draws it (`drawRect.point.x + 3`, T-415 fix), 120 characters at most (`chatHud.gui:46-48`).

| Prop                 | Meaning                                 |
| -------------------- | --------------------------------------- |
| `open`               | `null` (closed), `'all'` or `'team'`    |
| `onSend`, `onClose`  | Enter with the typed text; Escape       |
| `maxLength`, `title` | The field's limit; overrides the header |

The field is uncontrolled: it focuses when the line opens and its text is its own until Enter; its keys never reach the
game (`MessageHud::onWake` deactivates the game's keys). Container: `ChatContainer` (both chat elements): the chat store
(`hud/chat-store.ts`), the keys `u` and `y` (`default.bind.cs:605-606`), the match's first lines.

### AimDirection

`bottom.png` 0..104 x 18..70: the bot's angle and direction (`GuiAngleHud` axes 0 and 2, `playGui.gui:202-220`, Ozone
14, right-justified, one decimal `"%4.1f"`, `bin:0x4e2ea0`) on two displays, each with a degree ring, an icon
(`general` `angle`, `direction`) and an embossed label (`hud_angle`, `hud_direction`).

| Prop                           | Meaning                                                                 |
| ------------------------------ | ----------------------------------------------------------------------- |
| `angle`, `direction`           | Degrees; the direction in [0, 360)                                      |
| `shown`                        | False blanks both values: the bot is not controlled (shot to next turn) |
| `angleLabel`, `directionLabel` | Override the labels                                                     |

A new aim swaps the text, as the original redraws it. Container: `AimDirectionContainer` (T-421): the live aim at mount,
then `aim/set` only, moved linearly from the shown aim to the event's over `durationMs` (the tick the change took; the
heading the short way round, `aimTurn`), the last write the event's exact value; the pitch in degrees, the direction
`180 - degrees(wrapped yaw)` (`hud-rules.ts`, T-296), `botHudShown`.

### PowerBar

`bottom.png` 106..446 x 18..70: the charge meter (`GuiChargeProgressCtrl(Charge)`, 116,560 320x28,
`playGui.gui:187-188`) on the striped meter display with its tick rows (`Gauge` `meter`), under the scale 0 to 100 as
live text (`hud_power_scale` per figure, at the ink boxes measured on `bottom.png`). The figures sit on the display's
top edge, so they come after the display in the markup and draw over it (T-415). The meter sits inside the display's
three rings (116..436 x 556..589), its tick rows on its own top and bottom edges (T-415 fix).

| Prop    | Meaning                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------- |
| `power` | A [motion value](#motion-values): a resting charge, or a charge rising from `from` to `to` over `duration` |

The fill moves linearly on its own clock while charging and rests on the next value (`GaugeFill` `motion`). The original
adds `statePowerRate x 0.032` per tick and clamps at 1 (`packages/sim/src/image.rs`, `bin:0x4d51f0`): it rises and
holds, it does not ping-pong. A `meter` named by `port_aria_power`. Container: `PowerBarContainer`, from
`power/charge-start` and `power/charge-end`.

### Inventory

`bottom.png` 448..799 x 18..70 and the mounted weapon's name above it: the tray's ten slots (`InvDlg` at 455,552,
`playGui.gui:295-302` and `playGui.cs:58-80`, decompiled; the bar draws ten empty slots), placed as the original draws
them (`inventorySlotLeft`, T-422): slot 1 at 456, where `updateInv`'s `%x = 1` puts it, and slot `i` after it at
`455 + i x 34`, where the bar's empty fields start (`bottom.png`) and the original's frames draw the second item
(489, 33 after the first, not the 34 of `%x += %btnwid`: `HYPOTHESIS` relative sizing; tab, number and ammo of both
items in `work/t-175/a800-turn.png` and `work/t-417/frames/turn-running-mounted-slot.png`). A slot's number ink starts
4 units into the slot and its ammo ink ends 29 units into it, in both items. And `MountedName` (449,513 346x19,
`playGui.gui:371-377`, FFF Galaxy 12, right-justified).

| Prop         | Meaning                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `items`      | `{ item, ammo, mounted, label }` in slot order; slots past it are empty                                      |
| `shown`      | False hides the tray (`PlayGui::hideInv`, `playGui.cs:98-101`): the empty slots show                         |
| `weaponName` | `{ text, holdMs }` or null: a new object shows the name, hidden after `holdMs` (`playGui.cs:87-92`, 2000 ms) |

Slot numbers are `i + 1` for the first nine, then `0` (`playGui.cs:68-71`). A `list` named by `port_aria_inventory`.
Container: `InventoryContainer`: the tray from `state.match.tray` (picture key `strlwr(className)`, `playGui.cs:63-65`),
named by the item's description message (`ItemDesc_<class>`, `lang/en-us.lng:15`), shown by `botHudShown`, the name from
`weapon/name-shown`.

### InventorySlot

One tray cell (`PlayGuiItem`, `dynamicObjectsGui.gui:583-680`, 34x41): the slot number (white, at 4,-3), the ammo on
the tab (black, at 13,-3, right-justified, 04B_03 8; both 12 or 18 by 18 controls with the 8-unit cell centred,
baseline at 560), the tab (13,1 20x13: blue with two rings per side, lime with three when mounted, `weapons/singlecannon_n.png`, `_d.png`) and the field with the weapon's
picture (`weapons` atlas `<item>-idle` or `<item>-mounted`, the field as packed: black idle, lime mounted).

| Prop                                | Meaning                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `item`, `mounted`, `ammo`, `number` | The weapon, its state, its ammo, the slot's number; none: an empty slot |
| `label`                             | The slot's accessible name (a `group`); none: decoration                |

The mounted state is `data-mounted` on the root; the tab and the field read it with `group-data-mounted:`.

## Geometry

`packages/ui/src/hud/geometry.ts` `componentGeometry(name)`: the element's box and the place of each named part, label,
value and icon of its `GAME_COMPONENTS` record, relative to the box's top-left, as inline lengths
`calc(<n> * var(--game-space-unit))`. The server writes them in the first paint, the scale layer's `zoom` scales them,
and the map stays the one source of every rectangle (`hud.test.ts` checks every name an element looks up exists).
Labels are placed by their measured ink box with `Text trim`; values by their control's text box, centred vertically as
stock `GuiTextCtrl` does.

**Per language (ADR 0044).** `componentGeometry(name, locale)` takes the locale's own rectangles where its bars place a
part, label or icon elsewhere (`GAME_COMPONENTS[name].locales['pt-BR']`), else the English ones; the elements read the
locale from `@botzin/ui/locale` `LocaleContext` (`useGeometry`), which the game sets to the page locale and Storybook to
its toolbar locale. On the PT-BR bars: the team labels at 7 and 101, `equilibrio dos times` at 195, `angulo` and
`direcao` at 20 with their icons at 9, and the bottom bar's sections 52 units tall (the PT-BR `bottom` control is
800x70, PT-BR `playGui.gui:171`), so the frame's last row shows the world. Boxes are the same in both languages. The
bars' look per language is the design system's [bar editions](design-system.md#bar-editions).

## Digit glyphs

The Score totals and the RoundTimer seconds are drawn from the original's cached bitmap fonts, as the
legacy shell drew HUD text before the refactor (T-115's `gui-text.tsx`; restored by T-422, ADR 0036 note of
2026-11-20): the manifest's value names the font its control's profile uses (`glyphs`: `Ozone_24` for
`GuiGLHudPlayersTextRed`/`White`, `customProfiles.cs:234-247`; `Ozone_38` for `GuiGLHudTimerText`,
`customProfiles.cs:202-207`), the element exports it (`SCORE_DIGIT_FONT`, `ROUND_TIMER_DIGIT_FONT`) and draws its
digits through `GlyphText` ([`components.md`](components.md#glyph-text)) when given the font (`digitFont`). The
containers load it (`apps/game/src/shell/match-hud/glyph-fonts.ts` `createGlyphFont`) from the glyph atlas of the
`ui/atlases` bundle (`ui-bundle.ts`, T-424, ADR 0042: the owner ships the original's glyphs) through the app's assets
base, in development as in a build (T-427, ADR 0043), never a dev route. Until a font arrives, and with no folder or a
release that has no glyph atlas, the digits are the vector role. The clock's unit and every label stay text.
Measured reason (T-422): the vector Ozone faces cannot rasterise the cache's dots (best lab fits 230 of 612 ink pixels
off for Ozone 38), while the cache's glyphs are the reference crops pixel for pixel.

The atlas draws white glyphs on opaque black cells, and `GlyphText` masks with `mask-mode: luminance`. WebKit, and so
every iOS browser, masks by alpha instead, which painted every glyph cell as a solid box (the red and white Score boxes
and the black clock digits on an iPhone, 2026-11-28). The page therefore rewrites each glyph sheet once at load
(`ui-bundle.ts` `alphaMaskUrl`, through `UiBundleIo.maskSheet`) into white with the luminance in its alpha. Such a sheet
masks the same in both modes, since a luminance mask is luminance times alpha. A failed rewrite keeps the sheet's own
URL.

## Icons

`@botzin/ui/atlases` `AtlasesContext`: the app hands its per-context atlases down once (`general`, `weapons`; manifest
and image URL), as it hands down its messages. The release puts them in the `ui/atlases` bundle
(`tooling/asset-pack/src/bundles.rs`), and the game reads that bundle in development and in every build (T-424, ADR
0042; T-427, ADR 0043): `shell/match-hud/ui-bundle.ts` `pageUiBundle` fetches, once per page, the index of the assets
version the page reads (`<assets base>/<version>/index.json`: the pinned version in a release build, `dev`, the
pointer `asset-pack push` writes into `public/assets/`, otherwise; the base from `build-versions.ts`
[`ASSETS_BASE`, `assetsFolderUrl`](../game/engine/asset-bundles.md#apps-public-assets-folder)), the bundle's manifest, then `general.json`, `weapons.json` and
`glyphs.json` relative to it, each JSON checked against its schema's shape (`engine/assets/manifest.ts`) and its
listed size; the images are the manifest-relative URLs. A missing or malformed piece leaves that atlas out. Without an
atlas no icon is drawn and none takes space.
Stories use the placeholder atlases. A provider's value is read once, untracked: atlases that arrive after the HUD
mounts are getters over a signal (`createHudAtlases`), and the elements read them only in JSX or accessors, so the
icons appear when the load lands (T-415; reading the signal at the provider froze the empty set and Solid reported
`STRICT_READ_UNTRACKED`).

## Motion values

`@botzin/ui/motion` `MotionValue`: a number (a resting state) or a `Motion` `{ from, to, duration }` (a timed change
between two known states). `tweenValue` tweens a number the element shows as text, clamped between the two states;
`GaugeFill`'s `motion` tweens the fill. Both are cancelled by the next state and by the owner's disposal (INV-UI-001).

## Events

The sim never updates an element per frame. `scenes/match/hud-events.ts` (`createHudEvents`, ADR 0040) watches the
match feed's tick values and emits on the shell bus only on a change the HUD cannot follow by itself:

| Event                | Payload                        | When                                                                                                                               | Listener                |
| -------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `power/charge-start` | `from`, `to` (1), `durationMs` | the charge starts rising or its rate changes                                                                                       | `PowerBarContainer`     |
| `power/charge-end`   | `power`                        | the charge stops rising, or moves without rising; the first tick                                                                   | `PowerBarContainer`     |
| `clock/set`          | `remainingMs` or `null`        | the clock is not the countdown of the tick before; the first tick                                                                  | `RoundTimerContainer`   |
| `weapon/name-shown`  | `weapon`, `holdMs`             | `weaponNameUntilMs` moved (`match-hud.ts` `mountedNameUntil`)                                                                      | `InventoryContainer`    |
| `motd/broadcast`     | `text`                         | a broadcast arrives (no emitter yet: offline has none)                                                                             | `MotdContainer`         |
| `aim/set`            | `pitch`, `yaw`, `durationMs`   | the shown tenth of either axis changes (over the tick), the aim rests inside a tenth (exact, at once), another bot, the first tick | `AimDirectionContainer` |

Each event object is reused by its sender; a listener copies what it keeps. Values that change rarely (scores, tray,
clients, phase) stay bus state ([`../game/shell.md`](../game/shell.md#one-bus)). The aim is neither state nor a timed
course (T-421): the player's mouse turns the bot by any amount on any tick and the sim clamps only the pitch
(`packages/sim/src/player_physics.rs` `look`), so the glue reports each shown change with the two ticks' values and no
rate, and nothing while the aim is still.

## Containers

`apps/game/src/shell/match-hud/`: one container per element (`ChatContainer` and `InventoryContainer` compose two).
Each reads the bus once at mount (`untrack`), selects state with `createBusSignal`/`createBusSignalWhere`, listens with
`onBusEvent` (removed with the owner), and applies the original's client-side rules in `hud-rules.ts` (team balance,
aim degrees, leaderboard rows, inventory items, broadcast bound). A container mounted mid-match starts from one read of
`bus.live`. The chat's complex state is the existing reducer-like chat store (`hud/chat-store.ts`); everything else is
a signal.

## Layout

A Classic room match mounts the Escape shortcut and MOTD while the first frame is pending. Simulation-dependent controls appear with the first match frame.

`MatchHud.tsx` mounts with the match: a box over the stage with the width, left edge and scale of the largest centred 4:3 rectangle (`frameFit`, ADR 0023) and
the stage's full height (top 0), and inside it the Classic scale layer (`createUiScale` with base `frameFit(stage).scale` and the bus's user multiplier;
its size `layerUnits(box, scale)`), then the messages, the atlases and a `GameRoot` that is the anchor layer. Each element
sits in an `Anchored` wrapper at its site (`hud-layout.ts` `hudPlacement`): the top bar's sections and the leaderboard
top-left, the round timer top-right, the chat, aim and power bar bottom-left, the inventory bottom-right, each offset to
its box in the 800x600 frame. At multiplier 1 the layer is the frame, so every element lands on the original's pixels;
a larger multiplier keeps each element's size in units and its site. While the layer is up, Ctrl or Cmd with `+`, `-`,
`0` and Ctrl with the wheel step the multiplier on the bus (`hud/step-scale`, ADR 0035 Decision 4, option B).

A local CPU-only audience also sees the active bot’s tray and aim. A player waiting through a CPU turn follows the ordinary waiting-player visibility rules. A live spectator's HUD is a player's, fed by the turn player's bot (`snapshot.hud` and `camera.follow` name the active bot, not a local seat), with two differences: it has the Escape match menu but no keyboard hint or `F1` help, and in the free camera (`state.spectator.freeCamera`) the bottom bar and its side fills are not drawn while the chat log, the message line and their fills drop by the bar's height (`hud-layout.ts` `BAR_DROP`, `hudPlacement(name, false)`) to the frame's bottom. No key list is drawn.

For stages taller than 4:3 the box spans the stage's height at the same scale (stage width / 800), so the layer holds more than 600 units and the anchors do the rest: the top bar (score, balance, MOTD, round timer), the leaderboard and the radar sit at the stage's top, the bottom bar (chat strip, aim, power bar, inventory) and the wind compass at its bottom, each with the offset it has in the frame, and the 3D view shows between them. The canvas controls follow (`zoomedRect` measures top sites from the stage top and bottom sites from the stage bottom), and so do the touch zones. At 4:3 or wider the box top is 0 and nothing changes.

For stages wider than 4:3, the bar controls and chat input keep their positions in the centered frame. The gray bar surfaces tile outward to both stage edges. The leaderboard and chat log keep their insets from the left edge, and the radar, wind compass, speed and unit keep theirs from the right. The Escape menu remains centered over a full-stage scrim; the confirmations and Options it opens share that one scrim, and no layer inside the 4:3 frame dims again. Classic menus outside a match use black margins around their fitted frame.

## Parity snapshots

`apps/storybook/src/snapshots/hud-parity.ts` `HUD_PARITY`: per story, the reference crop of the original it poses
(the design system's `references`: `top.png`, `bottom.png`, `work/t-175/a800-turn.png` and the T-417 frames
`work/t-417/frames/`), with masks for every icon (stories draw placeholder art), for the world the manifest masks, and
for the part of the box a partial bitmap does not cover (Inventory's bar: the crop script pads it to the box, T-415).
Portuguese rows (T-425, ADR 0044, `locale: 'pt-BR'`) pose a `...PtBr` story on a PT-BR reference: the PT-BR bar with
the live text of the English frame laid over it (`liveFrom`, `work/t-425/scripts/crop_pt_br.py`), masking icons where
the PT-BR bars put them. ChatWindow and GameLeaderboard, whose scrim lets the world show, pose on their reference as backdrop with the scrim
cleared (`backdrop`), so their text and frame are compared rather than a one-unit ring (T-415). `parityArgs(entry)` is
the `snapshots:parity` call; the entries whose element draws [digit glyphs](#digit-glyphs) add `--original-glyphs`
(`glyphs`, T-422). T-415 runs them all on the real GPU by the 95% rule
([`storybook.md`](storybook.md#visual-snapshots)), after regenerating the crops (`work/t-409/crop-references.py`).

## Checks

- `packages/ui`: each element's `<Name>.test.tsx` (role and name, recipe, variant attributes, localized text, its
  state changes and tweens on the test clock, accessibility, server rendering of `<Name>.cases.tsx`); `hud/hud.test.ts`
  (the eleven, their entries, every map name, every token declared and none primitive); `recipes.test.ts`.
- `apps/game`: each container's `<Name>Container.dom.test.tsx` on the DOM preload (`bunfig.dom.toml`): driven by bus
  state and events, the DOM read at the start, middle and end of each tween; `MatchHud.dom.test.tsx` (anchoring, zoom
  keys, no Solid diagnostic logged at mount); `hud-rules.test.ts`; `scenes/match/hud-events.test.ts` (one event per change, none per tick).
- `apps/storybook`: the stories as Bun tests, the coverage test, `hud-parity.test.ts`.

## Keyboard shortcuts

For a live spectator the HUD lists C for free camera, T for the trajectory preview and U for All chat. Free camera starts off and the preview starts on. A spectator has no inventory, power or aim controls. [Live spectators](../networking/classic-directory.md#live-spectators)

The match attaches the TanStack keyboard profile when it starts. F1 opens the shortcut list and Escape release opens the menu. Both give their dialog exclusive keyboard ownership. Escape released inside either dialog closes it; the hotkey listens on the dialog itself, because TanStack yields Escape at the document to an open native modal. When the browser closes the modal on its own, the shell closes the overlay too. The message field suspends match shortcuts while it is open. Closing an overlay restores the previous scope. Direct matches and room matches render the same centered six-control Escape strip from `base/client/ui/ingameDlg.gui:11–125`, including its localized artwork. Direct matches load Classic's GUI data on the first Escape. The exit questions use the Classic message box. Contacts and Options open their original layouts.

F1 shows the 200 × 334 right-side panel from `base/client/ui/helpList.gui:13–110`. Its two columns show the current bindings in the original 18-row order. Edit keys opens the editable list, including port actions. Holding a modifier shows a compact HUD reference until release. This reference is a port addition. The original binds Ctrl with a digit directly to a gesture (`base/client/default.bind.cs:609–618`).

Pressing a binding in the editor starts the recorder. Enter commits a chord or sequence, Backspace clears it, and Escape cancels recording. Conflicting bindings leave the previous assignment in place. Labels and modifier hints follow the user's platform.

The [keyboard decision](../../adr/0058-match-keyboard-shortcuts.md) describes the Solid integration. The [control inventory](../../research/controls.md) lists the shipped defaults.

## Covers

- `apps/game/src/shell/FeedbackButton.tsx` and its DOM regression test cover the shared feedback dialog

- `packages/ui/src/hud/` the eleven elements, their recipes, geometry (per locale), tests and cases
- `packages/ui/src/lib/locale.ts` the locale context the elements place themselves by
- `tooling/asset-pack/src/hud.rs` the HUD images packed (radar and compass only) and the panel-bitmap guard
- `packages/ui/src/bar/bar.recipe.ts` the bar block's bevel property
- `packages/ui/src/lib/atlases.ts` the atlases context
- `packages/ui/src/motion/motion-value.ts` motion values
- `packages/ui/src/motion/tween.ts` `tweenValue`
- `packages/ui/src/gauge/Gauge.tsx` the fill's motion
- `apps/game/src/shell/match-hud/` the containers, the HUD layer, layout, rules, atlases, digit glyph fonts and their
  tests
- `apps/game/src/scenes/match/hud-events.ts` the HUD events, derived at the sim glue
- `apps/game/src/scenes/match/hud-events.test.ts` its test
- `apps/game/bunfig.dom.toml` the DOM preload for the containers' tests
- `apps/storybook/src/stories/ui/hud/` the elements' stories
- `apps/storybook/src/snapshots/hud-parity.ts` the parity plan
- `apps/game/src/shell/shortcuts/` the keyboard profile and editor
- `apps/game/src/match-shortcuts.dom.test.tsx` the match device and HUD integration
