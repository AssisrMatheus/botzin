//! C-ABI exports read by the TypeScript shell (`hello-wasm.ts`).
//!
//! Every export is a plain `extern "C"` function with scalar arguments, so it links the same way into a
//! standalone `wasm32-unknown-unknown` module and into an Emscripten module beside C++ (ADR 0007).

use crate::{GREETING, add};

/// Exports [`add`] to the shell.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_hello_add(left: i32, right: i32) -> i32 {
    add(left, right)
}

/// Returns the address of [`GREETING`] in linear memory; the shell reads [`botzin_hello_greeting_len`] bytes.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_hello_greeting_ptr() -> *const u8 {
    GREETING.as_ptr()
}

/// Returns the length in bytes of [`GREETING`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_hello_greeting_len() -> usize {
    GREETING.len()
}
