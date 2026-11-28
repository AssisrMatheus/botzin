//! Oracle tests for T-044: the MVP fixtures parse, validate and match the committed JSON Schemas, and
//! every MVP rule of `docs/research/game-rules.md` maps to a field.

mod state_clone;

use std::collections::BTreeMap;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::content::ContentPack;
use crate::input::TickInputs;
use crate::rule_map::{self, Doc, RuleMap};
use crate::schema::Document;
use crate::snapshot::RenderSnapshot;
use crate::state::MatchState;
use crate::validate::{validate_content, validate_snapshot, validate_state};

/// MVP content fixture.
const CONTENT: &str = include_str!("../fixtures/content.mvp.json");
/// MVP state fixture.
const STATE: &str = include_str!("../fixtures/state.mvp.json");
/// MVP input fixture.
const INPUT: &str = include_str!("../fixtures/input.mvp.json");
/// MVP snapshot fixture.
const SNAPSHOT: &str = include_str!("../fixtures/snapshot.mvp.json");
/// The research file every MVP rule comes from.
const GAME_RULES: &str = include_str!("../../../docs/research/game-rules.md");
/// The citation-to-field mapping.
const MAPPING: &str = include_str!("../mapping/game-rules.json");

/// Committed schema text for `document`.
fn committed_schema(document: Document) -> &'static str {
    match document {
        Document::Content => include_str!("../schema/content.schema.json"),
        Document::State => include_str!("../schema/state.schema.json"),
        Document::Input => include_str!("../schema/input.schema.json"),
        Document::Snapshot => include_str!("../schema/snapshot.schema.json"),
    }
}

/// Fixture text for `document`.
#[cfg(not(target_arch = "wasm32"))]
const fn fixture(document: Document) -> &'static str {
    match document {
        Document::Content => CONTENT,
        Document::State => STATE,
        Document::Input => INPUT,
        Document::Snapshot => SNAPSHOT,
    }
}

/// Parses `text` as `T` and checks that serialising it back gives the same JSON (no field dropped,
/// defaulted or renamed).
fn parse_exact<T: DeserializeOwned + Serialize>(text: &str) -> T {
    let parsed: T = serde_json::from_str(text).unwrap();
    let original: Value = serde_json::from_str(text).unwrap();
    let again: Value = serde_json::from_str(&serde_json::to_string(&parsed).unwrap()).unwrap();
    assert!(
        same_json(&again, &original),
        "round trip changed the document:\n{again}\n{original}"
    );
    parsed
}

/// Structural JSON equality where numbers compare by value (`100` equals `100.0`).
fn same_json(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(x, y)| same_json(x, y))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(key, x)| y.get(key).is_some_and(|y| same_json(x, y)))
        }
        _ => a == b,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// INV-DATA-001: the MVP content (`world_1`, `Bot01Shape`, `SingleCannon`) parses and validates.
fn inv_data_001_content_fixture_is_valid() {
    let content: ContentPack = parse_exact(CONTENT);
    assert_eq!(validate_content(&content), Ok(()));
    assert!(content.maps.contains_key("world_1"));
    assert!(content.bots.contains_key("Bot01Shape"));
    assert!(content.weapons.contains_key("SingleCannon"));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// INV-DATA-001: the MVP state parses and every reference into the content resolves.
fn inv_data_001_state_fixture_is_valid() {
    let content: ContentPack = parse_exact(CONTENT);
    let state: MatchState = parse_exact(STATE);
    assert_eq!(validate_state(&content, &state), Ok(()));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The input and render-snapshot fixtures parse and validate.
fn input_and_snapshot_fixtures_are_valid() {
    let content: ContentPack = parse_exact(CONTENT);
    let _inputs: TickInputs = parse_exact(INPUT);
    let snapshot: RenderSnapshot = parse_exact(SNAPSHOT);
    assert_eq!(validate_snapshot(&content, &snapshot), Ok(()));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Broken documents are refused: an unknown field, a dangling reference, and a damage level above the
/// bot's maximum.
fn invalid_documents_are_rejected() {
    let content: ContentPack = parse_exact(CONTENT);
    let mut extra: Value = serde_json::from_str(STATE).unwrap();
    extra["turn"]["hp"] = Value::from(100);
    assert!(serde_json::from_value::<MatchState>(extra).is_err());

    let mut state: MatchState = parse_exact(STATE);
    state.bots[0].def_id = "Bot99Shape".to_owned();
    state.bots[1].damage = 150.0;
    let errors = validate_state(&content, &state).unwrap_err();
    let at: Vec<&str> = errors.iter().map(|e| e.at.as_str()).collect();
    assert_eq!(at, ["/bots/0/defId", "/bots/1/damage"]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The committed `schema/*.schema.json` files are what the Rust types generate. Regenerate with
/// `BOTZIN_UPDATE_SCHEMAS=1 cargo test -p botzin-game-schema` (native only).
fn committed_schemas_match_the_types() {
    for document in Document::ALL {
        let generated = document.schema_text().unwrap();
        #[cfg(not(target_arch = "wasm32"))]
        if std::env::var_os("BOTZIN_UPDATE_SCHEMAS").is_some() {
            let path = format!(
                "{}/schema/{}",
                env!("CARGO_MANIFEST_DIR"),
                document.file_name()
            );
            std::fs::write(path, &generated).unwrap();
            continue;
        }
        let committed: Value = serde_json::from_str(committed_schema(document)).unwrap();
        let generated: Value = serde_json::from_str(&generated).unwrap();
        assert_eq!(committed, generated, "{} is stale", document.file_name());
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[test]
/// Every MVP fixture is valid against its committed JSON Schema, read by an independent validator; a
/// document missing a required field is not.
fn fixtures_satisfy_the_json_schemas() {
    for document in Document::ALL {
        let schema: Value = serde_json::from_str(committed_schema(document)).unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();
        let instance: Value = serde_json::from_str(fixture(document)).unwrap();
        let errors: Vec<String> = validator
            .iter_errors(&instance)
            .map(|e| format!("{e} at {}", e.instance_path()))
            .collect();
        assert!(errors.is_empty(), "{}: {errors:?}", document.file_name());
    }
    let schema: Value = serde_json::from_str(committed_schema(Document::State)).unwrap();
    let mut broken: Value = serde_json::from_str(STATE).unwrap();
    let _removed = broken.as_object_mut().unwrap().remove("wind");
    assert!(!jsonschema::is_valid(&schema, &broken));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-044 oracle (3): lists every MVP rule or value cited in `research/game-rules.md` that maps to no
/// field. Zero allowed; every mapped field must exist in the fixtures and hold the cited value.
fn every_mvp_rule_maps_to_a_field() {
    let map: RuleMap = serde_json::from_str(MAPPING).unwrap();
    assert_eq!(map.source, "docs/research/game-rules.md");
    let fixtures: BTreeMap<Doc, Value> = [
        (Doc::Content, CONTENT),
        (Doc::State, STATE),
        (Doc::Input, INPUT),
        (Doc::Snapshot, SNAPSHOT),
    ]
    .into_iter()
    .map(|(doc, text)| (doc, serde_json::from_str(text).unwrap()))
    .collect();
    let report = rule_map::check(GAME_RULES, &map, &fixtures);
    assert!(
        report.passes(),
        "unmapped ({}):\n{}\nmapping errors ({}):\n{}",
        report.unmapped.len(),
        report.unmapped.join("\n"),
        report.errors.len(),
        report.errors.join("\n")
    );
    assert!(report.mapped > 0);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The extractor finds citations per section, including a code span that wraps onto the next line, and
/// ignores other code spans.
fn extractor_reads_sections_and_wrapped_spans() {
    let text = "## A\n\nSee `script:a.cs:1 \"x\"` and `plain`.\n### B\nWrapped `script:b.cs:2\n\"y z\"` and `bin:0x10`.\n";
    let found: Vec<(String, usize, String)> = rule_map::extract_citations(text)
        .into_iter()
        .map(|c| (c.section, c.line, c.text))
        .collect();
    assert_eq!(
        found,
        [
            ("A".to_owned(), 3, "script:a.cs:1 \"x\"".to_owned()),
            ("B".to_owned(), 5, "script:b.cs:2 \"y z\"".to_owned()),
            ("B".to_owned(), 6, "bin:0x10".to_owned()),
        ]
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The mapping check bites: a dropped entry is listed as unmapped, and a fixture value that disagrees
/// with its citation, or a pointer to a missing field, is an error.
fn mapping_check_reports_gaps_and_wrong_values() {
    let fixtures: BTreeMap<Doc, Value> = [
        (Doc::Content, CONTENT),
        (Doc::State, STATE),
        (Doc::Input, INPUT),
        (Doc::Snapshot, SNAPSHOT),
    ]
    .into_iter()
    .map(|(doc, text)| (doc, serde_json::from_str(text).unwrap()))
    .collect();
    let mut map: RuleMap = serde_json::from_str(MAPPING).unwrap();
    let dropped = map.entries.remove(0).cite;
    let report = rule_map::check(GAME_RULES, &map, &fixtures);
    assert_eq!(report.unmapped.len(), 1);
    assert!(report.unmapped[0].contains(&dropped));

    let mut wrong = fixtures.clone();
    wrong.get_mut(&Doc::Content).unwrap()["weapons"]["SingleCannon"]["projectile"]["directDamage"] =
        Value::from(16);
    let _removed = wrong
        .get_mut(&Doc::State)
        .unwrap()
        .as_object_mut()
        .unwrap()
        .remove("teamMix");
    let map: RuleMap = serde_json::from_str(MAPPING).unwrap();
    let report = rule_map::check(GAME_RULES, &map, &wrong);
    assert_eq!(report.unmapped, Vec::<String>::new());
    assert!(
        report
            .errors
            .iter()
            .any(|e| e.contains("directDamage is 16")),
        "{:?}",
        report.errors
    );
    assert!(
        report
            .errors
            .iter()
            .any(|e| e.contains("/teamMix not in the fixture")),
        "{:?}",
        report.errors
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The mapping's totals are pinned (ADR 0011, Decision 2), so excluding an in-scope citation or a whole
/// section shows up as a change to this test, not only to the mapping data (T-044 review).
fn mapping_totals_are_pinned() {
    let map: RuleMap = serde_json::from_str(MAPPING).unwrap();
    let fixtures: BTreeMap<Doc, Value> = [
        (Doc::Content, CONTENT),
        (Doc::State, STATE),
        (Doc::Input, INPUT),
        (Doc::Snapshot, SNAPSHOT),
    ]
    .into_iter()
    .map(|(doc, text)| (doc, serde_json::from_str(text).unwrap()))
    .collect();
    let report = rule_map::check(GAME_RULES, &map, &fixtures);
    let excluded: Vec<(&str, usize)> = report
        .excluded
        .iter()
        .map(|(reason, count)| (reason.as_str(), *count))
        .collect();
    // T-506: two attribute rules replaced by the owner's player-owned allocation (docs/specs/game/player-attributes.md).
    assert_eq!((report.mapped, report.hypotheses), (234, 0));
    assert_eq!(
        excluded,
        [
            ("Example", 2),
            ("PostMvp", 159),
            ("Provenance", 9),
            ("Replaced", 11)
        ]
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// T-239: an interior-only map omits both `terrain` and `terrainFile`, a half-present terrain or water without
/// terrain is rejected, and `physicalZones` round-trips and validates.
fn interior_only_map_omits_terrain_and_validates_physical_zones() {
    use crate::content::PhysicalZone;

    let mut content: ContentPack = parse_exact(CONTENT);
    let mut interior = content.maps["world_1"].clone();
    interior.terrain = None;
    interior.terrain_file = None;
    interior.water.clear();
    interior.physical_zones.push(PhysicalZone {
        name: None,
        position: [-754.0, 273.4, -158.2],
        rotation: [1.0, 0.0, 0.0, 0.0],
        scale: [600.0, 600.0, 600.0],
        polyhedron: [
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [0.0, -1.0, 0.0],
            [0.0, 0.0, 1.0],
        ],
        velocity_mod: 1.0,
        gravity_mod: 0.4,
        applied_force: [0.0, 0.0, 0.0],
    });
    let json: Value = serde_json::to_value(&interior).unwrap();
    let object = json.as_object().unwrap();
    assert!(!object.contains_key("terrain"));
    assert!(!object.contains_key("terrainFile"));
    assert!(object.contains_key("physicalZones"));

    let mut env = content.environments["world_1"].clone();
    env.terrain_detail_texture = None;
    let _ = content.maps.insert("interior_test".to_owned(), interior);
    let _ = content.environments.insert("interior_test".to_owned(), env);
    assert_eq!(validate_content(&content), Ok(()));

    let mut half = content.clone();
    half.maps.get_mut("interior_test").unwrap().terrain_file = Some("world_1.ter".to_owned());
    let errors = validate_content(&half).unwrap_err();
    assert!(errors.iter().any(|e| e.at == "/maps/interior_test/terrain"));

    let mut wet = content.clone();
    wet.maps.get_mut("interior_test").unwrap().water = content.maps["world_1"].water.clone();
    let errors = validate_content(&wet).unwrap_err();
    assert!(errors.iter().any(|e| e.at == "/maps/interior_test/water"));

    let mut bad_zone = content;
    bad_zone
        .maps
        .get_mut("interior_test")
        .unwrap()
        .physical_zones[0]
        .scale[0] = 0.0;
    let errors = validate_content(&bad_zone).unwrap_err();
    assert!(
        errors
            .iter()
            .any(|e| e.at == "/maps/interior_test/physicalZones/0")
    );
}

/// INV-NET-008: a replay input may carry view controls, while the simulation owns all shot geometry.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn input_accepts_view_buttons_and_rejects_claimed_shot_geometry() {
    let mut input: Value = serde_json::from_str(INPUT).unwrap();
    input["inputs"][0]["firstPerson"] = Value::Bool(true);
    input["inputs"][0]["freeLook"] = Value::Bool(true);
    let parsed: TickInputs = serde_json::from_value(input.clone()).unwrap();
    assert!(parsed.inputs[0].first_person && parsed.inputs[0].free_look);
    for key in ["muzzlePoint", "muzzleVector", "hitPosition", "eyeTransform"] {
        let mut forged = input.clone();
        forged["inputs"][0][key] = serde_json::json!([10.0, 20.0, 30.0]);
        assert!(
            serde_json::from_value::<TickInputs>(forged).is_err(),
            "{key}"
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// spec: docs/specs/game/player-attributes.md#validation — an allocation passes only inside the per-attribute range
/// and at exactly the budget; the default splits the budget evenly and passes.
fn attribute_allocations_are_bounded_and_sum_to_the_budget() {
    use crate::common::{ATTRIBUTE_BUDGET, ATTRIBUTE_MAX, ATTRIBUTE_MIN, Attributes};

    let even = Attributes::DEFAULT;
    assert_eq!(even.to_array().iter().sum::<u16>(), ATTRIBUTE_BUDGET);
    assert!(even.is_valid_allocation());
    assert!(
        Attributes {
            st: ATTRIBUTE_MAX,
            dx: ATTRIBUTE_MIN,
            iq: ATTRIBUTE_MIN,
            ht: 100
        }
        .is_valid_allocation()
    );
    // Under budget, over budget, one value over the cap, one under the floor, a wrapping sum.
    for bad in [
        Attributes {
            st: 100,
            dx: 100,
            iq: 100,
            ht: 99,
        },
        Attributes {
            st: 100,
            dx: 100,
            iq: 100,
            ht: 101,
        },
        Attributes {
            st: ATTRIBUTE_MAX + 1,
            dx: 50,
            iq: 50,
            ht: 99,
        },
        Attributes {
            st: ATTRIBUTE_MIN - 1,
            dx: 151,
            iq: 100,
            ht: 100,
        },
        Attributes {
            st: 400,
            dx: 0,
            iq: 0,
            ht: 0,
        },
        Attributes {
            st: u16::MAX,
            dx: 1,
            iq: 400,
            ht: 0,
        },
    ] {
        assert!(!bad.is_valid_allocation(), "{bad:?}");
    }
}
