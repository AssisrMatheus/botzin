//! Hello-world crate for the Rust to WebAssembly pipeline (T-023, ADR 0007).
//!
//! The safe Rust API lives at the crate root. [`ffi`] exports it to the TypeScript shell through the C ABI,
//! the same boundary Rust game code will use beside Torque's C++ inside one Emscripten module.

pub mod ffi;

/// Greeting the shell reads out of WebAssembly memory to prove that strings cross the boundary.
pub const GREETING: &str = "Olá do Botzin, em Rust!";

/// Adds two tick counts, wrapping on overflow so the result is identical on every platform.
#[must_use]
pub const fn add(left: i32, right: i32) -> i32 {
    left.wrapping_add(right)
}

#[cfg(test)]
mod tests {
    //! Unit tests. `cargo test` runs them natively; under `wasm32-unknown-unknown` the
    //! `wasm-bindgen-test-runner` runs the same tests in Node (`pnpm test`).

    use super::{GREETING, add};

    /// Adding small numbers gives their sum.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn adds_small_numbers() {
        assert_eq!(add(2, 3), 5, "2 + 3");
    }

    /// Overflow wraps instead of panicking, so native and WebAssembly builds agree.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn wraps_on_overflow() {
        assert_eq!(add(i32::MAX, 1), i32::MIN, "i32::MAX + 1 wraps");
    }

    /// The greeting is UTF-8 with a non-ASCII character, so the shell must decode bytes, not chars.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn greeting_is_multibyte_utf8() {
        assert!(
            GREETING.len() > GREETING.chars().count(),
            "has a multibyte char"
        );
    }
}
