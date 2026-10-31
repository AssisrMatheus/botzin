//! Maps every citation of `docs/research/game-rules.md` to a field of the content, state, input or
//! snapshot documents, and reports what is left unmapped.
//!
//! A citation is a code span that starts with `script:` or `bin:0x`. Each one is a rule or value the
//! original's code states. The mapping (`mapping/game-rules.json`) is data: every section of the research
//! file is either in MVP scope, so each of its citations needs an entry, or excluded with a reason. An
//! entry either names the fields that hold the rule (with the expected value where the citation states
//! one) or excludes that one citation with a reason from a closed list.

use std::collections::{BTreeMap, BTreeSet};

use serde::Deserialize;
use serde_json::Value;

/// One citation found in the research file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Citation {
    /// Heading of the section it appears in.
    pub section: String,
    /// 1-based line where the code span starts.
    pub line: usize,
    /// The code span's text.
    pub text: String,
    /// The line's text (used by row-level scope rules).
    pub context: String,
}

/// Extracts every `script:`/`bin:0x` code span with its section.
#[must_use]
pub fn extract_citations(markdown: &str) -> Vec<Citation> {
    let mut citations = Vec::new();
    let mut section = String::new();
    let mut span: Option<(usize, String)> = None;
    for (index, line) in markdown.lines().enumerate() {
        if span.is_none()
            && let Some(heading) = line
                .strip_prefix("## ")
                .or_else(|| line.strip_prefix("### "))
        {
            heading.trim().clone_into(&mut section);
            continue;
        }
        for (position, part) in line.split('`').enumerate() {
            if position > 0 {
                span = match span.take() {
                    None => Some((index + 1, String::new())),
                    Some((start, text)) => {
                        if text.starts_with("script:") || text.starts_with("bin:0x") {
                            citations.push(Citation {
                                section: section.clone(),
                                line: start,
                                text,
                                context: line.to_owned(),
                            });
                        }
                        None
                    }
                };
            }
            if let Some((_, text)) = span.as_mut() {
                if !text.is_empty() && position == 0 {
                    text.push(' ');
                }
                text.push_str(part);
            }
        }
    }
    citations
}

/// The mapping file.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RuleMap {
    /// Repository path of the research file.
    pub source: String,
    /// Every section heading of the research file and its scope.
    pub sections: Vec<SectionScope>,
    /// One entry per in-scope citation.
    pub entries: Vec<Entry>,
}

/// Scope of one research-file section.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SectionScope {
    /// Heading text, without the `#`s.
    pub heading: String,
    /// `mvp`: every citation needs an entry; otherwise the reason the whole section is out of scope.
    pub scope: Scope,
    /// Why the section is in or out.
    pub note: String,
    /// For an excluded section: lines containing one of these strings are in scope after all.
    #[serde(default)]
    pub include_lines_containing: Vec<String>,
}

/// Scope of a section or of a single citation.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// In the MVP: must be mapped to fields.
    Mvp,
    /// Shows where the original ran its rules or how the MVP content was chosen; no runtime value.
    Provenance,
    /// Original machinery the port replaces by decision (MASE, `NetConnection`, server listing; ADR 0006, 0008).
    Replaced,
    /// Content or feature `research/game-rules.md` puts outside the MVP (items, drones, other weapons).
    PostMvp,
    /// Explains the citation format itself.
    Example,
}

/// The mapping of one citation.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Entry {
    /// The citation, exactly as in the research file.
    pub cite: String,
    /// Fields that hold the rule or value. Empty only when `excluded` is set.
    #[serde(default)]
    pub fields: Vec<Field>,
    /// Excludes this one citation from an in-scope section.
    #[serde(default)]
    pub excluded: Option<Scope>,
    /// `recovered` (read from the code) or `hypothesis` (pending a task).
    #[serde(default)]
    pub status: Option<Status>,
    /// Task that confirms a `hypothesis`.
    #[serde(default)]
    pub task: Option<String>,
    /// Why, for an exclusion or a hypothesis.
    #[serde(default)]
    pub note: Option<String>,
}

/// One field of a document.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Field {
    /// Which document.
    pub doc: Doc,
    /// JSON pointer into that document's MVP fixture.
    pub pointer: String,
    /// The value the citation states, checked against the fixture.
    #[serde(default)]
    pub value: Option<Value>,
}

/// The four documents.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Doc {
    /// Content pack.
    Content,
    /// Match state.
    State,
    /// Tick inputs.
    Input,
    /// Render snapshot.
    Snapshot,
}

/// Whether a mapped value is read from the code or still assumed.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    /// Read from the original's code or data.
    Recovered,
    /// The field exists, but how the original uses it is pending the named task.
    Hypothesis,
}

/// What the check found.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Report {
    /// In-scope citations mapped to fields.
    pub mapped: usize,
    /// Of those, marked `hypothesis`.
    pub hypotheses: usize,
    /// Citations out of scope, by reason (whole sections and single exclusions).
    pub excluded: BTreeMap<String, usize>,
    /// In-scope citations with no entry.
    pub unmapped: Vec<String>,
    /// Problems with the mapping itself: stale entries, bad pointers, wrong values, unknown sections.
    pub errors: Vec<String>,
}

impl Report {
    /// True when nothing is unmapped and the mapping has no errors.
    #[must_use]
    pub fn passes(&self) -> bool {
        self.unmapped.is_empty() && self.errors.is_empty()
    }
}

/// Checks `map` against the citations of `markdown`, resolving fields in `fixtures`.
#[must_use]
pub fn check(markdown: &str, map: &RuleMap, fixtures: &BTreeMap<Doc, Value>) -> Report {
    let mut report = Report::default();
    let citations = extract_citations(markdown);
    let scopes: BTreeMap<&str, &SectionScope> = map
        .sections
        .iter()
        .map(|s| (s.heading.as_str(), s))
        .collect();
    let entries: BTreeMap<&str, &Entry> =
        map.entries.iter().map(|e| (e.cite.as_str(), e)).collect();
    if entries.len() != map.entries.len() {
        report.errors.push("duplicate cite in entries".to_owned());
    }
    let headings: BTreeSet<&str> = citations.iter().map(|c| c.section.as_str()).collect();
    for heading in &headings {
        if !scopes.contains_key(heading) {
            report.errors.push(format!(
                "section `{heading}` has citations but no scope in the mapping"
            ));
        }
    }
    let mut in_scope: BTreeSet<&str> = BTreeSet::new();
    for citation in &citations {
        let Some(section) = scopes.get(citation.section.as_str()) else {
            continue;
        };
        let included = section.scope == Scope::Mvp
            || section
                .include_lines_containing
                .iter()
                .any(|marker| citation.context.contains(marker.as_str()));
        if !included {
            *report
                .excluded
                .entry(format!("{:?}", section.scope))
                .or_default() += 1;
            continue;
        }
        if !in_scope.insert(citation.text.as_str()) {
            continue;
        }
        match entries.get(citation.text.as_str()) {
            None => report
                .unmapped
                .push(format!("line {}: `{}`", citation.line, citation.text)),
            Some(entry) => check_entry(entry, fixtures, &mut report),
        }
    }
    for cite in entries.keys() {
        if !in_scope.contains(cite) {
            report
                .errors
                .push(format!("stale entry (not an in-scope citation): `{cite}`"));
        }
    }
    report
}

/// Checks one entry and counts it.
fn check_entry(entry: &Entry, fixtures: &BTreeMap<Doc, Value>, report: &mut Report) {
    if let Some(reason) = entry.excluded {
        if reason == Scope::Mvp || !entry.fields.is_empty() || entry.note.is_none() {
            report.errors.push(format!(
                "`{}`: an exclusion needs a non-mvp reason, a note and no fields",
                entry.cite
            ));
        }
        *report.excluded.entry(format!("{reason:?}")).or_default() += 1;
        return;
    }
    if entry.fields.is_empty() {
        report.errors.push(format!("`{}`: no fields", entry.cite));
        return;
    }
    match (entry.status, &entry.task) {
        (Some(Status::Recovered), None) => {}
        (Some(Status::Hypothesis), Some(task)) if task.starts_with("T-") => report.hypotheses += 1,
        _ => report.errors.push(format!(
            "`{}`: status recovered, or hypothesis with a task",
            entry.cite
        )),
    }
    report.mapped += 1;
    for field in &entry.fields {
        let found = fixtures
            .get(&field.doc)
            .and_then(|doc| doc.pointer(&field.pointer));
        match (found, &field.value) {
            (None, _) => report.errors.push(format!(
                "`{}`: {:?}{} not in the fixture",
                entry.cite, field.doc, field.pointer
            )),
            (Some(actual), Some(expected)) if !same_value(actual, expected) => {
                report.errors.push(format!(
                    "`{}`: {:?}{} is {actual}, the citation says {expected}",
                    entry.cite, field.doc, field.pointer
                ));
            }
            _ => {}
        }
    }
}

/// Compares JSON values, numbers by value (`15` equals `15.0`).
fn same_value(actual: &Value, expected: &Value) -> bool {
    match (actual.as_f64(), expected.as_f64()) {
        (Some(a), Some(b)) => {
            a.to_bits() == b.to_bits() || (a - b).abs() <= f64::EPSILON * a.abs().max(1.0)
        }
        _ => actual == expected,
    }
}
