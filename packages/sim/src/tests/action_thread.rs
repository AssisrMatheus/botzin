//! T-086 (a): the action thread is sim state, advanced once per server tick and used by the launch.

use botzin_game_schema::state::{ActionPose, ActionThread};

use super::harness::Sim;
use crate::flight::muzzle_point_for_thread;
use crate::muzzle_rig::root_thread_position;

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A spawned bot starts at thread age 0 and every server tick adds one (`Player::processTick` calls `updateAnimation` with
/// `TickSec`, `bin:0x4b054a`).
fn the_action_thread_ages_one_tick_per_server_tick() {
    let mut sim = Sim::unarmed(&[1, 2], [1, 2]);

    sim.run_to_tick(40);
    for bot in &sim.state.bots {
        assert_eq!(bot.action.pose, ActionPose::Root);
        assert!(bot.action.ticks <= 40, "{}", bot.action.ticks);
    }
    let before: Vec<u32> = sim.state.bots.iter().map(|bot| bot.action.ticks).collect();

    sim.run_to_tick(50);
    let after: Vec<u32> = sim.state.bots.iter().map(|bot| bot.action.ticks).collect();

    for (b, a) in before.iter().zip(&after) {
        assert_eq!(a - b, 10);
    }
}

#[test]
/// The `root` loop is 10.0333 s = 313.5 ticks (`player.dts` duration, `TickSec` 0.032), the period the original's idle muzzle shows
/// (`work/traces/t-086-phase/console.log`), and 0.4784 of its 150 keys pass per tick.
fn the_root_thread_has_the_original_period() {
    assert!(root_thread_position(0).abs() < 1e-12);
    let per_tick = root_thread_position(1) * 150.0;

    assert!((per_tick - 0.4784).abs() < 1e-3, "{per_tick}");
    // Two whole loops are 627 ticks; the position returns to within one tick's step.
    let wrapped = root_thread_position(627);

    assert!(wrapped < 0.0012 || wrapped > 0.9988, "{wrapped}");
}

#[test]
/// The idle loop moves the muzzle by up to 0.04 units; the static equipped pose does not move at all.
fn the_root_muzzle_moves_with_the_thread_and_the_rifle_muzzle_does_not() {
    let position = [0.0, 0.0, 0.0];
    let at =
        |pose, ticks| muzzle_point_for_thread(position, 0.0, 0.1, &ActionThread { pose, ticks });
    let spread = |pose| {
        let points: Vec<[f32; 3]> = (0..314).map(|ticks| at(pose, ticks)).collect();
        let axis = |i: usize| {
            let values = points.iter().map(|p| p.get(i).copied().unwrap_or(0.0));
            let hi = values.clone().fold(f32::MIN, f32::max);
            let lo = values.fold(f32::MAX, f32::min);

            hi - lo
        };

        axis(0).max(axis(1)).max(axis(2))
    };

    assert!(
        spread(ActionPose::Root) > 0.02,
        "{}",
        spread(ActionPose::Root)
    );
    assert!(spread(ActionPose::ShotRifle) < 1e-6);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `onStartFire` retains the muzzle sample until `onFire` even as the player's pose and thread continue to change.
fn muzzle_is_sampled_when_the_trigger_is_released() {
    use crate::projectile::{ProjectileStep, Shot};
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    sim.run_to(6000);
    let client = sim.turn_client();
    for _ in 0..10 {
        sim.step(&[client]);
    }
    let shooter = sim
        .state
        .bots
        .iter()
        .position(|bot| bot.client_id == client)
        .unwrap();
    let before = &sim.state.bots[shooter];
    let mut sampled_action = before.action;
    let mut sampled_playback = before.action_playback;
    crate::action::advance(&mut sampled_action, &mut sampled_playback);
    let expected = crate::flight::muzzle_point_for_playback(
        before.position,
        before.yaw,
        before.pitch,
        &sampled_action,
        &sampled_playback,
    );
    sim.step(&[]);
    let recorded = sim.state.bots[shooter].image.muzzle_sample.unwrap();
    assert_eq!(recorded.point, expected);
    sim.state.bots[shooter].position[0] += 3.0;
    sim.state.bots[shooter].pitch += 0.2;
    for _ in 0..32 {
        sim.step(&[]);
    }
    assert_eq!(sim.state.bots[shooter].image.muzzle_sample, Some(recorded));
    assert_ne!(sim.state.bots[shooter].position[0], expected[0]);

    let bot = &sim.state.bots[shooter];
    let shot = Shot {
        bot_id: bot.id,
        client_id: client,
        weapon_id: bot.mounted_weapon.clone().unwrap(),
        projectiles: 1,
        follows: false,
        shot_interval_ms: 0,
        last_power: 0.5,
        muzzle_sample: Some(recorded),
    };
    let now = sim.state.tick * 32;
    sim.act(|state, ctx| {
        crate::flight::BallisticFlight
            .fire(ctx, state, &shot, now)
            .unwrap();
    });
    let projectile = sim.state.projectiles.last().unwrap();
    for axis in 0..3 {
        assert!(
            (projectile.position[axis] - (recorded.point[axis] - 0.05 * recorded.vector[axis]))
                .abs()
                < 1e-5
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Equipping the rifle changes its active root sequence once; selecting the same item again leaves its phase intact.
fn equipping_the_rifle_changes_the_root_pose_without_restarting_it_twice() {
    let mut sim = Sim::unarmed(&[1, 2], [1, 2]);
    sim.run_to(6000);
    let client = sim.turn_client();
    let index = sim
        .state
        .bots
        .iter()
        .position(|bot| bot.client_id == client)
        .unwrap();
    let mut inputs = sim.inputs(&[]);
    let input = inputs
        .inputs
        .iter_mut()
        .find(|input| input.client_id == client)
        .unwrap();
    input.equip_slot = Some(0);
    let _events = crate::tests::tick_with_compat(
        &sim.content,
        &mut sim.state,
        &inputs,
        &sim.world,
        &crate::projectile::FixedFlight { flight_ms: 0 },
    )
    .unwrap();
    let bot = &sim.state.bots[index];
    assert_eq!(bot.action.pose, ActionPose::ShotRifle);
    assert_eq!(bot.action_playback.sequence, 10);
    assert_eq!(bot.action_playback.position.to_bits(), 0x3f7f_f972);
    sim.step(&[]);
    let before = sim.state.bots[index].action_playback.position;
    let mut inputs = sim.inputs(&[]);
    inputs
        .inputs
        .iter_mut()
        .find(|input| input.client_id == client)
        .unwrap()
        .equip_slot = Some(0);
    let _events = crate::tests::tick_with_compat(
        &sim.content,
        &mut sim.state,
        &inputs,
        &sim.world,
        &crate::projectile::FixedFlight { flight_ms: 0 },
    )
    .unwrap();
    let after = sim.state.bots[index].action_playback.position;
    assert_ne!(after.to_bits(), 0x3f7f_f972);
    assert!(after > before);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// `Player::equipItem` unequips an empty tray entry (`script:base/server/player.cs:1436`).
fn empty_equip_slot_unequips_the_weapon() {
    let mut sim = Sim::unarmed(&[1, 2], [1, 2]);
    sim.run_to(6000);
    let client = sim.turn_client();
    let index = sim
        .state
        .bots
        .iter()
        .position(|bot| bot.client_id == client)
        .unwrap();
    let empty = u8::try_from(
        sim.state.bots[index]
            .inventory
            .iter()
            .filter(|entry| entry.count > 0 && sim.content.weapons.contains_key(&entry.item))
            .count(),
    )
    .unwrap();
    // 255 is the `TabPlayers` command (`crate::players::TAB_PLAYERS_SLOT`), not a tray slot.
    for slot in [empty, u8::MAX - 1] {
        for selected in [0, slot] {
            let mut inputs = sim.inputs(&[]);
            inputs
                .inputs
                .iter_mut()
                .find(|input| input.client_id == client)
                .unwrap()
                .equip_slot = Some(selected);
            let _events = crate::tests::tick_with_compat(
                &sim.content,
                &mut sim.state,
                &inputs,
                &sim.world,
                &crate::projectile::FixedFlight { flight_ms: 0 },
            )
            .unwrap();
            if selected == 0 {
                assert!(sim.state.bots[index].mounted_weapon.is_some());
            }
        }
        assert!(sim.state.bots[index].mounted_weapon.is_none());
        assert_eq!(sim.state.bots[index].action.pose, ActionPose::Root);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-150: `Weapon::onUse` plays `WeaponUseSound` only when the image it mounts is not the mounted one
/// (`script:base/server/weapon.cs:51-52`), so the sim reports `WeaponEquipped` for the first `EquipItem` of the match
/// (nothing is mounted at spawn), not for the same item again, and not for an unequip (`unmountImage`).
fn weapon_equipped_is_reported_when_the_mount_changes_to_a_weapon() {
    use botzin_game_schema::snapshot::GameEvent;

    let mut sim = Sim::unarmed(&[1, 2], [1, 2]);
    sim.run_to(6000);
    let client = sim.turn_client();
    let bot_id = sim
        .state
        .bots
        .iter()
        .find(|bot| bot.client_id == client)
        .map(|bot| bot.id)
        .unwrap();
    let empty = u8::try_from(
        sim.state
            .bots
            .iter()
            .find(|bot| bot.id == bot_id)
            .unwrap()
            .inventory
            .iter()
            .filter(|entry| entry.count > 0 && sim.content.weapons.contains_key(&entry.item))
            .count(),
    )
    .unwrap();
    let equip = |sim: &mut Sim, slot: u8| {
        let mut inputs = sim.inputs(&[]);
        inputs
            .inputs
            .iter_mut()
            .find(|input| input.client_id == client)
            .unwrap()
            .equip_slot = Some(slot);
        crate::tests::tick_with_compat(
            &sim.content,
            &mut sim.state,
            &inputs,
            &sim.world,
            &crate::projectile::FixedFlight { flight_ms: 0 },
        )
        .unwrap()
        .into_iter()
        .filter_map(|event| match event.kind {
            crate::events::TickEventKind::Game(GameEvent::WeaponEquipped {
                bot_id,
                weapon_id,
                ..
            }) => Some((bot_id, weapon_id)),
            _ => None,
        })
        .collect::<Vec<_>>()
    };

    assert_eq!(
        equip(&mut sim, 0),
        vec![(bot_id, "SingleCannon".to_owned())],
        "the first mount plays the sound"
    );
    assert!(
        equip(&mut sim, 0).is_empty(),
        "the same image is already mounted"
    );
    assert!(equip(&mut sim, empty).is_empty(), "an unequip is silent");
    assert_eq!(
        equip(&mut sim, 0).len(),
        1,
        "mounting again after an unequip plays it"
    );
}
