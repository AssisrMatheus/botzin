//! Unit parity tests for classic pre-match navigation, free shop, avatar equipment, and lobby setup.
//!
//! Every test runs natively (`cargo test`) and in WebAssembly (`wasm-bindgen-test`).
//! spec: docs/specs/game/classic-menu.md

use botzin_game_schema::common::Attributes;

use crate::{
    ActionStatus, CATALOG, DEFAULT_BOT_ID, ItemCategory, MISSIONS, MenuAction, MenuOverlay,
    MenuScreen, MenuState, RoomLevel, STARTER_ITEM_IDS, ShopMode, StatKind, item_by_id, top_bar,
};

#[cfg(target_arch = "wasm32")]
use wasm_bindgen_test::wasm_bindgen_test;

/// Declares a test that runs both natively and on `wasm32-unknown-unknown`.
macro_rules! parity_test {
    ($(#[$meta:meta])* fn $name:ident() $body:block) => {
        $(#[$meta])*
        #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test)]
        #[cfg_attr(not(target_arch = "wasm32"), test)]
        fn $name() $body
    };
}

parity_test!(
    /// INV-PLATFORM-004: starts on `MainMenu` with no login and owns all six starter items.
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    fn starts_on_main_menu_with_no_login_and_starter_items() {
        let state = MenuState::default();
        assert_eq!(state.screen, MenuScreen::MainMenu);
        assert_eq!(state.overlay, MenuOverlay::None);
        assert_eq!(state.profile.shop_mode, ShopMode::Free);
        assert_eq!(state.selected_bot_id, DEFAULT_BOT_ID);
        assert_eq!(state.owned_items.len(), STARTER_ITEM_IDS.len() + 9);
        for id in STARTER_ITEM_IDS {
            assert!(state.is_owned(id), "starter item {id} must be owned");
        }
        let summary = state.loadout_summary();
        assert_eq!(summary.cur_payload, 5);
        assert_eq!(summary.max_payload, 10);
        assert_eq!(summary.used_slots, 4);
        assert!(summary.valid);
    }
);

parity_test!(
    /// Catalog matches all 41 items from `base/main.cs:633-682` and all 10 missions from `missionList.cs`.
    /// spec: docs/specs/game/classic-menu.md#catalog-and-shop-rules
    fn catalog_and_missions_match_original_scripts() {
        assert_eq!(CATALOG.len(), 41);
        assert_eq!(MISSIONS.len(), 10);

        // Unused IDs 4 and 7 are absent in `main.cs:633-645`.
        assert!(item_by_id(4).is_none());
        assert!(item_by_id(7).is_none());

        // Spot-check key items across all categories and generations.
        let babyboy = item_by_id(17);
        assert_eq!(babyboy.map(|i| i.class_name), Some("Bot01Shape"));
        assert_eq!(babyboy.map(|i| i.payload), Some(10));
        assert_eq!(babyboy.map(|i| i.can_sell), Some(false));

        let g2_bot = item_by_id(43);
        assert_eq!(g2_bot.map(|i| i.class_name), Some("BotG202Shape"));
        assert_eq!(g2_bot.map(|i| i.generation), Some(2));
        assert_eq!(g2_bot.map(|i| i.credits), Some(480_000));

        // ShieldDrone ST=2, HT=0 per `base/main.cs:666`.
        let shield_drone = item_by_id(16);
        assert_eq!(shield_drone.map(|i| i.category), Some(ItemCategory::Drone));
        assert_eq!(shield_drone.map(|i| i.st), Some(2));
        assert_eq!(shield_drone.map(|i| i.ht), Some(0));
        assert_eq!(shield_drone.map(|i| i.payload), Some(0));

        assert_eq!(MISSIONS.first().map(|m| m.stem), Some("world_1"));
        assert_eq!(MISSIONS.get(7).map(|m| m.stem), Some("iceland"));
        assert_eq!(MISSIONS.get(8).map(|m| m.stem), Some("metalworld_2"));
        assert_eq!(MISSIONS.get(9).map(|m| m.stem), Some("deadcolony"));
    }
);

parity_test!(
    /// Navigation graph: top bar screens, `Back`, room level gating, and `InfoGui` active masks.
    /// spec: docs/specs/game/classic-menu.md#screens-and-navigation
    fn navigation_top_bar_back_and_room_gates() {
        let mut state = MenuState::default();
        assert_ne!(state.top_bar_mask() & top_bar::AVATAR, 0);
        assert_ne!(state.top_bar_mask() & top_bar::OPTIONS, 0);
        assert_ne!(state.top_bar_mask() & top_bar::CREDITS, 0);
        assert_ne!(state.top_bar_mask() & top_bar::HELP, 0);

        // Top-bar screens all return to MainMenu on Back.
        for (action, expected) in [
            (MenuAction::OpenAvatar, MenuScreen::Avatar),
            (MenuAction::OpenOptions, MenuScreen::Options),
            (MenuAction::OpenCredits, MenuScreen::Credits),
            (MenuAction::OpenHelp, MenuScreen::Help),
        ] {
            assert_eq!(state.dispatch(action, 0, 0), ActionStatus::Ok);
            assert_eq!(state.screen, expected);
            assert_eq!(state.dispatch(MenuAction::Back, 0, 0), ActionStatus::Ok);
            assert_eq!(state.screen, MenuScreen::MainMenu);
        }

        // Room level restriction (`mainMenuGui.gui:146`: `allowedLevel >= UserInfo.level`).
        state.profile.level = 2;
        assert_eq!(
            state.dispatch(MenuAction::OpenServerList, 1, 0),
            ActionStatus::LevelRestricted
        );
        assert_eq!(state.screen, MenuScreen::MainMenu);
        assert_eq!(
            state.dispatch(MenuAction::OpenServerList, 2, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::ServerList);
        assert_eq!(state.room_level, RoomLevel::Veteran);

        // CreateGame overlay pops cleanly on Back without leaving ServerList.
        assert_eq!(
            state.dispatch(MenuAction::OpenCreateGame, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.overlay, MenuOverlay::CreateGame);
        assert_eq!(
            state.dispatch(MenuAction::HostGame, 1, 0),
            ActionStatus::RoomNameTooShort
        );
        assert_eq!(state.dispatch(MenuAction::Back, 0, 0), ActionStatus::Ok);
        assert_eq!(state.screen, MenuScreen::ServerList);
        assert_eq!(state.overlay, MenuOverlay::None);

        // Back from ServerList returns to MainMenu.
        assert_eq!(state.dispatch(MenuAction::Back, 0, 0), ActionStatus::Ok);
        assert_eq!(state.screen, MenuScreen::MainMenu);
    }
);

parity_test!(
    /// G2 championship room `888` requires a Gen-2 bot in online mode, but is open in free-shop offline mode.
    /// spec: docs/specs/game/classic-menu.md#screens-and-navigation
    fn g2_room_gate_online_vs_free_shop() {
        // Free-shop mode allows entering room 888 without buying a G2 bot first.
        let mut free_state = MenuState::new(ShopMode::Free);
        assert_eq!(
            free_state.dispatch(MenuAction::OpenServerList, 888, 0),
            ActionStatus::Ok
        );
        assert_eq!(free_state.room_level, RoomLevel::ChampionshipG2);
        assert_eq!(
            free_state.dispatch(MenuAction::PrepareRoomKit, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            MISSIONS[usize::try_from(free_state.lobby.mission_index).unwrap()].generation,
            2
        );

        // Online economy mode enforces `ServerListMenuGui.gui:198-215`.
        let mut online_state = MenuState::new(ShopMode::OriginalEconomy);
        assert_eq!(
            online_state.dispatch(MenuAction::OpenServerList, 888, 0),
            ActionStatus::NeedsG2Bot
        );
        assert_eq!(online_state.screen, MenuScreen::MainMenu);

        // Buying BotG201 (id 42) unlocks room 888.
        online_state.profile.credits = 500_000;
        assert_eq!(
            online_state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            online_state.dispatch(MenuAction::ShopBuyItem, 42, 0),
            ActionStatus::Ok
        );
        assert_eq!(online_state.profile.credits, 80_000);
        assert_eq!(
            online_state.dispatch(MenuAction::Back, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            online_state.dispatch(MenuAction::OpenServerList, 888, 0),
            ActionStatus::Ok
        );
        assert_eq!(online_state.screen, MenuScreen::ServerList);
        assert_eq!(
            online_state.dispatch(MenuAction::PrepareRoomKit, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(online_state.selected_bot_id, 42);
        assert_eq!(
            online_state.dispatch(MenuAction::JoinGame, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            online_state.dispatch(MenuAction::LobbyChangeBot, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(online_state.selected_bot_id, 42);
    }
);

parity_test!(
    /// Free shop grants items for 0 cost, guards duplicates and unsellable starters, and handles economy parity.
    /// spec: docs/specs/game/classic-menu.md#catalog-and-shop-rules
    fn free_shop_and_economy_buy_sell_rules() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.shop_tab, 0);
        assert_eq!(
            state.dispatch(MenuAction::ShopSelectTab, 4, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.shop_tab, 4);

        // Buy RocketLauncher (id 25, normally 96,000 credits) for free.
        assert_eq!(
            state.dispatch(MenuAction::ShopSelectBuyItem, 25, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::ShopBuyItem, 0, 0),
            ActionStatus::Ok
        );
        assert!(state.is_owned(25));
        assert!(!state.is_equipped(25));
        assert_eq!(state.profile.credits, 0);

        // Duplicate purchase rejected (`$SHOP_ALREADY_HAVE`).
        assert_eq!(
            state.dispatch(MenuAction::ShopBuyItem, 25, 0),
            ActionStatus::AlreadyOwned
        );

        // Starter items cannot be sold (`$SHOP_CANT_SELL`).
        assert_eq!(
            state.dispatch(MenuAction::ShopSellItem, 1, 0),
            ActionStatus::CannotSell
        );
        assert_eq!(
            state.dispatch(MenuAction::ShopSellItem, DEFAULT_BOT_ID.cast_signed(), 0),
            ActionStatus::CannotSell
        );

        // Selling an owned purchased item removes it.
        assert_eq!(
            state.dispatch(MenuAction::ShopSelectSellItem, 25, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::ShopSellItem, 0, 0),
            ActionStatus::Ok
        );
        assert!(!state.is_owned(25));
        assert_eq!(
            state.dispatch(MenuAction::ShopSellItem, 25, 0),
            ActionStatus::NotOwned
        );

        // Economy mode checks credits (`$SHOP_NO_CREDITS`).
        let mut econ = MenuState::new(ShopMode::OriginalEconomy);
        assert_eq!(
            econ.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            econ.dispatch(MenuAction::ShopBuyItem, 25, 0),
            ActionStatus::InsufficientCredits
        );
    }
);

parity_test!(
    /// Bot switching unequips mismatched-generation items and never touches attributes.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn avatar_generation_matching_keeps_attributes() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        // Move 60 points from IQ to ST: 160 / 100 / 40 -> blocked at the 50 floor after 50 steps.
        for _ in 0..50 {
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, StatKind::Iq as i32, 0),
                ActionStatus::Ok
            );
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, StatKind::St as i32, 1),
                ActionStatus::Ok
            );
        }
        let placed = state.attributes();
        assert_eq!((placed.st, placed.iq), (150, 50));

        // Equipping Gen-2 starter AssaultPistol (id 32) on Gen-1 bot fails.
        assert_eq!(
            state.dispatch(MenuAction::AvatarToggleEquip, 32, 0),
            ActionStatus::WrongGeneration
        );
        // Every catalog bot leaves the allocation as placed.
        for bot in CATALOG
            .iter()
            .filter(|item| item.category == ItemCategory::Bot)
        {
            assert_eq!(
                state.dispatch(MenuAction::AvatarSelectBot, bot.id.cast_signed(), 0),
                ActionStatus::Ok
            );
            assert_eq!(state.attributes(), placed);
        }
        // Select G2 BOT-G201 (id 42): Gen-1 equipped items are automatically unequipped.
        assert_eq!(
            state.dispatch(MenuAction::AvatarSelectBot, 42, 0),
            ActionStatus::Ok
        );
        assert!(!state.is_equipped(1));
        assert!(!state.is_equipped(2));
        assert_eq!(state.loadout_summary().cur_payload, 0);
        // Now Gen-2 AssaultPistol (id 32) equips cleanly.
        assert_eq!(
            state.dispatch(MenuAction::AvatarToggleEquip, 32, 0),
            ActionStatus::Ok
        );
        assert!(state.is_equipped(32));
    }
);

parity_test!(
    /// A new profile holds 100 in each attribute with nothing left to place.
    /// spec: docs/specs/game/player-attributes.md#budget
    fn default_allocation_is_even() {
        let state = MenuState::new(ShopMode::Free);
        assert_eq!(state.attributes(), Attributes::DEFAULT);
        assert_eq!(state.profile.xp_remaining(), 0);
        for stat in [StatKind::St, StatKind::Dx, StatKind::Iq, StatKind::Ht] {
            assert_eq!(state.stat_base(stat), 50);
            assert_eq!(state.stat_bonus(stat), 50);
            assert_eq!(state.stat_total(stat), 100);
        }
    }
);

parity_test!(
    /// Attribute steps stop at the floor, the cap and an empty pool; the total stays 400 when nothing is unplaced.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn attribute_steps_respect_bounds() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        let st = StatKind::St as i32;
        let dx = StatKind::Dx as i32;
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, st, 1),
            ActionStatus::NoXpRemaining
        );
        // Drain DX to the floor.
        for _ in 0..50 {
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, dx, 0),
                ActionStatus::Ok
            );
        }
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, dx, 0),
            ActionStatus::StatAtBound
        );
        assert_eq!(state.attributes().dx, 50);
        assert_eq!(state.profile.xp_remaining(), 50);
        // Raise ST with the freed pool, then move IQ's points over until ST reaches the cap.
        for _ in 0..50 {
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, st, 1),
                ActionStatus::Ok
            );
        }
        assert_eq!(state.profile.xp_remaining(), 0);
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, st, 1),
            ActionStatus::NoXpRemaining
        );
        for _ in 0..50 {
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, StatKind::Iq as i32, 0),
                ActionStatus::Ok
            );
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, st, 1),
                ActionStatus::Ok
            );
        }
        assert_eq!(state.attributes().st, 200);
        // With a point free, the cap (200) still refuses a further step.
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, StatKind::Ht as i32, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, st, 1),
            ActionStatus::StatAtBound
        );
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, dx, 1),
            ActionStatus::Ok
        );
        assert_eq!(state.profile.xp_remaining(), 0);
        assert!(state.attributes().is_valid_allocation());
    }
);

parity_test!(
    /// The Avatar screen refuses every exit while points are unplaced and allows them once all are placed.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn avatar_exit_needs_all_points_placed() {
        for leave in [
            MenuAction::Back,
            MenuAction::OpenOptions,
            MenuAction::OpenCredits,
            MenuAction::OpenHelp,
        ] {
            let mut state = MenuState::new(ShopMode::Free);
            assert_eq!(
                state.dispatch(MenuAction::OpenAvatar, 0, 0),
                ActionStatus::Ok
            );
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, StatKind::St as i32, 0),
                ActionStatus::Ok
            );
            assert_eq!(state.dispatch(leave, 0, 0), ActionStatus::UnplacedPoints);
            assert_eq!(state.screen, MenuScreen::Avatar);
            assert_eq!(state.last_status, ActionStatus::UnplacedPoints);
            assert_eq!(
                state.dispatch(MenuAction::AvatarChangeAttr, StatKind::St as i32, 1),
                ActionStatus::Ok
            );
            assert_eq!(state.dispatch(leave, 0, 0), ActionStatus::Ok);
            assert_ne!(state.screen, MenuScreen::Avatar);
        }
    }
);

parity_test!(
    /// A version 1 save (bot-relative XP bonuses) keeps its items and bot and resets attributes to the default.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn legacy_profile_migrates_attributes_to_default() {
        let mut state = MenuState::default();
        let mut bytes = [0; 8192];
        let len = state.export_profile(&mut bytes).expect("profile fits");
        let json = core::str::from_utf8(&bytes[..len]).expect("json is UTF-8");
        let legacy = json.replace("\"version\":2", "\"version\":1").replace(
            "\"attributes\":{\"st\":100,\"dx\":100,\"iq\":100,\"ht\":100},",
            "\"xp\":120,\"bonuses\":[5,0,0,0],",
        );
        assert_ne!(legacy, json);
        state.profile.bonus_stats = [0; 4];
        assert!(state.import_profile(legacy.as_bytes()));
        assert_eq!(state.attributes(), Attributes::DEFAULT);
    }
);

parity_test!(
    /// T-506 validation: a save taken with points unplaced mid-edit keeps the last complete allocation, so a reload
    /// restores the whole profile instead of refusing it.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn a_save_mid_edit_keeps_the_last_complete_allocation() {
        let st = StatKind::St as i32;
        let ht = StatKind::Ht as i32;
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        // ST down twice, HT up once: one point still unplaced.
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, st, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, st, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, ht, 1),
            ActionStatus::Ok
        );
        assert_eq!(state.profile.xp_remaining(), 1);
        let mut bytes = [0; 8192];
        let len = state.export_profile(&mut bytes).expect("profile fits");
        let mut fresh = MenuState::new(ShopMode::Free);
        assert!(fresh.import_profile(&bytes[..len]));
        assert_eq!(fresh.attributes(), Attributes::DEFAULT);
        // Placing the last point makes the new allocation the saved one.
        assert_eq!(
            state.dispatch(MenuAction::AvatarChangeAttr, ht, 1),
            ActionStatus::Ok
        );
        let len = state.export_profile(&mut bytes).expect("profile fits");
        let mut fresh = MenuState::new(ShopMode::Free);
        assert!(fresh.import_profile(&bytes[..len]));
        let expected = Attributes {
            st: 98,
            dx: 100,
            iq: 100,
            ht: 102,
        };
        assert_eq!(fresh.attributes(), expected);
        assert!(expected.is_valid_allocation());
    }
);

parity_test!(
    /// A saved allocation survives a round trip.
    /// spec: docs/specs/game/player-attributes.md#avatar-screen
    fn profile_round_trips_the_allocation() {
        let mut original = MenuState::default();
        original.profile.bonus_stats = [100, 30, 40, 30];
        original.profile.placed_stats = original.profile.bonus_stats;
        let mut bytes = [0; 8192];
        let len = original.export_profile(&mut bytes).expect("profile fits");
        let mut fresh = MenuState::default();
        assert!(fresh.import_profile(&bytes[..len]));
        assert_eq!(fresh.attributes().to_array(), [150, 80, 90, 80]);
    }
);

parity_test!(
    /// Lobby options parity: top-bar lock, turn time (15/18/21s), num botz (1..2), wind, and mission wrap.
    /// spec: docs/specs/game/classic-menu.md#lobby-setup-rules
    fn lobby_setup_options_parity() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenServerList, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::OpenCreateGame, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.dispatch(MenuAction::HostGame, 6, 0), ActionStatus::Ok);
        assert_eq!(state.screen, MenuScreen::GameLobby);
        assert!(state.lobby.is_admin());

        // Top bar disables Avatar/Options/Credits/Help in lobby (`client/gamelobby.cs:23-26`).
        assert_eq!(state.top_bar_mask() & top_bar::AVATAR, 0);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::InvalidTransition
        );

        // Turn time cycles 15 -> 18 -> 21 -> 15 (`(pos + 5) * 3`).
        assert_eq!(state.lobby.turn_time_secs(), 15);
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectTurnTime, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.turn_time_secs(), 18);
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectTurnTime, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.turn_time_secs(), 21);
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectTurnTime, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.turn_time_secs(), 15);

        // Bots per client cycles 1 <-> 2, wind toggles, the G1 channel wraps to its last G1 mission (server/server.cs:27-34).
        assert_eq!(state.lobby.players_per_client, 1);
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectNumBotz, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.players_per_client, 2);
        assert!(state.lobby.wind_enabled());
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleWind, 0, 0),
            ActionStatus::Ok
        );
        assert!(!state.lobby.wind_enabled());
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectMission, -1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.mission_index, 7);
    }
);

parity_test!(
    /// Lobby loadout validation, drone zero-slot rule, ready lock, and start mission.
    /// spec: docs/specs/game/classic-menu.md#lobby-setup-rules
    fn lobby_loadout_ready_lock_and_start_parity() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::Ok
        );
        for id in [15, 6, 25] {
            assert_eq!(
                state.dispatch(MenuAction::ShopBuyItem, id, 0),
                ActionStatus::Ok
            );
        }
        assert_eq!(state.dispatch(MenuAction::Back, 0, 0), ActionStatus::Ok);
        assert_eq!(
            state.dispatch(MenuAction::QuickPlayLobby, 1, 0),
            ActionStatus::Ok
        );

        // Equip RepairDrone (payload 0): does not consume a weapon slot (`server/gamelobby.cs:290`).
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleItem, 15, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.loadout_summary().used_slots, 4);
        assert_eq!(state.loadout_summary().cur_payload, 5);

        // Overload payload: +DualCannon (3) + RocketLauncher (3) = 11 > 10 -> ready refused!
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleItem, 6, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleItem, 25, 0),
            ActionStatus::Ok
        );
        assert!(!state.loadout_summary().valid);
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleReady, 0, 0),
            ActionStatus::InvalidLoadout
        );

        // Unequip RocketLauncher (back to 8 <= 10) -> ready succeeds and locks team/bot/items.
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleItem, 25, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleReady, 0, 0),
            ActionStatus::Ok
        );
        assert!(state.lobby.lobby_ready());
        assert!(state.can_start());
        assert_eq!(
            state.dispatch(MenuAction::LobbyChangeTeam, 0, 0),
            ActionStatus::LockedWhileReady
        );
        assert_eq!(
            state.dispatch(MenuAction::LobbyChangeBot, 1, 0),
            ActionStatus::LockedWhileReady
        );
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleItem, 6, 0),
            ActionStatus::LockedWhileReady
        );

        // Start mission -> InMatch!
        assert_eq!(
            state.dispatch(MenuAction::LobbyStartMission, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::InMatch);
    }
);

parity_test!(
    /// Return from match: both `endMission` -> `GameLobby` and `disconnect` -> `ServerList` paths, plus in-game options.
    /// spec: docs/specs/game/classic-menu.md#return-from-match
    fn return_from_match_and_ingame_overlays() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::QuickPlayLobby, 888, 0),
            ActionStatus::Ok
        );
        // G2 room auto-selects first Gen-2 mission (`metalworld_2`, index 8).
        assert_eq!(state.lobby.mission_index, 8);
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectMission, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.mission_index, 9);
        assert_eq!(
            state.dispatch(MenuAction::LobbySelectMission, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.lobby.mission_index, 8);

        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleReady, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::LobbyStartMission, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::InMatch);

        // Open Escape -> In-game Options -> Back returns to InMatch.
        assert_eq!(
            state.dispatch(MenuAction::MatchOpenEscape, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.overlay, MenuOverlay::InGameEscape);
        assert_eq!(
            state.dispatch(MenuAction::OpenOptions, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.overlay, MenuOverlay::InGameOptions);
        assert_eq!(
            state.dispatch(MenuAction::OptionsSelectTab, 4, 0),
            ActionStatus::InvalidArg
        );
        assert_eq!(state.options_tab, 0);
        assert_eq!(state.top_bar_mask() & top_bar::AVATAR, 0);
        assert_eq!(state.dispatch(MenuAction::Back, 0, 0), ActionStatus::Ok);
        assert_eq!(state.screen, MenuScreen::InMatch);
        assert_eq!(state.overlay, MenuOverlay::None);

        // Return to lobby (`endMission`): clears ready, preserves mission 8.
        assert_eq!(
            state.dispatch(MenuAction::MatchReturnToLobby, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::GameLobby);
        assert!(!state.lobby.lobby_ready());
        assert_eq!(state.lobby.mission_index, 8);

        // Start again, then disconnect to ServerList.
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleReady, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::LobbyStartMission, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(
            state.dispatch(MenuAction::MatchShowEndGame, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.overlay, MenuOverlay::EndGame);
        assert_eq!(
            state.dispatch(MenuAction::MatchLeaveToServerList, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::ServerList);
        assert_eq!(state.overlay, MenuOverlay::None);
        assert!(!state.lobby.lobby_ready());
    }
);

parity_test!(
    /// Directory-confirmed launch transitions a ready guest to `InMatch` without impersonating a host.
    /// spec: docs/specs/game/classic-menu.md#lobby-setup-rules
    fn guest_match_launch_confirmed_without_impersonating_host() {
        let mut state = MenuState::new(ShopMode::Free);
        assert_eq!(
            state.dispatch(MenuAction::OpenServerList, 1, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.dispatch(MenuAction::JoinGame, 0, 0), ActionStatus::Ok);
        assert_eq!(state.screen, MenuScreen::GameLobby);
        assert!(!state.lobby.is_admin());

        // Unready guest cannot launch even with confirmation.
        assert_eq!(
            state.dispatch(MenuAction::MatchLaunchConfirmed, 0, 0),
            ActionStatus::CannotStart
        );
        // Guest marks ready; host-only LobbyStartMission still fails, MatchLaunchConfirmed succeeds.
        assert_eq!(
            state.dispatch(MenuAction::LobbyToggleReady, 0, 0),
            ActionStatus::Ok
        );
        assert!(!state.can_start());
        assert_eq!(
            state.dispatch(MenuAction::LobbyStartMission, 0, 0),
            ActionStatus::CannotStart
        );
        assert_eq!(
            state.dispatch(MenuAction::MatchLaunchConfirmed, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::InMatch);
        assert!(!state.lobby.is_admin());
    }
);

parity_test!(
    /// FFI round-trip smoke test across C-ABI exports.
    /// spec: docs/specs/game/classic-menu.md#wasm-c-abi-and-typescript-bridge
    #[expect(
        unsafe_code,
        reason = "tests exercise the unsafe C-ABI exports directly"
    )]
    fn ffi_exports_round_trip() {
        let handle = crate::ffi::botzin_classic_menu_create();
        assert!(!handle.is_null());

        // SAFETY: `handle` is live from `botzin_classic_menu_create`.
        let initial_screen = unsafe { crate::ffi::botzin_classic_menu_screen(handle) };
        assert_eq!(initial_screen, MenuScreen::MainMenu as u32);
        assert_eq!(crate::ffi::botzin_classic_menu_catalog_count(), 41);
        assert_eq!(crate::ffi::botzin_classic_menu_mission_count(), 10);

        // SAFETY: `handle` is live.
        let status = unsafe {
            crate::ffi::botzin_classic_menu_dispatch(
                handle,
                MenuAction::QuickPlayLobby as u32,
                0,
                0,
            )
        };
        assert_eq!(status, ActionStatus::Ok as u32);

        // SAFETY: `handle` is live.
        let lobby_screen = unsafe { crate::ffi::botzin_classic_menu_screen(handle) };
        assert_eq!(lobby_screen, MenuScreen::GameLobby as u32);

        // SAFETY: `handle` is live and freed once here.
        unsafe { crate::ffi::botzin_classic_menu_free(handle) };
    }
);

parity_test! {
    /// The durable save includes real profile values and inventory order but excludes the current overlay and room.
    fn saved_profile_restores_between_menu_instances() {
        let mut original = MenuState::default();
        original.profile.credits = 700;
        original.profile.gold = 50;
        original.profile.points = -7;
        original.profile.level = 2;
        assert_eq!(original.dispatch(MenuAction::OpenAvatar, 0, 0), ActionStatus::Ok);
        assert_eq!(original.dispatch(MenuAction::AvatarSelectBot, 18, 0), ActionStatus::Ok);
        assert_eq!(original.dispatch(MenuAction::ShopBuyItem, 25, 0), ActionStatus::Ok);
        assert_eq!(original.dispatch(MenuAction::AvatarToggleEquip, 25, 0), ActionStatus::Ok);
        assert_eq!(original.dispatch(MenuAction::AvatarChangeAttr, 0, 0), ActionStatus::Ok);
        assert_eq!(original.dispatch(MenuAction::AvatarChangeAttr, 1, 1), ActionStatus::Ok);
        let mut bytes = [0; 8192];
        let length = original.export_profile(&mut bytes).expect("profile fits");
        let mut fresh = MenuState::default();
        assert!(fresh.import_profile(&bytes[..length]));
        assert_eq!(fresh.screen, MenuScreen::MainMenu);
        assert_eq!(fresh.owned_items, original.owned_items);
        assert_eq!(fresh.profile, original.profile);
        assert_eq!(fresh.selected_bot_id, 18);
    }
}

parity_test! {
    /// Truncated documents, unknown versions, invalid item IDs and invalid XP allocations are atomic failures.
    fn broken_profile_leaves_the_menu_unchanged() {
        let mut state = MenuState::default();
        let original = state.clone();
        let mut bytes = [0; 8192];
        let len = state.export_profile(&mut bytes).expect("profile fits");
        let json = core::str::from_utf8(&bytes[..len]).expect("json is UTF-8");
        for broken in [
            json.strip_suffix('}').expect("object").to_owned(),
            json.replace("\"version\":2", "\"version\":3"),
            json.replace("\"itemId\":1,", "\"itemId\":8000,"),
            json.replace("\"itemId\":2,", "\"itemId\":1,"),
            json.replace("\"bot\":17", "\"bot\":1"),
            // One stat 400, a sum of 401, a stat below the floor and a missing allocation.
            json.replace("\"st\":100,\"dx\":100,\"iq\":100,\"ht\":100", "\"st\":400,\"dx\":0,\"iq\":0,\"ht\":0"),
            json.replace("\"st\":100,\"dx\":100", "\"st\":101,\"dx\":100"),
            json.replace("\"st\":100,\"dx\":100,\"iq\":100,\"ht\":100", "\"st\":40,\"dx\":160,\"iq\":100,\"ht\":100"),
            json.replace("\"attributes\":{\"st\":100,\"dx\":100,\"iq\":100,\"ht\":100},", ""),
        ] {
            assert!(!state.import_profile(broken.as_bytes()));
            assert_eq!(state, original);
        }
    }
}

parity_test!(
    /// Optional login: the shell opens `Login` from out-of-room screens; guest and Back return to `MainMenu`.
    /// spec: docs/specs/game/classic-menu.md#owner-exceptions
    fn login_screen_opens_and_returns_as_guest() {
        let mut state = MenuState::default();
        assert_eq!(
            state.dispatch(MenuAction::OpenLogin, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::Login);
        assert_eq!(state.top_bar_mask(), 0);
        assert_eq!(
            state.dispatch(MenuAction::OpenAvatar, 0, 0),
            ActionStatus::InvalidTransition
        );
        assert_eq!(
            state.dispatch(MenuAction::ContinueAsGuest, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::MainMenu);
        assert_eq!(
            state.dispatch(MenuAction::ContinueAsGuest, 0, 0),
            ActionStatus::InvalidTransition
        );

        assert_eq!(state.dispatch(MenuAction::OpenHelp, 0, 0), ActionStatus::Ok);
        assert_eq!(
            state.dispatch(MenuAction::OpenLogin, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.dispatch(MenuAction::Back, 0, 0), ActionStatus::Ok);
        assert_eq!(state.screen, MenuScreen::MainMenu);

        // Never from a room.
        assert_eq!(
            state.dispatch(MenuAction::QuickPlayLobby, 0, 0),
            ActionStatus::Ok
        );
        assert_eq!(state.screen, MenuScreen::GameLobby);
        assert_eq!(
            state.dispatch(MenuAction::OpenLogin, 0, 0),
            ActionStatus::InvalidTransition
        );
    }
);
