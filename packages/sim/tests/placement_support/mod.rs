//! Independent polygon clipping oracle for original map placement checks.

use botzin_game_schema::common::Vec3;
use botzin_sim::{damage_model::WorldBox, world::WorldQuery};

/// Intersects the authored faces with all six box half-spaces, retaining only static shapes when requested.
pub(super) fn blocked(world: &dyn WorldQuery, region: &WorldBox, statics_only: bool) -> bool {
    let mut hit = false;
    let faces = world.visit_collision_faces(region.min, region.max, &mut |face| {
        if hit || (statics_only && !face.is_static) {
            return;
        }
        let mut polygon = face.vertices.to_vec();
        let axes: [fn(Vec3) -> f32; 3] = [|v| v[0], |v| v[1], |v| v[2]];
        for axis in axes {
            for (boundary, sign) in [(axis(region.min), 1.0), (axis(region.max), -1.0)] {
                let Some(mut previous) = polygon.last().copied() else {
                    return;
                };
                let mut next = Vec::new();
                for current in polygon {
                    let inside = (axis(current) - boundary) * sign >= 0.0;
                    if inside != ((axis(previous) - boundary) * sign >= 0.0) {
                        let t = (boundary - axis(previous)) / (axis(current) - axis(previous));
                        let intersection = axes.map(|component| {
                            component(previous) + t * (component(current) - component(previous))
                        });
                        next.push(intersection);
                    }
                    if inside {
                        next.push(current);
                    }
                    previous = current;
                }
                polygon = next;
            }
        }
        hit = !polygon.is_empty();
    });
    assert!(
        faces.is_some(),
        "original mission provides collision geometry"
    );
    hit
}
