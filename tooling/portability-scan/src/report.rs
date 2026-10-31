//! Renders the scan as the markdown-like report the tooling contract asks for.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use crate::{Disposition, Finding, Kind, Scan, Stale};

/// A scan plus the known-findings verdicts, ready to print.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Report {
    /// The scan, with dispositions already applied.
    pub scan: Scan,
    /// Known-findings entries that match nothing or are malformed.
    pub stale: Vec<Stale>,
}

impl Report {
    /// True when no finding is open and no known entry is stale.
    #[must_use]
    pub fn passed(&self) -> bool {
        self.stale.is_empty()
            && !self
                .scan
                .findings
                .iter()
                .any(|f| f.disposition == Disposition::Open)
    }

    /// Findings with the given disposition class.
    fn select(&self, pick: impl Fn(&Disposition) -> bool) -> Vec<&Finding> {
        self.scan
            .findings
            .iter()
            .filter(|finding| pick(&finding.disposition))
            .collect()
    }
}

/// Escapes a table cell: pipes would end it early.
fn cell(text: &str) -> String {
    text.replace('|', "\\|")
}

/// Writes one findings table, cut at `limit` rows with a note.
fn table(
    out: &mut String,
    title: &str,
    rows: &[&Finding],
    limit: usize,
    note: impl Fn(&Finding) -> String,
    column: &str,
) {
    if rows.is_empty() {
        return;
    }
    let _ = write!(
        out,
        "\n## {title}\n\n| Location | Kind | Text | {column} |\n| --- | --- | --- | --- |\n"
    );
    for finding in rows.iter().take(limit) {
        let _ = writeln!(
            out,
            "| {}:{} | {} | `{}` | {} |",
            finding.path,
            finding.line,
            finding.kind.name(),
            cell(&finding.text),
            cell(&note(finding))
        );
    }
    if rows.len() > limit {
        let _ = writeln!(
            out,
            "\nShowing {limit} of {}. Use --limit or --all.",
            rows.len()
        );
    }
}

/// Writes the table of finding counts per kind and disposition.
fn counts_by_kind(out: &mut String, findings: &[Finding]) {
    let mut by_kind: BTreeMap<Kind, [usize; 4]> = BTreeMap::new();
    for finding in findings {
        let counts = by_kind.entry(finding.kind).or_default();
        let slot = match finding.disposition {
            Disposition::Open => 0,
            Disposition::Tracked(_) => 1,
            Disposition::Covered(_) => 2,
            Disposition::Allowed(_) => 3,
        };
        if let Some(count) = counts.get_mut(slot) {
            *count = count.saturating_add(1);
        }
    }
    let _ = write!(
        out,
        "\n## Counts by kind\n\n| Kind | Open | Tracked | Covered | Allowed |\n| --- | --- | --- | --- | --- |\n"
    );
    for (kind, [o, t, c, a]) in &by_kind {
        let _ = writeln!(out, "| {} | {o} | {t} | {c} | {a} |", kind.name());
    }
    if by_kind.is_empty() {
        out.push_str("| none | 0 | 0 | 0 | 0 |\n");
    }
}

/// Renders the report. `limit` bounds each table; the last line is `PASS` or `FAIL`.
#[must_use]
pub fn render(report: &Report, limit: usize) -> String {
    let scan = &report.scan;
    let open = report.select(|d| *d == Disposition::Open);
    let tracked = report.select(|d| matches!(d, Disposition::Tracked(_)));
    let covered = report.select(|d| matches!(d, Disposition::Covered(_)));
    let allowed = report.select(|d| matches!(d, Disposition::Allowed(_)));
    let mut out = String::from("# portability-scan: package scripts, hooks and tool sources\n\n");
    let _ = writeln!(
        out,
        "scanned: {} package.json files ({} scripts), {} hooks, {} source files",
        scan.files.packages, scan.files.scripts, scan.files.hooks, scan.files.sources
    );
    let _ = writeln!(
        out,
        "pnpm shell emulator: {}",
        scan.emulator_line.map_or_else(
            || "off".to_owned(),
            |line| format!("on (pnpm-workspace.yaml:{line})")
        )
    );
    let _ = writeln!(
        out,
        "findings: {} open, {} tracked, {} covered, {} allowed",
        open.len(),
        tracked.len(),
        covered.len(),
        allowed.len()
    );

    table(
        &mut out,
        "Open findings",
        &open,
        limit,
        |f| f.kind.fix().to_owned(),
        "Fix",
    );
    table(
        &mut out,
        "Tracked findings (a task owns each)",
        &tracked,
        limit,
        |f| match &f.disposition {
            Disposition::Tracked(label) => label.clone(),
            _ => String::new(),
        },
        "Task",
    );
    table(
        &mut out,
        "Covered findings (portable because of a mitigation)",
        &covered,
        limit,
        |f| match &f.disposition {
            Disposition::Covered(why) => why.clone(),
            _ => String::new(),
        },
        "Why",
    );
    table(
        &mut out,
        "Allowed findings (`portability-ok:` comment)",
        &allowed,
        limit,
        |f| match &f.disposition {
            Disposition::Allowed(why) => why.clone(),
            _ => String::new(),
        },
        "Reason",
    );

    if !report.stale.is_empty() {
        out.push_str("\n## Known-findings entries to fix\n\n");
        for item in &report.stale {
            let _ = writeln!(out, "- line {}: {}", item.line, item.text);
        }
    }

    counts_by_kind(&mut out, &scan.findings);

    let _ = write!(
        out,
        "\n{} portability-scan: {} open finding(s), {} tracked, {} stale known entr{}\n",
        if report.passed() { "PASS" } else { "FAIL" },
        open.len(),
        tracked.len(),
        report.stale.len(),
        if report.stale.len() == 1 { "y" } else { "ies" }
    );
    out
}
