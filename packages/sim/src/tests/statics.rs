//! T-064: statics in the world query, over synthetic shapes (the committed half; `tests/statics.rs` replays the
//! original shapes). A box collision mesh is the same data as a `Collision-1` detail of an original DTS file, written by
//! [`botzin_dts_collision::fixture`], so the reader, the placement, the ray cast, the spawn placement and the
//! C-ABI blob all run without an original file.

use botzin_dts_collision::fixture::BoxShape;
use botzin_game_schema::content::{ContentPack, MapDef, TsStatic};
use botzin_game_schema::state::MatchState;
use botzin_terrain::{CELLS, parse};
use rmpv::Value;

use super::harness::{config, content, setups};
use crate::ffi::Session;
use crate::setup::start_match;
use crate::statics_world::{ShapeLibrary, StaticsError, StaticsWorld};
use crate::terrain_world::TerrainWorld;
use crate::world::WorldQuery;

/// The key the synthetic static names.
const KEY: &str = "scene/slab.dts";

/// The lobby document of seed `[1, 2]`, as the game's setup names it.
const SETUP: &str = r#"{"mapId":"world_1","seed":[1,2],"settings":{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}]}"#;

/// A slab 1000 x 1000 wide whose top is at `z = 0` in shape space (so `z = 60` placed at height 60), 10 thick.
fn slab() -> BoxShape {
    BoxShape::new([-500.0, -500.0, -10.0], [500.0, 500.0, 0.0])
}

/// The content with one static, the slab, at height 60 under the whole map.
pub(super) fn slab_content() -> ContentPack {
    let mut pack = content();

    pack.maps.get_mut("world_1").unwrap().statics = vec![TsStatic {
        name: Some("slab".to_owned()),
        shape: KEY.to_owned(),
        position: [0.0, 0.0, 60.0],
        rotation: [0.0, 0.0, 1.0, 0.0],
        scale: [1.0; 3],
    }];
    pack
}

/// A flat `.ter` v3 file: every height 0, one material.
fn flat_terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, CELLS));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// The terrain object of `map`.
pub(super) fn terrain(map: &MapDef) -> TerrainWorld {
    TerrainWorld::from_content(&parse(&flat_terrain()).unwrap(), map).unwrap()
}

/// The shape blob of the shell: a `MessagePack` map of key to bytes.
fn blob(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let map = entries
        .iter()
        .map(|(key, bytes)| (Value::from(*key), Value::Binary(bytes.clone())))
        .collect();
    let mut out = Vec::new();

    rmpv::encode::write_value(&mut out, &Value::Map(map)).unwrap();
    out
}

/// Every bot's height after the match of seed `[1, 2]` starts in `world`.
fn spawn_heights(pack: &ContentPack, world: &dyn WorldQuery) -> Vec<f32> {
    let (state, _) = start_match(pack, world, &config([1, 2]), &setups(&[1, 2])).unwrap();

    state.bots.iter().map(|bot| bot.position[2]).collect()
}

/// The bots' heights of a session's state.
fn heights(state: &MatchState) -> Vec<f32> {
    state.bots.iter().map(|bot| bot.position[2]).collect()
}

/// The world with the slab.
pub(super) fn slab_world(pack: &ContentPack) -> StaticsWorld {
    let library = ShapeLibrary::from_blob(&blob(&[(KEY, slab().bytes())])).unwrap();

    StaticsWorld::from_content(
        terrain(&pack.maps["world_1"]),
        &pack.maps["world_1"],
        &library,
    )
    .unwrap()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A static emits the twelve triangles of its box mesh instead of reconstructed hull faces (`bin:0x4e05d0`).
fn static_movement_uses_mesh_triangles() {
    let world = slab_world(&slab_content());
    let polys = world
        .collision_polygons([-1.0, -1.0, 49.0], [1.0, 1.0, 61.0])
        .unwrap();
    let mesh: Vec<_> = polys.iter().filter(|poly| poly.is_static).collect();
    assert_eq!(mesh.len(), 12);
    assert!(mesh.iter().all(|poly| poly.vertices.len() == 3));
    assert_eq!(mesh.iter().filter(|poly| poly.normal[2] > 0.99).count(), 2);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A segment through the static hits its collision box top (`TSStatic::castRay` over `Collision-1`); the terrain
/// under it (height 0) is further along, so the static answers first; a segment beside the slab misses it.
fn a_segment_through_a_static_hits_its_hull() {
    let pack = slab_content();
    let world = slab_world(&pack);

    assert_eq!(world.statics().len(), 1);
    let hit = world
        .cast_segment([10.0, 20.0, 100.0], [10.0, 20.0, -10.0])
        .unwrap();

    assert!(
        (hit[2] - 60.0).abs() < 1e-3 && (hit[0] - 10.0).abs() < 1e-3,
        "{hit:?}"
    );
    let beside = world.cast_segment([600.0, 0.0, 100.0], [600.0, 0.0, 20.0]);

    assert!(beside.is_none(), "{beside:?}");
    // Starting under the top plane, inside the slab, a downward segment finds only the terrain (stock reports
    // entering hulls only).
    let inside = world
        .cast_segment([10.0, 20.0, 55.0], [10.0, 20.0, -10.0])
        .unwrap();

    assert!(inside[2].abs() < 1e-3, "{inside:?}");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Spawn placement drops each bot onto the static: its height is the slab's top plus the spawn offset 1.0
/// (`script:base/server/game.cs:644`); with no statics the bots keep their spheres' heights.
fn spawns_stand_on_a_static() {
    let pack = slab_content();
    let with = spawn_heights(&pack, &slab_world(&pack));
    let without = spawn_heights(
        &pack,
        &StaticsWorld::terrain_only(terrain(&pack.maps["world_1"])),
    );

    assert_eq!(with.len(), 2);
    assert!(with.iter().all(|z| (z - 61.0).abs() < 1e-3), "{with:?}");
    assert!(
        without.iter().all(|z| (z - 61.0).abs() > 0.5),
        "{without:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The C-ABI blob: with the shapes the session's bots stand on the slab; an empty blob leaves the statics out;
/// a blob that is not a map, a shape that does not parse and a static whose shape is missing are refused with
/// error 14.
fn the_session_takes_the_shapes_as_a_blob() {
    let json = serde_json::to_vec(&slab_content()).unwrap();
    let terrain = flat_terrain();
    let good = blob(&[(KEY, slab().bytes())]);
    let with = Session::create_with_shapes(&json, &terrain, SETUP.as_bytes(), &good);

    assert_eq!(with.error(), 0);
    assert!(
        heights(with.state().unwrap())
            .iter()
            .all(|z| (z - 61.0).abs() < 1e-3)
    );
    let bare = Session::create_with_shapes(&json, &terrain, SETUP.as_bytes(), &[]);

    assert_eq!(bare.error(), 0);
    assert!(
        heights(bare.state().unwrap())
            .iter()
            .all(|z| (z - 61.0).abs() > 0.5)
    );
    for refused in [
        vec![0xc1],
        blob(&[(KEY, vec![1, 2, 3])]),
        blob(&[("scene/other.dts", slab().bytes())]),
    ] {
        let session = Session::create_with_shapes(&json, &terrain, SETUP.as_bytes(), &refused);

        assert_eq!(session.error(), 14, "{refused:?}");
    }
    // A rollback session takes the same blob.
    let net = Session::create_net_with_shapes(&json, &terrain, SETUP.as_bytes(), &good, 0);

    assert_eq!(net.error(), 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The library refuses what it cannot place: a missing shape, and a static with a zero scale.
fn the_library_refuses_what_it_cannot_place() {
    let mut pack = slab_content();
    let map = pack.maps["world_1"].clone();
    let empty = ShapeLibrary::default();

    assert_eq!(
        StaticsWorld::from_content(terrain(&map), &map, &empty).unwrap_err(),
        StaticsError::MissingShape(KEY.to_owned())
    );
    pack.maps.get_mut("world_1").unwrap().statics[0].scale = [1.0, 0.0, 1.0];
    let library = ShapeLibrary::from_blob(&blob(&[(KEY, slab().bytes())])).unwrap();
    let map = &pack.maps["world_1"];

    assert_eq!(
        StaticsWorld::from_content(terrain(map), map, &library).unwrap_err(),
        StaticsError::Placement("slab".to_owned())
    );
}
