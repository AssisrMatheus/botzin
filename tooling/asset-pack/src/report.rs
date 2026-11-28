//! The result of a run as text for agents: one summary line, then the tables.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use crate::outcome::{Entry, Outcome, RECONVERTED_NOTE};
use crate::paths::Kind;
use crate::plan::Asset;

/// Counts over a run.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Summary {
    /// Assets listed.
    pub total: usize,
    /// Assets per kind.
    pub kinds: BTreeMap<&'static str, usize>,
    /// Converted to a renderer format.
    pub converted: usize,
    /// Copied unchanged (already a renderer format).
    pub copied: usize,
    /// Carried inside another output.
    pub merged: usize,
    /// Loaded as the original by a named loader.
    pub direct: usize,
    /// Waiting on a task, by task.
    pub waiting: BTreeMap<String, usize>,
    /// Named by the original but absent from its install.
    pub absent: usize,
    /// Failed to produce or to check: the missing ones.
    pub missing: usize,
    /// `TSStatic` objects in the mission.
    pub statics: usize,
    /// `TSStatic` entries in the content pack fixture.
    pub fixture_statics: Option<usize>,
}

impl Summary {
    /// Tallies the entries.
    #[must_use]
    pub fn of(entries: &[Entry], statics: usize, fixture_statics: Option<usize>) -> Self {
        let mut summary = Self {
            total: entries.len(),
            statics,
            fixture_statics,
            ..Self::default()
        };
        for entry in entries {
            *summary.kinds.entry(entry.asset.kind.label()).or_default() += 1;
            match &entry.outcome {
                Outcome::Converted { .. } => summary.converted += 1,
                Outcome::Copied { .. } => summary.copied += 1,
                Outcome::Merged { .. } => summary.merged += 1,
                Outcome::Direct { .. } => summary.direct += 1,
                Outcome::Waiting { task } => *summary.waiting.entry(task.clone()).or_default() += 1,
                Outcome::Absent => summary.absent += 1,
                Outcome::Failed { .. } => summary.missing += 1,
            }
        }
        summary
    }

    /// Whether the run passes: nothing missing, and the mission's statics are the content pack's.
    #[must_use]
    pub fn passed(&self) -> bool {
        self.missing == 0 && self.fixture_statics == Some(self.statics)
    }

    /// The one-line verdict the tool ends with.
    #[must_use]
    pub fn line(&self) -> String {
        let kinds: Vec<String> = self
            .kinds
            .iter()
            .map(|(kind, n)| format!("{kind} {n}"))
            .collect();
        let waiting: Vec<String> = self
            .waiting
            .iter()
            .map(|(task, n)| format!("{n} for {task}"))
            .collect();
        let statics = match self.fixture_statics {
            Some(n) if n == self.statics => {
                format!("{} TSStatic objects match the content pack", self.statics)
            }
            Some(n) => format!(
                "{} TSStatic objects but the content pack has {n}",
                self.statics
            ),
            None => "content pack statics unreadable".to_owned(),
        };
        format!(
            "{} asset-pack: {} assets ({}): {} converted, {} copied, {} merged into glTF, {} read directly, {} waiting ({}), {} absent from the install, {} missing; {statics}",
            if self.passed() { "PASS" } else { "FAIL" },
            self.total,
            kinds.join(", "),
            self.converted,
            self.copied,
            self.merged,
            self.direct,
            self.waiting.values().sum::<usize>(),
            if waiting.is_empty() {
                "none".to_owned()
            } else {
                waiting.join(", ")
            },
            self.absent,
            self.missing,
        )
    }
}

/// The first citation of an asset, with the count of the others.
fn cite(asset: &Asset) -> String {
    let first = asset
        .cites
        .first()
        .map_or_default(crate::plan::Citation::render);
    match asset.cites.len() {
        0 | 1 => first,
        n => format!("{first} (+{} more)", n - 1),
    }
}

/// The status word and detail of an outcome.
fn describe(outcome: &Outcome) -> (&'static str, String) {
    match outcome {
        Outcome::Converted { output, detail } => ("converted", format!("`{output}`: {detail}")),
        Outcome::Copied { output, detail } => ("copied", format!("`{output}`: {detail}")),
        Outcome::Merged { output, detail } => ("merged", format!("in `{output}`: {detail}")),
        Outcome::Direct { loader, detail } => ("direct", format!("{loader}: {detail}")),
        Outcome::Waiting { task } => ("waiting", format!("on {task}")),
        Outcome::Absent => (
            "absent",
            "no such file in the install; the original cannot load it either".to_owned(),
        ),
        Outcome::Failed { why } => ("FAILED", why.clone()),
    }
}

/// Renders the full report; the last line is the verdict.
#[must_use]
pub fn render(entries: &[Entry], summary: &Summary) -> String {
    let mut text = String::from("# asset-pack: the MVP asset pack (T-060)\n\n");
    let mut roots: BTreeMap<&str, usize> = BTreeMap::new();
    for entry in entries {
        for root in &entry.asset.roots {
            *roots.entry(root.as_str()).or_default() += 1;
        }
    }
    let _ = writeln!(
        text,
        "roots: {}\n",
        roots
            .iter()
            .map(|(root, n)| format!("{root} ({n} assets)"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    let reconverted: Vec<(&str, &str)> = entries
        .iter()
        .filter(|entry| entry.asset.kind == Kind::Shape)
        .filter_map(|entry| match &entry.outcome {
            Outcome::Converted { output, detail } if detail.contains(RECONVERTED_NOTE) => Some((
                entry
                    .asset
                    .source
                    .as_deref()
                    .unwrap_or(&entry.asset.install_path),
                output.as_str(),
            )),
            _ => None,
        })
        .collect();
    if !reconverted.is_empty() {
        text.push_str("\n## Reconverted shapes (fingerprint changed)\n\n");
        for (source, output) in reconverted {
            let _ = writeln!(text, "- `{source}` -> `{output}`");
        }
    }
    let mut kind = None;
    for entry in entries {
        if kind != Some(entry.asset.kind) {
            kind = Some(entry.asset.kind);
            let _ = write!(
                text,
                "\n## {}\n\n| Asset | Status | Result | Needed by | Cited at |\n| --- | --- | --- | --- | --- |\n",
                plural(entry.asset.kind)
            );
        }
        let (status, detail) = describe(&entry.outcome);
        let _ = writeln!(
            text,
            "| `{}` | {status} | {detail} | {} | {} |",
            entry
                .asset
                .source
                .as_deref()
                .unwrap_or(&entry.asset.install_path),
            entry.asset.roots.join(", "),
            cite(&entry.asset).replace('|', "\\|"),
        );
    }
    let _ = write!(text, "\n{}\n", summary.line());
    text
}

/// The heading for a kind.
fn plural(kind: Kind) -> &'static str {
    match kind {
        Kind::Shape => "Shapes (glTF)",
        Kind::Animation => "Animations (merged into their shape's glTF)",
        Kind::Interior => "Interiors",
        Kind::Terrain => "Terrain",
        Kind::Image => "Images (WebP)",
        Kind::Sound => "Sounds (Ogg)",
        Kind::List => "Material lists",
        Kind::Movie => "Movies",
    }
}
