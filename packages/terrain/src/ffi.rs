//! C-ABI exports read by the TypeScript shell (`terrain-wasm.ts`).
//!
//! The shell allocates an input buffer with [`botzin_terrain_alloc`], copies a `.ter` file into it, calls
//! [`botzin_terrain_load`] and reads the arrays it needs straight out of linear memory. A loaded terrain is an
//! opaque handle (a pointer the shell never dereferences) that [`botzin_terrain_free`] releases. Every export is
//! a plain `extern "C"` function with scalar arguments, so it links the same way into a standalone
//! `wasm32-unknown-unknown` module and into an Emscripten module beside C++ (ADR 0007).

use core::ffi::c_void;

use crate::{Terrain, TerrainError, parse};

/// Generates foliage from the bridge's encoded scene and returns an owned handle, or null for invalid input.
/// Release a successful handle with [`botzin_terrain_foliage_free`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes from a live input buffer.
#[expect(
    unsafe_code,
    reason = "stable export and validated input at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_foliage_create(ptr: *const u8, len: usize) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };
    crate::foliage_content::generate(bytes).map_or(core::ptr::null_mut(), |items| {
        Box::into_raw(Box::new(items)).cast::<c_void>()
    })
}

/// Returns the number of six-float foliage records in a live handle, or zero for null.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_terrain_foliage_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_foliage_count(handle: *const c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<Vec<f32>>().as_ref() }.map_or(0, |items| items.len() / 6)
}

/// Returns the first float of the foliage records, valid until the handle is freed.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_terrain_foliage_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_foliage_ptr(handle: *const c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<Vec<f32>>().as_ref() }.map_or(core::ptr::null(), Vec::as_ptr)
}

/// Releases an owned foliage handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_terrain_foliage_create`] and not used again.
#[expect(
    unsafe_code,
    reason = "stable export and handle release at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_foliage_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: the caller passes a live handle returned by `botzin_terrain_foliage_create`.
        drop(unsafe { Box::from_raw(handle.cast::<Vec<f32>>()) });
    }
}

/// Error code returned by [`botzin_terrain_error`] for a file that parses; the others are `1 + ` the
/// [`TerrainError`] variant index (`Truncated`, `Version`, `Name`, `Trailing`).
const OK: u32 = 0;

/// Maps a parse failure to the numeric code the shell reads.
const fn code(error: &TerrainError) -> u32 {
    match error {
        TerrainError::Truncated => 1,
        TerrainError::Version => 2,
        TerrainError::Name => 3,
        TerrainError::Trailing => 4,
    }
}

/// Rebuilds the input slice the shell wrote into a buffer from [`botzin_terrain_alloc`].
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

/// Borrows the terrain behind a handle, or `None` for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer returned by [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
unsafe fn terrain<'a>(handle: *const c_void) -> Option<&'a Terrain> {
    // SAFETY: the caller guarantees the handle is null or a live `Terrain` from `botzin_terrain_load`.
    unsafe { handle.cast::<Terrain>().as_ref() }
}

/// Allocates a zeroed buffer of `len` bytes for the shell to fill; release it with [`botzin_terrain_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_terrain_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Releases a buffer from [`botzin_terrain_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_terrain_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_terrain_alloc`.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Parses the bytes without keeping the result and returns `0` for a valid file, else an error code
/// (`1` truncated, `2` version, `3` material name, `4` trailing bytes).
///
/// # Safety
/// `ptr` must point to `len` readable bytes (a [`botzin_terrain_alloc`] buffer the shell filled).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_error(ptr: *const u8, len: usize) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };
    parse(bytes).map_or_else(|error| code(&error), |_| OK)
}

/// Parses the bytes and returns an owned terrain handle, or null when the file is invalid (ask
/// [`botzin_terrain_error`] why). Release it with [`botzin_terrain_free`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes (a [`botzin_terrain_alloc`] buffer the shell filled).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_load(ptr: *const u8, len: usize) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };
    parse(bytes).map_or(core::ptr::null_mut(), |loaded| {
        Box::into_raw(Box::new(loaded)).cast::<c_void>()
    })
}

/// Releases a handle from [`botzin_terrain_load`].
///
/// # Safety
/// `handle` must be null or a live handle that is not used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_free(handle: *mut c_void) {
    if handle.is_null() {
        return;
    }
    // SAFETY: the caller passes a handle made by `botzin_terrain_load`, which is a boxed `Terrain`.
    drop(unsafe { Box::from_raw(handle.cast::<Terrain>()) });
}

/// Returns the number of samples in each field (`256 * 256`).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_terrain_cells() -> usize {
    crate::CELLS
}

/// Returns the smallest raw height (11.5 fixed point), or zero for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_height_min(handle: *const c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }.map_or(0, |found| u32::from(found.height_range().0))
}

/// Returns the largest raw height (11.5 fixed point), or zero for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_height_max(handle: *const c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }.map_or(0, |found| u32::from(found.height_range().1))
}

/// Returns the address of the `u16` little-endian height samples (row-major, `botzin_terrain_cells` of them).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_heights_ptr(handle: *const c_void) -> *const u16 {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }.map_or(core::ptr::null(), |found| found.heights.as_ptr())
}

/// Returns the address of the `u8` material/flag map: bits 0..2 are the base material, bit 7 the persisted
/// "modified" flag (`terrData.cc`, `TerrainFile::MATERIAL_GROUP_MASK` and `Material::PersistMask`).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_flags_ptr(handle: *const c_void) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }.map_or(core::ptr::null(), |found| found.material_flags.as_ptr())
}

/// Returns how many materials (and alpha maps) the terrain has.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_material_count(handle: *const c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }.map_or(0, |found| found.material_names.len())
}

/// Returns the address of material `index`'s UTF-8 path, or null when there is no such material.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_material_name_ptr(
    handle: *const c_void,
    index: usize,
) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }
        .and_then(|found| found.material_names.get(index))
        .map_or(core::ptr::null(), |name| name.as_ptr())
}

/// Returns the byte length of material `index`'s path, or zero when there is no such material.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_material_name_len(
    handle: *const c_void,
    index: usize,
) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }
        .and_then(|found| found.material_names.get(index))
        .map_or(0, String::len)
}

/// Returns the address of material `index`'s `u8` opacity map (`botzin_terrain_cells` bytes), or null.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_load`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_alpha_ptr(
    handle: *const c_void,
    index: usize,
) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { terrain(handle) }
        .and_then(|found| found.alpha_maps.get(index))
        .map_or(core::ptr::null(), Vec::as_ptr)
}

/// Builds the chunk level-of-detail state (`lod.rs`) from the raw heights, `len` bytes of little-endian `u16` samples at
/// `ptr` (a buffer from [`botzin_terrain_alloc`]), or returns null when they are not the 65536 samples of a block.
/// Release the handle with [`botzin_terrain_lod_free`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_create(
    ptr: *const u8,
    len: usize,
    square_size: f32,
) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };
    let heights: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .copied()
        .map(u16::from_le_bytes)
        .collect();
    crate::lod::TerrainLod::new(&heights, square_size).map_or(core::ptr::null_mut(), |state| {
        Box::into_raw(Box::new(state)).cast::<c_void>()
    })
}

/// Borrows the level-of-detail state behind a handle, or `None` for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_terrain_lod_create`], with no other live reference.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
unsafe fn lod<'a>(handle: *mut c_void) -> Option<&'a mut crate::lod::TerrainLod> {
    // SAFETY: the caller guarantees the handle is null or a live `TerrainLod` from `botzin_terrain_lod_create`.
    unsafe { handle.cast::<crate::lod::TerrainLod>().as_mut() }
}

/// Selects the chunk levels for a block-local camera and rebuilds the vertices and triangles; returns the vertex count
/// (read the index count with [`botzin_terrain_lod_index_count`]).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_update(
    handle: *mut c_void,
    x: f32,
    y: f32,
    z: f32,
    pixel_error: f32,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(0, |state| {
        let (vertices, _) = state.update([x, y, z], pixel_error);
        u32::try_from(vertices).unwrap_or(u32::MAX)
    })
}

/// [`botzin_terrain_lod_update`] with its inputs in linear memory (T-340: a double argument is boxed for each call): `args`
/// points at five `f32`s the shell wrote, the camera `x`, `y`, `z` in the block's space, then the screen error and
/// `dglProjectRadius(1, 1)` the pixel error is computed from (`lod::pixel_error`, the value
/// [`botzin_terrain_lod_pixel_error`] returns). Returns the vertex count, or zero for a null handle or pointer.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`]; `args` must be null or point at five readable
/// `f32`s.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_update_block(
    handle: *mut c_void,
    args: *const f32,
) -> u32 {
    if args.is_null() {
        return 0;
    }
    // SAFETY: the caller guarantees `args` points at five readable `f32`s.
    let block = unsafe { core::slice::from_raw_parts(args, 5) };
    let &[x, y, z, screen_error, world_to_screen] = block else {
        return 0;
    };
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(0, |state| {
        let (vertices, _) = state.update(
            [x, y, z],
            crate::lod::pixel_error(screen_error, world_to_screen),
        );
        u32::try_from(vertices).unwrap_or(u32::MAX)
    })
}

/// Returns the number of indices of the last update, or zero for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_index_count(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(0, |state| {
        u32::try_from(state.indices().len()).unwrap_or(u32::MAX)
    })
}

/// Returns the address of the last update's `f32` positions (three per vertex), valid until the next update.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_positions_ptr(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(core::ptr::null(), |state| state.positions().as_ptr())
}

/// Returns the address of the last update's `f32` texture coordinates (two per vertex).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_uvs_ptr(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(core::ptr::null(), |state| state.uvs().as_ptr())
}

/// Returns the address of the last update's `f32` normals (three per vertex).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_normals_ptr(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(core::ptr::null(), |state| state.normals().as_ptr())
}

/// Returns the address of the last update's `u32` triangle indices.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_indices_ptr(handle: *mut c_void) -> *const u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { lod(handle) }.map_or(core::ptr::null(), |state| state.indices().as_ptr())
}

/// Returns the most vertices an update can produce.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_terrain_lod_max_vertices() -> usize {
    crate::lod::TerrainLod::capacity().0
}

/// Returns the most indices an update can produce.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_terrain_lod_max_indices() -> usize {
    crate::lod::TerrainLod::capacity().1
}

/// Returns the rule's pixel error for a screen error and `dglProjectRadius(1, 1)` (`lod::pixel_error`).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_terrain_lod_pixel_error(screen_error: f32, world_to_screen: f32) -> f32 {
    crate::lod::pixel_error(screen_error, world_to_screen)
}

/// Releases a level-of-detail handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_terrain_lod_create`] and not used again.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_terrain_lod_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: the caller passes a live handle returned by `botzin_terrain_lod_create`.
        drop(unsafe { Box::from_raw(handle.cast::<crate::lod::TerrainLod>()) });
    }
}

#[cfg(test)]
mod tests {
    //! Round trip through the exports. `cargo test` runs them natively; the `wasm-bindgen-test-runner` runs the
    //! same tests inside WebAssembly (`pnpm test`).

    use core::slice::from_raw_parts;

    use super::{
        botzin_terrain_alloc, botzin_terrain_alpha_ptr, botzin_terrain_dealloc,
        botzin_terrain_error, botzin_terrain_flags_ptr, botzin_terrain_free,
        botzin_terrain_height_max, botzin_terrain_height_min, botzin_terrain_heights_ptr,
        botzin_terrain_load, botzin_terrain_material_count, botzin_terrain_material_name_len,
        botzin_terrain_material_name_ptr,
    };
    use crate::CELLS;

    /// Views `count` elements at `ptr`.
    ///
    /// # Safety
    /// `ptr` must address `count` initialised elements that outlive the view.
    #[expect(unsafe_code, reason = "test helper over the unsafe C ABI")]
    unsafe fn view<'a, T>(ptr: *const T, count: usize) -> &'a [T] {
        // SAFETY: forwarded from this function's contract.
        unsafe { from_raw_parts(ptr, count) }
    }

    /// Builds a valid v3 file whose first height is 7 and last is 900, with one material `roc`.
    fn fixture() -> Vec<u8> {
        let mut bytes = vec![3];
        let mut heights = vec![0_u16; CELLS];
        if let Some(first) = heights.first_mut() {
            *first = 7;
        }
        if let Some(last) = heights.last_mut() {
            *last = 900;
        }
        bytes.extend(heights.iter().flat_map(|height| height.to_le_bytes()));
        bytes.extend(std::iter::repeat_n(0x80, CELLS));
        bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
        bytes.extend(std::iter::repeat_n(255, CELLS));
        bytes.extend_from_slice(&[0; 8]);
        bytes
    }

    /// The exports hand back what `parse` read, and the error export reports each failure.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    #[expect(
        unsafe_code,
        reason = "tests drive the unsafe C ABI the way the shell does"
    )]
    fn exports_round_trip() {
        let bytes = fixture();
        let len = bytes.len();
        let buffer = botzin_terrain_alloc(len);
        // SAFETY: `buffer` has `len` bytes from `botzin_terrain_alloc` and `bytes` is `len` bytes long.
        unsafe { core::ptr::copy_nonoverlapping(bytes.as_ptr(), buffer, len) };
        // SAFETY: `buffer` holds `len` initialised bytes.
        assert_eq!(unsafe { botzin_terrain_error(buffer, len) }, 0);
        // SAFETY: `buffer` holds `len` initialised bytes.
        assert_eq!(unsafe { botzin_terrain_error(buffer, len - 1) }, 1);
        // SAFETY: `buffer` holds `len` initialised bytes.
        let handle = unsafe { botzin_terrain_load(buffer, len) };
        // SAFETY: `buffer` came from `botzin_terrain_alloc(len)` and is not used again.
        unsafe { botzin_terrain_dealloc(buffer, len) };
        assert!(!handle.is_null());
        // SAFETY: `handle` is live until `botzin_terrain_free` below, and each pointer addresses `count`
        // initialised elements that stay valid while the handle lives.
        let (min, max, materials, name_len, no_name, no_alpha) = (
            unsafe { botzin_terrain_height_min(handle) },
            unsafe { botzin_terrain_height_max(handle) },
            unsafe { botzin_terrain_material_count(handle) },
            unsafe { botzin_terrain_material_name_len(handle, 0) },
            unsafe { botzin_terrain_material_name_len(handle, 1) },
            unsafe { botzin_terrain_alpha_ptr(handle, 1) },
        );
        assert_eq!((min, max, materials, name_len, no_name), (0, 900, 1, 3, 0));
        assert!(no_alpha.is_null());
        // SAFETY: as above.
        let heights_ptr = unsafe { botzin_terrain_heights_ptr(handle) };
        // SAFETY: as above.
        let heights = unsafe { view(heights_ptr, CELLS) };
        // SAFETY: as above.
        let flags_ptr = unsafe { botzin_terrain_flags_ptr(handle) };
        // SAFETY: as above.
        let flags = unsafe { view(flags_ptr, CELLS) };
        // SAFETY: as above.
        let name_ptr = unsafe { botzin_terrain_material_name_ptr(handle, 0) };
        // SAFETY: as above.
        let name = unsafe { view(name_ptr, 3) };
        assert_eq!(heights.first(), Some(&7));
        assert_eq!(heights.last(), Some(&900));
        assert!(flags.iter().all(|flag| *flag == 0x80));
        assert_eq!(name, b"roc");
        // SAFETY: `handle` is live and not used afterwards.
        unsafe { botzin_terrain_free(handle) };
    }
}
