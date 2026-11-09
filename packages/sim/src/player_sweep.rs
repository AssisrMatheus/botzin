//! `Player::updatePos` (`bin:0x4adc80`) and `Player::step` (`bin:0x4aa1c0`, T-049): the swept-box move with up to
//! five collision retries, stepping up ledges, sliding along what was hit, and the hard landings.
//!
//! See [`crate::player_move`] for the evidence, the constants and what is not modelled.

use botzin_game_schema::common::Vec3;

use crate::collide::{Collision, CollisionScratch, Extruded, box_planes, store};
use crate::fmath::{add, add_scaled, dot, length, scale, sub};
use crate::player_move::{
    Body, FACE_DISTANCE, Impact, MOVE_RETRY_COUNT, Params, SCALE_Z, VERTICAL_STEP_DOT, scaled_box,
};
use crate::world::WorldQuery;

/// `Player::step` (`bin:0x4aa1c0`): climb a ledge no higher than the step height that is left, using the
/// `StaticObjectType` polygons only. Returns whether the bot stepped.
fn step_up(
    world: &dyn WorldQuery,
    params: &Params,
    velocity: Vec3,
    time: f32,
    position: &mut Vec3,
    max_step: &mut f32,
    scratch: &mut CollisionScratch,
) -> bool {
    let (box_min, box_max) = scaled_box(params.armor.bounding_box);
    let offset = scale(velocity, time);
    let moved = add(offset, *position);
    let min = add(box_min, moved);
    let mut max = add(box_max, moved);

    max[2] += store(
        f64::from(params.armor.max_step_height) * f64::from(SCALE_Z) + f64::from(FACE_DISTANCE),
    );
    let planes = box_planes(min, max);
    let mut step_height = position[2] - FACE_DISTANCE;
    if world
        .visit_collision_faces(min, max, &mut |face| {
            if face.is_static && scratch.clip_face(face, &planes) {
                for corner in scratch.points() {
                    step_height = step_height.max(corner[2] + FACE_DISTANCE);
                }
            }
        })
        .is_none()
    {
        return false;
    }
    let step = step_height - position[2];

    if step_height > position[2] && step < *max_step {
        position[2] = step_height;
        *max_step -= step;
        return true;
    }
    false
}

/// `S32(mFloor(value))` for a small non-negative tick count.
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is a recovery tick count between 0 and the recover delay"
)]
fn floor_ticks(value: f64) -> u32 {
    value.floor().max(0.0) as u32
}

/// The landing the sweep's chosen collision makes, if it is hard enough: `bd = -velocity . normal` above
/// `minImpactSpeed` (`bin:0x4adc80`, stock `player.cc:2604`), and the recovery ticks, scaled down for a soft
/// impact.
fn landing(params: &Params, speed_into: f32, normal: Vec3) -> Option<Impact> {
    let minimum = params.armor.min_impact_speed;

    if speed_into <= minimum {
        return None;
    }
    let value = speed_into - minimum;
    let range = store(f64::from(minimum) * 0.9);
    let recover_ticks = if value < range {
        1 + floor_ticks(f64::from(params.armor.recover_delay) * f64::from(value) / f64::from(range))
    } else {
        params.armor.recover_delay
    };

    Some(Impact {
        vec_len: length(scale(normal, speed_into)),
        recover_ticks,
    })
}

/// Re-orients the velocity along the crease of two surfaces hit one after the other (`bin:0x4adc80`, stock
/// `player.cc:2640`).
fn along_crease(velocity: Vec3, normal: Vec3, first: Vec3, change: Vec3) -> Vec3 {
    if dot(first, change) >= 0.0 || dot(normal, first) >= 0.0 {
        return velocity;
    }
    let crease = [
        normal[1] * first[2] - normal[2] * first[1],
        normal[2] * first[0] - normal[0] * first[2],
        normal[0] * first[1] - normal[1] * first[0],
    ];
    let mut crease_len = length(crease);

    if crease_len == 0.0 {
        return velocity;
    }
    if dot(crease, velocity) < 0.0 {
        crease_len = -crease_len;
    }

    scale(
        crease,
        store(f64::from(length(velocity)) / f64::from(crease_len)),
    )
}

/// The surface most parallel to the face that was hit (the largest `faceDot`, the first of equals).
fn best_collision(collisions: &[Collision]) -> Option<Collision> {
    let mut best = *collisions.first()?;

    for collision in collisions.iter().skip(1) {
        if collision.face_dot > best.face_dot {
            best = *collision;
        }
    }
    Some(best)
}

/// The box corners of the player standing at `position`.
fn box_at(params: &Params, position: Vec3) -> (Vec3, Vec3) {
    let (box_min, box_max) = scaled_box(params.armor.bounding_box);

    (add(position, box_min), add(position, box_max))
}

/// `Player::updatePos` (`bin:0x4adc80`): move along the velocity for `time`, sweeping the box against the world,
/// stepping up ledges, sliding along what it hits and recording hard landings. `None` when the world has no
/// collision model.
#[expect(
    clippy::too_many_lines,
    reason = "keeps the original collision loop together"
)]
pub(crate) fn update_pos(
    world: &dyn WorldQuery,
    params: &Params,
    body: &mut Body,
    time: f32,
    scratch: &mut CollisionScratch,
) -> Option<[Option<Impact>; 5]> {
    let (box_min, box_max) = scaled_box(params.armor.bounding_box);
    let initial = body.position;
    let mut start = body.position;
    let mut time = time;
    let mut max_step = params.armor.max_step_height;
    let mut first_normal = [0.0_f32; 3];
    let mut impacts = [None; 5];
    let mut count = 0;

    while count < MOVE_RETRY_COUNT {
        if length(body.velocity) == 0.0 {
            break;
        }
        let end = add_scaled(start, body.velocity, time);
        let distance = sub(end, start);

        // Early out when nothing is at the end position (the move is shorter than the box on every axis).
        if distance[0].abs() < box_max[0] - box_min[0]
            && distance[1].abs() < box_max[1] - box_min[1]
            && distance[2].abs() < box_max[2] - box_min[2]
        {
            let (low, high) = box_at(params, end);
            let mut inside = false;
            let planes = box_planes(low, high);
            world.visit_collision_faces(low, high, &mut |face| {
                if !inside && scratch.clip_face(face, &planes) {
                    inside = true;
                }
            })?;
            if !inside {
                start = end;
                break;
            }
        }
        // The swept box.
        let (low, high) = box_at(params, start);
        let moved = scale(body.velocity, time);
        let query_min = [
            low[0].min(low[0] + moved[0] - 0.1),
            low[1].min(low[1] + moved[1] - 0.1),
            low[2].min(low[2] + moved[2] - 0.1),
        ];
        let query_max = [
            high[0].max(high[0] + moved[0] + 0.1),
            high[1].max(high[1] + moved[1] + 0.1),
            high[2].max(high[2] + moved[2] + 0.1),
        ];
        let mut sweep = Extruded::new(low, high, distance, body.velocity, scratch);
        let visited =
            world.visit_collision_faces(query_min, query_max, &mut |face| sweep.add(face, scratch));
        if visited.is_none() {
            sweep.finish(scratch);
            return None;
        }
        if sweep.list.collisions.is_empty() || sweep.list.t >= 1.0 {
            sweep.finish(scratch);
            start = end;
            break;
        }
        body.action_playback.falling = false;
        body.action_playback.jumping = false;
        let velocity_length = length(body.velocity);
        let delta = store(f64::from(time) * f64::from(sweep.list.t.min(1.0)));
        start = add_scaled(start, body.velocity, delta);
        time = store(f64::from(time) - f64::from(delta));
        if velocity_length > 0.0 {
            start = add_scaled(
                start,
                body.velocity,
                -(FACE_DISTANCE / velocity_length).min(delta),
            );
        }
        let can_step = sweep.list.max_height
            < store(
                f64::from(params.armor.max_step_height) * f64::from(SCALE_Z) + f64::from(start[2]),
            )
            && sweep
                .list
                .collisions
                .iter()
                .any(|collision| collision.normal[2].abs() < VERTICAL_STEP_DOT);
        let hit = best_collision(&sweep.list.collisions);
        sweep.finish(scratch);
        if can_step
            && step_up(
                world,
                params,
                body.velocity,
                time,
                &mut start,
                &mut max_step,
                scratch,
            )
        {
            count += 1;
            continue;
        }
        let hit = hit?;
        let speed_into = store(-(f64::from(dot(body.velocity, hit.normal))));

        if let Some(slot) = usize::try_from(count)
            .ok()
            .and_then(|index| impacts.get_mut(index))
        {
            *slot = landing(params, speed_into, hit.normal);
        }
        // Subtract out the velocity into the surface.
        let push = store(f64::from(speed_into) + f64::from(FACE_DISTANCE));

        body.velocity = add_scaled(body.velocity, hit.normal, push);
        if count == 0 {
            first_normal = hit.normal;
        } else if count == 1 {
            body.velocity = along_crease(
                body.velocity,
                hit.normal,
                first_normal,
                scale(hit.normal, push),
            );
        }
        count += 1;
    }
    if count == MOVE_RETRY_COUNT {
        // Failed to move.
        start = initial;
        body.velocity = [0.0; 3];
    }
    body.position = start;
    Some(impacts)
}
