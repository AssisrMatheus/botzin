//! Scalar exports used by both WebAssembly runtimes.
use crate::Gate;
use std::cell::RefCell;
thread_local! {
    /// One isolated replay owned by this WebAssembly instance.
    static GATE: RefCell<Option<Gate>> = const { RefCell::new(None) };
}
/// Reset to the start of the recording; zero is success.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_init() -> i32 {
    match Gate::new() {
        Ok(gate) => {
            GATE.with(|g| *g.borrow_mut() = Some(gate));
            0
        }
        Err(_) => 1,
    }
}
/// Allocate runtime data; the host must release it with `botzin_gate_dealloc`.
#[expect(unsafe_code, reason = "C ABI export")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}
/// Release the exact buffer returned by `botzin_gate_alloc`.
///
/// # Safety
/// `ptr` and `len` must describe a live allocation from `botzin_gate_alloc`.
#[expect(unsafe_code, reason = "C ABI allocation boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_gate_dealloc(ptr: *mut u8, len: usize) {
    // SAFETY: the host supplies the original live allocation.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}
/// Initialise a replay from a host-provided runtime bundle.
///
/// # Safety
/// `ptr` must point to `len` readable bytes.
#[expect(unsafe_code, reason = "C ABI input boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_gate_init_world(ptr: *const u8, len: usize) -> i32 {
    // SAFETY: the host guarantees that the input allocation is readable.
    let bytes = unsafe { core::slice::from_raw_parts(ptr, len) };
    match Gate::world1(bytes) {
        Ok(gate) => {
            GATE.with(|g| *g.borrow_mut() = Some(gate));
            0
        }
        Err(_) => 1,
    }
}
/// Run one recorded tick and return zero on success.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_advance() -> i32 {
    GATE.with(|g| {
        g.borrow_mut()
            .as_mut()
            .map_or(1, |g| i32::from(g.advance().is_err()))
    })
}
/// Save the current state.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_save() -> i32 {
    GATE.with(|g| {
        g.borrow_mut().as_mut().map_or(1, |g| {
            g.save();
            0
        })
    })
}
/// Restore and replay eight ticks, saving each.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_rollback() -> i32 {
    GATE.with(|g| {
        g.borrow_mut()
            .as_mut()
            .map_or(1, |g| i32::from(g.rollback().is_err()))
    })
}
/// Hash the complete live state.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_hash() -> u64 {
    GATE.with(|g| g.borrow().as_ref().map_or(0, Gate::hash))
}
/// Run the whole-log one-tick restore and resimulation check, including event equality.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_sync() -> i32 {
    GATE.with(|g| {
        g.borrow().as_ref().map_or(1, |g| {
            i32::from(
                botzin_sim::rollback::sync_test(
                    &g.fixture.content,
                    &g.fixture.initial,
                    &g.inputs,
                    1,
                    &g.fixture.world,
                    &botzin_sim::flight::BallisticFlight,
                )
                .is_err(),
            )
        })
    })
}

/// Requested bytes for a freshly cloned live state, excluding allocator overhead.
#[expect(unsafe_code, reason = "C ABI export for the browser and wasmtime")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_gate_snapshot_bytes() -> usize {
    GATE.with(|g| {
        g.borrow()
            .as_ref()
            .map_or(0, |g| crate::snapshot_bytes(&g.state))
    })
}
