//! Oracle tests for T-135 (ADR 0020, Decision 7, row C), over synthetic documents (no original file): the derived
//! documents read as the originals do, the validator accepts both peers' replays, rejects every case of the tamper
//! set with the exact verdict and tick, and its own loop allocates nothing. Native only: the sim itself runs under
//! WebAssembly in `botzin-sim`'s own tests and in the `.wasm` validator's Bun test.

#![cfg(not(target_arch = "wasm32"))]

use std::sync::OnceLock;

use allocation_counter::measure;
use botzin_dts_collision::fixture::BoxShape;
use botzin_game_schema::input::ClientInput;
use botzin_validator::docs::{Documents, Manifest};
use botzin_validator::engine::{Engine, NativeEngine};
use botzin_validator::replay::decode_replay;
use botzin_validator::validate::{resimulate, validate};
use botzin_validator::verdict::{DocKind, Outcome, Reason, Verdict};

use crate::docs::{Derived, Originals, derive};
use crate::record::{Recorded, record};
use crate::synthetic;
use crate::tamper::{Case, tamper_set};
use crate::terrain::derive_terrain;
use crate::verify::{verify_shape, verify_terrain};

/// The build id the synthetic replays name.
const BUILD: &str = "native-test";
/// Ticks of the recorded match: enough turns for an aimed run and a shot.
const TICKS: u32 = 4000;

/// A recorded synthetic match.
struct World {
    /// The documents the peers played with.
    originals: Originals,
    /// What the validator holds.
    derived: Derived,
    /// The match.
    recorded: Recorded,
    /// The tamper set built from peer 0's replay.
    cases: Vec<Case>,
}

/// The match, recorded once for every test.
fn world() -> &'static World {
    static WORLD: OnceLock<World> = OnceLock::new();

    WORLD.get_or_init(|| {
        let originals = synthetic::originals().unwrap();
        let derived = derive(&originals).unwrap();
        let recorded = record(&originals, "world_1", BUILD, [2, 3], TICKS).unwrap();
        let cases = tamper_set(recorded.replays.first().unwrap()).unwrap();

        World {
            originals,
            derived,
            recorded,
            cases,
        }
    })
}

/// The derived documents a case validates against: a copy with its one corrupted byte flipped, if it has one.
struct Held {
    /// The content pack.
    content: Vec<u8>,
    /// The terrain.
    terrain: Vec<u8>,
    /// The shapes.
    shapes: Vec<u8>,
}

impl Held {
    /// Borrows the three documents.
    fn documents(&self) -> Documents<'_> {
        Documents {
            content: &self.content,
            terrain: &self.terrain,
            shapes: &self.shapes,
        }
    }
}

/// Copies the derived documents and flips the byte `case` corrupts.
fn held_documents(derived: &Derived, case: &Case) -> Held {
    let mut held = Held {
        content: derived.content.clone(),
        terrain: derived.terrain.clone(),
        shapes: derived.shapes.clone(),
    };

    if let Some(corruption) = case.corruption {
        let bytes = match corruption.doc {
            DocKind::Content => &mut held.content,
            DocKind::Terrain => &mut held.terrain,
            DocKind::Shapes => &mut held.shapes,
        };
        if bytes.is_empty() {
            bytes.push(0x01);
        } else {
            let at = corruption.offset % bytes.len();

            bytes[at] ^= 0x01;
        }
    }
    held
}

/// Validates `replay` over `derived` documents on a fresh native engine.
fn run(manifest: &Manifest, docs: &Documents<'_>, replay: &[u8]) -> Verdict {
    validate(&mut NativeEngine::new(BUILD), manifest, docs, replay)
}

#[test]
/// The derived terrain keeps every height and drops everything else, for a terrain that is not flat.
fn the_derived_terrain_keeps_the_heights_only() {
    let mut original = synthetic::terrain();

    for (index, height) in original[1..=256 * 256 * 2]
        .as_chunks_mut::<2>()
        .0
        .iter_mut()
        .enumerate()
    {
        height.copy_from_slice(&u16::try_from((index * 37) % 3000).unwrap().to_le_bytes());
    }
    let derived = derive_terrain(&original).unwrap();

    assert_eq!(verify_terrain(&original, &derived).unwrap(), 256 * 256);
    assert_eq!(derived.len(), 196_625);
    assert!(derived.len() < original.len(), "{} bytes", derived.len());
}

#[test]
/// A derived shape builds the same hulls as the original, plane for plane, for strips and lists, an offset node and
/// a rotated one.
fn a_derived_shape_builds_the_same_hulls() {
    for (strips, rotation, translation) in [
        (true, [0, 0, 0, 32767], [0.0, 0.0, 0.0]),
        (false, [0, 0, 0, 32767], [3.0, -2.0, 1.5]),
        (true, [0, 0, 23170, 23170], [0.5, 0.25, -1.0]),
    ] {
        let mut shape = BoxShape::new([-1.5, -2.0, 0.0], [2.5, 1.0, 4.0]);

        shape.strips = strips;
        shape.rotation = rotation;
        shape.translation = translation;
        let original = shape.bytes();
        let derived = crate::dts::derive_shape(&original).unwrap();

        assert!(verify_shape(&original, &derived).unwrap() >= 6);
    }
}

#[test]
/// A damaged or foreign file is refused, not passed through.
fn the_derivation_refuses_bad_files() {
    let shape = BoxShape::new([0.0; 3], [1.0; 3]).bytes();

    assert!(crate::dts::derive_shape(&shape[..shape.len() / 2]).is_err());
    assert!(crate::dts::derive_shape(&[1, 2, 3]).is_err());
    assert!(derive_terrain(&[3, 0, 0]).is_err());
}

#[test]
/// Row C, accept: both peers' replays are valid, with the result from the validator's own final state, and the
/// final hash is the one the peers confirmed.
fn row_c_accepts_both_peers_replays() {
    let world = world();
    let docs = Documents {
        content: &world.derived.content,
        terrain: &world.derived.terrain,
        shapes: &world.derived.shapes,
    };

    for (replay, hashes) in world.recorded.replays.iter().zip(&world.recorded.hashes) {
        let verdict = run(&world.derived.manifest, &docs, replay);
        let Verdict::Valid(outcome) = verdict else {
            panic!("{verdict}");
        };

        assert_eq!(outcome.ticks, TICKS);
        assert_eq!(Some(&outcome.final_hash), hashes.last());
        assert_eq!(outcome.scores.len(), 2);
    }
    assert_eq!(world.recorded.hashes.first(), world.recorded.hashes.get(1));
}

#[test]
/// Row C, reject: every case of the tamper set gets its exact verdict and tick.
fn row_c_rejects_the_tamper_set_with_the_exact_verdict_and_tick() {
    let world = world();

    // 4000 ticks end 10 ticks after a checkpoint: the tail case must exist.
    assert!(
        world
            .cases
            .iter()
            .any(|case| case.name == "tail-input-added")
    );
    assert!(
        world
            .cases
            .iter()
            .any(|case| case.name == "header-sim-release-changed"
                && case.code == Reason::UnknownSimRelease(String::new()).code()
                && case.tick == 0)
    );
    assert!(world.cases.len() >= 13);
    for case in &world.cases {
        let held = held_documents(&world.derived, case);
        let docs = held.documents();
        let verdict = run(&world.derived.manifest, &docs, &case.replay);

        assert_eq!(verdict.code(), case.code, "{}: {verdict}", case.name);
        assert_eq!(verdict.tick(), case.tick, "{}: {verdict}", case.name);
    }
}

#[test]
/// The named verdicts carry their detail: which client, which document, which hashes.
fn the_verdicts_name_their_reason() {
    let world = world();
    let docs = Documents {
        content: &world.derived.content,
        terrain: &world.derived.terrain,
        shapes: &world.derived.shapes,
    };
    let by_name = |name: &str| world.cases.iter().find(|case| case.name == name).unwrap();
    let verdict = |name: &str| run(&world.derived.manifest, &docs, &by_name(name).replay);
    let original = decode_replay(world.recorded.replays.first().unwrap()).unwrap();
    let flipped_at = by_name("one-hash-flipped").tick;
    let chunk = original
        .chunks
        .iter()
        .find(|chunk| chunk.tick == flipped_at)
        .unwrap();

    assert_eq!(
        verdict("one-hash-flipped"),
        Verdict::Invalid {
            tick: flipped_at,
            reason: Reason::HashMismatch {
                recorded: chunk.hash ^ 1,
                simulated: chunk.hash
            }
        }
    );
    assert!(matches!(
        verdict("one-input-changed"),
        Verdict::Invalid {
            reason: Reason::DigestMismatch { client: 0 | 1 },
            ..
        }
    ));
    assert!(matches!(
        verdict("header-terrain-hash-changed"),
        Verdict::Invalid {
            tick: 0,
            reason: Reason::UnknownDocument(DocKind::Terrain)
        }
    ));
    assert!(matches!(
        verdict("one-digest-flipped"),
        Verdict::Invalid {
            reason: Reason::DigestMismatch { client: 1 },
            ..
        }
    ));
}

#[test]
/// A replay for another tick length, or a manifest that does not match the replay, never validates.
fn a_replay_for_other_documents_is_refused() {
    let world = world();
    let docs = Documents {
        content: &world.derived.content,
        terrain: &world.derived.terrain,
        shapes: &world.derived.shapes,
    };
    let mut manifest = world.derived.manifest.clone();

    manifest.shapes.source_sha256 = "f".repeat(64);
    assert!(matches!(
        run(&manifest, &docs, world.recorded.replays.first().unwrap()),
        Verdict::Invalid {
            tick: 0,
            reason: Reason::UnknownDocument(DocKind::Shapes)
        }
    ));
    assert!(Manifest::parse(b"{}").is_err());
    assert!(Manifest::parse(world.derived.manifest.to_json().unwrap().as_bytes()).is_ok());
    assert_eq!(world.originals.content, world.derived.content);
}

/// An engine that does nothing and reports the recorded hashes, to isolate the validator's own allocations.
struct Stub<'a> {
    /// The checkpoint hashes of the replay, by checkpoint.
    hashes: &'a [u64],
    /// The ticks stepped.
    ticks: u32,
    /// Checkpoints read so far.
    reads: usize,
}

impl Engine for Stub<'_> {
    /// The id.
    fn build_id(&self) -> &str {
        BUILD
    }

    /// Nothing to create.
    fn create(&mut self, _docs: &Documents<'_>, _setup: &[u8]) -> Result<(), u32> {
        Ok(())
    }

    /// The content's tick length.
    fn tick_ms(&mut self) -> u32 {
        32
    }

    /// Counts the tick.
    fn step(&mut self, tick: u32, _inputs: &[ClientInput; 2]) -> Result<(), u32> {
        self.ticks = tick;
        Ok(())
    }

    /// Nothing to remove.
    fn leave(&mut self, _client: u8) -> Result<(), u32> {
        Ok(())
    }

    /// The recorded hash of the checkpoint just reached.
    fn state_hash(&mut self) -> u64 {
        let hash = self.hashes.get(self.reads).copied().unwrap();

        self.reads += 1;
        hash
    }

    /// Nothing to read.
    fn outcome(&mut self, ticks: u32) -> Outcome {
        Outcome {
            ticks,
            final_hash: 0,
            winner_team: None,
            scores: Vec::new(),
            ..Outcome::default()
        }
    }
}

#[test]
#[expect(
    clippy::print_stdout,
    reason = "the allocation counts are part of the oracle's report"
)]
/// MEMORY: the validator's own re-simulation loop (input cursors, digests, checkpoints) allocates nothing, and the
/// native sim step allocates nothing once warm.
fn the_resimulation_loop_allocates_nothing() {
    let world = world();
    let replay = decode_replay(world.recorded.replays.first().unwrap()).unwrap();
    let hashes: Vec<u64> = replay.chunks.iter().map(|chunk| chunk.hash).collect();
    let mut stub = Stub {
        hashes: &hashes,
        ticks: 0,
        reads: 0,
    };
    let mut result = Ok(());
    let measured = measure(|| result = resimulate(&mut stub, &replay));

    // The stub cannot reproduce the digests' inputs check: it is the real digests that are compared, so the
    // loop must run to the end.
    assert!(result.is_ok(), "{result:?}");
    println!(
        "validator loop over {TICKS} ticks: {} allocations",
        measured.count_total
    );
    assert_eq!(measured.count_total, 0);

    let docs = Documents {
        content: &world.derived.content,
        terrain: &world.derived.terrain,
        shapes: &world.derived.shapes,
    };
    let mut engine = NativeEngine::new(BUILD);

    engine.create(&docs, replay.setup.as_bytes()).unwrap();
    let measured = measure(|| result = resimulate(&mut engine, &replay));

    assert!(result.is_ok(), "{result:?}");
    println!(
        "validator loop with the native sim over {TICKS} ticks (cold session): {} allocations",
        measured.count_total
    );
    assert!(measured.count_total < u64::from(TICKS) / 100);
}

/// The shipped sim module, built by `pnpm --filter @botzin/sim build`.
fn sim_wasm() -> Vec<u8> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/sim/dist/botzin_sim.wasm");

    std::fs::read(&path).unwrap_or_else(|error| {
        panic!(
            "{}: {error} (run `pnpm --filter @botzin/sim build`)",
            path.display()
        )
    })
}

#[test]
/// Row C on the shipped sim `.wasm`, run by `wasmtime` and named by its hash: the replay recorded by `.wasm` peers
/// (as in the browser) validates, the tamper set gets the same exact verdicts and
/// ticks, and a module that is not the one the replay names is an unknown build.
fn row_c_runs_the_shipped_sim_wasm_by_hash() {
    use botzin_validator::host::{WasmEngine, WasmModule};

    let wasm = sim_wasm();
    let module = WasmModule::compile(&wasm).unwrap();
    let world = world();
    let recorded =
        crate::record::record_wasm(&world.originals, "world_1", &wasm, [2, 3], TICKS).unwrap();
    let cases = tamper_set(recorded.replays.first().unwrap()).unwrap();

    for replay in &recorded.replays {
        let docs = Documents {
            content: &world.derived.content,
            terrain: &world.derived.terrain,
            shapes: &world.derived.shapes,
        };
        let verdict = validate(
            &mut WasmEngine::instantiate(&module).unwrap(),
            &world.derived.manifest,
            &docs,
            replay,
        );
        let Verdict::Valid(outcome) = verdict else {
            panic!("{verdict}");
        };

        assert_eq!(outcome.ticks, TICKS);
        assert_eq!(
            Some(&outcome.final_hash),
            recorded.hashes.first().and_then(|hashes| hashes.last())
        );
    }
    for case in &cases {
        let held = held_documents(&world.derived, case);
        let docs = held.documents();
        let verdict = validate(
            &mut WasmEngine::instantiate(&module).unwrap(),
            &world.derived.manifest,
            &docs,
            &case.replay,
        );

        assert_eq!(verdict.code(), case.code, "{}: {verdict}", case.name);
        assert_eq!(verdict.tick(), case.tick, "{}: {verdict}", case.name);
    }
    // One byte of the module changed (inside the data at the end): the module no longer has the hash the replay names.
    let mut altered = wasm.clone();
    let last = altered.len() - 9;

    altered[last] ^= 0x01;
    if let Ok(mut engine) = WasmEngine::new(&altered) {
        let docs = Documents {
            content: &world.derived.content,
            terrain: &world.derived.terrain,
            shapes: &world.derived.shapes,
        };
        let verdict = validate(
            &mut engine,
            &world.derived.manifest,
            &docs,
            recorded.replays.first().unwrap(),
        );

        assert_eq!(verdict.code(), Reason::UnknownSimBuild.code(), "{verdict}");
    }
}

#[test]
#[ignore = "reads work/assets (content pack, world_1.ter and its shapes) and runs 18 750 ticks; run with --ignored where the originals are extracted"]
/// T-139: the real world's 18 750-tick match, recorded by native peers and by `.wasm` peers (`wasmtime`), has the
/// same confirmed state hash at every tick, and the `.wasm` validator accepts the native replay. Before T-139 the
/// two differed from tick 3 980 (`docs/research/headless-resimulator.md`). `#[ignore]`d (T-265): it reads the original
/// files under `work/assets` (never committed) and fails, not passes, where they are not extracted.
fn native_and_wasm_agree_on_every_tick_of_the_real_world() {
    use botzin_validator::host::{WasmEngine, WasmModule};

    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let content_path = root.join("packages/game-schema/fixtures/content.mvp.json");
    let terrain_path = root.join("work/assets/data/missions/world_1.ter");
    let shapes_dir = root.join("work/assets/data/shapes");

    let content = std::fs::read(&content_path).unwrap_or_else(|e| panic!("{content_path:?}: {e}"));
    let terrain = std::fs::read(&terrain_path).unwrap_or_else(|e| panic!("{terrain_path:?}: {e}"));
    let shapes = crate::docs::shape_keys(&content, "world_1")
        .unwrap()
        .into_iter()
        .map(|key| {
            std::fs::read(shapes_dir.join(&key))
                .map(|bytes| (key.clone(), bytes))
                .map_err(|e| format!("{key}: {e}"))
        })
        .collect::<Result<Vec<_>, _>>()
        .unwrap_or_else(|e| panic!("original shape missing under {shapes_dir:?}: {e}"));
    let originals = Originals {
        content,
        terrain,
        shapes,
    };
    let wasm = sim_wasm();
    let build = botzin_validator::docs::sha256_hex(&wasm);
    let ticks = 18_750;

    let native = record(&originals, "world_1", &build, [2, 3], ticks).unwrap();
    let browser = crate::record::record_wasm(&originals, "world_1", &wasm, [2, 3], ticks).unwrap();

    for peer in 0..2 {
        assert_eq!(native.hashes[peer].len(), ticks as usize);
        assert_eq!(native.hashes[peer], browser.hashes[peer], "peer {peer}");
    }
    let derived = derive(&originals).unwrap();
    let docs = Documents {
        content: &derived.content,
        terrain: &derived.terrain,
        shapes: &derived.shapes,
    };
    let module = WasmModule::compile(&wasm).unwrap();

    for replay in &native.replays {
        let verdict = validate(
            &mut WasmEngine::instantiate(&module).unwrap(),
            &derived.manifest,
            &docs,
            replay,
        );

        assert!(matches!(verdict, Verdict::Valid(_)), "{verdict}");
    }
}

/// The original documents of map `map_id` under `work/assets` (content pack, `.ter`, the DTS of its statics), or the
/// reason one is missing (they are never committed; T-265: the callers are `#[ignore]`d and fail on `Err`).
fn real_originals(map_id: &str, terrain: &str) -> Result<Originals, String> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let read = |path: std::path::PathBuf| {
        std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))
    };
    let content = read(root.join("packages/game-schema/fixtures/content.mvp.json"))?;
    let terrain = read(root.join("work/assets/data/missions").join(terrain))?;
    let shapes = crate::docs::shape_keys(&content, map_id)
        .map_err(|e| format!("shape keys of {map_id}: {e:?}"))?
        .into_iter()
        .map(|key| read(root.join("work/assets/data/shapes").join(&key)).map(|bytes| (key, bytes)))
        .collect::<Result<Vec<_>, _>>()?;

    Ok(Originals {
        content,
        terrain,
        shapes,
    })
}

#[test]
#[ignore = "reads work/assets (iceland original files) and records 4000 ticks on native and wasm peers; run with --ignored where the originals are extracted"]
/// T-191: the validator's documents for `iceland` (INV-NET-010). The map's statics name two shapes,
/// `scene/woodbridge2.dts` and `scene/woodbridge.dts` (`maps.iceland.statics`, from
/// `script:base/data/missions/iceland.mis:376-414`); the derived terrain keeps all 65 536 heights of `iceland.ter`
/// and each derived shape builds the original's hulls plane for plane. A 4000-tick match on `iceland`, recorded by
/// native peers and by `.wasm` peers (`wasmtime`, the shipped module), has the same confirmed hash at every tick,
/// its replays name `"mapId":"iceland"`, and the native validator and the `.wasm` validator accept them over the
/// derived documents. `#[ignore]`d (T-265); it fails, not passes, where the original files are not extracted under `work/assets`.
fn iceland_derives_and_its_replays_validate() {
    use botzin_validator::host::{WasmEngine, WasmModule};

    let originals = real_originals("iceland", "iceland.ter").unwrap_or_else(|e| panic!("{e}"));
    let keys: Vec<&str> = originals
        .shapes
        .iter()
        .map(|(key, _)| key.as_str())
        .collect();

    assert_eq!(keys, ["scene/woodbridge2.dts", "scene/woodbridge.dts"]);
    let derived = derive(&originals).unwrap();

    assert_eq!(
        verify_terrain(&originals.terrain, &derived.terrain).unwrap(),
        256 * 256
    );
    let blob = crate::docs::decode_blob(&derived.shapes).unwrap();

    assert_eq!(blob.len(), 2);
    for (key, original) in &originals.shapes {
        let planes = verify_shape(original, &blob[key]).unwrap();

        assert!(planes >= 6, "{key}: {planes} hull planes");
    }
    let ticks = 4000;
    let wasm = sim_wasm();
    let build = botzin_validator::docs::sha256_hex(&wasm);
    let native = record(&originals, "iceland", &build, [2, 3], ticks).unwrap();
    let browser = crate::record::record_wasm(&originals, "iceland", &wasm, [2, 3], ticks).unwrap();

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
                .contains(r#""mapId":"iceland""#)
        );
        let verdict = validate(
            &mut WasmEngine::instantiate(&module).unwrap(),
            &derived.manifest,
            &docs,
            replay,
        );
        let Verdict::Valid(outcome) = verdict else {
            panic!("{verdict}");
        };

        assert_eq!(outcome.ticks, ticks);
        assert_eq!(
            Some(&outcome.final_hash),
            native.hashes.first().and_then(|hashes| hashes.last())
        );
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

/// The checks behind one map's validator test (INV-NET-010): derives `map`'s documents from the original `ter` and the
/// `shapes` its statics name, verifies the terrain and every shape against the originals, records a 4000-tick match on
/// native peers and on `.wasm` peers, and validates every replay over the derived documents with both engines. Panics
/// where the original files are not extracted under `work/assets` (its callers are `#[ignore]`d, T-265).
fn check_map_derives_and_validates(map: &str, ter: &str, shapes: &[&str]) {
    use botzin_validator::host::{WasmEngine, WasmModule};

    let originals = real_originals(map, ter).unwrap_or_else(|e| panic!("{e}"));
    let keys: Vec<&str> = originals
        .shapes
        .iter()
        .map(|(key, _)| key.as_str())
        .collect();

    let mut sorted = keys.clone();

    sorted.sort_unstable();
    assert_eq!(sorted, shapes);
    let derived = derive(&originals).unwrap();

    assert_eq!(
        verify_terrain(&originals.terrain, &derived.terrain).unwrap(),
        256 * 256
    );
    let blob = crate::docs::decode_blob(&derived.shapes).unwrap();

    assert_eq!(blob.len(), shapes.len());
    for (key, original) in &originals.shapes {
        let planes = verify_shape(original, &blob[key]).unwrap();

        assert!(planes >= 4, "{key}: {planes} hull planes");
    }
    let ticks = 4000;
    let wasm = sim_wasm();
    let build = botzin_validator::docs::sha256_hex(&wasm);
    let native = record(&originals, map, &build, [2, 3], ticks).unwrap();
    let browser = crate::record::record_wasm(&originals, map, &wasm, [2, 3], ticks).unwrap();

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
                .contains(&format!(r#""mapId":"{map}""#))
        );
        let verdict = validate(
            &mut WasmEngine::instantiate(&module).unwrap(),
            &derived.manifest,
            &docs,
            replay,
        );
        let Verdict::Valid(outcome) = verdict else {
            panic!("{verdict}");
        };

        assert_eq!(outcome.ticks, ticks);
        assert_eq!(
            Some(&outcome.final_hash),
            native.hashes.first().and_then(|hashes| hashes.last())
        );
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

#[test]
#[ignore = "reads work/assets (islands original files) and records 4000 ticks on native and wasm peers; run with --ignored where the originals are extracted"]
/// T-232: the validator's documents for `Islands` (INV-NET-010). The map's 36 statics name five shapes
/// (`maps.Islands.statics`, from `script:base/data/missions/Islands.mis:343-831`); the derived terrain keeps all 65 536
/// heights of `Islands.ter` and each derived shape builds the original's hulls plane for plane. A 4000-tick match on `Islands`, recorded by
/// native peers and by `.wasm` peers (`wasmtime`, the shipped module), has the same confirmed hash at every tick,
/// its replays name `"mapId":"Islands"`, and the native validator and the `.wasm` validator accept them over the
/// derived documents. `#[ignore]`d (T-265); it fails, not passes, where the original files are not extracted under `work/assets`.
fn islands_derives_and_its_replays_validate() {
    check_map_derives_and_validates(
        "Islands",
        "Islands.ter",
        &[
            "scene/column.dts",
            "scene/moai.dts",
            "scene/palmtree.dts",
            "scene/ruin.dts",
            "scene/tomb.dts",
        ],
    );
}

#[test]
#[ignore = "reads work/assets (swamp original files) and records 4000 ticks on native and wasm peers; run with --ignored where the originals are extracted"]
/// T-235: the validator's documents for `swamp` (INV-NET-010), as for `world_5`. The map's 65 statics name four shapes
/// (`maps.swamp.statics`, from `script:base/data/missions/swamp.mis:370-1155`: `tomb`, `tombstone1`, `tombstone2`, `tree`);
/// the derived terrain keeps all 65 536 heights of `swamp.ter`, and the replays name `"mapId":"swamp"`.
/// `#[ignore]`d (T-265); it fails, not passes, where the original files are not extracted under `work/assets`.
fn swamp_derives_and_its_replays_validate() {
    check_map_derives_and_validates(
        "swamp",
        "swamp.ter",
        &[
            "scene/tomb.dts",
            "scene/tombstone1.dts",
            "scene/tombstone2.dts",
            "scene/tree.dts",
        ],
    );
}

#[test]
#[ignore = "reads work/assets (world_5 original files) and records 4000 ticks on native and wasm peers; run with --ignored where the originals are extracted"]
/// T-233: the validator's documents for `world_5` (INV-NET-010), as for `Islands`. The map's 19 statics name three shapes
/// (`maps.world_5.statics`, from `script:base/data/missions/world_5.mis:282-529`: `ironbridge`, `pipe1`, `reserv`, scaled 1
/// to 4); the derived terrain keeps all 65 536 heights of `world_5.ter`, and the replays name `"mapId":"world_5"`.
/// `#[ignore]`d (T-265); it fails, not passes, where the original files are not extracted under `work/assets`.
fn world_5_derives_and_its_replays_validate() {
    check_map_derives_and_validates(
        "world_5",
        "world_5.ter",
        &[
            "scene/ironbridge.dts",
            "scene/pipe1.dts",
            "scene/reserv.dts",
        ],
    );
}

#[test]
#[ignore = "reads work/assets (world_4 original files) and records 4000 ticks on native and wasm peers; run with --ignored where the originals are extracted"]
/// T-234: the validator's documents for `world_4` (INV-NET-010), as for `Islands`. The map's 12 statics name one shape
/// (`maps.world_4.statics`, from `script:base/data/missions/world_4.mis:370-514`: `ironbridge`, scaled up to `1 2 1.5`);
/// the derived terrain keeps all 65 536 heights of `world_4.ter`, and the replays name `"mapId":"world_4"`. `#[ignore]`d
/// (T-265); it fails where the original files are not extracted under `work/assets`.
fn world_4_derives_and_its_replays_validate() {
    check_map_derives_and_validates("world_4", "world_4.ter", &["scene/ironbridge.dts"]);
}

#[test]
#[ignore = "reads work/assets (world_3 original files) and records 4000 ticks on native and wasm peers; run with --ignored where the originals are extracted"]
/// T-236: the water world (`world_3`) derives and its replays validate. Its 14 statics use four shapes
/// (`maps.world_3.statics`, from `script:base/data/missions/world_3.mis:403-570`: `column`, `ruin`, `steelship`,
/// `steelship2`); the derived terrain keeps all 65 536 heights of `world_3.ter`, and the replays name `"mapId":"world_3"`.
/// `#[ignore]`d (T-265); it fails where the original files are not extracted under `work/assets`.
fn world_3_derives_and_its_replays_validate() {
    check_map_derives_and_validates(
        "world_3",
        "world_3.ter",
        &[
            "scene/column.dts",
            "scene/ruin.dts",
            "scene/steelship.dts",
            "scene/steelship2.dts",
        ],
    );
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// T-528: `stage` lays the derived documents out by hash for the `MatchValidator`: each kind's manifest entry under
/// `<kind>/<sourceSha256>.json` and the bytes under `blobs/<sha256>`, which hash to that name; the content pack as its
/// image and every interior with its decoded hull polygons (T-530); `derive` then `stage` round-trips the synthetic world, and a document that does not match its
/// manifest is refused.
fn stage_lays_the_documents_out_by_hash() {
    let root = std::env::temp_dir().join(format!("sim-derive-stage-{}", std::process::id()));
    let docs = root.join("docs");
    let out = root.join("site");
    let cwd = std::path::Path::new("/");
    let run = |args: &[&str]| {
        let args: Vec<String> = args.iter().map(|arg| (*arg).to_owned()).collect();
        let mut report = Vec::new();
        let code = crate::cli::run(&args, cwd, &mut report).unwrap();

        (code, String::from_utf8(report).unwrap())
    };
    let docs_arg = docs.to_string_lossy().into_owned();
    let out_arg = out.to_string_lossy().into_owned();

    let (code, report) = run(&["derive", "--synthetic", "--out", &docs_arg]);
    assert_eq!(code, std::process::ExitCode::SUCCESS, "{report}");
    let (code, report) = run(&["stage", "--docs", &docs_arg, "--out", &out_arg]);
    assert_eq!(code, std::process::ExitCode::SUCCESS, "{report}");
    let manifest = Manifest::parse(&std::fs::read(docs.join("manifest.json")).unwrap()).unwrap();

    for kind in DocKind::ALL {
        let entry = manifest.entry(kind);
        let staged: botzin_validator::docs::Entry = serde_json::from_slice(
            &std::fs::read(
                out.join(kind.name())
                    .join(format!("{}.json", entry.source_sha256)),
            )
            .unwrap(),
        )
        .unwrap();
        let blob = std::fs::read(out.join("blobs").join(&staged.sha256)).unwrap();

        assert_eq!(staged.source_sha256, entry.source_sha256);
        assert_eq!(botzin_validator::docs::sha256_hex(&blob), staged.sha256);
        if kind == DocKind::Content {
            // T-530: the content pack is staged as its image, which holds exactly the pack of the JSON.
            let json = std::fs::read(docs.join("content.json")).unwrap();
            let pack: botzin_game_schema::content::ContentPack =
                serde_json::from_slice(&json).unwrap();

            assert_eq!(
                botzin_validator::content_image::decode(&blob).unwrap(),
                pack
            );
        } else if kind == DocKind::Shapes {
            // Every interior baked with its decoded polygons, every shape as derived, in the same order.
            let derived = std::fs::read(docs.join("shapes.blob")).unwrap();
            let derived_entries = crate::docs::decode_blob(&derived).unwrap();
            let staged_entries = crate::docs::decode_blob(&blob).unwrap();

            assert_eq!(crate::docs::bake_shapes(&derived).unwrap(), blob);
            assert_eq!(
                derived_entries.keys().collect::<Vec<_>>(),
                staged_entries.keys().collect::<Vec<_>>()
            );
            for (key, bytes) in &derived_entries {
                let staged = &staged_entries[key];

                if crate::docs::is_interior_key(key) {
                    let collision =
                        botzin_sim::interior_world::InteriorCollision::decode(bytes).unwrap();

                    assert_eq!(
                        botzin_sim::interior_world::InteriorCollision::decode(staged).unwrap(),
                        collision
                    );
                    assert_eq!(&collision.encode_baked(), staged);
                } else {
                    assert_eq!(staged, bytes);
                }
            }
        } else {
            assert_eq!(&staged, entry);
        }
    }
    std::fs::write(docs.join("terrain.ter"), b"changed").unwrap();
    let (code, report) = run(&["stage", "--docs", &docs_arg, "--out", &out_arg]);
    assert_eq!(code, std::process::ExitCode::from(1), "{report}");
    assert!(report.contains("terrain.ter does not match"), "{report}");
    let _ = std::fs::remove_dir_all(&root);
}
