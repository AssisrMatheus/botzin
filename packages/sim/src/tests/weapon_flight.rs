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
/// The interpolation back delta starts at shootFrom's muzzle (weapon.cs:132-155,
/// `Projectile::processTick` and `interpolateTick` in projectile.cc:867-868,913).
fn first_render_segment_starts_at_the_actual_barrel() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let before = sim.state.clone();
    let shot = volley(&sim, "DualCannon");
    sim.act(|state, ctx| BallisticFlight.fire(ctx, state, &shot, 0).unwrap());
    assert_eq!(
        sim.act(|state, ctx| BallisticFlight.step(ctx, state, 0).unwrap())
            .len(),
        0
    );
    let view = render_snapshot(View {
        content: &sim.content,
        curr: &sim.state,
        prev: &before,
        alpha: 0.0,
        events: vec![],
    });
    let shell = view
        .entities
        .iter()
        .find(|e| e.id == sim.state.projectiles[0].id)
        .unwrap();
    assert_eq!(shell.prev.position, [-1.0, -0.05, 100.0]);
    assert_ne!(shell.curr.position, shell.prev.position);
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
            first_person: false,
            free_look: false,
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
/// The held Nova Gun reload clip affects the next shot and preview until movement activates the image again.
fn reload_socket_survives_restore_until_reactivation() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let player = &mut sim.state.bots[0];
    let image = &sim.content.weapons["NovaGun"].image;
    let released = Flags {
        has_ammo: true,
        moving: false,
        trigger_down: false,
    };
    let first = mounted_muzzle_point(None, player, image, &player.action_playback);
    player.image.state = ImageStateName::Reload;
    player.image.timeout_at_ms = Some(32);
    advance_image(&mut player.image, image, released, 32, 32);
    assert_eq!(player.image.state, ImageStateName::Ready);
    assert!(player.image.at_reload_socket);
    let restored = serde_json::from_value(serde_json::to_value(&*player).unwrap()).unwrap();
    let next = mounted_muzzle_point(None, &restored, image, &player.action_playback);
    let separation = first
        .iter()
        .zip(next)
        .map(|(a, b)| (a - b) * (a - b))
        .sum::<f32>()
        .sqrt();
    // Independent GLB last-frame matrices of Activate and Reload in novagun/weapon.dts.
    assert!((separation - 0.046).abs() < 0.001);
    advance_image(
        &mut player.image,
        image,
        Flags {
            moving: true,
            ..released
        },
        64,
        32,
    );
    advance_image(&mut player.image, image, released, 96, 32);
    assert_eq!(player.image.state, ImageStateName::Activate);
    assert_eq!(
        mounted_muzzle_point(None, player, image, &player.action_playback),
        first
    );
}

/// Original Bot01 weapon pose and muzzle samples in model coordinates (T-086).
const BOT01_WEAPON_SAMPLES: [(&str, botzin_game_schema::state::ActionPose, [f32; 3]); 20] = {
    use botzin_game_schema::state::ActionPose;
    [
        (
            "AssaultPistol",
            ActionPose::ShotPistol,
            [0.477_519, 1.439_046, 1.016_71],
        ),
        (
            "AssaultRifle",
            ActionPose::ShotRifle,
            [0.401_860, 1.108_355, 0.601_492],
        ),
        (
            "DecoyProducer",
            ActionPose::ShotPistol,
            [0.457_071, 0.480_126, 0.690_202],
        ),
        (
            "DualCannon",
            ActionPose::ShotBackpack,
            [-0.006_624, 1.183_471, 1.405_4],
        ),
        (
            "FlakCannon",
            ActionPose::ShotRifle,
            [0.406_364, 1.200_813, 0.634_395],
        ),
        (
            "GrenadeLauncher",
            ActionPose::ShotRifle,
            [0.395_060, 0.704_265, 0.663_571],
        ),
        (
            "GuidedMissile",
            ActionPose::ShotLauncher,
            [0.463_295, 0.423_082, 0.608_051],
        ),
        (
            "LightDualCannon",
            ActionPose::ShotBackpack,
            [-0.007_169, 1.081_342, 1.577_625],
        ),
        (
            "LightFlakCannon",
            ActionPose::ShotRifle,
            [0.406_364, 1.200_813, 0.634_395],
        ),
        (
            "LightRocketLauncher",
            ActionPose::ShotBackpack,
            [-0.004_631, -0.493_375, 1.819_542],
        ),
        (
            "LightRollingGrenade",
            ActionPose::ShotRifle,
            [0.406_364, 1.200_813, 0.634_395],
        ),
        (
            "LightSniperRifle",
            ActionPose::ShotRifle,
            [0.401_655, 1.216_468, 0.573_187],
        ),
        (
            "MachineGun",
            ActionPose::ShotRifle,
            [0.399_716, 1.091_751, 0.571_075],
        ),
        (
            "NovaGun",
            ActionPose::ShotBackpack,
            [-0.004_392, -0.551_507, 2.027_316],
        ),
        (
            "RocketLauncher",
            ActionPose::ShotBackpack,
            [-0.004_631, -0.493_375, 1.819_542],
        ),
        (
            "RollingGrenade",
            ActionPose::ShotRifle,
            [0.406_364, 1.200_813, 0.634_395],
        ),
        (
            "SingleCannon",
            ActionPose::ShotRifle,
            [0.406_364, 1.200_813, 0.634_395],
        ),
        (
            "SniperRifle",
            ActionPose::ShotRifle,
            [0.406_414, 1.445_602, 0.537_866],
        ),
        (
            "TeleportGun",
            ActionPose::ShotPistol,
            [0.468_927, 1.039_399, 0.878_673],
        ),
        (
            "WallPistol",
            ActionPose::ShotPistol,
            [0.465_909, 0.929_073, 0.887_313],
        ),
    ]
};

#[test]
/// Independent T-011 GLB forward kinematics through Bot01 Mount0 and Mount1, using the
/// source player's shot root/look DSQs and the last frame of each weapon's Activate clip. Both firing and the trajectory
/// preview call the same mounted image sampler (`bin:0x4d1fe0`, T-086).
fn equipped_socket_uses_each_weapons_body_pose_and_shape() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    for (item, pose, expected) in BOT01_WEAPON_SAMPLES {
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
                [0.467_709, 1.438_56, 1.083_779],
                [0.223_504, 0.641_148, 2.720_196],
                [-0.460_067, 1.174_437, 0.715_931],
            ],
        ),
        (
            "DualCannonG2",
            [
                [0.000_854, 1.157_844, 1.795_438],
                [0.000_854, 0.719_995, 2.227_109],
                [-0.411_540, 0.975_863, 2.054_678],
            ],
        ),
        (
            "LightDualCannonG2",
            [
                [-0.000_003, 1.231_215, 1.894_186],
                [-0.000_003, 0.749_023, 2.346_658],
                [-0.429_638, 1.030_7, 2.163_309],
            ],
        ),
        (
            "GuidedTeleport",
            [
                [0.127_554, 1.851_518, 0.785_683],
                [0.110_942, 1.093_917, 3.184_327],
                [-0.575_166, 1.693_532, 0.311_268],
            ],
        ),
        (
            "LightSubFlakCannon",
            [
                [0.158_858, 1.908_736, 0.756_900],
                [0.142_664, 1.137_438, 3.231_039],
                [-0.577_525, 1.764_232, 0.302_424],
            ],
        ),
        (
            "SubFlakCannon",
            [
                [0.158_857, 1.908_712, 0.756_871],
                [0.142_664, 1.137_458, 3.231_008],
                [-0.577_492, 1.764_224, 0.302_410],
            ],
        ),
        (
            "LightVulcanGun",
            [
                [0.125_873, 2.814_749, 0.300_953],
                [0.116_479, 1.838_691, 3.964_11],
                [-0.845_507, 2.594_761, -0.215_497],
            ],
        ),
        (
            "VulcanGun",
            [
                [0.124_157, 2.870_107, 0.304_881],
                [0.114_376, 1.851_139, 4.018_18],
                [-0.882_718, 2.634_684, -0.225_715],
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

/// The camera correction gate selects the eye ray only for the held first-person button
/// and images with correctMuzzleVector (bin:0x4d554a..0x4d559e).
#[test]
fn first_person_on_the_release_tick_selects_the_rocket_eye_ray() {
    use botzin_game_schema::state::{InventoryEntry, TurnPhase};

    for (weapon, held, corrected) in [
        ("RocketLauncher", true, true),
        ("RocketLauncher", false, false),
        ("LightRocketLauncher", true, true),
        ("NovaGun", true, false),
    ] {
        let mut sim = Sim::new(&[1, 2], [1, 2]);
        while sim.state.turn.phase != TurnPhase::Active {
            sim.step(&[]);
        }
        let client = sim.turn_client();
        let id = crate::players::controlled_bot(&sim.state, client).unwrap();
        let shooter = sim.state.bots.iter_mut().find(|bot| bot.id == id).unwrap();
        shooter.position = [0., 0., 100.];
        shooter.yaw = 0.;
        shooter.pitch = 0.;
        shooter.eye_angles = Some([-0.6, 0.]);
        shooter.mounted_weapon = Some(weapon.into());
        shooter.inventory.push(InventoryEntry {
            item: format!("{weapon}Ammo"),
            count: 2,
        });
        shooter.image.state = ImageStateName::Power;
        shooter.image.power = 0.8;
        shooter.image.moving = false;
        shooter.image.timeout_at_ms = None;
        shooter.move_locked = false;
        let mut inputs = sim.inputs(&[]);
        inputs
            .inputs
            .iter_mut()
            .find(|input| input.client_id == client)
            .unwrap()
            .first_person = held;
        sim.act(|state, ctx| {
            crate::image::update_images(state, ctx, &inputs, state.tick * 32, &mut vec![]).unwrap();
        });
        let shooter = sim.state.bots.iter().find(|bot| bot.id == id).unwrap();
        let sample = shooter.image.muzzle_sample.unwrap();
        if corrected {
            assert!(
                sample.vector[0] > 0.5 && sample.vector[1] > 0.75,
                "{weapon} {sample:?}"
            );
        } else {
            assert_eq!(sample.vector, [0., 1., 0.], "{weapon}");
        }
    }
}

/// An unarmed shape retains its moving state through an equip (bin:0x4d1e61, 0x4d2d21).
#[test]
fn equipping_during_an_unarmed_gesture_blocks_the_trigger() {
    let mut sim = Sim::unarmed(&[1, 2], [1, 2]);
    let client = sim.state.bots[0].client_id;
    let id = sim.state.bots[0].id;
    sim.state.bots[0].action_playback.action = 0;
    let mut inputs = sim.inputs(&[]);
    inputs
        .inputs
        .iter_mut()
        .find(|input| input.client_id == client)
        .unwrap()
        .equip_slot = Some(crate::players::GESTURE_SLOT_BASE + 1);
    sim.act(|state, ctx| crate::action::equip_inputs(state, ctx, &inputs, 0).unwrap());
    assert!(sim.state.bots[0].action_playback.action >= 9);
    sim.act(|state, ctx| crate::action::equip_item(state, ctx, id, 0, 0).unwrap());
    let bot = &mut sim.state.bots[0];
    assert!(bot.image.moving);
    let weapon = bot.mounted_weapon.as_ref().unwrap();
    advance_image(
        &mut bot.image,
        &sim.content.weapons[weapon].image,
        Flags {
            has_ammo: true,
            trigger_down: true,
            moving: true,
        },
        1000,
        32,
    );
    assert_eq!(bot.image.state, ImageStateName::Moving);
}

/// Independent glTF sampler and matrix composition through Eye at the first action key,
/// middle arm and look keys (`base/data/shapes/player/{bot01,botg2_01}/player*.dsq`).
#[test]
fn both_playable_eye_rigs_compose_the_arm_and_general_look_threads() {
    use botzin_game_schema::state::ActionPose::{Root, ShotBackpack, ShotLauncher, ShotRifle};
    for (bot, pose, expected) in [
        ("Bot01Shape", Root, [0.000_122_2, 0.352_193_1, 1.246_719_1]),
        (
            "Bot01Shape",
            ShotLauncher,
            [0.001_205_2, 0.234_001_7, 1.074_845_8],
        ),
        (
            crate::muzzle_g2::BOT_DEF,
            ShotRifle,
            [0.010_002_2, 0.153_578_8, 1.758_792_4],
        ),
        (
            crate::muzzle_g2::BOT_DEF,
            ShotBackpack,
            [-0.000_003_4, 0.013_527_7, 1.659_141_3],
        ),
    ] {
        let actual = crate::muzzle_rig::eye_offset(None, bot, pose, 0., 0.);
        assert!(
            actual
                .into_iter()
                .zip(expected)
                .all(|(a, b)| (a - b).abs() < 0.000_01),
            "{bot} {pose:?} {actual:?}"
        );
    }
}

/// `WaterBlock::castRay` (bin:0x628aa0) participates in the all-types retraction cast.
#[test]
fn a_surface_between_mount_and_muzzle_retracts_the_launch_point() {
    let mut sim = Sim::new(&[1, 2], [1, 2]);
    let shooter = &mut sim.state.bots[0];
    shooter.position = [0., 0., 100.];
    shooter.pitch = 0.8;
    let image = &sim.content.weapons["SingleCannon"].image;
    let [mount, muzzle] =
        crate::flight::mounted_segment(None, shooter, image, &shooter.action_playback);
    let surface = f32::midpoint(mount[2], muzzle[2]);
    let mut water = sim
        .content
        .maps
        .values()
        .find_map(|map| map.water.first())
        .unwrap()
        .clone();
    water.position = [-32., -32., surface - 1.];
    water.scale = [64., 64., 1.];
    sim.content.maps.get_mut(&sim.state.map_id).unwrap().water = vec![water];
    let image = &sim.content.weapons["SingleCannon"].image;
    let shooter = &sim.state.bots[0];
    let sample = crate::muzzle_aim::sample(
        &sim.content,
        &sim.state,
        &sim.world,
        shooter,
        image,
        &shooter.action_playback,
    );
    assert_ne!(sample.point, muzzle);
    for ((value, a), b) in sample.point.into_iter().zip(mount).zip(muzzle) {
        assert!((value - f32::midpoint(a, b)).abs() < 0.000_05);
    }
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
        let offset = crate::muzzle_rig::mount_and_muzzle_offsets(
            Some(rig),
            id,
            botzin_game_schema::state::ActionPose::ShotRifle,
            0.4,
            0.37,
            0,
            Some([0.03, 0.63, 0.2]),
        )[1];
        assert!(
            offset
                .into_iter()
                .zip(expected)
                .all(|(a, b)| (a - b).abs() < 0.00001),
            "{id} {offset:?} != {expected:?}"
        );
    }
}
