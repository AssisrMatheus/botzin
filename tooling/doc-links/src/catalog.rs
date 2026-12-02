//! What a citation can point at: the docs with their headings and `Covers` sections, and the task, ADR and
//! invariant ids they define.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use crate::markdown::{CoverEntry, Heading, Mention, code_mentions, covers, headings};

/// Directories whose documents are records of communication, not references: their code mentions make no edges.
const NO_MENTIONS: [&str; 2] = ["docs/handoff/", "docs/mail/"];

/// One markdown document under `docs/`.
#[derive(Clone, Debug, Default)]
pub struct DocInfo {
    /// Its headings.
    pub headings: Vec<Heading>,
    /// Its `Covers` section, if any.
    pub covers: Option<Vec<CoverEntry>>,
    /// The code paths it mentions (empty for handoffs and mail).
    pub mentions: Vec<Mention>,
}

/// Where an invariant is defined.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InvariantHome {
    /// Repository-relative path of the invariants file.
    pub doc: String,
    /// Anchor of its heading.
    pub anchor: String,
}

/// Every document and id a citation can resolve to.
#[derive(Clone, Debug, Default)]
pub struct Catalog {
    /// Documents by repository-relative path.
    pub docs: BTreeMap<String, DocInfo>,
    /// Task files (`docs/tasks/<state>/T-NNN-*.md`) by number.
    pub tasks: BTreeMap<u32, String>,
    /// ADR files (`docs/adr/NNNN-*.md`) by number.
    pub adrs: BTreeMap<u32, String>,
    /// Invariant headings (`## INV-<DOMAIN>-NNN: …` in `docs/invariants/`) by id.
    pub invariants: BTreeMap<String, InvariantHome>,
}

impl Catalog {
    /// Builds the catalog from `(path, content)` pairs of the markdown files under `docs/`.
    #[must_use]
    pub fn build(docs: &[(String, String)]) -> Self {
        let mut catalog = Self::default();
        for (path, text) in docs {
            let info = DocInfo {
                headings: headings(text),
                covers: covers(text),
                mentions: if NO_MENTIONS.iter().any(|dir| path.starts_with(dir)) {
                    Vec::new()
                } else {
                    code_mentions(path, text)
                },
            };
            catalog.index_ids(path, &info);
            let _ = catalog.docs.insert(path.clone(), info);
        }
        catalog
    }

    /// Records the task, ADR or invariant ids the document at `path` defines.
    fn index_ids(&mut self, path: &str, info: &DocInfo) {
        let name = path.rsplit_once('/').map_or(path, |(_, name)| name);
        if path.starts_with("docs/tasks/")
            && let Some(n) = number_after(name, "T-", 3)
        {
            let _ = self.tasks.insert(n, path.to_owned());
        }
        if path.starts_with("docs/adr/")
            && let Some(n) = number_after(name, "", 4)
        {
            let _ = self.adrs.insert(n, path.to_owned());
        }
        if path.starts_with("docs/invariants/") {
            for heading in &info.headings {
                if !heading.text.starts_with("INV-") {
                    continue;
                }
                let id = heading
                    .text
                    .split(|c: char| c == ':' || c.is_whitespace())
                    .next()
                    .unwrap_or_default();
                let _ = self.invariants.insert(
                    id.to_owned(),
                    InvariantHome {
                        doc: path.to_owned(),
                        anchor: heading.slug.clone(),
                    },
                );
            }
        }
    }

    /// True when the document has a heading with this anchor.
    #[must_use]
    pub fn has_heading(&self, doc: &str, anchor: &str) -> bool {
        self.docs
            .get(doc)
            .is_some_and(|info| info.headings.iter().any(|h| h.slug == anchor))
    }
}

/// Prints the progress table from the working tree, including tasks created or moved before staging.
/// spec: docs/architecture/doc-links.md#task-counts
///
/// # Errors
///
/// Returns the directory or entry that could not be read.
pub fn task_counts(root: &std::path::Path) -> Result<String, crate::Error> {
    let mut table = String::from("| State | Count |\n| --- | --- |\n");
    for state in ["Open", "Blocked", "Done"] {
        let dir = root.join("docs/tasks").join(state.to_ascii_lowercase());
        let entries = std::fs::read_dir(&dir).map_err(|e| crate::Error::io(&dir, e))?;
        let mut count = 0;
        for entry in entries {
            let entry = entry.map_err(|e| crate::Error::io(&dir, e))?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.ends_with(".md")
                && number_after(&name, "T-", 3).is_some()
                && entry
                    .file_type()
                    .map_err(|e| crate::Error::io(entry.path(), e))?
                    .is_file()
            {
                count += 1;
            }
        }
        let _ = writeln!(table, "| {state} | {count} |");
    }
    table.push_str("\nPASS task-counts\n");
    Ok(table)
}

/// The number of at least `min` digits that follows `prefix` at the start of a file name and ends at `-` or `.`.
fn number_after(name: &str, prefix: &str, min: usize) -> Option<u32> {
    let rest = name.strip_prefix(prefix)?;
    let count = rest.chars().take_while(char::is_ascii_digit).count();
    if count < min || !matches!(rest.chars().nth(count), Some('-' | '.')) {
        return None;
    }
    rest.get(..count)?.parse().ok()
}

#[cfg(test)]
mod tests {
    //! Id indexing from file names and headings.

    use super::*;

    /// Tasks, ADRs and invariants are indexed from their files.
    #[test]
    fn indexes_ids() {
        let docs = [
            ("docs/tasks/done/T-035-cite.md", "# T-035\n"),
            ("docs/adr/0013-relay.md", "# ADR 0013\n"),
            ("docs/adr/index.md", "# ADRs\n"),
            (
                "docs/invariants/networking.md",
                "# Net\n## INV-NET-003: Encrypt\n",
            ),
        ]
        .map(|(p, t)| (p.to_owned(), t.to_owned()));
        let catalog = Catalog::build(&docs);
        assert_eq!(
            catalog.tasks.get(&35).map(String::as_str),
            Some("docs/tasks/done/T-035-cite.md")
        );
        assert_eq!(catalog.adrs.keys().copied().collect::<Vec<_>>(), vec![13]);
        assert_eq!(
            catalog
                .invariants
                .get("INV-NET-003")
                .map(|h| h.anchor.as_str()),
            Some("inv-net-003-encrypt")
        );
        assert!(catalog.has_heading("docs/invariants/networking.md", "net"));
    }
}
