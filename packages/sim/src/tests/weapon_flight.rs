//! Shared weapon mechanics checked against the original projectile tick and weapon scripts.

use botzin_game_schema::state::{ImageStateName, MuzzleSample};

use super::harness::Sim;
use crate::ballistics::bounce;
use crate::flight::{BallisticFlight, mounted_muzzle_point, spread_vector};
use crate::image::{Flags, advance_image};
use crate::projectile::{ProjectileStep, Shot};
use crate::render::{View, render_snapshot};

/// A released shot aimed north high above the test arena.
fn volley(sim: &Sim, weapon: &str) -> Shot {
    let image = &sim.content.weapons[weapon].image;
    Shot {
        bot_id: sim.state.bots[0].id,
        client_id: sim.state.bots[0].client_id,
        weapon_id: weapon.to_owned(),
        projectiles: image.num_projectiles,
        follows: true,
        shot_interval_ms: image.shot_interval_ms,
        last_power: 1.0,
        muzzle_sample: Some(MuzzleSample {
            vector: [0.0, 1.0, 0.0],
            point: [0.0, 0.0, 100.0],
        }),
    }
}

#[test]
/// `MachineGunImage` goes directly to `StartFire` on trigger-down with `lastPower` 1.
/// `SingleCannonImage` enters `Power` and waits for release (machinegun.cs:264, singlecannon.cs:265,
/// `bin:0x4d4a70`).
fn direct_trigger_skips_charging_and_uses_full_power() {
    let sim = Sim::new(&[1, 2], [1, 2]);
    for (weapon, target, power) in [
        ("MachineGun", ImageStateName::StartFire, 1.0),
        ("SingleCannon", ImageStateName::Power, 0.0),
    ] {
        let mut image = sim.state.bots[0].image;
        image.state = ImageStateName::Ready;
        image.timeout_at_ms = None;
        advance_image(
            &mut image,
            &sim.content.weapons[weapon].image,
            Flags {
                has_ammo: true,
                trigger_down: true,
                moving: false,
            },
            32,
            32,
        );
        assert_eq!(image.state, target, "{weapon}");
        assert_eq!(image.last_power, power, "{weapon}");
    }
}

#[test]
/// `DualCannonMuzzleMod` (dualcannon.cs:247-256) offsets the barrels one unit either side.
/// weapon.cs:143-155 schedules shootFrom, which reads the shooter's velocity at launch.
fn dual_volley_offsets_hides_and_launches_the_delayed_round() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let shot = volley(&sim, "DualCannon");
    sim.act(|state, ctx| BallisticFlight.fire(ctx, state, &shot, 0).unwrap());
    let first = &sim.state.projectiles[0];
    let second = &sim.state.projectiles[1];
    assert_eq!(first.position, [-1.0, -0.05, 100.0]);
    assert_eq!(second.position, [1.0, -0.05, 100.0]);
    assert_eq!(second.spawned_at_ms, 500);
    assert!(second.follow && second.pending_inheritance && !first.follow);
    let view = render_snapshot(View {
        content: &sim.content,
        curr: &sim.state,
        prev: &sim.state,
        alpha: 0.0,
        events: vec![],
    });
    assert!(view.entities.iter().any(|e| e.id == first.id));
    assert!(!view.entities.iter().any(|e| e.id == second.id));
    sim.state.bots[0].velocity[0] = 10.0;
    sim.state.wind.speed = 0;
    assert_eq!(
        sim.act(|state, ctx| BallisticFlight.step(ctx, state, 512).unwrap())
            .len(),
        0
    );
    let second = &sim.state.projectiles[1];
    assert!(!second.pending_inheritance);
    let inherited = 10.0
        * sim.content.weapons["DualCannon"]
            .projectile
            .vel_inherit_factor;
    assert_eq!(second.velocity[0], inherited - inherited * 0.1 * 0.032);
}

#[test]
/// weapon.cs:134-143 preserves the last followed direction. The first nine `MachineGun`
/// rounds draw independent yaw offsets within five degrees (machinegun.cs).
fn machine_gun_spreads_only_the_nonfollowed_rounds() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let shot = volley(&sim, "MachineGun");
    sim.act(|state, ctx| BallisticFlight.fire(ctx, state, &shot, 0).unwrap());
    let rounds = &sim.state.projectiles;
    assert_eq!(rounds.len(), 10);
    let speed = sim.content.weapons["MachineGun"].projectile.muzzle_velocity;
    assert_eq!(rounds[9].velocity, [0.0, speed, 0.0]);
    for pair in rounds.windows(2) {
        assert_ne!(pair[0].velocity[0], pair[1].velocity[0]);
        assert!(
            pair[0].velocity[0].abs() <= speed * crate::dmath::sinf(core::f32::consts::PI / 36.0)
        );
        assert_eq!(pair[0].velocity[2], 0.0);
    }
    // A positive scripted pitch sends submunitions above the horizontal (subflakcannon.cs:264-265).
    let upper = spread_vector([0.0, 1.0, 0.0], 45.0, 90.0);
    assert!(upper[2] > 0.70 && upper[0] < -0.70 && upper[1].abs() < 0.00001);
}

#[test]
/// The unarmed collision branch caps friction by tangential speed, reflects inward
/// velocity and leaves outward velocity alone (bin:0x4b610f..0x4b630f).
fn unarmed_bounce_caps_friction_and_offsets_the_contact() {
    let point = [1.0, 2.0, 0.0];
    let normal = [0.0, 0.0, 1.0];
    let slide = bounce([8.0, 0.0, -4.0], point, normal, 0.5, 0.5);
    assert_eq!(slide.position, [1.0, 2.0, 0.05]);
    assert_eq!(slide.velocity, [6.0, 0.0, 6.002_f32 - 4.0]);
    let stop = bounce([1.0, 0.0, -4.0], point, normal, 0.5, 0.5);
    assert_eq!(stop.velocity[0], 0.0);
    let separating = [1.0, 0.0, 0.5];
    assert_eq!(
        bounce(separating, point, normal, 0.01, 0.0).velocity,
        separating
    );
}

#[test]
/// `SubFlakCannonProjectile::onExplode` and its light counterpart create eight followed children with
/// independent inclusive pitch/speed draws. Only the owner can trigger the controlled primary after handover.
fn flak_trigger_handover_creates_the_eight_original_child_shells() {
    for (weapon, child_damage) in [("SubFlakCannon", 10.0), ("LightSubFlakCannon", 5.0)] {
        let mut sim = Sim::new(&[1, 2], [4, 7]);
        let shot = volley(&sim, weapon);
        sim.act(|state, ctx| BallisticFlight.fire(ctx, state, &shot, 0).unwrap());
        let id = sim.state.projectiles[0].id;
        sim.state.turn.followed_projectile = Some(id);
        let mut fire = botzin_game_schema::input::ClientInput {
            client_id: shot.client_id,
            axes: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            fire: true,
            jump: false,
            equip_slot: None,
        };
        for (time, client, count) in [
            (768, shot.client_id, 1),
            (800, shot.client_id + 1, 1),
            (832, shot.client_id, 9),
        ] {
            fire.client_id = client;
            sim.act(|state, ctx| {
                ctx.projectile_move = Some(fire);
                let _removed = BallisticFlight.step(ctx, state, time).unwrap();
            });
            assert_eq!(sim.state.projectiles.len(), count);
        }
        let name = format!("{weapon}SubProjectile");
        assert_eq!(
            sim.content.projectile(&name).unwrap().direct_damage,
            child_damage
        );
        let parent = &sim.state.projectiles[0];
        assert_eq!(parent.exploded_at_ms, Some(832));
        for child in &sim.state.projectiles[1..] {
            assert_eq!(child.weapon_id, name);
            assert_eq!(child.position, parent.position);
            assert_eq!(child.counter, 0);
            assert!(child.follow && child.velocity[2] > 0.0);
            assert!((9.999..18.001).contains(&crate::fmath::length(child.velocity)));
        }
    }
}

#[test]
/// `GuidedProjectile::processTick` (bin:0x48f440) retains commanded velocity, rotating in local axes,
/// and moves actual velocity one tenth of the difference each tick (bin:0x48f5ac–0x48f608).
fn guided_missile_retains_its_commanded_velocity_through_neutral_moves() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let shot = volley(&sim, "GuidedMissile");
    sim.act(|state, ctx| BallisticFlight.fire(ctx, state, &shot, 0).unwrap());
    let projectile = &mut sim.state.projectiles[0];
    projectile.velocity = [0.0, 60.0, 0.0];
    crate::guided_flight::steer(projectile, core::f32::consts::FRAC_PI_2, 0.0);
    assert!((projectile.velocity[0] - 6.0).abs() < 0.001);
    assert!((projectile.velocity[1] - 54.0).abs() < 0.001);
    crate::guided_flight::steer(projectile, 0.0, 0.0);
    assert!((projectile.velocity[0] - 11.4).abs() < 0.001);
}

#[test]
/// Independent T-011 GLB forward kinematics through Bot01 Mount0 and Mount1, using the
/// source player's shot root/look DSQs and each weapon DTS. Both firing and the trajectory
/// preview call the same mounted image sampler (`bin:0x4d1fe0`, T-086).
fn equipped_socket_uses_each_weapons_body_pose_and_shape() {
    use botzin_game_schema::state::ActionPose;
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    for (item, pose, expected) in [
        (
            "AssaultPistol",
            ActionPose::ShotPistol,
            [0.486_680, 1.240_765, 0.021_170],
        ),
        (
            "DualCannon",
            ActionPose::ShotBackpack,
            [-0.006_624, 1.183_471, 1.405_4],
        ),
        (
            "GuidedMissile",
            ActionPose::ShotLauncher,
            [0.463_295, 0.423_082, 0.608_051],
        ),
        (
            "AssaultRifle",
            ActionPose::ShotRifle,
            [0.401_860, 1.108_355, 0.601_492],
        ),
    ] {
        let id = sim.state.bots[0].id;
        sim.state.bots[0].inventory = vec![botzin_game_schema::state::InventoryEntry {
            item: item.to_owned(),
            count: 1,
        }];
        sim.act(|state, ctx| crate::action::equip_item(state, ctx, id, 0, 0).unwrap());
        let image = &sim.content.weapons[item].image;
        let shooter = &mut sim.state.bots[0];
        shooter.position = [0.0; 3];
        shooter.yaw = 0.0;
        shooter.pitch = -0.4;
        assert_eq!(shooter.action.pose, pose);
        shooter.action_playback.position = 0.37;
        let point = mounted_muzzle_point(
            sim.content.bots[&shooter.def_id].rig.as_ref(),
            shooter,
            image,
            &shooter.action_playback,
        );
        for (actual, wanted) in point.into_iter().zip(expected) {
            assert!(
                (actual - wanted).abs() < 0.0003,
                "{item}: {point:?} expected {expected:?}"
            );
        }
    }
}

#[test]
/// Composes the `botg2_01` root/look and equipped DSQs through their original DTS mounts
/// against independent matrix FK of all eight weapon DTS muzzlepoints (T-086).
fn g2_equipped_and_neutral_muzzles_match_the_original_shapes() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let id = sim.state.bots[0].id;
    sim.state.bots[0].def_id = "BotG201Shape".into();
    for (item, points) in [
        (
            "AssaultPistol",
            [
                [0.407_136, 0.968_417, 0.186_117],
                [0.203_622, 1.345_755, 1.989_694],
                [0.411_146, 1.110_576, 0.198_813],
            ],
        ),
        (
            "DualCannonG2",
            [
                [0.000_854, -0.572_547, 2.852_895],
                [0.000_854, -1.285_837, 2.525_618],
                [0.386_820, -0.717_186, 2.834_853],
            ],
        ),
        (
            "LightDualCannonG2",
            [
                [-0.000_003, -0.969_955, 2.909_187],
                [-0.000_003, -1.673_711, 2.422_394],
                [0.547_904, -1.084_788, 2.830_016],
            ],
        ),
        (
            "GuidedTeleport",
            [
                [0.103_504, 0.686_753, -0.427_933],
                [0.123_595, 1.914_753, 1.715_931],
                [0.927_552, 1.211_553, -0.271_530],
            ],
        ),
        (
            "LightSubFlakCannon",
            [
                [0.133_518, 0.862_009, -0.438_531],
                [0.152_953, 1.975_383, 1.880_826],
                [0.840_413, 1.365_284, -0.293_921],
            ],
        ),
        (
            "SubFlakCannon",
            [
                [0.133_517, 0.861_965, -0.438_591],
                [0.152_954, 1.975_426, 1.880_766],
                [0.840_478, 1.365_27, -0.293_952],
            ],
        ),
        (
            "LightVulcanGun",
            [
                [0.092_751, 1.581_825, -1.199_226],
                [0.127_649, 2.913_829, 2.346_8],
                [0.883_984, 2.154_889, -0.981_729],
            ],
        ),
        (
            "VulcanGun",
            [
                [0.090_087, 1.152_318, -1.445_612],
                [0.133_441, 3.024_057, 1.864_094],
                [1.308_142, 1.911_031, -1.057_967],
            ],
        ),
    ] {
        sim.state.bots[0].inventory = vec![botzin_game_schema::state::InventoryEntry {
            item: item.into(),
            count: 1,
        }];
        sim.act(|state, ctx| crate::action::equip_item(state, ctx, id, 0, 0).unwrap());
        let image = &sim.content.weapons[item].image;
        let rig = sim.content.bots["BotG201Shape"].rig.as_ref();
        let shooter = &mut sim.state.bots[0];
        shooter.position = [0.0; 3];
        shooter.yaw = 0.0;
        let equipped = shooter.action.pose;
        for ((pitch, phase, pose), expected) in [
            (-0.4, 0.37, equipped),
            (0.8, 0.976, equipped),
            (0.35, 0.21, botzin_game_schema::state::ActionPose::Root),
        ]
        .into_iter()
        .zip(points)
        {
            shooter.pitch = pitch;
            shooter.action.pose = pose;
            shooter.action_playback.position = phase;
            let point = mounted_muzzle_point(rig, shooter, image, &shooter.action_playback);
            for (actual, wanted) in point.into_iter().zip(expected) {
                assert!(
                    (actual - wanted).abs() < 0.0003,
                    "{item} {phase}: {point:?} expected {expected:?}"
                );
            }
        }
    }
}

#[test]
/// `PlayerG0201Dts` registers 10.4000015-second idle and 0.800001-second equipped DSQs.
fn g2_playback_advances_with_its_authored_durations() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let bot = &mut sim.state.bots[0];
    for (sequence, duration) in [
        (0, 10.400_002),
        (10, 0.800_001),
        (12, 0.800_001),
        (14, 0.800_001),
    ] {
        bot.action_playback.sequence = sequence;
        bot.action_playback.animate = true;
        bot.action_playback.position = 0.0;
        bot.action_playback.time_scale = 1.0;
        crate::action::advance_for_bot(
            "BotG201Shape",
            sim.content.bots["BotG201Shape"].rig.as_ref(),
            &mut bot.action,
            &mut bot.action_playback,
        );
        assert!((bot.action_playback.position - 0.032 / duration).abs() < f32::EPSILON);
    }
}

#[test]
/// Empty-trigger state and timeout, machinegun.cs:295–303.
fn empty_trigger_stays_in_dry_fire_until_its_timeout() {
    let sim = Sim::new(&[1, 2], [1, 2]);
    let mut image = sim.state.bots[0].image;
    image.state = ImageStateName::NoAmmo;
    image.timeout_at_ms = None;
    let def = &sim.content.weapons["MachineGun"].image;
    let mut flags = Flags {
        has_ammo: false,
        trigger_down: true,
        moving: false,
    };
    advance_image(&mut image, def, flags, 32, 32);
    assert_eq!(image.state, ImageStateName::DryFire);
    flags.trigger_down = false;
    advance_image(&mut image, def, flags, 1024, 32);
    assert_eq!(image.state, ImageStateName::DryFire);
    advance_image(&mut image, def, flags, 1056, 32);
    assert_eq!(image.state, ImageStateName::NoAmmo);
}

/// T-486: independent glTF matrix composition down each original DTS Mount0 chain at
/// shotrifleroot phase 0.37 and shotriflelook pitch 0.4, with an off-axis socket.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn registered_player_rigs_match_their_authored_rifle_mounts() {
    let content = super::harness::content();
    for (id, expected) in [
        ("Bot01Shape", [0.420_519, 0.546_67, 0.654_142]),
        ("Bot02Shape", [0.502_168, 0.564_892, 1.013_233]),
        ("Bot04Shape", [0.658_428, 1.114_373, 1.412_48]),
        ("Bot05Shape", [0.484_827, 0.563_083, 1.058_055]),
        ("Bot06Shape", [0.599_064, 0.867_19, 1.033_664]),
        ("Bot10Shape", [0.386_602, 0.847_499, 1.142_75]),
        ("Bot11Shape", [0.472_91, 0.897_115, 1.056_081]),
        ("Bot12Shape", [0.387_107, 0.886_831, 1.236_016]),
        ("BotG201Shape", [0.216_089, 0.948_264, 1.078_829]),
        ("BotG202Shape", [0.444_968, 1.675_62, 1.758_937]),
    ] {
        let rig = content.bots[id].rig.as_ref().unwrap();
        let offset = crate::muzzle_rig::muzzle_offset_for_image(
            Some(rig),
            id,
            botzin_game_schema::state::ActionPose::ShotRifle,
            0.4,
            0.37,
            0,
            Some([0.03, 0.63, 0.2]),
        );
        assert!(
            offset
                .into_iter()
                .zip(expected)
                .all(|(a, b)| (a - b).abs() < 0.00001),
            "{id} {offset:?} != {expected:?}"
        );
    }
}
