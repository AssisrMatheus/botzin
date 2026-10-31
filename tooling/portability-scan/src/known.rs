//! The known-findings file: which open findings a task already owns.

use crate::{Disposition, Finding, Kind};

/// A known-findings entry that matches no finding any more, or that is malformed.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stale {
    /// 1-based line of the entry in the known-findings file.
    pub line: usize,
    /// The entry text, or why it is malformed.
    pub text: String,
}

/// One parsed `<path> <kind> <task label>` entry.
struct Entry {
    /// 1-based line in the known-findings file.
    line: usize,
    /// Repository-relative path.
    path: String,
    /// Rule the task covers.
    kind: Kind,
    /// Task or follow-up label.
    label: String,
    /// True once a finding matched it.
    used: bool,
}

/// Parses entries; a malformed line becomes a [`Stale`] right away.
fn parse(text: &str) -> (Vec<Entry>, Vec<Stale>) {
    let mut entries = Vec::new();
    let mut bad = Vec::new();

    for (index, raw) in text.lines().enumerate() {
        let line = index.saturating_add(1);
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.splitn(3, char::is_whitespace);
        let path = parts.next().unwrap_or_default();
        let kind = parts.next().and_then(Kind::from_name);
        let label = parts.next().map(str::trim).unwrap_or_default();
        match kind {
            Some(kind) if !label.is_empty() => entries.push(Entry {
                line,
                path: path.to_owned(),
                kind,
                label: label.to_owned(),
                used: false,
            }),
            _ => bad.push(Stale {
                line,
                text: format!("malformed entry (want `<path> <kind> <task>`): {trimmed}"),
            }),
        }
    }

    (entries, bad)
}

/// Marks every open finding that a known entry names as tracked, and returns the entries that matched nothing.
///
/// An entry matches by path and kind, not by line, so edits above a tracked finding do not break it.
pub fn apply_known(findings: &mut [Finding], known: &str) -> Vec<Stale> {
    let (mut entries, mut stale) = parse(known);

    for finding in findings.iter_mut() {
        if finding.disposition != Disposition::Open {
            continue;
        }
        if let Some(entry) = entries
            .iter_mut()
            .find(|entry| entry.path == finding.path && entry.kind == finding.kind)
        {
            entry.used = true;
            finding.disposition = Disposition::Tracked(entry.label.clone());
        }
    }

    stale.extend(
        entries
            .into_iter()
            .filter(|entry| !entry.used)
            .map(|entry| Stale {
                line: entry.line,
                text: format!(
                    "{} {} {}: no open finding matches; remove the entry",
                    entry.path,
                    entry.kind.name(),
                    entry.label
                ),
            }),
    );
    stale.sort_by_key(|item| item.line);
    stale
}
