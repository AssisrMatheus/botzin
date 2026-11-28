//! Core pre-match navigation, free shop, avatar equipment, and lobby setup state machine.
//!
//! All state is plain data (`INV-DATA-001`) with deterministic transitions driven by numeric
//! [`MenuAction`] commands.
//! spec: docs/specs/game/classic-menu.md#screens-and-navigation

use crate::catalog::{
    CATALOG, DEFAULT_BOT_ID, DEFAULT_EQUIPPED_ITEM_IDS, MISSIONS, STARTER_ITEM_IDS, item_by_id,
    mission_by_index,
};
use botzin_game_schema::common::{ATTRIBUTE_BUDGET, ATTRIBUTE_MAX, ATTRIBUTE_MIN, Attributes};

use crate::types::{
    ActionStatus, ItemCategory, MenuAction, MenuOverlay, MenuScreen, RoomLevel, ShopMode, StatKind,
    top_bar,
};

/// Maximum value for any total avatar attribute (`avatarMenuGui.gui:890,1004`), widened from the shared contract.
/// spec: docs/specs/game/player-attributes.md#budget
pub const MAX_STAT_VALUE: u32 = ATTRIBUTE_MAX as u32;

/// Floor every attribute holds regardless of the bot: the "base" the Avatar rows count bonus points above.
/// spec: docs/specs/game/player-attributes.md#avatar-screen
pub const MIN_STAT_VALUE: u32 = ATTRIBUTE_MIN as u32;

/// Points the player places above the four floors: `ATTRIBUTE_BUDGET - 4 * ATTRIBUTE_MIN` (`200`).
/// spec: docs/specs/game/player-attributes.md#avatar-screen
pub const ATTRIBUTE_POOL: u32 = (ATTRIBUTE_BUDGET - 4 * ATTRIBUTE_MIN) as u32;

/// Bonus points per attribute in the default allocation (`100 - 50`).
/// spec: docs/specs/game/player-attributes.md#budget
pub const DEFAULT_STAT_BONUS: u32 = (Attributes::DEFAULT.st - ATTRIBUTE_MIN) as u32;

/// Maximum number of non-drone equipped weapon/engineering slots (`server/gamelobby.cs:301`).
pub const MAX_ITEM_SLOTS: u32 = 10;

/// One owned inventory entry (`$UserItens` in `base/mase.cs:565-573`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OwnedItem {
    /// Catalog item ID.
    pub item_id: u32,
    /// Whether this item is currently enabled/equipped for the active loadout.
    pub equipped: bool,
}

/// Computed loadout totals (`GameConnection::checkItems`, `base/server/gamelobby.cs:270-302`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LoadoutSummary {
    /// Sum of payload weights for equipped non-bot items matching the selected bot's generation.
    pub cur_payload: u32,
    /// Selected bot's maximum payload capacity.
    pub max_payload: u32,
    /// Count of equipped non-bot items with `payload > 0` (drones have `payload == 0`).
    pub used_slots: u32,
    /// Whether `cur_payload <= max_payload && used_slots <= 10 && all_items_same_generation`.
    pub valid: bool,
}

/// Pre-match lobby setup state (`base/server/gamelobby.cs`).
/// spec: docs/specs/game/classic-menu.md#lobby-setup-rules
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LobbyState {
    /// Zero-based index into [`MISSIONS`] (`0..=9`).
    pub mission_index: u32,
    /// Turn-time selector index (`0..=2` -> `15`, `18`, `21` seconds).
    pub turn_time_pos: u32,
    /// Bots per client (`1..=2`).
    pub players_per_client: u32,
    /// Active team (`1` = Red, `2` = White).
    pub team: u8,
    /// Bitflags: bit 0 = `wind_enabled`, bit 1 = `lobby_ready`, bit 2 = `is_admin`.
    flags: u8,
}

impl LobbyState {
    /// Flag bit for wind enabled (`$Game::Wind = 1`).
    const FLAG_WIND: u8 = 1 << 0;
    /// Flag bit for client ready (`%client.lobbyReady`).
    const FLAG_READY: u8 = 1 << 1;
    /// Flag bit for room host/admin (`%client.isAdmin`).
    const FLAG_ADMIN: u8 = 1 << 2;

    /// Returns whether wind is enabled in the lobby (`$Game::Wind`).
    #[must_use]
    pub const fn wind_enabled(&self) -> bool {
        (self.flags & Self::FLAG_WIND) != 0
    }

    /// Sets whether wind is enabled.
    pub const fn set_wind_enabled(&mut self, enabled: bool) {
        if enabled {
            self.flags |= Self::FLAG_WIND;
        } else {
            self.flags &= !Self::FLAG_WIND;
        }
    }

    /// Returns whether the local player is marked ready (`%client.lobbyReady`).
    #[must_use]
    pub const fn lobby_ready(&self) -> bool {
        (self.flags & Self::FLAG_READY) != 0
    }

    /// Sets whether the local player is marked ready.
    pub const fn set_lobby_ready(&mut self, ready: bool) {
        if ready {
            self.flags |= Self::FLAG_READY;
        } else {
            self.flags &= !Self::FLAG_READY;
        }
    }

    /// Returns whether the local player is room host/admin (`%client.isAdmin`).
    #[must_use]
    pub const fn is_admin(&self) -> bool {
        (self.flags & Self::FLAG_ADMIN) != 0
    }

    /// Sets whether the local player is room host/admin.
    pub const fn set_is_admin(&mut self, admin: bool) {
        if admin {
            self.flags |= Self::FLAG_ADMIN;
        } else {
            self.flags &= !Self::FLAG_ADMIN;
        }
    }

    /// Computes turn duration in seconds using `getTurnTimeByPos`: `(pos + 5) * 3` (`server/gamelobby.cs:166`).
    #[must_use]
    pub const fn turn_time_secs(&self) -> u32 {
        (self.turn_time_pos + 5) * 3
    }
}

impl Default for LobbyState {
    fn default() -> Self {
        Self {
            mission_index: 0,
            turn_time_pos: 0,
            players_per_client: 1,
            team: 1,
            flags: Self::FLAG_WIND | Self::FLAG_ADMIN,
        }
    }
}

/// Player profile, shop balances, and XP attribute allocations (`UserInfo` in `base/mase.cs`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ProfileState {
    /// Player room level (`1..=3`, default `1`, `mase.cs:132`).
    pub level: u32,
    /// Shop pricing mode (`Free` by default under owner exception).
    pub shop_mode: ShopMode,
    /// Current credit balance (used in `ShopMode::OriginalEconomy`).
    pub credits: u32,
    /// Current gold balance (used in `ShopMode::OriginalEconomy`).
    pub gold: u32,
    /// Accumulated player score (distinct from spendable XP in `UserInfo`, `base/mase.cs:443`).
    pub points: i32,
    /// Points the player placed above the attribute floor in ST, DX, IQ, HT order; the attribute is `50 + bonus`.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    pub bonus_stats: [u32; 4],
    /// The last complete allocation's bonuses (no points unplaced): what the save stores, so a reload in the middle of
    /// an edit restores a valid allocation instead of refusing the whole profile.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    pub placed_stats: [u32; 4],
    /// Policy flags: bit 0 = `promo_button`, bit 1 = `require_g2_bot_for_champ`, bit 2 = `single_player`.
    flags: u8,
}

impl ProfileState {
    /// Flag bit for `UserInfo.PromoButton` (enables G2 championship & G2 shop items).
    const FLAG_PROMO: u8 = 1 << 0;
    /// Flag bit for enforcing online G2 bot ownership gate on room `888` (`ServerListMenuGui.gui:198`).
    const FLAG_REQUIRE_G2_BOT: u8 = 1 << 1;
    /// Flag bit for `$SinglePlayer` mode (disables top bar on `ServerList` and `BuddyTOP`).
    const FLAG_SINGLE_PLAYER: u8 = 1 << 2;

    /// Returns whether G2 promotional access is enabled.
    #[must_use]
    pub const fn promo_button(&self) -> bool {
        (self.flags & Self::FLAG_PROMO) != 0
    }

    /// Sets G2 promotional access.
    pub const fn set_promo_button(&mut self, enabled: bool) {
        if enabled {
            self.flags |= Self::FLAG_PROMO;
        } else {
            self.flags &= !Self::FLAG_PROMO;
        }
    }

    /// Returns whether room `888` requires owning a Gen-2 bot (online parity rule).
    #[must_use]
    pub const fn require_g2_bot_for_champ(&self) -> bool {
        (self.flags & Self::FLAG_REQUIRE_G2_BOT) != 0
    }

    /// Sets whether room `888` requires owning a Gen-2 bot.
    pub const fn set_require_g2_bot_for_champ(&mut self, required: bool) {
        if required {
            self.flags |= Self::FLAG_REQUIRE_G2_BOT;
        } else {
            self.flags &= !Self::FLAG_REQUIRE_G2_BOT;
        }
    }

    /// Returns whether `$SinglePlayer` mode is active.
    #[must_use]
    pub const fn single_player(&self) -> bool {
        (self.flags & Self::FLAG_SINGLE_PLAYER) != 0
    }

    /// Sets `$SinglePlayer` mode.
    pub const fn set_single_player(&mut self, single_player: bool) {
        if single_player {
            self.flags |= Self::FLAG_SINGLE_PLAYER;
        } else {
            self.flags &= !Self::FLAG_SINGLE_PLAYER;
        }
    }

    /// Unplaced attribute points (`NUVal`, `avatarMenuGui.gui:920`): the fixed pool minus the placed bonuses.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    #[must_use]
    pub const fn xp_remaining(&self) -> u32 {
        let spent = self.bonus_stats[0]
            .saturating_add(self.bonus_stats[1])
            .saturating_add(self.bonus_stats[2])
            .saturating_add(self.bonus_stats[3]);
        ATTRIBUTE_POOL.saturating_sub(spent)
    }
}

/// Complete classic pre-match menu, shop, avatar, and lobby state machine.
/// spec: docs/specs/game/classic-menu.md#screens-and-navigation
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuState {
    /// Active top-level screen.
    pub screen: MenuScreen,
    /// Active modal overlay (`None` when no dialog is pushed).
    pub overlay: MenuOverlay,
    /// Selected room level (`1`, `2`, `3`, or `888`).
    pub room_level: RoomLevel,
    /// Active options tab (`0..=3`: Video, Audio, Keys, Misc).
    pub options_tab: u32,
    /// Active avatar shop category tab (`0..=4`: Weapons, Bots, Items, Engineering, Drones).
    pub shop_tab: u32,
    /// Currently selected buy item ID (`$SelBuyItem`, `0` if none).
    pub selected_buy_item: u32,
    /// Currently selected sell item ID (`$SelSellItem`, `0` if none).
    pub selected_sell_item: u32,
    /// Active bot item ID (`$botType[$pref::Player::botType]`).
    pub selected_bot_id: u32,
    /// Result of the most recent [`Self::dispatch`] call.
    pub last_status: ActionStatus,
    /// Player profile, shop mode, balances, and XP stats.
    pub profile: ProfileState,
    /// Lobby setup state.
    pub lobby: LobbyState,
    /// Owned items in acquisition order.
    pub owned_items: Vec<OwnedItem>,
}

impl Default for MenuState {
    fn default() -> Self {
        Self::new(ShopMode::Free)
    }
}

impl MenuState {
    /// Creates a new pre-match menu state starting on [`MenuScreen::MainMenu`]; the shell opens [`MenuScreen::Login`] first when the
    /// player has no account session (owner exception 1).
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    #[must_use]
    pub fn new(shop_mode: ShopMode) -> Self {
        let owned_items = CATALOG
            .iter()
            .filter(|item| {
                STARTER_ITEM_IDS.contains(&item.id)
                    || (shop_mode == ShopMode::Free && item.category == ItemCategory::Bot)
            })
            .map(|item| OwnedItem {
                item_id: item.id,
                equipped: DEFAULT_EQUIPPED_ITEM_IDS.contains(&item.id),
            })
            .collect();

        let profile_flags = match shop_mode {
            ShopMode::Free => ProfileState::FLAG_PROMO,
            ShopMode::OriginalEconomy => {
                ProfileState::FLAG_PROMO | ProfileState::FLAG_REQUIRE_G2_BOT
            }
        };

        Self {
            screen: MenuScreen::MainMenu,
            overlay: MenuOverlay::None,
            room_level: RoomLevel::Rookie,
            options_tab: 0,
            shop_tab: 0,
            selected_buy_item: 0,
            selected_sell_item: 0,
            selected_bot_id: DEFAULT_BOT_ID,
            last_status: ActionStatus::Ok,
            profile: ProfileState {
                level: 1,
                shop_mode,
                credits: 0,
                gold: 0,
                points: 0,
                bonus_stats: [DEFAULT_STAT_BONUS; 4],
                placed_stats: [DEFAULT_STAT_BONUS; 4],
                flags: profile_flags,
            },
            lobby: LobbyState::default(),
            owned_items,
        }
    }

    /// Computes the `InfoGui` top-bar visibility and active button bitmask.
    /// spec: docs/specs/game/classic-menu.md#top-bar-infogui
    #[must_use]
    pub const fn top_bar_mask(&self) -> u32 {
        match self.screen {
            // `loginGui.gui` has no `InfoGui` strip.
            MenuScreen::Login => 0,
            MenuScreen::InMatch => {
                if matches!(self.overlay, MenuOverlay::InGameOptions) {
                    // `optionsMenuGui.cs:183-190`: in-game options disables all five top-bar buttons.
                    top_bar::VISIBLE | top_bar::EXIT
                } else {
                    0
                }
            }
            MenuScreen::GameLobby => {
                // `client/gamelobby.cs:23-26`: Avatar, Options, Credits, Help disabled in lobby.
                let mut mask = top_bar::VISIBLE | top_bar::EXIT;
                if !self.profile.single_player() {
                    mask |= top_bar::BUDDY;
                }
                mask
            }
            MenuScreen::ServerList => {
                if self.profile.single_player() {
                    // `ServerListMenuGui.gui:221-227`: all 5 disabled in single-player.
                    top_bar::VISIBLE | top_bar::EXIT
                } else {
                    top_bar::VISIBLE
                        | top_bar::AVATAR
                        | top_bar::BUDDY
                        | top_bar::OPTIONS
                        | top_bar::CREDITS
                        | top_bar::HELP
                        | top_bar::EXIT
                }
            }
            MenuScreen::MainMenu
            | MenuScreen::Avatar
            | MenuScreen::Options
            | MenuScreen::Credits
            | MenuScreen::Help => {
                let mut mask = top_bar::VISIBLE
                    | top_bar::AVATAR
                    | top_bar::OPTIONS
                    | top_bar::CREDITS
                    | top_bar::HELP
                    | top_bar::EXIT;
                if !self.profile.single_player() {
                    mask |= top_bar::BUDDY;
                }
                mask
            }
        }
    }

    /// Returns whether an item ID is owned by the player.
    #[must_use]
    pub fn is_owned(&self, item_id: u32) -> bool {
        self.owned_items.iter().any(|slot| slot.item_id == item_id)
    }

    /// Returns whether an item ID is currently equipped (selected bot or enabled non-bot item).
    #[must_use]
    pub fn is_equipped(&self, item_id: u32) -> bool {
        if item_id == self.selected_bot_id {
            return true;
        }
        self.owned_items
            .iter()
            .any(|slot| slot.item_id == item_id && slot.equipped)
    }

    /// Returns the attribute floor (`50`), the same for every stat and every bot.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    #[must_use]
    pub const fn stat_base(&self, _stat: StatKind) -> u32 {
        MIN_STAT_VALUE
    }

    /// Returns the points placed above the floor for `stat`.
    #[must_use]
    pub const fn stat_bonus(&self, stat: StatKind) -> u32 {
        match stat {
            StatKind::St => self.profile.bonus_stats[0],
            StatKind::Dx => self.profile.bonus_stats[1],
            StatKind::Iq => self.profile.bonus_stats[2],
            StatKind::Ht => self.profile.bonus_stats[3],
        }
    }

    /// The last complete allocation (no points unplaced), in `[ST, DX, IQ, HT]` order: what the profile save stores.
    /// Equal to [`Self::attributes`] whenever no points are unplaced.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    #[must_use]
    pub fn placed_attributes(&self) -> Attributes {
        let value = |bonus: u32| {
            u16::try_from(MIN_STAT_VALUE.saturating_add(bonus)).unwrap_or(ATTRIBUTE_MAX)
        };
        let [st, dx, iq, ht] = self.profile.placed_stats;
        Attributes {
            st: value(st),
            dx: value(dx),
            iq: value(iq),
            ht: value(ht),
        }
    }

    /// The player's four attribute values in `[ST, DX, IQ, HT]` order, the allocation a match uses.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    #[must_use]
    pub fn attributes(&self) -> Attributes {
        let value = |stat| u16::try_from(self.stat_total(stat)).unwrap_or(ATTRIBUTE_MAX);
        Attributes {
            st: value(StatKind::St),
            dx: value(StatKind::Dx),
            iq: value(StatKind::Iq),
            ht: value(StatKind::Ht),
        }
    }

    /// Returns the player's attribute value (`base + bonus`, at most `200`).
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    #[must_use]
    pub fn stat_total(&self, stat: StatKind) -> u32 {
        self.stat_base(stat).saturating_add(self.stat_bonus(stat))
    }

    /// Computes payload, slot usage, and validity (`GameConnection::checkItems`, `server/gamelobby.cs:270-302`).
    /// spec: docs/specs/game/classic-menu.md#lobby-setup-rules
    #[must_use]
    pub fn loadout_summary(&self) -> LoadoutSummary {
        let Some(bot) = item_by_id(self.selected_bot_id) else {
            return LoadoutSummary {
                cur_payload: 0,
                max_payload: 0,
                used_slots: 0,
                valid: false,
            };
        };

        let mut cur_payload = 0_u32;
        let mut used_slots = 0_u32;
        let mut all_valid = true;

        for slot in &self.owned_items {
            if !slot.equipped {
                continue;
            }
            let Some(item) = item_by_id(slot.item_id) else {
                all_valid = false;
                continue;
            };
            if item.category == ItemCategory::Bot {
                continue;
            }
            if item.generation == bot.generation {
                cur_payload = cur_payload.saturating_add(item.payload);
                if item.payload > 0 {
                    used_slots = used_slots.saturating_add(1);
                }
            } else {
                all_valid = false;
            }
        }

        let valid = cur_payload <= bot.payload && used_slots <= MAX_ITEM_SLOTS && all_valid;
        LoadoutSummary {
            cur_payload,
            max_payload: bot.payload,
            used_slots,
            valid,
        }
    }

    /// Returns whether the lobby can start the match (`server/gamelobby.cs:364`).
    #[must_use]
    pub fn can_start(&self) -> bool {
        self.screen == MenuScreen::GameLobby
            && self.lobby.is_admin()
            && self.lobby.lobby_ready()
            && self.loadout_summary().valid
    }

    /// Dispatches one numeric action with two scalar arguments and records [`Self::last_status`].
    /// spec: docs/specs/game/classic-menu.md#wasm-c-abi-and-typescript-bridge
    pub fn dispatch(&mut self, action: MenuAction, arg0: i32, arg1: i32) -> ActionStatus {
        let status = if self.leaves_avatar_with_unplaced_points(action) {
            ActionStatus::UnplacedPoints
        } else {
            self.run_action(action, arg0, arg1)
        };
        self.last_status = status;
        status
    }

    /// Whether `action` would leave the Avatar screen while attribute points remain unplaced.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn leaves_avatar_with_unplaced_points(&self, action: MenuAction) -> bool {
        self.screen == MenuScreen::Avatar
            && self.overlay == MenuOverlay::None
            && self.profile.xp_remaining() > 0
            && matches!(
                action,
                MenuAction::Back
                    | MenuAction::OpenLogin
                    | MenuAction::OpenOptions
                    | MenuAction::OpenCredits
                    | MenuAction::OpenHelp
            )
    }

    /// Runs one action without the Avatar exit guard.
    fn run_action(&mut self, action: MenuAction, arg0: i32, arg1: i32) -> ActionStatus {
        match action {
            MenuAction::OpenServerList => self.open_server_list(arg0),
            MenuAction::OpenAvatar => self.open_top_bar_screen(MenuScreen::Avatar, top_bar::AVATAR),
            MenuAction::OpenOptions => self.open_options(),
            MenuAction::OpenCredits => {
                self.open_top_bar_screen(MenuScreen::Credits, top_bar::CREDITS)
            }
            MenuAction::OpenHelp => self.open_top_bar_screen(MenuScreen::Help, top_bar::HELP),
            MenuAction::Back => self.go_back(),
            MenuAction::OpenCreateGame => self.open_create_game(),
            MenuAction::HostGame => self.host_game(arg0),
            MenuAction::JoinGame => self.join_game(),
            MenuAction::QuickPlayLobby => self.quick_play_lobby(arg0),
            MenuAction::LeaveLobby => self.leave_lobby(),
            MenuAction::LobbySelectMission => self.lobby_select_mission(arg0),
            MenuAction::LobbySelectTurnTime => self.lobby_select_turn_time(arg0),
            MenuAction::LobbySelectNumBotz => self.lobby_select_num_botz(arg0),
            MenuAction::LobbyToggleWind => self.lobby_toggle_wind(),
            MenuAction::LobbyChangeTeam => self.lobby_change_team(),
            MenuAction::LobbyChangeBot => self.lobby_change_bot(arg0),
            MenuAction::LobbyToggleItem => self.lobby_toggle_item(arg0),
            MenuAction::LobbyToggleReady => self.lobby_toggle_ready(),
            MenuAction::LobbyStartMission => self.lobby_start_mission(),
            MenuAction::MatchOpenEscape => self.match_set_overlay(MenuOverlay::InGameEscape),
            MenuAction::MatchCloseOverlay => self.match_set_overlay(MenuOverlay::None),
            MenuAction::MatchShowEndGame => self.match_set_overlay(MenuOverlay::EndGame),
            MenuAction::MatchReturnToLobby => self.match_return_to_lobby(),
            MenuAction::MatchLeaveToServerList => self.match_leave(MenuScreen::ServerList),
            MenuAction::MatchLeaveToMainMenu => self.match_leave(MenuScreen::MainMenu),
            MenuAction::ShopSelectTab => self.shop_select_tab(arg0),
            MenuAction::ShopSelectBuyItem => self.shop_select_buy_item(arg0),
            MenuAction::ShopSelectSellItem => self.shop_select_sell_item(arg0),
            MenuAction::ShopBuyItem => self.shop_buy_item(arg0),
            MenuAction::ShopSellItem => self.shop_sell_item(arg0),
            MenuAction::AvatarSelectBot => self.avatar_select_bot(arg0),
            MenuAction::AvatarCycleBot => self.avatar_cycle_bot(arg0),
            MenuAction::AvatarToggleEquip => self.avatar_toggle_equip(arg0),
            MenuAction::AvatarChangeAttr => self.avatar_change_attr(arg0, arg1),
            MenuAction::OptionsSelectTab => self.options_select_tab(arg0),
            MenuAction::MatchLaunchConfirmed => self.match_launch_confirmed(),
            MenuAction::PrepareRoomKit => self.prepare_room_kit(),
            MenuAction::OpenLogin => self.open_login(),
            MenuAction::ContinueAsGuest => self.continue_as_guest(),
        }
    }

    /// `openServerList(level)` (`main.cs:486`, `mainMenuGui.gui:115,145-146`, `ServerListMenuGui.gui:198-215`).
    fn open_server_list(&mut self, raw_level: i32) -> ActionStatus {
        if self.screen != MenuScreen::MainMenu || self.overlay != MenuOverlay::None {
            return ActionStatus::InvalidTransition;
        }
        let Ok(raw_u32) = u32::try_from(raw_level) else {
            return ActionStatus::InvalidArg;
        };
        let Ok(level) = RoomLevel::try_from(raw_u32) else {
            return ActionStatus::InvalidArg;
        };

        match level {
            RoomLevel::Rookie | RoomLevel::Veteran | RoomLevel::Expert => {
                if (level as u32) < self.profile.level {
                    return ActionStatus::LevelRestricted;
                }
            }
            RoomLevel::ChampionshipG2 => {
                if !self.profile.promo_button() && self.profile.shop_mode != ShopMode::Free {
                    return ActionStatus::LevelRestricted;
                }
                if self.profile.require_g2_bot_for_champ() && !self.owns_g2_bot() {
                    return ActionStatus::NeedsG2Bot;
                }
            }
        }

        self.room_level = level;
        self.ensure_mission_matches_room();
        self.screen = MenuScreen::ServerList;
        self.overlay = MenuOverlay::None;
        ActionStatus::Ok
    }

    /// Navigates to a top-bar screen if its `InfoGui` button is active.
    fn open_top_bar_screen(&mut self, target: MenuScreen, required_bit: u32) -> ActionStatus {
        if self.overlay != MenuOverlay::None || (self.top_bar_mask() & required_bit) == 0 {
            return ActionStatus::InvalidTransition;
        }
        self.screen = target;
        if target == MenuScreen::Avatar {
            // `avatarMenuGui.gui:594-603`: always wakes on Weapons tab (0).
            self.shop_tab = 0;
        }
        ActionStatus::Ok
    }

    /// Opens the optional `Login` screen from an out-of-room screen without an overlay.
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    fn open_login(&mut self) -> ActionStatus {
        if self.overlay != MenuOverlay::None
            || !matches!(
                self.screen,
                MenuScreen::MainMenu
                    | MenuScreen::ServerList
                    | MenuScreen::Avatar
                    | MenuScreen::Options
                    | MenuScreen::Credits
                    | MenuScreen::Help
            )
        {
            return ActionStatus::InvalidTransition;
        }
        self.screen = MenuScreen::Login;
        ActionStatus::Ok
    }

    /// Leaves `Login` for `MainMenu` as a guest.
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    fn continue_as_guest(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::Login || self.overlay != MenuOverlay::None {
            return ActionStatus::InvalidTransition;
        }
        self.screen = MenuScreen::MainMenu;
        ActionStatus::Ok
    }

    /// Opens `Options` from the top bar or `InGameOptions` from `InMatch` / `InGameEscape`.
    fn open_options(&mut self) -> ActionStatus {
        if self.screen == MenuScreen::InMatch {
            if matches!(
                self.overlay,
                MenuOverlay::None | MenuOverlay::InGameEscape | MenuOverlay::InGameOptions
            ) {
                self.overlay = MenuOverlay::InGameOptions;
                self.options_tab = 0;
                return ActionStatus::Ok;
            }
            return ActionStatus::InvalidTransition;
        }
        let status = self.open_top_bar_screen(MenuScreen::Options, top_bar::OPTIONS);
        if status == ActionStatus::Ok {
            self.options_tab = 0;
        }
        status
    }

    /// Context-sensitive Back / Close action across all screens and overlays.
    fn go_back(&mut self) -> ActionStatus {
        match (self.screen, self.overlay) {
            (MenuScreen::ServerList, MenuOverlay::CreateGame)
            | (
                MenuScreen::InMatch,
                MenuOverlay::InGameEscape | MenuOverlay::InGameOptions | MenuOverlay::EndGame,
            ) => {
                self.overlay = MenuOverlay::None;
                ActionStatus::Ok
            }
            (
                MenuScreen::ServerList
                | MenuScreen::Avatar
                | MenuScreen::Options
                | MenuScreen::Credits
                | MenuScreen::Help,
                MenuOverlay::None,
            ) => {
                self.screen = MenuScreen::MainMenu;
                ActionStatus::Ok
            }
            (MenuScreen::GameLobby, MenuOverlay::None) => self.leave_lobby(),
            (MenuScreen::Login, MenuOverlay::None) => self.continue_as_guest(),
            _ => ActionStatus::InvalidTransition,
        }
    }

    /// Opens `CreateGameDlg` over `ServerList`.
    fn open_create_game(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::ServerList || self.overlay != MenuOverlay::None {
            return ActionStatus::InvalidTransition;
        }
        self.overlay = MenuOverlay::CreateGame;
        ActionStatus::Ok
    }

    /// Hosts a room (`creategameDlg.gui:150-162`, `main.cs:426-449`) and enters `GameLobby` as admin.
    fn host_game(&mut self, trimmed_name_len: i32) -> ActionStatus {
        if self.screen != MenuScreen::ServerList
            || !matches!(self.overlay, MenuOverlay::None | MenuOverlay::CreateGame)
        {
            return ActionStatus::InvalidTransition;
        }
        if trimmed_name_len < 2 {
            return ActionStatus::RoomNameTooShort;
        }
        self.enter_lobby(true);
        ActionStatus::Ok
    }

    /// Joins a room from `ServerList` and enters `GameLobby` as non-admin.
    fn join_game(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::ServerList || self.overlay != MenuOverlay::None {
            return ActionStatus::InvalidTransition;
        }
        self.enter_lobby(false);
        ActionStatus::Ok
    }

    /// Direct local host from `MainMenu` -> `GameLobby` (analogous to `$SinglePlayer` -> `hostGame()`).
    fn quick_play_lobby(&mut self, raw_level: i32) -> ActionStatus {
        if self.screen != MenuScreen::MainMenu || self.overlay != MenuOverlay::None {
            return ActionStatus::InvalidTransition;
        }
        let level = if raw_level == 0 {
            RoomLevel::Rookie
        } else {
            let Ok(raw_u32) = u32::try_from(raw_level) else {
                return ActionStatus::InvalidArg;
            };
            let Ok(parsed) = RoomLevel::try_from(raw_u32) else {
                return ActionStatus::InvalidArg;
            };
            parsed
        };
        self.room_level = level;
        self.enter_lobby(true);
        ActionStatus::Ok
    }

    /// The original admits the selected bot or the first available bot from the room's generation
    /// (`server/clientConnection.cs:116-151`).
    fn prepare_room_kit(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::ServerList {
            return ActionStatus::InvalidTransition;
        }
        let generation = self.room_generation_filter();
        if item_by_id(self.selected_bot_id).is_some_and(|bot| bot.generation == generation) {
            return ActionStatus::Ok;
        }
        let Some(bot) = self
            .owned_items
            .iter()
            .filter_map(|slot| item_by_id(slot.item_id))
            .find(|item| item.category == ItemCategory::Bot && item.generation == generation)
        else {
            return ActionStatus::NeedsG2Bot;
        };
        self.apply_selected_bot(bot.id);
        ActionStatus::Ok
    }

    /// Initializes lobby defaults and enters `GameLobby` (`server/gamelobby.cs:1-50`).
    fn enter_lobby(&mut self, is_admin: bool) {
        self.screen = MenuScreen::GameLobby;
        self.overlay = MenuOverlay::None;
        self.lobby.set_is_admin(is_admin);
        self.lobby.set_lobby_ready(false);
        self.ensure_mission_matches_room();
    }

    /// Leaves `GameLobby` -> `ServerList` (`client/gamelobby.cs:406-416`, `serverConnection.cs:147`).
    fn leave_lobby(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        self.lobby.set_lobby_ready(false);
        self.overlay = MenuOverlay::None;
        self.screen = MenuScreen::ServerList;
        ActionStatus::Ok
    }

    /// Cycles the lobby mission (`serverCmdSelectMission`, `server/gamelobby.cs:83-107`).
    fn lobby_select_mission(&mut self, dir: i32) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.lobby.is_admin() {
            return ActionStatus::NotAdmin;
        }
        let step = step_dir(dir);
        if step == 0 {
            return ActionStatus::InvalidArg;
        }
        let gen_filter = self.room_generation_filter();
        let count = MISSIONS.len();
        let mut idx = usize::try_from(self.lobby.mission_index).unwrap_or(0) % count;

        for _ in 0..count {
            idx = wrap_step(idx, count, step);
            if let Some(entry) = MISSIONS.get(idx)
                && entry.generation == gen_filter
            {
                self.lobby.mission_index = entry.num;
                return ActionStatus::Ok;
            }
        }
        ActionStatus::Ok
    }

    /// Cycles lobby turn time (`serverCmdSelectTurnTime`, `server/gamelobby.cs:145-167`).
    fn lobby_select_turn_time(&mut self, dir: i32) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.lobby.is_admin() {
            return ActionStatus::NotAdmin;
        }
        let step = step_dir(dir);
        if step == 0 {
            return ActionStatus::InvalidArg;
        }
        let cur = usize::try_from(self.lobby.turn_time_pos).unwrap_or(0) % 3;
        let next = wrap_step(cur, 3, step);
        self.lobby.turn_time_pos = u32::try_from(next).unwrap_or(0);
        ActionStatus::Ok
    }

    /// Cycles lobby bots per client (`serverCmdSelectNumBotz`, `server/gamelobby.cs:168-183`).
    fn lobby_select_num_botz(&mut self, dir: i32) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.lobby.is_admin() {
            return ActionStatus::NotAdmin;
        }
        let step = step_dir(dir);
        if step == 0 {
            return ActionStatus::InvalidArg;
        }
        self.lobby.players_per_client = if self.lobby.players_per_client == 1 {
            2
        } else {
            1
        };
        ActionStatus::Ok
    }

    /// Toggles wind (`serverCmdToggleWind`, `server/gamelobby.cs:373-381`).
    fn lobby_toggle_wind(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.lobby.is_admin() {
            return ActionStatus::NotAdmin;
        }
        self.lobby.set_wind_enabled(!self.lobby.wind_enabled());
        ActionStatus::Ok
    }

    /// Switches team `1 <-> 2` (`serverCmdChangeTeam`, `server/gamelobby.cs:184-202`).
    fn lobby_change_team(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if self.lobby.lobby_ready() {
            return ActionStatus::LockedWhileReady;
        }
        self.lobby.team = if self.lobby.team == 1 { 2 } else { 1 };
        ActionStatus::Ok
    }

    /// Cycles owned bot in lobby (`serverCmdChangeBotType`, `server/gamelobby.cs:203-222`).
    fn lobby_change_bot(&mut self, dir: i32) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if self.lobby.lobby_ready() {
            return ActionStatus::LockedWhileReady;
        }
        self.cycle_owned_bot(dir)
    }

    /// Toggles item equip in lobby (`serverCmdSelectItem`, `server/gamelobby.cs:223-247`).
    fn lobby_toggle_item(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if self.lobby.lobby_ready() {
            return ActionStatus::LockedWhileReady;
        }
        self.toggle_equip_item(raw_item_id)
    }

    /// Toggles ready state (`serverCmdChangeReady`, `server/gamelobby.cs:314-332`).
    fn lobby_toggle_ready(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.lobby.lobby_ready() && !self.loadout_summary().valid {
            return ActionStatus::InvalidLoadout;
        }
        self.lobby.set_lobby_ready(!self.lobby.lobby_ready());
        ActionStatus::Ok
    }

    /// Starts the match (`serverCmdStartMission`, `server/gamelobby.cs:360-372`).
    fn lobby_start_mission(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.can_start() {
            return ActionStatus::CannotStart;
        }
        self.screen = MenuScreen::InMatch;
        self.overlay = MenuOverlay::None;
        ActionStatus::Ok
    }

    /// Directory/server-confirmed launch from `GameLobby` -> `InMatch` for any ready guest or host.
    /// Does not require `is_admin()`, so a guest never impersonates a host (`T-494`).
    fn match_launch_confirmed(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::GameLobby {
            return ActionStatus::InvalidTransition;
        }
        if !self.lobby.lobby_ready() || !self.loadout_summary().valid {
            return ActionStatus::CannotStart;
        }
        self.screen = MenuScreen::InMatch;
        self.overlay = MenuOverlay::None;
        ActionStatus::Ok
    }

    /// Sets an in-match overlay (`InGameEscape`, `EndGame`, or `None`).
    fn match_set_overlay(&mut self, overlay: MenuOverlay) -> ActionStatus {
        if self.screen != MenuScreen::InMatch {
            return ActionStatus::InvalidTransition;
        }
        self.overlay = overlay;
        ActionStatus::Ok
    }

    /// Returns from `InMatch` -> `GameLobby` (`endMission` path: clears ready, keeps lobby config).
    fn match_return_to_lobby(&mut self) -> ActionStatus {
        if self.screen != MenuScreen::InMatch {
            return ActionStatus::InvalidTransition;
        }
        self.overlay = MenuOverlay::None;
        self.lobby.set_lobby_ready(false);
        self.screen = MenuScreen::GameLobby;
        ActionStatus::Ok
    }

    /// Leaves `InMatch` -> `ServerList` or `MainMenu` (`disconnect` path).
    fn match_leave(&mut self, target: MenuScreen) -> ActionStatus {
        if self.screen != MenuScreen::InMatch {
            return ActionStatus::InvalidTransition;
        }
        self.overlay = MenuOverlay::None;
        self.lobby.set_lobby_ready(false);
        self.screen = target;
        ActionStatus::Ok
    }

    /// Selects a shop category tab (`drawItemClass(0..=4)`, `avatarMenuGui.gui:1019-1055`).
    fn shop_select_tab(&mut self, raw_tab: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let Ok(tab) = u32::try_from(raw_tab) else {
            return ActionStatus::InvalidArg;
        };
        if tab > 4 {
            return ActionStatus::InvalidArg;
        }
        self.shop_tab = tab;
        ActionStatus::Ok
    }

    /// Selects a catalog item for purchase (`$SelBuyItem`).
    fn shop_select_buy_item(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let Ok(item_id) = u32::try_from(raw_item_id) else {
            return ActionStatus::InvalidArg;
        };
        if item_by_id(item_id).is_none() {
            return ActionStatus::InvalidItem;
        }
        self.selected_buy_item = item_id;
        ActionStatus::Ok
    }

    /// Selects an owned item for selling (`$SelSellItem`).
    fn shop_select_sell_item(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let Ok(item_id) = u32::try_from(raw_item_id) else {
            return ActionStatus::InvalidArg;
        };
        if !self.is_owned(item_id) {
            return ActionStatus::NotOwned;
        }
        self.selected_sell_item = item_id;
        ActionStatus::Ok
    }

    /// Purchases an item (`buyItem` in `avatarMenuGui.gui:1078`, `mase.cs:638-688`, `shop.go:11-86`).
    /// spec: docs/specs/game/classic-menu.md#catalog-and-shop-rules
    fn shop_buy_item(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let item_id = if raw_item_id == 0 {
            self.selected_buy_item
        } else {
            let Ok(parsed) = u32::try_from(raw_item_id) else {
                return ActionStatus::InvalidArg;
            };
            parsed
        };
        let Some(item) = item_by_id(item_id) else {
            return ActionStatus::InvalidItem;
        };
        if self.is_owned(item.id) {
            return ActionStatus::AlreadyOwned;
        }

        if self.profile.shop_mode == ShopMode::OriginalEconomy {
            if self.profile.credits < item.credits {
                return ActionStatus::InsufficientCredits;
            }
            if self.profile.gold < item.gold {
                return ActionStatus::InsufficientGold;
            }
            self.profile.credits -= item.credits;
            self.profile.gold -= item.gold;
        }

        self.owned_items.push(OwnedItem {
            item_id: item.id,
            equipped: false,
        });
        ActionStatus::Ok
    }

    /// Sells an owned sellable item (`sellItem` in `avatarMenuGui.gui:1104`, `mase.cs:696-746`).
    /// spec: docs/specs/game/classic-menu.md#catalog-and-shop-rules
    fn shop_sell_item(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let item_id = if raw_item_id == 0 {
            self.selected_sell_item
        } else {
            let Ok(parsed) = u32::try_from(raw_item_id) else {
                return ActionStatus::InvalidArg;
            };
            parsed
        };
        let Some(item) = item_by_id(item_id) else {
            return ActionStatus::InvalidItem;
        };
        let Some(pos) = self.owned_items.iter().position(|s| s.item_id == item.id) else {
            return ActionStatus::NotOwned;
        };
        if !item.can_sell {
            return ActionStatus::CannotSell;
        }
        if item.category == ItemCategory::Bot
            && (self.profile.shop_mode == ShopMode::Free || self.owned_bot_count() <= 1)
        {
            return ActionStatus::CannotSell;
        }

        let _ = self.owned_items.remove(pos);
        if self.selected_sell_item == item.id {
            self.selected_sell_item = 0;
        }
        if self.selected_bot_id == item.id
            && let Some(fallback) = self.first_owned_bot_id()
        {
            self.apply_selected_bot(fallback);
        }
        ActionStatus::Ok
    }

    /// Selects an owned bot directly in `Avatar`.
    fn avatar_select_bot(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let Ok(item_id) = u32::try_from(raw_item_id) else {
            return ActionStatus::InvalidArg;
        };
        let Some(item) = item_by_id(item_id) else {
            return ActionStatus::InvalidItem;
        };
        if item.category != ItemCategory::Bot {
            return ActionStatus::InvalidArg;
        }
        if !self.is_owned(item_id) {
            return ActionStatus::NotOwned;
        }
        self.apply_selected_bot(item_id);
        ActionStatus::Ok
    }

    /// Cycles owned bots in `Avatar` (`ObjView::ChangeModel`, `avatarMenuGui.gui:863-928`).
    fn avatar_cycle_bot(&mut self, dir: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        self.cycle_owned_bot(dir)
    }

    /// Toggles equip on an owned non-bot item in `Avatar`.
    fn avatar_toggle_equip(&mut self, raw_item_id: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        self.toggle_equip_item(raw_item_id)
    }

    /// Adjusts an XP bonus attribute (`ChangeAttribute`, `avatarMenuGui.gui:989-1018`).
    fn avatar_change_attr(&mut self, raw_stat: i32, raw_mode: i32) -> ActionStatus {
        if self.screen != MenuScreen::Avatar {
            return ActionStatus::InvalidTransition;
        }
        let Ok(stat_u32) = u32::try_from(raw_stat) else {
            return ActionStatus::InvalidArg;
        };
        let Ok(stat) = StatKind::try_from(stat_u32) else {
            return ActionStatus::InvalidArg;
        };
        let idx = stat as usize;
        let Some(bonus) = self.profile.bonus_stats.get(idx).copied() else {
            return ActionStatus::InvalidArg;
        };

        match raw_mode {
            0 => {
                if bonus == 0 {
                    return ActionStatus::StatAtBound;
                }
                if let Some(slot) = self.profile.bonus_stats.get_mut(idx) {
                    *slot = bonus - 1;
                }
                ActionStatus::Ok
            }
            1 => {
                if self.profile.xp_remaining() == 0 {
                    return ActionStatus::NoXpRemaining;
                }
                if self.stat_base(stat).saturating_add(bonus) >= MAX_STAT_VALUE {
                    return ActionStatus::StatAtBound;
                }
                if let Some(slot) = self.profile.bonus_stats.get_mut(idx) {
                    *slot = bonus + 1;
                }
                // Every point placed again: this is now the allocation the save keeps.
                if self.profile.xp_remaining() == 0 {
                    self.profile.placed_stats = self.profile.bonus_stats;
                }
                ActionStatus::Ok
            }
            _ => ActionStatus::InvalidArg,
        }
    }

    /// Selects an options tab (`drawOptions(0..=3)`, `optionsMenuGui.cs:1-36`).
    fn options_select_tab(&mut self, raw_tab: i32) -> ActionStatus {
        let on_options = self.screen == MenuScreen::Options
            || (self.screen == MenuScreen::InMatch && self.overlay == MenuOverlay::InGameOptions);
        if !on_options {
            return ActionStatus::InvalidTransition;
        }
        let Ok(tab) = u32::try_from(raw_tab) else {
            return ActionStatus::InvalidArg;
        };
        if tab > 3 {
            return ActionStatus::InvalidArg;
        }
        self.options_tab = tab;
        ActionStatus::Ok
    }

    /// Cycles the active bot among owned bots in acquisition order.
    fn cycle_owned_bot(&mut self, dir: i32) -> ActionStatus {
        let step = step_dir(dir);
        if step == 0 {
            return ActionStatus::InvalidArg;
        }
        let bot_ids: Vec<u32> = self
            .owned_items
            .iter()
            .filter_map(|slot| {
                item_by_id(slot.item_id)
                    .filter(|item| {
                        item.category == ItemCategory::Bot
                            && (self.screen != MenuScreen::GameLobby
                                || item.generation == self.room_generation_filter())
                    })
                    .map(|item| item.id)
            })
            .collect();
        let count = bot_ids.len();
        if count == 0 {
            return ActionStatus::InvalidItem;
        }
        let cur = bot_ids
            .iter()
            .position(|&id| id == self.selected_bot_id)
            .unwrap_or(0);
        let next = wrap_step(cur, count, step);
        if let Some(&next_id) = bot_ids.get(next) {
            self.apply_selected_bot(next_id);
        }
        ActionStatus::Ok
    }

    /// Applies a newly selected bot, clamping XP bonuses to `<= 200` and unequipping wrong-gen items.
    fn apply_selected_bot(&mut self, bot_id: u32) {
        self.selected_bot_id = bot_id;
        let Some(bot) = item_by_id(bot_id) else {
            return;
        };

        // NOTE: attributes belong to the player, so a bot switch leaves them alone
        // (spec: docs/specs/game/player-attributes.md#avatar-screen).
        // `avatarMenuGui.gui:975-988`: unequip items whose generation differs from the active bot.
        for slot in &mut self.owned_items {
            if let Some(item) = item_by_id(slot.item_id)
                && item.category != ItemCategory::Bot
                && item.generation != bot.generation
            {
                slot.equipped = false;
            }
        }
    }

    /// Toggles equip on an owned non-bot item, enforcing generation parity with the selected bot.
    fn toggle_equip_item(&mut self, raw_item_id: i32) -> ActionStatus {
        let Ok(item_id) = u32::try_from(raw_item_id) else {
            return ActionStatus::InvalidArg;
        };
        let Some(item) = item_by_id(item_id) else {
            return ActionStatus::InvalidItem;
        };
        if item.category == ItemCategory::Bot {
            return ActionStatus::InvalidArg;
        }
        let Some(bot) = item_by_id(self.selected_bot_id) else {
            return ActionStatus::InvalidItem;
        };
        let Some(slot) = self
            .owned_items
            .iter_mut()
            .find(|slot| slot.item_id == item_id)
        else {
            return ActionStatus::NotOwned;
        };

        if !slot.equipped && item.generation != bot.generation {
            return ActionStatus::WrongGeneration;
        }
        slot.equipped = !slot.equipped;
        ActionStatus::Ok
    }

    /// Resolves the original server generation for a public channel (`server/server.cs:27-34`).
    const fn room_generation_filter(&self) -> u8 {
        match self.room_level {
            RoomLevel::ChampionshipG2 => 2,
            RoomLevel::Rookie | RoomLevel::Veteran | RoomLevel::Expert => 1,
        }
    }

    /// Ensures the active lobby mission matches the room's generation filter (`server/gamelobby.cs:5-21`).
    fn ensure_mission_matches_room(&mut self) {
        let gen_filter = self.room_generation_filter();
        if let Some(current) = mission_by_index(self.lobby.mission_index)
            && current.generation == gen_filter
        {
            return;
        }
        if let Some(first) = MISSIONS.iter().find(|m| m.generation == gen_filter) {
            self.lobby.mission_index = first.num;
        }
    }

    /// Returns whether the player owns at least one Generation-2 bot (`ServerListMenuGui.gui:201-208`).
    fn owns_g2_bot(&self) -> bool {
        self.owned_items.iter().any(|slot| {
            item_by_id(slot.item_id)
                .is_some_and(|item| item.category == ItemCategory::Bot && item.generation == 2)
        })
    }

    /// Counts how many bots the player currently owns.
    fn owned_bot_count(&self) -> usize {
        self.owned_items
            .iter()
            .filter(|slot| {
                item_by_id(slot.item_id).is_some_and(|item| item.category == ItemCategory::Bot)
            })
            .count()
    }

    /// Returns the first owned bot's ID, if any.
    fn first_owned_bot_id(&self) -> Option<u32> {
        self.owned_items.iter().find_map(|slot| {
            item_by_id(slot.item_id)
                .filter(|item| item.category == ItemCategory::Bot)
                .map(|item| item.id)
        })
    }
}

/// Normalizes a cycle direction (`< 0` -> `-1`, `> 0` -> `1`, `0` -> `0`).
const fn step_dir(dir: i32) -> i32 {
    if dir < 0 {
        -1
    } else if dir > 0 {
        1
    } else {
        0
    }
}

/// Wraps an index in `0..len` by `step` (`-1` or `+1`).
const fn wrap_step(index: usize, len: usize, step: i32) -> usize {
    if len == 0 {
        return 0;
    }
    if step < 0 {
        if index == 0 { len - 1 } else { index - 1 }
    } else if index + 1 >= len {
        0
    } else {
        index + 1
    }
}

/// Returns the total number of items in [`CATALOG`].
#[must_use]
pub const fn catalog_len() -> usize {
    CATALOG.len()
}
