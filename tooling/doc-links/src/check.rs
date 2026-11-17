//! Resolves citations against the [`Catalog`], validates `Covers` sections, and finds specs a change left behind.

use std::collections::BTreeSet;
use std::fmt;

use crate::catalog::Catalog;
use crate::markdown::CODE_ROOTS;
use crate::scan::Target;

/// Trailer that lets a commit change covered code without its spec: `Spec-unchanged: <why the spec still holds>`.
pub const WAIVER: &str = "Spec-unchanged:";

/// What is wrong with one link.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Problem {
    /// The cited markdown file does not exist.
    MissingDoc,
    /// A task cited by its file path, which changes when the task moves between `open/`, `blocked/` and `done/`.
    TaskPath,
    /// The cited document exists but has no heading with that anchor.
    MissingHeading,
    /// No task file has this number.
    UnknownTask,
    /// No invariant heading has this id.
    UnknownInvariant,
    /// No ADR file has this number.
    UnknownAdr,
    /// A `Covers` entry names a path that does not exist.
    MissingCoverPath,
    /// A `Covers` entry names a directory without the trailing `/`.
    DirectoryWithoutSlash,
    /// A `Covers` entry is outside `apps/`, `packages/` and `tooling/`.
    NotCode,
    /// The `Covers` section lists nothing.
    EmptyCovers,
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::MissingDoc => "no such doc",
            Self::TaskPath => "cite a task as T-NNN, not by its path (task files move)",
            Self::MissingHeading => "no heading with this anchor",
            Self::UnknownTask => "no task file with this number",
            Self::UnknownInvariant => "no invariant with this id",
            Self::UnknownAdr => "no ADR with this number",
            Self::MissingCoverPath => "covered path does not exist",
            Self::DirectoryWithoutSlash => "covered directory must end with /",
            Self::NotCode => "covered path must be under apps/, packages/ or tooling/",
            Self::EmptyCovers => "Covers section lists no path",
        })
    }
}

/// One broken link.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Finding {
    /// File that holds the link (the source file, or the doc for a `Covers` entry).
    pub file: String,
    /// 1-based line of the link.
    pub line: usize,
    /// The link as the tool reads it.
    pub cited: String,
    /// What is wrong.
    pub problem: Problem,
    /// File the link points at, when it names one (the cited doc, or the covered path).
    pub points_at: Option<String>,
}

/// Where a resolved citation lands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Landing {
    /// Repository-relative path of the document.
    pub doc: String,
    /// Anchor of the heading, when the citation names one.
    pub anchor: Option<String>,
}

/// A landing on a whole document.
fn page(doc: &str) -> Landing {
    Landing {
        doc: doc.to_owned(),
        anchor: None,
    }
}

/// Resolves a citation to the document (and heading) it names.
///
/// # Errors
///
/// The [`Problem`] when the document, heading or id does not exist.
pub fn resolve(catalog: &Catalog, target: &Target) -> Result<Landing, Problem> {
    match target {
        Target::Doc { path, anchor } => {
            if path.starts_with("docs/tasks/") && path.contains("/T-") {
                return Err(Problem::TaskPath);
            }
            if !catalog.docs.contains_key(path) {
                return Err(Problem::MissingDoc);
            }
            if let Some(anchor) = anchor
                && !catalog.has_heading(path, anchor)
            {
                return Err(Problem::MissingHeading);
            }
            Ok(Landing {
                doc: path.clone(),
                anchor: anchor.clone(),
            })
        }
        Target::Task(n) => catalog
            .tasks
            .get(n)
            .map_or(Err(Problem::UnknownTask), |doc| Ok(page(doc))),
        Target::Adr(n) => catalog
            .adrs
            .get(n)
            .map_or(Err(Problem::UnknownAdr), |doc| Ok(page(doc))),
        Target::Invariant(id) => {
            catalog
                .invariants
                .get(id)
                .map_or(Err(Problem::UnknownInvariant), |home| {
                    Ok(Landing {
                        doc: home.doc.clone(),
                        anchor: Some(home.anchor.clone()),
                    })
                })
        }
    }
}

/// What exists at a repository path.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PathKind {
    /// A file.
    File,
    /// A directory.
    Directory,
    /// Nothing.
    Missing,
}

/// The problem with one `Covers` entry, if any.
fn cover_problem(path: &str, kind_of: &impl Fn(&str) -> PathKind) -> Option<Problem> {
    let is_code = CODE_ROOTS.iter().any(|root| path.starts_with(root));
    if !is_code {
        return Some(Problem::NotCode);
    }
    match (kind_of(path.trim_end_matches('/')), path.ends_with('/')) {
        (PathKind::Missing, _) | (PathKind::File, true) => Some(Problem::MissingCoverPath),
        (PathKind::Directory, false) => Some(Problem::DirectoryWithoutSlash),
        _ => None,
    }
}

/// Checks every `Covers` section: each entry is existing code, directories end in `/`, no section is empty.
#[must_use]
pub fn check_covers(catalog: &Catalog, kind_of: impl Fn(&str) -> PathKind) -> Vec<Finding> {
    let mut out = Vec::new();
    for (doc, info) in &catalog.docs {
        let Some(entries) = &info.covers else {
            continue;
        };
        if entries.is_empty() {
            let line = info
                .headings
                .iter()
                .find(|h| h.text.eq_ignore_ascii_case("covers"))
                .map_or(1, |h| h.line);
            out.push(Finding {
                file: doc.clone(),
                line,
                cited: "## Covers".to_owned(),
                problem: Problem::EmptyCovers,
                points_at: None,
            });
        }
        for entry in entries {
            if let Some(problem) = cover_problem(&entry.path, &kind_of) {
                out.push(Finding {
                    file: doc.clone(),
                    line: entry.line,
                    cited: entry.path.clone(),
                    problem,
                    points_at: Some(entry.path.clone()),
                });
            }
        }
    }
    out
}

/// True when a `Covers` entry (a file, or a directory ending in `/`) covers `path`.
#[must_use]
pub fn covered_by(entry: &str, path: &str) -> bool {
    if entry.ends_with('/') {
        path.starts_with(entry)
    } else {
        path == entry
    }
}

/// A spec whose covered code changed while the spec did not.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Drift {
    /// The spec.
    pub doc: String,
    /// The covered paths that changed.
    pub changed: Vec<String>,
}

/// Specs with a `Covers` entry matching a path in `touched` that are not themselves in `touched`.
#[must_use]
pub fn drift(catalog: &Catalog, touched: &BTreeSet<String>) -> Vec<Drift> {
    let mut out = Vec::new();
    for (doc, info) in &catalog.docs {
        let Some(entries) = &info.covers else {
            continue;
        };
        if touched.contains(doc) {
            continue;
        }
        let changed: Vec<String> = touched
            .iter()
            .filter(|path| entries.iter().any(|e| covered_by(&e.path, path)))
            .cloned()
            .collect();
        if !changed.is_empty() {
            out.push(Drift {
                doc: doc.clone(),
                changed,
            });
        }
    }
    out
}

/// The reason given by a `Spec-unchanged:` trailer in a commit message, ignoring `#` comment lines.
#[must_use]
pub fn waiver(message: &str) -> Option<&str> {
    message
        .lines()
        .filter(|line| !line.starts_with('#'))
        .find_map(|line| line.trim().strip_prefix(WAIVER))
        .map(str::trim)
        .filter(|reason| !reason.is_empty())
}

#[cfg(test)]
mod tests {
    //! Resolution, `Covers` validation, drift and the waiver trailer.

    use super::*;

    /// A small catalog: one spec with a heading and a Covers section, one task.
    fn catalog() -> Catalog {
        let docs = [
            (
                "docs/specs/shell.md",
                "# Shell\n## HUD scale\n## Covers\n- `apps/game/src/shell/`\n- `apps/game/src/a.ts`\n",
            ),
            ("docs/tasks/open/T-057-shell.md", "# T-057\n"),
        ]
        .map(|(p, t)| (p.to_owned(), t.to_owned()));
        Catalog::build(&docs)
    }

    /// Citations resolve to their doc and heading, or name what is missing.
    #[test]
    fn resolves_citations() {
        let catalog = catalog();
        let doc = |anchor: Option<&str>| Target::Doc {
            path: "docs/specs/shell.md".to_owned(),
            anchor: anchor.map(str::to_owned),
        };
        assert_eq!(
            resolve(&catalog, &doc(Some("hud-scale")))
                .unwrap()
                .anchor
                .as_deref(),
            Some("hud-scale")
        );
        assert_eq!(
            resolve(&catalog, &doc(Some("nope"))),
            Err(Problem::MissingHeading)
        );
        assert_eq!(
            resolve(&catalog, &Target::Task(57)).unwrap().doc,
            "docs/tasks/open/T-057-shell.md"
        );
        assert_eq!(
            resolve(&catalog, &Target::Task(58)),
            Err(Problem::UnknownTask)
        );
        assert_eq!(resolve(&catalog, &Target::Adr(1)), Err(Problem::UnknownAdr));
        let task_path = Target::Doc {
            path: "docs/tasks/open/T-057-shell.md".to_owned(),
            anchor: None,
        };
        assert_eq!(resolve(&catalog, &task_path), Err(Problem::TaskPath));
    }

    /// Covers entries must exist with the right shape.
    #[test]
    fn validates_covers() {
        let catalog = catalog();
        let found = check_covers(&catalog, |path| match path {
            "apps/game/src/shell" => PathKind::Directory,
            _ => PathKind::Missing,
        });
        assert_eq!(found.len(), 1);
        assert_eq!(
            found.first().map(|f| f.problem.clone()),
            Some(Problem::MissingCoverPath)
        );
    }

    /// Changing covered code without the spec drifts; changing both does not.
    #[test]
    fn finds_drift() {
        let catalog = catalog();
        let touched: BTreeSet<String> = ["apps/game/src/shell/Game.tsx", "apps/game/src/b.ts"]
            .map(str::to_owned)
            .into();
        let found = drift(&catalog, &touched);
        assert_eq!(
            found.first().map(|d| d.changed.clone()),
            Some(vec!["apps/game/src/shell/Game.tsx".to_owned()])
        );
        let mut with_spec = touched;
        let _ = with_spec.insert("docs/specs/shell.md".to_owned());
        assert_eq!(drift(&catalog, &with_spec), Vec::new());
    }

    /// The trailer needs a reason and is not read from comment lines.
    #[test]
    fn reads_the_waiver() {
        assert_eq!(
            waiver("fix: x\n\nSpec-unchanged: rename only\n"),
            Some("rename only")
        );
        assert_eq!(waiver("fix: x\n\nSpec-unchanged:\n"), None);
        assert_eq!(waiver("fix: x\n# Spec-unchanged: no\n"), None);
    }
}
