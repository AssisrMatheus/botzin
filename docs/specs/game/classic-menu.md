# Classic pre-match menu, lobby and free shop

> **Status:** Built. Rust/WASM state machine in `packages/classic-menu/` (`@botzin/classic-menu`) with a small typed
> TypeScript bridge (`packages/classic-menu/src/classic-menu-wasm.ts`).

This spec defines the pre-match navigation state machine, free shop, avatar equipment, and match lobby setup ported from
the original Botzin!!! client and server scripts (`originals/scripts/decompiled/base/`) and cross-checked with
`vendor/Botzin.OpenMASE/`. The rules run in Rust compiled to WebAssembly (INV-STRUCTURE-005, INV-PLATFORM-002,
ADR 0007); the TypeScript shell renders screens from the state and dispatches numeric actions (INV-DATA-001).

## Owner exceptions

The following browser-port exceptions depart from the original online MASE client:

1. **Optional login (`LoginGui`).** The original client starts on `LoginGui` (`base/main.cs:424`) and connects to
   MASE over TCP (`base/mase.cs:98-106`). Because playing never requires a server we operate (INV-PLATFORM-004), the
   menu state starts on `MainMenu` with a local profile (`level = 1`, G2 unlocked as in `$OfflineMode`,
   `base/client/ui/mainMenuGui.gui:115`), and the shell opens `MenuScreen::Login` over it (`MenuAction::OpenLogin`)
   when the player has no account session, did not arrive through a room link and has not already chosen guest play in
   this tab. `MenuAction::ContinueAsGuest` (the original's OFFLINE button) and Back return to `MainMenu`. `Login` has
   no `InfoGui` strip and opens only from an out-of-room screen without an overlay. Accounts are optional
   ([accounts](../networking/accounts.md), owner 2026-11-28; T-507).
   A profile that leaves `Login` for the first time picks a starting experience on the shell's onboarding screen
   before the menu ([onboarding](../ui/classic-menu.md#onboarding), owner 2026-12-02; T-549).
2. **Free shop.** In the original online client (`base/mase.cs:642-688`, `OpenMASE src/shop/shop.go:45-55`), buying an
   item requires sufficient credits and gold. In the port's default `ShopMode::Free` (matching `$OfflineMode` in
   `base/client/ui/avatarMenuGui.gui:1081-1094`, without the original script's typo on line 1084 that stored class id
   instead of item id), every catalog item costs 0 credits and 0 gold. Duplicate ownership (`AlreadyOwned`) and
   unsellable starter guards (`CannotSell`) remain enforced. `ShopMode::OriginalEconomy` is retained for parity tests.

3. **Avatar selection.** A free profile owns every catalog bot from the start. These bots remain available after shop edits. Selecting a bot in the Avatar inventory or cycling the preview equips it. A room uses that bot when its generation matches the channel.

## Screens and navigation

Numeric screen IDs (`MenuScreen`) and overlay IDs (`MenuOverlay`) form the stable shell/WASM contract:

- `0` `MainMenu` (`mainMenuGui.gui`): four room buttons (`1` Rookie, `2` Veteran, `3` Expert, `888` G2 Championship)
  plus the `InfoGui` top bar. Levels `1..=3` require `allowed_level >= player.level` (`mainMenuGui.gui:145-146`). Room
  `888` (`$G2_MissionType`, `base/main.cs:5`) is active when `promo_button || offline_mode` (`mainMenuGui.gui:115`),
  and in online mode requires at least one owned Generation-2 bot (`ServerListMenuGui.gui:198-215`).
- `1` `ServerList` (`ServerListMenuGui.gui`): lists rooms for `selected_room_level`. Supports `OpenCreateGame` (pushes
  `CreateGame` overlay), `HostGame` (requires trimmed room name length `>= 2`, `creategameDlg.gui:154`), `JoinGame`,
  and `Back` -> `MainMenu` (`ServerListMenuGui.gui:475-482`).
- `2` `GameLobby` (`gameLobbyGui.gui`, `client/gamelobby.cs`, `server/gamelobby.cs`): pre-match setup. Top-bar buttons
  `AvatarTOP`, `OptionsTOP`, `CreditsTOP`, and `HelpTOP` are disabled (`client/gamelobby.cs:23-26`). `LeaveLobby` /
  `Back` disconnects and returns to `ServerList` (`client/gamelobby.cs:406-416`, `client/serverConnection.cs:147`).
- `3` `Avatar` (`avatarMenuGui.gui`): free shop, owned inventory, bot selector, and XP attribute allocation. `Back` ->
  `MainMenu` (`avatarMenuGui.gui:297`).
- `4` `Options` (`optionsMenuGui.gui`, `client/optionsMenuGui.cs`): five tabs (`0` Video, `1` Audio, `2` Keys, `3`
  Misc, `4` Recs; `optionsMenuGui.cs:1-36`). `Back` -> `MainMenu` (`optionsMenuGui.cs:686-693`).
- `5` `Credits` (`creditsMenuGui.gui`): `Back` -> `MainMenu` (`creditsMenuGui.gui:32`).
- `6` `Help` (`helpMenuGui.gui`): `Back` -> `MainMenu` (`helpMenuGui.gui:32`).
- `7` `InMatch` (`PlayGui.gui`): entered from `GameLobby` on `LobbyStartMission` when `can_start` holds.
- `8` `Login` (`loginGui.gui`): the optional account screen of owner exception 1. `OpenLogin` (`39`) enters it from
  `MainMenu`, `ServerList`, `Avatar`, `Options`, `Credits` or `Help` without an overlay; `ContinueAsGuest` (`40`) and
  `Back` return to `MainMenu`. Its top-bar mask is `0`.

### Top bar (`InfoGui`)

`InfoGui` (`InfoGui.gui`) is visible on every non-match screen except `Login`. Its active button mask follows the original scripts:

- `MainMenu` and `ServerList` (multiplayer): `Avatar`, `Buddy`, `Options`, `Credits`, `Help`, `Exit` active.
- `GameLobby`: `Avatar`, `Options`, `Credits`, `Help` disabled (`client/gamelobby.cs:23-26`).
- `InGameOptions` overlay: `Avatar`, `Buddy`, `Options`, `Credits`, `Help` disabled (`optionsMenuGui.cs:183-190`).

### Return from match

Two distinct original return paths are modeled:

1. **Return to lobby (`MatchReturnToLobby`).** Follows `endMission()` -> `startServerGameLobby()` ->
   `clientCmdGameLobbyStart()` (`base/server/missionLoad.cs:116`, `base/server/gamelobby.cs:35-62`,
   `base/client/default.bind.cs:37-38`). Transitions `InMatch` -> `GameLobby`, clears overlays and `lobby_ready`, and
   preserves lobby settings (mission, turn time, bots per client, wind, team, bot, equipped loadout).
2. **Disconnect (`MatchLeaveToServerList` / `MatchLeaveToMainMenu`).** Follows `disconnect()` -> `disconnectedCleanup()`
   (`base/client/default.bind.cs:39-40`, `base/client/serverConnection.cs:125-152`). Clears overlays and `lobby_ready`
   and returns to `ServerList` (or `MainMenu`).

In-match overlays (`InGameEscape` from `ingameDlg.gui`, `InGameOptions` from `openOptionsMenu(true)`, `EndGame` from
`endGameDlg.gui`) open and close over `InMatch` without leaving the match. `Back` from `InGameOptions` pops to
`InMatch` (`optionsMenuGui.cs:689-690`).

## Catalog and shop rules

All 41 items from `base/main.cs:615-683` (`scanItems()`) are included verbatim (IDs `1..=43`, skipping unused `4` and
`7`). Note that `base/main.cs:666,669` assigns `ST=2`/`ST=4` (with `HT=0`) to `ShieldDrone` and `ShieldDroneG2`,
whereas `vendor/Botzin.OpenMASE/sql/items.sql:32,34` places those values in `HT`; `main.cs` is the authoritative client
script and is used here.

Starter items (`credits == 0 && can_sell == 0` in `main.cs:633-682`): `1` (`AssaultRifle`), `2` (`GrenadeLauncher`),
`5` (`SingleCannon`), `11` (`TeleportGun`), `17` (`Bot01Shape` / `G1 BABYBOY`), and `32` (`AssaultPistol`, Gen 2).
The player starts owning all six starter items, with `17` (`G1 BABYBOY`) selected and the four Gen-1 starter weapons
(`1, 2, 5, 11`, payload `5/10`) equipped.

- **Buy (`ShopBuyItem`):** rejects unknown ID (`InvalidItem`) or already owned (`AlreadyOwned`, `$SHOP_ALREADY_HAVE`).
  In `ShopMode::Free` grants immediately; in `ShopMode::OriginalEconomy` checks `credits >= item.credits` and
  `gold >= item.gold` before deducting. Newly bought items start unequipped (`mase.cs:684`, `shop.go:83`).
- **Sell (`ShopSellItem`):** rejects unowned (`NotOwned`), non-sellable starter items (`CannotSell`), and selling the
  last owned bot (`CannotSell`). Removes the item, unequips it, and if it was the selected bot selects the first
  remaining owned bot.
- **Equipment and generation matching:** switching bots (`AvatarSelectBot`, `AvatarCycleBot`, `LobbyChangeBot`)
  unequips any equipped non-bot item whose generation differs from the new bot's generation
  (`avatarMenuGui.gui:975-988`). Equipping a mismatched-generation item returns `WrongGeneration`
  (`server/gamelobby.cs:239-240`).
- **Attributes (`AvatarChangeAttr`):** owner exception (2026-11-28). The attributes belong to the player, not the bot:
  a fixed budget of 400 points, each stat in `50..=200`, and switching bots changes none of them. The original added
  XP bonuses to the bot's base (`avatarMenuGui.gui:890-913`, `:989-1018`). Rules: [Player attributes](player-attributes.md).

## Lobby setup rules

Ported directly from `base/server/gamelobby.cs` and `base/missionList.cs`:

- **Missions (`missionList.cs`):** 10 missions in `dbIndex` order (`0..=9`: `world_1`, `world_2`, `world_3`, `world_4`,
  `world_5`, `swamp`, `Islands`, `iceland` in Gen 1; `metalworld_2`, `deadcolony` in Gen 2). Cycling wraps and filters
  to Gen 1 in channels 1–3 and Gen 2 in channel 888 as set in `server/server.cs:27-34` (`server/gamelobby.cs:91-103`).
- **Turn time (`server/gamelobby.cs:145-167`):** `turn_time_pos` cycles `0..=2` with wrapping; duration is
  `(turn_time_pos + 5) * 3` seconds (`15`, `18`, `21`; default `0` = `15` s).
- **Bots per client (`server/gamelobby.cs:168-183`):** cycles `1..=2` with wrapping (default `1`).
- **Wind (`server/gamelobby.cs:32,373-381`):** boolean toggle, default `true`.
- **Loadout validation (`server/gamelobby.cs:270-302`):** `cur_payload <= selected_bot.payload`,
  `used_slots <= 10` (counting only equipped non-bot items with `payload > 0`; drones have `payload == 0`), and all
  equipped items match the selected bot's generation.
- **Room admission.** Before publishing a kit, action 38 selects the first owned bot of the room generation if the equipped bot belongs to the other generation. Room bot cycling uses that same filter (`base/server/clientConnection.cs:116-151`).
- **Ready lock (`server/gamelobby.cs:188,206,226,314-332`):** marking ready requires a valid loadout. While ready,
  team, bot, and item toggles return `LockedWhileReady`.
- **Start (`server/gamelobby.cs:333-372`):** `LobbyStartMission` requires `is_admin && lobby_ready && loadout_valid`
  and transitions `GameLobby` -> `InMatch`. For a directory/server-confirmed launch, `MatchLaunchConfirmed` (action
  `37`) transitions any ready guest or host (`lobby_ready && loadout_valid`) from `GameLobby` -> `InMatch` without
  requiring `is_admin`.

## WASM C-ABI and TypeScript bridge

All exports in `packages/classic-menu/src/ffi.rs` are `extern "C"` scalar functions prefixed `botzin_classic_menu_`
(ADR 0007, no `wasm-bindgen`). `packages/classic-menu/src/classic-menu-wasm.ts` instantiates the module and exposes
a typed `ClassicMenuController` with `dispatch`, `snapshot`, `catalog`, `missions`, and `dispose`.
`botzin_classic_menu_set_standing(handle, points, level)` (`setStanding`) replaces the profile's points and level with
the account's committed standing (ADR 0062); it refuses a level outside 1..=3. `open_server_list` keeps the original
gate, `room >= level` (`script:base/client/ui/mainMenuGui.gui:131-147`).

## Covers

- `packages/classic-menu/` the Rust/WASM classic menu crate and TypeScript bridge
