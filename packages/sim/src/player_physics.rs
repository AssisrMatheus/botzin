//! `Player::updateMove` (`bin:0x4ac670`, T-049): the look update, gravity, the run acceleration on a run
//! surface, the jump, the speed caps, the water's buoyancy and drag (T-198), and `Player::findContact`
//! (`bin:0x4aa7c0`).
//!
//! See [`crate::player_move`] for the evidence, the constants and what is not modelled.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ArmorDef;

use crate::collide::{CollisionScratch, box_planes, store};
use crate::fmath::{add_scaled, clamp, dot, length, scale};
use crate::hazard::Container;
use crate::player_move::{
    Body, GRAVITY, JUMP_SKIP_CONTACTS_MAX, Move, Params, SCALE_Z, TICK_SEC, TRACTION_DISTANCE,
    scaled_box,
};
use crate::world::WorldQuery;

/// `M_PI` as the `f32` the comparison reads (`bin:0x71fae8`).
const PI: f32 = core::f32::consts::PI;
/// `M_2PI` as the `f32` the subtraction reads (`bin:0x71faf8`).
const TWO_PI: f32 = core::f32::consts::TAU;
/// The coverage from which the underwater speeds apply (`mWaterCoverage >= 0.9`, the double at `bin:0x7278d8`).
const UNDERWATER_COVERAGE: f64 = 0.9;
/// `POINT_EPSILON` of `Point3F::isZero` (the double at `bin:0x71c7c0`).
const POINT_EPSILON: f64 = 0.0001;

/// What `findContact` found under the bot's feet.
#[derive(Clone, Copy, Debug)]
struct Contact {
    /// The flattest polygon is a run surface.
    run: bool,
    /// The flattest polygon is a jump surface.
    jump: bool,
    /// Its normal.
    normal: Vec3,
}

/// `Player::findContact` (`bin:0x4aa7c0`): the polygons that reach into the traction box under the feet (the
/// box's bottom face and `sTractionDistance` above and below it) and the flattest of them. `None` when the
/// world has no collision model.
fn find_contact(
    world: &dyn WorldQuery,
    params: &Params,
    position: Vec3,
    scratch: &mut CollisionScratch,
) -> Option<Contact> {
    let (box_min, box_max) = scaled_box(params.armor.bounding_box);
    let min = [
        position[0] + box_min[0],
        position[1] + box_min[1],
        position[2] + box_min[2] - TRACTION_DISTANCE,
    ];
    let max = [
        position[0] + box_max[0],
        position[1] + box_max[1],
        position[2] + box_min[2] + TRACTION_DISTANCE,
    ];
    let planes = box_planes(min, max);
    let mut best: Option<(f32, Vec3)> = None;
    let mut any = false;
    world.visit_collision_faces(min, max, &mut |face| {
        if !scratch.clip_face(face, &planes) {
            return;
        }
        any = true;
        if face.normal[2] > best.map_or(-1.0, |(z, _)| z) {
            best = Some((face.normal[2], face.normal));
        }
    })?;
    let normal = if any {
        best.map_or([0.0; 3], |(_, normal)| normal)
    } else {
        [0.0; 3]
    };
    Some(Contact {
        run: any && normal[2] > params.run_cos,
        jump: any && normal[2] > params.jump_cos,
        normal,
    })
}

/// The look part of `updateMove` for an enabled bot: pitch clamped to the look limits, heading wrapped into
/// `0..=2 pi` (`bin:0x4ac670`, stock `player.cc:1392`).
///
/// T-152 sign convention: the original adds the `Move`'s yaw to `mRot.z` and its pitch to the aim pitch (`+0x834`), and
/// a positive `mRot.z` is a right turn, a positive aim pitch looks down (`research/camera.md`, "Mouse yaw and pitch";
/// stock `player.cc:1413`, `m_matF_set_euler` `bin:0x5a6520`). The sim stores the heading counter-clockwise and the
/// elevation up-positive (`flight::aim_vector`), the negatives of those, so the input is subtracted here: this is the one
/// place the `Move`'s signs meet the stored ones.
fn look(params: &Params, body: &mut Body, input: Move) {
    let wrap = |angle: f32| if PI < angle { angle - TWO_PI } else { angle };

    let [yaw, elevation] = body.eye_angles.unwrap_or([0.0, body.pitch]);
    if input.free_look {
        // DefaultShape.maxFreelookAngle = 3 (base/server/player.cs:596); all playable bots inherit it.
        body.eye_angles = Some([
            clamp(yaw - wrap(input.yaw), -3.0, 3.0),
            clamp(
                elevation - wrap(input.pitch),
                params.armor.min_look_angle,
                params.armor.max_look_angle,
            ),
        ]);
        return;
    }
    body.pitch = clamp(
        body.pitch - wrap(input.pitch),
        params.armor.min_look_angle,
        params.armor.max_look_angle,
    );
    let next_yaw = yaw * 0.5;
    let next_elevation = store(f64::midpoint(f64::from(body.pitch), f64::from(elevation)));
    body.eye_angles = (next_yaw != 0.0 || next_elevation.to_bits() != body.pitch.to_bits())
        .then_some([next_yaw, next_elevation]);
    body.yaw -= wrap(input.yaw);
    while body.yaw < 0.0 {
        body.yaw += TWO_PI;
    }
    while TWO_PI < body.yaw {
        body.yaw -= TWO_PI;
    }
}

/// `maxSpeed * axis * speedMod`, one extended expression stored as `f32` (`bin:0x4acb0e`).
fn axis_speed(max_speed: f32, axis: f32, speed_mod: f32) -> f32 {
    store(f64::from(max_speed) * f64::from(axis) * f64::from(speed_mod))
}

/// The requested move direction and speed: forward and strafe axes rotated by the heading, and the larger of
/// the two axis speeds (`bin:0x4ac670`, stock `player.cc:1452`). From a water coverage of 0.9 (`+0x69c` compared with
/// the double at `bin:0x7278d8`) the underwater speeds replace the dry ones (`bin:0x4acadc..0x4acc0c`: forward
/// `+0x33c`, backward `+0x340`, side `+0x344` against `+0x330`, `+0x334`, `+0x338`).
fn desired_move(body: &Body, params: &Params, input: Move) -> (Vec3, f32) {
    if body.recovering || !body.enabled {
        return ([0.0; 3], 0.0);
    }
    let armor = &params.armor;
    let (sin, cos) = crate::dmath::sin_cos(f64::from(body.yaw));
    let (right, forward) = ([store(cos), store(sin)], [store(-sin), store(cos)]);
    let vector = [
        store(
            f64::from(forward[0]) * f64::from(input.y) + f64::from(right[0]) * f64::from(input.x),
        ),
        store(
            f64::from(forward[1]) * f64::from(input.y) + f64::from(right[1]) * f64::from(input.x),
        ),
        0.0,
    ];
    let under = f64::from(params.container.coverage) >= UNDERWATER_COVERAGE;
    let (forward_speed, backward_speed, side_speed) = if under {
        (
            armor.max_underwater_forward_speed,
            armor.max_underwater_backward_speed,
            armor.max_underwater_side_speed,
        )
    } else {
        (
            armor.max_forward_speed,
            armor.max_backward_speed,
            armor.max_side_speed,
        )
    };
    let along = if input.y > 0.0 {
        axis_speed(forward_speed, input.y, params.speed_mod)
    } else {
        axis_speed(backward_speed, input.y.abs(), params.speed_mod)
    };
    let side = axis_speed(side_speed, input.x.abs(), params.speed_mod);

    (vector, f32::max(along, side))
}

/// The acceleration on a run surface (`bin:0x4ac670`, stock `player.cc:1480`): gravity into the surface is
/// removed, the requested velocity is projected onto the surface, and the difference to the current velocity is
/// limited to `runForce / mass * TickSec`. `acc` is gravity on entry and the total on return.
fn run_acceleration(
    params: &Params,
    body: &Body,
    desired: (Vec3, f32),
    normal: Vec3,
    mut acc: Vec3,
) -> Vec3 {
    let (move_vec, move_speed) = desired;
    let into = store(-(f64::from(acc[2]) * f64::from(normal[2])));

    if 0.0 < into {
        let push = store(f64::from(into) + 0.002);
        let dv = scale(normal, push);

        acc = [dv[0] + 0.0, dv[1] + 0.0, acc[2] + dv[2]];
        if length(acc) < 0.0001_f32 {
            acc = [0.0; 3];
        }
    }
    let mut pv = move_vec;
    let mut pvl = length(pv);

    if pvl != 0.0 {
        let inverse = f64::from(1.0 / pvl);
        let across = [
            store(inverse * f64::from(pv[1])),
            store(-f64::from(pv[0]) * inverse),
            0.0,
        ];
        let cv = add_scaled(normal, across, -dot(across, normal));

        pv = add_scaled(pv, cv, -dot(pv, cv));
        pvl = length(pv);
        if pvl != 0.0 {
            pv = scale(pv, store(f64::from(move_speed) / f64::from(pvl)));
        }
    }
    let wanted = [
        store(f64::from(acc[0]) + f64::from(body.velocity[0])),
        store(f64::from(acc[1]) + f64::from(body.velocity[1])),
        store(f64::from(acc[2]) + f64::from(body.velocity[2])),
    ];
    let mut run_acc = [pv[0] - wanted[0], pv[1] - wanted[1], pv[2] - wanted[2]];
    let run_speed = length(run_acc);
    let mut max_acc = store(f64::from(params.armor.run_force / params.armor.mass) * TICK_SEC);

    if body.recovering {
        max_acc = store(f64::from(params.armor.recover_run_force_scale) * f64::from(max_acc));
    }
    if max_acc < run_speed {
        run_acc = scale(run_acc, store(f64::from(max_acc) / f64::from(run_speed)));
    }
    [
        acc[0] + run_acc[0],
        acc[1] + run_acc[1],
        acc[2] + run_acc[2],
    ]
}

/// The acceleration a jump adds (`bin:0x4ac670`, stock `player.cc:1523`): away from the jump surface, scaled
/// down as the upward speed approaches `maxJumpSpeed`, and forward along the move when facing out of the
/// surface. Sets the jump delay and the contact counter.
fn jump_acceleration(params: &Params, body: &mut Body, move_vec: Vec3, mut acc: Vec3) -> Vec3 {
    let (min_speed, max_speed) = (params.armor.min_jump_speed, params.armor.max_jump_speed);
    let z_speed = body.velocity[2];

    if z_speed > max_speed {
        return acc;
    }
    let z_scale = if z_speed <= min_speed {
        1.0
    } else {
        store(1.0 - f64::from(z_speed - min_speed) / f64::from(max_speed - min_speed))
    };
    let mut direction = move_vec;
    let len = length(direction);

    if 0.0 < len {
        direction = scale(direction, 1.0 / len);
    }
    let scale_z = store(f64::from(SCALE_Z) * 0.25 + 0.75);
    let facing = dot(direction, body.jump_surface_normal);
    let impulse = params.armor.jump_force / params.armor.mass;

    if facing > 0.0 {
        for axis in 0..2 {
            if let (Some(slot), Some(component)) = (acc.get_mut(axis), direction.get(axis)) {
                *slot = store(
                    f64::from(facing) * f64::from(impulse) * f64::from(*component)
                        + f64::from(*slot),
                );
            }
        }
    }
    acc[2] = store(
        f64::from(body.jump_surface_normal[2])
            * f64::from(scale_z)
            * f64::from(impulse)
            * f64::from(z_scale)
            + f64::from(acc[2]),
    );
    body.jump_delay = params.armor.jump_delay;
    body.jump_surface_last_contact = JUMP_SKIP_CONTACTS_MAX;
    acc
}

/// `Point3F::isZero` (`bin:0x42a9f0`, stock `mPoint.h:1199`): every component's square at most `POINT_EPSILON` (the
/// double `0.0001` at `bin:0x71c7c0`).
fn is_zero(vector: Vec3) -> bool {
    vector
        .iter()
        .all(|component| f64::from(*component) * f64::from(*component) <= POINT_EPSILON)
}

/// The container's buoyancy (`bin:0x4ad522..0x4ad57c`, stock `player.cc:1639`): when `mBuoyancy` is not 0, `mVelocity.z
/// -= mBuoyancy * mGravity * mGravityMod * TickSec` (one x87 expression, one `f32` store), except for a buoyancy of at
/// most 1 on a run surface with a zero velocity ("applying buoyancy when standing still causes jitters").
fn buoyancy(container: &Container, run_surface: bool, body: &mut Body) {
    let lift = container.buoyancy;
    // `fld1; fcomp` (`bin:0x4ad531`): only `1 < mBuoyancy` skips the standing test.
    let heavy = 1.0 < lift;

    if lift == 0.0 || (!heavy && is_zero(body.velocity) && run_surface) {
        return;
    }
    body.velocity[2] = store(
        f64::from(body.velocity[2])
            - f64::from(lift) * f64::from(GRAVITY) * f64::from(container.gravity_mod) * TICK_SEC,
    );
}

/// The speed caps, the buoyancy and the drag after the velocity step (`bin:0x4ac670`, stock `player.cc:1609`):
/// horizontal and upward resistance above their thresholds, the container's buoyancy, then `mVelocity -= mVelocity *
/// mDrag * TickSec` with the container's drag (`+0x68c`, `bin:0x4ad589`).
fn resist(armor: &ArmorDef, container: &Container, run_surface: bool, body: &mut Body) {
    let horizontal = store(
        (f64::from(body.velocity[0]) * f64::from(body.velocity[0])
            + f64::from(body.velocity[1]) * f64::from(body.velocity[1]))
        .sqrt(),
    );

    if armor.horiz_resist_speed < horizontal {
        let cap = horizontal.min(armor.horiz_max_speed);
        let capped = store(
            f64::from(cap)
                - f64::from(cap - armor.horiz_resist_speed)
                    * f64::from(armor.horiz_resist_factor)
                    * TICK_SEC,
        );
        let factor = store(f64::from(capped) / f64::from(horizontal));

        body.velocity[0] = store(f64::from(factor) * f64::from(body.velocity[0]));
        body.velocity[1] = store(f64::from(factor) * f64::from(body.velocity[1]));
    }
    if armor.up_resist_speed < body.velocity[2] {
        if armor.up_max_speed < body.velocity[2] {
            body.velocity[2] = armor.up_max_speed;
        }
        body.velocity[2] = store(
            f64::from(body.velocity[2])
                - f64::from(armor.up_resist_factor)
                    * TICK_SEC
                    * f64::from(body.velocity[2] - armor.up_resist_speed),
        );
    }
    buoyancy(container, run_surface, body);
    for component in &mut body.velocity {
        let product = store(f64::from(container.drag) * f64::from(*component));
        let step = store(f64::from(product) * TICK_SEC);

        *component = store(f64::from(*component) - f64::from(step));
    }
}

/// `Player::updateMove` (`bin:0x4ac670`). Returns `None` when the world has no collision model.
pub(crate) fn update_move(
    world: &dyn WorldQuery,
    params: &Params,
    body: &mut Body,
    input: Move,
    scratch: &mut CollisionScratch,
) -> Option<()> {
    if body.enabled {
        look(params, body, input);
    }
    let desired = desired_move(body, params, input);
    // `bin:0x4acc61..0x4acc7b`: `mGravity * mGravityMod * TickSec`.
    let gravity = [
        0.0,
        0.0,
        store(f64::from(GRAVITY) * f64::from(params.container.gravity_mod) * TICK_SEC),
    ];
    let contact = find_contact(world, params, body.position, scratch)?;

    // `findContact` enters a kill volume the box is in; `Armor::Damage` disables the bot on the spot, so the jump
    // test below no longer finds it enabled (`Player::canJump`; the damage itself is applied by the caller).
    if params.kill_on_contact {
        body.enabled = false;
    }

    if contact.jump {
        body.jump_surface_normal = contact.normal;
    }
    let mut acc = gravity;

    if contact.run {
        body.action_playback.contact_ticks = 0;
        if matches!(body.action_playback.action, 6 | 7) {
            body.action_playback.action = 511;
        }
        acc = run_acceleration(params, body, desired, contact.normal, gravity);
    } else {
        body.action_playback.contact_ticks = body.action_playback.contact_ticks.saturating_add(1);
    }
    let can_jump = !body.recovering
        && body.enabled
        && body.jump_delay == 0
        && body.jump_surface_last_contact < JUMP_SKIP_CONTACTS_MAX;

    if input.jump && can_jump {
        let speed_squared: f32 = body.velocity.iter().map(|v| v * v).sum();
        let selected = if speed_squared < 0.25 { 7 } else { 6 };
        let _ = crate::action::set_action(
            &mut body.action,
            &mut body.action_playback,
            selected,
            true,
            true,
            false,
            false,
        );
        body.action_playback.jumping = true;
        // The jump launch calls the start-moving callback itself after `setActionThread` (`bin:0x4ad348`).
        crate::action::start_moving(&mut body.action_playback);
        acc = jump_acceleration(params, body, desired.0, acc);
    } else if contact.jump {
        body.jump_delay = body.jump_delay.saturating_sub(1);
        body.jump_surface_last_contact = 0;
    } else {
        body.jump_surface_last_contact = body.jump_surface_last_contact.saturating_add(1);
    }
    // `bin:0x4ad391..0x4ad3fb`: `acc += (mAppliedForce / mMass) * TickSec` when a `PhysicalZone` applies a force.
    if params
        .container
        .applied_force
        .iter()
        .any(|force| *force != 0.0)
    {
        for (change, force) in acc.iter_mut().zip(params.container.applied_force) {
            let delta = store(f64::from(force) / f64::from(params.armor.mass) * TICK_SEC);
            *change = store(f64::from(*change) + f64::from(delta));
        }
    }
    for (component, change) in body.velocity.iter_mut().zip(acc) {
        *component = store(f64::from(*component) + f64::from(change));
    }
    resist(&params.armor, &params.container, contact.run, body);
    body.action_playback.falling = !contact.run && body.velocity[2] <= -8.0;
    Some(())
}
