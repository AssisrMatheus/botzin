//! T-228: interior collision over a synthetic box (the committed half; `tests/interiors.rs` of the crate replays the
//! original DIF files). The box is the same data a DIF's detail level holds for one solid brush: six planes, a BSP
//! chain whose last back child is a solid leaf, one convex hull with a poly-list string for its top face and the 16 x 16
//! coordinate bins, so the cast, the placement, the normal transform, the hull query and the world query all run
//! without an original file. Every expected number is worked out by hand from the rule cited on the test.

use std::sync::Arc;

use botzin_dif::{BspNode, CoordBin};
use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::InteriorInstance;

use super::statics::{slab_content, terrain};
use crate::interior_world::{
    Hull, HullPolys, InteriorCollision, InteriorError, InteriorObject, transform_plane,
};
use crate::statics_world::{ShapeLibrary, StaticsError, StaticsWorld};
use crate::world::WorldQuery;

/// The empty BSP leaf (`isBSPLeafIndex`, not solid).
const EMPTY: u16 = 0x8000;
/// The solid BSP leaf (`isBSPLeafIndex` and `isBSPSolidLeaf`).
const SOLID: u16 = 0xc000;

/// A solid box `x, y` in `0..10`, `z` in `0..5`. `flipped_top` stores the top plane as `-z` with the flip bit set,
/// which means the same plane (`Interior::planeIsFlipped`).
fn brush(flipped_top: bool) -> InteriorCollision {
    let top: [f32; 4] = if flipped_top {
        [0.0, 0.0, -1.0, 5.0]
    } else {
        [0.0, 0.0, 1.0, -5.0]
    };
    let top_index: u16 = if flipped_top { 4 | 0x8000 } else { 4 };
    let planes = vec![
        [1.0, 0.0, 0.0, -10.0],
        [-1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, -10.0],
        [0.0, -1.0, 0.0, 0.0],
        top,
        [0.0, 0.0, -1.0, 0.0],
    ];
    let plane_indices = [0, 1, 2, 3, top_index, 5];
    let bsp_nodes = plane_indices
        .iter()
        .enumerate()
        .map(|(at, plane)| {
            let next = if at == 5 {
                SOLID
            } else {
                u16::try_from(at + 1).unwrap()
            };
            // A node's sides are those of the *stored* plane (`getPlane` clears the flip bit, the sign stays), so the
            // flipped top plane has the solid in front of it.
            let (front_index, back_index) = if *plane & 0x8000 == 0 {
                (EMPTY, next)
            } else {
                (next, EMPTY)
            };

            BspNode {
                plane_index: *plane,
                front_index,
                back_index,
            }
        })
        .collect();
    // `numPlanes 1, mask 1`, `numPoints 4, 4 masks`, `numSurfaces 1`, then `4 corners, mask 1, plane 0` and four
    // big-endian point slots (`Interior::processHullPolyLists`).
    let string = vec![1, 1, 0, 4, 1, 1, 1, 1, 1, 4, 1, 0, 0, 0, 0, 1, 0, 2, 0, 3];
    InteriorCollision {
        bounds: [[0.0, 0.0, 0.0], [10.0, 10.0, 5.0]],
        planes,
        points: vec![
            [0.0, 0.0, 5.0],
            [10.0, 0.0, 5.0],
            [10.0, 10.0, 5.0],
            [0.0, 10.0, 5.0],
        ],
        bsp_nodes,
        hulls: vec![Hull {
            bounds: [0.0, 10.0, 0.0, 10.0, 0.0, 5.0],
            poly_list_plane_start: 0,
            poly_list_point_start: 0,
            poly_list_string_start: 0,
        }],
        poly_list_planes: vec![top_index],
        poly_list_points: vec![0, 1, 2, 3],
        poly_list_strings: string,
        coord_bins: vec![
            CoordBin {
                bin_start: 0,
                bin_count: 1,
            };
            256
        ],
        coord_bin_indices: vec![0],
        decoded: HullPolys::default(),
    }
    .validated()
    .unwrap()
}

/// The brush placed at `position`, turned `degrees` about +Z, scaled by `scale`.
fn placed(position: Vec3, degrees: f32, scale: Vec3) -> InteriorObject {
    InteriorObject::new(
        Arc::new(brush(false)),
        position,
        [0.0, 0.0, 1.0, degrees],
        scale,
    )
    .unwrap()
}

/// `castRay_r` (`bin:0x580070`): a segment from above meets the top plane, the segment is split there (front to back)
/// and the hit is the plane crossing, with `t` from `Interior::castRay` (`bin:0x580730`): `(20 - 5) / 25 = 0.6`.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_cast_from_above_hits_the_top_face() {
    let hit = placed([0.0; 3], 0.0, [1.0; 3])
        .cast_ray([5.0, 5.0, 20.0], [5.0, 5.0, -5.0])
        .unwrap();

    assert!((hit.t - 0.6).abs() < 1e-6, "t {}", hit.t);
    assert!((hit.point[2] - 5.0).abs() < 1e-5, "z {}", hit.point[2]);
    assert_eq!(hit.normal, [0.0, 0.0, 1.0]);
}

/// The same segment reversed enters through the bottom face: `t = 5 / 25 = 0.2`, normal down. The plane normal is
/// negated when the end is in front of the plane (`castRay_r`, solid-leaf branch).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_cast_from_below_hits_the_bottom_face() {
    let hit = placed([0.0; 3], 0.0, [1.0; 3])
        .cast_ray([5.0, 5.0, -5.0], [5.0, 5.0, 20.0])
        .unwrap();

    assert!((hit.t - 0.2).abs() < 1e-6, "t {}", hit.t);
    assert!(hit.point[2].abs() < 1e-5);
    assert_eq!(hit.normal, [0.0, 0.0, -1.0]);
}

/// A segment beside the box misses it, and so does one that stops short: the container only calls the object when the
/// world box meets the segment (`Box3F::collideLine`, `bin:0x5fbff0`) and the BSP finds no solid leaf.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_cast_beside_or_short_of_the_box_misses() {
    let object = placed([0.0; 3], 0.0, [1.0; 3]);

    assert!(
        object
            .cast_ray([15.0, 5.0, 20.0], [15.0, 5.0, -5.0])
            .is_none()
    );
    assert!(object.cast_ray([5.0, 5.0, 20.0], [5.0, 5.0, 8.0]).is_none());
}

/// A segment that starts inside the solid has no plane yet (`planeIndex == 0xffff`): the point is the start, the
/// normal is `normalize(s - e)` and `t` is `0` (`dot(p - s, d) = 0`).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_cast_that_starts_inside_hits_at_its_start() {
    let hit = placed([0.0; 3], 0.0, [1.0; 3])
        .cast_ray([5.0, 5.0, 2.0], [5.0, 5.0, -5.0])
        .unwrap();

    assert!(hit.t.abs() < 1e-6, "t {}", hit.t);
    assert_eq!(hit.normal, [0.0, 0.0, 1.0]);
    assert_eq!(hit.point, [5.0, 5.0, 2.0]);
}

/// A plane stored negated with the flip bit set is the same plane (`planeIsFlipped`): the cast answers as before.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_flipped_plane_gives_the_same_answer() {
    let flipped = InteriorObject::new(
        Arc::new(brush(true)),
        [0.0; 3],
        [1.0, 0.0, 0.0, 0.0],
        [1.0; 3],
    )
    .unwrap();
    let hit = flipped
        .cast_ray([5.0, 5.0, 20.0], [5.0, 5.0, -5.0])
        .unwrap();

    assert!((hit.t - 0.6).abs() < 1e-6);
    assert_eq!(hit.normal, [0.0, 0.0, 1.0]);
}

/// Position, a half turn about Z and scale 2: object `(5, 5)` is world `(90, 190)` for position `(100, 200)` and the
/// top face is at `50 + 2 * 5 = 60`; the container divides the cast by the scale before the BSP sees it
/// (`bin:0x5fbff0`, `/ obj+0x11c`), so `t = (80 - 60) / 40 = 0.5`. The point is interpolated in world space.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn placement_rotates_translates_and_scales() {
    let object = placed([100.0, 200.0, 50.0], 180.0, [2.0; 3]);
    let hit = object
        .cast_ray([90.0, 190.0, 80.0], [90.0, 190.0, 40.0])
        .unwrap();

    assert!((hit.t - 0.5).abs() < 1e-5, "t {}", hit.t);
    assert!((hit.point[2] - 60.0).abs() < 1e-4, "z {}", hit.point[2]);
    assert!((hit.normal[2] - 1.0).abs() < 1e-6);
    // The box: object 0..10 times 2, turned half a turn about Z, moved to (100, 200, 50).
    let [low, high] = object.world_bounds();

    assert!(
        (low[0] - 80.0).abs() < 1e-3 && (high[0] - 100.0).abs() < 1e-3,
        "{low:?} {high:?}"
    );
    assert!((low[2] - 50.0).abs() < 1e-3 && (high[2] - 60.0).abs() < 1e-3);
    // `StaticsError::Placement`'s rule: a zero scale is refused.
    assert!(
        InteriorObject::new(
            Arc::new(brush(false)),
            [0.0; 3],
            [0.0, 0.0, 1.0, 0.0],
            [1.0, 0.0, 1.0]
        )
        .is_none()
    );
}

/// `mTransformPlane` (`bin:0x5a7810`, `m_matF_x_scale_x_planeF_C`): the normal is `R * (n / s)` normalised, so a
/// 45 degree plane under `s = (1, 1, 2)` leans `(1, 0, 0.5) / |(1, 0, 0.5)| = (0.894427, 0, 0.447214)`; the offset is
/// zero because the plane passes through the origin.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_plane_normal_divides_by_the_scale() {
    let identity = [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, 1.0, 0.0],
    ];
    let (normal, d) = transform_plane(
        &identity,
        [1.0, 1.0, 2.0],
        &[
            core::f32::consts::FRAC_1_SQRT_2,
            0.0,
            core::f32::consts::FRAC_1_SQRT_2,
            0.0,
        ],
    );

    assert!((normal[0] - 0.894_427_2).abs() < 1e-6, "{normal:?}");
    assert!(normal[1].abs() < 1e-7);
    assert!((normal[2] - 0.447_213_6).abs() < 1e-6);
    assert!(d.abs() < 1e-6);
    // The plane `z = 5` (n = +Z, d = -5) at scale 2 and a lift of 10: the point (0, 0, 5) goes to z = 20.
    let lift = [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, 1.0, 10.0],
    ];
    let (up, offset) = transform_plane(&lift, [2.0; 3], &[0.0, 0.0, 1.0, -5.0]);

    assert_eq!(up, [0.0, 0.0, 1.0]);
    assert!((offset + 20.0).abs() < 1e-5, "d {offset}");
}

/// `InteriorConvex::getPolyList` (stock `interiorCollision.cc:1529`): the hull's string decodes to its top quad, with
/// the plane the string names and the corners in the string's order.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_hull_string_decodes_to_its_polygons() {
    let polys = brush(false).hull_polys(0).unwrap();

    assert_eq!(polys.len(), 1);
    assert_eq!(polys[0].plane, [0.0, 0.0, 1.0, -5.0]);
    assert_eq!(
        polys[0].points,
        vec![
            [0.0, 0.0, 5.0],
            [10.0, 0.0, 5.0],
            [10.0, 10.0, 5.0],
            [0.0, 10.0, 5.0]
        ]
    );
    // The flipped copy emits the same plane: negated back.
    assert_eq!(
        brush(true).hull_polys(0).unwrap()[0].plane,
        [0.0, 0.0, 1.0, -5.0]
    );
    // A string that stops short is refused when the tables are built.
    let mut broken = brush(false);

    broken.poly_list_strings.truncate(12);
    assert_eq!(
        broken.validated().unwrap_err(),
        InteriorError::HullString(0)
    );
}

/// `InteriorInstance::buildConvex` (`bin:0x58ad70`): the query box is moved into object space and tested against the
/// bounds, the hull comes from the bins, and its polygon is emitted in world space with the plane transformed:
/// lifted by 10 the top plane is `z = 15`, so `d = -15`. A box away from the interior emits nothing.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_hull_polygons_come_out_in_world_space() {
    let object = placed([0.0, 0.0, 10.0], 0.0, [1.0; 3]);
    let mut seen = Vec::new();

    object.visit_faces([4.0, 4.0, 14.0], [6.0, 6.0, 16.0], &mut |face| {
        seen.push((face.vertices.to_vec(), face.normal, face.d, face.is_static));
    });
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].0[0], [0.0, 0.0, 15.0]);
    assert_eq!(seen[0].1, [0.0, 0.0, 1.0]);
    assert!((seen[0].2 + 15.0).abs() < 1e-5, "d {}", seen[0].2);
    // `InteriorInstance` carries `StaticObjectType` (`bin:0x58bf09`), which `Player::step` filters on.
    assert!(seen[0].3);

    let mut none = 0;

    object.visit_faces([40.0, 4.0, 14.0], [46.0, 6.0, 16.0], &mut |_| none += 1);
    object.visit_faces([4.0, 4.0, 40.0], [6.0, 6.0, 46.0], &mut |_| none += 1);
    assert_eq!(none, 0);
}

/// The world query: the interior is in the collision polygons, the casts and the coverage cast (the mask of
/// `radiusDamage.cs:27` names `InteriorObjectType`), and a ground height over the interior is its top. `TSStatic`s
/// are not in the coverage cast but interiors are.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_world_query_collides_with_the_interior() {
    let mut pack = slab_content();
    let map = pack.maps.get_mut("world_1").unwrap();

    map.statics.clear();
    map.interiors = vec![InteriorInstance {
        name: None,
        interior: "buildings/brush.dif".to_owned(),
        position: [0.0, 0.0, 100.0],
        rotation: [0.0, 0.0, 1.0, 0.0],
        scale: [1.0; 3],
    }];
    let map = &pack.maps["world_1"];
    let mut library = ShapeLibrary::default();

    library.insert_interior("buildings/brush.dif", brush(false));
    let world = StaticsWorld::from_content(terrain(map), map, &library).unwrap();

    assert_eq!(world.interiors().len(), 1);
    let down = world
        .cast_segment([5.0, 5.0, 120.0], [5.0, 5.0, 90.0])
        .unwrap();

    assert!((down[2] - 105.0).abs() < 1e-4, "{down:?}");
    assert!(
        world
            .cast_coverage([5.0, 5.0, 120.0], [5.0, 5.0, 90.0])
            .is_some()
    );
    assert!(
        (world
            .cast_hit([5.0, 5.0, 120.0], [5.0, 5.0, 90.0])
            .unwrap()
            .normal[2]
            - 1.0)
            .abs()
            < 1e-6
    );
    // The terrain is flat at 0, the interior's top is at 105.
    assert!((world.ground_height(5.0, 5.0).unwrap() - 105.0).abs() < 1e-3);
    assert!(world.ground_height(50.0, 50.0).unwrap().abs() < 1e-3);
    let polys = world
        .collision_polygons([4.0, 4.0, 104.0], [6.0, 6.0, 108.0])
        .unwrap();

    assert!(
        polys
            .iter()
            .any(|poly| poly.is_static && (poly.d + 105.0).abs() < 1e-4),
        "{polys:?}"
    );
    let mut visited = 0;

    let _ =
        world.visit_collision_faces([4.0, 4.0, 104.0], [6.0, 6.0, 108.0], &mut |_| visited += 1);
    assert!(visited >= 1);
}

/// A content file that names an interior the blob does not hold is refused, as is bytes that are not a DIF.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_missing_or_broken_interior_is_refused() {
    let mut pack = slab_content();
    let map = pack.maps.get_mut("world_1").unwrap();

    map.statics.clear();
    map.interiors = vec![InteriorInstance {
        name: Some("b".to_owned()),
        interior: "buildings/none.dif".to_owned(),
        position: [0.0; 3],
        rotation: [1.0, 0.0, 0.0, 0.0],
        scale: [1.0; 3],
    }];
    let map = &pack.maps["world_1"];
    let error =
        StaticsWorld::from_content(terrain(map), map, &ShapeLibrary::default()).unwrap_err();

    assert_eq!(
        error,
        StaticsError::MissingInterior("buildings/none.dif".to_owned())
    );
    assert!(matches!(
        ShapeLibrary::parse([("buildings/none.dif", b"not a dif".as_slice())]),
        Err(StaticsError::Interior { .. })
    ));
}

/// The compact document the validator holds (INV-NET-010) reads back to the same tables, byte for byte when written
/// again, and the library accepts it where it accepts a DIF; a truncated, padded or foreign document is refused.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_derived_document_round_trips() {
    let original = brush(false);
    let bytes = original.encode();

    assert!(InteriorCollision::is_derived(&bytes));
    assert_eq!(InteriorCollision::decode(&bytes).unwrap(), original);
    assert_eq!(InteriorCollision::decode(&bytes).unwrap().encode(), bytes);
    assert_eq!(
        InteriorCollision::decode(&bytes[..bytes.len() - 1]).unwrap_err(),
        InteriorError::Derived
    );
    let mut padded = bytes.clone();

    padded.push(0);
    assert_eq!(
        InteriorCollision::decode(&padded).unwrap_err(),
        InteriorError::Derived
    );
    assert_eq!(
        InteriorCollision::decode(b"BZIX").unwrap_err(),
        InteriorError::Derived
    );
    let library = ShapeLibrary::parse([("buildings/brush.dif", bytes.as_slice())]).unwrap();

    assert_eq!(**library.interior("buildings/brush.dif").unwrap(), original);
}

/// T-530: the baked document (version 2: the tables, then every hull's polygons decoded) reads back to the same tables
/// and the same decoded polygons as the version-1 document, so a placed interior emits the same faces; its polygon
/// ranges must fit the hulls, else it is refused.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_baked_document_reads_back_the_decoded_polygons() {
    let original = brush(true);
    let baked = original.encode_baked();
    let read = InteriorCollision::decode(&baked).unwrap();

    assert!(InteriorCollision::is_derived(&baked));
    assert_ne!(baked, original.encode());
    assert_eq!(read, original);
    assert_eq!(read.decoded, original.decoded);
    assert_eq!(read.encode_baked(), baked);
    assert!(
        read.poly_list_strings.is_empty(),
        "the poly lists are left out"
    );
    for hull in 0..original.hull_count() {
        assert_eq!(read.hull_polys(hull), original.hull_polys(hull));
    }
    let faces = |collision: InteriorCollision| {
        let object = InteriorObject::new(
            Arc::new(collision),
            [1.0, 2.0, 3.0],
            [0.0, 0.0, 1.0, 30.0],
            [2.0, 1.0, 0.5],
        )
        .unwrap();
        let mut seen = Vec::new();

        object.visit_faces([-50.0; 3], [50.0; 3], &mut |face| {
            seen.push((face.vertices.to_vec(), face.normal, face.d, face.is_static));
        });
        seen
    };

    assert_ne!(faces(original.clone()), Vec::new());
    assert_eq!(faces(read), faces(original.clone()));
    // The last hull's end word is the document's last four bytes: past the polygons, then short of them.
    let mut past = baked.clone();
    let at = past.len() - 4;

    past[at..].copy_from_slice(&9_u32.to_le_bytes());
    assert_eq!(
        InteriorCollision::decode(&past).unwrap_err(),
        InteriorError::Baked
    );
    past[at..].copy_from_slice(&0_u32.to_le_bytes());
    assert_eq!(
        InteriorCollision::decode(&past).unwrap_err(),
        InteriorError::Baked
    );
    assert_eq!(
        InteriorCollision::decode(&baked[..baked.len() - 1]).unwrap_err(),
        InteriorError::Derived
    );
}

/// T-530: on the released maps' interiors (`work/sim/dev/<map>/shapes.blob`, skipped when `work/` does not hold them),
/// placed where each map's content places them, the faces are bit for bit the ones of moving every corner and plane of
/// every polygon, from the derived document and from its baked form alike.
#[test]
#[cfg(not(target_arch = "wasm32"))]
fn released_interiors_place_the_faces_of_every_corner() {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../work/sim/dev");
    let Ok(maps) = std::fs::read_dir(root) else {
        return;
    };
    let mut checked = 0;

    for map in maps.flatten() {
        let dir = map.path();
        let (Ok(content), Ok(blob)) = (
            std::fs::read(dir.join("content.json")),
            std::fs::read(dir.join("shapes.blob")),
        ) else {
            continue;
        };
        let pack: botzin_game_schema::content::ContentPack =
            serde_json::from_slice(&content).unwrap();
        let id = map.file_name().to_string_lossy().into_owned();
        let library = ShapeLibrary::from_blob(&blob).unwrap();

        for placed in &pack.maps[&id].interiors {
            let derived = library.interior(&placed.interior).unwrap();
            let baked = InteriorCollision::decode(&derived.encode_baked()).unwrap();

            for collision in [(**derived).clone(), baked] {
                let object = InteriorObject::new(
                    Arc::new(collision),
                    placed.position,
                    placed.rotation,
                    placed.scale,
                )
                .unwrap();
                let faces = object.face_bits();

                assert_ne!(faces, Vec::new(), "{id} {}", placed.interior);
                assert!(
                    faces == object.face_bits_per_corner(),
                    "{id} {}: faces differ",
                    placed.interior
                );
                checked += faces.len();
            }
        }
    }
    assert!(checked > 0, "no released interior under {root}");
}
