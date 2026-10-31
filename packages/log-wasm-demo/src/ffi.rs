//! C ABI of the demo module. `botzin_demo_run` is called by the browser shell; `botzin_demo_cpp_log` is defined in
//! `demo.cpp`.

use botzin_log::{Level, Value, logger};

/// Fixed timestamp of the demo's Rust records, so the shell can compare them with the TypeScript logger's lines.
pub const DEMO_TIMESTAMP_MS: i64 = 1_793_363_696_789;

#[cfg(target_os = "emscripten")]
mod cpp {
    //! The C++ function this module calls.

    #[expect(unsafe_code, reason = "declares a function defined in C++")]
    unsafe extern "C" {
        /// Logs one record per level through the C ABI.
        pub(super) fn botzin_demo_cpp_log();
    }
}

/// Builds a map value from literal pairs.
fn map<const N: usize>(entries: [(&str, Value); N]) -> Value {
    Value::Map(
        entries
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect(),
    )
}

/// Logs four fixed Rust records, then asks C++ to log four more.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_demo_run() {
    let at = DEMO_TIMESTAMP_MS;

    logger::log_at(
        at,
        Level::Info,
        Some("demo.rust"),
        "peer joined",
        &[map([("id", "ab12".into()), ("rtt", 12.5.into())])],
    );
    logger::log_at(
        at,
        Level::Warn,
        Some("demo.rust"),
        "retrying #r=room&s=hidden",
        &[map([
            ("attempt", 2.into()),
            ("roomSecret", "hidden".into()),
            ("url", "https://x.test/#r=room&s=hidden".into()),
        ])],
    );
    logger::log_at(
        at,
        Level::Error,
        Some("demo"),
        "boom",
        &[Value::List(vec![1.into(), 2.into(), 3.into()])],
    );
    logger::log_at(
        at,
        Level::Debug,
        Some("demo.rust.deep"),
        "nested",
        &[map([(
            "a",
            map([("b", Value::List(vec![Value::Null, true.into()]))]),
        )])],
    );
    #[cfg(target_os = "emscripten")]
    {
        #[expect(unsafe_code, reason = "calls the C++ half of the module")]
        // SAFETY: the function takes no arguments and is linked into the same module.
        unsafe {
            cpp::botzin_demo_cpp_log();
        }
    }
}

#[cfg(test)]
mod tests {
    //! The demo's fixed timestamp matches the one the browser page passes to the TypeScript logger.

    use super::DEMO_TIMESTAMP_MS;

    /// The page's expected line starts with this timestamp.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn demo_timestamp_is_the_page_timestamp() {
        assert_eq!(
            botzin_log::format_timestamp(DEMO_TIMESTAMP_MS),
            "2026-10-30T12:34:56.789Z"
        );
    }
}
