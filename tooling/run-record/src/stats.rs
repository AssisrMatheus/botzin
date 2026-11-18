//! Duration statistics of passing runs, and the dynamic time limit built on them (T-396).
//!
//! A limit comes from how long the same check took when it passed, so a hang is cut at a few times its normal length
//! instead of a fixed number. Samples are the `<suite>.result` files under `work/runs/*/` (any key) whose run exited
//! with code 0; a run that failed, was killed or timed out is no sample. Durations are whole seconds, the resolution
//! of the record's `started` and `ended` fields.

use std::fs;
use std::path::Path;

use crate::record::{Record, Status, parse_iso_utc};

/// Samples needed before the auto limit trusts the statistics; fewer use the fallback.
pub const MIN_SAMPLES: usize = 5;
/// The default `auto` factor, in thousandths.
pub const DEFAULT_FACTOR_MILLIS: u64 = 3_000;
/// The auto limit never goes below this many seconds.
pub const FLOOR_SECS: u64 = 30;
/// Seconds run-record waits past the limit before it kills a command that was given the limit as `{timeout}` (T-396).
pub const GRACE_SECS: u64 = 30;
/// The default fallback limit in seconds.
pub const DEFAULT_FALLBACK_SECS: u64 = 1800;

/// One passing run.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sample {
    /// The recorded command, program first.
    pub command: Vec<String>,
    /// How long it took, in seconds.
    pub secs: u64,
}

/// The `--timeout` the caller asked for.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TimeoutSpec {
    /// A fixed number of seconds.
    Secs(u64),
    /// `auto[:<factor>]`: derive it from recorded runs; the factor in thousandths (3 is `3000`).
    Auto(u64),
}

/// Parses the value of `--timeout`: seconds, `auto` or `auto:<factor>`.
///
/// # Errors
///
/// Returns a message when it is neither a number nor `auto` with a positive finite factor.
pub fn parse_timeout(text: &str) -> Result<TimeoutSpec, String> {
    if let Some(rest) = text.strip_prefix("auto") {
        let millis = match rest.strip_prefix(':') {
            None if rest.is_empty() => DEFAULT_FACTOR_MILLIS,
            Some(f) => parse_millis(f).ok_or_else(|| format!("--timeout: bad auto factor: {f}"))?,
            None => {
                return Err(format!(
                    "--timeout: not a number or auto[:<factor>]: {text}"
                ));
            }
        };
        if millis == 0 {
            return Err(format!("--timeout: auto factor must be positive: {text}"));
        }
        return Ok(TimeoutSpec::Auto(millis));
    }
    text.parse()
        .map(TimeoutSpec::Secs)
        .map_err(|_| format!("--timeout: not a number or auto[:<factor>]: {text}"))
}

/// Parses a decimal such as `3`, `2.5` or `1.234` into thousandths; `None` for anything else (more than three
/// decimals, signs, exponents). Integer arithmetic keeps the limit exact and deterministic.
fn parse_millis(text: &str) -> Option<u64> {
    let (whole, frac) = text.split_once('.').unwrap_or((text, ""));
    let digits = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || frac.len() > 3 || !digits(whole) || !digits(frac) {
        return None;
    }
    let frac_millis: u64 = format!("{frac:0<3}").parse().ok()?;
    whole
        .parse::<u64>()
        .ok()?
        .checked_mul(1000)?
        .checked_add(frac_millis)
}

/// Reads the passing runs of `suite` from `<root>/work/runs/*/<suite>.result`, any key.
///
/// A missing directory, an unreadable or malformed file, and a run that did not exit 0 are skipped.
#[must_use]
pub fn collect(root: &Path, suite: &str) -> Vec<Sample> {
    let Ok(dirs) = fs::read_dir(root.join("work").join("runs")) else {
        return Vec::new();
    };
    let mut samples = Vec::new();
    for dir in dirs.flatten() {
        let Ok(text) = fs::read_to_string(dir.path().join(format!("{suite}.result"))) else {
            continue;
        };
        let Ok(record) = Record::parse(&text) else {
            continue;
        };
        if record.status != Status::Exited || record.exit_code != Some(0) {
            continue;
        }
        let (Some(start), Some(end)) =
            (parse_iso_utc(&record.started), parse_iso_utc(&record.ended))
        else {
            continue;
        };
        samples.push(Sample {
            command: record.command,
            secs: end.saturating_sub(start),
        });
    }
    samples
}

/// Keeps the samples whose command line (arguments joined by one space) starts with `prefix`.
#[must_use]
pub fn with_prefix(samples: &[Sample], prefix: &str) -> Vec<Sample> {
    samples
        .iter()
        .filter(|s| s.command.join(" ").starts_with(prefix))
        .cloned()
        .collect()
}

/// Nearest-rank percentile: the value at 1-based rank `ceil(p * n / 100)` of the sorted values, clamped to `1..=n`.
///
/// `sorted` must be ascending (an empty slice gives 0); `p` is a whole percent in `0..=100`. Integer arithmetic, so there is no
/// rounding error; the result is always one of the samples.
#[must_use]
pub fn percentile(sorted: &[u64], p: u64) -> u64 {
    let n = sorted.len();
    if n == 0 {
        return 0;
    }
    let rank = (p.min(100) * u64::try_from(n).unwrap_or(u64::MAX)).div_ceil(100);
    let rank = usize::try_from(rank).unwrap_or(n).clamp(1, n);
    sorted.get(rank - 1).copied().unwrap_or(0)
}

/// The statistics `stats` prints.
#[derive(Clone, Debug, PartialEq)]
pub struct Summary {
    /// Number of samples.
    pub count: usize,
    /// Smallest duration.
    pub min: u64,
    /// 1st percentile (nearest rank).
    pub p1: u64,
    /// Median, 50th percentile (nearest rank).
    pub p50: u64,
    /// Arithmetic mean in tenths of a second, rounded half up.
    pub mean_tenths: u64,
    /// 90th percentile (nearest rank).
    pub p90: u64,
    /// 99th percentile (nearest rank).
    pub p99: u64,
    /// Largest duration.
    pub max: u64,
}

/// Summarises `samples`; `None` when there are none.
#[must_use]
pub fn summarize(samples: &[Sample]) -> Option<Summary> {
    if samples.is_empty() {
        return None;
    }
    let mut secs: Vec<u64> = samples.iter().map(|s| s.secs).collect();
    secs.sort_unstable();
    let (Some(&min), Some(&max)) = (secs.first(), secs.last()) else {
        return None;
    };
    let total: u64 = secs.iter().sum();
    let n = u64::try_from(secs.len()).unwrap_or(u64::MAX);
    Some(Summary {
        count: secs.len(),
        min,
        p1: percentile(&secs, 1),
        p50: percentile(&secs, 50),
        mean_tenths: (total * 10 + n / 2) / n,
        p90: percentile(&secs, 90),
        p99: percentile(&secs, 99),
        max,
    })
}

/// Renders the `stats` report as plain markdown-like text.
#[must_use]
pub fn render_stats(suite: &str, prefix: Option<&str>, summary: Option<&Summary>) -> String {
    let mut out = format!("# run-record stats\n\nsuite: {suite}\n");
    if let Some(prefix) = prefix {
        out.push_str("command-prefix: ");
        out.push_str(prefix);
        out.push('\n');
    }
    out.push_str("samples: passing runs (exit 0, not killed or timed out), durations in seconds\n");
    out.push_str("percentile: nearest rank, ceil(p/100 * n)\n");
    let body = match summary {
        None => "count: 0\n".to_owned(),
        Some(s) => format!(
            "count: {}\nmin: {}\np1: {}\np50: {}\nmean: {}.{}\np90: {}\np99: {}\nmax: {}\n",
            s.count,
            s.min,
            s.p1,
            s.p50,
            s.mean_tenths / 10,
            s.mean_tenths % 10,
            s.p90,
            s.p99,
            s.max
        ),
    };
    out.push_str(&body);
    out
}

/// The limit chosen for a run and how it was derived.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Limit {
    /// The limit in seconds.
    pub secs: u64,
    /// One line saying where `secs` came from; written to the record and printed.
    pub how: String,
    /// Extra seconds run-record waits after `secs` before its own kill, so a command that was given `secs` through
    /// `{timeout}` can stop itself first (T-396). Zero when the command is not given the limit.
    pub grace_secs: u64,
}

impl Limit {
    /// When run-record kills the command: the limit plus the grace.
    #[must_use]
    pub fn kill_secs(&self) -> u64 {
        self.secs.saturating_add(self.grace_secs)
    }

    /// Adds the grace used when the command receives the limit as `{timeout}` (T-396).
    #[must_use]
    pub fn with_grace(mut self) -> Self {
        self.grace_secs = GRACE_SECS;
        self
    }

    /// A fixed `--timeout <secs>`.
    #[must_use]
    pub fn fixed(secs: u64) -> Self {
        Self {
            secs,
            how: format!("fixed {secs} s (--timeout)"),
            grace_secs: 0,
        }
    }

    /// The `limit:` text of the record.
    #[must_use]
    pub fn note(&self) -> String {
        if self.grace_secs == 0 {
            format!("{} s ({})", self.secs, self.how)
        } else {
            format!(
                "{} s ({}; run-record kills at {} s, {} s grace)",
                self.secs,
                self.how,
                self.kill_secs(),
                self.grace_secs
            )
        }
    }
}

/// Picks the limit for `auto[:factor]` from `all`, the passing runs of the suite.
///
/// The sample set is, in order, the runs whose command starts with `prefix` (when given), then the runs with exactly
/// `command`; the first set with at least [`MIN_SAMPLES`] runs is used. There is no whole-suite tier: commands of one
/// suite differ in weight (`--only cdn` against a full run), and a limit from the light ones would cut a valid heavy
/// run, which a mutation runner would count as a false kill. The limit is that set's
/// p99 times `factor_millis` thousandths, rounded up, never below [`FLOOR_SECS`]. With no such set it is `fallback_secs`.
#[must_use]
pub fn auto_limit(
    all: &[Sample],
    command: &[String],
    prefix: Option<&str>,
    factor_millis: u64,
    fallback_secs: u64,
) -> Limit {
    let tiers = [
        prefix.map(|p| (format!("command prefix \"{p}\""), with_prefix(all, p))),
        Some((
            "same command".to_owned(),
            all.iter()
                .filter(|s| s.command == command)
                .cloned()
                .collect(),
        )),
    ];
    for (label, samples) in tiers.into_iter().flatten() {
        if samples.len() < MIN_SAMPLES {
            continue;
        }
        if let Some(summary) = summarize(&samples) {
            let scaled = (u128::from(summary.p99) * u128::from(factor_millis)).div_ceil(1000);
            let secs = u64::try_from(scaled).unwrap_or(u64::MAX).max(FLOOR_SECS);
            return Limit {
                secs,
                how: format!(
                    "auto: {label}, {} samples, p99 {} s x factor {}.{:03}, floor {FLOOR_SECS} s",
                    summary.count,
                    summary.p99,
                    factor_millis / 1000,
                    factor_millis % 1000
                ),
                grace_secs: 0,
            };
        }
    }
    Limit {
        grace_secs: 0,
        secs: fallback_secs,
        how: format!(
            "fallback {fallback_secs} s: auto found fewer than {MIN_SAMPLES} passing runs of this command ({} in the suite)",
            all.len()
        ),
    }
}

/// Replaces every argument exactly equal to `{timeout}` with `secs` (T-396). Other arguments are untouched.
#[must_use]
pub fn substitute_timeout(command: &[String], secs: u64) -> Vec<String> {
    command
        .iter()
        .map(|arg| {
            if arg == "{timeout}" {
                secs.to_string()
            } else {
                arg.clone()
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::record::{Record, Status, iso_utc};
    use crate::testutil::Scratch;

    /// Writes `<root>/work/runs/<key>/<suite>.result` with a run of `secs` seconds.
    fn write(
        dir: &Scratch,
        key: &str,
        suite: &str,
        cmd: &[&str],
        exit: i32,
        status: Status,
        secs: u64,
    ) {
        let record = Record {
            key: key.into(),
            suite: suite.into(),
            summary: Some("PASS x".into()),
            command: cmd.iter().map(|s| (*s).to_owned()).collect(),
            exit_code: Some(exit),
            status,
            timing: false,
            started: iso_utc(1_700_000_000),
            ended: iso_utc(1_700_000_000 + secs),
            limit: None,
        };
        dir.write(
            &format!("work/runs/{key}/{suite}.result"),
            record.render().as_bytes(),
        );
    }

    /// Fixed passing runs 10..=100 step 10 (ten runs), plus a failure, a timeout and another suite that must not count.
    fn fixture() -> Scratch {
        let dir = Scratch::new();
        for i in 1..=10_u64 {
            write(
                &dir,
                &format!("k{i}"),
                "s",
                &["bun", "run", "a.ts"],
                0,
                Status::Exited,
                i * 10,
            );
        }
        write(
            &dir,
            "bad1",
            "s",
            &["bun", "run", "a.ts"],
            1,
            Status::Exited,
            9_999,
        );
        write(
            &dir,
            "bad2",
            "s",
            &["bun", "run", "a.ts"],
            0,
            Status::TimedOut,
            9_999,
        );
        write(
            &dir,
            "bad3",
            "s",
            &["bun", "run", "a.ts"],
            137,
            Status::Killed,
            9_999,
        );
        write(&dir, "other", "t", &["x"], 0, Status::Exited, 7_777);
        dir.write("work/runs/junk/s.result", b"not a record");
        dir
    }

    /// Nearest rank over a fixed set: ranks 1, 5, 9, 10 of ten values.
    #[test]
    fn nearest_rank() {
        let v: Vec<u64> = (1..=10).map(|i| i * 10).collect();
        assert_eq!(percentile(&v, 1), 10);
        assert_eq!(percentile(&v, 50), 50);
        assert_eq!(percentile(&v, 90), 90);
        assert_eq!(percentile(&v, 99), 100);
        assert_eq!(percentile(&v, 100), 100);
        assert_eq!(percentile(&[42], 99), 42);
    }

    /// Only passing runs of the suite count, from any key.
    #[test]
    fn collect_passing_only() {
        let dir = fixture();
        let samples = collect(dir.path(), "s");
        assert_eq!(samples.len(), 10);
        let summary = summarize(&samples).expect("samples");
        assert_eq!(
            summary,
            Summary {
                count: 10,
                min: 10,
                p1: 10,
                p50: 50,
                mean_tenths: 550,
                p90: 90,
                p99: 100,
                max: 100
            }
        );
        assert_eq!(collect(dir.path(), "none").len(), 0);
        assert!(summarize(&[]).is_none());
    }

    /// The prefix filters on the joined command line.
    #[test]
    fn prefix_filter() {
        let dir = fixture();
        write(&dir, "p1", "s", &["cargo", "test"], 0, Status::Exited, 5);
        let samples = collect(dir.path(), "s");
        assert_eq!(with_prefix(&samples, "cargo").len(), 1);
        assert_eq!(with_prefix(&samples, "bun run").len(), 10);
    }

    /// The report lists every statistic.
    #[test]
    fn report_text() {
        let dir = fixture();
        let text = render_stats(
            "s",
            Some("bun"),
            summarize(&collect(dir.path(), "s")).as_ref(),
        );
        for line in [
            "count: 10",
            "min: 10",
            "p1: 10",
            "p50: 50",
            "mean: 55.0",
            "p90: 90",
            "p99: 100",
            "max: 100",
        ] {
            assert!(text.contains(line), "{line} in {text}");
        }
        assert!(render_stats("s", None, None).contains("count: 0"));
    }

    /// The auto limit is p99 times the factor from passing runs only.
    #[test]
    fn auto_uses_p99_times_factor() {
        let dir = fixture();
        let all = collect(dir.path(), "s");
        let cmd: Vec<String> = ["bun", "run", "a.ts"].map(String::from).to_vec();
        // p99 = 100 s; the failed and timed-out 9999 s runs are ignored.
        assert_eq!(auto_limit(&all, &cmd, None, 3_000, 1800).secs, 300);
        assert_eq!(auto_limit(&all, &cmd, None, 1_500, 1800).secs, 150);
        assert_eq!(auto_limit(&all, &cmd, None, 1_234, 1800).secs, 124);
        assert!(
            auto_limit(&all, &cmd, None, 3_000, 1800)
                .how
                .contains("same command, 10 samples, p99 100 s")
        );
    }

    /// The floor applies to short runs.
    #[test]
    fn auto_floor() {
        let dir = Scratch::new();
        for i in 0..6 {
            write(&dir, &format!("k{i}"), "s", &["c"], 0, Status::Exited, 2);
        }
        let all = collect(dir.path(), "s");
        let limit = auto_limit(&all, &["c".to_owned()], None, 3_000, 1800);
        assert_eq!(limit.secs, FLOOR_SECS);
    }

    /// Fewer than five passing runs use the fallback.
    #[test]
    fn auto_fallback_below_five() {
        let dir = Scratch::new();
        for i in 0..4 {
            write(&dir, &format!("k{i}"), "s", &["c"], 0, Status::Exited, 100);
        }
        // A fifth run that failed does not count.
        write(&dir, "f", "s", &["c"], 1, Status::Exited, 100);
        let all = collect(dir.path(), "s");
        let limit = auto_limit(&all, &["c".to_owned()], None, 3_000, 777);
        assert_eq!(limit.secs, 777);
        assert!(limit.how.contains("fallback"), "{}", limit.how);
        assert_eq!(auto_limit(&[], &["c".to_owned()], None, 3_000, 5).secs, 5);
    }

    /// A command with too few runs falls back to the fallback, never to the whole suite; a prefix with enough runs
    /// is used when the command has none.
    #[test]
    fn auto_tiers() {
        let dir = Scratch::new();
        for i in 0..5 {
            write(
                &dir,
                &format!("a{i}"),
                "s",
                &["fast"],
                0,
                Status::Exited,
                40,
            );
        }
        for i in 0..5 {
            write(
                &dir,
                &format!("b{i}"),
                "s",
                &["slow", "x"],
                0,
                Status::Exited,
                400,
            );
        }
        let all = collect(dir.path(), "s");
        let new_cmd = vec!["fast".to_owned(), "other".to_owned()];
        // No exact match and no prefix: the other commands of the suite are not mixed in, so the fallback applies.
        let limit = auto_limit(&all, &new_cmd, None, 2_000, 1800);
        assert_eq!(limit.secs, 1800);
        assert!(limit.how.contains("fallback"), "{}", limit.how);
        // The exact command has five runs.
        assert_eq!(
            auto_limit(&all, &["fast".to_owned()], None, 2_000, 1800).secs,
            80
        );
        // The prefix picks the slow runs.
        let limit = auto_limit(&all, &new_cmd, Some("slow"), 2_000, 1800);
        assert_eq!(limit.secs, 800);
        assert!(limit.how.contains("command prefix"));
    }

    /// The grace moves run-record's own kill past the limit the command is given.
    #[test]
    fn grace_after_limit() {
        let limit = Limit::fixed(100);
        assert_eq!(limit.kill_secs(), 100);
        let graced = limit.with_grace();
        assert_eq!((graced.secs, graced.kill_secs()), (100, 100 + GRACE_SECS));
        assert!(
            graced.note().contains("kills at 130 s"),
            "{}",
            graced.note()
        );
    }

    /// `--timeout` values.
    #[test]
    fn timeout_parsing() {
        assert_eq!(parse_timeout("90"), Ok(TimeoutSpec::Secs(90)));
        assert_eq!(parse_timeout("auto"), Ok(TimeoutSpec::Auto(3_000)));
        assert_eq!(parse_timeout("auto:2.5"), Ok(TimeoutSpec::Auto(2_500)));
        for bad in [
            "auto:0",
            "auto:-1",
            "auto:x",
            "autox",
            "x",
            "auto:inf",
            "auto:1.2345",
            "auto:",
        ] {
            assert!(parse_timeout(bad).is_err(), "{bad}");
        }
    }

    /// Only an argument exactly equal to `{timeout}` is replaced.
    #[test]
    fn substitution() {
        let cmd: Vec<String> = [
            "bun",
            "run",
            "e2e.ts",
            "--timeout",
            "{timeout}",
            "x{timeout}",
        ]
        .map(String::from)
        .to_vec();
        assert_eq!(
            substitute_timeout(&cmd, 120),
            ["bun", "run", "e2e.ts", "--timeout", "120", "x{timeout}"]
        );
    }

    /// Fixed numbers pinned by value, not through the constants (T-396).
    #[test]
    fn numbers_by_value() {
        assert_eq!(
            (MIN_SAMPLES, FLOOR_SECS, GRACE_SECS, DEFAULT_FALLBACK_SECS),
            (5, 30, 30, 1800)
        );
        assert_eq!(DEFAULT_FACTOR_MILLIS, 3_000);
        let five_short = vec![
            Sample {
                command: vec!["c".into()],
                secs: 2
            };
            5
        ];
        // 2 s x 3 = 6 s is below the floor: exactly 30.
        assert_eq!(
            auto_limit(&five_short, &["c".into()], None, 3_000, 1800).secs,
            30
        );
        // Four runs: exactly the fallback given, 1800 or other.
        assert_eq!(
            auto_limit(&five_short[..4], &["c".into()], None, 3_000, 1800).secs,
            1800
        );
        assert_eq!(
            auto_limit(&five_short[..4], &["c".into()], None, 3_000, 55).secs,
            55
        );
    }

    /// The prefix matches the start of the command line, not the middle.
    #[test]
    fn prefix_is_not_contains() {
        let samples = vec![
            Sample {
                command: vec!["cargo".into(), "test".into()],
                secs: 1,
            },
            Sample {
                command: vec!["x".into(), "cargo".into(), "y".into()],
                secs: 2,
            },
        ];
        let kept = with_prefix(&samples, "cargo");
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].secs, 1);
    }

    /// With five runs of the prefix and five of the exact command, the prefix set decides.
    #[test]
    fn prefix_beats_exact() {
        let mut all = Vec::new();
        for _ in 0..5 {
            all.push(Sample {
                command: vec!["fast".into()],
                secs: 40,
            });
            all.push(Sample {
                command: vec!["slow".into(), "x".into()],
                secs: 400,
            });
        }
        assert_eq!(
            auto_limit(&all, &["fast".into()], Some("slow"), 2_000, 1800).secs,
            800
        );
        assert_eq!(
            auto_limit(&all, &["fast".into()], None, 2_000, 1800).secs,
            80
        );
        // A prefix with too few runs falls through to the exact command.
        assert_eq!(
            auto_limit(&all, &["fast".into()], Some("none"), 2_000, 1800).secs,
            80
        );
    }

    /// The mean rounds half up to a tenth.
    #[test]
    fn mean_rounds_half_up() {
        let s = |secs| Sample {
            command: vec![],
            secs,
        };
        // 2 / 3 = 0.667 s: 0.7, not the truncated 0.6.
        assert_eq!(
            summarize(&[s(0), s(0), s(2)]).map(|x| x.mean_tenths),
            Some(7)
        );
        // 1.5 s exactly, and 0.25 s rounds up to 0.3.
        assert_eq!(summarize(&[s(1), s(2)]).map(|x| x.mean_tenths), Some(15));
        assert_eq!(
            summarize(&[s(0), s(0), s(0), s(1)]).map(|x| x.mean_tenths),
            Some(3)
        );
    }

    /// On 101 values p1 is rank 2 and p99 rank 100, so neither is the min or the max; the auto limit uses p99.
    #[test]
    fn percentiles_differ_from_extremes_on_101() {
        let samples: Vec<Sample> = (1..=101)
            .map(|secs| Sample {
                command: vec!["c".into()],
                secs,
            })
            .collect();
        let summary = summarize(&samples).expect("samples");
        assert_eq!((summary.min, summary.p1, summary.p50), (1, 2, 51));
        assert_eq!((summary.p90, summary.p99, summary.max), (91, 100, 101));
        assert_eq!(
            auto_limit(&samples, &["c".into()], None, 1_000, 1800).secs,
            100
        );
    }

    /// An empty slice gives 0, as documented, and does not panic.
    #[test]
    fn percentile_of_nothing_is_zero() {
        assert_eq!(percentile(&[], 99), 0);
        assert_eq!(percentile(&[], 1), 0);
    }
}
