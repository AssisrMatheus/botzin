//! Reads the repository: the tracked and untracked files under `apps/`, `packages/`, `tooling/` and `docs/`, and
//! the staged changes of a commit, through `git`.

use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::Error;
use crate::catalog::Catalog;
use crate::check::{Drift, Finding, PathKind, check_covers, covered_by, drift, resolve, waiver};
use crate::graph::{Link, Place};
use crate::markdown::{CODE_ROOTS, github_slug};
use crate::scan::{Citation, Role, Target, scan_source};

/// Extensions of the source files scanned for citations.
const CODE_EXTENSIONS: [&str; 10] = [
    "rs", "ts", "tsx", "mts", "cts", "js", "mjs", "cjs", "astro", "wgsl",
];

/// Runs `git <args>` in `root` and returns its stdout.
fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>, Error> {
    let command = format!("git {}", args.join(" "));
    let out = Command::new("git")
        .args(args)
        .current_dir(root)
        .output()
        .map_err(|e| Error::Git {
            command: command.clone(),
            detail: e.to_string(),
        })?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(Error::Git {
            command,
            detail: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
        })
    }
}

/// The repository root of the current directory (`git rev-parse --show-toplevel`).
///
/// # Errors
///
/// Fails when git is missing or the directory is not in a repository.
pub fn repo_root() -> Result<PathBuf, Error> {
    let cwd = std::env::current_dir().map_err(|e| Error::io(".", e))?;
    let out = git(&cwd, &["rev-parse", "--show-toplevel"])?;
    Ok(PathBuf::from(String::from_utf8_lossy(&out).trim()))
}

/// Splits NUL-separated `git -z` output into strings.
fn nul_separated(bytes: &[u8]) -> Vec<String> {
    bytes
        .split(|b| *b == 0)
        .filter(|part| !part.is_empty())
        .map(|part| String::from_utf8_lossy(part).into_owned())
        .collect()
}

/// Every path a staged change touches (both sides of a rename), from `git diff --cached --name-status -z`.
///
/// # Errors
///
/// Fails when git fails.
pub fn staged_paths(root: &Path) -> Result<BTreeSet<String>, Error> {
    let out = git(root, &["diff", "--cached", "--name-status", "-z", "-M"])?;
    Ok(parse_name_status(&nul_separated(&out)))
}

/// Paths of `--name-status -z` records: a status, then one path, or two for a rename (`R…`) or copy (`C…`).
fn parse_name_status(tokens: &[String]) -> BTreeSet<String> {
    let mut paths = BTreeSet::new();
    let mut tokens = tokens.iter();
    while let Some(status) = tokens.next() {
        let count = if status.starts_with('R') || status.starts_with('C') {
            2
        } else {
            1
        };
        for path in tokens.by_ref().take(count) {
            let _ = paths.insert(path.clone());
        }
    }
    paths
}

/// True while a merge is being committed (`MERGE_HEAD` exists).
///
/// # Errors
///
/// Fails when git cannot run.
pub fn merging(root: &Path) -> Result<bool, Error> {
    let out = Command::new("git")
        .args(["rev-parse", "-q", "--verify", "MERGE_HEAD"])
        .current_dir(root)
        .output()
        .map_err(|e| Error::Git {
            command: "git rev-parse -q --verify MERGE_HEAD".to_owned(),
            detail: e.to_string(),
        })?;
    Ok(out.status.success())
}

/// The citations of one source file.
#[derive(Clone, Debug)]
pub struct SourceFile {
    /// Repository-relative path.
    pub path: String,
    /// Its citations, in line order.
    pub citations: Vec<Citation>,
}

/// Everything the checks read: the docs catalog and the citations of every code and test file.
#[derive(Debug)]
pub struct Snapshot {
    /// Repository root.
    pub root: PathBuf,
    /// Docs, ids, headings, `Covers` sections, mentions.
    pub catalog: Catalog,
    /// Every scanned code and test file, repository-relative.
    pub code_files: Vec<String>,
    /// Files with at least one citation.
    pub sources: Vec<SourceFile>,
}

/// The result of the commit gate.
#[derive(Clone, Debug, Default)]
pub struct CommitReport {
    /// Broken links in staged files, or pointing at staged docs.
    pub broken: Vec<Finding>,
    /// Specs whose covered code is staged while they are not.
    pub drift: Vec<Drift>,
    /// The `Spec-unchanged:` reason, when the message gives one.
    pub waived: Option<String>,
    /// True when the commit is a merge, whose drift is not checked.
    pub merge: bool,
}

impl CommitReport {
    /// True when the commit may proceed.
    #[must_use]
    pub fn passes(&self) -> bool {
        self.broken.is_empty() && (self.drift.is_empty() || self.waived.is_some() || self.merge)
    }
}

impl Snapshot {
    /// Reads the working tree under `root`: tracked and untracked, non-ignored files.
    ///
    /// # Errors
    ///
    /// Fails when git fails or a listed file cannot be read for a reason other than being deleted.
    pub fn load(root: &Path) -> Result<Self, Error> {
        let args = [
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            "apps",
            "packages",
            "tooling",
            "docs",
        ];
        let listed: BTreeSet<String> = nul_separated(&git(root, &args)?).into_iter().collect();
        let mut docs = Vec::new();
        let mut code_files = Vec::new();
        let mut sources = Vec::new();
        for path in listed {
            let extension = path.rsplit_once('.').map_or("", |(_, ext)| ext);
            let is_doc = path.starts_with("docs/") && extension == "md";
            let is_code = CODE_EXTENSIONS.contains(&extension);
            if !is_doc && !is_code {
                continue;
            }
            let Some(text) = read_text(&root.join(&path))? else {
                continue;
            };
            if is_doc {
                docs.push((path, text));
            } else {
                let citations = scan_source(&path, &text);
                if !citations.is_empty() {
                    sources.push(SourceFile {
                        path: path.clone(),
                        citations,
                    });
                }
                code_files.push(path);
            }
        }
        Ok(Self {
            root: root.to_path_buf(),
            catalog: Catalog::build(&docs),
            code_files,
            sources,
        })
    }

    /// What exists at a repository-relative path.
    #[must_use]
    pub fn kind_of(&self, path: &str) -> PathKind {
        match fs::metadata(self.root.join(path)) {
            Ok(meta) if meta.is_dir() => PathKind::Directory,
            Ok(_) => PathKind::File,
            Err(_) => PathKind::Missing,
        }
    }

    /// Every citation with its file, in file and line order.
    pub fn citations(&self) -> impl Iterator<Item = (&str, &Citation)> {
        self.sources
            .iter()
            .flat_map(|s| s.citations.iter().map(move |c| (s.path.as_str(), c)))
    }

    /// Every broken citation and `Covers` entry, sorted by file and line.
    #[must_use]
    pub fn findings(&self) -> Vec<Finding> {
        let mut out = check_covers(&self.catalog, |path| self.kind_of(path));
        for (file, citation) in self.citations() {
            if let Err(problem) = resolve(&self.catalog, &citation.target) {
                let points_at = match &citation.target {
                    Target::Doc { path, .. } => Some(path.clone()),
                    _ => None,
                };
                out.push(Finding {
                    file: file.to_owned(),
                    line: citation.line,
                    cited: citation.target.to_string(),
                    problem,
                    points_at,
                });
            }
        }
        out.sort();
        out
    }

    /// The commit gate: broken links the staged change owns, and specs it left behind.
    #[must_use]
    pub fn commit_report(
        &self,
        touched: &BTreeSet<String>,
        message: &str,
        merge: bool,
    ) -> CommitReport {
        let broken = self
            .findings()
            .into_iter()
            .filter(|f| {
                touched.contains(&f.file)
                    || f.points_at.as_ref().is_some_and(|p| touched.contains(p))
            })
            .collect();
        CommitReport {
            broken,
            drift: drift(&self.catalog, touched),
            waived: waiver(message).map(str::to_owned),
            merge,
        }
    }

    /// Every resolvable link, for the code graph.
    #[must_use]
    pub fn links(&self) -> Vec<Link> {
        let mut out = Vec::new();
        for (file, citation) in self.citations() {
            let Ok(landing) = resolve(&self.catalog, &citation.target) else {
                continue;
            };
            out.push(Link {
                from: citation.item_line.map_or_else(
                    || Place::File(file.to_owned()),
                    |line| Place::ItemAt(file.to_owned(), line),
                ),
                to: landing.anchor.map_or_else(
                    || Place::File(landing.doc.clone()),
                    |anchor| Place::Heading(landing.doc.clone(), anchor),
                ),
                relation: if citation.role == Role::Code {
                    "cites"
                } else {
                    "validates"
                },
                source_file: file.to_owned(),
                line: citation.line,
                context: citation.target.to_string(),
            });
        }
        self.doc_links(&mut out);
        out
    }

    /// Appends the `covers` and `references` links the docs state.
    fn doc_links(&self, out: &mut Vec<Link>) {
        let existing: HashSet<&str> = self.code_files.iter().map(String::as_str).collect();
        for (doc, info) in &self.catalog.docs {
            for entry in info.covers.iter().flatten() {
                for file in self
                    .code_files
                    .iter()
                    .filter(|f| covered_by(&entry.path, f))
                {
                    out.push(Link {
                        from: Place::Heading(doc.clone(), github_slug("Covers")),
                        to: Place::File(file.clone()),
                        relation: "covers",
                        source_file: doc.clone(),
                        line: entry.line,
                        context: entry.path.clone(),
                    });
                }
            }
            for mention in &info.mentions {
                let known = existing.contains(mention.path.as_str())
                    || (CODE_ROOTS.iter().any(|r| mention.path.starts_with(r))
                        && self.kind_of(&mention.path) == PathKind::File);
                if !known {
                    continue;
                }
                out.push(Link {
                    from: mention.heading.clone().map_or_else(
                        || Place::File(doc.clone()),
                        |anchor| Place::Heading(doc.clone(), anchor),
                    ),
                    to: mention.symbol.clone().map_or_else(
                        || Place::File(mention.path.clone()),
                        |name| Place::ItemNamed(mention.path.clone(), name),
                    ),
                    relation: "references",
                    source_file: doc.clone(),
                    line: mention.line,
                    context: mention.symbol.as_ref().map_or_else(
                        || mention.path.clone(),
                        |name| format!("{}::{name}", mention.path),
                    ),
                });
            }
        }
    }
}

/// Reads a UTF-8 text file; `None` when it was deleted from the working tree or is not UTF-8.
fn read_text(path: &Path) -> Result<Option<String>, Error> {
    match fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8(bytes).ok()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(Error::io(path, e)),
    }
}

#[cfg(test)]
mod tests {
    //! Parsing git's name-status records.

    use super::*;

    /// Renames contribute both paths; other statuses one.
    #[test]
    fn parses_name_status() {
        let tokens = [
            "M",
            "a.ts",
            "R100",
            "docs/old.md",
            "docs/new.md",
            "D",
            "b.rs",
        ]
        .map(str::to_owned);
        let paths: Vec<_> = parse_name_status(&tokens).into_iter().collect();
        assert_eq!(paths, vec!["a.ts", "b.rs", "docs/new.md", "docs/old.md"]);
    }
}
