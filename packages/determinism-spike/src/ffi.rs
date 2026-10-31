//! Scalar and pointer boundary for the browser shell and C++ force calculation.

use crate::State;

/// Allocate an initial state owned by the caller.
#[expect(unsafe_code, reason = "the C ABI needs a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_determinism_new() -> *mut State {
    #[cfg(not(target_os = "emscripten"))]
    {
        Box::into_raw(Box::new(State::default()))
    }
    #[cfg(target_os = "emscripten")]
    {
        allocate_state()
    }
}

#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "C++ force is an FFI boundary")]
unsafe extern "C" {
    /// Calculate a force using the C++ libm implementation.
    fn botzin_determinism_cpp_force(x: f64, y: f64, input: i32) -> f64;
}

/// Apply an input and return the resulting state hash.
///
/// # Safety
/// `state` must be a live, uniquely accessible pointer returned by `botzin_determinism_new`.
#[expect(unsafe_code, reason = "the C ABI accepts an owned state pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_determinism_step(state: *mut State, input: i32) -> u32 {
    // SAFETY: The caller guarantees exclusive access to the allocated state.
    let state = unsafe { &mut *state };
    #[cfg(target_os = "emscripten")]
    // SAFETY: The C++ function accepts these scalar arguments without preconditions.
    let force = unsafe { botzin_determinism_cpp_force(state.x, state.y, input) };
    #[cfg(not(target_os = "emscripten"))]
    let force = (state.x + f64::from(input) * 0.001).sin();
    state.step(input, force);
    state.hash()
}

/// Release a state allocated by this module.
///
/// # Safety
/// `state` must be a live pointer returned by `botzin_determinism_new`, used once here.
#[expect(unsafe_code, reason = "the C ABI returns ownership through a pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_determinism_free(state: *mut State) {
    // SAFETY: The caller returns the original owned allocation exactly once.
    #[cfg(not(target_os = "emscripten"))]
    drop(unsafe { Box::from_raw(state) });
    #[cfg(target_os = "emscripten")]
    unsafe {
        free(state.cast())
    };
}

#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "libm and allocation use the C ABI")]
unsafe extern "C" {
    /// Allocate a C heap block.
    fn malloc(size: usize) -> *mut core::ffi::c_void;
    /// Release a C heap block.
    fn free(ptr: *mut core::ffi::c_void);
    /// Abort the module on a Rust panic.
    fn abort() -> !;
    /// Calculate a sine in Emscripten libm.
    fn sin(x: f64) -> f64;
    /// Calculate a cosine in Emscripten libm.
    fn cos(x: f64) -> f64;
    /// Calculate an angle in Emscripten libm.
    fn atan2(y: f64, x: f64) -> f64;
    /// Calculate a square root in Emscripten libm.
    fn sqrt(x: f64) -> f64;
}

/// Allocate and initialise the plain state using the C allocator.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "allocation and initialisation cross the C ABI")]
fn allocate_state() -> *mut State {
    // SAFETY: malloc accepts any size and returns suitably aligned storage or null.
    let state = unsafe { malloc(size_of::<State>()).cast::<State>() };
    if !state.is_null() {
        // SAFETY: malloc returned writable storage with the size and alignment of State.
        unsafe { state.write(State::default()) };
    }
    state
}

/// Abort rather than unwind across the C boundary.
#[cfg(target_os = "emscripten")]
#[panic_handler]
#[expect(unsafe_code, reason = "the panic handler calls C abort")]
fn panic_handler(_info: &core::panic::PanicInfo<'_>) -> ! {
    // SAFETY: C abort takes no arguments and never returns.
    unsafe { abort() }
}

/// Calculate a sine using the target's libm.
#[must_use]
pub fn sine(x: f64) -> f64 {
    #[cfg(target_os = "emscripten")]
    {
        call_sine(x)
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        x.sin()
    }
}
/// Calculate a cosine using the target's libm.
#[must_use]
pub fn cosine(x: f64) -> f64 {
    #[cfg(target_os = "emscripten")]
    {
        call_cosine(x)
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        x.cos()
    }
}
/// Calculate an angle using the target's libm.
#[must_use]
pub fn angle(y: f64, x: f64) -> f64 {
    #[cfg(target_os = "emscripten")]
    {
        call_angle(y, x)
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        y.atan2(x)
    }
}
/// Calculate a square root using the target's libm.
#[must_use]
pub fn square_root(x: f64) -> f64 {
    #[cfg(target_os = "emscripten")]
    {
        call_square_root(x)
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        x.sqrt()
    }
}

/// Call libm sine with a scalar.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI is unsafe")]
fn call_sine(x: f64) -> f64 {
    // SAFETY: libm accepts every floating point value.
    unsafe { sin(x) }
}
/// Call libm cosine with a scalar.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI is unsafe")]
fn call_cosine(x: f64) -> f64 {
    // SAFETY: libm accepts every floating point value.
    unsafe { cos(x) }
}
/// Call libm atan2 with scalars.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI is unsafe")]
fn call_angle(y: f64, x: f64) -> f64 {
    // SAFETY: libm accepts every floating point value.
    unsafe { atan2(y, x) }
}
/// Call libm sqrt with a scalar.
#[cfg(target_os = "emscripten")]
#[expect(unsafe_code, reason = "the C ABI is unsafe")]
fn call_square_root(x: f64) -> f64 {
    // SAFETY: libm accepts every floating point value.
    unsafe { sqrt(x) }
}
