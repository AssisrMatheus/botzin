//! Unit tests over synthetic DTS files (no original asset). Real-file checks are `tests/assets.rs`.

use std::sync::Arc;

use crate::fixture::BoxShape;
use crate::math::{Vec3, mul_point, quat_matrix};
use crate::{CollisionShape, ShapeError, StaticObject};

/// `|a - b| <= tolerance`.
fn near(a: f32, b: f32) -> bool {
    (a - b).abs() <= 1e-4
}

/// Parses a spec, panicking with the error.
fn shape(spec: &BoxShape) -> CollisionShape {
    CollisionShape::parse(&spec.bytes()).unwrap()
}

/// A box from `(-1, -1, 0)` to `(1, 1, 2)` on an identity node.
fn unit(strips: bool) -> BoxShape {
    BoxShape {
        strips,
        ..BoxShape::new([-1.0, -1.0, 0.0], [1.0, 1.0, 2.0])
    }
}

/// The synthetic file round-trips: one `Collision-1` hull of six planes, found case-insensitively, with the
/// shape bounds the header holds.
#[test]
fn parses_the_collision_detail() {
    for strips in [true, false] {
        for name in ["Collision-1", "collision-1", "COLLISION-1"] {
            let mut spec = unit(strips);

            spec.detail = name;
            let parsed = shape(&spec);

            assert_eq!(parsed.slots(), vec![1]);
            assert_eq!(parsed.plane_count(), 6, "a box has six planes");
            assert_eq!(parsed.bounds(), [[-1.0, -1.0, 0.0], [1.0, 1.0, 2.0]]);
            assert_eq!(parsed.hull_extent(), Some(parsed.bounds()));
        }
    }
}

/// A detail with another name is not a collision detail.
#[test]
fn other_details_do_not_collide() {
    let mut spec = unit(true);

    spec.detail = "Detail-1";
    assert!(shape(&spec).slots().is_empty(), "no hull for another name");
    assert!(
        shape(&spec)
            .cast_ray([0.0, 0.0, 5.0], [0.0, 0.0, -5.0])
            .is_none()
    );
}

/// A segment straight down through the box top hits it at the top plane with the top normal.
#[test]
fn segment_through_the_top_hits() {
    for strips in [true, false] {
        let parsed = shape(&unit(strips));
        let hit = parsed
            .cast_ray([0.25, -0.5, 6.0], [0.25, -0.5, -4.0])
            .unwrap();

        assert!(near(hit.t, 0.4), "t = {}", hit.t);
        assert!(near(hit.point[2], 2.0));
        assert!(near(hit.point[0], 0.25) && near(hit.point[1], -0.5));
        assert!(near(hit.normal[2], 1.0) && near(hit.normal[0], 0.0));
    }
}

/// Misses: beside the box, ending short of it, starting inside it (stock reports only entering planes), and
/// pointing away.
#[test]
fn segments_that_do_not_enter_miss() {
    let parsed = shape(&unit(true));

    assert!(parsed.cast_ray([3.0, 0.0, 6.0], [3.0, 0.0, -4.0]).is_none());
    assert!(parsed.cast_ray([0.0, 0.0, 6.0], [0.0, 0.0, 3.0]).is_none());
    assert!(parsed.cast_ray([0.0, 0.0, 1.0], [0.0, 0.0, -4.0]).is_none());
    assert!(parsed.cast_ray([0.0, 0.0, 3.0], [0.0, 0.0, 9.0]).is_none());
}

/// The node's default transform moves the hull: translation and a quarter turn about z.
#[test]
fn node_transform_places_the_hull() {
    let mut spec = unit(true);

    spec.low = [-3.0, -1.0, 0.0];
    spec.high = [3.0, 1.0, 2.0];
    spec.translation = [10.0, 0.0, 0.0];
    // `Quat16` of 90 degrees about +z: (0, 0, sin 45, cos 45) * 32767.
    spec.rotation = [0, 0, 23170, 23170];
    let parsed = shape(&spec);
    // The matrix of that quaternion is Torque's, so +x goes to -y: the long axis lies along y after the node.
    let along_y = parsed.cast_ray([10.0, -2.5, 5.0], [10.0, -2.5, -5.0]);
    let along_x = parsed.cast_ray([12.5, 0.0, 5.0], [12.5, 0.0, -5.0]);

    assert!(along_y.is_some(), "the rotated hull is long in y");
    assert!(along_x.is_none(), "and short in x");
    assert!(near(along_y.unwrap().point[2], 2.0));
}

/// Torque's quaternion matrix is the transpose of the column-vector rotation: a positive angle about +z turns
/// clockwise seen from above (`QuatF::setMatrix`, `m_quatF_set_matF_C`).
#[test]
fn quaternion_matrix_is_torques() {
    let half = core::f32::consts::FRAC_1_SQRT_2;
    let turned = mul_point(&quat_matrix(0.0, 0.0, half, half), [1.0, 0.0, 0.0]);

    assert!(
        near(turned[0], 0.0) && near(turned[1], -1.0) && near(turned[2], 0.0),
        "{turned:?}"
    );
}

/// A placed static takes the world segment through the mission transform: position, axis-angle rotation in
/// degrees (clockwise-positive) and scale.
#[test]
fn placed_static_transforms_the_segment() {
    let parsed = Arc::new(shape(&unit(true)));
    let at = StaticObject::new(
        parsed.clone(),
        [100.0, 50.0, 10.0],
        [0.0, 0.0, 1.0, 0.0],
        [1.0; 3],
    )
    .unwrap();
    let hit = at
        .cast_ray([100.5, 50.0, 20.0], [100.5, 50.0, 5.0])
        .unwrap();

    assert!(near(hit.point[2], 12.0) && near(hit.t, 8.0 / 15.0));

    // Scaled 2x in z the top is at 10 + 4.
    let tall = StaticObject::new(
        parsed.clone(),
        [100.0, 50.0, 10.0],
        [0.0, 0.0, 1.0, 0.0],
        [1.0, 1.0, 2.0],
    )
    .unwrap();

    assert!(near(
        tall.cast_ray([100.0, 50.0, 20.0], [100.0, 50.0, 5.0])
            .unwrap()
            .point[2],
        14.0
    ));

    // A 90 degree clockwise turn about z puts the box's +x face on -y: a long box lies along y.
    let mut spec = unit(true);

    spec.low = [-3.0, -1.0, 0.0];
    spec.high = [3.0, 1.0, 2.0];
    let long = Arc::new(shape(&spec));
    let turned = StaticObject::new(long, [0.0; 3], [0.0, 0.0, 1.0, 90.0], [1.0; 3]).unwrap();

    assert!(
        turned
            .cast_ray([0.0, -2.5, 5.0], [0.0, -2.5, -5.0])
            .is_some()
    );
    assert!(turned.cast_ray([2.5, 0.0, 5.0], [2.5, 0.0, -5.0]).is_none());

    // A zero scale is refused.
    assert!(StaticObject::new(parsed, [0.0; 3], [0.0, 0.0, 1.0, 0.0], [1.0, 0.0, 1.0]).is_none());
}

/// Random segments from outside the box agree with the slab test: same hit or miss, same entry time.
#[test]
fn casts_agree_with_the_slab_test() {
    let parsed = shape(&unit(true));
    let (low, high) = ([-1.0_f32, -1.0, 0.0], [1.0_f32, 1.0, 2.0]);
    let mut seed = 0x1234_5678_u32;
    let mut next = move || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f32::from(u16::try_from(seed >> 16).unwrap()) / 65_535.0
    };
    let (mut hits, mut misses) = (0, 0);

    for _ in 0..2000 {
        let from = [
            next() * 10.0 - 5.0,
            next() * 10.0 - 5.0,
            next() * 10.0 - 4.0,
        ];
        let to = [
            next() * 10.0 - 5.0,
            next() * 10.0 - 5.0,
            next() * 10.0 - 4.0,
        ];
        let inside = |p: Vec3| (0..3).all(|a| p[a] >= low[a] && p[a] <= high[a]);

        if inside(from) {
            continue;
        }
        // Slab entry time.
        let (mut enter, mut leave) = (0.0_f32, 1.0_f32);
        let mut crossing = true;

        for axis in 0..3 {
            let delta = to[axis] - from[axis];

            if delta.abs() < 1e-9 {
                crossing &= from[axis] >= low[axis] && from[axis] <= high[axis];
            } else {
                let (a, b) = (
                    (low[axis] - from[axis]) / delta,
                    (high[axis] - from[axis]) / delta,
                );

                enter = enter.max(a.min(b));
                leave = leave.min(a.max(b));
            }
        }
        let expected = (crossing && enter <= leave).then_some(enter);
        let found = parsed.cast_ray(from, to).map(|hit| hit.t);

        match (expected, found) {
            (Some(want), Some(got)) => {
                hits += 1;
                assert!(
                    (want - got).abs() < 1e-3,
                    "{from:?} -> {to:?}: {want} vs {got}"
                );
            }
            (None, None) => misses += 1,
            // A grazing segment may land either side of a face within rounding.
            (Some(want), None) if (leave - enter).abs() < 1e-3 || want < 1e-3 => {}
            (want, got) => panic!("{from:?} -> {to:?}: slab {want:?}, cast {got:?}"),
        }
    }
    assert!(hits > 100 && misses > 100, "{hits} hits, {misses} misses");
}

/// Bad input is refused, never a panic: a wrong version, every truncation, and a broken guard.
#[test]
fn refuses_bad_input() {
    let good = unit(true).bytes();
    let mut old = unit(true);

    old.version = 18;
    assert_eq!(
        CollisionShape::parse(&old.bytes()).unwrap_err(),
        ShapeError::Version(18)
    );
    assert_eq!(
        CollisionShape::parse(&[]).unwrap_err(),
        ShapeError::Truncated
    );
    for cut in 0..good.len() {
        assert!(CollisionShape::parse(&good[..cut]).is_err(), "cut {cut}");
    }
    // Break the first guard (the word after the 13 counts: 11 + 6 + 2 words, offset 16 + 4 * 19).
    let mut broken = good.clone();

    broken[16 + 4 * 19] ^= 0xff;
    assert_eq!(
        CollisionShape::parse(&broken).unwrap_err(),
        ShapeError::Guard(0)
    );
}

/// The centroid of a box hull is its centre, and `to_world` applies scale then the placement.
#[test]
fn centroid_and_world_points() {
    let parsed = Arc::new(shape(&unit(true)));
    let centre = parsed.hull_centroid().unwrap();

    assert!(
        near(centre[0], 0.0) && near(centre[1], 0.0) && near(centre[2], 1.0),
        "{centre:?}"
    );
    let placed = StaticObject::new(
        parsed,
        [10.0, 20.0, 30.0],
        [0.0, 0.0, 1.0, 90.0],
        [2.0, 2.0, 3.0],
    )
    .unwrap();
    // Scale (0, 0, 1) to (0, 0, 3), a turn about z leaves it, then the translation.
    let up = placed.to_world([0.0, 0.0, 1.0]);

    assert!(
        near(up[0], 10.0) && near(up[1], 20.0) && near(up[2], 33.0),
        "{up:?}"
    );
    // (1, 0, 0) scales to (2, 0, 0), and the clockwise quarter turn sends +x to -y.
    let side = placed.to_world([1.0, 0.0, 0.0]);

    assert!(
        near(side[0], 10.0) && near(side[1], 18.0) && near(side[2], 30.0),
        "{side:?}"
    );
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
#[ignore = "requires the original weapon DTS assets"]
/// All installed weapon image shapes can be read. Spot coordinates are the independent
/// T-011 GLB converter's node hierarchy in Torque axes, including a skinned image and
/// the image-transform fallback (`bin:0x4d1fe0`).
fn original_weapon_image_muzzles() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../originals/game/base/data/shapes/weapons");
    let mut points = std::collections::BTreeMap::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let path = entry.path().join("weapon.dts");
        if path.exists() {
            let point = crate::image_muzzle_point(&std::fs::read(&path).unwrap())
                .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
            assert!(point.into_iter().all(f64::is_finite));
            let _ = points.insert(entry.file_name().to_string_lossy().into_owned(), point);
        }
    }
    for (name, expected) in [
        ("singlecannon", [-0.000_099, 1.279_194, 0.278_329]),
        ("dualcannon", [0.000_204, 1.439_983, 0.988_119]),
        ("guidedmissile", [0.0; 3]),
        ("pistol", [-0.000_005, 0.811_067, -0.607_637]),
        ("vulcan", [-0.002_859, 1.727_739, -2.085_653]),
    ] {
        for (actual, want) in points[name].into_iter().zip(expected) {
            assert!(
                (actual - want).abs() < 0.0003,
                "{name}: {actual} versus {want}"
            );
        }
    }
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
#[ignore = "requires the original weapon DTS assets"]
/// Independent T-011 GLB hierarchy products, converted back to Torque axes. A missing
/// Reload retains Firing, a cyclic Firing stops at zero, and `NovaGun` has a distinct Reload.
fn mounted_image_sequences_hold_the_firing_socket() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../originals/game/base/data/shapes/weapons");
    for (shape, fire, first, repeat, forward) in [
        (
            "rocketlauncher",
            "fire",
            [0.002_197, -0.276_805, 1.177_763],
            [0.002_197, -0.276_805, 1.177_763],
            [0.002_812, -0.020_674, 0.999_782],
        ),
        (
            "novagun",
            "fire",
            [0.002_436, -0.361_800, 1.376_069],
            [0.002_531, -0.407_424, 1.381_346],
            [0.005_170, -0.362_473, 0.931_980],
        ),
        (
            "dualcannon_g2",
            "firing",
            [0.000_857, 1.364_416, 0.729_422],
            [0.000_857, 1.364_416, 0.729_422],
            [0.0, 0.986_253, 0.165_242],
        ),
        (
            "vulcan",
            "firing",
            [-0.002_859, 2.703_309, 0.164_781],
            [-0.002_859, 2.703_309, 0.164_781],
            [0.0, 1.0, 0.0],
        ),
        ("guidedmissile", "fire", [0.0; 3], [0.0; 3], [0.0, 1.0, 0.0]),
    ] {
        let bytes = std::fs::read(dir.join(shape).join("weapon.dts")).unwrap();
        let [activate, _, reload] =
            crate::image_state_muzzles(&bytes, [Some("Activate"), Some(fire), Some("Reload")])
                .unwrap();
        for (value, expected) in [
            (activate.point, first),
            (reload.point, repeat),
            (reload.forward, forward),
        ] {
            for (axis, want) in value.into_iter().zip(expected) {
                assert!(
                    (axis - want).abs() < 0.000_002,
                    "{shape}: {value:?} versus {expected:?}"
                );
            }
        }
    }
}
