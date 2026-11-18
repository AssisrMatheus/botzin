//! The `<suite>.result` file: its format, and the rules that make a record invalid.
//!
//! AGENTS.md "Jobs", "Speed": a record is invalid when the key differs, the run was killed, timed out or has no
//! summary line, the command or flags differ, or it is a wall-clock timing FAIL.

use std::fmt;

/// How the run ended.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    /// The process exited with a code.
    Exited,
    /// The process was killed by a signal, or exited 137 (SIGKILL, for example the memory slice's OOM kill).
    Killed,
    /// The tool stopped the process because `--timeout` ran out.
    TimedOut,
}

impl Status {
    /// The word written to the record.
    fn word(self) -> &'static str {
        match self {
            Self::Exited => "exited",
            Self::Killed => "killed",
            Self::TimedOut => "timeout",
        }
    }

    /// Parses the word written to the record.
    fn from_word(word: &str) -> Option<Self> {
        match word {
            "exited" => Some(Self::Exited),
            "killed" => Some(Self::Killed),
            "timeout" => Some(Self::TimedOut),
            _ => None,
        }
    }
}

/// What `<suite>.result` holds.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Record {
    /// The key (`<head>-<hash>`) the run was done under.
    pub key: String,
    /// The suite name.
    pub suite: String,
    /// The summary line: the last `PASS` or `FAIL` line of the log, if any.
    pub summary: Option<String>,
    /// The exact command, program first.
    pub command: Vec<String>,
    /// The exit code, when the process exited with one.
    pub exit_code: Option<i32>,
    /// How the run ended.
    pub status: Status,
    /// Whether the suite measures wall-clock time (a FAIL there is never reused).
    pub timing: bool,
    /// Start time, UTC, ISO 8601.
    pub started: String,
    /// End time, UTC, ISO 8601.
    pub ended: String,
    /// The time limit the run used and how it was derived (T-396), when `--timeout` was given.
    pub limit: Option<String>,
}

/// Why a record cannot be used.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Invalid {
    /// The file is missing a field or is malformed.
    Unreadable,
    /// The record was written under another key.
    KeyDiffers,
    /// The command or its flags differ.
    CommandDiffers,
    /// The run was killed.
    Killed,
    /// The run timed out.
    TimedOut,
    /// The log had no `PASS` or `FAIL` summary line.
    NoSummary,
    /// A wall-clock timing suite that failed: run it once more.
    TimingFail,
    /// The run ended `INVALID` (exit 3 and an `INVALID` summary line): it is no result, so run it again.
    InvalidRun,
}

/// The exit code of a run that ended `INVALID` (T-333: the allocation gate's spoiled window).
pub const INVALID_RUN_EXIT: i32 = 3;

impl fmt::Display for Invalid {
    /// One plain sentence for the reason.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Unreadable => "record is unreadable",
            Self::KeyDiffers => "record key differs",
            Self::CommandDiffers => "command or flags differ",
            Self::Killed => "run was killed",
            Self::TimedOut => "run timed out",
            Self::NoSummary => "log has no PASS or FAIL summary line",
            Self::TimingFail => "wall-clock timing FAIL, run it once more",
            Self::InvalidRun => "run ended INVALID (exit 3), run it again",
        })
    }
}

impl Record {
    /// Renders the file: one `field: value` line each, the summary first.
    #[must_use]
    pub fn render(&self) -> String {
        let command = serde_json::to_string(&self.command).unwrap_or_default();
        let exit = self
            .exit_code
            .map_or_else(|| "none".to_owned(), |code| code.to_string());
        // T-396: the optional `limit:` line comes last, so older readers and older records are unaffected.
        let limit = self
            .limit
            .as_ref()
            .map_or_else(String::new, |l| format!("limit: {l}\n"));
        format!(
            "summary: {}\nkey: {}\nsuite: {}\ncommand: {command}\nexit: {exit}\nstatus: {}\ntiming: {}\nstarted: {}\nended: {}\n{limit}",
            self.summary.as_deref().unwrap_or(""),
            self.key,
            self.suite,
            self.status.word(),
            self.timing,
            self.started,
            self.ended,
        )
    }

    /// Parses a rendered record.
    ///
    /// # Errors
    ///
    /// Returns [`Invalid::Unreadable`] when a field is missing or malformed.
    pub fn parse(text: &str) -> Result<Self, Invalid> {
        let field = |name: &str| -> Result<&str, Invalid> {
            text.lines()
                .find_map(|line| {
                    line.strip_prefix(name)
                        .and_then(|rest| rest.strip_prefix(": ").or_else(|| rest.strip_prefix(':')))
                })
                .ok_or(Invalid::Unreadable)
        };
        let summary = field("summary")?.trim();
        let exit = field("exit")?;
        Ok(Self {
            key: field("key")?.to_owned(),
            suite: field("suite")?.to_owned(),
            summary: (!summary.is_empty()).then(|| summary.to_owned()),
            command: serde_json::from_str(field("command")?).map_err(|_| Invalid::Unreadable)?,
            exit_code: if exit == "none" {
                None
            } else {
                Some(exit.parse().map_err(|_| Invalid::Unreadable)?)
            },
            status: Status::from_word(field("status")?).ok_or(Invalid::Unreadable)?,
            timing: field("timing")? == "true",
            started: field("started")?.to_owned(),
            ended: field("ended")?.to_owned(),
            limit: field("limit").ok().map(str::to_owned),
        })
    }

    /// Checks the record against the current key and command; `Ok` means it may be used instead of running.
    ///
    /// `timing_requested` is the caller's `--timing`; either it or the record's own flag makes a FAIL invalid.
    ///
    /// # Errors
    ///
    /// Returns the first [`Invalid`] reason that applies.
    pub fn validity(
        &self,
        key: &str,
        command: &[String],
        timing_requested: bool,
    ) -> Result<(), Invalid> {
        if self.key != key {
            return Err(Invalid::KeyDiffers);
        }
        if self.command != command {
            return Err(Invalid::CommandDiffers);
        }
        match self.status {
            Status::Killed => return Err(Invalid::Killed),
            Status::TimedOut => return Err(Invalid::TimedOut),
            Status::Exited => {}
        }
        if self.summary.is_none() {
            return Err(Invalid::NoSummary);
        }
        // An INVALID run measured nothing: exit 3 plus the word in its summary (T-334).
        if self.exit_code == Some(INVALID_RUN_EXIT)
            && self
                .summary
                .as_deref()
                .is_some_and(|s| s.contains("INVALID"))
        {
            return Err(Invalid::InvalidRun);
        }
        // The exit code decides pass or fail, never a summary line.
        if (self.timing || timing_requested) && self.exit_code != Some(0) {
            return Err(Invalid::TimingFail);
        }
        Ok(())
    }
}

/// Whether `line` starts with the word `word` (`PASS` or `FAIL`).
fn is_summary(line: &str, word: &str) -> bool {
    line.trim_start()
        .strip_prefix(word)
        .is_some_and(|rest| !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_'))
}

/// The last line of `log` for which `pick` is true, trimmed.
fn last_line(log: &str, pick: impl Fn(&str) -> bool) -> Option<String> {
    log.lines()
        .rev()
        .find(|line| pick(line))
        .map(|line| line.trim().to_owned())
}

/// The number before ` passed;` on a cargo `test result:` line.
fn cargo_passed(line: &str) -> u64 {
    line.split_once(" passed;")
        .and_then(|(head, _)| head.rsplit(' ').next())
        .and_then(|n| n.parse().ok())
        .unwrap_or(0)
}

/// The summary line of a log. It only describes the run; the exit code decides pass or fail.
///
/// In priority order: the caller's `custom` text (the last line containing it); a `PASS game e2e` or
/// `FAIL game e2e` line; the last line with ` summary: ` (Classic, MVP, restart); cargo's `test result:` lines
/// (the first `FAILED` one, else the last with passed tests, else the last); bun test's `N pass` line; the last line
/// starting with the word `PASS` or `FAIL` (tools such as `cite-check`).
#[must_use]
pub fn find_summary(log: &str, custom: Option<&str>) -> Option<String> {
    if let Some(text) = custom {
        return last_line(log, |line| line.contains(text));
    }
    let trimmed = |line: &str| line.trim().to_owned();
    last_line(log, |line| {
        matches!(line.trim(), "PASS game e2e" | "FAIL game e2e")
    })
    .or_else(|| {
        last_line(log, |line| {
            line.contains(" summary: ") || line.trim_start().starts_with("summary: ")
        })
    })
    .or_else(|| {
        let results: Vec<&str> = log
            .lines()
            .filter(|l| l.starts_with("test result:"))
            .collect();
        results
            .iter()
            .find(|l| l.contains("FAILED"))
            .or_else(|| results.iter().rev().find(|l| cargo_passed(l) > 0))
            .or_else(|| results.last())
            .map(|l| trimmed(l))
    })
    .or_else(|| {
        last_line(log, |line| {
            let mut words = line.split_whitespace();
            words.next().is_some_and(|n| n.parse::<u64>().is_ok())
                && words.next() == Some("pass")
                && words.next().is_none()
        })
    })
    .or_else(|| {
        last_line(log, |line| {
            is_summary(line, "PASS") || is_summary(line, "FAIL")
        })
    })
}

/// Formats Unix seconds as `YYYY-MM-DDTHH:MM:SSZ`.
#[must_use]
pub fn iso_utc(unix_secs: u64) -> String {
    let days = i64::try_from(unix_secs / 86_400).unwrap_or(0);
    let rem = unix_secs % 86_400;
    // Civil-from-days (Howard Hinnant's algorithm), proleptic Gregorian.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3_600,
        rem % 3_600 / 60,
        rem % 60
    )
}

/// Parses `YYYY-MM-DDTHH:MM:SSZ` (what [`iso_utc`] writes) into Unix seconds; `None` when malformed (T-396).
#[must_use]
pub fn parse_iso_utc(text: &str) -> Option<u64> {
    let (date, time) = text.trim().strip_suffix('Z')?.split_once('T')?;
    let mut date_parts = date.split('-').map(|n| n.parse::<i64>().ok());
    let (year, month, day) = (
        date_parts.next()??,
        date_parts.next()??,
        date_parts.next()??,
    );
    let mut time_parts = time.split(':').map(|n| n.parse::<u64>().ok());
    let (hour, minute, second) = (
        time_parts.next()??,
        time_parts.next()??,
        time_parts.next()??,
    );
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    // Days-from-civil (Howard Hinnant's algorithm), the inverse of `iso_utc`.
    let y = year - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = u64::try_from(era * 146_097 + doe - 719_468).ok()?;
    Some(days * 86_400 + hour * 3_600 + minute * 60 + second)
}

#[cfg(test)]
mod tests {
    use super::{Invalid, Record, Status, find_summary, iso_utc, parse_iso_utc};

    /// `parse_iso_utc` inverts `iso_utc` and rejects junk (T-396).
    #[test]
    fn iso_parse_round_trip() {
        for secs in [0, 86_399, 1_700_000_000, 1_795_000_379, 951_782_400] {
            assert_eq!(parse_iso_utc(&iso_utc(secs)), Some(secs));
        }
        assert_eq!(parse_iso_utc("nope"), None);
        assert_eq!(parse_iso_utc("2026-13-01T00:00:00Z"), None);
    }

    /// The optional `limit:` line round-trips, and a record without it parses with `None` (T-396).
    #[test]
    fn limit_line_is_optional() {
        let mut record = base();
        assert_eq!(Record::parse(&record.render()).map(|r| r.limit), Ok(None));
        record.limit = Some("90 s (auto)".into());
        assert_eq!(Record::parse(&record.render()), Ok(record));
    }

    /// A valid baseline record.
    fn base() -> Record {
        Record {
            key: "abc-0123".into(),
            suite: "s".into(),
            summary: Some("PASS s: ok".into()),
            command: vec!["bun".into(), "test".into()],
            exit_code: Some(0),
            status: Status::Exited,
            timing: false,
            started: "2026-11-12T00:00:00Z".into(),
            ended: "2026-11-12T00:00:01Z".into(),
            limit: None,
        }
    }

    /// The command as the caller passes it.
    fn cmd() -> Vec<String> {
        vec!["bun".into(), "test".into()]
    }

    /// A record survives render and parse, including awkward arguments.
    #[test]
    fn round_trip() {
        let mut record = base();
        record.command = vec!["a b".into(), "\"q\"".into(), "x\ny".into()];
        record.exit_code = None;
        record.summary = None;
        assert_eq!(Record::parse(&record.render()), Ok(record));
    }

    /// A matching record is valid, also when its summary is a FAIL (a FAIL is a result).
    #[test]
    fn valid_record() {
        assert_eq!(base().validity("abc-0123", &cmd(), false), Ok(()));
        let mut fail = base();
        fail.summary = Some("FAIL s: 1 of 3".into());
        fail.exit_code = Some(1);
        assert_eq!(fail.validity("abc-0123", &cmd(), false), Ok(()));
    }

    /// A different key makes the record invalid.
    #[test]
    fn key_differs() {
        assert_eq!(
            base().validity("abc-9999", &cmd(), false),
            Err(Invalid::KeyDiffers)
        );
    }

    /// A different command or different flags make the record invalid.
    #[test]
    fn command_differs() {
        let flags = vec!["bun".into(), "test".into(), "--bail".into()];
        assert_eq!(
            base().validity("abc-0123", &flags, false),
            Err(Invalid::CommandDiffers)
        );
    }

    /// A killed run is invalid.
    #[test]
    fn killed() {
        let mut record = base();
        record.status = Status::Killed;
        assert_eq!(
            record.validity("abc-0123", &cmd(), false),
            Err(Invalid::Killed)
        );
    }

    /// A timed-out run is invalid.
    #[test]
    fn timed_out() {
        let mut record = base();
        record.status = Status::TimedOut;
        assert_eq!(
            record.validity("abc-0123", &cmd(), false),
            Err(Invalid::TimedOut)
        );
    }

    /// A run without a summary line is invalid.
    #[test]
    fn no_summary() {
        let mut record = base();
        record.summary = None;
        assert_eq!(
            record.validity("abc-0123", &cmd(), false),
            Err(Invalid::NoSummary)
        );
    }

    /// A wall-clock timing FAIL (non-zero exit) is invalid, whether the record or the caller says it is timing; an
    /// An exit-3 run with an `INVALID` summary is never reused; exit 3 without the word, and `INVALID` with another code, are.
    #[test]
    fn invalid_run() {
        let mut record = base();
        record.exit_code = Some(3);
        record.summary = Some("allocation summary: INVALID (real-clock: page reloaded)".into());
        assert_eq!(
            record.validity("abc-0123", &cmd(), false),
            Err(Invalid::InvalidRun)
        );
        record.summary = Some("FAIL game e2e".into());
        assert_eq!(record.validity("abc-0123", &cmd(), false), Ok(()));
        record.summary = Some("allocation summary: INVALID".into());
        record.exit_code = Some(1);
        assert_eq!(record.validity("abc-0123", &cmd(), false), Ok(()));
    }

    /// exit 0 is fine whatever the summary text says.
    #[test]
    fn timing_fail() {
        let mut record = base();
        record.exit_code = Some(1);
        assert_eq!(
            record.validity("abc-0123", &cmd(), true),
            Err(Invalid::TimingFail)
        );
        record.timing = true;
        assert_eq!(
            record.validity("abc-0123", &cmd(), false),
            Err(Invalid::TimingFail)
        );
        record.exit_code = Some(0);
        assert_eq!(record.validity("abc-0123", &cmd(), false), Ok(()));
    }

    /// A malformed record is unreadable.
    #[test]
    fn unreadable() {
        assert_eq!(Record::parse("summary: PASS\n"), Err(Invalid::Unreadable));
    }

    /// A generic tool's summary is its last PASS or FAIL line, not a word that merely starts with one.
    #[test]
    fn summary_generic() {
        assert_eq!(
            find_summary("x\nPASS a\nnoise\nFAIL b: 2\ntail\n", None),
            Some("FAIL b: 2".into())
        );
        assert_eq!(find_summary("PASSING things\nFAILED\n", None), None);
        assert_eq!(find_summary("", None), None);
    }

    /// Classic: the `Classic summary:` line wins over a later row's PASS line (row 1 FAIL, row 10 PASS).
    #[test]
    fn summary_classic_not_last_row() {
        let log = "FAIL Classic row 1: x\nPASS Classic row 10: y\nClassic summary: 9/10 rows PASS, 1 FAIL, 0 SKIP\n";
        assert_eq!(
            find_summary(log, None),
            Some("Classic summary: 9/10 rows PASS, 1 FAIL, 0 SKIP".into())
        );
        let later = "Classic summary: 9/10 rows PASS, 1 FAIL\nPASS Classic row 10: y\n";
        assert_eq!(
            find_summary(later, None),
            Some("Classic summary: 9/10 rows PASS, 1 FAIL".into())
        );
    }

    /// e2e: the `PASS game e2e` line wins over step lines and `summary:` lines.
    #[test]
    fn summary_e2e() {
        let log = "MVP summary: 3/3 steps PASS, 0 FAIL\nFAIL step 9\nPASS game e2e\n";
        assert_eq!(find_summary(log, None), Some("PASS game e2e".into()));
    }

    /// cargo test: a FAILED result line wins, else the last one with passed tests, not the empty doc-tests line.
    #[test]
    fn summary_cargo() {
        let ok = "test result: ok. 31 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.4s\n\
                  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n";
        assert!(find_summary(ok, None).is_some_and(|l| l.contains("31 passed")));
        let failed = "test result: FAILED. 1 passed; 2 failed; 0 ignored\ntest result: ok. 5 passed; 0 failed\n";
        assert!(find_summary(failed, None).is_some_and(|l| l.contains("FAILED")));
    }

    /// bun test: the `N pass` line.
    #[test]
    fn summary_bun() {
        let log = "src/a.test.ts:\n (pass) x\n\n 43 pass\n 0 fail\n 90 expect() calls\nRan 43 tests across 2 files.\n";
        assert_eq!(find_summary(log, None), Some("43 pass".into()));
    }

    /// `--summary <text>` picks the last line containing it, over every built-in rule.
    #[test]
    fn summary_custom() {
        let log = "Classic summary: 1/1\nresult=A\nresult=B\nPASS game e2e\n";
        assert_eq!(find_summary(log, Some("result=")), Some("result=B".into()));
        assert_eq!(find_summary(log, Some("absent")), None);
    }

    /// Dates format as UTC ISO 8601.
    #[test]
    fn iso() {
        assert_eq!(iso_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_utc(1_700_000_000), "2023-11-14T22:13:20Z");
    }
}
