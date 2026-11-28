//! Numeric screen, overlay, action, status, and category representations for the classic menu.
//!
//! Every enum uses stable `#[repr(u32)]` discriminants shared across the Rust crate, C-ABI
//! exports (`ffi.rs`), and TypeScript shell bridge (`classic-menu-wasm.ts`).
//! spec: docs/specs/game/classic-menu.md#screens-and-navigation

use thiserror::Error;

/// Top-level screen in the classic menu state machine (`Canvas.setContent(...)`).
/// spec: docs/specs/game/classic-menu.md#screens-and-navigation
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum MenuScreen {
    /// Main menu (`mainMenuGui.gui`); initial screen under the no-login exception.
    MainMenu = 0,
    /// Room / server list (`ServerListMenuGui.gui`).
    ServerList = 1,
    /// Pre-match lobby (`gameLobbyGui.gui`).
    GameLobby = 2,
    /// Avatar customization and free shop (`avatarMenuGui.gui`).
    Avatar = 3,
    /// Top-bar options screen (`optionsMenuGui.gui`).
    Options = 4,
    /// Credits screen (`creditsMenuGui.gui`).
    Credits = 5,
    /// Help screen (`helpMenuGui.gui`).
    Help = 6,
    /// Active match (`PlayGui.gui`).
    InMatch = 7,
    /// Optional account login (`loginGui.gui`, the original's first screen), opened by the shell.
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    Login = 8,
}

/// Modal or dialog overlay pushed over the active screen (`Canvas.pushDialog(...)`).
/// spec: docs/specs/game/classic-menu.md#screens-and-navigation
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum MenuOverlay {
    /// No overlay active.
    None = 0,
    /// Host room dialog (`CreateGameDlg`, `creategameDlg.gui`) over `ServerList`.
    CreateGame = 1,
    /// Pause / escape dialog (`InGameDlg`, `ingameDlg.gui`) over `InMatch`.
    InGameEscape = 2,
    /// In-game options dialog (`openOptionsMenu(true)`, `optionsMenuGui.cs:679`) over `InMatch`.
    InGameOptions = 3,
    /// End-of-match summary dialog (`EndGameDlg`, `endGameDlg.gui`) over `InMatch`.
    EndGame = 4,
}

/// Room level passed to `openServerList(level)` (`mainMenuGui.gui:30,47,64,81`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum RoomLevel {
    /// Rookie room (`allowedLevel = 1`).
    Rookie = 1,
    /// Veteran room (`allowedLevel = 2`).
    Veteran = 2,
    /// Expert room (`allowedLevel = 3`).
    Expert = 3,
    /// Generation-2 Championship room (`$G2_MissionType = 888`, `main.cs:5`).
    ChampionshipG2 = 888,
}

impl TryFrom<u32> for RoomLevel {
    type Error = ActionStatus;

    fn try_from(value: u32) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::Rookie),
            2 => Ok(Self::Veteran),
            3 => Ok(Self::Expert),
            888 => Ok(Self::ChampionshipG2),
            _ => Err(ActionStatus::InvalidArg),
        }
    }
}

/// Original `$ItemType::*` categories (`base/main.cs:624-628`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum ItemCategory {
    /// Offensive weapons (`$ItemType::Weapon = 1`).
    Weapon = 1,
    /// Playable bot chassis (`$ItemType::Bot = 2`).
    Bot = 2,
    /// Utility items (`$ItemType::Item = 3`).
    Item = 3,
    /// Engineering tools (`$ItemType::Engineering = 4`).
    Engineering = 4,
    /// Passive drones (`$ItemType::Drone = 5`).
    Drone = 5,
}

/// Avatar attribute index for `AvatarChangeAttr` (`ST`, `DX`, `IQ`, `HT`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum StatKind {
    /// Strength (`ST`).
    St = 0,
    /// Dexterity (`DX` / `SPVal`).
    Dx = 1,
    /// Intelligence (`IQ`).
    Iq = 2,
    /// Health (`HT`).
    Ht = 3,
}

impl TryFrom<u32> for StatKind {
    type Error = ActionStatus;

    fn try_from(value: u32) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Self::St),
            1 => Ok(Self::Dx),
            2 => Ok(Self::Iq),
            3 => Ok(Self::Ht),
            _ => Err(ActionStatus::InvalidArg),
        }
    }
}

/// Shop pricing mode.
/// spec: docs/specs/game/classic-menu.md#owner-exceptions
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum ShopMode {
    /// Original online MASE credit/gold pricing (`mase.cs:642-688`).
    OriginalEconomy = 0,
    /// Browser port free-shop exception: every item costs 0 credits and 0 gold.
    Free = 1,
}

/// Bitmask constants for `InfoGui` top-bar buttons (`InfoGui.gui:172-273`).
/// spec: docs/specs/game/classic-menu.md#top-bar-infogui
pub mod top_bar {
    /// `AvatarTOP` button active.
    pub const AVATAR: u32 = 1 << 0;
    /// `BuddyTOP` button active.
    pub const BUDDY: u32 = 1 << 1;
    /// `OptionsTOP` button active.
    pub const OPTIONS: u32 = 1 << 2;
    /// `CreditsTOP` button active.
    pub const CREDITS: u32 = 1 << 3;
    /// `HelpTOP` button active.
    pub const HELP: u32 = 1 << 4;
    /// `ExitTOP` button active.
    pub const EXIT: u32 = 1 << 5;
    /// `InfoGui` bar itself is visible.
    pub const VISIBLE: u32 = 1 << 6;
}

/// Numeric action IDs accepted by `MenuState::dispatch` and `botzin_classic_menu_dispatch`.
/// spec: docs/specs/game/classic-menu.md#wasm-c-abi-and-typescript-bridge
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u32)]
pub enum MenuAction {
    /// `openServerList(level)` (`arg0`: `RoomLevel`).
    OpenServerList = 1,
    /// Top-bar `AvatarTOP` -> `Avatar`.
    OpenAvatar = 2,
    /// Top-bar `OptionsTOP` -> `Options`, or in-game -> `InGameOptions`.
    OpenOptions = 3,
    /// Top-bar `CreditsTOP` -> `Credits`.
    OpenCredits = 4,
    /// Top-bar `HelpTOP` -> `Help`.
    OpenHelp = 5,
    /// Context-sensitive Back / Close overlay.
    Back = 6,
    /// Push `CreateGame` overlay on `ServerList`.
    OpenCreateGame = 7,
    /// Host room (`arg0`: trimmed room name length `>= 2`) -> `GameLobby` (admin).
    HostGame = 8,
    /// Join room from `ServerList` -> `GameLobby` (non-admin).
    JoinGame = 9,
    /// Direct local host from `MainMenu` -> `GameLobby` (`arg0`: optional room level, `0` = Rookie).
    QuickPlayLobby = 10,
    /// Leave `GameLobby` -> `ServerList`.
    LeaveLobby = 11,
    /// Cycle lobby mission (`arg0`: delta `-1` or `+1`).
    LobbySelectMission = 12,
    /// Cycle lobby turn time (`arg0`: delta `-1` or `+1`).
    LobbySelectTurnTime = 13,
    /// Cycle lobby bots per client (`arg0`: delta `-1` or `+1`).
    LobbySelectNumBotz = 14,
    /// Toggle lobby wind (admin only).
    LobbyToggleWind = 15,
    /// Switch lobby team `1 <-> 2` (blocked while ready).
    LobbyChangeTeam = 16,
    /// Cycle active owned bot in lobby (`arg0`: delta `-1` or `+1`; blocked while ready).
    LobbyChangeBot = 17,
    /// Toggle item equip in lobby (`arg0`: `item_id`; blocked while ready).
    LobbyToggleItem = 18,
    /// Toggle lobby ready state (validates loadout when marking ready).
    LobbyToggleReady = 19,
    /// Start match from `GameLobby` -> `InMatch` (requires `can_start`).
    LobbyStartMission = 20,
    /// Open `InGameEscape` overlay during `InMatch`.
    MatchOpenEscape = 21,
    /// Close active overlay during `InMatch`.
    MatchCloseOverlay = 22,
    /// Open `EndGame` overlay during `InMatch`.
    MatchShowEndGame = 23,
    /// Return from `InMatch` -> `GameLobby` (`endMission` path).
    MatchReturnToLobby = 24,
    /// Leave `InMatch` -> `ServerList` (`disconnect` path).
    MatchLeaveToServerList = 25,
    /// Leave `InMatch` -> `MainMenu`.
    MatchLeaveToMainMenu = 26,
    /// Select shop category tab `0..=4` (`arg0`: tab index).
    ShopSelectTab = 27,
    /// Select catalog item for purchase (`arg0`: `item_id`).
    ShopSelectBuyItem = 28,
    /// Select owned item for sale (`arg0`: `item_id`).
    ShopSelectSellItem = 29,
    /// Buy item (`arg0`: `item_id`, or `0` to buy currently selected buy item).
    ShopBuyItem = 30,
    /// Sell item (`arg0`: `item_id`, or `0` to sell currently selected sell item).
    ShopSellItem = 31,
    /// Select owned bot directly in `Avatar` (`arg0`: `item_id`).
    AvatarSelectBot = 32,
    /// Cycle owned bot in `Avatar` (`arg0`: delta `-1` or `+1`).
    AvatarCycleBot = 33,
    /// Toggle equip on owned non-bot item in `Avatar` (`arg0`: `item_id`).
    AvatarToggleEquip = 34,
    /// Adjust XP bonus attribute (`arg0`: `StatKind`, `arg1`: `0` dec / `1` inc).
    AvatarChangeAttr = 35,
    /// Select options tab `0..=3` (`arg0`: tab index).
    OptionsSelectTab = 36,
    /// Directory/server-confirmed launch from `GameLobby` -> `InMatch` for any ready guest or host.
    MatchLaunchConfirmed = 37,
    /// Selects a bot admitted by the channel before the shell publishes its kit.
    PrepareRoomKit = 38,
    /// Opens the optional `Login` screen from an out-of-room menu screen without an overlay.
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    OpenLogin = 39,
    /// Leaves `Login` for `MainMenu` as a guest (the original's OFFLINE button, `loginGui.gui`).
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    ContinueAsGuest = 40,
}

impl TryFrom<u32> for MenuAction {
    type Error = ActionStatus;

    fn try_from(value: u32) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::OpenServerList),
            2 => Ok(Self::OpenAvatar),
            3 => Ok(Self::OpenOptions),
            4 => Ok(Self::OpenCredits),
            5 => Ok(Self::OpenHelp),
            6 => Ok(Self::Back),
            7 => Ok(Self::OpenCreateGame),
            8 => Ok(Self::HostGame),
            9 => Ok(Self::JoinGame),
            10 => Ok(Self::QuickPlayLobby),
            11 => Ok(Self::LeaveLobby),
            12 => Ok(Self::LobbySelectMission),
            13 => Ok(Self::LobbySelectTurnTime),
            14 => Ok(Self::LobbySelectNumBotz),
            15 => Ok(Self::LobbyToggleWind),
            16 => Ok(Self::LobbyChangeTeam),
            17 => Ok(Self::LobbyChangeBot),
            18 => Ok(Self::LobbyToggleItem),
            19 => Ok(Self::LobbyToggleReady),
            20 => Ok(Self::LobbyStartMission),
            21 => Ok(Self::MatchOpenEscape),
            22 => Ok(Self::MatchCloseOverlay),
            23 => Ok(Self::MatchShowEndGame),
            24 => Ok(Self::MatchReturnToLobby),
            25 => Ok(Self::MatchLeaveToServerList),
            26 => Ok(Self::MatchLeaveToMainMenu),
            27 => Ok(Self::ShopSelectTab),
            28 => Ok(Self::ShopSelectBuyItem),
            29 => Ok(Self::ShopSelectSellItem),
            30 => Ok(Self::ShopBuyItem),
            31 => Ok(Self::ShopSellItem),
            32 => Ok(Self::AvatarSelectBot),
            33 => Ok(Self::AvatarCycleBot),
            34 => Ok(Self::AvatarToggleEquip),
            35 => Ok(Self::AvatarChangeAttr),
            36 => Ok(Self::OptionsSelectTab),
            37 => Ok(Self::MatchLaunchConfirmed),
            38 => Ok(Self::PrepareRoomKit),
            39 => Ok(Self::OpenLogin),
            40 => Ok(Self::ContinueAsGuest),
            _ => Err(ActionStatus::InvalidArg),
        }
    }
}

/// Numeric result status returned by `MenuState::dispatch` and `botzin_classic_menu_dispatch`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Error)]
#[repr(u32)]
pub enum ActionStatus {
    /// Action succeeded.
    #[error("ok")]
    Ok = 0,
    /// Action is not valid from the current screen or overlay.
    #[error("invalid transition from current screen or overlay")]
    InvalidTransition = 1,
    /// Numeric argument out of range or unknown action ID.
    #[error("invalid action argument")]
    InvalidArg = 2,
    /// Item ID does not exist in the catalog.
    #[error("unknown catalog item")]
    InvalidItem = 3,
    /// Player already owns the item (`$SHOP_ALREADY_HAVE = 103`).
    #[error("item already owned")]
    AlreadyOwned = 4,
    /// Player does not own the item (`$SHOP_DONT_HAVE = 105`).
    #[error("item not owned")]
    NotOwned = 5,
    /// Item is a starter item or the last owned bot (`$SHOP_CANT_SELL = 106`).
    #[error("item cannot be sold")]
    CannotSell = 6,
    /// Insufficient credits in original economy mode (`$SHOP_NO_CREDITS = 100`).
    #[error("insufficient credits")]
    InsufficientCredits = 7,
    /// Insufficient gold in original economy mode (`$SHOP_NO_GOLD = 101`).
    #[error("insufficient gold")]
    InsufficientGold = 8,
    /// Item generation does not match the selected bot's generation.
    #[error("item generation does not match active bot")]
    WrongGeneration = 9,
    /// Lobby team/bot/item changes are blocked while marked ready.
    #[error("action locked while lobby ready")]
    LockedWhileReady = 10,
    /// Equipped loadout exceeds bot payload or 10-slot limit, or mixes generations.
    #[error("invalid lobby loadout")]
    InvalidLoadout = 11,
    /// Lobby setting requires room host/admin privileges.
    #[error("admin privilege required")]
    NotAdmin = 12,
    /// Match cannot start until admin is ready with a valid loadout.
    #[error("lobby cannot start yet")]
    CannotStart = 13,
    /// Room name trimmed length is shorter than 2 characters (`creategameDlg.gui:154`).
    #[error("room name must be at least 2 characters")]
    RoomNameTooShort = 14,
    /// Player level exceeds room `allowedLevel` (`mainMenuGui.gui:146`).
    #[error("room restricted by player level")]
    LevelRestricted = 15,
    /// Generation-2 room `888` requires an owned Gen-2 bot in online mode.
    #[error("generation-2 bot required for championship room")]
    NeedsG2Bot = 16,
    /// Attribute is already at its minimum (`50`) or maximum (`200`).
    #[error("attribute already at bound")]
    StatAtBound = 17,
    /// No unspent XP points remain to allocate.
    #[error("no unspent XP remaining")]
    NoXpRemaining = 18,
    /// The Avatar screen cannot be left while attribute points remain unplaced.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    #[error("attribute points left to place")]
    UnplacedPoints = 19,
}
