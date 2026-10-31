//! Turns a record into the line (or `%c` format plus styles) the spec defines.

use crate::level::Level;
use crate::text::{dump, escape_control, redact_text};
use crate::value::Value;

/// How colour is expressed.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ColorMode {
    /// Plain text.
    None,
    /// ANSI escape sequences, for terminals.
    Ansi,
    /// A `%c` format string plus CSS styles, for the browser console.
    Css,
}

impl ColorMode {
    /// Maps the C ABI's mode number (0 none, 1 ansi, 2 css).
    #[must_use]
    pub const fn from_index(index: u32) -> Option<Self> {
        match index {
            0 => Some(Self::None),
            1 => Some(Self::Ansi),
            2 => Some(Self::Css),
            _ => None,
        }
    }
}

/// One log record.
#[derive(Clone, Copy, Debug)]
pub struct Record<'a> {
    /// Values after the title.
    pub data: &'a [Value],
    /// Severity.
    pub level: Level,
    /// Scope name, such as `net.rtc`.
    pub scope: Option<&'a str>,
    /// Milliseconds since the Unix epoch, UTC.
    pub timestamp_ms: i64,
    /// Message.
    pub title: &'a str,
}

/// What to hand to `console[level](format, ...args)`: the whole line in `None` and `Ansi` mode (no args), a `%c`
/// format with styles and then the text in `Css` mode.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rendered {
    /// Style strings and tail text, empty outside `Css` mode.
    pub args: Vec<String>,
    /// The line, or the `%c` format string.
    pub format: String,
}

/// ANSI reset.
const ANSI_RESET: &str = "\u{1b}[0m";
/// Scope palette: ANSI 256-colour foreground number and CSS colour.
const SCOPE_PALETTE: [(u8, &str); 7] = [
    (45, "#3fb0d8"),
    (41, "#30a46c"),
    (169, "#d6409f"),
    (208, "#f76b15"),
    (205, "#ec4899"),
    (37, "#12a594"),
    (154, "#bdee63"),
];

/// A head piece (timestamp, level, scope) with both styles.
struct Piece {
    /// ANSI start sequence.
    ansi: String,
    /// CSS declaration list.
    css: String,
    /// Visible text.
    text: String,
}

/// Formats milliseconds since the epoch as `YYYY-MM-DDTHH:mm:ss.mmmZ`.
#[must_use]
pub fn format_timestamp(timestamp_ms: i64) -> String {
    let days = timestamp_ms.div_euclid(86_400_000);
    let millis_of_day = timestamp_ms.rem_euclid(86_400_000);
    // Civil date from days since 1970-01-01 (proleptic Gregorian, era-based).
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    let hour = millis_of_day / 3_600_000;
    let minute = millis_of_day / 60_000 % 60;
    let second = millis_of_day / 1000 % 60;
    let millis = millis_of_day % 1000;

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// Lower-cases a scope and replaces every character outside `[a-z0-9_.-]` with `_`.
#[must_use]
pub fn sanitise_scope(scope: &str) -> String {
    scope
        .chars()
        .flat_map(char::to_lowercase)
        .map(|character| {
            if character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || matches!(character, '_' | '.' | '-')
            {
                character
            } else {
                '_'
            }
        })
        .collect()
}

/// FNV-1a 32-bit over the UTF-8 bytes of a text.
fn fnv1a(text: &str) -> u32 {
    text.bytes().fold(0x811c_9dc5_u32, |hash, byte| {
        (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    })
}

/// ANSI start sequence of a level badge.
const fn level_ansi(level: Level) -> &'static str {
    match level {
        Level::Debug => "\u{1b}[1;97;48;5;93m",
        Level::Info => "\u{1b}[1;97;44m",
        Level::Warn => "\u{1b}[1;30;43m",
        Level::Error => "\u{1b}[1;97;41m",
    }
}

/// CSS style of a level badge.
const fn level_css(level: Level) -> &'static str {
    match level {
        Level::Debug => {
            "background-color: #8e4ec6; color: white; padding: 2px 4px; border-radius: 2px"
        }
        Level::Info => {
            "background-color: #3b82f6; color: white; padding: 2px 4px; border-radius: 2px"
        }
        Level::Warn => {
            "background-color: #e0a530; color: #111827; padding: 2px 4px; border-radius: 2px"
        }
        Level::Error => {
            "background-color: #e5484d; color: white; padding: 2px 4px; border-radius: 2px"
        }
    }
}

/// Renders a record for one colour mode.
#[must_use]
pub fn render(record: &Record<'_>, mode: ColorMode) -> Rendered {
    let scope = record.scope.map(sanitise_scope);
    let mut tail_parts: Vec<String> = Vec::new();

    if !record.title.is_empty() {
        tail_parts.push(escape_control(&redact_text(record.title)));
    }
    tail_parts.extend(record.data.iter().map(dump));
    let tail = tail_parts.join(" ");
    let mut pieces = vec![
        Piece {
            ansi: "\u{1b}[2m".to_owned(),
            css: "color: #6b7280".to_owned(),
            text: format_timestamp(record.timestamp_ms),
        },
        Piece {
            ansi: level_ansi(record.level).to_owned(),
            css: level_css(record.level).to_owned(),
            text: format!("[{}]", record.level.name()),
        },
    ];

    if let Some(scope) = scope {
        let root = scope.split('.').next().unwrap_or_default();
        let slot = usize::try_from(fnv1a(root) % 7).unwrap_or_default();
        let (ansi, css) = SCOPE_PALETTE.get(slot).copied().unwrap_or((45, "#3fb0d8"));

        pieces.push(Piece {
            ansi: format!("\u{1b}[1;38;5;{ansi}m"),
            css: format!("color: {css}; font-weight: bold"),
            text: format!("[{scope}]"),
        });
    }

    if mode == ColorMode::Css {
        let mut format: Vec<String> = pieces
            .iter()
            .map(|piece| format!("%c{}%c", piece.text))
            .collect();
        let mut args: Vec<String> = pieces
            .iter()
            .flat_map(|piece| [piece.css.clone(), String::new()])
            .collect();

        if !tail.is_empty() {
            format.push("%s".to_owned());
            args.push(tail);
        }

        return Rendered {
            args,
            format: format.join(" "),
        };
    }

    let mut line: Vec<String> = pieces
        .iter()
        .map(|piece| {
            if mode == ColorMode::Ansi {
                format!("{}{}{ANSI_RESET}", piece.ansi, piece.text)
            } else {
                piece.text.clone()
            }
        })
        .collect();

    if !tail.is_empty() {
        line.push(tail);
    }

    Rendered {
        args: Vec::new(),
        format: line.join(" "),
    }
}
