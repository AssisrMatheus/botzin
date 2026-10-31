//! Diagnostic logging through `botzin-log` (`docs/architecture/logging.md`).
//!
//! The simulation never reads a wall clock: every record carries the simulation millisecond it concerns
//! (`log_at`), and nothing here reads or changes the state. The fields are built by a closure that runs only
//! when the filter lets the record through, so a disabled logger costs one filter check per call site.

use botzin_log::logger::{is_enabled, log_at};
use botzin_log::{Level, Value};

/// Logs `title` with the fields `fields` builds, in `scope` (`sim.turn`, `sim.score`, ...), when the filter
/// lets `level` through.
fn emit(
    level: Level,
    scope: &str,
    at_ms: u32,
    title: &str,
    fields: impl FnOnce() -> Vec<(&'static str, Value)>,
) {
    if !is_enabled(level, Some(scope)) {
        return;
    }
    let data = Value::Map(
        fields()
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect(),
    );

    log_at(i64::from(at_ms), level, Some(scope), title, &[data]);
}

/// Logs at `debug`: phase transitions, schedules, spawns.
pub(crate) fn debug(
    scope: &str,
    at_ms: u32,
    title: &str,
    fields: impl FnOnce() -> Vec<(&'static str, Value)>,
) {
    emit(Level::Debug, scope, at_ms, title, fields);
}

/// Logs at `info`: match-level milestones (start, verdict, mission end).
pub(crate) fn info(
    scope: &str,
    at_ms: u32,
    title: &str,
    fields: impl FnOnce() -> Vec<(&'static str, Value)>,
) {
    emit(Level::Info, scope, at_ms, title, fields);
}
