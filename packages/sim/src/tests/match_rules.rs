//! T-144: the match rules of `docs/research/match-rules.md` that need several bots per client, the equip command,
//! tab cycling and liquids. Each test's doc comment names the script lines it checks.

use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{ImageStateName, Life, TurnPhase};

use super::harness::{Sim, config, content, setups};
use crate::access::{bot, client};
use crate::damage::apply_damage;
use crate::players::{TAB_PLAYERS_SLOT, controlled_bot, tab_players};
use crate::projectile::FixedFlight;
use crate::tests::tick_with_compat as tick_with;
use botzin_game_schema::state::DamageKind;

/// A two-client match with `bots` bots each, unarmed as the original spawns them.
fn two_bot_sim(bots: u8) -> Sim {
    let mut settings = config([1, 2]);

    settings.settings.players_per_client = bots;
    let content = content();
    let map = &content.maps[&settings.map_id];
    let world = crate::world::MissionAreaWorld::new(map.mission_area);
    let (state, log) =
        crate::setup::start_match(&content, &world, &settings, &setups(&[1, 2])).unwrap();

    Sim {
        content,
        state,
        world,
        log,
    }
}

/// One tick in which `client_id` sends `equip` (an `EquipItem` slot or the `TabPlayers` command) and `fire`.
fn press(sim: &mut Sim, client_id: u8, equip: Option<u8>, fire: bool) {
    let mut inputs = sim.inputs(&[]);
    let input = inputs
        .inputs
        .iter_mut()
        .find(|input| input.client_id == client_id)
        .unwrap();

    input.equip_slot = equip;
    input.fire = fire;
    let events = tick_with(
        &sim.content,
        &mut sim.state,
        &inputs,
        &sim.world,
        &FixedFlight { flight_ms: 0 },
    )
    .unwrap();

    sim.log.extend(events);
}

/// The live bots of `client_id` as `(slot, entity id)`, in slot order.
fn bots_of(sim: &Sim, client_id: u8) -> Vec<(u8, u32)> {
    let mut slots: Vec<(u8, u32)> = client(&sim.state, client_id)
        .unwrap()
        .bots
        .iter()
        .map(|id| (bot(&sim.state, *id).unwrap().slot, *id))
        .collect();

    slots.sort_unstable();
    slots
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Rows 9 and 10. `clientSpawn` calls `addPlayer` once per `$Game::PlayersPerClient`
/// (`script:base/server/game.cs:537 "for (%i = 0; %i < $Game::PlayersPerClient; %i++)"`); each bot takes the first free
/// slot and is named `nameBase (slot + 1)` (`game.cs:719`), and `Player` is slot 0 (`game.cs:732`).
fn two_bots_per_client_take_slots_zero_and_one() {
    let sim = two_bot_sim(2);

    for id in [0, 1] {
        let owner = client(&sim.state, id).unwrap();
        let bots = bots_of(&sim, id);

        assert_eq!(
            bots.iter().map(|(slot, _)| *slot).collect::<Vec<_>>(),
            [0, 1]
        );
        assert_eq!(owner.player, Some(bots[0].1), "Player is the first bot");
        assert_eq!(owner.player_num, 0);
        assert_eq!(
            bot(&sim.state, bots[0].1).unwrap().name,
            "Player (1)".replace("Player", &owner.name_base)
        );
        assert_eq!(
            bot(&sim.state, bots[1].1).unwrap().name,
            format!("{} (2)", owner.name_base)
        );
    }
    assert_eq!(sim.state.bots.len(), 4);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 58. A bot spawns with nothing mounted (`script:base/server/weapon.cs:53` is the only mount); the turn client's
/// `EquipItem` mounts its tray slot on its `Player` (`script:base/server/game.cs:1186`, `player.cs:1436`).
fn a_bot_spawns_unarmed_and_the_equip_command_mounts_the_players_weapon() {
    let mut sim = two_bot_sim(1);

    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.mounted_weapon.is_none())
    );
    sim.run_to(4100);
    assert_eq!(sim.state.turn.phase, TurnPhase::Starting);
    let turn = sim.turn_client();
    let other = 1 - turn;

    press(&mut sim, other, Some(0), false);
    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.mounted_weapon.is_none()),
        "only the client whose turn it is controls a bot"
    );
    press(&mut sim, turn, Some(0), false);
    let mounted: Vec<u8> = sim
        .state
        .bots
        .iter()
        .filter(|bot| bot.mounted_weapon.as_deref() == Some("SingleCannon"))
        .map(|bot| bot.client_id)
        .collect();

    assert_eq!(mounted, [turn]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 15. `tabPlayers` steps `playerNum` to the next filled slot and wraps past slot 9
/// (`script:base/server/game.cs:998`..`:1019`); with two bots, slots 0, 1, 0, 1.
fn tab_players_cycles_through_the_filled_slots_and_wraps() {
    let mut sim = two_bot_sim(2);
    let bots = bots_of(&sim, 0);
    let mut seen = Vec::new();

    for _ in 0..4 {
        press(&mut sim, 0, Some(TAB_PLAYERS_SLOT), false);
        seen.push(controlled_bot(&sim.state, 0).unwrap());
    }
    assert_eq!(seen, [bots[1].1, bots[0].1, bots[1].1, bots[0].1]);
    assert_eq!(
        controlled_bot(&sim.state, 1),
        Some(bots_of(&sim, 1)[0].1),
        "the other client's Player did not move"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 15. `tabPlayers` refuses with no bots (`script:base/server/game.cs:987`), while the client is the firing
/// client (`:991`) and while `Player`'s image is in state `Power` (`:996`); with a single bot it picks that bot
/// again (the loop finds slot 0 after one wrap).
fn tab_players_refusals() {
    let mut sim = two_bot_sim(2);
    let first = bots_of(&sim, 0)[0].1;

    sim.state.turn.fire_client = Some(0);
    assert!(!tab_players(&mut sim.state, 0), "the firing client");
    sim.state.turn.fire_client = None;
    {
        let target = sim
            .state
            .bots
            .iter_mut()
            .find(|bot| bot.id == first)
            .unwrap();

        target.mounted_weapon = Some("SingleCannon".to_owned());
        target.image.state = ImageStateName::Power;
    }
    assert!(!tab_players(&mut sim.state, 0), "the image is charging");
    sim.state
        .bots
        .iter_mut()
        .find(|bot| bot.id == first)
        .unwrap()
        .image
        .state = ImageStateName::Ready;
    assert!(tab_players(&mut sim.state, 0));
    sim.state.clients[0].bots.clear();
    assert!(!tab_players(&mut sim.state, 0), "no bots");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Rows 10 and 15. The `Move` and the trigger go to the client's control object only: after a tab, equip and fire
/// act on the second bot and the first never fires (`script:base/server/game.cs:1186` `getControlObject`,
/// `game.cs:1007`..`:1011`).
fn equip_and_fire_act_on_the_tabbed_bot_only() {
    let mut sim = two_bot_sim(2);

    sim.run_to(4100);
    let turn = sim.turn_client();
    let bots = bots_of(&sim, turn);

    press(&mut sim, turn, Some(0), false);
    press(&mut sim, turn, Some(TAB_PLAYERS_SLOT), false);
    press(&mut sim, turn, Some(0), false);
    let mounted = |sim: &Sim, id: u32| bot(&sim.state, id).unwrap().mounted_weapon.is_some();

    assert!(mounted(&sim, bots[0].1) && mounted(&sim, bots[1].1));
    sim.run_to(6100);
    assert_eq!(sim.state.turn.phase, TurnPhase::Active);
    for _ in 0..12 {
        press(&mut sim, turn, None, true);
    }
    press(&mut sim, turn, None, false);
    sim.run_to(8000);
    let shooters: Vec<u32> = sim
        .game(|event| match event {
            GameEvent::ShotFired { bot_id, .. } => Some(*bot_id),
            _ => None,
        })
        .into_iter()
        .map(|(_, id)| id)
        .collect();

    assert_eq!(shooters, [bots[1].1], "only the tabbed bot fired");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Rows 14 and 34 with two bots. A dead `Player` is removed after 5 s and the client tabs to its other bot
/// (`script:base/server/game.cs:774 "if (!%this.tabPlayers() && $Game::TurnClient == %this)"`), so nothing is added
/// at once even in its own turn; the next `nextTurn` of the client adds one bot while `numPlayers < PlayersPerClient`
/// (`game.cs:217`) into the freed slot, reusing the parked bot of that slot (`game.cs:662`).
fn a_removed_player_tabs_to_the_other_bot_and_the_next_turn_refills_its_slot() {
    let mut sim = two_bot_sim(2);
    let victim = 0;
    let bots = bots_of(&sim, victim);

    sim.run_to(100);
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            100,
            bots[0].1,
            None,
            1000.0,
            "SingleCannonProjectile",
            DamageKind::Environment,
        )
        .unwrap();
    });
    assert_eq!(bot(&sim.state, bots[0].1).unwrap().life, Life::Dead);
    sim.run_to(5200);
    let owner = client(&sim.state, victim).unwrap();

    assert_eq!(bot(&sim.state, bots[0].1).unwrap().life, Life::Parked);
    assert_eq!(owner.bots, [bots[1].1]);
    assert_eq!(owner.player, Some(bots[1].1), "tabPlayers moved Player");
    assert_eq!(owner.player_num, 1);
    assert_eq!(owner.parked_bots, [bots[0].1]);
    // The client's own turn: the refill reuses the parked bot of slot 0.
    while client(&sim.state, victim).unwrap().bots.len() < 2 {
        sim.step(&[]);
        assert!(sim.state.tick < 4000, "the client never got a turn");
    }
    let owner = client(&sim.state, victim).unwrap();

    assert_eq!(
        bots_of(&sim, victim)
            .iter()
            .map(|(slot, _)| *slot)
            .collect::<Vec<_>>(),
        [0, 1]
    );
    assert!(owner.bots.contains(&bots[0].1), "the parked bot returned");
    assert_eq!(bot(&sim.state, bots[0].1).unwrap().life, Life::Alive);
    assert_eq!(owner.parked_bots, Vec::<u32>::new());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The `removePlayer` quirk: when the dying `Player` belongs to the firing client `tabPlayers` refuses, and `Player`
/// keeps pointing at the removed bot (`script:base/server/game.cs:774`, `:991`) until `addPlayer` sees `numPlayers == 0`.
fn a_removed_player_of_the_firing_client_stays_the_players_pointer() {
    let mut sim = two_bot_sim(2);
    let bots = bots_of(&sim, 0);

    sim.run_to(100);
    sim.state.turn.fire_client = Some(0);
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            100,
            bots[0].1,
            None,
            1000.0,
            "SingleCannonProjectile",
            DamageKind::Environment,
        )
        .unwrap();
    });
    sim.run_to(5200);
    let owner = client(&sim.state, 0).unwrap();

    assert_eq!(owner.player, Some(bots[0].1), "the pointer was not moved");
    assert_eq!(owner.bots, [bots[1].1]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 19. `ProjectileData::onRemove` waits `endTurnTime` when it is set
/// (`script:base/server/weapon.cs:215 "%endwait = %this.endTurnTime ? %this.endTurnTime : $Game::TurnEndDelay"`); the
/// two sub-flak cannons set 6000 ms (`script:base/server/weapons/subflakcannon.cs:89 "endTurnTime = 6.0 * 1000.0"`,
/// `lightsubflakcannon.cs:89`).
fn the_subflak_cannons_wait_6000_ms_after_the_last_projectile() {
    let mut content = content();

    content
        .weapons
        .get_mut("SingleCannon")
        .unwrap()
        .end_turn_time_ms = Some(6000);
    let mut sim = Sim::with(content, &[1, 2], &config([1, 2]));

    sim.run_to(6000);
    let shooter = sim.turn_client();

    for _ in 0..10 {
        sim.step(&[shooter]);
    }
    while sim.entered(TurnPhase::Flying).is_empty() {
        sim.step(&[]);
    }
    let flying = sim.entered(TurnPhase::Flying)[0].at_ms;

    sim.run_to(flying + 6100);
    super::harness::assert_at(sim.entered(TurnPhase::Ending)[0], flying + 6000);
}

/// A `world_1` copy whose water block is lava and whose bot of client 0 stands in it.
fn lava_sim(ht: u16) -> (Sim, u32) {
    let mut content = content();

    content.maps.get_mut("world_1").unwrap().water[0].liquid_type = "Lava".to_owned();
    let mut sim = Sim::with(content, &[1, 2], &config([1, 2]));

    sim.state.clients[0].base_attributes.ht = ht;
    let block = sim.content.maps["world_1"].water[0].clone();
    let (min, max) = crate::hazard::water_rectangle(&block);
    let id = bots_of(&sim, 0)[0].1;
    let target = sim.state.bots.iter_mut().find(|bot| bot.id == id).unwrap();

    // Inside the water region (below its surface) but under the deep-water kill volume (z 23.06..43.06).
    target.position = [
        f32::midpoint(min[0], max[0]),
        f32::midpoint(min[1], max[1]),
        10.0,
    ];
    (sim, id)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 24. A bot entering a lava block takes `$DamageLava = 200` of type `Lava` at once and every 50 ms while it is not
/// `Dead` (`script:base/server/player.cs:108`, `:1388 "setDamageDt($DamageLava"`, `shapeBase.cs:36`); 200 exceeds the
/// maximum damage of 100, so the first hit kills and the chain stops.
fn lava_kills_a_bot_on_entry_and_stops_the_damage_chain() {
    let (mut sim, id) = lava_sim(0);

    sim.step(&[]);
    assert_eq!(bot(&sim.state, id).unwrap().life, Life::Dead);
    assert!(bot(&sim.state, id).unwrap().in_liquid);
    let hits = sim.game(|event| match event {
        GameEvent::Damaged { damage_type, .. } if damage_type == "Lava" => Some(()),
        _ => None,
    });

    assert_eq!(hits.len(), 1);
    sim.run_to(400);
    assert_eq!(bot(&sim.state, id).unwrap().liquid_damage_at_ms, None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 24. A bot that survives a 200 hit (a very high `HT`) is hit again 50 ms later, and leaving the lava cancels
/// the chain (`script:base/server/shapeBase.cs:41 "function ShapeBase::clearDamageDt"`, `player.cs:1397`).
fn lava_repeats_every_50_ms_until_the_bot_leaves() {
    let (mut sim, id) = lava_sim(60_000);

    sim.step(&[]);
    let first = bot(&sim.state, id).unwrap().damage;

    assert!(
        first > 0.0 && bot(&sim.state, id).unwrap().life == Life::Alive,
        "{first}"
    );
    assert_eq!(
        bot(&sim.state, id).unwrap().liquid_damage_at_ms,
        Some(32 + 50)
    );
    sim.step(&[]);
    sim.step(&[]);
    let after = bot(&sim.state, id).unwrap().damage;

    assert!(
        (after - 2.0 * first).abs() < 1e-3,
        "second hit at 82 ms: {first} then {after}"
    );
    let target = sim.state.bots.iter_mut().find(|bot| bot.id == id).unwrap();

    target.position = [0.0, 0.0, 500.0];
    sim.step(&[]);
    let target = bot(&sim.state, id).unwrap();

    assert!(!target.in_liquid);
    assert_eq!(target.liquid_damage_at_ms, None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 24. Water types 0 to 3 and 7 do nothing in `Armor::onEnterLiquid` (`script:base/server/player.cs:1383`..`:1392`);
/// `world_1`'s `OceanWater` block never hurts a bot standing in it.
fn ocean_water_never_hurts() {
    let mut content = content();
    let block = content.maps["world_1"].water[0].clone();

    assert_eq!(block.liquid_type, "OceanWater");
    content.maps.get_mut("world_1").unwrap().water[0].liquid_type = "OceanWater".to_owned();
    let mut sim = Sim::with(content, &[1, 2], &config([1, 2]));
    let (min, max) = crate::hazard::water_rectangle(&block);
    let id = bots_of(&sim, 0)[0].1;
    let target = sim.state.bots.iter_mut().find(|bot| bot.id == id).unwrap();

    // Inside the water region (below its surface) but under the deep-water kill volume (z 23.06..43.06).
    target.position = [
        f32::midpoint(min[0], max[0]),
        f32::midpoint(min[1], max[1]),
        10.0,
    ];
    sim.step(&[]);
    let target = bot(&sim.state, id).unwrap();

    assert!(target.in_liquid);
    assert_eq!((target.life, target.damage), (Life::Alive, 0.0));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Row 66. `isLobbyAllReady` refuses uneven teams with more than one client
/// (`script:base/server/gamelobby.cs:336`); a single client may start alone, and `start_match` itself accepts an uneven
/// match (a lobby rule, not a match rule).
fn the_lobby_gate_refuses_uneven_teams_but_the_match_accepts_them() {
    let content = content();

    assert!(crate::setup::lobby_teams_are_even(
        &content,
        &setups(&[1, 2])
    ));
    assert!(crate::setup::lobby_teams_are_even(
        &content,
        &setups(&[1, 1, 2, 2])
    ));
    assert!(crate::setup::lobby_teams_are_even(&content, &setups(&[1])));
    assert!(!crate::setup::lobby_teams_are_even(
        &content,
        &setups(&[1, 1, 2])
    ));
    assert!(!crate::setup::lobby_teams_are_even(
        &content,
        &setups(&[1, 2, 2])
    ));
    let sim = Sim::new(&[1, 1, 2], [1, 2]);

    assert_eq!(sim.state.playing_order.len(), 3);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    clippy::print_stdout,
    reason = "the allocation count is reported like the golden match's"
)]
/// Several bots per client, equip, tab, shots and a verdict-free 4000-tick stretch allocate nothing per tick after the
/// first turn (T-125's rule: no per-tick allocation).
fn a_two_bot_match_with_tab_and_equip_allocates_nothing_per_tick() {
    let mut sim = two_bot_sim(2);
    let mut buffers = crate::tick::TickBuffers::new(256, 256, 128);

    for client in &mut sim.state.clients {
        client.parked_bots.reserve(2);
    }
    sim.state.projectiles.reserve(32);
    let mut allocations = 0;

    for tick in 1..=4000_u32 {
        let mut inputs = sim.inputs(&[]);

        for input in &mut inputs.inputs {
            input.equip_slot = match tick % 97 {
                10 => Some(0),
                20 => Some(TAB_PLAYERS_SLOT),
                _ => None,
            };
            input.fire = tick % 300 > 150 && tick % 300 < 160;
        }
        let measured = allocation_counter::measure(|| {
            crate::tick::tick_with(
                &sim.content,
                &mut sim.state,
                &inputs,
                &sim.world,
                &FixedFlight { flight_ms: 0 },
                &mut buffers,
            )
            .unwrap();
        });

        if tick > 400 {
            allocations += measured.count_total;
        }
    }
    println!("two-bot match: {allocations} allocations over 3600 ticks after warm-up");
    assert_eq!(allocations, 0);
}
