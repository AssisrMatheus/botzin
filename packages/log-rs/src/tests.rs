//! Checks `botzin-log-rs` against the fixture shared with `@botzin/log`, byte for byte.

use std::sync::{Arc, Mutex};

use serde_json::Value as Json;

use crate::{ColorMode, Filter, Level, Logger, Record, Rendered, Sink, Value, render};

/// Converts a fixture value; `{"$bytes": N}` becomes `Value::Bytes(N)`.
fn revive(json: &Json) -> Value {
    match json {
        Json::Null => Value::Null,
        Json::Bool(flag) => Value::Bool(*flag),
        Json::Number(number) => number.as_i64().map_or_else(
            || Value::Float(number.as_f64().unwrap_or_default()),
            Value::Int,
        ),
        Json::String(text) => Value::Str(text.clone()),
        Json::Array(items) => Value::List(items.iter().map(revive).collect()),
        Json::Object(map) => map.get("$bytes").and_then(Json::as_u64).map_or_else(
            || {
                Value::Map(
                    map.iter()
                        .map(|(key, item)| (key.clone(), revive(item)))
                        .collect(),
                )
            },
            |length| Value::Bytes(usize::try_from(length).unwrap_or_default()),
        ),
    }
}

/// The fixture file, parsed.
fn fixture() -> Json {
    serde_json::from_str(include_str!("../../log/fixtures/log.json")).unwrap_or(Json::Null)
}

/// Reads a string field of a fixture object.
fn field<'a>(json: &'a Json, key: &str) -> &'a str {
    json.get(key).and_then(Json::as_str).unwrap_or_default()
}

/// Converts the fixture's `css` object into a `Rendered`.
fn css_of(json: &Json) -> Rendered {
    Rendered {
        args: json
            .get("args")
            .and_then(Json::as_array)
            .map(|args| {
                args.iter()
                    .map(|arg| arg.as_str().unwrap_or_default().to_owned())
                    .collect()
            })
            .unwrap_or_default(),
        format: field(json, "format").to_owned(),
    }
}

/// A sink that keeps what it receives.
#[derive(Default)]
struct Capture(Mutex<Vec<(Level, Rendered)>>);

impl Sink for Capture {
    /// Stores the record.
    fn write(&self, level: Level, rendered: &Rendered) {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push((level, rendered.clone()));
    }
}

/// Every fixture record renders to its expected `none`, `ansi` and `css` output.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn fixture_records_render_byte_for_byte() {
    let fixture = fixture();
    let records = fixture
        .get("records")
        .and_then(Json::as_array)
        .cloned()
        .unwrap_or_default();
    let mut failures = Vec::new();

    assert!(records.len() >= 20, "fixture has {} records", records.len());
    for entry in &records {
        let data: Vec<Value> = entry
            .get("data")
            .and_then(Json::as_array)
            .map(|items| items.iter().map(revive).collect())
            .unwrap_or_default();
        let record = Record {
            data: &data,
            level: Level::parse(field(entry, "level")).unwrap_or(Level::Error),
            scope: entry.get("scope").and_then(Json::as_str),
            timestamp_ms: entry.get("ts").and_then(Json::as_i64).unwrap_or_default(),
            title: field(entry, "title"),
        };
        let name = field(entry, "name");
        let plain = |format: &str| Rendered {
            args: Vec::new(),
            format: format.to_owned(),
        };

        for (mode, key) in [(ColorMode::None, "none"), (ColorMode::Ansi, "ansi")] {
            let expected = plain(field(entry, key));
            let actual = render(&record, mode);

            if actual != expected {
                failures.push(format!(
                    "{name} [{key}]\n  expected {expected:?}\n  actual   {actual:?}"
                ));
            }
        }
        let expected = css_of(entry.get("css").unwrap_or(&Json::Null));
        let actual = render(&record, ColorMode::Css);

        if actual != expected {
            failures.push(format!(
                "{name} [css]\n  expected {expected:?}\n  actual   {actual:?}"
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "{} mismatches:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// Every fixture filter case agrees with `Filter::is_enabled`.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn fixture_filters_agree() {
    let fixture = fixture();
    let groups = fixture
        .get("filters")
        .and_then(Json::as_array)
        .cloned()
        .unwrap_or_default();
    let mut failures = Vec::new();

    assert!(
        groups.len() >= 10,
        "fixture has {} filter groups",
        groups.len()
    );
    for group in &groups {
        let spec = field(group, "spec");
        let filter = Filter::parse(spec);

        for case in group
            .get("cases")
            .and_then(Json::as_array)
            .into_iter()
            .flatten()
        {
            let level = Level::parse(field(case, "level")).unwrap_or(Level::Error);
            let scope = case.get("scope").and_then(Json::as_str);
            let expected = case
                .get("enabled")
                .and_then(Json::as_bool)
                .unwrap_or_default();

            if filter.is_enabled(level, scope) != expected {
                failures.push(format!(
                    "spec {spec:?}: {} {scope:?} expected {expected}",
                    level.name()
                ));
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// A logger drops records below its floor and stamps the ones it keeps.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn logger_filters_and_writes() {
    let capture = Arc::new(Capture::default());
    let logger = Logger::new("warn", ColorMode::None, capture.clone());

    logger.log_at(0, Level::Info, Some("net"), "hidden", &[]);
    logger.log_at(0, Level::Warn, Some("net"), "shown", &[Value::Int(1)]);

    let seen = capture
        .0
        .lock()
        .map(|lines| lines.clone())
        .unwrap_or_default();

    assert_eq!(seen.len(), 1);
    assert_eq!(
        seen.first().map(|(_, rendered)| rendered.format.as_str()),
        Some("1970-01-01T00:00:00.000Z [warn] [net] shown 1")
    );
}

/// INV-NET-003: a room URL fragment and a secret key never appear in a rendered line.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn secrets_never_reach_the_line() {
    let data = [
        Value::Map(vec![(
            "roomSecret".to_owned(),
            Value::Str("SECRET123".to_owned()),
        )]),
        Value::Str("https://x.test/#r=room1&s=SECRET123".to_owned()),
    ];
    let record = Record {
        data: &data,
        level: Level::Info,
        scope: Some("net"),
        timestamp_ms: 0,
        title: "joining password=SECRET123",
    };
    let line = render(&record, ColorMode::None).format;

    assert!(!line.contains("SECRET123"), "{line}");
}

/// Calls `botzin_log_enabled` with a byte string, as C++ would.
#[expect(unsafe_code, reason = "calls the C ABI export as C++ does")]
fn abi_enabled(level: u32, scope: &[u8]) -> i32 {
    // SAFETY: the pointer and length come from a live slice.
    unsafe { crate::ffi::botzin_log_enabled(level, scope.as_ptr(), scope.len()) }
}

/// Calls `botzin_log_configure` with a byte string, as C++ would.
#[expect(unsafe_code, reason = "calls the C ABI export as C++ does")]
fn abi_configure(spec: &[u8]) -> i32 {
    // SAFETY: the pointer and length come from a live slice.
    unsafe { crate::ffi::botzin_log_configure(spec.as_ptr(), spec.len()) }
}

/// Calls `botzin_log_write` with a scope and a title, as C++ would.
#[expect(unsafe_code, reason = "calls the C ABI export as C++ does")]
fn abi_write(level: u32, scope: &[u8], title: &[u8]) {
    // SAFETY: both pointer and length pairs come from live slices.
    unsafe {
        crate::ffi::botzin_log_write(
            level,
            scope.as_ptr(),
            scope.len(),
            title.as_ptr(),
            title.len(),
        );
    }
}

/// The C ABI configures the process-wide filter and answers `enabled`; this is the only test that touches it.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn c_abi_configures_and_filters() {
    assert_eq!(abi_configure(b"info,net:debug"), 0);
    assert_eq!(abi_enabled(0, b"net.rtc"), 1);
    assert_eq!(abi_enabled(0, b"sim"), 0);
    assert_eq!(abi_enabled(1, b""), 1);
    assert_eq!(abi_enabled(9, b"net.rtc"), 0);
    assert_eq!(crate::ffi::botzin_log_set_color_mode(7), -1);
    assert_eq!(crate::ffi::botzin_log_set_color_mode(0), 0);
    // A write below the floor and one with an invalid level must not panic.
    abi_write(0, b"sim", b"below the floor");
    abi_write(9, b"", b"");
}

#[test]
/// Scope matching keeps case folding and the dot-child boundary, including Unicode casing.
fn filter_scope_case_and_child_boundary() {
    let filter = Filter::parse("net:debug,οσ:debug,ος:info");
    assert!(filter.is_enabled(Level::Debug, Some("NET.RTC")));
    assert!(!filter.is_enabled(Level::Debug, Some("NETWORK")));
    assert!(filter.is_enabled(Level::Debug, Some("ΟΣ.X")));
    assert!(!filter.is_enabled(Level::Debug, Some("ΟΣ")));
    assert!(filter.is_enabled(Level::Info, Some("ΟΣ")));
}
