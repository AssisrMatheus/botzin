//! C ABI for the synthetic C++ allocation.

#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "declares the C++ write barrier")]
unsafe extern "C" {
    /// Write barrier implemented by the C++ workload: records the 256-byte block holding `address`.
    fn botzin_snapshot_mark(address: *const u32);
}

/// Host stand-in so native unit tests link without the C++ workload.
#[cfg(not(target_os = "emscripten"))]
fn botzin_snapshot_mark(_address: *const u32) {}

/// Advances an initialized allocation supplied by the C++ workload.
///
/// `block_stride` selects every n-th 256-byte block; a non-zero `track` calls the C++ write barrier
/// before each write (the barrier only reads the block, before Rust writes it).
///
/// # Safety
/// `data` must point to `len` initialized, uniquely borrowed `u32` values.
#[expect(unsafe_code, reason = "the C ABI passes a buffer by pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_rust_tick(
    data: *mut u32,
    len: usize,
    tick: u32,
    block_stride: usize,
    track: u32,
) {
    // SAFETY: the caller provides a valid, uniquely borrowed buffer as specified above.
    let state = unsafe { std::slice::from_raw_parts_mut(data, len) };
    crate::advance(state, tick, block_stride, |index| {
        if track != 0 {
            // SAFETY: `index` is a word index inside the slice that `data` and `len` describe.
            unsafe {
                botzin_snapshot_mark(data.add(index));
            }
        }
    });
}
