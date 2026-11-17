//! C-ABI exports read by the TypeScript shell (`movie-wasm.ts`).
//!
//! The shell allocates an input buffer with [`botzin_movie_alloc`], copies the encoded movie into it and calls
//! [`botzin_movie_create`]. Each frame it calls [`botzin_movie_pose`] with the milliseconds since playback began
//! and reads twelve floats back from linear memory. Every export is a plain `extern "C"` function with scalar
//! arguments, as in the terrain crate (ADR 0007).
//!
//! Input layout, little-endian: `u32` key count, `u32` loop length in ticks, `u32` cyclic flag (0 or 1), the
//! pivot position (three `f32`), pivot axis (three `f32`) and pivot angle in degrees (one `f32`); then per key a
//! `u32` tick, a `u32` interpolation and `f32` position (3) and quaternion `x, y, z, w` (4). The buffer must
//! hold exactly that.
//!
//! Output layout: position x, y, z, then the rotation matrix row by row (nine floats), in Torque axes.

use core::ffi::c_void;

use crate::{Key, Movie, Pose};

/// Number of floats [`botzin_movie_pose`] writes: a position and a 3 x 3 matrix.
const POSE_FLOATS: usize = 12;

/// A built movie and the last pose computed from it.
struct Handle {
    /// The path being played.
    movie: Movie,
    /// The floats of the last [`botzin_movie_pose`] call.
    pose: [f32; POSE_FLOATS],
    /// The time [`botzin_movie_pose_cell`] reads, written by the shell through [`botzin_movie_time_cell`].
    time_ms: f64,
}

/// Reads one little-endian word, advancing the input.
fn word(input: &mut &[u8]) -> Option<u32> {
    let (head, tail) = input.split_at_checked(4)?;
    *input = tail;
    Some(u32::from_le_bytes(head.try_into().ok()?))
}

/// Reads one little-endian float, advancing the input.
fn float(input: &mut &[u8]) -> Option<f32> {
    word(input).map(f32::from_bits)
}

/// Reads three floats.
fn triple(input: &mut &[u8]) -> Option<[f32; 3]> {
    Some([float(input)?, float(input)?, float(input)?])
}

/// Bytes one encoded key occupies: two words and seven floats.
const KEY_BYTES: usize = 36;

/// Decodes the shell's encoded movie, or `None` when it is malformed.
fn decode(bytes: &[u8]) -> Option<Movie> {
    let mut input = bytes;
    let count = usize::try_from(word(&mut input)?).ok()?;
    let length = word(&mut input)?;
    let cyclic = match word(&mut input)? {
        0 => false,
        1 => true,
        _ => return None,
    };
    let position = triple(&mut input)?;
    let axis = triple(&mut input)?;
    let degrees = float(&mut input)?;
    if input.len() != count.checked_mul(KEY_BYTES)? {
        return None;
    }
    let mut keys = Vec::with_capacity(count);
    for _ in 0..count {
        let tick = word(&mut input)?;
        let interpolation = word(&mut input)?;
        let position = triple(&mut input)?;
        let [x, y, z] = triple(&mut input)?;
        let w = float(&mut input)?;
        keys.push(Key {
            interpolation,
            position,
            rotation: [x, y, z, w],
            tick,
        });
    }
    Movie::new(keys, length, cyclic, position, axis, degrees).ok()
}

/// Flattens a pose into the output layout.
fn flatten(pose: &Pose) -> [f32; POSE_FLOATS] {
    let mut floats = [0.0; POSE_FLOATS];
    for (slot, value) in floats.iter_mut().zip(
        pose.position
            .into_iter()
            .chain(pose.rotation.into_iter().flatten()),
    ) {
        *slot = value;
    }
    floats
}

/// Rebuilds the input slice the shell wrote into a buffer from [`botzin_movie_alloc`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
pub(crate) unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    // SAFETY: the caller guarantees `ptr` addresses `len` readable bytes and it is non-null here.
    unsafe { core::slice::from_raw_parts(ptr, len) }
}

/// Allocates a zeroed buffer of `len` bytes for the shell to fill; release it with [`botzin_movie_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_movie_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Releases a buffer from [`botzin_movie_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_movie_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_movie_alloc`.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Decodes an encoded movie and returns an owned handle, or null when the input is malformed. Release a
/// successful handle with [`botzin_movie_free`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes (a [`botzin_movie_alloc`] buffer the shell filled).
#[expect(
    unsafe_code,
    reason = "stable export and validated input at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_create(ptr: *const u8, len: usize) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };
    decode(bytes).map_or(core::ptr::null_mut(), |movie| {
        Box::into_raw(Box::new(Handle {
            movie,
            pose: [0.0; POSE_FLOATS],
            time_ms: 0.0,
        }))
        .cast::<c_void>()
    })
}

/// Returns the loop length in milliseconds, or zero for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_movie_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_duration_ms(handle: *const c_void) -> f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<Handle>().as_ref() }.map_or(0.0, |handle| handle.movie.duration_ms())
}

/// Computes the pose `elapsed_ms` after playback began (time scale 1) and returns a pointer to its twelve floats,
/// valid until the next call or [`botzin_movie_free`]; null for a null handle or a non-finite time.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_movie_create`] that is not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_pose(handle: *mut c_void, elapsed_ms: f64) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    let Some(handle) = (unsafe { handle.cast::<Handle>().as_mut() }) else {
        return core::ptr::null();
    };
    if !elapsed_ms.is_finite() {
        return core::ptr::null();
    }
    handle.pose = flatten(&handle.movie.pose_at(handle.movie.path_time_ms(elapsed_ms)));
    handle.pose.as_ptr()
}

/// Returns the address of the handle's time cell: one `f64` in linear memory the shell writes the elapsed time into, so
/// [`botzin_movie_pose_cell`] needs no number passed across the call (a double argument is boxed by the browser's
/// optimised code, 12 B per call; T-329). The address stays valid until [`botzin_movie_free`]; null for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_movie_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_time_cell(handle: *mut c_void) -> *mut f64 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<Handle>().as_mut() }
        .map_or(core::ptr::null_mut(), |handle| &raw mut handle.time_ms)
}

/// [`botzin_movie_pose`] with the time read from the handle's time cell: the same pose, the same null results.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_movie_create`] that is not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_pose_cell(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    let time_ms =
        unsafe { handle.cast::<Handle>().as_ref() }.map_or(f64::NAN, |handle| handle.time_ms);
    // SAFETY: forwarded from this function's contract.
    unsafe { botzin_movie_pose(handle, time_ms) }
}

/// Releases a handle from [`botzin_movie_create`].
///
/// # Safety
/// `handle` must be null or a live handle that is not used afterwards.
#[expect(
    unsafe_code,
    reason = "stable export and handle release at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_movie_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: the caller passes a handle made by `botzin_movie_create`, which is a boxed `Handle`.
        drop(unsafe { Box::from_raw(handle.cast::<Handle>()) });
    }
}

#[cfg(test)]
mod tests {
    //! The encoding round trip, with synthetic data.
    use super::{
        Handle, KEY_BYTES, POSE_FLOATS, botzin_movie_pose, botzin_movie_pose_cell,
        botzin_movie_time_cell, decode,
    };
    use core::ffi::c_void;

    /// Appends one little-endian word.
    fn push(bytes: &mut Vec<u8>, word: u32) {
        bytes.extend_from_slice(&word.to_le_bytes());
    }

    /// Appends one little-endian float.
    fn push_float(bytes: &mut Vec<u8>, value: f32) {
        push(bytes, value.to_bits());
    }

    /// Encodes a movie of `count` keys, one tick apart, with the shell's layout.
    fn encode(count: u32, cyclic: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        push(&mut bytes, count);
        push(&mut bytes, 10);
        push(&mut bytes, cyclic);
        for value in [1.0, 2.0, 3.0, 0.0, 0.0, 1.0, 0.0] {
            push_float(&mut bytes, value);
        }
        for tick in 0..count {
            push(&mut bytes, tick);
            push(&mut bytes, 1);
            for value in [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0] {
                push_float(&mut bytes, value);
            }
        }
        bytes
    }

    /// A well-formed buffer decodes and the layout is the documented size.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn decodes_the_documented_layout() {
        let bytes = encode(3, 1);
        assert_eq!(bytes.len(), 40 + 3 * KEY_BYTES);
        assert!(decode(&bytes).is_some());
    }

    /// A short, long, empty or flagged-wrong buffer is refused.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn refuses_malformed_buffers() {
        let mut short = encode(3, 1);
        let _ = short.pop();
        assert!(decode(&short).is_none());
        let mut long = encode(3, 1);
        long.push(0);
        assert!(decode(&long).is_none());
        assert!(decode(&encode(0, 1)).is_none());
        assert!(decode(&encode(3, 2)).is_none());
        assert!(decode(&[]).is_none());
    }

    /// The cell form returns the numbers of the argument form, and null for a time that is not finite.
    // T-329: the time cell
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    #[expect(
        unsafe_code,
        reason = "calls the FFI exports on a handle the test owns"
    )]
    fn pose_cell_matches_pose() {
        let movie = decode(&encode(5, 1)).expect("well-formed");
        let mut handle = Handle {
            movie,
            pose: [0.0; POSE_FLOATS],
            time_ms: 0.0,
        };
        let pointer = (&raw mut handle).cast::<c_void>();
        // SAFETY: `pointer` is a live handle used on this thread only.
        let cell = unsafe { botzin_movie_time_cell(pointer) };
        for ms in [0.0_f64, 33.3, 1234.5, 99_999.0] {
            // SAFETY: `cell` points at the live handle's time field.
            unsafe { cell.write(ms) };
            // SAFETY: the handle is live.
            let cell_pose = unsafe { botzin_movie_pose_cell(pointer) };
            // SAFETY: `cell_pose` is the handle's pose array of `POSE_FLOATS`.
            let from_cell = unsafe { core::slice::from_raw_parts(cell_pose, POSE_FLOATS) }.to_vec();
            // SAFETY: the handle is live.
            let arg_pose = unsafe { botzin_movie_pose(pointer, ms) };
            // SAFETY: `arg_pose` is the handle's pose array of `POSE_FLOATS`.
            let from_argument =
                unsafe { core::slice::from_raw_parts(arg_pose, POSE_FLOATS) }.to_vec();
            assert_eq!(from_cell, from_argument);
        }
        // SAFETY: `cell` points at the live handle's time field.
        unsafe { cell.write(f64::NAN) };
        // SAFETY: the handle is live.
        assert!(unsafe { botzin_movie_pose_cell(pointer) }.is_null());
    }
}
