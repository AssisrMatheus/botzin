//! The weapon tray the server sends the controlling client (`Player::getInvString`,
//! `script:base/server/player.cs:1460-1495`, sent by `Player::onInventory`, `:1497-1505`).
//!
//! The original keeps weapons in `trayInv[slot]`. A weapon enters the first free slot when its inventory goes to 1
//! (`script:base/server/inventory.cs:143-146 "%slot = %this.getFirstFreeSlot(); %this.setSlot(%slot, %data)"`) and
//! leaves its slot when it goes to 0 (`:148-151`). A bot is equipped item by item in the client's item order
//! (`script:base/server/game.cs:679-685 "%class.equipPlayer(%player)"`; each `equipPlayer` sets the weapon to 1 and
//! then its ammo, for example `script:base/server/weapons/singlecannon.cs:145-148`), and the port never takes a weapon
//! away, so slot order is the order of the bot's weapon inventory entries. `getInvString` walks the slots
//! `0..maxTray` and skips the empty ones, so each held weapon is one tray, in that order.

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::snapshot::TrayView;
use botzin_game_schema::state::BotState;

use crate::image::ammo_item;

/// `maxTray`, the number of tray slots of the player datablock
/// (`script:base/server/player.cs:733 "maxTray = \"10\""`, in `DefaultShape`, which every bot datablock extends).
pub const MAX_TRAY: usize = 10;

/// Holds the same bounded slot order for `getTrayItem` and the inventory sent to the client.
pub(crate) fn weapon_slots<'a>(
    content: &'a ContentPack,
    bot: &BotState,
) -> impl Iterator<Item = &'a str> {
    bot.inventory
        .iter()
        .filter(|entry| entry.count > 0)
        .filter_map(|entry| content.weapons.get_key_value(&entry.item))
        .map(|(key, _)| key.as_str())
        .take(MAX_TRAY)
}

/// The tray list of `bot`, one entry per held weapon in slot order.
///
/// - `mounted`: the tray's image is the pending image, else the mounted one
///   (`script:base/server/player.cs:1464-1468, 1480-1485`).
/// - `ammo`: the count held of the weapon's ammo item, `0` when it holds none (`:1471-1478`).
#[must_use]
pub fn tray(content: &ContentPack, bot: &BotState) -> Vec<TrayView> {
    weapon_slots(content, bot)
        .map(|item| {
            let ammo = ammo_item(item);

            TrayView {
                mounted: bot.mounted_weapon.as_deref() == Some(item),
                item: item.to_owned(),
                ammo: bot
                    .inventory
                    .iter()
                    .find(|held| held.item == ammo)
                    .map_or(0, |held| held.count),
            }
        })
        .collect()
}
