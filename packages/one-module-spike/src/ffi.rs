//! C ABI boundary for the linkage experiment.
//!
//! Every export is prefixed `botzin_spike_`. `rust_*` functions are defined here and called by C++ (or the shell);
//! `cpp_*` functions are defined in `probe.cpp` and called from here.

use crate::{Probe, fs_probe, make_probe, mix_i64, probe_checksum, scale_f64};

/// Exposes Rust's calculation to C++.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust(value: i32) -> i32 {
    crate::transform(value)
}

/// Mixes two 64-bit integers; C++ and the shell call it with values beyond 2^53.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust_mix_i64(left: i64, right: i64) -> i64 {
    mix_i64(left, right)
}

/// Scales a double; C++ and the shell call it.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust_scale_f64(value: f64) -> f64 {
    scale_f64(value)
}

/// Writes the shared record through a pointer owned by the caller.
///
/// # Safety
///
/// `out` must be non-null, aligned for [`Probe`], and valid for a write of one [`Probe`].
#[expect(unsafe_code, reason = "the C ABI passes a raw pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_spike_rust_fill_probe(out: *mut Probe, count: u32) {
    // SAFETY: the caller guarantees `out` is valid for writing one `Probe` (see the `# Safety` section).
    unsafe { out.write(make_probe(count)) };
}

/// Folds a record the caller wrote.
///
/// # Safety
///
/// `probe` must be non-null, aligned for [`Probe`], and point to an initialised [`Probe`].
#[expect(unsafe_code, reason = "the C ABI passes a raw pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_spike_rust_probe_checksum(probe: *const Probe) -> i64 {
    // SAFETY: the caller guarantees `probe` points to an initialised `Probe` (see the `# Safety` section).
    probe_checksum(unsafe { &*probe })
}

/// Allocates `len` bytes in Rust (all `0xA5`) and hands ownership to the caller, who frees them with C `free`.
///
/// This relies on Rust's `System` allocator being the C library's `malloc` on this target.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0xA5_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Frees a block that C++ allocated with `malloc`, through Rust's allocator.
///
/// # Safety
///
/// `ptr` must come from C `malloc(len)` (or `calloc`) and not be used afterwards.
#[expect(unsafe_code, reason = "the C ABI passes a raw pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_spike_rust_free(ptr: *mut u8, len: usize) {
    // SAFETY: a 1-byte alignment is always a valid power of two, and `len` fits in `isize` because the caller
    // allocated it (see the `# Safety` section).
    let layout = unsafe { std::alloc::Layout::from_size_align_unchecked(len, 1) };
    // SAFETY: the caller guarantees the block came from `malloc(len)`; Rust's `System` allocator on this target
    // frees a 1-byte-aligned block with C `free`, so the pointer and layout match.
    unsafe { std::alloc::dealloc(ptr, layout) };
}

/// Runs the `std::fs`, `Instant` and clock checks after C++ created its file; returns 0 or a step number.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust_fs_check() -> i32 {
    fs_probe::check()
}

// The C++ functions are linked only for the Emscripten target.
#[cfg(target_os = "emscripten")]
#[expect(
    unsafe_code,
    reason = "the external C++ declarations are an FFI boundary"
)]
unsafe extern "C" {
    /// Computes a value in C++.
    fn botzin_spike_cpp(value: i32) -> i32;
    /// Mixes two 64-bit integers like [`mix_i64`], in C++.
    fn botzin_spike_cpp_mix_i64(left: i64, right: i64) -> i64;
    /// Scales a double like [`scale_f64`], in C++.
    fn botzin_spike_cpp_scale_f64(value: f64) -> f64;
    /// Writes the shared record in C++.
    fn botzin_spike_cpp_fill_probe(out: *mut Probe, count: u32);
    /// Folds a record in C++.
    fn botzin_spike_cpp_probe_checksum(probe: *const Probe) -> i64;
    /// Allocates `len` bytes with `malloc` (all `0x5A`).
    fn botzin_spike_cpp_alloc(len: usize) -> *mut u8;
    /// Bytes currently in use by the C allocator (`mallinfo().uordblks`).
    fn botzin_spike_cpp_heap_used() -> usize;
    /// Calls `callback(value)` from C++.
    fn botzin_spike_cpp_apply(callback: extern "C" fn(i32) -> i32, value: i32) -> i32;
}

/// Calls the linked C++ function from Rust.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI call and export are the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust_calls_cpp(value: i32) -> i32 {
    // SAFETY: C++ defines this scalar function with the matching C ABI.
    unsafe { botzin_spike_cpp(value) }
}

/// Crosses the boundary from Rust to C++ with the risky types; returns 0 or the number of the first failure.
///
/// Covers `i64`, `f64`, a struct by pointer in both directions, a function pointer, and a block allocated by
/// C++ and freed by Rust.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI calls are the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_rust_abi_selftest() -> i32 {
    const LEFT: i64 = 0x1234_5678_9abc_def0;
    // SAFETY: C++ defines this scalar function with the matching C ABI.
    if unsafe { botzin_spike_cpp_mix_i64(LEFT, -5) } != mix_i64(LEFT, -5) {
        return 1;
    }
    // SAFETY: C++ defines this scalar function with the matching C ABI.
    if unsafe { botzin_spike_cpp_scale_f64(10.0) }.to_bits() != scale_f64(10.0).to_bits() {
        return 2;
    }
    let mut probe = Probe {
        tag: 0,
        wide: 0,
        real: 0.0,
        count: 0,
    };
    // SAFETY: `probe` is a live, aligned, writable `Probe`, and C++ defines the matching layout.
    unsafe { botzin_spike_cpp_fill_probe(&raw mut probe, 9) };
    if probe != make_probe(9) {
        return 3;
    }
    // SAFETY: `probe` is initialised and C++ defines the matching layout.
    if unsafe { botzin_spike_cpp_probe_checksum(&raw const probe) } != probe_checksum(&probe) {
        return 4;
    }
    // SAFETY: C++ defines this function; the callback is a Rust `extern "C"` function with the same signature.
    if unsafe { botzin_spike_cpp_apply(botzin_spike_rust, 20) } != 41 {
        return 5;
    }
    // SAFETY: C++ defines this function with no preconditions.
    let before = unsafe { botzin_spike_cpp_heap_used() };
    // SAFETY: C++ defines this function with no preconditions.
    let block = unsafe { botzin_spike_cpp_alloc(64) };
    if block.is_null() {
        return 6;
    }
    // SAFETY: `block` is non-null and C++ initialised 64 bytes.
    let bytes = unsafe { std::slice::from_raw_parts(block, 64) };
    if bytes.iter().any(|&byte| byte != 0x5A) {
        return 7;
    }
    // SAFETY: C++ defines this function with no preconditions.
    if unsafe { botzin_spike_cpp_heap_used() } <= before {
        return 8;
    }
    // SAFETY: `block` came from `malloc(64)` and is not used again.
    unsafe { botzin_spike_rust_free(block, 64) };
    // SAFETY: C++ defines this function with no preconditions.
    if unsafe { botzin_spike_cpp_heap_used() } != before {
        return 9;
    }
    0
}

/// Triggers a deliberate panic to test the abort path.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[expect(clippy::panic, reason = "this spike must exercise the Rust panic path")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_spike_panic() {
    panic!("T-026 deliberate Rust panic");
}
