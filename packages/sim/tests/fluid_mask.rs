//! T-227 oracle: the water block's fluid accept mask (`bin:0x60abc0`, `bin:0x60a140`, `bin:0x609dc0`).
//!
//! The synthetic tests pin the rule of the decompiled functions on small terrains: every expected value is worked out
//! from the decompiled code (cited per test), not from running the port. The `world_4` test reads original data from
//! `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety): `world_4.ter` and the decompiled mission; the fixture test reads the nine
//! `.ter` files. Those tests are `#[ignore]`d in a clean checkout and fail, not pass, when forced without the data (T-255):
//! `cargo test -p botzin-sim --test fluid_mask -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::content::{ContentPack, WaterBlock};
use botzin_sim::damage_model::WorldBox;
use botzin_sim::fluid_mask::{FluidMask, FluidParams};
use botzin_sim::hazard::{
    point_in_water_region, point_submerged, update_container, water_surface_z,
};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The MVP content pack (it carries `world_4`'s spawn spheres).
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Terrain samples per axis.
const FIELD: usize = 256;

/// A block with the fields the fluid reads.
fn block(position: [f32; 3], scale: [f32; 3]) -> WaterBlock {
    WaterBlock {
        name: "t".to_owned(),
        position,
        scale,
        liquid_type: "Lava".to_owned(),
        density: 1.0,
        viscosity: 20.0,
        wave_magnitude: 1.0,
        remove_wet_edges: false,
    }
}

/// Parameters on the stock 8-unit square.
const fn params(wave_magnitude: f32, remove_wet_edges: bool) -> FluidParams {
    FluidParams {
        wave_magnitude,
        remove_wet_edges,
        square_size: 8.0,
    }
}

/// A terrain of one raw height everywhere.
fn flat(raw: u16) -> Vec<u16> {
    vec![raw; FIELD * FIELD]
}

/// A mask of the block at world `(-960, -960)`, 128 x 128, surface 10: fluid corner 64 (square 8), 16 squares, so
/// 2 x 2 mask blocks, level `(wave / 2 + 10) x 32`.
fn small(heights: &[u16], wave: f32, edges: bool) -> Check<FluidMask> {
    Ok(FluidMask::build(
        &block([-960.0, -960.0, 0.0], [128.0, 128.0, 10.0]),
        &params(wave, edges),
        heights,
    )?)
}

#[test]
/// `bin:0x60a410`: the corner is `ftol(64 / 8 + 0.5) = 8` squares, the size `ftol(128 / 8 + 0.5) = 16` squares (already
/// a multiple of 8; no high-resolution branch). All terrain below the level `(0 x 0.5 + 10) x 32 = 320` (`bin:0x60a1a2`)
/// is wet, so all four 8-square blocks accept (`bin:0x60a2f0..0x60a34d`).
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_flat_wet_terrain_accepts_every_block_of_the_rectangle() -> Check<()> {
    let mask = small(&flat(0), 0.0, false)?;

    assert_eq!(mask.origin_squares(), (8, 8));
    assert_eq!(mask.size_squares(), (16, 16));
    assert_eq!(mask.accepted_blocks(), 4);
    // `bin:0x60abc0`: shift 6; fluid x 64 .. 191 is block 0 and 1.
    assert!(mask.accepts_fluid_space(64.0, 64.0));
    assert!(mask.accepts_fluid_space(191.9, 191.9));
    assert!(!mask.accepts_fluid_space(192.0, 64.0), "block 2 of 2");
    assert!(!mask.accepts_fluid_space(64.0, 192.0));
    Ok(())
}

#[test]
/// `bin:0x60a1a2`: a height is wet when it is below `ftol((wave x 0.5 + surface) x 32)` and not equal: with wave 1 the
/// level is `ftol(10.5 x 32) = 336`; raw 335 is wet, raw 336 is dry.
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_wet_test_is_strictly_below_the_surface_plus_half_the_wave() -> Check<()> {
    assert_eq!(small(&flat(335), 1.0, false)?.accepted_blocks(), 4);
    assert_eq!(small(&flat(336), 1.0, false)?.accepted_blocks(), 0);
    assert_eq!(small(&flat(320), 0.0, false)?.accepted_blocks(), 0);
    assert_eq!(small(&flat(319), 0.0, false)?.accepted_blocks(), 4);
    Ok(())
}

#[test]
/// `bin:0x60a1fa..0x60a2c0`: with `removeWetEdges` every wet point connected to a grid edge is dried, so a terrain wet
/// everywhere accepts nothing, and a wet pit that touches no edge keeps its blocks. The pit is grid points 11..=13 on
/// both axes (terrain squares 19..=21); a block accepts when one of its 9 x 9 points is wet (`bin:0x60a2f0`), so only
/// block (1, 1), grid 8..=16, accepts: fluid x and y 128 .. 191.
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn remove_wet_edges_dries_what_touches_the_edge() -> Check<()> {
    assert_eq!(small(&flat(0), 0.0, true)?.accepted_blocks(), 0);

    let mut heights = flat(400);
    for y in 19..=21 {
        for x in 19..=21 {
            if let Some(cell) = heights.get_mut(x + y * FIELD) {
                *cell = 0;
            }
        }
    }
    let mask = small(&heights, 0.0, true)?;

    assert_eq!(mask.accepted_blocks(), 1);
    assert!(mask.accepts_fluid_space(130.0, 130.0));
    assert!(!mask.accepts_fluid_space(100.0, 130.0), "block (0, 1)");
    assert!(!mask.accepts_fluid_space(130.0, 100.0), "block (1, 0)");
    // Without `removeWetEdges` the same terrain accepts the pit's blocks too: the dry ring is above the level.
    assert_eq!(small(&heights, 0.0, false)?.accepted_blocks(), 1);
    Ok(())
}

#[test]
/// A wet channel that reaches the edge is dried with the edge point, a pit beside it is not (four-way connection).
/// A channel along grid row 4 from grid x 0 to 6 (terrain y 12, x 8..=14) reaches the left edge; a pit at grid
/// (12, 12) is separate. With `removeWetEdges` only the pit's block (1, 1) accepts; without it the channel's block
/// (0, 0) accepts too.
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn a_wet_channel_to_the_edge_is_dried_but_a_pit_is_kept() -> Check<()> {
    let mut heights = flat(400);
    for x in 8..=14 {
        if let Some(cell) = heights.get_mut(x + 12 * FIELD) {
            *cell = 0;
        }
    }
    if let Some(cell) = heights.get_mut(20 + 20 * FIELD) {
        *cell = 0;
    }
    let dried = small(&heights, 0.0, true)?;
    let wet = small(&heights, 0.0, false)?;

    assert!(
        !dried.accepts_fluid_space(70.0, 100.0),
        "channel block (0, 0) dried"
    );
    assert!(
        dried.accepts_fluid_space(150.0, 150.0),
        "pit block (1, 1) kept"
    );
    assert!(
        wet.accepts_fluid_space(70.0, 100.0),
        "channel block (0, 0) wet"
    );
    assert_eq!(dried.accepted_blocks(), 1);
    assert_eq!(wet.accepted_blocks(), 2);
    Ok(())
}

#[test]
/// `bin:0x60abc0` has no outside-the-range test (stock `fluidSupport.cc:644` has one unless tiling): the point is
/// moved to the block origin and masked with `period - 1 = 2047`, so a point just below the origin wraps to block 31.
/// A block of 256 squares at the terrain's corner (fluid 0, 2048 wide) accepts all 32 x 32 blocks, so fluid x `-1`
/// (`(-1 - 0) & 2047 = 2047`, `>> 6 = 31`) is accepted although it is outside the rectangle; a small block rejects the
/// same wrap (block 31 is not accepted).
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_query_wraps_at_the_period() -> Check<()> {
    let full = FluidMask::build(
        &block([-1024.0, -1024.0, 0.0], [2048.0, 2048.0, 10.0]),
        &params(0.0, false),
        &flat(0),
    )?;

    assert_eq!(full.size_squares(), (256, 256));
    assert_eq!(full.accepted_blocks(), 1024);
    assert!(full.accepts_fluid_space(-1.0, 5.0), "wraps to block 31");
    assert!(full.accepts_fluid_space(2047.0, 0.0));
    assert!(
        full.accepts_fluid_space(2048.0, 0.0),
        "2048 wraps to block 0 too"
    );

    let mask = small(&flat(0), 0.0, false)?;

    assert!(
        !mask.accepts_fluid_space(63.0, 100.0),
        "block 31 is not accepted"
    );
    Ok(())
}

#[test]
/// `bin:0x60abc0` truncates toward zero (`ftol`): fluid x `191.9` is 191, block 1; `192.0` is 192, block 2. A 16-unit
/// terrain square (`fluid+0x10 == 16.0`, `bin:0x739d8c`) shifts by 7 and wraps at 4096 (`16 x 256`, `bin:0x720d70`).
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn the_shift_follows_the_square_size() -> Check<()> {
    let wide = FluidMask::build(
        &block([-1024.0, -1024.0, 0.0], [256.0, 256.0, 10.0]),
        &FluidParams {
            wave_magnitude: 0.0,
            remove_wet_edges: false,
            square_size: 16.0,
        },
        &flat(0),
    )?;

    // 256 / 16 + 0.5 = 16 squares, 2 blocks of 128 units.
    assert_eq!(wide.size_squares(), (16, 16));
    assert!(wide.accepts_fluid_space(255.0, 0.0), "block 1 at shift 7");
    assert!(!wide.accepts_fluid_space(256.0, 0.0), "block 2");
    Ok(())
}

#[test]
/// A bad terrain or square size is refused, not read.
fn bad_input_is_an_error() {
    let b = block([0.0, 0.0, 0.0], [8.0, 8.0, 1.0]);

    assert!(FluidMask::build(&b, &params(0.0, false), &[0; 4]).is_err());
    assert!(
        FluidMask::build(
            &b,
            &FluidParams {
                wave_magnitude: 0.0,
                remove_wet_edges: false,
                square_size: 0.0,
            },
            &flat(0)
        )
        .is_err()
    );
}

/// The fixture the renderer's `water-mask.test.ts` reads: the accepted blocks of every water block of every map.
const FIXTURE: &str = "packages/game-schema/fixtures/fluid-mask.nine-maps.json";

/// The accepted blocks of every water block of the content's maps, built from each map's `.ter` and content like the live
/// sim does (`TerrainWorld::from_content`); an error when a `.ter` is not unpacked under `work/` (git-ignored), so the
/// `#[ignore]`d test that calls it fails instead of passing with nothing checked (T-255).
fn fixture_value() -> Check<serde_json::Value> {
    let pack: ContentPack = serde_json::from_str(CONTENT)?;
    let mut maps = serde_json::Map::new();

    for (id, map) in &pack.maps {
        let Some(terrain) = &map.terrain else {
            continue;
        };
        let path = root().join(format!("work/assets/data/missions/{id}.ter"));
        let ter = botzin_terrain::parse(&fs::read(path)?)?;
        let world = TerrainWorld::from_content(&ter, map)?;
        let mut blocks = Vec::new();

        for (block, mask) in map.water.iter().zip(world.fluid_masks()) {
            let (squares_x, squares_y) = mask.size_squares();
            let (origin_x, origin_y) = mask.origin_squares();
            let rows: Vec<String> = mask
                .accepted_rows()
                .iter()
                .map(|row| row.iter().map(|bit| if *bit { '1' } else { '0' }).collect())
                .collect();

            blocks.push(serde_json::json!({
                "name": block.name,
                "rows": rows,
                "squareX0": origin_x,
                "squareY0": origin_y,
                "squaresX": squares_x,
                "squaresY": squares_y,
            }));
        }
        let _ = maps.insert(
            id.clone(),
            serde_json::json!({ "squareSize": terrain.square_size, "water": blocks }),
        );
    }
    Ok(serde_json::Value::Object(maps))
}

#[test]
#[ignore = "reads the nine .ter files from work/ (git-ignored)"]
/// T-243: the committed fixture is what `FluidMask` builds for every water block of every map (T-227's rule over each
/// map's `.ter`). `BOTZIN_WRITE_FIXTURE=1` rewrites it (then run prettier on the file); the renderer's
/// `water-mask.test.ts` asserts that `fluidAcceptedBlocks` gives the same blocks. `#[ignore]`d where the `.ter` files
/// are not unpacked under `work/`, and fails there when forced (T-255).
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertion is the test; the Result only carries setup failures"
)]
fn the_shared_fixture_holds_every_water_block_the_sim_builds() -> Check<()> {
    let value = fixture_value()?;
    let path = root().join(FIXTURE);

    if std::env::var_os("BOTZIN_WRITE_FIXTURE").is_some() {
        fs::write(
            &path,
            format!("{}\n", serde_json::to_string_pretty(&value)?),
        )?;
    }

    let committed: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path)?)?;

    assert_eq!(
        committed, value,
        "{FIXTURE} is stale: rerun with BOTZIN_WRITE_FIXTURE=1"
    );
    Ok(())
}

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The `field = "value";` lines of the mission object whose header line is `new <header> {`, up to its `};`.
fn mission_object(text: &str, header: &str) -> Check<HashMap<String, String>> {
    let opening = format!("new {header} {{");
    let mut fields = HashMap::new();

    for line in text
        .lines()
        .skip_while(|line| line.trim() != opening)
        .skip(1)
    {
        let line = line.trim();

        if line == "};" {
            return Ok(fields);
        }
        if let Some((key, value)) = line.split_once(" = ") {
            let _ = fields.insert(
                key.to_owned(),
                value.trim_end_matches(';').trim_matches('"').to_owned(),
            );
        }
    }
    Err(format!("no object {header}").into())
}

/// The content's `world_4` and the terrain world built from it and `world_4.ter`.
fn world_4() -> Check<(ContentPack, TerrainWorld)> {
    let pack: ContentPack = serde_json::from_str(CONTENT)?;
    let map = pack
        .maps
        .get("world_4")
        .ok_or("no world_4 in the content")?;
    let ter = botzin_terrain::parse(&fs::read(
        root().join("work/assets/data/missions/world_4.ter"),
    )?)?;
    let world = TerrainWorld::from_content(&ter, map)?;

    Ok((pack, world))
}

/// A water block of `world_4` and its mask, as the live sim holds them.
fn world_4_mask<'a>(
    pack: &'a ContentPack,
    world: &'a TerrainWorld,
    name: &str,
) -> Check<(&'a WaterBlock, &'a FluidMask)> {
    let map = pack.maps.get("world_4").ok_or("no world_4")?;
    let index = map
        .water
        .iter()
        .position(|block| block.name == name)
        .ok_or("no such block")?;

    Ok((
        map.water.get(index).ok_or("block")?,
        world.fluid_masks().get(index).ok_or("no mask")?,
    ))
}

#[test]
#[ignore = "reads world_4.ter and the decompiled mission from work/"]
/// `world_4` `Magma_2` (`world_4.mis:547-576`): 128 x 128 at `0 -288 221.504`, scale z 40 (surface 261.504),
/// `removeWetEdges 1`, `waveMagnitude 1`. The rectangle is world x 0 .. 128, y -288 .. -160; the mask accepts one 64 x 64
/// block of it, x 0 .. 64 and y -288 .. -224, which holds the volcano's `ParticleEmitterNode` (`:578`, x 42.7, y -256).
/// The two `spawnpoint_9` spheres (`:191` at `20.6971 -188.13 249.504`, `:296` at `59.7791 -194.464 239.498`, radius 5)
/// lie in the rectangle and under the surface, but outside the accepted block, so neither is lava (`isPointValid`
/// accepts them); the rectangle alone would refuse every point of both. `Magma_1` (surface 192) is below them.
#[expect(
    clippy::panic_in_result_fn,
    reason = "the assertions are the test; the Result only carries setup failures"
)]
fn world_4_magma_2_covers_only_the_crater_and_spares_the_spawn_spheres() -> Check<()> {
    let (pack, world) = world_4()?;
    let (block, mask) = world_4_mask(&pack, &world, "Magma_2")?;
    let (big, big_mask) = world_4_mask(&pack, &world, "Magma_1")?;
    let map = pack.maps.get("world_4").ok_or("no world_4")?;
    let text =
        fs::read_to_string(root().join("work/scripts/decompiled/base/data/missions/world_4.mis"))?;
    let fields = mission_object(&text, "WaterBlock(Magma_2)")?;

    // The content carries the mission's two fluid fields (`world_4.mis:558`, `:573`).
    assert_eq!(fields.get("waveMagnitude").map(String::as_str), Some("1"));
    assert_eq!(fields.get("removeWetEdges").map(String::as_str), Some("1"));
    assert!((block.wave_magnitude - 1.0).abs() < f32::EPSILON);
    assert!(block.remove_wet_edges);
    assert!(!big.remove_wet_edges, "Magma_1: removeWetEdges 0 (`:541`)");

    assert!((water_surface_z(block) - 261.504).abs() < 1e-3);
    assert_eq!(mask.accepted_blocks(), 1);
    for gy in 0..16_u8 {
        for gx in 0..16_u8 {
            let x = f32::from(gx) * 8.0 + 4.0;
            let y = -288.0 + f32::from(gy) * 8.0 + 4.0;
            let crater = x < 64.0 && y < -224.0;

            assert_eq!(mask.accepts([x, y, 0.0]), crater, "sample {x} {y}");
        }
    }
    assert!(mask.accepts([42.7028, -255.98, 250.0]), "the volcano");

    let spheres: Vec<_> = map
        .spawns
        .iter()
        .filter(|s| s.name == "spawnpoint_9")
        .collect();

    assert_eq!(spheres.len(), 2);
    for sphere in spheres {
        let [x, y, z] = sphere.position;
        let steps = 20_i16;

        for i in -steps..=steps {
            for j in -steps..=steps {
                let dx = f32::from(i) * sphere.radius / f32::from(steps);
                let dy = f32::from(j) * sphere.radius / f32::from(steps);
                let point = [x + dx, y + dy, z];

                if dx * dx + dy * dy > sphere.radius * sphere.radius {
                    continue;
                }
                assert!(point_in_water_region(block, point), "inside the rectangle");
                assert!(
                    !point_submerged(block, Some(mask), point),
                    "Magma_2 spares {point:?}"
                );
                assert!(
                    !point_submerged(big, Some(big_mask), point),
                    "Magma_1 is below {point:?}"
                );
            }
        }
    }

    // The live rule (`update_container`, which the movement tick calls with the world's masks): a bot in the crater is
    // in lava, one on a `spawnpoint_9` sphere is not, though the rectangle holds both.
    let armor = &pack.bots.values().next().ok_or("no bot")?.armor;
    let size = armor.bounding_box;
    let (crater, liquid) = update_container(
        map,
        world.fluid_masks(),
        armor,
        &WorldBox::player([30.0, -260.0, 250.0], size),
    );
    let (spawn, none) = update_container(
        map,
        world.fluid_masks(),
        armor,
        &WorldBox::player([20.6971, -188.13, 249.504], size),
    );

    assert_eq!(liquid, Some("Lava"));
    assert!(crater.coverage > 0.0);
    assert_eq!(none, None);
    assert!(spawn.coverage.abs() < f32::EPSILON);
    Ok(())
}
