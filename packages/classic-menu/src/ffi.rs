//! C-ABI exports read by the TypeScript shell (`classic-menu-wasm.ts`).
//!
//! Every export is a plain `extern "C"` function with scalar arguments prefixed `botzin_classic_menu_`
//! so it links into both a standalone `wasm32-unknown-unknown` module and a shared Emscripten module
//! (ADR 0007).
//! spec: docs/specs/game/classic-menu.md#wasm-c-abi-and-typescript-bridge

use core::ffi::c_void;

use crate::catalog::{CATALOG, MISSIONS, item_by_id, mission_by_index};
use crate::state::MenuState;
use crate::types::{ActionStatus, MenuAction, ShopMode, StatKind};

/// Borrows the [`MenuState`] behind a handle, or `None` for null.
///
/// # Safety
/// `handle` must be null or a live pointer returned by [`botzin_classic_menu_create`] or
/// [`botzin_classic_menu_create_with_mode`].
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: rebuilds a shared reference from the shell handle"
)]
unsafe fn state_ref<'a>(handle: *const c_void) -> Option<&'a MenuState> {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<MenuState>().as_ref() }
}

/// Mutably borrows the [`MenuState`] behind a handle, or `None` for null.
///
/// # Safety
/// `handle` must be null or a live, uniquely accessed pointer returned by
/// [`botzin_classic_menu_create`] or [`botzin_classic_menu_create_with_mode`].
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: rebuilds a mutable reference from the shell handle"
)]
unsafe fn state_mut<'a>(handle: *mut c_void) -> Option<&'a mut MenuState> {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<MenuState>().as_mut() }
}

/// Creates a new menu state in default free-shop, no-login mode. Release with [`botzin_classic_menu_free`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_create() -> *mut c_void {
    Box::into_raw(Box::new(MenuState::new(ShopMode::Free))).cast::<c_void>()
}

/// Creates a new menu state with `free_shop != 0` selecting [`ShopMode::Free`] and `0` selecting
/// [`ShopMode::OriginalEconomy`]. Release with [`botzin_classic_menu_free`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_create_with_mode(free_shop: u32) -> *mut c_void {
    let mode = if free_shop == 0 {
        ShopMode::OriginalEconomy
    } else {
        ShopMode::Free
    };
    Box::into_raw(Box::new(MenuState::new(mode))).cast::<c_void>()
}

/// Releases a live menu state handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`] /
/// [`botzin_classic_menu_create_with_mode`] and must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "stable export and handle release at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: caller passes a live handle created by `Box::into_raw`.
        drop(unsafe { Box::from_raw(handle.cast::<MenuState>()) });
    }
}

/// Dispatches one numeric [`MenuAction`] and returns the resulting [`ActionStatus`] code.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
#[expect(
    unsafe_code,
    reason = "stable export and mutable handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_dispatch(
    handle: *mut c_void,
    action: u32,
    arg0: i32,
    arg1: i32,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(state) = (unsafe { state_mut(handle) }) else {
        return ActionStatus::InvalidArg as u32;
    };
    let Ok(parsed) = MenuAction::try_from(action) else {
        state.last_status = ActionStatus::InvalidArg;
        return ActionStatus::InvalidArg as u32;
    };
    state.dispatch(parsed, arg0, arg1) as u32
}

/// Generates one `extern "C"` read-only `u32` getter over a live [`MenuState`] handle.
macro_rules! state_getter {
    ($(#[$meta:meta])* $name:ident, |$state:ident| $body:expr) => {
        $(#[$meta])*
        ///
        /// # Safety
        /// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
        #[expect(
            unsafe_code,
            reason = "stable export and shared handle access at the FFI boundary"
        )]
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $name(handle: *const c_void) -> u32 {
            // SAFETY: forwarded from this function's contract.
            unsafe { state_ref(handle) }.map_or(0, |$state| $body)
        }
    };
}

state_getter!(
    /// Returns the active [`crate::MenuScreen`] numeric ID.
    botzin_classic_menu_screen,
    |s| s.screen as u32
);
state_getter!(
    /// Returns the active [`crate::MenuOverlay`] numeric ID.
    botzin_classic_menu_overlay,
    |s| s.overlay as u32
);
state_getter!(
    /// Returns the selected [`crate::RoomLevel`] numeric ID (`1`, `2`, `3`, or `888`).
    botzin_classic_menu_room_level,
    |s| s.room_level as u32
);
state_getter!(
    /// Returns the `InfoGui` top-bar visibility and active button bitmask.
    botzin_classic_menu_top_bar_mask,
    |s| s.top_bar_mask()
);
state_getter!(
    /// Returns the active Options tab (`0..=3`).
    botzin_classic_menu_options_tab,
    |s| s.options_tab
);
state_getter!(
    /// Returns the active Avatar shop category tab (`0..=4`).
    botzin_classic_menu_shop_tab,
    |s| s.shop_tab
);
state_getter!(
    /// Returns the [`ActionStatus`] code of the last dispatch.
    botzin_classic_menu_last_status,
    |s| s.last_status as u32
);
state_getter!(
    /// Returns the active lobby mission index (`0..=9`).
    botzin_classic_menu_mission_index,
    |s| s.lobby.mission_index
);
state_getter!(
    /// Returns the lobby turn-time selector index (`0..=2`).
    botzin_classic_menu_turn_time_pos,
    |s| s.lobby.turn_time_pos
);
state_getter!(
    /// Returns the lobby turn duration in seconds (`15`, `18`, or `21`).
    botzin_classic_menu_turn_time_secs,
    |s| s.lobby.turn_time_secs()
);
state_getter!(
    /// Returns the lobby bots-per-client count (`1` or `2`).
    botzin_classic_menu_players_per_client,
    |s| s.lobby.players_per_client
);
state_getter!(
    /// Returns `1` when lobby wind is enabled, else `0`.
    botzin_classic_menu_wind_enabled,
    |s| u32::from(s.lobby.wind_enabled())
);
state_getter!(
    /// Returns the player's lobby team (`1` = Red, `2` = White).
    botzin_classic_menu_team,
    |s| u32::from(s.lobby.team)
);
state_getter!(
    /// Returns `1` when the player is marked ready in the lobby, else `0`.
    botzin_classic_menu_lobby_ready,
    |s| u32::from(s.lobby.lobby_ready())
);
state_getter!(
    /// Returns `1` when the lobby can start the match, else `0`.
    botzin_classic_menu_can_start,
    |s| u32::from(s.can_start())
);
state_getter!(
    /// Returns `1` when the local player is room host/admin, else `0`.
    botzin_classic_menu_is_admin,
    |s| u32::from(s.lobby.is_admin())
);
state_getter!(
    /// Returns the currently selected bot's item ID.
    botzin_classic_menu_selected_bot_id,
    |s| s.selected_bot_id
);
state_getter!(
    /// Returns the current equipped loadout payload weight.
    botzin_classic_menu_cur_payload,
    |s| s.loadout_summary().cur_payload
);
state_getter!(
    /// Returns the active bot's maximum payload capacity.
    botzin_classic_menu_max_payload,
    |s| s.loadout_summary().max_payload
);
state_getter!(
    /// Returns the number of equipped non-drone weapon/engineering slots.
    botzin_classic_menu_used_slots,
    |s| s.loadout_summary().used_slots
);
state_getter!(
    /// Returns `1` when the current loadout is valid, else `0`.
    botzin_classic_menu_loadout_valid,
    |s| u32::from(s.loadout_summary().valid)
);
state_getter!(
    /// Returns `1` when in free-shop mode, else `0`.
    botzin_classic_menu_free_shop,
    |s| u32::from(s.profile.shop_mode == ShopMode::Free)
);
state_getter!(
    /// Returns the player's credit balance.
    botzin_classic_menu_credits,
    |s| s.profile.credits
);
state_getter!(
    /// Returns the player's gold balance.
    botzin_classic_menu_gold,
    |s| s.profile.gold
);
state_getter!(
    /// Returns remaining unspent XP points.
    botzin_classic_menu_xp_remaining,
    |s| s.profile.xp_remaining()
);
state_getter!(
    /// Returns the selected buy item ID (`0` if none).
    botzin_classic_menu_selected_buy_item,
    |s| s.selected_buy_item
);
state_getter!(
    /// Returns the selected sell item ID (`0` if none).
    botzin_classic_menu_selected_sell_item,
    |s| s.selected_sell_item
);
state_getter!(
    /// Returns the number of items owned by the player.
    botzin_classic_menu_owned_count,
    |s| u32::try_from(s.owned_items.len()).unwrap_or(u32::MAX)
);

/// Returns the attribute floor (`50`, bot-independent) for `stat` (`0` ST, `1` DX, `2` IQ, `3` HT).
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_stat_base(handle: *const c_void, stat: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(state) = (unsafe { state_ref(handle) }) else {
        return 0;
    };
    StatKind::try_from(stat).map_or(0, |kind| state.stat_base(kind))
}

/// Returns the allocated XP bonus for `stat` (`0` ST, `1` DX, `2` IQ, `3` HT).
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_stat_bonus(handle: *const c_void, stat: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(state) = (unsafe { state_ref(handle) }) else {
        return 0;
    };
    StatKind::try_from(stat).map_or(0, |kind| state.stat_bonus(kind))
}

/// Returns the total effective value (`base + bonus`) for `stat` (`0` ST, `1` DX, `2` IQ, `3` HT).
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_stat_total(handle: *const c_void, stat: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(state) = (unsafe { state_ref(handle) }) else {
        return 0;
    };
    StatKind::try_from(stat).map_or(0, |kind| state.stat_total(kind))
}

/// Returns `1` if `item_id` is owned by the player, else `0`.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_is_owned(handle: *const c_void, item_id: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { state_ref(handle) }.map_or(0, |state| u32::from(state.is_owned(item_id)))
}

/// Returns `1` if `item_id` is equipped (active bot or enabled item), else `0`.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_classic_menu_create`].
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_is_equipped(
    handle: *const c_void,
    item_id: u32,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { state_ref(handle) }.map_or(0, |state| u32::from(state.is_equipped(item_id)))
}

/// Returns the number of items in the static catalog (`41`).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_count() -> u32 {
    u32::try_from(CATALOG.len()).unwrap_or(u32::MAX)
}

/// Returns the item ID at `index` in the static catalog, or `0` if out of bounds.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_item_id(index: u32) -> u32 {
    usize::try_from(index)
        .ok()
        .and_then(|idx| CATALOG.get(idx))
        .map_or(0, |item| item.id)
}

/// Returns one numeric field of catalog item `item_id` (`0` category, `1` payload, `2` st, `3` dx,
/// `4` iq, `5` ht, `6` mount, `7` credits, `8` gold, `9` `can_sell`, `10` generation).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_item_field(item_id: u32, field: u32) -> u32 {
    let Some(item) = item_by_id(item_id) else {
        return 0;
    };
    match field {
        0 => item.category as u32,
        1 => item.payload,
        2 => item.st,
        3 => item.dx,
        4 => item.iq,
        5 => item.ht,
        6 => item.mount,
        7 => item.credits,
        8 => item.gold,
        9 => u32::from(item.can_sell),
        10 => u32::from(item.generation),
        _ => 0,
    }
}

/// Returns the UTF-8 pointer of `item_id`'s class name, or null if unknown.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_item_class_ptr(item_id: u32) -> *const u8 {
    item_by_id(item_id).map_or(core::ptr::null(), |item| item.class_name.as_ptr())
}

/// Returns the byte length of `item_id`'s class name, or `0` if unknown.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_item_class_len(item_id: u32) -> usize {
    item_by_id(item_id).map_or(0, |item| item.class_name.len())
}

/// Returns the UTF-8 pointer of `item_id`'s shape directory, or null if unknown or empty.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_item_shape_dir_ptr(item_id: u32) -> *const u8 {
    item_by_id(item_id).map_or(core::ptr::null(), |item| item.shape_dir.as_ptr())
}

/// Returns the byte length of `item_id`'s shape directory, or `0` if unknown or empty.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_catalog_item_shape_dir_len(item_id: u32) -> usize {
    item_by_id(item_id).map_or(0, |item| item.shape_dir.len())
}

/// Returns the number of missions in `MissionList` (`10`).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_mission_count() -> u32 {
    u32::try_from(MISSIONS.len()).unwrap_or(u32::MAX)
}

/// Returns the generation (`1` or `2`) of mission `index`, or `0` if out of bounds.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_mission_generation(index: u32) -> u32 {
    mission_by_index(index).map_or(0, |mission| u32::from(mission.generation))
}

/// Returns the UTF-8 pointer of mission `index`'s stem, or null if out of bounds.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_mission_stem_ptr(index: u32) -> *const u8 {
    mission_by_index(index).map_or(core::ptr::null(), |mission| mission.stem.as_ptr())
}

/// Returns the byte length of mission `index`'s stem, or `0` if out of bounds.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_mission_stem_len(index: u32) -> usize {
    mission_by_index(index).map_or(0, |mission| mission.stem.len())
}

thread_local! {
    /// Shared synchronous profile transfer buffer, large enough for every item and maximal balances.
    static PROFILE_BUFFER: std::cell::RefCell<[u8; 8192]> = const { std::cell::RefCell::new([0; 8192]) };
}

/// Returns a buffer for the next synchronous profile transfer or null if the supplied bytes cannot fit.
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_profile_buffer(length: usize) -> *mut u8 {
    PROFILE_BUFFER.with_borrow_mut(|bytes| {
        if length > bytes.len() {
            core::ptr::null_mut()
        } else {
            bytes.as_mut_ptr()
        }
    })
}

/// Writes a save into the transfer buffer and returns its byte length.
///
/// # Safety
/// `handle` must be null or a live menu handle. Read the bytes before the next profile transfer.
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_export_profile(handle: *const c_void) -> usize {
    // SAFETY: caller provides a live handle or null.
    let Some(state) = (unsafe { state_ref(handle) }) else {
        return 0;
    };
    PROFILE_BUFFER.with_borrow_mut(|bytes| state.export_profile(bytes.as_mut_slice()).unwrap_or(0))
}

/// Atomically imports the UTF-8 JSON bytes staged in the transfer buffer. Returns one on success.
///
/// # Safety
/// `handle` must be null or a live, uniquely accessed menu handle.
#[expect(
    unsafe_code,
    reason = "stable export and mutable handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_import_profile(
    handle: *mut c_void,
    length: usize,
) -> u32 {
    // SAFETY: caller provides a live unique handle or null.
    let Some(state) = (unsafe { state_mut(handle) }) else {
        return 0;
    };
    PROFILE_BUFFER.with_borrow(|bytes| {
        u32::from(
            bytes
                .get(..length)
                .is_some_and(|data| state.import_profile(data)),
        )
    })
}

/// Adds a completed round's signed points, saturating at the profile's score limits.
///
/// # Safety
/// `handle` must be null or a live, uniquely accessed menu handle.
#[expect(
    unsafe_code,
    reason = "stable export and mutable handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_add_points(handle: *mut c_void, delta: i32) -> i32 {
    // SAFETY: caller provides a live unique handle or null.
    let Some(state) = (unsafe { state_mut(handle) }) else {
        return 0;
    };
    state.profile.points = state.profile.points.saturating_add(delta);
    state.profile.points
}

/// Replaces the profile's points and level with the account's committed standing from the account service
/// (`ADR 0062`). The level only greys the room buttons; the room directory enforces the gate. Returns `1` when the
/// standing was applied, `0` for a null handle or a level outside 1..=3.
///
/// # Safety
/// `handle` must be null or a live, uniquely accessed menu handle.
#[expect(
    unsafe_code,
    reason = "stable export and mutable handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_set_standing(
    handle: *mut c_void,
    points: i32,
    level: u32,
) -> u32 {
    // SAFETY: caller provides a live unique handle or null.
    let Some(state) = (unsafe { state_mut(handle) }) else {
        return 0;
    };
    if !(1..=3).contains(&level) {
        return 0;
    }
    state.profile.points = points;
    state.profile.level = level;
    1
}

/// Returns the player's accumulated score.
///
/// # Safety
/// `handle` must be null or a live menu handle.
#[expect(
    unsafe_code,
    reason = "stable export and shared handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_classic_menu_profile_points(handle: *const c_void) -> i32 {
    // SAFETY: caller provides a live handle or null.
    unsafe { state_ref(handle) }.map_or(0, |state| state.profile.points)
}

state_getter!(
    /// Returns the local player's level.
    botzin_classic_menu_profile_level,
    |s| s.profile.level
);
