//! Versioned local player save. Navigation, credentials, access policies and room state have separate lifetimes.
//! spec: docs/specs/game/classic-menu.md#owner-exceptions

use serde::{Deserialize, Serialize};

use crate::{
    CATALOG, ItemCategory, MAX_STAT_VALUE, MenuState, OwnedItem, STARTER_ITEM_IDS, ShopMode,
    item_by_id,
};

/// Durable values of one local player. IDs refer to the installed original item catalog.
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
    /// Total allocatable XP.
    xp: u32,
    /// Allocated XP in ST, DX, IQ, HT order.
    bonuses: [u32; 4],
    /// Inventory slots in acquisition order including equipment choices.
    items: Vec<OwnedItem>,
}

impl MenuState {
    /// Writes only durable state as canonical JSON to the bridge's bounded buffer.
    pub(crate) fn export_profile(&self, bytes: &mut [u8]) -> Option<usize> {
        let capacity = bytes.len();
        let mut remaining = bytes;
        let profile = SavedProfile {
            version: 1,
            bot: self.selected_bot_id,
            level: self.profile.level,
            points: self.profile.points,
            credits: self.profile.credits,
            gold: self.profile.gold,
            xp: self.profile.xp_total,
            bonuses: self.profile.bonus_stats,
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
        self.profile.xp_total = saved.xp;
        self.profile.bonus_stats = saved.bonuses;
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
        if self.version != 1 || !(1..=3).contains(&self.level) || self.items.len() > CATALOG.len() {
            return false;
        }
        let bases = [bot.st, bot.dx, bot.iq, bot.ht];
        if self
            .bonuses
            .iter()
            .zip(bases)
            .any(|(&bonus, base)| bonus > MAX_STAT_VALUE.saturating_sub(base))
            || self.bonuses.iter().sum::<u32>() > self.xp
        {
            return false;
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
