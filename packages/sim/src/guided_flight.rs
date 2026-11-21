//! `GuidedProjectile::processTick` (bin:0x48f330, vtable 0x723f9c + 0xdc).

use botzin_game_schema::state::ProjectileState;

use crate::{dmath, fmath, input_legality};

/// Rotates the commanded velocity in its local basis, then closes one tenth of the velocity error.
/// The constructor copies launch velocity at bin:0x48eb2e; the steering branch is bin:0x48f440–0x48f619.
pub(crate) fn steer(projectile: &mut ProjectileState, yaw: f32, pitch: f32) {
    let target = projectile
        .guided_velocity
        .get_or_insert(projectile.velocity);
    let speed = fmath::length(*target);
    if speed == 0.0 {
        return;
    }
    let forward = fmath::scale(*target, 1.0 / speed);
    let [x, y, z] = forward;
    // createOrientFromDir (bin:0x5a4820) crosses forward with world up and handles the vertical pole.
    let right_length = fmath::length([y, -x, 0.0]);
    let right = if right_length == 0.0 {
        [0.0, -1.0, 0.0]
    } else if right_length > 0.0001 {
        fmath::scale([y, -x, 0.0], 1.0 / right_length)
    } else {
        [y, -x, 0.0]
    };
    let up = [right[1] * z, -right[0] * z, right[0] * y - right[1] * x];
    let (sin_yaw, cos_yaw) = dmath::sin_cosf(input_legality::angle(yaw));
    let (sin_pitch, cos_pitch) = dmath::sin_cosf(input_legality::angle(pitch));
    let local = [sin_yaw * cos_pitch, cos_yaw * cos_pitch, sin_pitch];
    *target = [
        fmath::dot([right[0], x, up[0]], local) * speed,
        fmath::dot([right[1], y, up[1]], local) * speed,
        fmath::dot([right[2], z, up[2]], local) * speed,
    ];
    let error = fmath::sub(*target, projectile.velocity);
    if fmath::length(error) > 0.001 {
        projectile.velocity = fmath::add(projectile.velocity, fmath::scale(error, 0.1));
    }
}
