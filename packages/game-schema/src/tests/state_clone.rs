//! T-305: the hand-written `Clone` of the state types (`state_clone!` in `state.rs`) copies every field, in `clone` and
//! in the storage-reusing `clone_from`. Each case edits one field of a copy of the fixture state and checks that
//! `clone_from` brings it back and that `clone` keeps it. The edit lists name every field of their struct through a
//! pattern without `..`, so a field added later fails to compile here until it has an edit.

use crate::state::DamageDisplay;
use core::fmt::Debug;

use crate::state::{
    ActionPose, BotState, ClientState, DamageKind, FieldItemState, InventoryEntry, LastDamage,
    Life, MatchState, MiscAction, MiscSchedule, ProjectileState, RunStage, WindHold,
};

/// The MVP state fixture.
const STATE: &str = include_str!("../../fixtures/state.mvp.json");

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

/// Applies each edit to a copy of `source`, then checks that the edit changed the value, that `clone` keeps the edited
/// value, and that `clone_from(source)` restores the source.
fn assert_each_field_copied<T: Clone + Debug + PartialEq>(source: &T, edits: &[FieldEdit<T>]) {
    for (field, edit) in edits {
        let mut copy = source.clone();

        edit(&mut copy);
        assert_ne!(&copy, source, "the edit of `{field}` changed nothing");
        assert_eq!(copy.clone(), copy, "`clone` lost `{field}`");
        copy.clone_from(source);
        assert_eq!(&copy, source, "`clone_from` did not copy `{field}`");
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
fn cpu_seat() -> crate::state::CpuState {
    crate::state::CpuState {
        client_id: 1,
        difficulty: crate::state::CpuDifficulty::Pro,
        draws: 3,
        next_decision_tick: 40,
        turn_num: 2,
        plan: crate::state::CpuPlan::Wait { until_tick: 50 },
        shot: None,
        search: crate::state::CpuSearch::default(),
        fired: false,
        watch: None,
        last_miss: Some([1.0, 0.0, 0.0]),
        intention: None,
        tactics: crate::state::CpuTactics::default(),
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
fn match_state_clone_copies_every_field() {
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
        walls => |s| s.walls.push(crate::state::DeployedWall { id: 88, item_id: 8, position: [0.0;3], yaw: 0.0 }),
        next_entity_id => |s| s.next_entity_id += 1,
        loop_turn_client => |s| toggle(&mut s.loop_turn_client, 1),
        scenario_wind => |s| toggle(&mut s.scenario_wind, WindHold { direction: [1.0, 0.0, 0.0], speed: 3, from_turn: 2 }),
        cpus => |s| s.cpus.push(cpu_seat()),
    });

    assert_each_field_copied(&state, edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `ClientState`.
fn client_state_clone_copies_every_field() {
    let client = source().clients.remove(0);
    let edits = field_edits!(ClientState, &client, {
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

    assert_each_field_copied(&client, edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `BotState`.
fn bot_state_clone_copies_every_field() {
    let bot = source().bots.remove(0);
    let edits = field_edits!(BotState, &bot, {
        id => |b| b.id += 1,
        client_id => |b| b.client_id += 1,
        slot => |b| b.slot += 1,
        def_id => |b| b.def_id.push('x'),
        name => |b| b.name.push('x'),
        life => |b| b.life = if b.life == Life::Parked { Life::Alive } else { Life::Parked },
        damage => |b| b.damage += 1.0,
        decoy_source => |b| b.decoy_source = Some(8),
        engineering_fade => |b| b.engineering_fade = Some(crate::state::EngineeringFade {start_ms: 10, hidden:false, delete:false, destination:None, yaw:None}),
        damage_display => |b| b.damage_display = Some(DamageDisplay { accumulated: 10.0, due_ms: 500 }),
        position => |b| b.position[2] += 1.0,
        velocity => |b| b.velocity[0] += 1.0,
        yaw => |b| b.yaw += 1.0,
        pitch => |b| b.pitch += 1.0,
        eye_angles => |b| b.eye_angles = Some([0.25,-0.5]),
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

    assert_each_field_copied(&bot, edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Every field of `InventoryEntry`, `LastDamage`, `ProjectileState` and `FieldItemState`.
fn element_states_clone_copy_every_field() {
    let state = source();
    let entry = state.bots[0].inventory[0].clone();
    let entry_edits = field_edits!(InventoryEntry, &entry, {
        item => |e| e.item.push('x'),
        count => |e| e.count += 1,
    });
    let damage = hit();
    let damage_edits = field_edits!(LastDamage, &damage, {
        amount => |d| d.amount += 1.0,
        source_client => |d| toggle(&mut d.source_client, 0),
        damage_type => |d| d.damage_type.push('x'),
        kind => |d| d.kind = if d.kind == DamageKind::Direct { DamageKind::Impact } else { DamageKind::Direct },
    });
    let projectile = state.projectiles[0].clone();
    let projectile_edits = field_edits!(ProjectileState, &projectile, {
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
    let field_item = item();
    let item_edits = field_edits!(FieldItemState, &field_item, {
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

    assert_each_field_copied(&entry, entry_edits);
    assert_each_field_copied(&damage, damage_edits);
    assert_each_field_copied(&projectile, projectile_edits);
    assert_each_field_copied(&field_item, item_edits);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `clone_from` copies into the storage already there: a `String` with room keeps its buffer, and a state copied into
/// a longer or shorter one comes out equal to its source.
fn clone_from_reuses_storage_and_handles_lengths() {
    let state = source();
    let mut longer = state.clone();

    longer.content_version.reserve(64);
    let buffer = longer.content_version.as_ptr();

    longer.projectiles.push(longer.projectiles[0].clone());
    longer.bots[0].inventory.clear();
    longer.clone_from(&state);
    assert_eq!(longer, state);
    assert_eq!(longer.content_version.as_ptr(), buffer);

    let mut shorter = state.clone();

    shorter.projectiles.clear();
    shorter.items.clear();
    shorter.bots.truncate(1);
    shorter.clone_from(&state);
    assert_eq!(shorter, state);
}

/// INV-NET-008: the first render point is produced by firing and cannot be supplied in restored state.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn projectile_launch_position_is_local_to_the_simulation() {
    let mut shell = source().projectiles.remove(0);
    shell.launch_position = Some([1.0, 2.0, 3.0]);
    let mut json = serde_json::to_value(shell).unwrap();
    assert!(json.get("launchPosition").is_none());
    json["launchPosition"] = serde_json::json!([4, 5, 6]);
    assert!(serde_json::from_value::<ProjectileState>(json).is_err());
}
