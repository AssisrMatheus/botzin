//! C ABI so C++ in the same module can log, and the Emscripten host sink.
//!
//! Every export is prefixed `botzin_log_`. Strings cross as a pointer and a length (UTF-8, not NUL-terminated);
//! levels are `0..=3` (debug, info, warn, error); colour modes are `0..=2` (none, ansi, css).

use std::borrow::Cow;

use crate::level::Level;
use crate::logger;
use crate::render::ColorMode;

/// Reads a UTF-8 string a caller passed as pointer and length; invalid bytes become U+FFFD. A null pointer or a
/// zero length gives an empty string.
///
/// # Safety
/// `ptr` must be null or point to `len` readable bytes that stay valid for the call.
#[expect(unsafe_code, reason = "reads caller memory across the C ABI")]
unsafe fn text<'a>(ptr: *const u8, len: usize) -> Cow<'a, str> {
    if ptr.is_null() || len == 0 {
        return Cow::Borrowed("");
    }
    // SAFETY: the caller guarantees `ptr` points to `len` readable bytes.
    String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(ptr, len) })
}

/// Sets the filter from a spec string. Returns 0.
///
/// # Safety
/// `spec_ptr` must be null or point to `spec_len` readable bytes.
#[expect(unsafe_code, reason = "the C ABI passes a raw pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_log_configure(spec_ptr: *const u8, spec_len: usize) -> i32 {
    // SAFETY: forwarded from this function's contract.
    logger::configure(&unsafe { text(spec_ptr, spec_len) });
    0
}

/// Sets the colour mode (0 none, 1 ansi, 2 css). Returns 0, or -1 for an unknown mode.
#[expect(unsafe_code, reason = "the C ABI requires a stable export name")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_log_set_color_mode(mode: u32) -> i32 {
    ColorMode::from_index(mode).map_or(-1, |mode| {
        logger::set_color_mode(mode);
        0
    })
}

/// Returns 1 when a record of `level` in the scope would be written, else 0.
///
/// # Safety
/// `scope_ptr` must be null or point to `scope_len` readable bytes.
#[expect(unsafe_code, reason = "the C ABI passes a raw pointer")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_log_enabled(
    level: u32,
    scope_ptr: *const u8,
    scope_len: usize,
) -> i32 {
    // SAFETY: forwarded from this function's contract.
    let scope = unsafe { text(scope_ptr, scope_len) };
    let scope = (!scope.is_empty()).then_some(scope.as_ref());

    i32::from(Level::from_index(level).is_some_and(|level| logger::is_enabled(level, scope)))
}

/// Writes one record stamped with the clock. An empty scope means no scope.
///
/// # Safety
/// Each pointer must be null or point to its length in readable bytes.
#[expect(unsafe_code, reason = "the C ABI passes raw pointers")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_log_write(
    level: u32,
    scope_ptr: *const u8,
    scope_len: usize,
    title_ptr: *const u8,
    title_len: usize,
) {
    let Some(level) = Level::from_index(level) else {
        return;
    };
    // SAFETY: forwarded from this function's contract.
    let scope = unsafe { text(scope_ptr, scope_len) };
    // SAFETY: forwarded from this function's contract.
    let title = unsafe { text(title_ptr, title_len) };
    let scope = (!scope.is_empty()).then_some(scope.as_ref());

    logger::log(level, scope, &title, &[]);
}

#[cfg(target_os = "emscripten")]
mod host {
    //! The import `packages/log-rs/host/log-host.js` provides, and the sink that calls it.

    use crate::level::Level;
    use crate::logger::Sink;
    use crate::render::Rendered;

    #[expect(unsafe_code, reason = "declares the JavaScript import")]
    unsafe extern "C" {
        /// Calls `console[level](format, ...args.split("\x1f"))` in the browser.
        fn botzin_log_host(
            level: u32,
            format_ptr: *const u8,
            format_len: usize,
            args_ptr: *const u8,
            args_len: usize,
        );
    }

    /// Writes records to the browser console through the host import.
    #[derive(Clone, Copy, Debug, Default)]
    pub(crate) struct HostSink;

    impl Sink for HostSink {
        /// Joins the style and text arguments with `\x1f` (user text cannot contain it: controls are escaped).
        fn write(&self, level: Level, rendered: &Rendered) {
            let args = rendered.args.join("\u{1f}");
            let index = u32::from(level.severity());

            // SAFETY: both buffers are live for the call and the import only reads them.
            #[expect(unsafe_code, reason = "calls the JavaScript import")]
            unsafe {
                botzin_log_host(
                    index,
                    rendered.format.as_ptr(),
                    rendered.format.len(),
                    args.as_ptr(),
                    args.len(),
                );
            }
        }
    }
}

#[cfg(target_os = "emscripten")]
pub(crate) use host::HostSink;
