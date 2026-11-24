//! Classic Botzin!!! pre-match navigation, lobby setup, and free shop state in Rust/WASM.
//!
//! Ported from the original client/server scripts (`originals/scripts/decompiled/base/`) with
//! documented owner no-login and free-shop exceptions (`INV-STRUCTURE-005`, `INV-PLATFORM-002`,
//! `INV-PLATFORM-004`, `INV-DATA-001`, `ADR 0007`).
//! spec: docs/specs/game/classic-menu.md

pub mod catalog;
pub mod ffi;
pub mod options;
mod profile;
pub mod state;
pub mod types;

pub use catalog::{
    CATALOG, CatalogItem, DEFAULT_BOT_ID, DEFAULT_EQUIPPED_ITEM_IDS, MISSIONS, MissionEntry,
    STARTER_ITEM_IDS, item_by_id, mission_by_index,
};
pub use state::{
    LoadoutSummary, LobbyState, MAX_ITEM_SLOTS, MAX_STAT_VALUE, MenuState, OwnedItem, ProfileState,
};
pub use types::{
    ActionStatus, ItemCategory, MenuAction, MenuOverlay, MenuScreen, RoomLevel, ShopMode, StatKind,
    top_bar,
};

#[cfg(test)]
mod tests;
