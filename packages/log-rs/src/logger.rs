//! The logger: a filter, a colour mode and a sink; plus the process-wide instance.

use std::io::Write as _;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

use crate::filter::Filter;
use crate::level::Level;
use crate::render::{ColorMode, Record, Rendered, render};
use crate::value::Value;

/// Where rendered records go.
pub trait Sink: Send + Sync {
    /// Writes one rendered record.
    fn write(&self, level: Level, rendered: &Rendered);
}

/// Writes each record as one line on standard error.
#[derive(Clone, Copy, Debug, Default)]
pub struct StderrSink;

impl Sink for StderrSink {
    /// Writes the line; a failure to write a log line is ignored.
    fn write(&self, _level: Level, rendered: &Rendered) {
        let mut stderr = std::io::stderr().lock();
        let _ignored = writeln!(stderr, "{}", rendered.format);
    }
}

/// A filter, a colour mode and a sink.
#[derive(Clone)]
pub struct Logger {
    /// Which records pass.
    filter: Filter,
    /// How colour is written.
    mode: ColorMode,
    /// Where lines go.
    sink: Arc<dyn Sink>,
}

impl Logger {
    /// Creates a logger from a filter spec (see `docs/architecture/logging.md`).
    #[must_use]
    pub fn new(spec: &str, mode: ColorMode, sink: Arc<dyn Sink>) -> Self {
        Self {
            filter: Filter::parse(spec),
            mode,
            sink,
        }
    }

    /// Reports whether a record of `level` in `scope` would be written.
    #[must_use]
    pub fn is_enabled(&self, level: Level, scope: Option<&str>) -> bool {
        self.filter.is_enabled(level, scope)
    }

    /// Replaces the filter.
    pub fn configure(&mut self, spec: &str) {
        self.filter = Filter::parse(spec);
    }

    /// Replaces the colour mode.
    pub const fn set_color_mode(&mut self, mode: ColorMode) {
        self.mode = mode;
    }

    /// Writes one record with an explicit timestamp, when the filter allows it.
    pub fn log_at(
        &self,
        timestamp_ms: i64,
        level: Level,
        scope: Option<&str>,
        title: &str,
        data: &[Value],
    ) {
        if !self.is_enabled(level, scope) {
            return;
        }
        let record = Record {
            data,
            level,
            scope,
            timestamp_ms,
            title,
        };

        self.sink.write(level, &render(&record, self.mode));
    }
}

/// Wall-clock milliseconds since the epoch; `0` on `wasm32-unknown-unknown`, which has no clock.
#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
#[must_use]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or_default()
}

/// Wall-clock milliseconds since the epoch; `0` on `wasm32-unknown-unknown`, which has no clock.
#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
#[must_use]
pub const fn now_ms() -> i64 {
    0
}

/// The sink a process starts with: the browser console on Emscripten, standard error elsewhere.
fn default_sink() -> Arc<dyn Sink> {
    #[cfg(target_os = "emscripten")]
    {
        Arc::new(crate::ffi::HostSink)
    }
    #[cfg(not(target_os = "emscripten"))]
    {
        Arc::new(StderrSink)
    }
}

/// The colour mode a process starts with: CSS on Emscripten, ANSI on a colour terminal, else none.
fn default_color_mode() -> ColorMode {
    if cfg!(target_os = "emscripten") {
        return ColorMode::Css;
    }
    let no_color = std::env::var_os("NO_COLOR").is_some_and(|value| !value.is_empty());

    if !no_color && std::io::IsTerminal::is_terminal(&std::io::stderr()) {
        ColorMode::Ansi
    } else {
        ColorMode::None
    }
}

/// The process-wide logger, created on first use from `BOTZIN_LOG`.
fn global() -> MutexGuard<'static, Logger> {
    static GLOBAL: OnceLock<Mutex<Logger>> = OnceLock::new();

    GLOBAL
        .get_or_init(|| {
            let spec = std::env::var("BOTZIN_LOG").unwrap_or_default();

            Mutex::new(Logger::new(&spec, default_color_mode(), default_sink()))
        })
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

/// Replaces the process-wide filter, for example from a command-line flag.
pub fn configure(spec: &str) {
    global().configure(spec);
}

/// Replaces the process-wide colour mode.
pub fn set_color_mode(mode: ColorMode) {
    global().set_color_mode(mode);
}

/// Replaces the process-wide sink.
pub fn set_sink(sink: Arc<dyn Sink>) {
    let mut logger = global();

    logger.sink = sink;
}

/// Reports whether the process-wide logger would write a record of `level` in `scope`.
#[must_use]
pub fn is_enabled(level: Level, scope: Option<&str>) -> bool {
    global().is_enabled(level, scope)
}

/// Writes one record with an explicit timestamp (simulation code passes its own time).
pub fn log_at(timestamp_ms: i64, level: Level, scope: Option<&str>, title: &str, data: &[Value]) {
    let logger = global().clone();

    logger.log_at(timestamp_ms, level, scope, title, data);
}

/// Writes one record stamped with the wall clock.
pub fn log(level: Level, scope: Option<&str>, title: &str, data: &[Value]) {
    log_at(now_ms(), level, scope, title, data);
}

/// Writes a `debug` record.
pub fn debug(scope: &str, title: &str, data: &[Value]) {
    log(Level::Debug, Some(scope), title, data);
}

/// Writes an `info` record.
pub fn info(scope: &str, title: &str, data: &[Value]) {
    log(Level::Info, Some(scope), title, data);
}

/// Writes a `warn` record.
pub fn warn(scope: &str, title: &str, data: &[Value]) {
    log(Level::Warn, Some(scope), title, data);
}

/// Writes an `error` record.
pub fn error(scope: &str, title: &str, data: &[Value]) {
    log(Level::Error, Some(scope), title, data);
}
