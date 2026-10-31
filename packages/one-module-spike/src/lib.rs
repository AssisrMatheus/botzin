//! One-module Rust and C++ linkage experiment.

pub mod ffi;
pub mod fs_probe;

/// Computes a value from the caller's input.
#[must_use]
pub const fn transform(value: i32) -> i32 {
    add(value.wrapping_mul(2), 1)
}

/// Adds values with explicit wrapping semantics.
#[must_use]
pub const fn add(left: i32, right: i32) -> i32 {
    left.wrapping_add(right)
}

/// Record that crosses the C boundary by pointer; `probe.cpp` declares the same layout.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Probe {
    /// One byte followed by padding, so a layout mismatch moves every later field.
    pub tag: u8,
    /// Wider than JavaScript's safe integer range.
    pub wide: i64,
    /// A double, 8-aligned.
    pub real: f64,
    /// A trailing 32-bit field, followed by tail padding.
    pub count: u32,
}

// The wasm32 layout both languages must agree on; `probe.cpp` asserts the same numbers.
const _: () = {
    assert!(size_of::<Probe>() == 32);
    assert!(align_of::<Probe>() == 8);
    assert!(core::mem::offset_of!(Probe, tag) == 0);
    assert!(core::mem::offset_of!(Probe, wide) == 8);
    assert!(core::mem::offset_of!(Probe, real) == 16);
    assert!(core::mem::offset_of!(Probe, count) == 24);
};

/// Mixes two 64-bit values with wrapping arithmetic, for the `i64` boundary check.
#[must_use]
pub const fn mix_i64(left: i64, right: i64) -> i64 {
    left.wrapping_mul(3).wrapping_add(right)
}

/// Scales a double exactly (powers of two and short fractions), for the `f64` boundary check.
#[must_use]
pub const fn scale_f64(value: f64) -> f64 {
    value * 1.5 + 0.25
}

/// Builds the record both languages write and verify.
#[must_use]
pub const fn make_probe(count: u32) -> Probe {
    Probe {
        tag: 7,
        wide: 0x0123_4567_89ab_cdef,
        real: -2.5,
        count,
    }
}

/// Folds an integer view of a record into one value, so either side can check what the other wrote.
#[must_use]
pub fn probe_checksum(probe: &Probe) -> i64 {
    probe
        .wide
        .wrapping_add(i64::from(probe.tag))
        .wrapping_add(i64::from(probe.count))
}

#[cfg(test)]
mod tests {
    //! Check the pure calculations on native and WebAssembly targets.
    use super::{Probe, make_probe, mix_i64, probe_checksum, scale_f64};

    /// The transformation uses the caller's input.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn transforms() {
        assert_eq!(super::transform(20), 41);
    }

    /// The boundary helpers give the values the browser check expects.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn boundary_helpers() {
        assert_eq!(mix_i64(0x1234_5678_9abc_def0, 5), 0x369d_0369_d036_9cd5);
        assert_eq!(scale_f64(10.0).to_bits(), 15.25_f64.to_bits());
        let probe: Probe = make_probe(9);
        assert_eq!(probe_checksum(&probe), 0x0123_4567_89ab_cdef + 7 + 9);
    }
}
