//! Versioned local player save. Navigation, credentials, access policies and room state have separate lifetimes.
//! spec: docs/specs/game/classic-menu.md#owner-exceptions

use botzin_game_schema::common::Attributes;

use crate::state::MIN_STAT_VALUE;
use serde::{Deserialize, Serialize};

use crate::{CATALOG, ItemCategory, MenuState, OwnedItem, STARTER_ITEM_IDS, ShopMode, item_by_id};

/// Current save format: version 2 stores the player's attribute allocation.
/// spec: docs/specs/game/player-attributes.md#avatar-screen
const SAVE_VERSION: u8 = 2;

/// Last format whose attributes were XP bonuses on top of the bot's; its allocation is dropped on load.
const LEGACY_VERSION: u8 = 1;

/// Durable values of one local player. A save whose attribute allocation is invalid is refused whole. IDs refer to the installed original item catalog.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedProfile {
    /// Save format version.
    version: u8,
    /// Selected inventory bot ID.
    bot: u32,
    /// Profile level, distinct from the currently open room channel.
    level: u32,
    /// Score from completed games.
    points: i32,
    /// Credit balance.
    credits: u32,
    /// Premium currency balance.
    gold: u32,
    /// Version 1 only: total allocatable XP, ignored on load.
    #[serde(default, skip_serializing)]
    xp: Option<u32>,
    /// Version 1 only: XP bonuses on top of the bot's attributes, ignored on load.
    #[serde(default, skip_serializing)]
    bonuses: Option<[u32; 4]>,
    /// Version 2: the player's attribute values (ST, DX, IQ, HT), bot-independent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    attributes: Option<Attributes>,
    /// Inventory slots in acquisition order including equipment choices.
    items: Vec<OwnedItem>,
}

impl MenuState {
    /// Writes only durable state as canonical JSON to the bridge's bounded buffer.
    pub(crate) fn export_profile(&self, bytes: &mut [u8]) -> Option<usize> {
        let capacity = bytes.len();
        let mut remaining = bytes;
        let profile = SavedProfile {
            version: SAVE_VERSION,
            bot: self.selected_bot_id,
            level: self.profile.level,
            points: self.profile.points,
            credits: self.profile.credits,
            gold: self.profile.gold,
            xp: None,
            bonuses: None,
            // The last complete allocation, never one with points unplaced mid-edit (T-506 validation).
            // spec: docs/specs/game/player-attributes.md#avatar-screen
            attributes: Some(self.placed_attributes()),
            items: self.owned_items.clone(),
        };
        serde_json::to_writer(&mut remaining, &profile).ok()?;
        Some(capacity - remaining.len())
    }

    /// Restores a complete valid save atomically, leaving the running game alone on malformed input.
    pub(crate) fn import_profile(&mut self, bytes: &[u8]) -> bool {
        let Ok(saved) = serde_json::from_slice::<SavedProfile>(bytes) else {
            return false;
        };
        if !saved.valid_for(self.profile.shop_mode) {
            return false;
        }
        self.selected_bot_id = saved.bot;
        self.profile.level = saved.level;
        self.profile.points = saved.points;
        self.profile.gold = saved.gold;
        self.profile.credits = saved.credits;
        // A version 1 save carries bot-relative bonuses with no meaning now: start from the default.
        self.profile.bonus_stats = saved
            .attributes
            .unwrap_or(Attributes::DEFAULT)
            .to_array()
            .map(|value| u32::from(value) - MIN_STAT_VALUE);
        self.profile.placed_stats = self.profile.bonus_stats;
        self.owned_items = saved.items;
        true
    }
}

impl SavedProfile {
    /// Checks catalog membership, mandatory items and XP accounting before the first state mutation.
    fn valid_for(&self, mode: ShopMode) -> bool {
        let Some(bot) = item_by_id(self.bot).filter(|item| item.category == ItemCategory::Bot)
        else {
            return false;
        };
        if !matches!(self.version, SAVE_VERSION | LEGACY_VERSION)
            || !(1..=3).contains(&self.level)
            || self.items.len() > CATALOG.len()
        {
            return false;
        }
        // INV-NET-008: an allocation is valid as saved or the save is refused; nothing is clamped.
        match (self.version, self.attributes) {
            (SAVE_VERSION, Some(attributes))
                if attributes.is_valid_allocation()
                    && self.xp.is_none()
                    && self.bonuses.is_none() => {}
            (LEGACY_VERSION, None) if self.xp.is_some() && self.bonuses.is_some() => {}
            _ => return false,
        }
        for (idx, slot) in self.items.iter().enumerate() {
            let Some(item) = item_by_id(slot.item_id) else {
                return false;
            };
            if self
                .items
                .iter()
                .take(idx)
                .any(|prior| prior.item_id == slot.item_id)
                || (slot.equipped
                    && (item.generation != bot.generation || item.category == ItemCategory::Bot))
            {
                return false;
            }
        }
        CATALOG
            .iter()
            .filter(|item| {
                item.id == self.bot
                    || (STARTER_ITEM_IDS.contains(&item.id) && !item.can_sell)
                    || (mode == ShopMode::Free && item.category == ItemCategory::Bot)
            })
            .all(|item| self.items.iter().any(|slot| slot.item_id == item.id))
    }
}
