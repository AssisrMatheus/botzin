//! T-071: the hit normal of `WorldQuery::cast_hit` and the armed-impact placement `hit + 0.1 * normal`
//! (`bin:0x4b5fbf..0x4b5feb`). The committed half over synthetic worlds; `tests/impact_golden.rs` replays the
//! eight recorded impacts.

use botzin_dts_collision::fixture::BoxShape;
use botzin_game_schema::content::{ContentPack, TsStatic};

use super::harness::content;
use crate::statics_world::{ShapeLibrary, StaticsWorld};
use crate::world::{FlatWorld, MissionAreaWorld, WorldHit, WorldQuery};

/// Placed key of the synthetic shape.
const KEY: &str = "scene/beam.dts";

/// `a` and `b` agree within `1e-3` (the hit points are interpolated in `f32` over 1000-unit segments).
fn near(a: f32, b: f32) -> bool {
    (a - b).abs() < 1e-3
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The dispatched point is `point + normal * 0.1` per axis, rounded to `f32` after the product and again after the
/// sum (`bin:0x4b5fc3..0x4b5feb`); a hit on a vertical wall moves the point sideways, not up.
fn impact_point_moves_along_the_normal() {
    let hit = WorldHit {
        t: 0.5,
        point: [10.0, -20.0, 30.0],
        normal: [0.0, 0.6, 0.8],
    };
    let moved = hit.impact_point();

    assert!(near(moved[0], 10.0) && near(moved[1], -19.94) && near(moved[2], 30.08));
    // The constant is not the nearest double to 0.1 (`0x3fb999999999a000`): its product with 1 keeps that value
    // in an `f32` all the same, so the offset of a unit normal is the `f32` nearest 0.1.
    let up = WorldHit {
        t: 0.0,
        point: [0.0; 3],
        normal: [0.0, 0.0, 1.0],
    };

    assert_eq!(up.impact_point(), [0.0, 0.0, 0.1_f32]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The plane world answers with `+z` and the crossing fraction; the area-only world never hits; the default
/// `cast_segment` is the hit's point.
fn flat_and_area_worlds_report_a_normal() {
    let pack = content();
    let area = pack.maps["world_1"].mission_area;
    let flat = FlatWorld::new(area, 5.0);
    let hit = flat.cast_hit([1.0, 2.0, 25.0], [1.0, 2.0, -15.0]).unwrap();

    assert_eq!(hit.normal, [0.0, 0.0, 1.0]);
    assert!(near(hit.t, 0.5) && near(hit.point[2], 5.0));
    assert_eq!(
        flat.cast_segment([1.0, 2.0, 25.0], [1.0, 2.0, -15.0]),
        Some(hit.point)
    );
    assert!(
        MissionAreaWorld::new(area)
            .cast_hit([0.0; 3], [0.0, 0.0, -5.0])
            .is_none()
    );
}

/// A world with one `beam` static on a flat terrain: 200 wide in x, 1000 long in y, its top at `z = 60`, turned
/// `degrees` about `z`.
fn beam_world(degrees: f32) -> StaticsWorld {
    let mut pack: ContentPack = content();
    let map = pack.maps.get_mut("world_1").unwrap();

    map.statics = vec![TsStatic {
        name: Some("beam".to_owned()),
        shape: KEY.to_owned(),
        position: [0.0, 0.0, 60.0],
        rotation: [0.0, 0.0, 1.0, degrees],
        scale: [1.0; 3],
    }];
    let beam = BoxShape::new([-100.0, -500.0, -10.0], [100.0, 500.0, 0.0]);
    let library = ShapeLibrary::parse([(KEY, beam.bytes().as_slice())]).unwrap();
    let map = &pack.maps["world_1"];

    StaticsWorld::from_content(super::statics::terrain(map), map, &library).unwrap()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A static's hit carries its hull plane: the top is `+z`, and a segment from above lands `0.1` over it. The
/// terrain below keeps its own normal (`+z`) where no static is in the way.
fn a_static_reports_its_hull_normal() {
    let world = beam_world(0.0);
    let top = world
        .cast_hit([10.0, 20.0, 100.0], [10.0, 20.0, -10.0])
        .unwrap();

    assert!(near(top.point[2], 60.0));
    assert!(near(top.normal[2], 1.0) && near(top.normal[0], 0.0));
    assert!(near(top.impact_point()[2], 60.1));
    let side = world
        .cast_hit([-300.0, 0.0, 55.0], [300.0, 0.0, 55.0])
        .unwrap();

    assert!(near(side.point[0], -100.0), "{side:?}");
    assert!(near(side.normal[0], -1.0), "{side:?}");
    let ground = world
        .cast_hit([700.0, 0.0, 20.0], [700.0, 0.0, -20.0])
        .unwrap();

    assert!(near(ground.normal[2], 1.0) && ground.point[2].abs() < 1e-3);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A turned static reports the normal in its own shape space: neither `TSStatic::castRay` (`bin:0x4e19d0`) nor
/// `Container::castRay` (`bin:0x5fbff0`) rotates it. The beam turned 90 degrees has its long side along world
/// `x`; a segment along `x` hits its end face, whose shape-space normal is `+-y`, not the world's `-x`.
fn a_turned_static_keeps_its_object_space_normal() {
    let world = beam_world(90.0);
    let hit = world
        .cast_hit([-900.0, 0.0, 55.0], [900.0, 0.0, 55.0])
        .unwrap();

    assert!(near(hit.point[0].abs(), 500.0), "{hit:?}");
    assert!(
        near(hit.normal[0], 0.0) && near(hit.normal[1].abs(), 1.0),
        "{hit:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Player casts use the local box and report the reverse-ray normal, including a rotated player.
fn projectile_ray_meets_player_box_in_local_space() {
    let sim = super::harness::Sim::new(&[1, 2], [7, 9]);
    let mut player = sim.state.bots.first().unwrap().clone();
    player.position = [0.0; 3];
    player.yaw = 0.0;
    let size = [2.0, 1.0, 2.0];
    let hit = crate::player_cast::cast(&player, size, [0.0, -3.0, 1.0], [0.0, 3.0, 1.0]).unwrap();
    assert!(near(hit.point[1], -0.5));
    assert_eq!(hit.normal, [0.0, -1.0, 0.0]);
    assert!(crate::player_cast::cast(&player, size, [2.0, -3.0, 1.0], [2.0, 3.0, 1.0]).is_none());
    player.yaw = std::f32::consts::FRAC_PI_2;
    let rotated =
        crate::player_cast::cast(&player, size, [0.0, -3.0, 1.0], [0.0, 3.0, 1.0]).unwrap();
    assert!(near(rotated.point[1], -1.0));
}
