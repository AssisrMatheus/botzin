//! Renders the results as the markdown-like text agents read (`docs/best-practices/tooling-scripts.md`).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Write as _;

use crate::check::{Finding, WAIVER, covered_by, resolve};
use crate::graph::InjectStats;
use crate::markdown::CODE_ROOTS;
use crate::repo::{CommitReport, Snapshot};
use crate::scan::{Role, Target};

/// Directories whose documents should be cited by code or name the code they cover.
const SPEC_DIRS: [&str; 2] = ["docs/specs/", "docs/architecture/"];

/// The requirements page, a row of the matrix.
const REQUIREMENTS: &str = "docs/requirements.md";

/// Appends a findings table, bounded by `limit`.
fn findings_table(out: &mut String, findings: &[Finding], limit: usize) {
    out.push_str("| File | Line | Link | Problem |\n| ---- | ---- | ---- | ------- |\n");
    for f in findings.iter().take(limit) {
        let _ = writeln!(
            out,
            "| {} | {} | `{}` | {} |",
            f.file, f.line, f.cited, f.problem
        );
    }
    if findings.len() > limit {
        let _ = writeln!(
            out,
            "\nShowing {limit} of {}. Use --limit or --all.",
            findings.len()
        );
    }
}

/// The `check` report and whether it passes.
#[must_use]
pub fn check(snapshot: &Snapshot, limit: usize, orphans: bool) -> (String, bool) {
    let findings = snapshot.findings();
    let mut kinds: BTreeMap<&str, usize> = BTreeMap::new();
    let mut roles: BTreeMap<&str, usize> = BTreeMap::new();
    for (_, citation) in snapshot.citations() {
        *kinds.entry(citation.target.kind()).or_default() += 1;
        *roles.entry(citation.role.label()).or_default() += 1;
    }
    let total: usize = kinds.values().sum();
    let covers: Vec<_> = snapshot
        .catalog
        .docs
        .iter()
        .filter_map(|(d, i)| i.covers.as_ref().map(|c| (d, c)))
        .collect();
    let entries: usize = covers.iter().map(|(_, c)| c.len()).sum();
    let mut out = String::from("# doc-links check: citations between code, tests and docs\n\n");
    let _ = writeln!(
        out,
        "files: {} scanned, {} with citations",
        snapshot.code_files.len(),
        snapshot.sources.len()
    );
    let _ = writeln!(out, "citations: {total} ({})", joined(&kinds));
    let _ = writeln!(out, "from: {}", joined(&roles));
    let _ = writeln!(
        out,
        "docs: {}, with Covers: {} ({entries} entries)",
        snapshot.catalog.docs.len(),
        covers.len()
    );
    if !findings.is_empty() {
        out.push_str("\n## Broken links\n\n");
        findings_table(&mut out, &findings, limit);
    }
    if orphans {
        orphan_section(&mut out, snapshot);
    }
    let pass = findings.is_empty();
    let _ = writeln!(
        out,
        "\n{} doc-links check: {total} citations in {} files, {entries} Covers entries, {} broken",
        if pass { "PASS" } else { "FAIL" },
        snapshot.sources.len(),
        findings.len()
    );
    (out, pass)
}

/// `name count, name count` for a count map.
fn joined(counts: &BTreeMap<&str, usize>) -> String {
    counts
        .iter()
        .map(|(k, n)| format!("{k} {n}"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Appends the specs and architecture pages that no code cites and that have no `Covers` section.
fn orphan_section(out: &mut String, snapshot: &Snapshot) {
    let cited: BTreeSet<String> = snapshot
        .citations()
        .filter_map(|(_, c)| resolve(&snapshot.catalog, &c.target).ok())
        .map(|landing| landing.doc)
        .collect();
    let orphans: Vec<&String> = snapshot
        .catalog
        .docs
        .iter()
        .filter(|(doc, info)| {
            SPEC_DIRS.iter().any(|dir| doc.starts_with(dir))
                && !doc.ends_with("/index.md")
                && info.covers.is_none()
                && !cited.contains(*doc)
        })
        .map(|(doc, _)| doc)
        .collect();
    let _ = writeln!(
        out,
        "\n## Orphans\n\n{} pages under docs/specs/ and docs/architecture/ are cited by no code and have no Covers section:\n",
        orphans.len()
    );
    for doc in orphans {
        let _ = writeln!(out, "- {doc}");
    }
}

/// Citation counts by role: code, unit tests, end-to-end tests.
#[derive(Clone, Copy, Debug, Default)]
struct Counts {
    /// From code.
    code: usize,
    /// From unit tests.
    unit: usize,
    /// From end-to-end tests.
    e2e: usize,
}

impl Counts {
    /// Adds one citation of the given role.
    fn add(&mut self, role: Role) {
        match role {
            Role::Code => self.code += 1,
            Role::UnitTest => self.unit += 1,
            Role::E2eTest => self.e2e += 1,
        }
    }

    /// Adds another set of counts.
    fn merge(&mut self, other: Self) {
        self.code += other.code;
        self.unit += other.unit;
        self.e2e += other.e2e;
    }

    /// True when a unit or end-to-end test cites it.
    fn tested(self) -> bool {
        self.unit + self.e2e > 0
    }

    /// Writes a table row for a cited rule, or records an uncited one for the one-line list under the table.
    fn row(self, out: &mut String, label: &str, uncited: &mut Vec<String>) {
        if self.code + self.unit + self.e2e == 0 {
            uncited.push(label.to_owned());
        } else {
            let _ = writeln!(
                out,
                "| {label} | {} | {} | {} |",
                self.code, self.unit, self.e2e
            );
        }
    }
}

/// Appends the one-line list of rules nothing cites, which the table above leaves out.
fn uncited_line(out: &mut String, uncited: &[String]) {
    if !uncited.is_empty() {
        let _ = writeln!(
            out,
            "
Cited by nothing ({}): {}",
            uncited.len(),
            uncited.join(", ")
        );
    }
}

/// The `matrix` report: how much code and how many tests cite each invariant, spec, requirements section and ADR
/// (rules nothing cites are listed on one line under their table), and which invariants no test pins.
#[must_use]
pub fn matrix(snapshot: &Snapshot, limit: usize) -> String {
    let mut by_doc: HashMap<String, Counts> = HashMap::new();
    let mut by_heading: HashMap<(String, String), Counts> = HashMap::new();
    for (_, citation) in snapshot.citations() {
        let Ok(landing) = resolve(&snapshot.catalog, &citation.target) else {
            continue;
        };
        if let Some(anchor) = landing.anchor.clone() {
            by_heading
                .entry((landing.doc.clone(), anchor))
                .or_default()
                .add(citation.role);
        }
        by_doc.entry(landing.doc).or_default().add(citation.role);
    }
    let mut out = String::from("# doc-links matrix: what code and tests cite each rule\n");
    let header =
        "| {} | Code | Unit tests | E2E tests |\n| --- | ---- | ---------- | --------- |\n";

    out.push_str("\n## Invariants\n\n");
    out.push_str(&header.replace("{}", "Invariant"));
    let mut untested = Vec::new();
    let mut uncited = Vec::new();
    for (id, home) in &snapshot.catalog.invariants {
        let counts = by_heading
            .get(&(home.doc.clone(), home.anchor.clone()))
            .copied()
            .unwrap_or_default();
        if !counts.tested() {
            untested.push(id.as_str());
        }
        counts.row(&mut out, id, &mut uncited);
    }
    uncited_line(&mut out, &uncited);
    uncited.clear();

    out.push_str("\n## Specs and requirements\n\n");
    out.push_str(&header.replace("{}", "Doc"));
    let mut specs = 0;
    let mut tested_specs = 0;
    for (doc, info) in &snapshot.catalog.docs {
        let is_spec = (doc.starts_with("docs/specs/") && !doc.ends_with("/index.md"))
            || doc == REQUIREMENTS
            || (doc.starts_with("docs/architecture/") && info.covers.is_some());
        if !is_spec {
            continue;
        }
        let counts = by_doc.get(doc).copied().unwrap_or_default();
        specs += 1;
        tested_specs += usize::from(counts.tested());
        counts.row(&mut out, doc, &mut uncited);
    }
    requirement_rows(&mut out, snapshot, &by_heading, limit);
    uncited_line(&mut out, &uncited);
    uncited.clear();

    out.push_str("\n## ADRs\n\n");
    out.push_str(&header.replace("{}", "ADR"));
    for (number, doc) in &snapshot.catalog.adrs {
        let counts = by_doc.get(doc).copied().unwrap_or_default();
        counts.row(&mut out, &format!("ADR {number:04}"), &mut uncited);
    }
    uncited_line(&mut out, &uncited);

    let _ = writeln!(
        out,
        "\n## Invariants no test cites\n\n{}\n",
        if untested.is_empty() {
            "(none)".to_owned()
        } else {
            untested.join(", ")
        }
    );
    let _ = writeln!(
        out,
        "matrix: {} invariants, {} cited by a test; {specs} specs and requirements pages, {tested_specs} cited by a test",
        snapshot.catalog.invariants.len(),
        snapshot.catalog.invariants.len() - untested.len()
    );
    out
}

/// Appends one row per cited heading of the requirements page.
fn requirement_rows(
    out: &mut String,
    snapshot: &Snapshot,
    by_heading: &HashMap<(String, String), Counts>,
    limit: usize,
) {
    let Some(info) = snapshot.catalog.docs.get(REQUIREMENTS) else {
        return;
    };
    let rows: Vec<String> = info
        .headings
        .iter()
        .filter_map(|h| {
            let mut counts = Counts::default();
            counts.merge(
                by_heading
                    .get(&(REQUIREMENTS.to_owned(), h.slug.clone()))
                    .copied()?,
            );
            Some(format!(
                "| {REQUIREMENTS}#{} | {} | {} | {} |",
                h.slug, counts.code, counts.unit, counts.e2e
            ))
        })
        .collect();
    push_rows(out, &rows, limit, false);
}

/// The `refs` report for a code path (what it cites, which docs cover or mention it) or for a citation target
/// (which code and tests cite it, what it covers).
#[must_use]
pub fn refs(snapshot: &Snapshot, query: &str, limit: usize) -> String {
    let query = query.trim().trim_start_matches("./");
    let mut out = format!("# doc-links refs: {query}\n");
    if CODE_ROOTS.iter().any(|root| query.starts_with(root)) {
        code_refs(&mut out, snapshot, query, limit);
    } else if let Some(target) = Target::parse(query) {
        target_refs(&mut out, snapshot, &target, limit);
    } else {
        out.push_str("\n## Error\n\nNot a code path (apps/, packages/, tooling/) or a citation (docs/<path>.md[#heading], T-NNN, INV-<DOMAIN>-NNN, ADR NNNN).\n");
    }
    out
}

/// Appends what a code file (or directory) cites and which docs cover or mention it.
fn code_refs(out: &mut String, snapshot: &Snapshot, path: &str, limit: usize) {
    let inside = |file: &str| file == path || (path.ends_with('/') && file.starts_with(path));
    out.push_str("\n## Cites\n\n| File | Line | Role | Citation | Resolves to |\n| ---- | ---- | ---- | -------- | ----------- |\n");
    let rows: Vec<String> = snapshot
        .citations()
        .filter(|(file, _)| inside(file))
        .map(|(file, c)| {
            let landing = resolve(&snapshot.catalog, &c.target).map_or_else(
                |problem| format!("BROKEN: {problem}"),
                |l| {
                    l.anchor
                        .map_or_else(|| l.doc.clone(), |a| format!("{}#{a}", l.doc))
                },
            );
            format!(
                "| {file} | {} | {} | `{}` | {landing} |",
                c.line,
                c.role.label(),
                c.target
            )
        })
        .collect();
    push_rows(out, &rows, limit, true);
    out.push_str("\n## Covered by\n\n");
    for (doc, info) in &snapshot.catalog.docs {
        for entry in info.covers.iter().flatten() {
            if covered_by(&entry.path, path) || entry.path.starts_with(path) {
                let _ = writeln!(out, "- {doc} (line {}: `{}`)", entry.line, entry.path);
            }
        }
    }
    out.push_str("\n## Mentioned by\n\n| Doc | Line | Heading |\n| --- | ---- | ------- |\n");
    let rows: Vec<String> = snapshot
        .catalog
        .docs
        .iter()
        .flat_map(|(doc, info)| info.mentions.iter().map(move |m| (doc, m)))
        .filter(|(_, m)| inside(&m.path))
        .map(|(doc, m)| {
            format!(
                "| {doc} | {} | {} |",
                m.line,
                m.heading.as_deref().unwrap_or("")
            )
        })
        .collect();
    push_rows(out, &rows, limit, true);
}

/// Appends which code and tests cite a target and, for a doc, what its `Covers` section lists.
fn target_refs(out: &mut String, snapshot: &Snapshot, target: &Target, limit: usize) {
    let matches = |cited: &Target| match (target, cited) {
        (Target::Doc { path, anchor: None }, Target::Doc { path: other, .. }) => path == other,
        _ => cited == target,
    };
    match resolve(&snapshot.catalog, target) {
        Ok(landing) => {
            let _ = writeln!(out, "\nresolves to: {}", landing.doc);
        }
        Err(problem) => {
            let _ = writeln!(out, "\nresolves to: BROKEN ({problem})");
        }
    }
    out.push_str("\n## Cited by\n\n| File | Line | Role | Item line | Citation |\n| ---- | ---- | ---- | --------- | -------- |\n");
    let rows: Vec<String> = snapshot
        .citations()
        .filter(|(_, c)| matches(&c.target))
        .map(|(file, c)| {
            let item = c.item_line.map_or_else(String::new, |l| l.to_string());
            format!(
                "| {file} | {} | {} | {item} | `{}` |",
                c.line,
                c.role.label(),
                c.target
            )
        })
        .collect();
    push_rows(out, &rows, limit, true);
    if let Target::Doc { path, .. } = target
        && let Some(entries) = snapshot
            .catalog
            .docs
            .get(path)
            .and_then(|i| i.covers.as_ref())
    {
        out.push_str("\n## Covers\n\n");
        for entry in entries {
            let _ = writeln!(out, "- `{}` (line {})", entry.path, entry.line);
        }
    }
}

/// Appends table rows bounded by `limit`, and a line saying there are none when `say_none` is set.
fn push_rows(out: &mut String, rows: &[String], limit: usize, say_none: bool) {
    for row in rows.iter().take(limit) {
        out.push_str(row);
        out.push('\n');
    }
    if rows.is_empty() && say_none {
        out.push_str("(none)\n");
    } else if rows.len() > limit {
        let _ = writeln!(
            out,
            "\nShowing {limit} of {}. Use --limit or --all.",
            rows.len()
        );
    }
}

/// The commit gate report and whether the commit may proceed.
#[must_use]
pub fn commit(report: &CommitReport, limit: usize) -> (String, bool) {
    let pass = report.passes();
    let mut out = String::new();
    if !report.broken.is_empty() {
        out.push_str("# doc-links commit: staged changes\n\n## Broken links\n\n");
        findings_table(&mut out, &report.broken, limit);
        out.push_str(
            "\nNext step: fix each link (cite an existing doc, heading or id), then commit again.\n",
        );
    }
    let drift_blocks = !report.drift.is_empty() && report.waived.is_none() && !report.merge;
    if drift_blocks {
        if out.is_empty() {
            out.push_str("# doc-links commit: staged changes\n");
        }
        out.push_str("\n## Specs not updated\n\n");
        for d in &report.drift {
            let _ = writeln!(out, "- {} covers {}", d.doc, d.changed.join(", "));
        }
        let _ = writeln!(
            out,
            "\nNext step: update each spec in this commit so it still describes the code, or, when it already does, \
             add a trailer line `{WAIVER} <why the spec still holds>` to the commit message \
             (docs/architecture/doc-links.md)."
        );
    }
    let note = match (&report.waived, report.drift.is_empty(), report.merge) {
        (_, true, _) => String::new(),
        (_, false, true) => format!(" ({} specs not checked: merge)", report.drift.len()),
        (Some(reason), false, false) => {
            format!(" ({} specs waived: {reason})", report.drift.len())
        }
        (None, false, false) => format!(", {} specs not updated", report.drift.len()),
    };
    let _ = writeln!(
        out,
        "{} doc-links commit: {} broken links{note}",
        if pass { "PASS" } else { "FAIL" },
        report.broken.len()
    );
    (out, pass)
}

/// The `graph` report.
#[must_use]
pub fn graph(path: &str, stats: InjectStats) -> String {
    format!(
        "# doc-links graph: {path}\n\nadded: {} edges (EXTRACTED, _origin doc-links)\nremoved: {} edges from the previous run\nunplaced: {} links whose file graphify has no node for\n\nPASS doc-links graph: {} edges\n",
        stats.added, stats.removed, stats.unplaced, stats.added
    )
}
