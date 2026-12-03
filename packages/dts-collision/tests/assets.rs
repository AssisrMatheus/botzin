//! T-064 oracle, shape half: the six `TSStatic` shapes of `world_1` (`maps.world_1.statics` of
//! `packages/game-schema/fixtures/content.mvp.json`) parse, each has the `Collision-1` detail the engine looks
//! for (`bin:0x4e1088`), and a segment through a shape hits the geometry the file holds. The collision hull of
//! `ribon.dts` exceeds the shape bounds (printed by the first test), which is why `StaticObject` applies the
//! container's world-box pre-test.
//!
//! The test reads original data from `work/assets/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging), so it
//! runs on the host only and is `#[ignore]`d in a clean checkout (the rust-gate negative copy has no `work/`).
//! Run it with `cargo test -p botzin-dts-collision --test assets -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_dts_collision::CollisionShape;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The shapes the mission places (`scene/<name>.dts`).
const SHAPES: [&str; 6] = [
    "alientree",
    "moai",
    "ribon",
    "skull",
    "woodbridge",
    "woodbridge2",
];

/// `work/assets/data/shapes/scene/<name>.dts`.
fn path(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../work/assets/data/shapes/scene")
        .join(format!("{name}.dts"))
}

/// Parses one shape.
fn load(name: &str) -> Check<CollisionShape> {
    Ok(CollisionShape::parse(&fs::read(path(name))?)?)
}

/// All six shapes load with `Collision-1` and at least one hull plane.
#[test]
#[ignore = "reads the original DTS files from work/assets (git-ignored)"]
fn six_shapes_load_with_a_collision_detail() {
    for name in SHAPES {
        let shape = load(name).expect("shape loads");

        assert_eq!(shape.slots(), vec![1], "{name}");
        assert!(shape.plane_count() >= 4, "{name}");
        assert!(shape.hull_extent().is_some(), "{name}");
    }
}

/// The collision hull of `ribon.dts` exceeds the shape bounds, so the container's world-box pre-test is not a
/// no-op for it (see `StaticObject`).
#[test]
#[ignore = "reads the original DTS files from work/assets (git-ignored)"]
fn ribon_hull_exceeds_its_bounds() {
    let shape = load("ribon").expect("shape loads");
    let [low, high] = shape.bounds();
    let extent = shape.hull_extent().expect("a hull");

    assert!(
        extent[0][2] < low[2] || extent[1][2] > high[2],
        "{extent:?} against {low:?} {high:?}"
    );
}

/// A vertical segment over each shape's collision footprint enters the hull: the hit point is on a plane of the
/// hull, inside all the others, and between the hull's heights.
#[test]
#[ignore = "reads the original DTS files from work/assets (git-ignored)"]
fn a_segment_through_each_shape_hits_its_hull() {
    for name in SHAPES {
        let shape = load(name).expect("shape loads");
        let [low, high] = shape.hull_extent().expect("a hull");
        // A fan of vertical segments across the footprint, from above the hull's top to below its bottom;
        // the middle of a statue or a tree need not be solid, so any segment of the fan may be the one.
        let found = (1..20_u8)
            .find_map(|step| {
                let along = f32::from(step) / 20.0;
                let x = low[0] + (high[0] - low[0]) * along;
                let y = low[1] + (high[1] - low[1]) * along;

                shape.cast_ray([x, y, high[2] + 5.0], [x, y, low[2] - 5.0])
            })
            .unwrap_or_else(|| panic!("{name}: no segment hit the hull"));

        assert!(
            found.point[2] <= high[2] + 1e-3 && found.point[2] >= low[2] - 1e-3,
            "{name}"
        );
        let planes = shape.hull_planes();
        let slack = |(normal, constant): &([f32; 3], f32)| {
            normal[0] * found.point[0] + normal[1] * found.point[1] + normal[2] * found.point[2]
                - constant
        };

        assert!(
            planes.iter().all(|plane| slack(plane) <= 1e-2),
            "{name}: hit outside a plane"
        );
        assert!(
            planes.iter().any(|plane| slack(plane).abs() <= 1e-2),
            "{name}: hit on no plane"
        );
    }
}
