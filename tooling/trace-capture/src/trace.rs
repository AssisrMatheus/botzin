//! The canonical trace text format: one record per line, every record cites where it was read.
//!
//! A line is `key value... @citation`. Values are tokens without spaces: engine words are written as
//! `0x%08x`, so a floating-point field keeps its exact bit pattern. The citation (`@bin:0x...`) names the
//! address (and field offset) in the unpacked executable the value came from. A run directory holds `run.txt`
//! (provenance) and one `shot-N.txt` per shot, both in this format.

use std::fmt::Write as _;

/// One trace line: a key, its value tokens and the address citation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rec {
    /// Record kind (`tick`, `impact`, `damage`, ...).
    pub key: String,
    /// Value tokens in order.
    pub vals: Vec<String>,
    /// Citation without the leading `@`, for example `bin:0x4b5a90+0x79c`.
    pub cite: String,
}

/// Why a trace line or number could not be read.
#[derive(Debug, Eq, PartialEq, thiserror::Error)]
pub enum TraceError {
    /// A line had no `@citation` suffix.
    #[error("line {line}: record has no @citation: {text}")]
    NoCitation {
        /// One-based line number.
        line: usize,
        /// The offending text.
        text: String,
    },
    /// A token that should be a hexadecimal word was not.
    #[error("not a hex word: {0}")]
    BadWord(String),
    /// A record had the wrong number of values or a mix of words and `-` that its grammar does not allow.
    #[error("bad record: {0}")]
    BadRecord(String),
}

impl Rec {
    /// Builds a record whose values are engine words.
    #[must_use]
    pub fn words(key: &str, words: &[u32], cite: &str) -> Self {
        Self {
            key: key.to_owned(),
            vals: words.iter().map(|word| word_text(*word)).collect(),
            cite: cite.to_owned(),
        }
    }

    /// Builds a record from already formatted tokens.
    #[must_use]
    pub fn text(key: &str, vals: &[&str], cite: &str) -> Self {
        Self {
            key: key.to_owned(),
            vals: vals.iter().map(|val| (*val).to_owned()).collect(),
            cite: cite.to_owned(),
        }
    }

    /// Reads value `index` as a hexadecimal word.
    ///
    /// # Errors
    ///
    /// Returns [`TraceError::BadWord`] when the token is absent or not `0x` hexadecimal.
    pub fn word(&self, index: usize) -> Result<u32, TraceError> {
        let token = self.vals.get(index).map_or("<missing>", String::as_str);
        parse_word(token)
    }

    /// Reads value `index` as the `f32` with that bit pattern.
    ///
    /// # Errors
    ///
    /// Returns [`TraceError::BadWord`] when the token is not a word.
    pub fn float(&self, index: usize) -> Result<f32, TraceError> {
        self.word(index).map(f32::from_bits)
    }
}

/// The rectangle and floor of the `MissionArea` object, as the clamp at `bin:0x4b5bde` tests them.
///
/// `x y w h` are the `i32` fields at object `+0x4c`, `+0x50`, `+0x54`, `+0x58` and `bottom` the `f32` at `+0x68`, all
/// read by `0x497b60` (`docs/tasks/open/T-054-golden-2-long-arcs-second-bot.md`, Notes "Counter clamp rule").
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AreaBounds {
    /// Left edge (`+0x4c`).
    pub x: i32,
    /// Near edge (`+0x50`).
    pub y: i32,
    /// Width (`+0x54`).
    pub w: i32,
    /// Height (`+0x58`).
    pub h: i32,
    /// Floor (`+0x68`).
    pub bottom: f32,
}

/// One `mission_area` record: the object found by `0x497630` and its bounds, or none for a null object.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MissionArea {
    /// Object pointer (`EAX` at `bin:0x4b5baf`); `0` when the engine has no `MissionArea`.
    pub object: u32,
    /// Bounds read from the object, absent exactly when `object` is `0`.
    pub bounds: Option<AreaBounds>,
}

impl MissionArea {
    /// Reads `mission_area <object> <x> <y> <w> <h> <bottom>`; a null object has `-` in the five fields.
    ///
    /// # Errors
    ///
    /// Returns [`TraceError`] when the record does not have six values or a field is not a word (a non-null object)
    /// or not `-` (a null object).
    pub fn from_rec(rec: &Rec) -> Result<Self, TraceError> {
        if rec.vals.len() != 6 {
            return Err(TraceError::BadRecord(format!(
                "mission_area needs object, x, y, w, h and bottom, found {} value(s)",
                rec.vals.len()
            )));
        }
        let object = rec.word(0)?;
        if object == 0 {
            if rec.vals.iter().skip(1).any(|token| token != "-") {
                return Err(TraceError::BadRecord(
                    "a null mission_area has - in its five fields".to_owned(),
                ));
            }
            return Ok(Self {
                object,
                bounds: None,
            });
        }
        Ok(Self {
            object,
            bounds: Some(AreaBounds {
                x: rec.word(1)?.cast_signed(),
                y: rec.word(2)?.cast_signed(),
                w: rec.word(3)?.cast_signed(),
                h: rec.word(4)?.cast_signed(),
                bottom: rec.float(5)?,
            }),
        })
    }

    /// The record for `citation`, in the layout [`MissionArea::from_rec`] reads.
    #[must_use]
    pub fn to_rec(&self, citation: &str) -> Rec {
        let Some(bounds) = self.bounds else {
            return Rec::text(
                "mission_area",
                &[&word_text(self.object), "-", "-", "-", "-", "-"],
                citation,
            );
        };
        Rec::words(
            "mission_area",
            &[
                self.object,
                bounds.x.cast_unsigned(),
                bounds.y.cast_unsigned(),
                bounds.w.cast_unsigned(),
                bounds.h.cast_unsigned(),
                bounds.bottom.to_bits(),
            ],
            citation,
        )
    }

    /// True when the clamp's position test (`0x497b60`, `0x4b5bd0`) fails for `position`: the object is not null and
    /// the position is not inside `x <= px <= x + w`, `y <= py <= y + h`, `bottom <= pz`.
    ///
    /// The sums are exact `i32` wrapping sums and the comparisons run in `f64`, as the `FILD`/`FCOMPP` code does.
    #[must_use]
    pub fn outside(&self, position: [f32; 3]) -> bool {
        let Some(bounds) = self.bounds else {
            return false;
        };
        let [px, py, pz] = position.map(f64::from);
        let inside = f64::from(bounds.x) <= px
            && px <= f64::from(bounds.x.wrapping_add(bounds.w))
            && f64::from(bounds.y) <= py
            && py <= f64::from(bounds.y.wrapping_add(bounds.h))
            && f64::from(bounds.bottom) <= pz;
        !inside
    }
}

/// Writes an engine word as `0x%08x`.
#[must_use]
pub fn word_text(word: u32) -> String {
    format!("0x{word:08x}")
}

/// Parses `0x`-prefixed hexadecimal into a word.
///
/// # Errors
///
/// Returns [`TraceError::BadWord`] on any other text.
pub fn parse_word(token: &str) -> Result<u32, TraceError> {
    token
        .strip_prefix("0x")
        .and_then(|digits| u32::from_str_radix(digits, 16).ok())
        .ok_or_else(|| TraceError::BadWord(token.to_owned()))
}

/// Renders records as trace text, one line each.
#[must_use]
pub fn render(records: &[Rec]) -> String {
    let mut out = String::new();
    for rec in records {
        out.push_str(&rec.key);
        for val in &rec.vals {
            out.push(' ');
            out.push_str(val);
        }
        let _ = writeln!(out, " @{}", rec.cite);
    }
    out
}

/// Parses trace text back into records; blank lines and `#` comments are skipped.
///
/// # Errors
///
/// Returns [`TraceError::NoCitation`] for a record line without `@citation`.
pub fn parse(text: &str) -> Result<Vec<Rec>, TraceError> {
    let mut records = Vec::new();
    for (number, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let no_citation = || TraceError::NoCitation {
            line: number + 1,
            text: line.to_owned(),
        };
        let (body, cite) = line.rsplit_once(" @").ok_or_else(no_citation)?;
        let mut tokens = body.split_whitespace();
        let key = tokens.next().ok_or_else(no_citation)?;
        records.push(Rec {
            key: key.to_owned(),
            vals: tokens.map(str::to_owned).collect(),
            cite: cite.to_owned(),
        });
    }
    Ok(records)
}

#[cfg(test)]
/// Tests the trace text format.
mod tests {
    use super::{MissionArea, Rec, TraceError, parse, render};

    /// Rendered records parse back to the same records.
    #[test]
    fn round_trip() {
        let records = vec![
            Rec::words("tick", &[7, 0x41de_0866], "bin:0x4b5a90"),
            Rec::text("weapon", &["SingleCannonProjectile"], "bin:0x4b5a90+0x754"),
        ];
        assert_eq!(parse(&render(&records)), Ok(records));
    }

    /// A record without a citation is rejected with its line number.
    #[test]
    fn citation_is_required() {
        assert!(matches!(
            parse("tick 0x00000001\n"),
            Err(TraceError::NoCitation { line: 1, .. })
        ));
    }

    /// Floats keep their exact bit pattern.
    #[test]
    fn float_bits() {
        let rec = Rec::words("v", &[1.5_f32.to_bits()], "bin:0x1");
        assert_eq!(rec.float(0), Ok(1.5));
    }

    /// A `mission_area` record round-trips, including the null one, and the position test has closed edges.
    #[test]
    fn mission_area_record() {
        let area = MissionArea::from_rec(&Rec::text(
            "mission_area",
            &[
                "0x00000010",
                "0xfffffe00",
                "0x00000000",
                "0x00000400",
                "0x00000100",
                "0x41200000",
            ],
            "bin:0x1",
        ));
        let area = area.unwrap_or(MissionArea {
            object: 0,
            bounds: None,
        });
        assert_eq!(MissionArea::from_rec(&area.to_rec("bin:0x1")), Ok(area));
        assert!(!area.outside([512.0, 256.0, 10.0]));
        assert!(area.outside([512.5, 0.0, 10.0]));
        assert!(area.outside([0.0, 0.0, 9.5]));
        let null = MissionArea::from_rec(&Rec::text(
            "mission_area",
            &["0x00000000", "-", "-", "-", "-", "-"],
            "bin:0x1",
        ));
        let null_area = MissionArea {
            object: 0,
            bounds: None,
        };
        assert_eq!(null, Ok(null_area));
        assert!(!null_area.outside([1e9, 0.0, 0.0]));
    }
}
