//! T-213: the weapon tray list of the controlled bot, as `Player::getInvString` builds it
//! (`script:base/server/player.cs:1460-1495`) for the server's `setInv` (`:1497-1505`).

use botzin_game_schema::snapshot::TrayView;
use botzin_game_schema::state::MatchState;

use super::harness::{config, content, setups};
use crate::access::{bot_mut, client};
use crate::setup::start_match;
use crate::tray::tray;
use crate::world::MissionAreaWorld;

/// A started match whose two clients carry `items` (in that order), with nothing mounted (the original mounts
/// nothing at spawn, `script:base/server/game.cs:675-690`).
fn match_with(items: &[&str]) -> (botzin_game_schema::content::ContentPack, MatchState) {
    let content = content();
    let world = MissionAreaWorld::new(content.maps["world_1"].mission_area);
    let mut clients = setups(&[1, 2]);

    for setup in &mut clients {
        setup.items = items.iter().map(|item| (*item).to_owned()).collect();
    }

    let (state, _) = start_match(&content, &world, &config([7, 7]), &clients).unwrap();

    (content, state)
}

/// The tray list of client 0's bot.
fn list(content: &botzin_game_schema::content::ContentPack, state: &MatchState) -> Vec<TrayView> {
    let id = client(state, 0).unwrap().bots[0];

    tray(content, state.bots.iter().find(|bot| bot.id == id).unwrap())
}

/// One tray per carried weapon: the slots in equip order, the mounted flag set only on the mounted weapon, the ammo
/// of each weapon's own ammo item (`player.cs:1471-1478, 1480-1485, 1491`).
#[test]
fn a_bot_with_two_weapons_has_two_trays_one_mounted() {
    let (content, mut state) = match_with(&["AssaultRifle", "SingleCannon"]);

    // Equipped at spawn, nothing mounted: both trays, neither mounted. `AssaultRifle::equipPlayer` asks for 999 rounds
    // and `maxInv[AssaultRifleAmmo]` clamps to 100 (`assaultrifle.cs:242-243`, `player.cs:675`); `SingleCannon` gets 5
    // (`singlecannon.cs:147-148`).
    assert_eq!(
        list(&content, &state),
        [
            TrayView {
                mounted: false,
                item: "AssaultRifle".to_owned(),
                ammo: 100,
            },
            TrayView {
                mounted: false,
                item: "SingleCannon".to_owned(),
                ammo: 5,
            },
        ]
    );

    // `EquipItem 1` mounts the second tray (`inventory.cs:3`, `player.cs:1436-1448`); a shot takes one round of it.
    let id = client(&state, 0).unwrap().bots[0];
    let found = bot_mut(&mut state, id).unwrap();

    found.mounted_weapon = Some("SingleCannon".to_owned());
    for held in &mut found.inventory {
        if held.item == "SingleCannonAmmo" {
            held.count = 4;
        }
    }

    assert_eq!(
        list(&content, &state),
        [
            TrayView {
                mounted: false,
                item: "AssaultRifle".to_owned(),
                ammo: 100,
            },
            TrayView {
                mounted: true,
                item: "SingleCannon".to_owned(),
                ammo: 4,
            },
        ]
    );
}

/// The order is the equip order of the client's items, not the content's.
#[test]
fn the_tray_order_is_the_equip_order() {
    let (content, state) = match_with(&["SingleCannon", "AssaultRifle"]);
    let items: Vec<String> = list(&content, &state)
        .into_iter()
        .map(|entry| entry.item)
        .collect();

    assert_eq!(items, ["SingleCannon", "AssaultRifle"]);
}

/// A bot with one weapon has one tray; a weapon the bot no longer holds (inventory 0, so `setSlot(slot)` emptied its
/// slot, `inventory.cs:148-151`) is not listed, but its ammo stays a plain inventory value.
#[test]
fn a_single_weapon_is_one_tray_and_an_empty_slot_is_skipped() {
    let (content, mut state) = match_with(&["SingleCannon"]);

    assert_eq!(list(&content, &state).len(), 1);

    let id = client(&state, 0).unwrap().bots[0];
    let found = bot_mut(&mut state, id).unwrap();

    for held in &mut found.inventory {
        if held.item == "SingleCannon" {
            held.count = 0;
        }
    }

    assert_eq!(list(&content, &state).len(), 0);
}

/// The snapshot's HUD carries the active bot's tray (the same bot as its `ammo`).
#[test]
fn the_snapshot_hud_carries_the_active_bots_tray() {
    use crate::render::{View, render_snapshot};

    let (content, mut state) = match_with(&["AssaultRifle", "SingleCannon"]);

    // Client 0's turn: `turnClient` indexes `playing_order` (`crate::access::turn_client_id`).
    state.turn.turn_client = Some(0);
    state.playing_order = vec![0, 1];

    let snapshot = render_snapshot(View {
        content: &content,
        prev: &state,
        curr: &state,
        alpha: 0.0,
        events: Vec::new(),
    });
    let items: Vec<&str> = snapshot
        .hud
        .tray
        .iter()
        .map(|entry| entry.item.as_str())
        .collect();

    assert_eq!(items, ["AssaultRifle", "SingleCannon"]);
}
