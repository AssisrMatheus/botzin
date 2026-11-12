//! The detail weight at named pixels of `world_4`'s `masked-rect` frame (T-112, T-258 cause B).
//!
//! The original computes the detail weight `c = clamp((Z - distance) / Z, 0, 1)` per vertex of its level-of-detail triangles
//! (`bin:0x6263f8-0x62646c`, `Z = 60` for a 1024 pixel viewport and 8 unit squares, `bin:0x625948-0x625989`) and GL
//! interpolates it. This test casts the pixels' rays against the triangles `lod.rs` produces and interpolates the vertices'
//! `c` barycentrically, then compares with `work/t-112/namedpix4.py`: a by-hand transcription (stock `terrData.cc:1552`'s
//! square split and `emitTerrChunk`) that gets the same numbers from the height field, not from the mesh. Camera: the T-229
//! record of `masked-rect` (eye (59.917, -189.9469, 232.4413), looking -y, right = -x, 1024 by 768, 90 degrees).
#![cfg(not(target_arch = "wasm32"))]

use std::{fs, path::Path};

use botzin_terrain::lod::{SCREEN_ERROR, TerrainLod, pixel_error};

/// The T-229 camera in Torque world space.
const EYE: [f64; 3] = [59.917, -189.9469, 232.4413];
/// The detail fade distance of a 1024 pixel viewport and 8 unit squares.
const FADE: f64 = 60.0;

/// One named pixel: `(pixel x, pixel y, hit distance, chunk x, chunk y, level, per-fragment c, per-vertex c)`.
type Pixel = (f64, f64, f64, i32, i32, i8, f64, f64);

/// The named pixels, worked by `namedpix4.py`.
const PIXELS: [Pixel; 6] = [
    (336.0, 250.0, 32.827, 34, 25, -1, 0.45289, 0.37544),
    (368.0, 250.0, 29.867, 34, 25, -1, 0.50221, 0.42474),
    (320.0, 350.0, 30.695, 34, 25, -1, 0.48841, 0.41231),
    (364.0, 150.0, 35.318, 34, 25, -1, 0.41136, 0.33074),
    (300.0, 300.0, 35.688, 34, 25, -1, 0.40520, 0.33976),
    (380.0, 380.0, 22.219, 34, 25, -1, 0.62969, 0.60773),
];

/// A point or vector in Torque world space.
type Vec3 = [f64; 3];

/// `a - b`.
fn sub([ax, ay, az]: Vec3, [bx, by, bz]: Vec3) -> Vec3 {
    [ax - bx, ay - by, az - bz]
}

/// `a x b`.
fn cross([ax, ay, az]: Vec3, [bx, by, bz]: Vec3) -> Vec3 {
    [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
}

/// `a . b`.
fn dot([ax, ay, az]: Vec3, [bx, by, bz]: Vec3) -> f64 {
    ax * bx + ay * by + az * bz
}

/// The weight at a world point.
fn weight(point: Vec3) -> f64 {
    let [dx, dy, dz] = sub(point, EYE);
    let distance = (dx * dx + dy * dy + dz * dz).sqrt();
    ((FADE - distance) / FADE).clamp(0.0, 1.0)
}

/// Mesh vertex `index` as a Torque world point (the mesh is `(x, z, -y)` from the block corner (-1024, -1024)).
fn world(positions: &[f32], index: u32) -> Vec3 {
    let base = usize::try_from(index).unwrap_or_default() * 3;
    let at = |k: usize| f64::from(positions.get(base + k).copied().unwrap_or_default());
    [at(0) - 1024.0, -at(2) - 1024.0, at(1)]
}

/// Nearest ray hit against the triangles, as the barycentric-interpolated weight and the hit distance.
fn cast(positions: &[f32], indices: &[u32], direction: Vec3) -> Option<(f64, f64)> {
    let mut best: Option<(f64, f64)> = None;
    for triangle in indices.as_chunks::<3>().0 {
        let &[first, second, third] = triangle;
        let origin = world(positions, first);
        let (p1, p2) = (world(positions, second), world(positions, third));
        let (edge1, edge2) = (sub(p1, origin), sub(p2, origin));
        let pivot = cross(direction, edge2);
        let det = dot(edge1, pivot);
        if det.abs() < 1e-12 {
            continue;
        }
        let from = sub(EYE, origin);
        let along1 = dot(from, pivot) / det;
        let rest = cross(from, edge1);
        let along2 = dot(direction, rest) / det;
        let t = dot(edge2, rest) / det;
        if (0.0..=1.0).contains(&along1)
            && along2 >= 0.0
            && along1 + along2 <= 1.0
            && t > 0.0
            && best.is_none_or(|(near, _)| t < near)
        {
            let c = (1.0 - along1 - along2) * weight(origin)
                + along1 * weight(p1)
                + along2 * weight(p2);
            best = Some((t, c));
        }
    }
    best.map(|(t, c)| (c, t))
}

/// The per-vertex weight the LOD mesh gives at the named pixels equals the by-hand value.
#[test]
#[ignore = "reads work/assets/data/missions/world_4.ter (non-redistributable game data)"]
fn world_4_masked_rect_detail_weight_at_named_pixels() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let bytes = fs::read(root.join("work/assets/data/missions/world_4.ter"));
    assert!(bytes.is_ok(), "world_4.ter is missing: {bytes:?}");
    let terrain = botzin_terrain::parse(&bytes.unwrap_or_default());
    assert!(terrain.is_ok(), "{terrain:?}");
    let heights = terrain.map(|t| t.heights).unwrap_or_default();
    let lod = TerrainLod::new(&heights, 8.0);
    assert!(lod.is_some());
    let Some(mut lod) = lod else { return };
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the camera is a handful of metres, far inside f32"
    )]
    let camera = [
        (EYE[0] + 1024.0) as f32,
        (EYE[1] + 1024.0) as f32,
        EYE[2] as f32,
    ];
    let _ = lod.update(camera, pixel_error(SCREEN_ERROR, 512.0));
    for (px, py, distance, cx, cy, level, fragment, vertex) in PIXELS {
        assert_eq!(
            lod.selection(cx, cy).map(|s| s.level),
            Some(level),
            "level at ({px}, {py})"
        );
        let (right, up) = ((px + 0.5 - 512.0) / 512.0, -(py + 0.5 - 384.0) / 512.0);
        let length = (right * right + 1.0 + up * up).sqrt();
        let direction = [-right / length, -1.0 / length, up / length];
        let hit = cast(lod.positions(), lod.indices(), direction);
        assert!(hit.is_some(), "no hit at ({px}, {py})");
        let (c, t) = hit.unwrap_or_default();
        assert!(
            (t - distance).abs() < 0.05,
            "distance at ({px}, {py}): {t} against {distance}"
        );
        assert!(
            (c - vertex).abs() < 0.005,
            "per-vertex c at ({px}, {py}): {c} against {vertex}"
        );
        // The per-vertex weight is what differs from the per-fragment one: steep triangles span several units of distance.
        assert!(
            fragment - c > 0.02,
            "per-fragment c {fragment} should exceed per-vertex c {c} at ({px}, {py})"
        );
    }
}
