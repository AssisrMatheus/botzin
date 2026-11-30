//! The `.wasm` validator entry: C-ABI exports over [`crate::validate::validate`] with the sim linked in
//! ([`NativeEngine::embedded`], its build id the hash of the shipped sim `.wasm` it was built with).
//!
//! The host (a Workers isolate, `wasmtime`, Bun) allocates buffers with [`botzin_validator_alloc`], fills them with
//! the manifest, the three derived documents and the replay, calls [`botzin_validator_validate`], and reads the
//! outcome: the return value (0 valid, else [`crate::verdict::Reason::code`], or 12 for a manifest that does not
//! parse), [`botzin_validator_tick`], and the one-line report at [`botzin_validator_report_ptr`]. A session lives
//! only inside one call; nothing is kept between calls except the last report.

use core::cell::RefCell;

use crate::docs::{Documents, Manifest};
use crate::engine::{BUILD_ID, NativeEngine};
use crate::validate::{validate, validate_ranked};

/// The code returned when the manifest does not parse.
const MANIFEST: u32 = 12;

thread_local! {
    /// The last call's report line.
    static REPORT: RefCell<String> = const { RefCell::new(String::new()) };
    /// The last call's tick.
    static TICK: RefCell<u32> = const { RefCell::new(0) };
}

/// Rebuilds the slice the host wrote into a buffer from [`botzin_validator_alloc`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the host's pointers"
)]
unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    // SAFETY: the caller guarantees `ptr` addresses `len` readable bytes and it is non-null here.
    unsafe { core::slice::from_raw_parts(ptr, len) }
}

/// Allocates a zeroed buffer of `len` bytes for the host to fill; release it with [`botzin_validator_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Releases a buffer from [`botzin_validator_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_validator_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_validator_alloc`.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Re-simulates a replay. Arguments are pointer and length pairs: the manifest JSON, the content pack, the
/// derived terrain, the derived shape blob and the replay. Returns 0 for a valid replay, else the reason code.
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_validator_alloc`] the host
/// filled), or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_validate(
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe {
        run(
            false,
            [
                (manifest_ptr, manifest_len),
                (content_ptr, content_len),
                (terrain_ptr, terrain_len),
                (shapes_ptr, shapes_len),
                (replay_ptr, replay_len),
            ],
        )
    }
}

/// [`botzin_validator_validate`] for a ranked match (`crate::validate::validate_ranked`): a valid replay that is not
/// signed by every seat, or whose seed is not the seats' commit-reveal, returns 15 (INV-NET-007, INV-NET-009). The
/// report line of a valid replay carries the per-seat values ADR 0062 awards from.
///
/// # Safety
/// As [`botzin_validator_validate`].
// INV-NET-007, INV-NET-009, ADR 0062
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_validate_ranked(
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe {
        run(
            true,
            [
                (manifest_ptr, manifest_len),
                (content_ptr, content_len),
                (terrain_ptr, terrain_len),
                (shapes_ptr, shapes_len),
                (replay_ptr, replay_len),
            ],
        )
    }
}

/// Validates the manifest, documents and replay the host passed (in that order), keeps the tick and the report
/// line, and returns the code.
///
/// # Safety
/// Each pointer must address its length of readable bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the host's pointers"
)]
unsafe fn run(ranked: bool, buffers: [(*const u8, usize); 5]) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let [manifest, content, terrain, shapes, replay] =
        buffers.map(|(ptr, len)| unsafe { input(ptr, len) });
    let (code, tick, line) = match Manifest::parse(manifest) {
        Ok(manifest) => {
            let docs = Documents {
                content,
                terrain,
                shapes,
            };
            let mut engine = NativeEngine::embedded();
            let verdict = if ranked {
                validate_ranked(&mut engine, &manifest, &docs, replay, &[], None)
            } else {
                validate(&mut engine, &manifest, &docs, replay)
            };
            (verdict.code(), verdict.tick(), verdict.to_string())
        }
        Err(error) => (MANIFEST, 0, format!("INVALID tick=0 manifest: {error}")),
    };

    TICK.with(|cell| *cell.borrow_mut() = tick);
    REPORT.with(|cell| *cell.borrow_mut() = line);
    code
}

/// The tick of the last verdict: where an invalid replay first fails, the tick count of a valid one.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_tick() -> u32 {
    TICK.with(|cell| *cell.borrow())
}

/// The address of the last verdict's one-line report (UTF-8); valid until the next call.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_report_ptr() -> *const u8 {
    REPORT.with(|cell| cell.borrow().as_ptr())
}

/// The length of the last verdict's report.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_report_len() -> usize {
    REPORT.with(|cell| cell.borrow().len())
}

/// The address of the sim build id (the `SHA-256` of the shipped sim `.wasm`) this validator embeds.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_build_ptr() -> *const u8 {
    BUILD_ID.as_ptr()
}

/// The length of the embedded sim build id.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_build_len() -> usize {
    BUILD_ID.len()
}
