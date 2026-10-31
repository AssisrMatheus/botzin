//! C-ABI test surface read by the TypeScript shell (`src/snapshot-wasm.ts`).
//!
//! The shell allocates input buffers with [`botzin_snapshot_alloc`], copies a content document and a snapshot
//! JSON document into them, and calls [`botzin_snapshot_encode_json`]. The result is an opaque handle: ask it
//! for [`botzin_snapshot_error`] (0 is success), then read [`botzin_snapshot_len`] bytes at
//! [`botzin_snapshot_ptr`] before the next call into the module, and release it with
//! [`botzin_snapshot_free`]. The simulation does not use this surface: it calls [`crate::write()`] with its own
//! state. Exports are plain `extern "C"` functions with scalar arguments (ADR 0007).

use core::ffi::c_void;

use botzin_game_schema::snapshot::RenderSnapshot;

use crate::{ContentIndex, TailMode, write};

/// Error code: the content document is not JSON with `bots` and `weapons` objects.
const CONTENT_JSON: u32 = 1;
/// Error code: the snapshot document does not parse as a `RenderSnapshot`.
const SNAPSHOT_JSON: u32 = 2;

/// What one encode produced.
pub(crate) struct Output {
    /// The snapshot bytes; empty on failure.
    pub(crate) bytes: Vec<u8>,
    /// 0, or the failure code.
    pub(crate) error: u32,
}

/// Rebuilds the input slice the shell wrote into a buffer from [`botzin_snapshot_alloc`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    // SAFETY: the caller guarantees `ptr` addresses `len` readable bytes and it is non-null here.
    unsafe { core::slice::from_raw_parts(ptr, len) }
}

/// Borrows the output behind a handle, or `None` for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer returned by [`botzin_snapshot_encode_json`].
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
unsafe fn output<'a>(handle: *const c_void) -> Option<&'a Output> {
    // SAFETY: the caller guarantees the handle is null or a live `Output` from `botzin_snapshot_encode_json`.
    unsafe { handle.cast::<Output>().as_ref() }
}

/// Encodes the two JSON documents; every failure becomes a code in the returned output.
pub(crate) fn encode(content: &[u8], snapshot: &[u8], mode: TailMode) -> Output {
    let failed = |error| Output {
        bytes: Vec::new(),
        error,
    };
    let Ok(text) = core::str::from_utf8(content) else {
        return failed(CONTENT_JSON);
    };
    let Ok(index) = ContentIndex::from_content_json(text) else {
        return failed(CONTENT_JSON);
    };
    let Ok(parsed) = serde_json::from_slice::<RenderSnapshot>(snapshot) else {
        return failed(SNAPSHOT_JSON);
    };
    match write(&parsed, &index, mode) {
        Ok(bytes) => Output { bytes, error: 0 },
        Err(error) => failed(error.code()),
    }
}

/// Allocates a zeroed buffer of `len` bytes for the shell to fill; release it with [`botzin_snapshot_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_snapshot_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Releases a buffer from [`botzin_snapshot_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_snapshot_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_snapshot_alloc`.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Encodes a snapshot JSON document into the v3 byte layout and returns a handle to the result (never null).
/// `skip_tail` non-zero writes a tail length of 0. Release the handle with [`botzin_snapshot_free`].
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_snapshot_alloc`] the shell
/// filled), or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_encode_json(
    content_ptr: *const u8,
    content_len: usize,
    snapshot_ptr: *const u8,
    snapshot_len: usize,
    skip_tail: u32,
) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let content = unsafe { input(content_ptr, content_len) };
    // SAFETY: forwarded from this function's contract.
    let snapshot = unsafe { input(snapshot_ptr, snapshot_len) };
    let mode = if skip_tail == 0 {
        TailMode::Include
    } else {
        TailMode::Skip
    };
    Box::into_raw(Box::new(encode(content, snapshot, mode))).cast::<c_void>()
}

/// Returns 0 when the encode succeeded, else a code: 1 content JSON, 2 snapshot JSON, 3 version, 4 unknown key,
/// 5 limit, 6 team 0, 7 tail. A null handle reports 1.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_snapshot_encode_json`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_error(handle: *const c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { output(handle) }.map_or(CONTENT_JSON, |found| found.error)
}

/// Returns the address of the snapshot bytes, or null for a null handle. Valid until the next call into the
/// module that allocates, and until the handle is freed.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_snapshot_encode_json`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_ptr(handle: *const c_void) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { output(handle) }.map_or(core::ptr::null(), |found| found.bytes.as_ptr())
}

/// Returns the number of snapshot bytes, or 0 for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_snapshot_encode_json`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_len(handle: *const c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { output(handle) }.map_or(0, |found| found.bytes.len())
}

/// Releases a handle from [`botzin_snapshot_encode_json`].
///
/// # Safety
/// `handle` must be null or a live handle that is not used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_snapshot_free(handle: *mut c_void) {
    if handle.is_null() {
        return;
    }
    // SAFETY: the caller passes a handle made by `botzin_snapshot_encode_json`, which is a boxed `Output`.
    drop(unsafe { Box::from_raw(handle.cast::<Output>()) });
}
