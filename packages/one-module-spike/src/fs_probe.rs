//! Standard-library checks whose result depends on the C library's struct layouts.
//!
//! The prebuilt `wasm32-unknown-emscripten` `std` hard-codes the layout of `stat`, `dirent` and `timespec`
//! (through the `libc` crate). If those differ from the linked Emscripten headers, these calls read garbage,
//! which is the undefined behaviour the rustc platform page warns about.

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

/// File C++ creates with `fopen` before Rust inspects it.
pub const CPP_FILE: &str = "/spike-cpp.txt";
/// File Rust creates with `std::fs` before C++ reads it with `fopen`.
pub const RUST_FILE: &str = "/spike-rust.txt";
/// Contents of [`CPP_FILE`].
pub const CPP_TEXT: &str = "hello";
/// Contents of [`RUST_FILE`].
pub const RUST_TEXT: &str = "rust-wrote";

/// Verifies what C++ wrote through `std::fs` (`stat`, `dirent`, `read`), then writes [`RUST_FILE`].
///
/// Returns 0 on success, or the number of the first failing step.
#[must_use]
pub fn check() -> i32 {
    let Ok(meta) = fs::metadata(CPP_FILE) else {
        return 1;
    };
    if !meta.is_file() || meta.len() != 5 {
        return 2;
    }
    if !fs::read_to_string(CPP_FILE).is_ok_and(|text| text == CPP_TEXT) {
        return 3;
    }
    let Ok(entries) = fs::read_dir("/") else {
        return 4;
    };
    if !entries
        .filter_map(Result::ok)
        .any(|entry| entry.file_name() == "spike-cpp.txt")
    {
        return 5;
    }
    // 2020-01-01T00:00:00Z: a wrong `timespec` layout reads zero or garbage here.
    let Ok(since_epoch) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return 6;
    };
    if since_epoch.as_secs() < 1_577_836_800 {
        return 7;
    }
    if fs::write(RUST_FILE, RUST_TEXT).is_err() {
        return 8;
    }
    0
}
