//! Chunk levels of `world_1.ter` at the T-089 camera (T-112), against values worked by hand.
//!
//! The expected rows come from `work/t-112/hand.py`, a direct transcription of stock `terrData.cc:1388-1433`
//! (`buildChunkDeviance`) and `terrRender.cc:360-458` (`getSquareDistance`, `emitTerrChunk`), checked against the binary's
//! `emitTerrChunk` (`bin:0x620010`) and `mPixelError` (`bin:0x6258dd..0x62591e`), written independently of the Rust
//! under test and of T-105's `lodmodel.py`. Camera: T-089's eye (-147.0725, -254.0896, 81.3388), 1024 pixels wide, 90
//! degree horizontal field of view, so `dglProjectRadius(1, 1)` is 512 and the pixel error 4 / 512; the block sits at
//! (-1024, -1024), which the test subtracts from the eye.
#![cfg(not(target_arch = "wasm32"))]

use std::{collections::BTreeMap, fs, path::Path};

use botzin_terrain::lod::{SCREEN_ERROR, TerrainLod, pixel_error};

/// `(chunk x, chunk y, raw deviance for levels 0..2, square distance, level, grow factor)`, six per level, including
/// every level's morphing chunks that exist.
const ROWS: [(i32, i32, [u16; 3], f32, i8, f32); 24] = [
    (34, 14, [193, 193, 193], 360.4099, -1, 0.319_838),
    (28, 18, [45, 72, 91], 163.1366, -1, 0.625_259),
    (33, 25, [771, 907, 964], 182.2322, -1, 0.0),
    (34, 29, [390, 692, 692], 263.7118, -1, 0.0),
    (26, 23, [64, 68, 68], 13.0679, -1, 0.0),
    (31, 25, [507, 507, 514], 120.295, -1, 0.0),
    (36, 11, [50, 171, 171], 474.6338, 0, 0.700_848),
    (27, 18, [45, 45, 58], 162.0179, 0, 0.72455),
    (37, 33, [75, 191, 202], 419.6913, 0, 0.0),
    (27, 20, [16, 39, 81], 98.3142, 0, 0.0),
    (24, 25, [19, 40, 40], 82.6028, 0, 0.0),
    (32, 19, [40, 84, 102], 197.7861, 0, 0.0),
    (37, 11, [97, 135, 135], 493.9483, 1, 0.658_877),
    (34, 12, [53, 124, 124], 412.7857, 1, 0.328_917),
    (39, 38, [77, 77, 241], 580.2506, 1, 0.0),
    (37, 36, [89, 104, 195], 490.1931, 1, 0.0),
    (33, 17, [42, 46, 123], 265.5867, 1, 0.0),
    (30, 35, [38, 60, 188], 359.8107, 1, 0.0),
    (51, 40, [2, 4, 6], 911.2233, 2, 0.0),
    (19, 15, [5, 10, 19], 350.239, 2, 0.0),
    (23, 49, [4, 5, 17], 805.7331, 2, 0.0),
    (19, 31, [3, 7, 12], 324.9426, 2, 0.0),
    (60, 2, [3, 6, 14], 1241.8672, 2, 0.0),
    (3, 60, [4, 4, 6], 1372.4808, 2, 0.0),
];

/// The chunk levels and the hand-worked rows of `world_1` at the T-089 camera.
#[test]
#[ignore = "reads work/assets/data/missions/world_1.ter (non-redistributable game data)"]
fn world_1_levels_at_the_t089_camera() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let bytes = fs::read(root.join("work/assets/data/missions/world_1.ter"));
    assert!(bytes.is_ok(), "world_1.ter is missing: {bytes:?}");
    let terrain = botzin_terrain::parse(&bytes.unwrap_or_default());
    assert!(terrain.is_ok(), "{terrain:?}");
    let heights = terrain.map(|t| t.heights).unwrap_or_default();
    let lod = TerrainLod::new(&heights, 8.0);
    assert!(lod.is_some());
    let Some(mut lod) = lod else { return };
    let camera = [-147.0725_f32 + 1024.0, -254.0896 + 1024.0, 81.3388];
    let error = pixel_error(SCREEN_ERROR, 512.0);
    let _ = lod.update(camera, error);

    let mut counts: BTreeMap<i8, usize> = BTreeMap::new();
    for cy in 0..64 {
        for cx in 0..64 {
            let level = lod.selection(cx, cy).map(|s| s.level);
            assert!(level.is_some());
            *counts.entry(level.unwrap_or_default()).or_default() += 1;
        }
    }
    // T-105's model said 3921 / 55 / 31 / 89; the rule transcribed from the code gives the same.
    assert_eq!(
        counts,
        BTreeMap::from([(-1, 89), (0, 31), (1, 55), (2, 3921)])
    );

    for (cx, cy, deviance, distance, level, grow) in ROWS {
        assert_eq!(
            lod.deviance(cx, cy),
            Some(deviance),
            "deviance of chunk ({cx}, {cy})"
        );
        let got = lod.chunk_distance(cx, cy, camera);
        assert!(
            (got - distance).abs() < 0.01,
            "distance of chunk ({cx}, {cy}): {got} against {distance}"
        );
        let selection = lod.selection(cx, cy);
        assert_eq!(
            selection.map(|s| s.level),
            Some(level),
            "level of chunk ({cx}, {cy})"
        );
        let got = selection.map_or(f32::NAN, |s| s.grow);
        assert!(
            (got - grow).abs() < 1e-4,
            "grow of chunk ({cx}, {cy}): {got} against {grow}"
        );
    }
}
