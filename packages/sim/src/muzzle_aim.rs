//! The shot captured by `WeaponImage::onStartFire` and read by `GuiTrajectoryHud`.
//! Both call the mounted player's getMuzzleVector (bin:0x4d5520).

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, ImageDef};
use botzin_game_schema::state::{ActionPlayback, BotState, MatchState, MuzzleSample};

use crate::flight::{
    ProjectileWorld, aim_vector, mounted_segment, mounted_segment_at, place_muzzle,
};
use crate::fmath::{add, add_scaled, dot, scale, sub};
use crate::world::WorldQuery;

/// The all-types cast includes the water surface (`WaterBlock::castRay`, bin:0x628aa0).
/// Its fluid mask is built from the same mission terrain as the movement query.
fn aim_hit(cast: &ProjectileWorld<'_>, from: Vec3, to: Vec3) -> Option<Vec3> {
    let delta = sub(to, from);
    let mut nearest = cast.cast_hit(from, to).map(|hit| hit.t);
    if let Some(map) = cast.content.maps.get(&cast.state.map_id) {
        for (index, block) in map.water.iter().enumerate() {
            let surface = crate::hazard::water_surface_z(block);
            let t = (surface - from[2]) / delta[2];
            if (0.0..=1.0).contains(&t) && nearest.is_none_or(|prev| t < prev) {
                let [x, y, _] = add_scaled(from, delta, t);
                if crate::hazard::point_submerged(
                    block,
                    cast.world.fluid_masks().get(index),
                    [x, y, surface],
                ) {
                    nearest = Some(t);
                }
            }
        }
    }
    nearest.map(|t| add_scaled(from, delta, t))
}

/// `ShapeBase::getCorrectedAim` (bin:0x4d4670). The caller disables the shooter's collision.
fn corrected(
    hit: impl FnOnce(Vec3, Vec3) -> Option<Vec3>,
    eye: Vec3,
    direction: Vec3,
    muzzle: Vec3,
) -> Option<Vec3> {
    let end = add(eye, scale(direction, 500.0));
    let mut target = hit(eye, end).unwrap_or(end);
    let delta = sub(target, eye);
    let squared = dot(delta, delta);
    if squared < 36.0 && f64::from(squared) > 0.04 {
        target = add(eye, scale(delta, 6.0 / squared.sqrt()));
    }
    let offset = sub(target, muzzle);
    let squared = dot(offset, offset);
    (f64::from(squared) > 0.04).then(|| scale(offset, 1.0 / squared.sqrt()))
}

/// bin:0x4d554a..0x4d559e selects the image's first-person correction.
/// The controlling Move set `cameraPos` earlier in this tick (bin:0x4cd906..0x4cd91e).
pub(crate) fn sample(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    shooter: &BotState,
    image: &ImageDef,
    playback: &ActionPlayback,
) -> MuzzleSample {
    let cast = ProjectileWorld {
        world,
        state,
        content,
        owner: Some(shooter.id),
        hit: std::cell::Cell::new(None),
        wall_hit: std::cell::Cell::new(false),
    };
    let rig = content.player_rig(&shooter.def_id);
    let [mount, muzzle] = mounted_segment(rig, shooter, image, playback);
    // None of the shipped images has a retractionPoint node (bin:0x4d20bf..0x4d20ec).
    let hit = |from, to| aim_hit(&cast, from, to);
    let point = hit(mount, muzzle).unwrap_or(muzzle);
    let mut vector = aim_vector(shooter.yaw, shooter.pitch);
    if shooter.first_person && image.correct_muzzle_vector {
        let offset = crate::muzzle_rig::eye_offset(
            rig,
            &shooter.def_id,
            shooter.action.pose,
            -shooter.pitch,
            f64::from(playback.position),
        );
        let eye = place_muzzle(shooter.position, shooter.yaw, offset);
        let [relative_yaw, elevation] = shooter.eye_angles.unwrap_or([0.0, shooter.pitch]);
        let sight = aim_vector(shooter.yaw + relative_yaw, elevation);
        vector = corrected(hit, eye, sight, point).unwrap_or(vector);
    }
    MuzzleSample { point, vector }
}

/// [`sample`] for the shooter turned to `yaw` and aimed at `pitch` (a hypothetical shot, ADR 0061): the same
/// retraction cast, with the plain muzzle vector (no first-person correction).
#[expect(
    clippy::too_many_arguments,
    reason = "the sample's inputs plus the hypothetical aim"
)]
pub(crate) fn sample_aimed(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    shooter: &BotState,
    image: &ImageDef,
    playback: &ActionPlayback,
    yaw: f32,
    pitch: f32,
) -> MuzzleSample {
    let cast = ProjectileWorld {
        world,
        state,
        content,
        owner: Some(shooter.id),
        hit: std::cell::Cell::new(None),
        wall_hit: std::cell::Cell::new(false),
    };
    let rig = content.player_rig(&shooter.def_id);
    let [mount, muzzle] = mounted_segment_at(rig, shooter, yaw, pitch, image, playback);
    let point = aim_hit(&cast, mount, muzzle).unwrap_or(muzzle);

    MuzzleSample {
        point,
        vector: aim_vector(yaw, pitch),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::FlatWorld;

    /// bin:0x4d47ec..0x4d48df. Near hits are projected six units from the eye.
    #[test]
    fn pulls_close_hits_out_along_the_eye_ray_and_rejects_degenerate_offsets() {
        let floor = FlatWorld::new(
            botzin_game_schema::content::MissionArea {
                area: [-1000., -1000., 2000., 2000.],
                hard_ceiling: 2000.,
                bottom: -1000.,
                flight_ceiling: 1000.,
                flight_ceiling_range: 100.,
            },
            0.,
        );
        let eye = [0., 0., 2.];
        let hit = |from, to| floor.cast_segment(from, to);
        assert_eq!(
            corrected(hit, eye, [0., 0., -1.], [3., 0., 0.]),
            Some([-0.6, 0., -0.8])
        );
        assert_eq!(corrected(hit, eye, [0., 0., -1.], [0., 0., -4.]), None);
        assert_eq!(
            corrected(hit, eye, [0., 1., 0.], [0., 499., 2.]),
            Some([0., 1., 0.])
        );
    }
}
