//! T-228 phase B: the interior collision document the validator holds (INV-NET-010).
//!
//! The first group runs anywhere: refusals, the blob keys and the routing. The second group reads the original DIF files
//! from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety, spec: docs/specs/release/versions.md#static-release-staging), so it runs on the host only and is `#[ignore]`d in
//! a clean checkout: `cargo test -p botzin-sim-derive interior -- --ignored`.

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::content::ContentPack;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::world::WorldQuery;

use crate::docs::{Originals, blob_keys, decode_blob, derive, is_interior_key, shape_keys};
use crate::interior::{InteriorDeriveError, derive_interior, verify_interior};

/// The content pack the committed fixture holds.
const CONTENT: &str = include_str!("../../../packages/game-schema/fixtures/content.mvp.json");

/// Every DIF the missions place.
const FILES: [&str; 7] = [
    "buildings/platform/platform.dif",
    "buildings/pier/pier.dif",
    "spacemap.dif",
    "buildings/building_a/bda.dif",
    "buildings/building_b/bdb.dif",
    "buildings/building_c/bdc.dif",
    "buildings/building_d/bdd.dif",
];

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The original bytes of an interior.
fn original(key: &str) -> Vec<u8> {
    fs::read(root().join("work/assets/data/interiors").join(key)).unwrap()
}

/// A file that is not a DIF, and a DIF with no detail level, are refused with the right error.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn what_is_not_an_interior_is_refused() {
    assert!(matches!(
        derive_interior(b"not a dif"),
        Err(InteriorDeriveError::Original(_))
    ));
    // Version 44, no preview, six empty vectors, no vehicle block, no entities: a valid resource with no detail level.
    let mut empty = 44_u32.to_le_bytes().to_vec();

    empty.push(0);
    empty.extend_from_slice(&[0; 24]);
    empty.extend_from_slice(&[0; 8]);
    assert!(matches!(
        derive_interior(&empty),
        Err(InteriorDeriveError::Tables(_))
    ));
    assert!(matches!(
        verify_interior(&empty, b"BZIC"),
        Err(InteriorDeriveError::Tables(_))
    ));
}

/// The blob of a map holds its statics' shapes and then its interiors, each once; the shapes stay the statics' alone.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_blob_keys_add_the_interiors() {
    let content = br#"{"maps":{"m":{"statics":[{"shape":"a.dts"},{"shape":"a.dts"}],"interiors":[{"interior":"b/x.dif"},{"interior":"b/y.DIF"},{"interior":"b/x.dif"}]},"n":{"statics":[]}}}"#;

    assert_eq!(shape_keys(content, "m").unwrap(), ["a.dts"]);
    assert_eq!(
        blob_keys(content, "m").unwrap(),
        ["a.dts", "b/x.dif", "b/y.DIF"]
    );
    assert_eq!(blob_keys(content, "n").unwrap(), Vec::<String>::new());
    assert!(is_interior_key("b/y.DIF") && !is_interior_key("a.dts") && !is_interior_key("dif"));
    // The committed content: metalworld_2 names the two buildings its five instances use.
    let pack = CONTENT.as_bytes();

    assert_eq!(
        blob_keys(pack, "metalworld_2").unwrap(),
        ["buildings/platform/platform.dif", "buildings/pier/pier.dif"]
    );
}

/// Every DIF reduces, the document is under half the original, holds no embedded image, and reads back to the
/// original's tables with equal hull polygons, hull queries and casts (the check `derive` runs).
#[test]
#[ignore = "reads the original DIF files from work/ (git-ignored)"]
fn every_dif_derives_and_verifies() {
    let mut total = 0;

    for key in FILES {
        let bytes = original(key);
        let derived = derive_interior(&bytes).unwrap();
        let polygons = verify_interior(&bytes, &derived).unwrap();

        assert!(
            derived.len() * 2 < bytes.len(),
            "{key}: {} of {} bytes",
            derived.len(),
            bytes.len()
        );
        assert!(
            !derived.windows(4).any(|window| window == b"\x89PNG"),
            "{key}: an image is left"
        );
        assert!(polygons > 0);
        total += polygons;
    }
    assert!(total > 30_000, "{total} polygons");
}

/// A document with one table value changed is caught: a plane, a BSP child, a hull string byte and a bin each break the
/// check, so the validator cannot be handed collision data that is not the original's.
#[test]
#[ignore = "reads the original DIF files from work/ (git-ignored)"]
fn a_changed_document_fails_verification() {
    let bytes = original("buildings/platform/platform.dif");
    let derived = derive_interior(&bytes).unwrap();

    for at in [40, derived.len() / 3, derived.len() / 2, derived.len() - 9] {
        let mut broken = derived.clone();

        if let Some(byte) = broken.get_mut(at) {
            *byte ^= 0x40;
        }
        assert!(
            verify_interior(&bytes, &broken).is_err(),
            "byte {at} changed unnoticed"
        );
    }
    assert!(verify_interior(&bytes, &derived[..derived.len() - 1]).is_err());
}

/// End to end for `metalworld_2`: `derive` reduces the terrain and both buildings, and a world built from the derived
/// documents answers the spawn casts exactly as the one built from the originals does.
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
fn the_derived_world_answers_like_the_original() {
    let pack: ContentPack = serde_json::from_str(CONTENT).unwrap();
    let map = &pack.maps["metalworld_2"];
    let terrain_bytes = fs::read(
        root()
            .join("work/assets/data/missions")
            .join(map.terrain_file.as_deref().unwrap()),
    )
    .unwrap();
    let keys = blob_keys(CONTENT.as_bytes(), "metalworld_2").unwrap();
    let shapes: Vec<(String, Vec<u8>)> = keys
        .iter()
        .map(|key| (key.clone(), original(key)))
        .collect();
    let derived = derive(&Originals {
        content: CONTENT.as_bytes().to_vec(),
        terrain: terrain_bytes.clone(),
        shapes: shapes.clone(),
    })
    .unwrap();
    let blob = decode_blob(&derived.shapes).unwrap();

    for (key, bytes) in &shapes {
        assert!(blob[key].len() * 2 < bytes.len());
    }
    let build = |terrain: &[u8], files: &[(String, Vec<u8>)]| {
        let terrain =
            TerrainWorld::from_content(&botzin_terrain::parse(terrain).unwrap(), map).unwrap();
        let library =
            ShapeLibrary::parse(files.iter().map(|(k, b)| (k.as_str(), b.as_slice()))).unwrap();

        StaticsWorld::from_content(terrain, map, &library).unwrap()
    };
    let from_originals = build(&terrain_bytes, &shapes);
    let from_derived = build(
        &derived.terrain,
        &blob.into_iter().collect::<Vec<(String, Vec<u8>)>>(),
    );
    let mut hits = 0;

    for sphere in &map.spawns {
        let [px, py, pz] = sphere.position;
        let from = [px, py, pz + sphere.radius.floor()];
        let to = [px, py, pz - (sphere.radius * 8.0).floor()];
        let before = from_originals.cast_hit(from, to);
        let after = from_derived.cast_hit(from, to);

        assert_eq!(before.is_some(), after.is_some(), "{}", sphere.name);
        if let (Some(first), Some(second)) = (before, after) {
            assert_eq!(first.t.to_bits(), second.t.to_bits(), "{}", sphere.name);
            assert_eq!(
                first.normal.map(f32::to_bits),
                second.normal.map(f32::to_bits)
            );
            hits += 1;
        }
        let low = [px - 1.0, py - 1.0, pz - 9.0];
        let high = [px + 1.0, py + 1.0, pz + 2.0];

        assert_eq!(
            from_originals.collision_polygons(low, high),
            from_derived.collision_polygons(low, high),
            "{}",
            sphere.name
        );
    }
    assert_eq!(hits, map.spawns.len());
}

/// The checks behind one interior map's validator test (INV-NET-010), the `tests.rs` pattern for a map with interiors:
/// derives the documents from the original `ter`, the statics' shapes and the interiors' DIF files, verifies each
/// against its original, records a 4000-tick match on native peers and on `.wasm` peers (the shipped module), and
/// validates every replay over the derived documents with both engines. `shipped` is the number of blob entries
/// expected.
#[cfg(not(target_arch = "wasm32"))]
fn check_interior_map(map_id: &str, terrain: Option<&str>, shipped: usize) {
    use botzin_validator::docs::{Documents, sha256_hex};
    use botzin_validator::engine::NativeEngine;
    use botzin_validator::host::{WasmEngine, WasmModule};
    use botzin_validator::replay::decode_replay;
    use botzin_validator::validate::validate;
    use botzin_validator::verdict::Verdict;

    use crate::docs::derive_for_map;
    use crate::record::{record, record_wasm};
    use crate::verify::verify_terrain;

    let content = CONTENT.as_bytes().to_vec();
    let shapes: Vec<(String, Vec<u8>)> = blob_keys(&content, map_id)
        .unwrap()
        .into_iter()
        .map(|key| {
            let dir = if is_interior_key(&key) {
                "interiors"
            } else {
                "shapes"
            };
            let from = root().join("work/assets/data").join(dir);
            let bytes = fs::read(crate::cli::original_path(&from, &key)).unwrap();

            (key, bytes)
        })
        .collect();
    let terrain_bytes = terrain.map_or_else(Vec::new, |file| {
        fs::read(root().join("work/assets/data/missions").join(file)).unwrap()
    });
    let originals = Originals {
        content,
        terrain: terrain_bytes,
        shapes,
    };
    let derived = derive_for_map(&originals, map_id).unwrap();

    assert_eq!(
        verify_terrain(&originals.terrain, &derived.terrain).unwrap(),
        if terrain.is_some() { 256 * 256 } else { 0 }
    );
    let blob = decode_blob(&derived.shapes).unwrap();

    assert_eq!(blob.len(), shipped);
    for (key, bytes) in &originals.shapes {
        if is_interior_key(key) {
            assert!(verify_interior(bytes, &blob[key]).unwrap() > 0, "{key}");
        }
    }
    let ticks = 4000;
    let wasm = fs::read(root().join("packages/sim/dist/botzin_sim.wasm")).unwrap();
    let build = sha256_hex(&wasm);
    let native = record(&originals, map_id, &build, [2, 3], ticks).unwrap();
    let browser = record_wasm(&originals, map_id, &wasm, [2, 3], ticks).unwrap();

    for peer in 0..2 {
        assert_eq!(native.hashes[peer].len(), ticks as usize);
        assert_eq!(native.hashes[peer], browser.hashes[peer], "peer {peer}");
    }
    let docs = Documents {
        content: &derived.content,
        terrain: &derived.terrain,
        shapes: &derived.shapes,
    };
    let module = WasmModule::compile(&wasm).unwrap();

    for replay in native.replays.iter().chain(&browser.replays) {
        assert!(
            decode_replay(replay)
                .unwrap()
                .setup
                .contains(&format!(r#""mapId":"{map_id}""#))
        );
        let verdict = validate(
            &mut WasmEngine::instantiate(&module).unwrap(),
            &derived.manifest,
            &docs,
            replay,
        );

        assert!(matches!(verdict, Verdict::Valid(_)), "{verdict}");
    }
    for replay in &native.replays {
        let verdict = validate(
            &mut NativeEngine::new(&build),
            &derived.manifest,
            &docs,
            replay,
        );

        assert!(matches!(verdict, Verdict::Valid(_)), "{verdict}");
    }
}

/// T-228 for `metalworld_2`: five `InteriorInstance`s of two DIF files (`platform.dif` x3, `pier.dif` x2,
/// `metalworld_2.mis:563-597`) and no `TSStatic`. The 14 spawns stand on them, a 4000-tick match runs on native and
/// `.wasm` peers with the same confirmed hash at every tick, and both validators accept the replays over the derived
/// documents, which hold only the two collision documents.
#[cfg(not(target_arch = "wasm32"))]
#[test]
#[ignore = "reads the original DIF and TER files from work/ (git-ignored)"]
fn metalworld_2_derives_and_its_replays_validate() {
    check_interior_map("metalworld_2", Some("metalworld_2.ter"), 2);
}

/// T-228 for `deadcolony`: eight scaled interiors (`bda`, `bdb`, `bdc`, `bdd`; scale 0.5 to 1), two `TSStatic`s, and (T-230)
/// the two `fxShapeReplicator`s' shapes, `rock1.dts` and `little_rocks.dts`: the server's 100 `rocks` collide, so the 4000-tick
/// match and the validators run over them.
#[cfg(not(target_arch = "wasm32"))]
#[test]
#[ignore = "reads the original DIF, DTS and TER files from work/ (git-ignored)"]
fn deadcolony_derives_and_its_replays_validate() {
    check_interior_map("deadcolony", Some("deadcolony.ter"), 7);
}

/// T-239: interior-only maps omit `terrain` and `terrainFile`, derive an empty `terrain.ter` hashed in the manifest,
/// refuse non-empty terrain bytes, and terrain maps refuse empty terrain bytes.
#[test]
fn interior_only_map_derives_empty_terrain_and_refuses_mismatch() {
    use botzin_validator::docs::sha256_hex;

    use crate::docs::{derive_for_map, map_has_terrain};
    use crate::verify::verify_terrain;

    assert!(map_has_terrain(CONTENT.as_bytes(), "world_1").unwrap());
    assert!(!map_has_terrain(CONTENT.as_bytes(), "world_2").unwrap());
    assert_eq!(verify_terrain(b"", b"").unwrap(), 0);
    assert!(verify_terrain(b"", b"x").is_err());
    assert!(verify_terrain(b"x", b"").is_err());

    let space = crate::synthetic::originals_of("world_2").unwrap();
    assert_eq!(space.terrain.len(), 0);
    let derived = derive_for_map(&space, "world_2").unwrap();
    assert_eq!(derived.terrain.len(), 0);
    let empty_hash = sha256_hex(b"");
    assert_eq!(derived.manifest.terrain.source_sha256, empty_hash);
    assert_eq!(derived.manifest.terrain.sha256, empty_hash);

    // Interior-only map rejects non-empty terrain bytes.
    let bad_space = Originals {
        content: space.content.clone(),
        terrain: crate::synthetic::terrain(),
        shapes: space.shapes.clone(),
    };
    assert!(derive_for_map(&bad_space, "world_2").is_err());

    // Terrain map rejects empty terrain bytes.
    let mut bad_world_1 = crate::synthetic::originals().unwrap();
    bad_world_1.terrain.clear();
    assert!(derive_for_map(&bad_world_1, "world_1").is_err());
}

/// T-239 for `world_2` (native engine): derives `spacemap.dif`, `station_blocks.dts` and `station_part.dts` with an
/// empty `terrain.ter`, verifies every collision document, records a 4000-tick match on native peers and validates both
/// replays over the derived documents (does not require a rebuilt `botzin_sim.wasm`).
#[cfg(not(target_arch = "wasm32"))]
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
fn world_2_derives_and_its_native_replays_validate() {
    use botzin_validator::docs::{Documents, sha256_hex};
    use botzin_validator::engine::NativeEngine;
    use botzin_validator::replay::decode_replay;
    use botzin_validator::validate::validate;
    use botzin_validator::verdict::Verdict;

    use crate::docs::derive_for_map;
    use crate::record::record;
    use crate::verify::{verify_shape, verify_terrain};

    let content = CONTENT.as_bytes().to_vec();
    let shapes: Vec<(String, Vec<u8>)> = blob_keys(&content, "world_2")
        .unwrap()
        .into_iter()
        .map(|key| {
            let dir = if is_interior_key(&key) {
                "interiors"
            } else {
                "shapes"
            };
            let from = root().join("work/assets/data").join(dir);
            let bytes = fs::read(crate::cli::original_path(&from, &key)).unwrap();

            (key, bytes)
        })
        .collect();
    let originals = Originals {
        content,
        terrain: Vec::new(),
        shapes,
    };
    let derived = derive_for_map(&originals, "world_2").unwrap();

    assert_eq!(derived.terrain.len(), 0);
    assert_eq!(
        verify_terrain(&originals.terrain, &derived.terrain).unwrap(),
        0
    );
    let blob = decode_blob(&derived.shapes).unwrap();

    assert_eq!(blob.len(), 3);
    for (key, bytes) in &originals.shapes {
        if is_interior_key(key) {
            assert!(verify_interior(bytes, &blob[key]).unwrap() > 0, "{key}");
        } else {
            assert!(verify_shape(bytes, &blob[key]).unwrap() > 0, "{key}");
        }
    }
    let build = sha256_hex(b"world_2-native-build");
    let ticks = 4000;
    let native = record(&originals, "world_2", &build, [2, 3], ticks).unwrap();

    assert_eq!(native.hashes[0].len(), ticks as usize);
    assert_eq!(native.hashes[0], native.hashes[1]);
    let docs = Documents {
        content: &derived.content,
        terrain: &derived.terrain,
        shapes: &derived.shapes,
    };
    for replay in &native.replays {
        assert!(
            decode_replay(replay)
                .unwrap()
                .setup
                .contains(r#""mapId":"world_2""#)
        );
        let verdict = validate(
            &mut NativeEngine::new(&build),
            &derived.manifest,
            &docs,
            replay,
        );

        assert!(matches!(verdict, Verdict::Valid(_)), "{verdict}");
    }
}

/// T-239 for `world_2`: one `InteriorInstance` (`spacemap.dif`), 33 `TSStatic`s (`station_blocks.dts`,
/// `station_part.dts`), no terrain (`terrain.ter` empty), `KillTrigger(DeepSpace)` and `PhysicalZone(gravityMod 0.4)`.
/// Runs native and `.wasm` peers and validates with both engines (requires `botzin_sim.wasm` built with schema v10).
#[cfg(not(target_arch = "wasm32"))]
#[test]
#[ignore = "reads the original DIF and DTS files from work/ (git-ignored)"]
fn world_2_derives_and_its_replays_validate() {
    check_interior_map("world_2", None, 3);
}
