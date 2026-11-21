//! Unit tests over synthetic height fields (no original asset): grid edges, the square split rule, steep
//! slopes, holes, two-sidedness and a surface-consistency property. The replay of the original game's
//! impact points is `tests/terrain_golden.rs`.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::MissionArea;
use botzin_terrain::{CELLS, Terrain};

use super::{RayHit, TerrainPlacement, TerrainWorld, TerrainWorldError};
use crate::world::{FlatWorld, MissionAreaWorld, WorldQuery};

/// Squares are 8 world units wide, as in `world_1` (`world_1.mis:65 "squareSize = \"8\""`).
const SQUARE: u16 = 8;

/// A mission area that is never consulted by these tests.
fn area() -> MissionArea {
    MissionArea {
        area: [-1024.0, -1024.0, 2048.0, 2048.0],
        hard_ceiling: 0.0,
        bottom: 0.0,
        flight_ceiling: 0.0,
        flight_ceiling_range: 0.0,
    }
}

/// A terrain whose raw height at lattice point `(x, y)` is `raw(x, y)`.
fn terrain(raw: impl Fn(usize, usize) -> u16) -> Terrain {
    Terrain {
        heights: (0..CELLS).map(|i| raw(i % 256, i / 256)).collect(),
        material_flags: vec![0; CELLS],
        material_names: Vec::new(),
        alpha_maps: Vec::new(),
        texture_script: Vec::new(),
        heightfield_script: Vec::new(),
    }
}

/// A placement at the world origin with the given hole runs.
fn placement(runs: &[u32]) -> TerrainPlacement {
    TerrainPlacement {
        origin: [0.0, 0.0, 0.0],
        square_size: SQUARE,
        empty_square_runs: runs.to_vec(),
    }
}

/// A world over `raw` heights at the origin, no holes.
fn world(raw: impl Fn(usize, usize) -> u16) -> TerrainWorld {
    TerrainWorld::new(&terrain(raw), &placement(&[]), area()).unwrap()
}

/// `|a - b| <= tolerance`.
fn near(a: f32, b: f32, tolerance: f32) -> bool {
    (a - b).abs() <= tolerance
}

/// 320 raw units is 10.0 world units (`fixedToFloat`: `raw * 0.03125`, `terrData.h:430`).
const TEN: u16 = 320;

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A vertical segment over flat ground hits at the stored height with `t = (h - z0) / (z1 - z0)`
/// (`bin:0x6160c0`, the `start.x == end.x && start.y == end.y` branch) and an upward unit normal.
fn flat_ground_vertical_cast() {
    let w = world(|_, _| TEN);
    let hit = w
        .cast_ray([100.0, 100.0, 50.0], [100.0, 100.0, 0.0])
        .unwrap();

    assert!(near(hit.t, 0.8, 1e-6));
    assert!(near(hit.point[2], 10.0, 1e-5));
    assert_eq!(hit.normal, [0.0, 0.0, 1.0]);
    assert_eq!(w.ground_height(100.0, 100.0), Some(10.0));
    // The trait's point answer is the same point.
    assert_eq!(
        w.cast_segment([100.0, 100.0, 50.0], [100.0, 100.0, 0.0]),
        Some(hit.point)
    );
    // Both ends above the ground, or a zero-length segment: no hit.
    assert!(
        w.cast_ray([100.0, 100.0, 50.0], [100.0, 100.0, 20.0])
            .is_none()
    );
    assert!(
        w.cast_ray([100.0, 100.0, 50.0], [100.0, 100.0, 50.0])
            .is_none()
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The level-0 split rule is `((squareX ^ squareY) & 1) == 0` (stock `terrData.cc:1552`, `:1557`; the binary
/// reads the bit as `flags & 1`, `bin:0x6173a0`), and the field is periodic: squares 256 apart agree.
fn split_rule_follows_the_checkerboard() {
    assert!(TerrainWorld::split45(0, 0));
    assert!(TerrainWorld::split45(1, 1));
    assert!(TerrainWorld::split45(2, 0));
    assert!(!TerrainWorld::split45(1, 0));
    assert!(!TerrainWorld::split45(0, 1));
    assert!(TerrainWorld::split45(256, 0));
    assert!(TerrainWorld::split45(-1, -1));
    assert!(!TerrainWorld::split45(-1, 0));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Height inside a square for each split, with only lattice point `(1, 1)` raised by `H = 10`
/// (`getNormalAndHeight`, `bin:0x6173a0`; stock `terrData.cc:430-455`):
///
/// - square `(0, 0)` is split along the bottom-left to top-right diagonal and `(1, 1)` is its top-right corner,
///   so the surface over it is `H * yp` below the diagonal and `H * xp` above it;
/// - square `(1, 0)` is split along the other diagonal and `(1, 1)` is its top-left corner: `H * yp` in the
///   bottom triangle (`yp < 1 - xp`) and `H * (1 - xp)` in the top one.
fn each_split_interpolates_its_own_triangles() {
    let w = world(|x, y| if (x, y) == (1, 1) { TEN } else { 0 });
    let at = |sx: f32, sy: f32| w.ground_height(sx * 8.0, sy * 8.0).unwrap();

    // Square (0, 0): bottom triangle (xp > yp) and top triangle.
    assert!(near(at(0.75, 0.625), 6.25, 1e-4));
    assert!(near(at(0.125, 0.5), 1.25, 1e-4));
    // Square (1, 0): local (0.25, 0.25) is in the bottom triangle, local (0.25, 0.9) in the top one.
    assert!(near(at(1.25, 0.25), 2.5, 1e-4));
    assert!(near(at(1.25, 0.9), 7.5, 1e-4));
    // The two splits disagree at the same local point, which is what makes the rule observable:
    // local (0.25, 0.9) would be `H * xp = 2.5` under the other split.
    assert!(!near(at(1.25, 0.9), 2.5, 1.0));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Grid edges: a point exactly on a lattice line takes the square on its high side (`floor`), the block origin
/// shifts the lookup, and the field repeats every 256 squares (`getHeight` masks with `BlockMask`;
/// `bin:0x614f80` has no `mTile` test).
fn grid_edges_origin_and_tiling() {
    let w = TerrainWorld::new(
        &terrain(|x, y| u16::try_from(x * 4 + y * 16).unwrap()),
        &TerrainPlacement {
            origin: [-1024.0, -1024.0, 0.0],
            square_size: SQUARE,
            empty_square_runs: Vec::new(),
        },
        area(),
    )
    .unwrap();

    // World (-1024, -1024) is lattice (0, 0): raw 0.
    assert_eq!(w.ground_height(-1024.0, -1024.0), Some(0.0));
    // The next lattice column: raw 4 -> 0.125.
    assert_eq!(w.ground_height(-1016.0, -1024.0), Some(0.125));
    // One block (2048 units) further is the same height; so is one block back.
    assert_eq!(w.ground_height(-1016.0 + 2048.0, -1024.0), Some(0.125));
    assert_eq!(w.ground_height(-1016.0 - 2048.0, -1024.0), Some(0.125));
    // The last square's far edge wraps to lattice 0: along x the lattice goes 255 -> 0 across the seam.
    let seam = w.ground_height(-1024.0 + 255.5 * 8.0, -1024.0).unwrap();
    assert!(near(
        seam,
        (255.0 * 4.0 + (0.0 - 255.0 * 4.0) * 0.5) * 0.031_25,
        1e-3
    ));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A steep slope: a 100-unit cliff over one square. The surface of square `(10, 0)` is `z = 100 * xp`, the
/// normal before normalisation is `(bl - br, br - tr, squareSize) = (-100, 0, 8)`, and the cast is two-sided:
/// a segment that starts under the plateau still crosses the cliff face (`castRayBlock` tests the plane
/// crossing, not the side).
fn steep_slope_and_two_sided_cast() {
    let w = world(|x, _| if x <= 10 { 0 } else { 3200 });
    let length = 10_064.0_f32.sqrt();
    let expected = [-100.0 / length, 0.0, 8.0 / length];

    // From above-left, descending to the right: crosses z = 50 at x = 84.
    let hit = w.cast_ray([60.0, 4.0, 50.0], [120.0, 4.0, 50.0]).unwrap();
    assert!(near(hit.point[0], 84.0, 1e-3));
    assert!(near(hit.point[2], 50.0, 1e-4));
    for (got, want) in hit.normal.iter().zip(expected) {
        assert!(near(*got, want, 1e-5));
    }
    // The same segment backwards, starting inside the plateau: z = 50 on the high side is under the surface
    // until x = 84.
    let back = w.cast_ray([120.0, 4.0, 50.0], [60.0, 4.0, 50.0]).unwrap();
    assert!(near(back.point[0], 84.0, 1e-3));
    assert!(near(back.t, 1.0 - hit.t, 1e-5));
    // Starting under the plateau (z = 10 < 100) and moving left crosses at x = 80.8.
    let under = w.cast_ray([100.0, 4.0, 10.0], [60.0, 4.0, 10.0]).unwrap();
    assert!(near(under.point[0], 80.8, 1e-3));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Misses and malformed segments: above the ground, a zero-length segment, NaN or infinite ends, and a
/// segment of absurd length (bounded by the step limit) all answer `None` instead of stalling.
fn misses_and_degenerate_segments() {
    let w = world(|_, _| TEN);

    assert!(w.cast_ray([0.0, 0.0, 20.0], [500.0, 300.0, 15.0]).is_none());
    assert!(w.cast_ray([5.0, 5.0, 20.0], [5.0, 5.0, 20.0]).is_none());
    assert!(w.cast_ray([f32::NAN, 0.0, 20.0], [0.0, 0.0, 0.0]).is_none());
    assert!(
        w.cast_ray([0.0, 0.0, 20.0], [f32::INFINITY, 0.0, 0.0])
            .is_none()
    );
    assert!(
        w.cast_ray([0.0, 0.0, 20.0], [1.0e30, 1.0e30, 0.0])
            .is_none()
    );
    // A slanted segment through flat ground hits where it crosses z = 10.
    let hit = w.cast_ray([0.0, 0.0, 20.0], [40.0, 84.0, 0.0]).unwrap();
    assert!(near(hit.point[2], 10.0, 1e-4));
    assert!(near(hit.point[0], 20.0, 1e-3));
    assert!(near(hit.point[1], 42.0, 1e-3));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Holes (`emptySquares`, run pairs `(run << 16) | offset`, `terrData.cc:127-150`, `bin:0x746ce8`): a hole has no
/// ground and is skipped by the cast in the primary block only (`bin:0x614f80`: the flag is ignored when the
/// coordinates are not the masked ones), while the height query masks first (`bin:0x6173a0`).
fn holes_are_skipped_in_the_primary_block_only() {
    // Two squares (5, 3) and (6, 3): offset 3 * 256 + 5, run 2.
    let runs = [(2_u32 << 16) | (3 * 256 + 5)];
    let w = TerrainWorld::new(&terrain(|_, _| TEN), &placement(&runs), area()).unwrap();

    assert_eq!(w.ground_height(5.0 * 8.0 + 4.0, 3.0 * 8.0 + 4.0), None);
    assert_eq!(w.ground_height(6.0 * 8.0 + 4.0, 3.0 * 8.0 + 4.0), None);
    assert_eq!(
        w.ground_height(7.0 * 8.0 + 4.0, 3.0 * 8.0 + 4.0),
        Some(10.0)
    );
    assert_eq!(
        w.ground_height(4.0 * 8.0 + 4.0, 3.0 * 8.0 + 4.0),
        Some(10.0)
    );
    assert!(w.cast_ray([44.0, 28.0, 30.0], [44.0, 28.0, 0.0]).is_none());
    assert!(w.cast_ray([44.0, 28.0, 30.0], [48.0, 30.0, 0.0]).is_none());
    // The neighbour square still hits.
    assert!(w.cast_ray([60.0, 28.0, 30.0], [60.0, 28.0, 0.0]).is_some());
    // The tiled copy of the hole (one block over) is solid for the cast but still empty for the height query.
    let far = 2048.0;
    assert!(
        w.cast_ray([44.0 + far, 28.0, 30.0], [48.0 + far, 30.0, 0.0])
            .is_some()
    );
    assert_eq!(w.ground_height(44.0 + far, 28.0), None);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Construction rejects what the engine rejects: a run past the block (`unpackEmpties: invalid entry`), a wrong
/// sample count and a zero square size.
fn construction_errors() {
    let ok = terrain(|_, _| 0);
    let past = (2_u32 << 16) | 0xffff;

    assert_eq!(
        TerrainWorld::new(&ok, &placement(&[past]), area()).err(),
        Some(TerrainWorldError::EmptyRun(past))
    );
    let mut short = terrain(|_, _| 0);
    short.heights.truncate(CELLS - 1);
    assert_eq!(
        TerrainWorld::new(&short, &placement(&[]), area()).err(),
        Some(TerrainWorldError::HeightCount(CELLS - 1))
    );
    let mut zero = placement(&[]);
    zero.square_size = 0;
    assert_eq!(
        TerrainWorld::new(&ok, &zero, area()).err(),
        Some(TerrainWorldError::SquareSize)
    );
}

/// A deterministic height field with slopes in every direction: a sum of two ridges and a hash of the lattice
/// point, so both splits of many squares are exercised.
fn bumpy(x: usize, y: usize) -> u16 {
    let ridge = (x * 13 % 37) * 9 + (y * 7 % 29) * 11;
    let hash = (x.wrapping_mul(73_856_093) ^ y.wrapping_mul(19_349_663)) % 97;

    u16::try_from(400 + ridge + hash).unwrap()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Consistency with the height query, over 400 deterministic segments across a bumpy field: whenever a cast
/// hits, the hit point lies on the surface `ground_height` reports (to `f32` rounding), and the normal is a
/// unit vector with a positive `z`. This ties `castRayBlock`'s planes to `getNormalAndHeight`'s formulas.
fn hits_lie_on_the_surface() {
    let w = world(bumpy);
    let mut seed = 0x9e37_79b9_u32;
    let mut next = move || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f32::from(u16::try_from(seed >> 16).unwrap()) / 65_536.0
    };
    let mut hits = 0;

    for _ in 0..400 {
        let from: Vec3 = [next() * 200.0, next() * 200.0, 30.0 + next() * 60.0];
        let to: Vec3 = [next() * 200.0, next() * 200.0, next() * 40.0];

        if let Some(RayHit { point, normal, .. }) = w.cast_ray(from, to) {
            hits += 1;
            let ground = w.ground_height(point[0], point[1]).unwrap();
            assert!(
                near(ground, point[2], 5e-3),
                "{from:?} -> {to:?}: {point:?} vs {ground}"
            );
            let length =
                (normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]).sqrt();
            assert!(near(length, 1.0, 1e-5) && normal[2] > 0.0);
        }
    }
    assert!(hits > 200, "only {hits} of 400 segments hit");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A cast is a pure function of its arguments (INV-DATA-001, INV-NET-002): the same call twice, and a cloned
/// world, answer bit-identically.
fn casts_are_pure() {
    let w = world(bumpy);
    let copy = w.clone();
    let a = w.cast_ray([3.0, 5.0, 90.0], [150.0, 120.0, 4.0]);

    assert_eq!(a, w.cast_ray([3.0, 5.0, 90.0], [150.0, 120.0, 4.0]));
    assert_eq!(a, copy.cast_ray([3.0, 5.0, 90.0], [150.0, 120.0, 4.0]));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The seam answers through `&dyn WorldQuery`: terrain and plane worlds have a ground height, the area-only
/// world has none, and the mission-area test is the shared rectangle.
fn seam_through_the_trait() {
    let terrain_world = world(|_, _| TEN);
    let flat = FlatWorld::new(area(), 7.0);
    let none = MissionAreaWorld::new(area());
    let worlds: [&dyn WorldQuery; 3] = [&terrain_world, &flat, &none];
    let heights = worlds.map(|w| w.ground_height(10.0, 10.0));

    assert_eq!(heights, [Some(10.0), Some(7.0), None]);
    assert!(terrain_world.inside_mission_area([0.0, 0.0, 5.0]));
    assert!(!terrain_world.inside_mission_area([5000.0, 0.0, 5.0]));
}

/// The MVP content pack, whose `maps.world_1.terrain` is imported from the mission file.
const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-058: the placement comes from the content alone, with `world_1.mis`'s values (`:65`, `:66`, `:71`), and
/// the world built from it holds the mission's holes: a hit-free height query over a hole is `None`.
fn placement_is_built_from_content() {
    let content: botzin_game_schema::content::ContentPack = serde_json::from_str(CONTENT).unwrap();
    let map = &content.maps["world_1"];
    let placement = TerrainPlacement::from_map(map).unwrap();

    assert_eq!(placement.origin, [-1024.0, -1024.0, 0.0]);
    assert_eq!(placement.square_size, 8);
    assert_eq!(
        placement.empty_square_runs,
        [99_744, 443_522, 443_778, 444_034]
    );

    let world = TerrainWorld::from_content(&terrain(|_, _| TEN), map).unwrap();
    // Run `99744 = 0x185a0`: offset 0x85a0 = 34208 = (x 160, y 133), one square; the cell centre in world space.
    let (hole_x, hole_y) = (-1024.0 + 160.5 * 8.0, -1024.0 + 133.5 * 8.0);
    assert_eq!(world.ground_height(hole_x, hole_y), None);
    assert!(world.ground_height(hole_x + 8.0, hole_y).is_some());

    // Interior-only maps have no terrain placement and refuse `TerrainWorld::from_content` (T-239).
    let space = &content.maps["world_2"];
    assert_eq!(TerrainPlacement::from_map(space), None);
    assert_eq!(
        TerrainWorld::from_content(&terrain(|_, _| TEN), space).err(),
        Some(TerrainWorldError::NoTerrain)
    );
}
