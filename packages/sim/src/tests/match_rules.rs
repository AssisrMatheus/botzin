//! T-144: the match rules of `docs/research/match-rules.md` that need several bots per client, the equip command,
//! tab cycling and liquids. Each test's doc comment names the script lines it checks.

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{ImageStateName, Life, RunStage, TurnPhase};

use super::harness::{Sim, config, content, setups};
use crate::access::{bot, client};
use crate::damage::apply_damage;
use crate::players::{TAB_PLAYERS_SLOT, controlled_bot, tab_players};
use crate::projectile::FixedFlight;
use crate::render::{View, render_snapshot_for_client};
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
/// The verdict leaves the control object assigned, and only a Player can equip
/// (`script:base/server/game.cs:1184-1190,1300-1312`).
fn equip_during_the_verdict_requires_a_retained_player_control_object() {
    for playing in [true, false] {
        let mut sim = two_bot_sim(2);
        sim.run_to(6100);
        let turn = sim.turn_client();
        if !playing {
            sim.run_to(sim.state.schedules.end_turn.unwrap());
            assert_eq!(sim.state.turn.phase, TurnPhase::Ending);
        }

        let score_limit = sim.state.limits.score_limit;
        crate::access::client_mut(&mut sim.state, turn)
            .unwrap()
            .score = score_limit;
        sim.act(|state, ctx| crate::score::check_game_state(state, ctx, ctx.tick_ms(state)))
            .unwrap();
        assert_eq!(sim.state.turn.phase, TurnPhase::Over);

        press(&mut sim, 1 - turn, Some(0), false);
        press(&mut sim, turn, Some(TAB_PLAYERS_SLOT), false);
        press(&mut sim, turn, Some(0), false);
        let equipped: Vec<_> = sim
            .state
            .bots
            .iter()
            .filter(|bot| bot.mounted_weapon.is_some())
            .map(|bot| bot.id)
            .collect();
        let expected = if playing {
            vec![bots_of(&sim, turn)[1].1]
        } else {
            Vec::new()
        };
        assert_eq!(equipped, expected);
    }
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
/// `tabPlayers` refocuses spectators only when it switches a Player control object
/// (`script:base/server/game.cs:1007-1012,1040-1062`).
fn tab_players_refocuses_the_orbit_only_while_controlling_a_bot() {
    let mut sim = two_bot_sim(2);
    let follow = |sim: &Sim, viewer| {
        render_snapshot_for_client(
            View {
                content: &sim.content,
                curr: &sim.state,
                prev: &sim.state,
                alpha: 0.0,
                events: Vec::new(),
            },
            viewer,
        )
        .camera
        .follow
    };
    sim.content.field_items.max_items = 0;
    for viewer in [0, 1] {
        assert_eq!(follow(&sim, Some(viewer)), Some(bots_of(&sim, viewer)[0].1));
    }
    press(&mut sim, 0, Some(TAB_PLAYERS_SLOT), false);
    assert_eq!(controlled_bot(&sim.state, 0), Some(bots_of(&sim, 0)[1].1));
    assert_eq!(follow(&sim, Some(0)), Some(bots_of(&sim, 0)[0].1));
    press(&mut sim, 0, Some(TAB_PLAYERS_SLOT), false);
    sim.run_to(6100);
    let turn = sim.turn_client();
    let waiting = 1 - turn;
    assert_eq!(sim.state.turn.phase, TurnPhase::Active);
    assert_eq!(follow(&sim, Some(waiting)), Some(bots_of(&sim, turn)[0].1));

    press(&mut sim, waiting, Some(TAB_PLAYERS_SLOT), false);
    assert_eq!(
        controlled_bot(&sim.state, waiting),
        Some(bots_of(&sim, waiting)[1].1)
    );
    assert_eq!(follow(&sim, Some(waiting)), Some(bots_of(&sim, turn)[0].1));
    press(&mut sim, turn, Some(TAB_PLAYERS_SLOT), false);
    let watched = Some(bots_of(&sim, turn)[1].1);
    assert_eq!(follow(&sim, Some(waiting)), watched);

    sim.run_to(sim.state.schedules.end_turn.unwrap());
    assert_eq!(sim.state.turn.phase, TurnPhase::Ending);
    press(&mut sim, turn, Some(TAB_PLAYERS_SLOT), false);
    assert_eq!(
        controlled_bot(&sim.state, turn),
        Some(bots_of(&sim, turn)[0].1)
    );
    assert_eq!(follow(&sim, Some(waiting)), watched);
    press(&mut sim, turn, Some(0), false);
    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.mounted_weapon.is_none())
    );

    sim.run_to(sim.state.schedules.next_turn.unwrap());
    assert_eq!(sim.turn_client(), waiting);
    assert_eq!(
        follow(&sim, Some(waiting)),
        controlled_bot(&sim.state, waiting)
    );
    assert_eq!(
        follow(&sim, Some(waiting)),
        Some(bots_of(&sim, waiting)[1].1)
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
    let (mut sim, id) = lava_sim(100);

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

// T-159: the bot-count option and 2 clients x 2 bots (`docs/research/match-rules.md` row 9).

/// Steps until a turn starts (`nextTurn` ran and the phase is `Starting`), returning its client.
fn step_to_next_turn(sim: &mut Sim) -> u8 {
    let turn = sim.state.turn.turn_num;
    let limit = sim.state.tick + 2000;

    while sim.state.turn.turn_num == turn {
        sim.step(&[]);
        assert!(sim.state.tick < limit, "no turn started");
    }
    sim.turn_client()
}

/// The `move_locked` flag of every bot of `client_id`.
fn locks_of(sim: &Sim, client_id: u8) -> Vec<bool> {
    client(&sim.state, client_id)
        .unwrap()
        .bots
        .iter()
        .map(|id| bot(&sim.state, *id).unwrap().move_locked)
        .collect()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `serverCmdSelectNumBotz` (`script:base/server/gamelobby.cs:175`..`:181`): above 2 wraps to 1, below 1 wraps to 2;
/// the lobby starts at 1 (`gamelobby.cs:25 "$Game::PlayersPerClient = 1"`). The `NumBotzSelect` broadcast
/// (`:182`) is how every client learns the value; a match setup carries it to both peers.
fn the_bot_count_option_wraps_between_one_and_two() {
    use crate::setup::select_num_botz;

    assert_eq!(select_num_botz(1.0), 1);
    assert_eq!(select_num_botz(2.0), 2);
    assert_eq!(select_num_botz(3.0), 1, "2 + 1 wraps to 1");
    assert_eq!(select_num_botz(0.0), 2, "1 - 1 wraps to 2");
    assert_eq!(select_num_botz(-5.0), 2);
    assert_eq!(select_num_botz(99.0), 1);
    assert_eq!(select_num_botz(1.5), 2, "a fraction loops twice");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The ruleset keeps ten slots (`game.cs:1 "$Game::MaxPlayersPerClient = 10"`) but the option offers 1 or 2: a setup
/// asking for 3 is refused, 2 clients x 2 bots give four bots, and each client's two bots belong to it and its team.
fn two_clients_with_two_bots_hold_four_bots_in_their_slots() {
    let sim = two_bot_sim(2);
    let mut settings = config([1, 2]);

    settings.settings.players_per_client = 3;
    let content = content();
    let world = crate::world::MissionAreaWorld::new(content.maps[&settings.map_id].mission_area);

    assert!(crate::setup::start_match(&content, &world, &settings, &setups(&[1, 2])).is_err());
    assert_eq!(sim.state.bots.len(), 4);
    for id in [0, 1] {
        let owner = client(&sim.state, id).unwrap();

        assert_eq!(owner.bots.len(), 2);
        for (slot, bot_id) in bots_of(&sim, id) {
            let held = bot(&sim.state, bot_id).unwrap();

            assert_eq!(held.client_id, id);
            assert_eq!(held.slot, slot);
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A larger match retains every client's id and gives each client its chosen number of bots.
fn larger_matches_keep_all_client_slots_and_turn_order() {
    for seats in [3, 8, 10] {
        let teams: Vec<u8> = (0..seats).map(|index| 1 + index % 2).collect();
        for bots in [1, 2] {
            let mut settings = config([1, 2]);
            settings.settings.players_per_client = bots;
            let mut sim = Sim::with(content(), &teams, &settings);
            assert_eq!(sim.state.bots.len(), usize::from(seats * bots));
            let order = sim.state.playing_order.clone();
            let mut sorted = order.clone();
            sorted.sort_unstable();
            assert_eq!(sorted, (0..seats).collect::<Vec<_>>());
            for id in 0..seats {
                assert_eq!(
                    client(&sim.state, id).unwrap().bots.len(),
                    usize::from(bots)
                );
                for (slot, bot_id) in bots_of(&sim, id) {
                    let held = bot(&sim.state, bot_id).unwrap();
                    assert_eq!(held.client_id, id);
                    assert_eq!(held.slot, slot);
                }
            }
            for id in order {
                assert_eq!(step_to_next_turn(&mut sim), id);
            }
        }
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `nextTurn` (`script:base/server/game.cs:217 "if ($Game::TurnClient.numPlayers < $Game::PlayersPerClient)"`) adds a
/// bot only for the client whose turn begins; the other client keeps its gap until its own turn. Both bots exist from
/// the start (`:537`), so a full pair needs no add.
fn the_extra_bot_spawns_only_at_its_clients_own_turn_start() {
    let mut sim = two_bot_sim(2);
    let first = sim.state.playing_order[0];
    let second = sim.state.playing_order[1];
    let victim = bots_of(&sim, second)[0].1;

    sim.run_to(100);
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            100,
            victim,
            None,
            1000.0,
            "SingleCannonProjectile",
            DamageKind::Environment,
        )
        .unwrap();
    });
    sim.run_to(3900);
    assert_eq!(
        client(&sim.state, second).unwrap().bots.len(),
        2,
        "the dead bot holds its slot until removePlayer"
    );
    assert_eq!(
        step_to_next_turn(&mut sim),
        first,
        "turn 1 is the first client's"
    );
    sim.run_to(5600);
    assert_eq!(
        client(&sim.state, second).unwrap().bots.len(),
        1,
        "removed, and the other client's turn start adds nothing"
    );
    assert_eq!(client(&sim.state, first).unwrap().bots.len(), 2);
    assert_eq!(step_to_next_turn(&mut sim), second);
    assert_eq!(
        client(&sim.state, second).unwrap().bots.len(),
        2,
        "its own turn refills"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// One full round of 2 clients x 2 bots. `nextTurn` locks every bot of the turn client
/// (`script:base/server/game.cs:1170 "lockPlayers"`, `:1172 "%player.disableMove = %locked"`) and re-controls its
/// `Player` (`:223`, `controlPlayer` `:1021`, which keeps `Player` unless given one); `startTurn` unlocks them (`:274`).
/// The turn passes client by client (`tabClients`, `:177`), never bot by bot: a client's `Tab` (`tabPlayers`, `:984`)
/// moves `Player` inside its own turn, and the pointer is still there when the turn comes round again.
fn a_full_round_rotates_clients_and_each_client_keeps_its_tabbed_bot() {
    let mut sim = two_bot_sim(2);
    let order = sim.state.playing_order.clone();
    let mut seen = Vec::new();

    for index in 0..4 {
        let turn_client = step_to_next_turn(&mut sim);

        assert_eq!(turn_client, order[index % 2], "turn {} client", index + 1);
        seen.push(turn_client);
        assert_eq!(
            locks_of(&sim, turn_client),
            [true, true],
            "both bots are locked while it starts"
        );
        let other = order[(index + 1) % 2];

        // `endTurn` locks the client's bots again (`:350`), so the waiting client is locked after its first turn.
        assert_eq!(
            locks_of(&sim, other),
            [index > 0; 2],
            "the waiting client's bots stay as its last turn left them"
        );
        while sim.state.turn.phase != TurnPhase::Active {
            sim.step(&[]);
        }
        assert_eq!(
            locks_of(&sim, turn_client),
            [false, false],
            "startTurn unlocks both"
        );
        let before = controlled_bot(&sim.state, turn_client).unwrap();

        // Own turns 2 and 4 of the round: Tab to the other bot.
        if index >= 2 {
            press(&mut sim, turn_client, Some(TAB_PLAYERS_SLOT), false);
            assert_ne!(controlled_bot(&sim.state, turn_client).unwrap(), before);
        }
    }
    assert_eq!(seen, [order[0], order[1], order[0], order[1]]);
    for id in order {
        let owner = client(&sim.state, id).unwrap();

        assert_eq!(
            owner.player_num, 1,
            "the Tab survived the other client's turn"
        );
        assert_eq!(owner.player, Some(bots_of(&sim, id)[1].1));
    }
    assert_eq!(
        sim.state.turn.round_num, 2,
        "the second round began at turn 3"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `checkGameState` counts a client's bots only for a one-client match (`script:base/server/game.cs:1264 "else if
/// (%total == 0.0)"`); with two or more clients the test is the score limit and a team with no clients
/// (`:1258`, `:1266`). So a client whose two bots are both dead does not end a 2-client match: the dead are removed
/// and `nextTurn` re-adds one per turn (`:217`). Score is per client, whichever bot died.
fn all_of_one_clients_bots_dead_does_not_end_a_two_client_match() {
    let mut sim = two_bot_sim(2);
    let victim = 0;

    sim.state.limits.score_limit = 100;
    sim.run_to(100);
    for (_, bot_id) in bots_of(&sim, victim) {
        sim.act(|state, ctx| {
            apply_damage(
                state,
                ctx,
                100,
                bot_id,
                None,
                1000.0,
                "SingleCannonProjectile",
                DamageKind::Environment,
            )
            .unwrap();
        });
    }
    sim.run_to(5200);
    assert_eq!(client(&sim.state, victim).unwrap().bots, Vec::<u32>::new());
    assert_eq!(sim.state.run_stage, RunStage::Running);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Kills of either of a client's bots count for the killer's client (`game.cs:950 "%dmgClient"`, +2 each,
/// `docs/research/match-rules.md` row 29); two kills reach the 2-client limit 3 (`:1258`, row 6) and the match ends
/// with the killer's team the winner. One kill leaves it running.
fn two_enemy_kills_of_two_different_bots_reach_the_score_limit() {
    let mut sim = two_bot_sim(2);
    let victims = bots_of(&sim, 0);

    assert_eq!(sim.state.limits.score_limit, 3);
    sim.run_to(100);
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            100,
            victims[0].1,
            Some(1),
            1000.0,
            "SingleCannonProjectile",
            DamageKind::Direct,
        )
        .unwrap();
    });
    assert_eq!(client(&sim.state, 1).unwrap().score, 2);
    assert_eq!(sim.state.run_stage, RunStage::Running);
    sim.act(|state, ctx| {
        apply_damage(
            state,
            ctx,
            100,
            victims[1].1,
            Some(1),
            1000.0,
            "SingleCannonProjectile",
            DamageKind::Direct,
        )
        .unwrap();
    });
    assert_eq!(client(&sim.state, 1).unwrap().score, 4);
    assert_eq!(sim.state.run_stage, RunStage::Over);
    assert_eq!(sim.state.winner_team, Some(2));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A one-client match with two bots counts bots only (`game.cs:1264`..`:1269`), but `removePlayer` re-adds the turn
/// client's last bot first, so it does not end while that client holds the turn.
fn a_single_client_with_two_bots_replaces_its_last_bot_on_its_own_turn() {
    let mut settings = config([1, 2]);

    settings.settings.players_per_client = 2;
    let content = content();
    let world = crate::world::MissionAreaWorld::new(content.maps[&settings.map_id].mission_area);
    let (state, log) =
        crate::setup::start_match(&content, &world, &settings, &setups(&[1])).unwrap();
    let mut sim = Sim {
        content,
        state,
        world,
        log,
    };
    let bots = bots_of(&sim, 0);

    sim.state.limits.score_limit = 100;
    sim.run_to(100);
    for (index, (_, bot_id)) in bots.iter().enumerate() {
        let now = sim.state.tick * super::harness::TICK_MS;

        sim.act(|state, ctx| {
            apply_damage(
                state,
                ctx,
                now,
                *bot_id,
                None,
                1000.0,
                "SingleCannonProjectile",
                DamageKind::Environment,
            )
            .unwrap();
        });
        sim.run_to(now + 6500);
        if index == 0 {
            assert_eq!(sim.state.run_stage, RunStage::Running, "one bot left");
            assert_eq!(client(&sim.state, 0).unwrap().bots.len(), 1);
        }
    }
    // The last bot of the turn client is re-added at once (`game.cs:774`..`:779`, DeathMatch), before
    // `checkGameState` (`:787`) counts, so the one client is never left with no bots.
    assert_eq!(client(&sim.state, 0).unwrap().bots.len(), 1);
    assert_eq!(sim.state.run_stage, RunStage::Running);
}

/// A two-client match over a flat ground with `bots` bots each, every bot standing on it.
fn grounded_sim(bots: u8) -> (botzin_game_schema::state::MatchState, ContentPack) {
    use super::movement::{GROUND, Slab};

    let mut settings = config([1, 2]);

    settings.settings.players_per_client = bots;
    let content = content();
    let (mut state, _) =
        crate::setup::start_match(&content, &Slab, &settings, &setups(&[1, 2])).unwrap();

    for (index, bot) in state.bots.iter_mut().enumerate() {
        bot.position = [f32::from(u8::try_from(index).unwrap()) * 20.0, 0.0, GROUND];
        bot.velocity = [0.0; 3];
    }
    (state, content)
}

/// A bot's position, heading and elevation as bits, for an exact comparison.
fn pose(bot: &botzin_game_schema::state::BotState) -> ([u32; 3], u32, u32) {
    (
        bot.position.map(f32::to_bits),
        bot.yaw.to_bits(),
        bot.pitch.to_bits(),
    )
}

/// Runs two copies of one match for `turns` turns: in `all` every client holds a walk and a turn on every tick, in
/// `only` just the client whose turn it is does (no trigger: every turn ends by its clock). Returns the ticks on which
/// the two copies' bots differ (input of a client without the turn changed something) and whether the turn client's
/// `Player` moved.
fn drive_every_client(
    all: &mut botzin_game_schema::state::MatchState,
    only: &mut botzin_game_schema::state::MatchState,
    content: &ContentPack,
    turns: u32,
) -> (u32, bool) {
    use super::movement::Slab;
    use botzin_game_schema::input::{ClientInput, TickInputs};

    let limit = all.tick + 60 * 1000 / 4 * turns;
    let mut leaked = 0;
    let mut turn_bot_moved = false;
    let walk = |client_id: u8, held: bool| ClientInput {
        client_id,
        axes: if held { [1.0, 1.0, 0.0] } else { [0.0; 3] },
        yaw: if held { 0.01 } else { 0.0 },
        pitch: if held { 0.01 } else { 0.0 },
        fire: false,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    };

    while all.turn.turn_num < turns + 1 && all.tick < limit {
        let turn_client = crate::access::turn_client_id(all);
        let ids: Vec<u8> = all.clients.iter().map(|client| client.id).collect();
        let every = TickInputs {
            tick: all.tick + 1,
            inputs: ids.iter().map(|id| walk(*id, true)).collect(),
        };
        let turn_only = TickInputs {
            tick: only.tick + 1,
            inputs: ids
                .iter()
                .map(|id| walk(*id, Some(*id) == turn_client))
                .collect(),
        };
        let before: Vec<_> = all
            .bots
            .iter()
            .map(|b| (b.position.map(f32::to_bits), b.yaw.to_bits()))
            .collect();
        let stepper = FixedFlight { flight_ms: 0 };

        let _events = tick_with(content, all, &every, &Slab, &stepper).unwrap();
        let _events = tick_with(content, only, &turn_only, &Slab, &stepper).unwrap();
        let same = all.bots.len() == only.bots.len()
            && all
                .bots
                .iter()
                .zip(&only.bots)
                .all(|(a, b)| pose(a) == pose(b));

        leaked += u32::from(!same);
        turn_bot_moved |= all.bots.iter().zip(before).any(|(b, (position, yaw))| {
            Some(b.client_id) == turn_client
                && controlled_bot(all, b.client_id) == Some(b.id)
                && (b.position.map(f32::to_bits) != position || b.yaw.to_bits() != yaw)
        });
    }
    (leaked, turn_bot_moved)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-166: only the turn client's `Player` takes movement and look input, from the first turn on. A client that does
/// not hold the turn controls its `Camera` (`script:base/server/game.cs:526 "setControlObject(%client.Camera)"`,
/// `:857`/`:862` `focusOnObject`); `controlObject` hands the bot over only to `$Game::TurnClient`
/// (`game.cs:1042 "if ($Game::TurnClient != %this) return"`, `:1052`). Before the first `nextTurn` no bot has been
/// locked (`lockPlayers` runs only on the turn client, `:227`, `:274`, `:350`), so the lock alone left the other
/// client's bots free to take its input during turn 1.
fn only_the_turn_clients_bot_takes_move_input_in_every_turn() {
    for bots in [1, 2] {
        let (mut state, content) = grounded_sim(bots);
        let mut only = state.clone();
        let (leaked, turn_bot_moved) = drive_every_client(&mut state, &mut only, &content, 6);

        assert_eq!(
            leaked, 0,
            "bots={bots}: input of a client without the turn changed a bot"
        );
        assert!(turn_bot_moved, "bots={bots}: the turn client never moved");
        assert!(state.turn.turn_num >= 6, "bots={bots}: too few turns");
    }
}
