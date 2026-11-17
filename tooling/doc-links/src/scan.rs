//! Finds the citations a source or test file makes: `docs/<path>.md#<heading>` paths, `T-NNN` tasks,
//! `INV-<DOMAIN>-NNN` invariants and `ADR NNNN` decisions (`docs/architecture/doc-links.md`), and whether each sits
//! in code, a unit test or an end-to-end test.

use std::fmt;
use std::path::Path;

use crate::paths::{path_start, path_token, resolve};

/// How far below a comment citation the item it documents may start (comment, attribute and decorator lines).
const LOOKAHEAD: usize = 40;

/// What a citation points at.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Target {
    /// A markdown file under `docs/`.
    Doc {
        /// Repository-relative path of the markdown file.
        path: String,
        /// Heading anchor (GitHub slug) after `#`, if any.
        anchor: Option<String>,
    },
    /// A task, by number: `T-035` is 35.
    Task(u32),
    /// An invariant id, such as `INV-NET-003`.
    Invariant(String),
    /// An architecture decision record, by number: `ADR 0013` is 13.
    Adr(u32),
}

impl Target {
    /// Short name of the kind of target, for counts and tables.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Doc { .. } => "doc",
            Self::Task(_) => "task",
            Self::Invariant(_) => "invariant",
            Self::Adr(_) => "adr",
        }
    }

    /// Parses a citation written on its own (`docs/<path>.md#<heading>`, `T-035`, `INV-NET-003`, `ADR 0013`).
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        if text.starts_with("docs/") {
            let (path, anchor) = text
                .split_once('#')
                .map_or((text, None), |(p, a)| (p, Some(a)));
            return Some(Self::Doc {
                path: path.to_owned(),
                anchor: anchor.filter(|a| !a.is_empty()).map(str::to_owned),
            });
        }
        let mut found = Vec::new();
        ids(text, &mut found);
        found.into_iter().next()
    }
}

impl fmt::Display for Target {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Doc {
                path,
                anchor: Some(anchor),
            } => write!(f, "{path}#{anchor}"),
            Self::Doc { path, anchor: None } => f.write_str(path),
            Self::Task(n) => write!(f, "T-{n:03}"),
            Self::Invariant(id) => f.write_str(id),
            Self::Adr(n) => write!(f, "ADR {n:04}"),
        }
    }
}

/// Where a citation sits: shipped or tool code, a unit test, or an end-to-end test.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Role {
    /// Code that implements what it cites.
    Code,
    /// A unit test (`*.test.ts`, `*.spec.ts`, `tests/`, `*_test.rs`, a Rust `#[cfg(test)]` module) that checks it.
    UnitTest,
    /// An end-to-end harness or check under an `e2e/` directory that checks it.
    E2eTest,
}

impl Role {
    /// The role of a whole file, from its path.
    #[must_use]
    pub fn of_file(file: &str) -> Self {
        let name = file.rsplit_once('/').map_or(file, |(_, name)| name);
        if file.contains("/e2e/") {
            Self::E2eTest
        } else if name.contains(".test.")
            || name.contains(".spec.")
            || name.ends_with("_test.rs")
            || name.ends_with("_tests.rs")
            || file.contains("/tests/")
        {
            Self::UnitTest
        } else {
            Self::Code
        }
    }

    /// Short name for tables.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Code => "code",
            Self::UnitTest => "unit test",
            Self::E2eTest => "e2e test",
        }
    }
}

/// One citation found in a source file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Citation {
    /// 1-based line of the citation.
    pub line: usize,
    /// What it points at.
    pub target: Target,
    /// 1-based line of the item a comment citation documents: the first line after the comment block that is not a
    /// comment, attribute or decorator. `None` for a citation on a code line, in module docs (`//!`), or in a
    /// comment followed by a blank line.
    pub item_line: Option<usize>,
    /// Code, unit test or end-to-end test.
    pub role: Role,
}

/// Finds every citation in `text`, the content of the repository-relative source file `file`.
///
/// Inside a Rust `#[cfg(test)] mod … { … }` block the citations are unit-test citations, and doc paths count only
/// on comment lines: test fixtures write made-up doc paths in strings.
#[must_use]
pub fn scan_source(file: &str, text: &str) -> Vec<Citation> {
    let lines: Vec<&str> = text.lines().collect();
    let mut out = Vec::new();
    let mut targets = Vec::new();
    let mut tests = TestBlock::default();
    let file_role = Role::of_file(file);
    let rust = Path::new(file)
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("rs"));
    for (index, line) in lines.iter().enumerate() {
        targets.clear();
        let in_tests = rust && tests.step(&lines, index);
        if !in_tests || is_comment(line.trim_start()) {
            doc_paths(file, line, &mut targets);
        }
        ids(line, &mut targets);
        if targets.is_empty() {
            continue;
        }
        targets.sort();
        targets.dedup();
        let item_line = item_after(&lines, index);
        let role = if in_tests && file_role == Role::Code {
            Role::UnitTest
        } else {
            file_role
        };
        out.extend(targets.drain(..).map(|target| Citation {
            line: index + 1,
            target,
            item_line,
            role,
        }));
    }
    out
}

/// Tracks whether a line of a Rust file sits inside a `#[cfg(test)] mod … { … }` block.
#[derive(Debug, Default)]
struct TestBlock {
    /// Inside the block.
    active: bool,
    /// Open braces since the block started.
    depth: usize,
    /// The module's own `{` has been seen.
    opened: bool,
}

impl TestBlock {
    /// Advances over line `index`; true when that line belongs to a test module.
    fn step(&mut self, lines: &[&str], index: usize) -> bool {
        let line = lines.get(index).map_or("", |l| l.trim());
        if !self.active {
            if line != "#[cfg(test)]" {
                return false;
            }
            let module = lines
                .iter()
                .skip(index + 1)
                .map(|l| l.trim())
                .find(|l| !l.starts_with("#["))
                .is_some_and(|l| l.contains("mod ") && l.ends_with('{'));
            if module {
                *self = Self {
                    active: true,
                    depth: 0,
                    opened: false,
                };
            }
            return module;
        }
        for c in line.chars() {
            match c {
                '{' => {
                    self.depth += 1;
                    self.opened = true;
                }
                '}' => self.depth = self.depth.saturating_sub(1),
                _ => {}
            }
        }
        if self.opened && self.depth == 0 {
            self.active = false;
        }
        true
    }
}

/// True when a trimmed line is a comment line in Rust, TypeScript, JavaScript or WGSL.
fn is_comment(trimmed: &str) -> bool {
    trimmed.starts_with("//") || trimmed.starts_with("/*") || trimmed.starts_with('*')
}

/// Line (1-based) of the item the comment at `index` documents, if the citation sits in such a comment.
fn item_after(lines: &[&str], index: usize) -> Option<usize> {
    let here = lines.get(index)?.trim_start();
    if !is_comment(here) || here.starts_with("//!") || here.starts_with("/*!") {
        return None;
    }
    for (offset, line) in lines.iter().enumerate().skip(index + 1).take(LOOKAHEAD) {
        let trimmed = line.trim_start();
        if trimmed.is_empty() {
            return None;
        }
        if is_comment(trimmed) || trimmed.starts_with("#[") || trimmed.starts_with('@') {
            continue;
        }
        return Some(offset + 1);
    }
    None
}

/// End (exclusive) of the last `.md` in `token` that ends a file name, not a longer extension.
fn markdown_end(token: &str) -> Option<usize> {
    token
        .match_indices(".md")
        .map(|(at, _)| at + 3)
        .filter(|&end| {
            !token
                .get(end..)
                .and_then(|rest| rest.chars().next())
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
        })
        .last()
}

/// Appends the `docs/…md` citations of one line.
fn doc_paths(file: &str, line: &str, out: &mut Vec<Target>) {
    for (at, _) in line.match_indices("docs/") {
        let Some(start) = path_start(line, at) else {
            continue;
        };
        let Some(rest) = line.get(at..) else {
            continue;
        };
        let Some(end) = markdown_end(path_token(rest)) else {
            continue;
        };
        let Some(relative) = rest.get(..end) else {
            continue;
        };
        let anchor = rest
            .get(end..)
            .and_then(|after| after.strip_prefix('#'))
            .map(|after| {
                after
                    .chars()
                    .take_while(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
                    .collect::<String>()
            })
            .filter(|anchor| !anchor.is_empty());
        let prefix = line.get(start..at).unwrap_or_default();
        out.push(Target::Doc {
            path: resolve(file, prefix, relative),
            anchor,
        });
    }
}

/// The number written by `min..=max` leading ASCII digits of `text`, when no further digit follows.
fn leading_number(text: &str, min: usize, max: usize) -> Option<(u32, usize)> {
    let count = text.chars().take_while(char::is_ascii_digit).count();
    if count < min || count > max {
        return None;
    }
    let digits = text.get(..count)?;
    digits.parse().ok().map(|n| (n, count))
}

/// Appends the task, invariant and ADR ids of one line.
fn ids(line: &str, out: &mut Vec<Target>) {
    let bytes = line.as_bytes();
    for (at, c) in line.char_indices() {
        if !matches!(c, 'T' | 'I' | 'A') {
            continue;
        }
        let glued = at
            .checked_sub(1)
            .and_then(|before| bytes.get(before))
            .is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'));
        if glued {
            continue;
        }
        let Some(rest) = line.get(at..) else {
            continue;
        };
        if let Some(number) = rest.strip_prefix("T-") {
            if let Some((n, _)) = leading_number(number, 3, 4) {
                out.push(Target::Task(n));
            }
        } else if let Some(id) = rest.strip_prefix("INV-").and_then(invariant_tail) {
            out.push(Target::Invariant(format!("INV-{id}")));
        } else if let Some(number) = rest
            .strip_prefix("ADR ")
            .or_else(|| rest.strip_prefix("ADR-"))
            && let Some((n, _)) = leading_number(number, 4, 4)
        {
            out.push(Target::Adr(n));
        }
    }
}

/// `<DOMAIN>-NNN` at the start of `text` (after `INV-`), as written.
fn invariant_tail(text: &str) -> Option<&str> {
    let domain = text.chars().take_while(char::is_ascii_uppercase).count();
    if domain == 0 {
        return None;
    }
    let number = text.get(domain..)?.strip_prefix('-')?;
    let (_, digits) = leading_number(number, 3, 3)?;
    text.get(..domain + 1 + digits)
}

#[cfg(test)]
mod tests {
    //! Citation forms the scanner must find, look-alikes it must skip, and roles.

    use super::*;

    /// Shorthand for a doc target.
    fn doc(path: &str, anchor: Option<&str>) -> Target {
        Target::Doc {
            path: path.to_owned(),
            anchor: anchor.map(str::to_owned),
        }
    }

    /// Targets of a source.
    fn targets(file: &str, text: &str) -> Vec<Target> {
        scan_source(file, text)
            .into_iter()
            .map(|c| c.target)
            .collect()
    }

    /// Repository-relative and file-relative doc paths, with and without an anchor.
    #[test]
    fn finds_doc_paths() {
        assert_eq!(
            targets("a/b/c.ts", "// spec: docs/specs/game/shell.md#hud-scale."),
            vec![doc("docs/specs/game/shell.md", Some("hud-scale"))]
        );
        assert_eq!(
            targets(
                "apps/game/src/x.ts",
                "// [s](../../../docs/adr/0013-relay.md)"
            ),
            vec![doc("docs/adr/0013-relay.md", None)]
        );
    }

    /// URLs, other repositories and directories are not doc citations.
    #[test]
    fn skips_foreign_doc_paths() {
        let text = "// https://x.org/r186/docs/pages/TSL.html.md ../odinlite-game/docs/a.md docs/research/";
        assert_eq!(targets("a.ts", text), Vec::new());
    }

    /// Every id form, and look-alikes glued to other words.
    #[test]
    fn finds_ids() {
        assert_eq!(
            targets("a.rs", "// T-035, INV-NET-003 and ADR 0013 (ADR-0007)"),
            vec![
                Target::Task(35),
                Target::Invariant("INV-NET-003".to_owned()),
                Target::Adr(7),
                Target::Adr(13),
            ]
        );
        assert_eq!(
            targets("a.rs", "GMT-0300 RT-123 T-12 T-12345 ADR 13"),
            Vec::new()
        );
    }

    /// A doc comment citation attaches to the item below it, past attributes; others do not attach.
    #[test]
    fn attaches_comment_citations_to_the_next_item() {
        let text = "/// See T-035.\n#[derive(Debug)]\npub struct A;\n\n//! T-001\nlet x = 1; // T-002\n// T-003\n\nfn b() {}";
        let found = scan_source("a.rs", text);
        let attached: Vec<_> = found.iter().map(|c| (c.line, c.item_line)).collect();
        assert_eq!(
            attached,
            vec![(1, Some(3)), (5, None), (6, None), (7, None)]
        );
    }

    /// In a Rust test module, string doc paths are fixtures, comment ones count, and everything is a unit test.
    #[test]
    fn reads_rust_test_modules() {
        let text = "#[cfg(test)]\nmod tests {\n    // docs/real-test.md\n    fn a() { \"docs/fake.md T-035\"; }\n}\n// docs/real.md\n";
        let found: Vec<_> = scan_source("a.rs", text)
            .into_iter()
            .map(|c| (c.line, c.target, c.role))
            .collect();
        assert_eq!(
            found,
            vec![
                (3, doc("docs/real-test.md", None), Role::UnitTest),
                (4, Target::Task(35), Role::UnitTest),
                (6, doc("docs/real.md", None), Role::Code),
            ]
        );
    }

    /// File roles come from the path.
    #[test]
    fn classifies_files() {
        assert_eq!(Role::of_file("apps/game/e2e/classic.ts"), Role::E2eTest);
        assert_eq!(Role::of_file("apps/game/src/a.test.ts"), Role::UnitTest);
        assert_eq!(
            Role::of_file("packages/sim/src/tests/sync.rs"),
            Role::UnitTest
        );
        assert_eq!(Role::of_file("packages/sim/src/lib.rs"), Role::Code);
    }

    /// Standalone citations parse to the same targets.
    #[test]
    fn parses_standalone_targets() {
        assert_eq!(Target::parse("T-035"), Some(Target::Task(35)));
        assert_eq!(
            Target::parse("docs/a.md#b"),
            Some(doc("docs/a.md", Some("b")))
        );
        assert_eq!(
            Target::parse("ADR-0013").map(|t| t.to_string()),
            Some("ADR 0013".to_owned())
        );
    }
}
