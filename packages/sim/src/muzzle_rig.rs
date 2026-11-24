//! The muzzle point of a bot's cannon, from the shapes' own nodes (T-086 (a)).
//!
//! The original has no muzzle constant. `Player::getMuzzleTransform` (`bin:0x4a5e30`, player vtable `0x7270ec` slot `+0x14c`
//! = `bin:0x727238`, thunk `0x407b17`; reached from `ShapeBase::getMuzzlePoint` `bin:0x4d2920`) returns the translation of
//! `ShapeBase::getMuzzleTransform` (`bin:0x4d1fe0`): the image transform of mounted slot 0 (`bin:0x4d29c0`: the player
//! shape's mount node, `getMountTransform(datablock +0xe44)`, times the datablock's `mountTransform` at `+0xf04`) times the
//! transform of the image shape's muzzle node (datablock `+0xf48`). All of it is stock (`vendor/tge14/.../shapeImage.cc:949`,
//! `player.cc:3039`); the Player override only replaces the rotation (head pitch) and adds a collision pull-back (`castRay`
//! `bin:0x5fbff0` from the image to the retraction transform, `bin:0x4d20a0`) that does nothing for this cannon: its shape has
//! no retraction node, so both ends are the same point. The `getRender...` twins (`bin:0x4a6010`, `0x4d2040`, `0x4d2ab0`) are
//! the same code over the render transforms.
//!
//! The point is therefore a forward kinematics problem over data the original ships:
//!
//! - **Player shape** (`player.dts`, `Bot01Shape`): the chain `Bip01 Pelvis`, `Bip01 Spine`, `Bip01 Spine1`, `Bip01 Neck`,
//!   `Bip01 R Clavicle`, `Bip01 R UpperArm`, `Bip01 R Forearm`, `Bip01 R Hand`, `Mount0`. `mountPoint = "0"`
//!   (`script:base/server/weapons/singlecannon.cs:247 "mountPoint = \"0\""`) names `Mount0`; the datablock sets no `offset` or
//!   `rotation`, so `mountTransform` is the identity.
//! - **Animation.** The base pose is the `root` sequence at the action thread's position (`muzzle_root.rs`: its 150 keys for the three chain nodes it
//!   animates, `Bip01 Pelvis`, `Bip01 Spine`, `Bip01 R UpperArm`) and the default pose elsewhere (the phase: see below). The arm thread plays `look`, a **blend** sequence
//!   (`TSShapeInstance::handleBlendSequence`, `vendor/tge14/.../ts/tsAnimate.cc:483`: `node = node * delta`), at position
//!   `(head.x - min) / (max - min)` with stock's static arm range of -80 to +80 degrees (`player.cc:107`, `:1775`); `head.x` is
//!   `Player+0x834` (`bin:0x4a5f2e`, guarded by `action < 9` at `bin:0x4a5f25`) and is positive when the bot looks **down**.
//! - **Weapon shape** (`weapons/singlecannon/weapon.dts`): `holder`, `body`, `muzzlepoint`, default pose.
//!
//! The data below is extracted from the converted shapes (`work/converted/data/shapes/...`, the output of
//! `tooling/dts-to-gltf`) by `work/t-086/gen_rig_key0.py` and `gen_rig3.py` (the `root` keys); the generator runs the same chain in numpy and the tests here check
//! this module against it and against the recorded launches.
//!
//! **Which sequences, and the thread's phase (T-086 attempts 2 and 3).**
//!
//! - *Sequences.* `Player::setRootThread` (console method `bin:0x4a7070`, thunk `0x4032f6`, `bin:0x4a1b10`, player vtable
//!   `+0x1d8` = `bin:0x4a1bb0`) runs from `Player::setItemAnim` and `Player::setNormalAnim` (`script:base/server/player.cs:1506`,
//!   `:1517`), which `Player::equipItem` (`player.cs:1445`, from the client's `EquipItem` command) and `unequipItem` call. The
//!   golden captures T-042, T-054 and T-072 mount the cannon with `SingleCannon.equipPlayer` and `mountImage` only, so those bots
//!   play `root` and `look`; the T-005 runs and the second capture of attempt 3 sent `EquipItem`, so those bots play
//!   `shotrifleroot` and `shotriflelook` ([`ActionPose::ShotRifle`], `RIFLE_CHAIN`), a static pose (every node equal at all
//!   keys). Measured on the original: the static pose reproduces `t-005-run3` shot 1 and shots 1 and 8 of
//!   `work/traces/t-086-phase2` to 0.0007 units (`tests/muzzle_phase_golden.rs`); nothing is fitted.
//! - *What `setRootThread` does (`bin:0x4a1bb0`).* It returns at once when the sequence is the one already stored (`+0x8a0`), so
//!   `setNormalAnim` on a bot that already plays `root` does nothing. Otherwise it stores the sequence and sets the net mask,
//!   and only while the current action (`+0x8a8`) is 0 does it set the thread (`setSequence` to position 1.0, clamped to 0.9999;
//!   a transition on a ghost). T-101's capture observes both an active change and an unchanged call.
//! - *Rate (measured).* `Player::setActionThread` (`bin:0x4a4de0`) sets `animateOnServer` (`+0x8b8`), so `Player::processTick`
//!   (`bin:0x4b0120`, `bin:0x4b054a`) advances the thread with `TickSec` (`ds:0x72132c`) on the server every tick:
//!   `position = ticks x 0.032 / 10.0333` of the 150-key cyclic loop ([`root_thread_position`], 0.4784 key per tick; the
//!   original's idle muzzle repeats every 313.5 ticks, `work/traces/t-086-phase`). In `work/traces/t-086-phase2` six root shots
//!   at 480-tick steps (2400 ticks) fall on that clock to 0.04 keys (regression slope 0.478388 against 0.478405), and a
//!   thread age taken from the first predicts the other five within 0.003 units (best per-shot phase: 0.0001 to 0.0007).
//! - *Origin (T-101).* The older capture's muzzle sample is at `Power -> StartFire`, not the later `StartFire -> fire`.
//!   The `setNormalAnim` write at `processTick` entry precedes that tick's animation advance. With that ordering its six
//!   root launches match without a fitted phase (`tests/action_origin_old.rs`). The sim still does not reset the action
//!   thread at every original action change; the full capture replay and landing rule remain open under T-101.

use botzin_game_schema::common::Vec3;
pub(crate) use botzin_game_schema::state::ActionPose;

use crate::muzzle_root::PLAYER_ROOT;

/// `TickSec` (`ds:0x72132c`, 0.032 s): what `Player::processTick` passes to `Player::updateAnimation` on the server
/// (`bin:0x4b054a`).
const TICK_SEC: f64 = 0.032;

/// Duration of the `root` sequence in seconds (`player.dts`, 150 keys at 15 per second; the converted shape's `extras.dts.duration`).
const ROOT_DURATION: f64 = 10.033_334_732_055_664;

/// Keys of the cyclic `root` sequence (`numKeyframes`).
const ROOT_KEYS: f64 = 150.0;

/// The position of a bot's `root` action thread `ticks` server ticks after it was set to 0: `TSThread::advancePos` adds
/// `dt / duration` per update (`vendor/tge14/.../ts/tsThread.cc:331`) and wraps a cyclic sequence.
#[must_use]
pub(crate) fn root_thread_position(ticks: u32) -> f64 {
    (f64::from(ticks) * (TICK_SEC / ROOT_DURATION)).fract()
}

/// The `root` sequence's keys of one chain node (empty slices when `root` does not animate it; `muzzle_root.rs`).
pub(crate) struct RootKeys {
    /// Rotation keys `[x, y, z, w]` in the same space as [`RigNode::rotation`], or empty.
    pub(crate) rotation: &'static [[f64; 4]],
    /// Translation keys in the same space as [`RigNode::translation`], or empty.
    pub(crate) translation: &'static [[f64; 3]],
}

/// Stock's static arm range, in radians (`player.cc:107`: -80 and +80 degrees). The binary's own range was not read;
/// the model matches the recorded launches at head pitches between -0.16 and 0.8 with it. `HYPOTHESIS`.
const ARM_RANGE: f64 = 80.0 * std::f64::consts::PI / 180.0;

/// One node of a chain: its base local pose and the `look` blend keys (empty when `look` does not animate it).
pub(crate) struct RigNode {
    /// The DTS node name, for the tests and for the generator's cross-check.
    #[cfg_attr(
        not(test),
        expect(
            dead_code,
            reason = "only the tests and the generator's cross-check read the names"
        )
    )]
    pub(crate) name: &'static str,
    /// Base local rotation, `[x, y, z, w]`, as a column-vector rotation in Torque's z-up space.
    pub(crate) rotation: [f64; 4],
    /// Base local translation in Torque's z-up space.
    pub(crate) translation: [f64; 3],
    /// The `look` sequence's rotation keys for this node (blend deltas), or empty.
    pub(crate) look: &'static [[f64; 4]],
}

/// A 3 x 4 affine transform, row-major (rotation then translation column).
type Affine = [[f64; 4]; 3];

/// The identity transform.
const IDENTITY: Affine = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
];

/// `a * b` (apply `b` first, then `a`).
fn mul(a: &Affine, b: &Affine) -> Affine {
    let column = |c: usize| -> [f64; 3] {
        let pick = |row: &[f64; 4]| row.get(c).copied().unwrap_or(0.0);
        let [b0, b1, b2] = b;
        [pick(b0), pick(b1), pick(b2)]
    };
    let mut out = IDENTITY;

    for (out_row, a_row) in out.iter_mut().zip(a) {
        for (c, slot) in out_row.iter_mut().enumerate() {
            let [r0, r1, r2, r3] = *a_row;
            let [c0, c1, c2] = column(c);
            let translation = if c == 3 { r3 } else { 0.0 };

            *slot = r0.mul_add(c0, r1.mul_add(c1, r2 * c2)) + translation;
        }
    }
    out
}

/// The rotation matrix of the unit quaternion `[x, y, z, w]`.
fn rotation_matrix(quat: [f64; 4]) -> [[f64; 3]; 3] {
    let [x, y, z, w] = quat;

    [
        [
            1.0 - 2.0 * (y * y + z * z),
            2.0 * (x * y - z * w),
            2.0 * (x * z + y * w),
        ],
        [
            2.0 * (x * y + z * w),
            1.0 - 2.0 * (x * x + z * z),
            2.0 * (y * z - x * w),
        ],
        [
            2.0 * (x * z - y * w),
            2.0 * (y * z + x * w),
            1.0 - 2.0 * (x * x + y * y),
        ],
    ]
}

/// A local transform from a quaternion and a translation.
fn local(q: [f64; 4], t: [f64; 3]) -> Affine {
    let [r0, r1, r2] = rotation_matrix(q);
    let [tx, ty, tz] = t;
    let [a0, a1, a2] = r0;
    let [b0, b1, b2] = r1;
    let [c0, c1, c2] = r2;

    [[a0, a1, a2, tx], [b0, b1, b2, ty], [c0, c1, c2, tz]]
}

/// Spherical interpolation of two unit quaternions (stock `QuatF::interpolate`), taking the short way round.
fn slerp(a: [f64; 4], b: [f64; 4], t: f64) -> [f64; 4] {
    let dot: f64 = a.iter().zip(&b).map(|(p, q)| p * q).sum();
    let (b, dot) = if dot < 0.0 {
        (b.map(|v| -v), -dot)
    } else {
        (b, dot)
    };
    let (wa, wb) = if dot > 0.9995 {
        (1.0 - t, t)
    } else {
        let omega = crate::dmath::acos(dot);
        let sin = crate::dmath::sin(omega);

        (
            crate::dmath::sin((1.0 - t) * omega) / sin,
            crate::dmath::sin(t * omega) / sin,
        )
    };
    let mixed = [
        a[0].mul_add(wa, b[0] * wb),
        a[1].mul_add(wa, b[1] * wb),
        a[2].mul_add(wa, b[2] * wb),
        a[3].mul_add(wa, b[3] * wb),
    ];
    let length = mixed.iter().map(|v| v * v).sum::<f64>().sqrt();

    mixed.map(|v| v / length)
}

/// The `look` delta of `keys` at thread position `position` in 0..=1: a one-shot sequence, `kf = pos * (n - 1)`
/// (`TSThread::selectKeyframes`, `vendor/tge14/.../ts/tsThread.cc:55-90`), then an interpolation of the two keys.
fn look_delta(keys: &[[f64; 4]], position: f64) -> Option<[f64; 4]> {
    let last = keys.len().checked_sub(1)?;
    let scaled = position * f64::from(u32::try_from(last).ok()?);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "`scaled` is in 0..=last (the position is clamped), so the floor is the key index"
    )]
    let index = (scaled.floor().max(0.0) as usize).min(last);
    let from = *keys.get(index)?;
    let to = *keys.get((index + 1).min(last))?;

    Some(slerp(from, to, scaled - scaled.floor()))
}

/// A cyclic sequence's two keys and the blend between them at thread position `position` in `0..1`
/// (`TSThread::selectKeyframes`, `vendor/tge14/.../ts/tsThread.cc:55-90`: `kf = pos x numKeyframes`, the key after the last is
/// key 0).
fn cyclic_pair(len: usize, position: f64) -> (usize, usize, f64) {
    let scaled = position.fract() * f64::from(u32::try_from(len).unwrap_or(1));
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "`scaled` is in 0..len, so the floor is the key index"
    )]
    let first = (scaled.floor().max(0.0) as usize).min(len.saturating_sub(1));

    (first, (first + 1) % len.max(1), scaled - scaled.floor())
}

/// The `root` pose of one node at thread position `position`: keys `slerp`ed (rotation) and lerped (translation).
fn root_pose(node: &RigNode, keys: &RootKeys, position: f64) -> ([f64; 4], [f64; 3]) {
    let rotation = if keys.rotation.is_empty() {
        node.rotation
    } else {
        let (a, b, t) = cyclic_pair(keys.rotation.len(), position);

        match (keys.rotation.get(a), keys.rotation.get(b)) {
            (Some(from), Some(to)) => slerp(*from, *to, t),
            _ => node.rotation,
        }
    };
    let translation = if keys.translation.is_empty() {
        node.translation
    } else {
        let (a, b, t) = cyclic_pair(keys.translation.len(), position);

        match (keys.translation.get(a), keys.translation.get(b)) {
            (Some([ax, ay, az]), Some([bx, by, bz])) => [
                (bx - ax).mul_add(t, *ax),
                (by - ay).mul_add(t, *ay),
                (bz - az).mul_add(t, *az),
            ],
            _ => node.translation,
        }
    };

    (rotation, translation)
}

/// Linearly interpolates a noncyclic DSQ blend translation at arm-thread position.
fn look_translation(keys: &[[f64; 3]], position: f64) -> Option<[f64; 3]> {
    let last = keys.len().checked_sub(1)?;
    let scaled = position * f64::from(u32::try_from(last).ok()?);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "position is clamped to the key range"
    )]
    let lower = scaled.floor() as usize;
    let a = keys.get(lower)?;
    let b = keys.get((lower + 1).min(last))?;
    let t = scaled.fract();
    let [ax, ay, az] = *a;
    let [bx, by, bz] = *b;
    Some([
        (bx - ax).mul_add(t, ax),
        (by - ay).mul_add(t, ay),
        (bz - az).mul_add(t, az),
    ])
}

/// The model-space transform of the last node of `chain` for `look` thread position `position`: each node's
/// `parent * base * look delta`, where the base is the `root` pose at `root` (keys and thread position) when given.
fn chain_transform(
    chain: &[RigNode],
    root: Option<(&[RootKeys], f64)>,
    position: f64,
    shifts: &[&[[f64; 3]]],
) -> Affine {
    chain_transform_with_look(chain, root, position, shifts, |_, posed| posed)
}

/// Composes the additional paused look thread after the arm blend for each local node.
fn chain_transform_with_look(
    chain: &[RigNode],
    root: Option<(&[RootKeys], f64)>,
    position: f64,
    shifts: &[&[[f64; 3]]],
    append_look: impl Fn(usize, Affine) -> Affine,
) -> Affine {
    chain
        .iter()
        .enumerate()
        .fold(IDENTITY, |parent, (i, node)| {
            let (rotation, translation) =
                match root.and_then(|(keys, at)| keys.get(i).map(|k| (k, at))) {
                    Some((keys, at)) => root_pose(node, keys, at),
                    None => (node.rotation, node.translation),
                };
            let base = local(rotation, translation);
            let delta = look_delta(node.look, position);
            let shift = shifts
                .get(i)
                .and_then(|keys| look_translation(keys, position));
            let posed = if delta.is_some() || shift.is_some() {
                mul(
                    &base,
                    &local(
                        delta.unwrap_or([0.0, 0.0, 0.0, 1.0]),
                        shift.unwrap_or([0.0; 3]),
                    ),
                )
            } else {
                base
            };

            mul(&parent, &append_look(i, posed))
        })
}

/// The muzzle's offset from the bot's position, in the bot's own axes (x right, y forward, z up), for a head pitch
/// `head_x` in radians (positive looking down, `Player+0x834`), the sequence pair `pose` and, for [`ActionPose::Root`], the
/// `root` thread position `root_position` in `0..1` ([`root_thread_position`]; ignored for the static [`ActionPose::ShotRifle`]).
#[must_use]
pub(crate) fn muzzle_offset_for(pose: ActionPose, head_x: f32, root_position: f64) -> Vec3 {
    mount_and_muzzle_offsets(None, "Bot01Shape", pose, head_x, root_position, 0, None)[1]
}

/// Composes the equipped image muzzle with the selected player body mount. The neutral
/// pose uses the normal root/look pair even while an image is mounted; equipping an
/// item selects its shot root/look pair (`script:base/server/player.cs:1506-1515`).
pub(crate) fn mount_and_muzzle_offsets(
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
    bot_def: &str,
    pose: ActionPose,
    head_x: f32,
    root_position: f64,
    mount_point: u8,
    muzzle: Option<[f64; 3]>,
) -> [Vec3; 2] {
    let position = ((f64::from(head_x) + ARM_RANGE) / (2.0 * ARM_RANGE)).clamp(0.0, 1.0);
    let mount = if let Some(rig) = rig {
        player_chain(
            rig,
            rig.mounts
                .get(usize::from(mount_point))
                .map_or(&[], Vec::as_slice),
            pose,
            position,
            root_position,
            false,
        )
    } else if bot_def == crate::muzzle_g2::BOT_DEF {
        g2_mount(pose, mount_point, position, root_position)
    } else {
        bot01_mount(pose, mount_point, position, root_position)
    };
    let socket = muzzle.map_or_else(
        || chain_transform(&WEAPON_CHAIN, None, 0.0, &[]),
        |point| local([0.0, 0.0, 0.0, 1.0], point),
    );
    let image = mul(&mount, &socket);
    [mount, image].map(|matrix| matrix.map(|row| crate::collide::store(row[3])))
}

/// Position of the Eye node in body coordinates, sampled at the server action-thread phase.
pub(crate) fn eye_offset(
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
    bot: &str,
    pose: ActionPose,
    head_x: f32,
    phase: f64,
) -> Vec3 {
    use crate::eye_rigs as eye;
    if let Some(rig) = rig.filter(|rig| !rig.eye.is_empty()) {
        let arm = ((f64::from(head_x) + ARM_RANGE) / (2.0 * ARM_RANGE)).clamp(0.0, 1.0);
        return player_chain(rig, &rig.eye, pose, arm, phase, true)
            .map(|row| crate::collide::store(row[3]));
    }
    let g2 = bot == crate::muzzle_g2::BOT_DEF;
    let (chain, root, shifts) = match (g2, pose) {
        (false, ActionPose::Root) => (
            &eye::BOT01_NORMAL_CHAIN,
            &eye::BOT01_NORMAL_ROOT,
            &eye::BOT01_NORMAL_SHIFTS,
        ),
        (false, ActionPose::ShotRifle) => (
            &eye::BOT01_SHOTRIFLE_CHAIN,
            &eye::BOT01_SHOTRIFLE_ROOT,
            &eye::BOT01_SHOTRIFLE_SHIFTS,
        ),
        (false, ActionPose::ShotPistol) => (
            &eye::BOT01_SHOTPISTOL_CHAIN,
            &eye::BOT01_SHOTPISTOL_ROOT,
            &eye::BOT01_SHOTPISTOL_SHIFTS,
        ),
        (false, ActionPose::ShotBackpack) => (
            &eye::BOT01_SHOTBACKPACK_CHAIN,
            &eye::BOT01_SHOTBACKPACK_ROOT,
            &eye::BOT01_SHOTBACKPACK_SHIFTS,
        ),
        (false, ActionPose::ShotLauncher) => (
            &eye::BOT01_SHOTLAUNCHER_CHAIN,
            &eye::BOT01_SHOTLAUNCHER_ROOT,
            &eye::BOT01_SHOTLAUNCHER_SHIFTS,
        ),
        (true, ActionPose::Root | ActionPose::ShotLauncher) => (
            &eye::BOTG2_01_NORMAL_CHAIN,
            &eye::BOTG2_01_NORMAL_ROOT,
            &eye::BOTG2_01_NORMAL_SHIFTS,
        ),
        (true, ActionPose::ShotRifle) => (
            &eye::BOTG2_01_SHOTRIFLE_CHAIN,
            &eye::BOTG2_01_SHOTRIFLE_ROOT,
            &eye::BOTG2_01_SHOTRIFLE_SHIFTS,
        ),
        (true, ActionPose::ShotPistol) => (
            &eye::BOTG2_01_SHOTPISTOL_CHAIN,
            &eye::BOTG2_01_SHOTPISTOL_ROOT,
            &eye::BOTG2_01_SHOTPISTOL_SHIFTS,
        ),
        (true, ActionPose::ShotBackpack) => (
            &eye::BOTG2_01_SHOTBACKPACK_CHAIN,
            &eye::BOTG2_01_SHOTBACKPACK_ROOT,
            &eye::BOTG2_01_SHOTBACKPACK_SHIFTS,
        ),
    };
    let arm = ((f64::from(head_x) + ARM_RANGE) / (2.0 * ARM_RANGE)).clamp(0.0, 1.0);
    let (look_nodes, look_shifts) = if g2 {
        (&eye::BOTG2_01_NORMAL_CHAIN, &eye::BOTG2_01_NORMAL_SHIFTS)
    } else {
        (&eye::BOT01_NORMAL_CHAIN, &eye::BOT01_NORMAL_SHIFTS)
    };
    // Root action: arm follows pitch, the general look thread stays at its midpoint
    // (bin:0x4a4180). Both blend in node space before the parent multiplication.
    chain_transform_with_look(chain, Some((root, phase)), arm, shifts, |i, posed| {
        let rotation = look_nodes
            .get(i)
            .and_then(|node| look_delta(node.look, 0.5));
        let shift = look_shifts
            .get(i)
            .and_then(|keys| look_translation(keys, 0.5));
        mul(
            &posed,
            &local(
                rotation.unwrap_or([0.0, 0.0, 0.0, 1.0]),
                shift.unwrap_or([0.0; 3]),
            ),
        )
    })
    .map(|row| crate::collide::store(row[3]))
}

/// Converts Torque's row-vector `Quat16` to a normalized quaternion for column-vector composition.
fn unpack(key: [i16; 4]) -> [f64; 4] {
    let [x, y, z, w] = key.map(f64::from);
    let length = (x * x + y * y + z * z + w * w).sqrt();
    if length == 0.0 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    [-x / length, -y / length, -z / length, w / length]
}

/// Selects adjacent keys as `TSThread::selectKeyframes` does, including the cyclic wrap (T-086).
fn sample<T: Copy>(keys: &[T], position: f64, cyclic: bool) -> Option<(T, T, f64)> {
    let last = keys.len().checked_sub(1)?;
    let (first, second, t) = if cyclic {
        cyclic_pair(keys.len(), position)
    } else {
        let at = position.clamp(0.0, 1.0) * f64::from(u32::try_from(last).ok()?);
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "position is clamped to this slice"
        )]
        let i = at.floor() as usize;
        (i, (i + 1).min(last), at.fract())
    };
    Some((*keys.get(first)?, *keys.get(second)?, t))
}

/// Samples absolute root tracks or relative arm tracks in Torque space.
fn sampled_local(
    track: Option<&botzin_game_schema::player_rig::NodeTrack>,
    fallback: ([f64; 4], [f64; 3]),
    position: f64,
    cyclic: bool,
) -> Affine {
    let rot = track
        .and_then(|t| sample(&t.rotations, position, cyclic))
        .map_or(fallback.0, |(a, b, t)| {
            if a == b {
                unpack(a)
            } else {
                slerp(unpack(a), unpack(b), t)
            }
        });
    let pos = track
        .and_then(|t| sample(&t.translations, position, cyclic))
        .map_or(fallback.1, |(a, b, t)| {
            let [ax, ay, az] = a.map(f64::from);
            let [bx, by, bz] = b.map(f64::from);
            [
                (bx - ax).mul_add(t, ax),
                (by - ay).mul_add(t, ay),
                (bz - az).mul_add(t, az),
            ]
        });
    local(rot, pos)
}

/// Walks the selected body's actual hand or back chain, applying the base animation then its look deltas.
fn player_chain(
    rig: &botzin_game_schema::player_rig::PlayerRig,
    chain: &[usize],
    pose: ActionPose,
    look_position: f64,
    root_position: f64,
    apply_general_look: bool,
) -> Affine {
    let sequence = crate::action::root_sequence(pose);
    let root = rig.clip(sequence);
    let look = rig.clip(sequence + 1);
    let mut result = IDENTITY;
    for &i in chain {
        let Some(bind) = rig.nodes.get(i) else {
            continue;
        };
        let base = sampled_local(
            root.and_then(|clip| clip.nodes.get(i)),
            (unpack(bind.rotation), bind.translation.map(f64::from)),
            root_position,
            root.is_some_and(|clip| clip.cyclic),
        );
        let delta = sampled_local(
            look.and_then(|clip| clip.nodes.get(i)),
            ([0.0, 0.0, 0.0, 1.0], [0.0; 3]),
            look_position,
            look.is_some_and(|clip| clip.cyclic),
        );
        let mut posed = mul(&base, &delta);
        if apply_general_look {
            let look = rig.clip(1);
            let general = sampled_local(
                look.and_then(|clip| clip.nodes.get(i)),
                ([0.0, 0.0, 0.0, 1.0], [0.0; 3]),
                0.5,
                look.is_some_and(|clip| clip.cyclic),
            );
            posed = mul(&posed, &general);
        }
        result = mul(&result, &posed);
    }
    result
}

/// Original Bot01 body animation channels for the equipped image.
fn bot01_mount(pose: ActionPose, mount_point: u8, position: f64, root_position: f64) -> Affine {
    use crate::muzzle_mounts as mounts;
    match pose {
        ActionPose::Root if mount_point == 1 => chain_transform(
            &mounts::PLAIN_CHAIN,
            Some((&PLAYER_ROOT[..2], root_position)),
            position,
            &mounts::PLAIN_LOOK_SHIFTS,
        ),
        ActionPose::Root => chain_transform(
            &PLAYER_CHAIN,
            Some((&PLAYER_ROOT, root_position)),
            position,
            &[],
        ),
        ActionPose::ShotRifle => chain_transform(&RIFLE_CHAIN, None, position, &[]),
        ActionPose::ShotBackpack => chain_transform(
            &mounts::BACKPACK_CHAIN,
            Some((&mounts::BACKPACK_ROOT, root_position)),
            position,
            &mounts::BACKPACK_LOOK_SHIFTS,
        ),
        ActionPose::ShotPistol => chain_transform(
            &mounts::PISTOL_CHAIN,
            None,
            position,
            &mounts::PISTOL_LOOK_SHIFTS,
        ),
        ActionPose::ShotLauncher => chain_transform(
            &mounts::LAUNCHER_CHAIN,
            None,
            position,
            &mounts::LAUNCHER_LOOK_SHIFTS,
        ),
    }
}

/// `PlayerG0201Dts` registers normal, pistol, backpack and rifle sequence pairs
/// (script:base/data/shapes/player/botg2_01/player.cs:6-21).
fn g2_mount(pose: ActionPose, mount_point: u8, position: f64, root_position: f64) -> Affine {
    use crate::muzzle_g2 as rig;
    match pose {
        ActionPose::ShotBackpack => chain_transform(
            &rig::BACKPACK_CHAIN,
            None,
            position,
            &rig::BACKPACK_LOOK_SHIFTS,
        ),
        ActionPose::ShotPistol => {
            chain_transform(&rig::PISTOL_CHAIN, None, position, &rig::PISTOL_LOOK_SHIFTS)
        }
        ActionPose::ShotRifle => {
            chain_transform(&rig::RIFLE_CHAIN, None, position, &rig::RIFLE_LOOK_SHIFTS)
        }
        ActionPose::Root | ActionPose::ShotLauncher if mount_point == 1 => chain_transform(
            &rig::BACK_CHAIN,
            Some((&rig::BACK_ROOT, root_position)),
            position,
            &rig::BACK_LOOK_SHIFTS,
        ),
        ActionPose::Root | ActionPose::ShotLauncher => chain_transform(
            &rig::HAND_CHAIN,
            Some((&rig::HAND_ROOT, root_position)),
            position,
            &rig::HAND_LOOK_SHIFTS,
        ),
    }
}

/// [`muzzle_offset_for`] with [`ActionPose::Root`] at key 93 of the loop: the stateless pose of [`crate::flight::muzzle_point`]
/// (a calibration against the nine launches of `tests/muzzle_golden.rs`, kept for callers that hold no action thread;
/// the sim's own launches use the bot's action thread).
#[must_use]
pub(crate) fn muzzle_offset(head_x: f32) -> Vec3 {
    muzzle_offset_for(ActionPose::Root, head_x, 93.0 / ROOT_KEYS)
}

/// The player shape chain from the root node to `Mount0`: `(name, source of the base pose, base rotation xyzw, base translation, look blend keys)`.
pub(crate) const PLAYER_CHAIN: [RigNode; 9] = [
    RigNode {
        name: "Bip01 Pelvis",
        rotation: [
            0.0,
            -std::f64::consts::FRAC_1_SQRT_2,
            0.0,
            std::f64::consts::FRAC_1_SQRT_2,
        ],
        translation: [-1.901_464_41e-8, 0.000_267_595_431, 0.420_876_533],
        look: &[],
    },
    RigNode {
        name: "Bip01 Spine",
        rotation: [0.0, 0.0, 0.000_396_752_701, 0.999_999_94],
        translation: [0.082_401_126_6, -0.000_291_542_587, 1.146_782_58e-7],
        look: &[],
    },
    RigNode {
        name: "Bip01 Spine1",
        rotation: [0.0, 0.0, 0.0, 1.0],
        translation: [0.183_052_838, -0.000_145_760_307, -4.042_808_87e-10],
        look: &[
            [0.0, 0.0, -0.216_439_262, 0.976_296_067],
            [0.0, 0.0, -0.207_529_873, 0.978_228_688],
            [0.0, 0.0, -0.183_722_809, 0.982_978_106],
            [0.0, 0.0, -0.149_146_289, 0.988_815_129],
            [0.0, 0.0, -0.108_341_128, 0.994_113_803],
            [0.0, 0.0, -0.065_585_181_1, 0.997_846_961],
            [0.0, 0.0, -0.025_696_726_5, 0.999_669_79],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.023_133_194_1, 0.999_732_375],
            [0.0, 0.0, 0.054_567_396_6, 0.998_510_063],
            [0.0, 0.0, 0.086_825_840_2, 0.996_223_509],
            [0.0, 0.0, 0.119_360_633, 0.992_850_959],
            [0.0, 0.0, 0.152_077_824, 0.988_368_511],
            [0.0, 0.0, 0.184_487_537, 0.982_834_876],
            [0.0, 0.0, 0.216_439_262, 0.976_296_067],
        ],
    },
    RigNode {
        name: "Bip01 Neck",
        rotation: [0.0, 0.0, 0.0, 1.0],
        translation: [0.183_052_748, -9.609_339_03e-5, -2.665_247_47e-10],
        look: &[],
    },
    RigNode {
        name: "Bip01 R Clavicle",
        rotation: [
            -0.632_966_808,
            0.000_244_153_06,
            0.774_178_834,
            0.000_305_191_325,
        ],
        translation: [1.062_821_08e-7, 9.622_321_52e-5, -0.046_790_994_7],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
    RigNode {
        name: "Bip01 R UpperArm",
        rotation: [
            0.100_836_396,
            -0.230_940_983,
            -0.044_497_415_4,
            0.966_704_845,
        ],
        translation: [0.093_148_998_9, -3.881_990_54e-15, 3.734_584_91e-8],
        look: &[
            [
                0.001_281_803_01,
                0.008_179_123_51,
                0.022_401_033,
                0.999_714_792,
            ],
            [
                0.001_220_755_51,
                0.007_660_240_87,
                0.021_546_335_9,
                0.999_737_74,
            ],
            [
                0.001_098_675_42,
                0.006_317_383_14,
                0.019_226_819_3,
                0.999_794_602,
            ],
            [
                0.000_885_052_141,
                0.004_547_337_07,
                0.015_778_344_1,
                0.999_864_757,
            ],
            [
                0.000_640_901_562,
                0.002_838_278_42,
                0.011_597_266_4,
                0.999_928_534,
            ],
            [
                0.000_396_742_369,
                0.001_403_857_6,
                0.007_080_325_39,
                0.999_973_893,
            ],
            [
                0.000_152_596_607,
                0.000_427_270_483,
                0.002_777_258_17,
                0.999_996_066,
            ],
            [0.0, 0.0, 0.0, 1.0],
            [
                -0.000_122_077_37,
                -0.000_274_674_065,
                -0.002_533_105_43,
                0.999_996_722,
            ],
            [
                -0.000_305_188_907,
                -0.000_457_783_346,
                -0.005_981_702_36,
                0.999_981_94,
            ],
            [
                -0.000_518_822_519,
                -0.000_427_265_622,
                -0.009_552_438_74,
                0.999_954_164,
            ],
            [
                -0.000_701_929_093,
                -0.000_152_593_275,
                -0.013_153_540_9,
                0.999_913_216,
            ],
            [
                -0.000_915_566_052,
                0.000_335_707_562,
                -0.016_754_858_2,
                0.999_859_154,
            ],
            [
                -0.001_098_673_44,
                0.001_068_154_82,
                -0.020_294_940_1,
                0.999_792_874,
            ],
            [
                -0.001_281_802_54,
                0.002_044_780_18,
                -0.023_774_385_5,
                0.999_714_434,
            ],
        ],
    },
    RigNode {
        name: "Bip01 R Forearm",
        rotation: [0.0, 0.0, -0.290_781_483, 0.956_789_491],
        translation: [0.318_810_999, -2.950_339_53e-9, -3.236_534_95e-8],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
    RigNode {
        name: "Bip01 R Hand",
        rotation: [0.706_832_052, 0.0, 0.0, 0.707_381_404],
        translation: [0.239_397_019, -1.228_762_34e-8, 5.940_121_64e-8],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
    RigNode {
        name: "Mount0",
        rotation: [
            -0.001_953_237_68,
            0.013_184_354_4,
            -0.708_903_201,
            0.705_179_842,
        ],
        translation: [0.110_782_646, -0.010_860_431, -0.012_797_723_5],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
];

/// The player shape chain from the root node to `Mount0` with the sequences of a player who equipped the cannon through `Player::equipItem` (`script:base/server/player.cs:1511 "%this.setRootThread(\"shot\" @ %itemtype @ \"root\")"`, `:1512` the arm thread; `SingleCannon`'s image has `itemType = \"rifle\"`, `script:base/server/weapons/singlecannon.cs:250`): the base pose is `shotrifleroot` (every chain node is the same at all 151 keys, so it has no phase) and the blend is `shotriflelook`. Generated by `work/t-086/gen_rig2.py`.
pub(crate) const RIFLE_CHAIN: [RigNode; 9] = [
    RigNode {
        name: "Bip01 Pelvis",
        rotation: [
            -0.368_915_868,
            -0.603_242_142,
            -0.368_915_868,
            0.603_242_142,
        ],
        translation: [0.015_521_625_1, 0.006_058_122_96, 0.413_770_735],
        look: &[],
    },
    RigNode {
        name: "Bip01 Spine",
        rotation: [
            0.145_607_322,
            -3.051_924_43e-5,
            0.000_366_230_961,
            0.989_342_391,
        ],
        translation: [0.082_401_067, -0.000_145_782_295, 1.144_760_09e-7],
        look: &[],
    },
    RigNode {
        name: "Bip01 Spine1",
        rotation: [-0.022_187_588_7, 0.0, 0.0, 0.999_753_833],
        translation: [0.183_052_838, -0.000_145_760_307, -4.042_808_87e-10],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
    RigNode {
        name: "Bip01 Neck",
        rotation: [0.0, 0.0, 0.0, 1.0],
        translation: [0.183_052_748, -9.609_339_03e-5, -2.665_247_47e-10],
        look: &[],
    },
    RigNode {
        name: "Bip01 R Clavicle",
        rotation: [
            -0.632_966_808,
            0.000_244_153_06,
            0.774_178_834,
            0.000_305_191_325,
        ],
        translation: [1.062_821_08e-7, 9.622_321_52e-5, -0.046_790_994_7],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
    RigNode {
        name: "Bip01 R UpperArm",
        rotation: [
            -0.054_597_914_2,
            -0.314_830_661,
            0.133_793_876,
            0.938_083_112,
        ],
        translation: [0.093_148_998_9, -3.881_990_54e-15, 3.734_584_91e-8],
        look: &[
            [
                0.096_044_912_9,
                -0.289_599_657,
                -0.202_771_649,
                0.930_478_93,
            ],
            [
                0.092_199_146_7,
                -0.278_062_373,
                -0.194_713_846,
                0.936_091_423,
            ],
            [0.081_881_918, -0.246_927_544, -0.172_919_467, 0.949_958_444],
            [0.066_714_525_2, -0.201_242_253, -0.140_906_2, 0.967_055_44],
            [
                0.048_647_668_2,
                -0.146_705_985,
                -0.102_727_763,
                0.982_627_988,
            ],
            [
                0.029_511_937_9,
                -0.089_024_119_1,
                -0.062_319_934_4,
                0.993_639_767,
            ],
            [
                0.011_566_526_3,
                -0.034_913_208_3,
                -0.024_445_349_4,
                0.999_024_391,
            ],
            [
                0.000_427_272_054,
                0.000_549_349_817,
                0.000_152_597_16,
                0.999_999_762,
            ],
            [
                -0.015_869_999_3,
                0.024_140_71,
                0.019_990_095_9,
                0.999_382_675,
            ],
            [
                -0.037_416_234_6,
                0.056_887_324_9,
                0.047_121_260_3,
                0.996_565_819,
            ],
            [
                -0.059_450_212_9,
                0.090_396_061_5,
                0.074_892_617_8,
                0.991_304_874,
            ],
            [-0.081_608_928_7, 0.124_091_953, 0.102_819_92, 0.983_549_297],
            [-0.103_795_648, 0.157_814_562, 0.130_744_07, 0.973_255_873],
            [-0.125_586_212, 0.190_958_187, 0.158_211_157, 0.960_589_588],
            [-0.146_918_133, 0.223_368_049, 0.185_066_789, 0.945_659_578],
        ],
    },
    RigNode {
        name: "Bip01 R Forearm",
        rotation: [0.0, 0.0, -0.739_996_672, 0.672_610_521],
        translation: [0.318_810_999, -2.950_339_53e-9, -3.236_534_95e-8],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
    RigNode {
        name: "Bip01 R Hand",
        rotation: [0.800_345_48, -0.452_239_126, 0.126_381_576, 0.372_766_137],
        translation: [0.239_397_019, -1.228_762_34e-8, 5.940_121_64e-8],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [
                0.000_701_946_847,
                0.000_152_597_146,
                0.000_518_830_318,
                0.999_999_583,
            ],
            [
                -0.009_277_833_63,
                -0.002_197_381_81,
                -0.006_897_337_27,
                0.999_930_739,
            ],
            [
                -0.021_882_019_9,
                -0.005_218_724_25,
                -0.016_266_550_9,
                0.999_614_596,
            ],
            [
                -0.034_822_672_6,
                -0.008_301_285_1,
                -0.025_910_997_8,
                0.999_023_08,
            ],
            [
                -0.047_914_613,
                -0.011_414_054_8,
                -0.035_646_032_5,
                0.998_149_931,
            ],
            [
                -0.061_098_694_8,
                -0.014_557_480_8,
                -0.045_473_054_1,
                0.996_989_071,
            ],
            [
                -0.074_221_693,
                -0.017_700_895_7,
                -0.055_239_003_2,
                0.995_553_374,
            ],
            [
                -0.087_223_507_5,
                -0.020_814_007_1,
                -0.064_914_070_1,
                0.993_853_629,
            ],
        ],
    },
    RigNode {
        name: "Mount0",
        rotation: [
            -0.001_953_237_68,
            0.013_184_354_4,
            -0.708_903_201,
            0.705_179_842,
        ],
        translation: [0.110_782_646, -0.010_860_431, -0.012_797_723_5],
        look: &[
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
            [0.0, 0.0, 0.0, 1.0],
        ],
    },
];

/// The weapon shape chain from its root node to `muzzlepoint`, default pose (the cannon shape has no animation at launch).
pub(crate) const WEAPON_CHAIN: [RigNode; 3] = [
    RigNode {
        name: "holder",
        rotation: [
            0.505_003_263,
            0.000_427_270_543,
            0.000_732_463_789,
            0.863_117_017,
        ],
        translation: [0.0, -0.005_763_708_61, 0.009_717_150_59],
        look: &[],
    },
    RigNode {
        name: "body",
        rotation: [
            -0.001_586_974_87,
            -0.865_023_38,
            0.501_728_209,
            0.000_915_562_426,
        ],
        translation: [0.0, 0.298_230_35, 0.0],
        look: &[],
    },
    RigNode {
        name: "muzzlepoint",
        rotation: [0.0, 0.0, 0.0, 1.0],
        translation: [0.0, 1.138_874_41, 0.0],
        look: &[],
    },
];

#[cfg(test)]
mod tests {
    use super::{
        ActionPose, PLAYER_CHAIN, RIFLE_CHAIN, WEAPON_CHAIN, muzzle_offset, muzzle_offset_for,
    };

    /// The offset between the bot's position and the launch point plus `0.05 x front`, as recorded by the golden
    /// traces (`launch` and `damage`/`bot` records, `aim` for the front): `(head pitch, offset)`. T-042 golden-1a shots 1
    /// to 3, T-054 golden-2 shots 1 to 4, T-072 golden-3 shots 1 and 3, read with `work/t-086/cmp2.py`.
    const RECORDED: [(f32, [f32; 3]); 9] = [
        (0.0, [1.372, 1.26, 0.202]),
        (0.0, [1.37, 1.308, 0.204]),
        (0.0, [1.368, 1.254, 0.184]),
        (0.8, [1.358, 1.176, -0.047]),
        (0.8, [1.378, 1.199, -0.023]),
        (1.15, [1.384, 1.134, -0.112]),
        (0.8, [1.357, 1.179, -0.054]),
        (-0.15, [1.373, 1.314, 0.235]),
        (-0.16, [1.365, 1.325, 0.229]),
    ];

    /// T-086 (a): the node chains are the ones the original mounts and aims through.
    #[test]
    fn chains_end_at_mount0_and_the_muzzle_node() {
        assert_eq!(PLAYER_CHAIN.last().map(|node| node.name), Some("Mount0"));
        assert_eq!(
            WEAPON_CHAIN.last().map(|node| node.name),
            Some("muzzlepoint")
        );
        assert_eq!(
            PLAYER_CHAIN.first().map(|node| node.name),
            Some("Bip01 Pelvis")
        );
    }

    /// The same chain run in numpy from the converted glTF (`work/t-086/muzzle_fk2.py`, `muzzle(head, 93 / 150)`): an
    /// independent implementation of the forward kinematics, agreeing to the five digits it printed.
    #[test]
    fn forward_kinematics_matches_the_independent_implementation() {
        let reference: [(f32, [f32; 3]); 7] = [
            (-1.2, [1.4154, 1.34878, 0.62612]),
            (-0.8, [1.40014, 1.35019, 0.50323]),
            (-0.15, [1.37643, 1.30521, 0.23604]),
            (0.0, [1.37417, 1.29305, 0.19772]),
            (0.4, [1.3695, 1.25131, 0.09188]),
            (0.8, [1.36728, 1.18798, -0.02799]),
            (1.2, [1.36887, 1.10939, -0.14097]),
        ];

        for (head, expected) in reference {
            let got = muzzle_offset(head);

            for (axis, (a, b)) in got.iter().zip(expected).enumerate() {
                assert!(
                    (a - b).abs() < 2e-4,
                    "head {head} axis {axis}: {got:?} vs {expected:?}"
                );
            }
        }
    }

    /// T-086 (a): the muzzle the shape data gives is within 0.045 units of every recorded launch (the residual is the
    /// `root` idle phase, which the sim does not track; the best phase per shot reaches 0.005).
    #[test]
    fn matches_the_recorded_launches_within_the_idle_phase() {
        for (head, observed) in RECORDED {
            let got = muzzle_offset(head);
            let error = got
                .iter()
                .zip(observed)
                .map(|(a, b)| (a - b) * (a - b))
                .sum::<f32>()
                .sqrt();

            assert!(
                error < 0.045,
                "head {head}: {got:?} vs {observed:?} ({error})"
            );
        }
    }

    /// Looking further down lowers the muzzle (head pitch is positive downwards).
    #[test]
    fn a_downward_look_lowers_the_muzzle() {
        let level = muzzle_offset(0.0);
        let down = muzzle_offset(0.8);
        let up = muzzle_offset(-0.8);

        assert!(
            down[2] < level[2] && level[2] < up[2],
            "{down:?} {level:?} {up:?}"
        );
    }

    /// T-086 (a): the equipped pose (`shotrifleroot` and `shotriflelook`) against the independent numpy forward kinematics
    /// (`work/t-086/cmp3.py`, `muz(head, key, "shotrifleroot", "shotriflelook")`), and its independence of the idle phase:
    /// `shotrifleroot` is the same at every key for the nodes of the chain.
    #[test]
    fn the_equipped_pose_matches_numpy_and_has_no_phase() {
        let reference: [(f32, [f32; 3]); 4] = [
            (0.0, [0.397_653, 1.215_161, 0.840_372]),
            (0.8, [0.404_989, 1.143_609, 0.394_415]),
            (-0.8, [0.384_353, 1.043_085, 1.499_634]),
            (0.3, [0.404_903, 1.208_159, 0.693_796]),
        ];

        assert_eq!(RIFLE_CHAIN.last().map(|node| node.name), Some("Mount0"));
        for (head, expected) in reference {
            let got = muzzle_offset_for(ActionPose::ShotRifle, head, 0.0);

            for (axis, (a, b)) in got.iter().zip(expected).enumerate() {
                assert!(
                    (a - b).abs() < 2e-4,
                    "head {head} axis {axis}: {got:?} vs {expected:?}"
                );
            }
        }
        let root = muzzle_offset_for(ActionPose::Root, 0.0, 93.0 / 150.0);
        let rifle = muzzle_offset_for(ActionPose::ShotRifle, 0.0, 0.0);

        assert!(rifle[2] - root[2] > 0.6, "{rifle:?} {root:?}");
    }
}
