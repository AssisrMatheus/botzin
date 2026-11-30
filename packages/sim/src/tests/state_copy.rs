//! T-305: [`StateCopier::copy`] copies every field. Each case edits one field (or one field of one bot, client,
//! projectile, field item, inventory entry or last hit) of a copy of the fixture state and checks that a copy of the
//! source over it gives the source back. The edit lists name every field of their struct through a pattern without
//! `..`, so a field added later fails to compile here until it has an edit. Then whole states of a match are copied
//! over each other in a seeded order and compared with `clone`.

use botzin_game_schema::state::DamageDisplay;
use core::fmt::Debug;

use botzin_game_schema::state::{
    ActionPose, BotState, ClientState, DamageKind, FieldItemState, InventoryEntry, LastDamage,
    Life, MatchState, MiscAction, MiscSchedule, ProjectileState, RunStage, WindHold,
};

use crate::state_copy::StateCopier;

/// The MVP state fixture.
const STATE: &str = include_str!("../../../game-schema/fixtures/state.mvp.json");

/// A field's name and an edit that changes it.
type FieldEdit<T> = (&'static str, fn(&mut T));

/// One named edit per field of `$ty`. The `let` pattern names every field without `..`, so the list cannot leave
/// one out.
macro_rules! field_edits {
    ($ty:ident, $value:expr, { $($field:ident => $edit:expr),* $(,)? }) => {{
        let $ty { $($field: _),* } = $value;
        let edits: &[FieldEdit<$ty>] = &[$((stringify!($field), $edit)),*];

        edits
    }};
}

/// Applies each edit to the part `part` picks of a copy of `state`, then checks that the edit changed the state and
/// that copying `state` over it restores it, with a fresh copier and with one that holds spares.
fn assert_each_field_copied<T: Debug>(
    state: &MatchState,
    part: fn(&mut MatchState) -> &mut T,
    edits: &[FieldEdit<T>],
) {
    let mut seasoned = StateCopier::new();
    let mut holder = state.clone();

    seasoned.copy(&mut holder, &emptied(state));
    for (field, edit) in edits {
        for copier in [&mut StateCopier::new(), &mut seasoned] {
            let mut copy = state.clone();

            edit(part(&mut copy));
            assert_ne!(&copy, state, "the edit of `{field}` changed nothing");
            copier.copy(&mut copy, state);
            assert_eq!(&copy, state, "the copy did not restore `{field}`");
        }
    }
}

/// Flips an option between `None` and `Some(value)`.
fn toggle<T>(option: &mut Option<T>, value: T) {
    *option = if option.is_some() { None } else { Some(value) };
}

/// The fixture state, with a field item and a recorded hit so every collection and option has something in it.
fn source() -> MatchState {
    let mut state: MatchState = serde_json::from_str(STATE).unwrap();

    state.items.push(item());
    state.bots[0].last_damage = Some(hit());
    state
}

/// `state` without projectiles, field items, mounted weapons or last hits, so a copy of it over `state` leaves
/// spares behind.
fn emptied(state: &MatchState) -> MatchState {
    let mut empty = state.clone();

    empty.projectiles.clear();
    empty.items.clear();
    for bot in &mut empty.bots {
        bot.mounted_weapon = None;
        bot.last_damage = None;
        bot.inventory.clear();
    }
    empty
}

/// A field item.
fn item() -> FieldItemState {
    FieldItemState {
        id: 9,
        created_at_ms: 1_000,
        item: "BoobyTrap".to_owned(),
        position: [1.0, 2.0, 3.0],
        velocity: [0.0, 0.0, -1.0],
        at_rest: false,
        at_rest_counter: 2,
        picked: false,
        delete_at_ms: None,
    }
}

/// A CPU seat's memory (ADR 0061).
fn cpu_seat() -> botzin_game_schema::state::CpuState {
    botzin_game_schema::state::CpuState {
        client_id: 1,
        difficulty: botzin_game_schema::state::CpuDifficulty::Pro,
        draws: 3,
        next_decision_tick: 40,
        turn_num: 2,
        plan: botzin_game_schema::state::CpuPlan::Wait { until_tick: 50 },
        shot: None,
        search: botzin_game_schema::state::CpuSearch::default(),
        fired: false,
        watch: None,
        last_miss: Some([1.0, 0.0, 0.0]),
        intention: None,
        tactics: botzin_game_schema::state::CpuTactics::default(),
    }
}

/// A recorded hit.
fn hit() -> LastDamage {
    LastDamage {
        amount: 12.5,
        source_client: Some(1),
        damage_type: "SingleCannonProjectile".to_owned(),
        kind: DamageKind::Radius,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `MatchState`.
fn the_copy_restores_every_field_of_match_state() {
    let state = source();
    let edits = field_edits!(MatchState, &state, {
        schema_version => |s| s.schema_version += 1,
        content_version => |s| s.content_version.push('x'),
        map_id => |s| s.map_id.push('x'),
        tick => |s| s.tick += 1,
        rng => |s| s.rng.wind += 1,
        settings => |s| s.settings.turn_time_ms += 1,
        run_stage => |s| s.run_stage = if s.run_stage == RunStage::Over { RunStage::Lobby } else { RunStage::Over },
        turn => |s| s.turn.turn_num += 1,
        schedules => |s| toggle(&mut s.schedules.misc, MiscSchedule { at_ms: 5, action: MiscAction::EndTurn }),
        limits => |s| s.limits.round_limit += 1,
        team_mix => |s| s.team_mix = !s.team_mix,
        winner_team => |s| toggle(&mut s.winner_team, 2),
        wind => |s| s.wind.speed += 1,
        playing_order => |s| s.playing_order.push(7),
        clients => |s| s.clients[1].score += 1,
        spawn_use => |s| s.spawn_use[3] += 1,
        bots => |s| s.bots[1].damage += 1.0,
        projectiles => |s| s.projectiles.clear(),
        items => |s| s.items.push(item()),
        walls => |s| s.walls.push(botzin_game_schema::state::DeployedWall { id: 88, item_id: 8, position: [0.0;3], yaw: 0.0 }),
        next_entity_id => |s| s.next_entity_id += 1,
        loop_turn_client => |s| toggle(&mut s.loop_turn_client, 1),
        scenario_wind => |s| toggle(&mut s.scenario_wind, WindHold { direction: [1.0, 0.0, 0.0], speed: 3, from_turn: 2 }),
        cpus => |s| s.cpus.push(cpu_seat()),
    });

    assert_each_field_copied(&state, |state| state, edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `ClientState`.
fn the_copy_restores_every_field_of_client_state() {
    let state = source();
    let edits = field_edits!(ClientState, &state.clients[0], {
        id => |c| c.id += 1,
        team => |c| c.team += 1,
        is_admin => |c| c.is_admin = !c.is_admin,
        connected => |c| c.connected = !c.connected,
        ready => |c| c.ready = !c.ready,
        base_attributes => |c| c.base_attributes.iq += 1,
        name_base => |c| c.name_base.push('x'),
        bot_def => |c| c.bot_def.push('x'),
        items => |c| c.items.push("AssaultRifle".to_owned()),
        score => |c| c.score += 1,
        kills => |c| c.kills += 1,
        num_spawns => |c| c.num_spawns += 1,
        spawn_history => |c| c.spawn_history[0] += 1,
        bots => |c| c.bots.push(5),
        parked_bots => |c| c.parked_bots.push(6),
        player => |c| toggle(&mut c.player, 4),
        player_num => |c| c.player_num += 1,
    });

    assert_each_field_copied(&state, |state| &mut state.clients[0], edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `BotState`.
fn the_copy_restores_every_field_of_bot_state() {
    let state = source();
    let edits = field_edits!(BotState, &state.bots[0], {
        id => |b| b.id += 1,
        client_id => |b| b.client_id += 1,
        slot => |b| b.slot += 1,
        def_id => |b| b.def_id.push('x'),
        name => |b| b.name.push('x'),
        life => |b| b.life = if b.life == Life::Parked { Life::Alive } else { Life::Parked },
        damage => |b| b.damage += 1.0,
        decoy_source => |b| b.decoy_source = Some(8),
        engineering_fade => |b| b.engineering_fade = Some(botzin_game_schema::state::EngineeringFade {start_ms: 10, hidden:false, delete:false, destination:None, yaw:None}),
        damage_display => |b| b.damage_display = Some(DamageDisplay { accumulated: 10.0, due_ms: 500 }),
        position => |b| b.position[2] += 1.0,
        velocity => |b| b.velocity[0] += 1.0,
        yaw => |b| b.yaw += 1.0,
        pitch => |b| b.pitch += 1.0,
        eye_angles => |b| b.eye_angles = Some([0.25, -0.5]),
        first_person => |b| b.first_person = !b.first_person,
        move_locked => |b| b.move_locked = !b.move_locked,
        mounted_weapon => |b| toggle(&mut b.mounted_weapon, "AssaultRifle".to_owned()),
        inventory => |b| b.inventory[1].count += 1,
        image => |b| b.image.power += 0.5,
        last_damage => |b| toggle(&mut b.last_damage, hit()),
        last_impulse_client => |b| toggle(&mut b.last_impulse_client, 1),
        destroy_at_ms => |b| toggle(&mut b.destroy_at_ms, 10),
        remove_at_ms => |b| toggle(&mut b.remove_at_ms, 11),
        fade_until_ms => |b| toggle(&mut b.fade_until_ms, 12),
        in_liquid => |b| b.in_liquid = !b.in_liquid,
        liquid_damage_at_ms => |b| toggle(&mut b.liquid_damage_at_ms, 13),
        recovering => |b| b.recovering = !b.recovering,
        recover_ticks => |b| b.recover_ticks += 1,
        reverse_pending => |b| b.reverse_pending += 1,
        repair_reserve => |b| b.repair_reserve += 1.0,
        jump_delay => |b| b.jump_delay += 1,
        jump_surface_last_contact => |b| b.jump_surface_last_contact += 1,
        jump_surface_normal => |b| b.jump_surface_normal[1] += 1.0,
        action => |b| b.action.pose = if b.action.pose == ActionPose::Root { ActionPose::ShotRifle } else { ActionPose::Root },
        action_playback => |b| b.action_playback.sequence += 1,
    });

    assert_each_field_copied(&state, |state| &mut state.bots[0], edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `InventoryEntry`, `LastDamage`, `ProjectileState` and `FieldItemState`.
fn the_copy_restores_every_field_of_the_elements() {
    let state = source();
    let entry_edits = field_edits!(InventoryEntry, &state.bots[0].inventory[0], {
        item => |e| e.item.push('x'),
        count => |e| e.count += 1,
    });
    let damage_edits = field_edits!(LastDamage, &hit(), {
        amount => |d| d.amount += 1.0,
        source_client => |d| toggle(&mut d.source_client, 0),
        damage_type => |d| d.damage_type.push('x'),
        kind => |d| d.kind = if d.kind == DamageKind::Direct { DamageKind::Impact } else { DamageKind::Direct },
    });
    let projectile_edits = field_edits!(ProjectileState, &state.projectiles[0], {
        id => |p| p.id += 1,
        weapon_id => |p| p.weapon_id.push('x'),
        owner_client => |p| p.owner_client += 1,
        owner_bot => |p| p.owner_bot += 1,
        position => |p| p.position[0] += 1.0,
        velocity => |p| p.velocity[2] += 1.0,
        launch_position => |p| p.launch_position = Some([2.0; 3]),
        pending_inheritance => |p| p.pending_inheritance = !p.pending_inheritance,
        guided_velocity => |p| p.guided_velocity = Some([1.0; 3]),
        spawned_at_ms => |p| p.spawned_at_ms += 1,
        counter => |p| p.counter += 1,
        exploded_at_ms => |p| toggle(&mut p.exploded_at_ms, 14),
        follow => |p| p.follow = !p.follow,
    });
    let item_edits = field_edits!(FieldItemState, &item(), {
        id => |i| i.id += 1,
        created_at_ms => |i| i.created_at_ms += 1,
        item => |i| i.item.push('x'),
        position => |i| i.position[1] += 1.0,
        velocity => |i| i.velocity[1] += 1.0,
        at_rest => |i| i.at_rest = !i.at_rest,
        at_rest_counter => |i| i.at_rest_counter += 1,
        picked => |i| i.picked = !i.picked,
        delete_at_ms => |i| toggle(&mut i.delete_at_ms, 15),
    });

    assert_each_field_copied(&state, |state| &mut state.bots[0].inventory[0], entry_edits);
    assert_each_field_copied(
        &state,
        |state| state.bots[0].last_damage.as_mut().unwrap(),
        damage_edits,
    );
    assert_each_field_copied(&state, |state| &mut state.projectiles[0], projectile_edits);
    assert_each_field_copied(&state, |state| &mut state.items[0], item_edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// One copier copies states of different shapes (more or fewer projectiles, field items, bots and inventory entries,
/// options set and cleared) over each other 4 000 times in a seeded order, so every spare path runs; each copy equals
/// its source, as `clone` does.
fn copies_between_states_of_any_shape_equal_their_source() {
    let state = source();
    let mut grown = state.clone();

    grown.projectiles.push(grown.projectiles[0].clone());
    grown.items.push(item());
    grown.bots.push(grown.bots[0].clone());
    grown.clients[1].items.push("AssaultRifle".to_owned());
    grown.bots[1].mounted_weapon = Some("AssaultRifle".to_owned());
    grown.bots[1].last_damage = Some(hit());
    let entry = grown.bots[1].inventory[0].clone();
    grown.bots[1].inventory.push(entry);
    let shapes = [
        state.clone(),
        emptied(&state),
        grown,
        emptied(&emptied(&state)),
    ];
    let mut targets = [state.clone(), state.clone(), state.clone()];
    let mut copier = StateCopier::new();
    let mut seed = 0x9e37_79b9_7f4a_7c15_u64;

    for _ in 0..4_000 {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let target = usize::try_from(seed % 3).unwrap();
        let from = usize::try_from((seed >> 8) % 4).unwrap();

        copier.copy(&mut targets[target], &shapes[from]);
        assert_eq!(targets[target], shapes[from]);
        assert_eq!(targets[target], shapes[from].clone());
    }
}

/// `state` with `count` clients: the first ones of `state`, then copies of its last client with new ids, names, items
/// and bot lists, so every client a copy adds or removes differs from its neighbours.
fn with_clients(state: &MatchState, count: usize) -> MatchState {
    let mut shaped = state.clone();
    let model = shaped.clients[shaped.clients.len() - 1].clone();

    shaped.clients.truncate(count);
    while shaped.clients.len() < count {
        let index = u8::try_from(shaped.clients.len()).unwrap();
        let mut client = model.clone();

        client.id = 10 + index;
        client.name_base = format!("Extra player {index}");
        client.items.push(format!("Item{index}"));
        client.bots = vec![u32::from(index) * 7];
        client.parked_bots = vec![u32::from(index) * 7 + 1; usize::from(index)];
        shaped.clients.push(client);
    }
    shaped
}

/// A state unlike the others in every collection: one client, no bots, three projectiles with long keys, two field
/// items, and another map and content version.
fn distinct(state: &MatchState) -> MatchState {
    let mut other = with_clients(state, 1);

    other.content_version = "another content version, longer than 32 bytes".to_owned();
    other.map_id = "world_9".to_owned();
    other.bots.clear();
    other.playing_order = vec![3, 1, 2];
    other.spawn_use.truncate(3);
    let mut projectile = state.projectiles[0].clone();

    projectile.weapon_id = "AssaultRifleProjectileWithALongKey".to_owned();
    other.projectiles = vec![projectile.clone(), projectile.clone(), projectile];
    other.items = vec![item(), item()];
    other.items[1].item = "RepairKit".to_owned();
    other
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-305 validation: copies change the client count both ways. A fixed sequence first grows a target from two clients
/// to four with no spare client (`Spare::fresh` for `ClientState`), shrinks it to one (three clients become spares),
/// then grows it to four again from those spares; then one copier copies seven distinct shapes (one to four clients,
/// the emptied and grown states, and a state that differs in every collection) over each other 6 000 times in a seeded
/// order. Every copy equals its source, as `clone` does.
fn copies_between_client_counts_and_distinct_shapes_equal_their_source() {
    let state = source();
    let mut grown = state.clone();

    grown.projectiles.push(grown.projectiles[0].clone());
    grown.items.push(item());
    grown.bots.push(grown.bots[0].clone());
    grown.bots[1].mounted_weapon = Some("AssaultRifle".to_owned());
    let shapes = [
        with_clients(&state, 1),
        state.clone(),
        with_clients(&state, 3),
        with_clients(&state, 4),
        emptied(&state),
        grown,
        distinct(&state),
    ];
    assert_ne!(
        shapes[6],
        emptied(&shapes[6]),
        "the distinct shape has something to empty"
    );
    let mut copier = StateCopier::new();
    let mut target = state.clone();

    for from in [3, 0, 3, 1, 2, 0, 6, 5] {
        copier.copy(&mut target, &shapes[from]);
        assert_eq!(target, shapes[from], "fixed sequence, shape {from}");
    }
    let mut targets = [state.clone(), with_clients(&state, 4), distinct(&state)];
    let mut seed = 0x2545_f491_4f6c_dd1d_u64;

    for _ in 0..6_000 {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let target = usize::try_from(seed % 3).unwrap();
        let from = usize::try_from((seed >> 8) % 7).unwrap();

        copier.copy(&mut targets[target], &shapes[from]);
        assert_eq!(targets[target], shapes[from]);
        assert_eq!(targets[target], shapes[from].clone());
    }
}
