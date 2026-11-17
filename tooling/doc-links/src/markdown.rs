//! Reads what the link checks need from a markdown document: its headings and their anchors, its `Covers` section,
//! and the code paths it mentions.

use std::collections::HashMap;

use crate::paths::{path_start, path_token, resolve};

/// Top-level directories whose files count as code a document can mention or cover.
pub const CODE_ROOTS: [&str; 3] = ["apps/", "packages/", "tooling/"];

/// A markdown ATX heading (`## Title`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Heading {
    /// Number of `#`, 1 to 6.
    pub level: usize,
    /// Heading text as written.
    pub text: String,
    /// GitHub anchor, with `-1`, `-2` … appended to repeats.
    pub slug: String,
    /// 1-based line.
    pub line: usize,
}

/// One entry of a `Covers` section: code the document governs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoverEntry {
    /// 1-based line of the entry.
    pub line: usize,
    /// Repository-relative file, or directory ending in `/`.
    pub path: String,
}

/// A code path a document mentions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mention {
    /// 1-based line of the mention.
    pub line: usize,
    /// Repository-relative path, not yet checked to exist.
    pub path: String,
    /// Symbol written after the path as `path::Symbol`, if any.
    pub symbol: Option<String>,
    /// Anchor of the heading the mention sits under, if any.
    pub heading: Option<String>,
}

/// GitHub's anchor for a heading: lower case, spaces to `-`, punctuation other than `-` and `_` dropped, link
/// targets (`[text](target)`) dropped.
#[must_use]
pub fn github_slug(title: &str) -> String {
    let mut slug = String::with_capacity(title.len());
    let mut chars = title.chars().peekable();
    while let Some(c) = chars.next() {
        if c == ']' && chars.peek() == Some(&'(') {
            for skipped in chars.by_ref() {
                if skipped == ')' {
                    break;
                }
            }
        } else if c.is_alphanumeric() || c == '_' || c == '-' {
            slug.extend(c.to_lowercase());
        } else if c == ' ' {
            slug.push('-');
        }
    }
    slug
}

/// The level and text of an ATX heading line.
fn atx(line: &str) -> Option<(usize, &str)> {
    let level = line.chars().take_while(|c| *c == '#').count();
    if level == 0 || level > 6 {
        return None;
    }
    let rest = line.get(level..)?;
    if !(rest.is_empty() || rest.starts_with(' ')) {
        return None;
    }
    Some((level, rest.trim().trim_end_matches('#').trim_end()))
}

/// Lines of a document with fenced code blocks marked, so headings inside them are ignored.
fn lines_outside_fences(text: &str) -> impl Iterator<Item = (usize, &str, bool)> {
    let mut fenced = false;
    text.lines().enumerate().map(move |(index, line)| {
        let trimmed = line.trim_start();
        let fence = trimmed.starts_with("```") || trimmed.starts_with("~~~");
        if fence {
            fenced = !fenced;
        }
        (index + 1, line, fenced || fence)
    })
}

/// Every heading of a document outside code fences, with its unique anchor.
#[must_use]
pub fn headings(text: &str) -> Vec<Heading> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::new();
    for (line, content, fenced) in lines_outside_fences(text) {
        if fenced {
            continue;
        }
        let Some((level, title)) = atx(content) else {
            continue;
        };
        let base = github_slug(title);
        let repeats = seen.entry(base.clone()).or_insert(0);
        let slug = if *repeats == 0 {
            base
        } else {
            format!("{base}-{repeats}")
        };
        *repeats += 1;
        out.push(Heading {
            level,
            text: title.to_owned(),
            slug,
            line,
        });
    }
    out
}

/// The first `` `code span` `` of a line.
fn first_code_span(text: &str) -> Option<&str> {
    let (_, after) = text.split_once('`')?;
    after.split_once('`').map(|(inside, _)| inside)
}

/// The entries of the document's `Covers` section; `None` when it has none.
///
/// The section is a heading named `Covers` (any level) followed by list items whose first code span is a
/// repository-relative path; it ends at the next heading of the same or a higher level.
#[must_use]
pub fn covers(text: &str) -> Option<Vec<CoverEntry>> {
    let mut level = None;
    let mut entries = Vec::new();
    for (line, content, fenced) in lines_outside_fences(text) {
        if fenced {
            continue;
        }
        if let Some((heading_level, title)) = atx(content) {
            match level {
                Some(open) if heading_level <= open => break,
                None if title.eq_ignore_ascii_case("covers") => level = Some(heading_level),
                Some(_) | None => {}
            }
            continue;
        }
        if level.is_none() {
            continue;
        }
        let item = content.trim_start();
        let Some(item) = item.strip_prefix("- ").or_else(|| item.strip_prefix("* ")) else {
            continue;
        };
        if let Some(path) = first_code_span(item) {
            entries.push(CoverEntry {
                line,
                path: path.to_owned(),
            });
        }
    }
    level.map(|_| entries)
}

/// The symbol written right after a path as `::Symbol`.
fn symbol_after(text: &str) -> Option<String> {
    let name: String = text
        .strip_prefix("::")?
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
        .collect();
    (!name.is_empty()).then_some(name)
}

/// Every mention of a file under a [`CODE_ROOTS`] directory in the document at `doc`, with the heading above it.
#[must_use]
pub fn code_mentions(doc: &str, text: &str) -> Vec<Mention> {
    let heads = headings(text);
    let mut out = Vec::new();
    for (index, line) in text.lines().enumerate() {
        let number = index + 1;
        let heading = heads
            .iter()
            .take_while(|h| h.line <= number)
            .last()
            .map(|h| h.slug.clone());
        for root in CODE_ROOTS {
            for (at, _) in line.match_indices(root) {
                let Some(start) = path_start(line, at) else {
                    continue;
                };
                let Some(rest) = line.get(at..) else {
                    continue;
                };
                let token = path_token(rest).trim_end_matches('.');
                let is_file = token
                    .rsplit_once('/')
                    .is_some_and(|(_, name)| name.contains('.'));
                if !is_file {
                    continue;
                }
                let prefix = line.get(start..at).unwrap_or_default();
                out.push(Mention {
                    line: number,
                    path: resolve(doc, prefix, token),
                    symbol: rest.get(token.len()..).and_then(symbol_after),
                    heading: heading.clone(),
                });
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    //! Anchors, Covers sections and code mentions.

    use super::*;

    /// GitHub drops punctuation and link targets and numbers repeated anchors.
    #[test]
    fn slugs_match_github() {
        assert_eq!(
            github_slug("End-to-end encryption (INV-NET-003)"),
            "end-to-end-encryption-inv-net-003"
        );
        assert_eq!(
            github_slug("Deviations from the template (`architecture/workspaces.md`)"),
            "deviations-from-the-template-architectureworkspacesmd"
        );
        assert_eq!(
            github_slug("See [the spec](../a.md) now"),
            "see-the-spec-now"
        );
        let text = "# A\n## B\n```\n# not a heading\n```\n## B\n";
        let slugs: Vec<_> = headings(text).into_iter().map(|h| h.slug).collect();
        assert_eq!(slugs, vec!["a", "b", "b-1"]);
    }

    /// The Covers section lists code spans until the next heading of its level.
    #[test]
    fn reads_the_covers_section() {
        let text = "# Spec\n## Covers\n\n- `apps/x/src/` the shell\n- `packages/a/b.ts`\n### Note\n- `tooling/c.rs`\n## Other\n- `apps/y.ts`\n";
        let paths: Vec<_> = covers(text).unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(
            paths,
            vec!["apps/x/src/", "packages/a/b.ts", "tooling/c.rs"]
        );
        assert_eq!(covers("# Spec\n- `apps/y.ts`\n"), None);
        assert_eq!(covers("## Covers\n"), Some(Vec::new()));
    }

    /// Mentions keep their symbol and heading; directories and relative links resolve or drop out.
    #[test]
    fn finds_code_mentions() {
        let text = "# A\n## Setup\n`packages/sim/src/ffi.rs::Setup` and `packages/sim/src/` and [x](../../apps/a.ts).\n";
        let found = code_mentions("docs/specs/x.md", text);
        let summary: Vec<_> = found
            .iter()
            .map(|m| (m.path.as_str(), m.symbol.as_deref(), m.heading.as_deref()))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("apps/a.ts", None, Some("setup")),
                ("packages/sim/src/ffi.rs", Some("Setup"), Some("setup")),
            ]
        );
    }
}
