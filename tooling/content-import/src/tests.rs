//! Oracle tests for T-046: the importer's output equals the committed fixture, every value has a recorded
//! origin, and a broken or missing source fails the import instead of yielding a default.
//!
//! The sources live under `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so the tests that read them are `#[ignore]`d in a
//! clean checkout and fail, not pass, when forced without them (T-255):
//! `cargo test -p botzin-content-import -- --ignored`.

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::validate::validate_content;

use crate::diff;

/// The committed fixture the output must equal.
const FIXTURE: &str = include_str!("../../../packages/game-schema/fixtures/content.mvp.json");

#[cfg(not(target_arch = "wasm32"))]
mod native {
    //! Tests that read `work/` and therefore run natively only.

    use serde_json::Value;

    use botzin_game_schema::validate::validate_content;

    use super::FIXTURE;
    use crate::{Sources, diff, import};

    /// The decompiled scripts and the executable; the `#[ignore]`d tests that call it fail when `work/` is not populated.
    fn sources() -> Sources {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        Sources::load(
            &root.join("work/scripts/decompiled"),
            &root.join("work/unpacked/botzin.patch.exe"),
        )
        .unwrap_or_else(|error| panic!("the sources are not loadable: {error}"))
    }

    /// T-046 oracle: the importer's output equals the committed fixture and validates.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn generated_content_equals_the_committed_fixture() {
        let sources = sources();
        let imported = import(&sources).unwrap();
        assert_eq!(validate_content(&imported.content), Ok(()));
        let differences = diff::against_fixture(&imported.content, FIXTURE).unwrap();
        assert!(
            differences.is_empty(),
            "the fixture drifted from the importer (regenerate with `pnpm --filter @botzin/content-import start generate`, then `pnpm format`):\n{}",
            differences.join("\n")
        );
    }

    /// Every non-default leaf of the generated content has a recorded origin: nothing is typed in.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn every_value_has_an_origin() {
        let sources = sources();
        let imported = import(&sources).unwrap();
        let json: Value =
            serde_json::from_str(&serde_json::to_string(&imported.content).unwrap()).unwrap();
        let mut leaves = Vec::new();
        collect_leaves("", &json, &mut leaves);
        let missing: Vec<&String> = leaves
            .iter()
            .filter(|(pointer, value)| !has_origin(pointer, value, &imported.facts))
            .map(|(pointer, _)| pointer)
            .collect();
        assert!(
            missing.is_empty(),
            "values with no recorded origin: {missing:?}"
        );
    }

    /// Whether the leaf at `pointer` is declared, a default of an absent field, or recorded in `facts`.
    fn has_origin(pointer: &str, value: &Value, facts: &[crate::Fact]) -> bool {
        /// Values that are declared in the crate, not read.
        const DECLARED: [&str; 2] = ["/schemaVersion", "/contentVersion"];
        /// Fields whose absence in the source means false.
        const DEFAULTS: [&str; 3] = ["/noWind", "/useCataclysm", "/disableEndTurn"];
        let absent_default =
            *value == Value::Bool(false) && DEFAULTS.iter().any(|d| pointer.ends_with(d));
        value.is_null()
            || DECLARED.contains(&pointer)
            || absent_default
            || facts
                .iter()
                .any(|f| pointer == f.pointer || pointer.starts_with(&format!("{}/", f.pointer)))
    }

    /// The leaves of `value` as `(pointer, value)`; an array or object of numbers is walked to its numbers.
    fn collect_leaves(pointer: &str, value: &Value, out: &mut Vec<(String, Value)>) {
        match value {
            Value::Object(map) => {
                for (key, inner) in map {
                    collect_leaves(&format!("{pointer}/{key}"), inner, out);
                }
            }
            Value::Array(items) => {
                for (index, inner) in items.iter().enumerate() {
                    collect_leaves(&format!("{pointer}/{index}"), inner, out);
                }
            }
            leaf => out.push((pointer.to_owned(), leaf.clone())),
        }
    }

    /// A source that loses the code around a value makes the import fail, never fall back to a default.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn a_missing_anchor_fails_the_import() {
        let sources = sources();
        for (path, anchor) in [
            ("base/server/game.cs", "%dmgClient.incScore("),
            ("base/server/player.cs", "datablock PlayerData(Bot01Shape"),
            ("base/data/missions/world_1.mis", "shapeName"),
            ("base/main.cs", "\"Bot01Shape\""),
        ] {
            let mut broken = sources.clone();
            let text = broken.files.get_mut(path).unwrap();
            *text = text.replace(anchor, "REMOVED");
            assert!(
                import(&broken).is_err(),
                "removing `{anchor}` from {path} should fail"
            );
        }
        let mut no_exe = sources.clone();
        no_exe.exe.truncate(64);
        assert!(
            import(&no_exe).is_err(),
            "a truncated executable should fail"
        );
    }

    /// T-224 / T-239: every `MissionList` entry is imported, including interior-only `world_2`.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn every_mission_list_stem_is_imported() {
        let sources = sources();
        let list = sources.text("base/missionList.cs").unwrap();
        let stems = crate::mission::stems(list).unwrap();
        assert_eq!(stems.len(), 10);
        let imported = import(&sources).unwrap();
        let mut expected: Vec<&String> = stems.iter().collect();
        expected.sort();
        let got: Vec<&String> = imported.content.maps.keys().collect();
        assert_eq!(got, expected);
        assert_eq!(
            imported.content.environments.keys().collect::<Vec<_>>(),
            expected
        );
        assert!(
            imported.refused.is_empty(),
            "no mission should be refused: {:?}",
            imported.refused
        );
    }

    /// T-224 / T-239: a mission with no `emptySquares` has no holes (`deadcolony`), a `TerrainBlock` with no
    /// `detailTexture` has none in the content (`swamp`), and an interior-only mission (`world_2`) omits `terrain`,
    /// `terrainFile` and `terrainDetailTexture` while importing its interior, statics, kill volume and physical zone.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn optional_terrain_fields_stay_absent() {
        let sources = sources();
        let imported = import(&sources).unwrap();
        let content = &imported.content;
        assert_eq!(
            content.maps["deadcolony"]
                .terrain
                .as_ref()
                .unwrap()
                .empty_squares,
            Vec::<u32>::new()
        );
        assert_eq!(
            content.maps["world_1"]
                .terrain
                .as_ref()
                .unwrap()
                .empty_squares
                .len(),
            4
        );
        assert_eq!(content.environments["swamp"].terrain_detail_texture, None);
        assert_eq!(
            content.environments["world_4"]
                .terrain_detail_texture
                .as_deref(),
            Some("~/data/terrains/lavadetail")
        );
        assert_eq!(
            content.environments["world_1"]
                .terrain_detail_texture
                .as_deref(),
            Some("~/data/terrains/detail1")
        );
        let space = &content.maps["world_2"];
        assert!(space.terrain.is_none());
        assert!(space.terrain_file.is_none());
        assert_eq!(content.environments["world_2"].terrain_detail_texture, None);
        assert_eq!(space.spawns.len(), 20);
        assert_eq!(space.statics.len(), 33);
        assert_eq!(space.interiors.len(), 1);
        assert_eq!(space.interiors[0].interior, "spacemap.dif");
        assert_eq!(space.kill_volumes.len(), 1);
        assert_eq!(space.kill_volumes[0].damage_type, "DeepSpace");
        assert_eq!(space.physical_zones.len(), 1);
        assert!((space.physical_zones[0].gravity_mod - 0.4).abs() < 1.0e-6);
        let space_json: Value = serde_json::to_value(space).unwrap();
        let space_obj = space_json.as_object().unwrap();
        assert!(!space_obj.contains_key("terrain"));
        assert!(!space_obj.contains_key("terrainFile"));
    }

    /// T-224 / T-239: every datablock an object names is captured, with the chain it names in turn.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn particle_actor_lightning_and_shape_datablocks_are_captured() {
        let sources = sources();
        let imported = import(&sources).unwrap();
        let datablocks = |map: &str| -> Vec<(String, String)> {
            imported.content.environments[map]
                .datablocks
                .iter()
                .map(|d| (d.class.clone(), d.name.clone().unwrap_or_default()))
                .collect()
        };
        let swamp = datablocks("swamp");
        for pair in [
            ("LightningData", "LightningStorm"),
            ("ParticleEmitterNodeData", "swampSmokeEmitterNode"),
            ("ParticleEmitterData", "swampSmokeEmitter"),
            ("ParticleData", "swampSmoke"),
        ] {
            assert!(
                swamp.contains(&(pair.0.to_owned(), pair.1.to_owned())),
                "swamp lacks {pair:?}: {swamp:?}"
            );
        }
        let water_world = datablocks("world_3");
        assert!(water_world.contains(&("ParticleData".to_owned(), "Bubbles".to_owned())));
        let space = datablocks("world_2");
        for pair in [
            ("ParticleEmitterNodeData", "ExaustSmokeEmitterNode"),
            ("ParticleEmitterData", "ExaustSmokeEmitter"),
            ("ParticleData", "ExaustSmoke"),
            ("StaticShapeData", "station_part1"),
        ] {
            assert!(
                space.contains(&(pair.0.to_owned(), pair.1.to_owned())),
                "world_2 lacks {pair:?}: {space:?}"
            );
        }
    }

    /// The 34 `TSStatic` shapes of `world_1` are imported, in file order, with the five unnamed ones kept.
    #[test]
    #[ignore = "reads the decompiled scripts and the unpacked executable from work/ (git-ignored)"]
    fn world_1_has_its_34_statics() {
        let sources = sources();
        let imported = import(&sources).unwrap();
        let map = &imported.content.maps["world_1"];
        assert_eq!(map.statics.len(), 34);
        assert_eq!(
            map.statics.first().unwrap().name.as_deref(),
            Some("Platform_1")
        );
        assert_eq!(map.statics.first().unwrap().shape, "scene/woodbridge2.dts");
        assert_eq!(map.statics.iter().filter(|s| s.name.is_none()).count(), 5);
    }
}

/// The committed `world_1` map equals the one the importer wrote before the second map and the environment
/// existed (T-190): adding `iceland` and `environments` changed nothing in it.
const WORLD_1_BEFORE: &str =
    include_str!("../../../packages/game-schema/fixtures/map.world_1.t190-golden.json");

/// T-190: `maps.world_1` of the fixture is byte-for-byte the pre-T-190 value (compared as `MapDef` values, so the
/// formatter's layout and the `f32` text do not matter).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn world_1_map_is_unchanged_by_the_second_map() {
    let content: ContentPack = serde_json::from_str(FIXTURE).unwrap();
    // Schema v7 (T-227) added `waveMagnitude` and `removeWetEdges` to every water block: the golden predates them, so the
    // two values the mission file holds are added to it here (`world_1.mis:875 waveMagnitude "1"`, `:890 removeWetEdges
    // "0"`); every other value is the golden's.
    let mut golden: serde_json::Value = serde_json::from_str(WORLD_1_BEFORE).unwrap();
    for block in golden["water"].as_array_mut().unwrap() {
        block["waveMagnitude"] = serde_json::json!(1.0);
        block["removeWetEdges"] = serde_json::json!(false);
    }
    let before: botzin_game_schema::content::MapDef = serde_json::from_value(golden).unwrap();
    assert_eq!(content.maps["world_1"], before);
    assert!(content.maps.contains_key("iceland"));
    assert_eq!(content.maps["iceland"].spawns.len(), 20);
    assert_eq!(content.maps["iceland"].statics.len(), 3);
    assert_eq!(content.environments.len(), content.maps.len());
}

/// The committed fixture is a valid content pack of the current schema version (8).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn the_committed_fixture_is_schema_v8() {
    let content: ContentPack = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!(content.schema_version, crate::SCHEMA_VERSION);
    assert_eq!(validate_content(&content), Ok(()));
    let differences = diff::against_fixture(&content, FIXTURE).unwrap();
    assert_eq!(differences, Vec::<String>::new());
    let mut drifted = content.clone();
    drifted.ruleset.score.kill_enemy += 1;
    assert_eq!(
        diff::against_fixture(&drifted, FIXTURE).unwrap(),
        ["/ruleset/score/killEnemy: 3 vs 2"]
    );
}
