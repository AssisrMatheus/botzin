//! Verifies the `script:` citations in the research notes (T-035 oracle).
//!
//! A citation is `script:<path>:<line> "<token>"`: a line of a decompiled script under the scripts root
//! (`work/scripts/decompiled`) and a quoted token that line must contain. The token ends at the first
//! unescaped `"`; `\"` stands for a quote and `\\` for a backslash, every other backslash is literal.
//! A `script:` mention that is not followed by a path (the format description itself, `script:<path>`) is
//! prose and is skipped; a mention followed by a path but not by a line and a token is reported as malformed.
//! `bin:0x<va>` citations are counted but not resolved: they point into the unpacked executable.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

/// Prefix that starts a script citation.
const SCRIPT_MARKER: &str = "script:";
/// Prefix that starts a binary citation, counted but not resolved.
const BIN_MARKER: &str = "bin:0x";
/// Longest stretch of a malformed citation echoed back in a failure line.
const SNIPPET_CHARS: usize = 60;

/// One well-formed `script:` citation found in a note.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Citation {
    /// 1-based line of the note that holds the citation.
    pub doc_line: usize,
    /// Script path relative to the scripts root.
    pub path: String,
    /// 1-based line of the script the citation points at.
    pub line: usize,
    /// Text that line must contain.
    pub token: String,
}

/// A `script:` mention that has a path but no valid line number and quoted token.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Malformed {
    /// 1-based line of the note that holds the mention.
    pub doc_line: usize,
    /// The start of the mention, for the failure line.
    pub snippet: String,
}

/// Everything [`scan_text`] found in one note.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Scan {
    /// Well-formed `script:` citations, in document order.
    pub citations: Vec<Citation>,
    /// Malformed `script:` mentions.
    pub malformed: Vec<Malformed>,
    /// Number of `bin:0x<hex>` citations (not resolved).
    pub bin_citations: usize,
}

/// Why one citation does not resolve.
#[derive(Debug, Eq, PartialEq, thiserror::Error)]
pub enum CheckError {
    /// The path is absolute or climbs out of the scripts root.
    #[error("path escapes the scripts root")]
    UnsafePath,
    /// The script file does not exist or is unreadable.
    #[error("script file not found")]
    MissingFile,
    /// The citation names line 0; lines start at 1.
    #[error("line numbers start at 1")]
    LineZero,
    /// The quoted token is empty, so it would match any line.
    #[error("the quoted token is empty")]
    EmptyToken,
    /// The script has fewer lines than the citation asks for.
    #[error("script has only {total} lines")]
    LineOutOfRange {
        /// Number of lines in the script.
        total: usize,
    },
    /// The line exists but does not contain the token.
    #[error("token not found; line is `{text}`")]
    TokenMissing {
        /// The line, cut to a readable length.
        text: String,
    },
}

/// Why [`run`] could not check at all.
#[derive(Debug, thiserror::Error)]
pub enum RunError {
    /// The notes directory cannot be listed.
    #[error("cannot read notes directory {path}: {source}")]
    Docs {
        /// The directory.
        path: PathBuf,
        /// The underlying error.
        source: io::Error,
    },
    /// The scripts root does not exist (`work/` is git-ignored, so it must be extracted first).
    #[error("scripts root {0} does not exist; run the T-003 extraction first")]
    ScriptsRoot(PathBuf),
}

/// One failed check, ready to print.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Failure {
    /// Note path, relative to the repository root when possible.
    pub doc: String,
    /// 1-based line of the note.
    pub doc_line: usize,
    /// What was cited.
    pub cited: String,
    /// Why it failed.
    pub reason: String,
}

/// Result of checking every note.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Report {
    /// Notes scanned.
    pub files: usize,
    /// Well-formed `script:` citations seen.
    pub citations: usize,
    /// `bin:0x` citations seen, not resolved.
    pub bin_citations: usize,
    /// Every failed check.
    pub failures: Vec<Failure>,
}

impl Report {
    /// True when at least one citation exists and none failed; a vacuous pass is not a pass.
    #[must_use]
    pub const fn passed(&self) -> bool {
        self.failures.is_empty() && self.citations > 0
    }

    /// Failure lines, then one final `PASS` or `FAIL` line.
    #[must_use]
    pub fn render(&self) -> String {
        let mut lines: Vec<String> = self
            .failures
            .iter()
            .map(|failure| {
                format!(
                    "FAIL {}:{} {}: {}",
                    failure.doc, failure.doc_line, failure.cited, failure.reason
                )
            })
            .collect();

        let verdict = if self.passed() {
            format!(
                "PASS cite-check: {} script citations in {} notes resolve, 0 failures ({} bin: citations not checked)",
                self.citations, self.files, self.bin_citations
            )
        } else if self.failures.is_empty() {
            format!(
                "FAIL cite-check: no script citations found in {} notes, nothing was checked",
                self.files
            )
        } else {
            format!(
                "FAIL cite-check: {} failures among {} script citations in {} notes",
                self.failures.len(),
                self.citations,
                self.files
            )
        };

        lines.push(verdict);
        lines.join("\n") + "\n"
    }
}

/// Splits `text` at the first char that fails `keep`, returning the prefix and the rest.
fn take_while(text: &str, keep: impl Fn(char) -> bool) -> (&str, &str) {
    let end = text.find(|c: char| !keep(c)).unwrap_or(text.len());
    text.split_at_checked(end).unwrap_or((text, ""))
}

/// Reads the quoted token that starts right after an opening quote; returns it and the text after the
/// closing quote, or `None` when the quote never closes.
fn take_token(text: &str) -> Option<(String, &str)> {
    let mut token = String::new();
    let mut chars = text.char_indices();

    while let Some((index, ch)) = chars.next() {
        match ch {
            '"' => return Some((token, text.get(index + 1..)?)),
            '\\' => {
                let mut ahead = chars.clone();
                match ahead.next() {
                    Some((_, escaped @ ('"' | '\\'))) => {
                        token.push(escaped);
                        chars = ahead;
                    }
                    _ => token.push('\\'),
                }
            }
            other => token.push(other),
        }
    }

    None
}

/// Parses `<path>:<line> "<token>"` (the text right after `script:`); returns the pieces and the remainder.
fn parse_citation(after: &str) -> Option<(String, usize, String, &str)> {
    let (path, rest) = take_while(after, |c| {
        !c.is_whitespace() && !matches!(c, ':' | '`' | '"')
    });
    let rest = rest.strip_prefix(':')?;
    let (digits, rest) = take_while(rest, |c| c.is_ascii_digit());
    let line = digits.parse::<usize>().ok()?;
    let rest = rest.strip_prefix(' ')?.trim_start_matches(' ');
    let (token, rest) = take_token(rest.strip_prefix('"')?)?;

    Some((path.to_owned(), line, token, rest))
}

/// True when `ch` can begin a script path, so a `script:` mention that continues with it is a citation.
fn starts_path(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '.' | '/' | '_' | '~')
}

/// True when `text` ends in a char that would make a following marker part of a longer word.
fn ends_in_word_char(text: &str) -> bool {
    text.chars()
        .next_back()
        .is_some_and(|c| c.is_alphanumeric() || c == '_')
}

/// Counts `bin:0x<hex>` mentions on one line.
fn count_bin(line: &str) -> usize {
    let mut count = 0;
    let mut rest = line;

    while let Some(position) = rest.find(BIN_MARKER) {
        let (before, from) = rest.split_at_checked(position).unwrap_or((rest, ""));
        let after = from.strip_prefix(BIN_MARKER).unwrap_or("");

        if !ends_in_word_char(before) && after.chars().next().is_some_and(|c| c.is_ascii_hexdigit())
        {
            count += 1;
        }

        rest = after;
    }

    count
}

/// Scans one note for citations; pure, so it runs natively and under WebAssembly.
#[must_use]
pub fn scan_text(text: &str) -> Scan {
    let mut scan = Scan::default();

    for (index, line) in text.lines().enumerate() {
        let doc_line = index + 1;
        let mut rest = line;

        scan.bin_citations += count_bin(line);

        while let Some(position) = rest.find(SCRIPT_MARKER) {
            let (before, from) = rest.split_at_checked(position).unwrap_or((rest, ""));
            let after = from.strip_prefix(SCRIPT_MARKER).unwrap_or("");

            // `script:<path>` (the format description), `script:` before a space, and words such as
            // `postscript:` are prose, not citations.
            if ends_in_word_char(before) || !after.chars().next().is_some_and(starts_path) {
                rest = after;
                continue;
            }

            if let Some((path, cited_line, token, remainder)) = parse_citation(after) {
                scan.citations.push(Citation {
                    doc_line,
                    path,
                    line: cited_line,
                    token,
                });
                rest = remainder;
            } else {
                scan.malformed.push(Malformed {
                    doc_line,
                    snippet: from.chars().take(SNIPPET_CHARS).collect(),
                });
                rest = after;
            }
        }
    }

    scan
}

/// Checks one citation against the text of the script it names.
///
/// # Errors
/// Returns why the line is missing or does not contain the token.
pub fn check_against(citation: &Citation, source: &str) -> Result<(), CheckError> {
    if citation.line == 0 {
        return Err(CheckError::LineZero);
    }

    if citation.token.is_empty() {
        return Err(CheckError::EmptyToken);
    }

    let Some(text) = source.lines().nth(citation.line - 1) else {
        return Err(CheckError::LineOutOfRange {
            total: source.lines().count(),
        });
    };

    if text.contains(citation.token.as_str()) {
        Ok(())
    } else {
        Err(CheckError::TokenMissing {
            text: text.trim().chars().take(100).collect(),
        })
    }
}

/// Finds the repository root: the nearest ancestor of `start` that holds `pnpm-workspace.yaml`.
#[must_use]
pub fn find_repo_root(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .find(|directory| directory.join("pnpm-workspace.yaml").is_file())
        .map(Path::to_path_buf)
}

/// Loads the script at `relative` under `root`, refusing paths that leave the root.
fn load_script(root: &Path, relative: &str) -> Result<String, CheckError> {
    let safe = Path::new(relative)
        .components()
        .all(|part| matches!(part, Component::Normal(_)));

    if !safe {
        return Err(CheckError::UnsafePath);
    }

    let bytes = fs::read(root.join(relative)).map_err(|_| CheckError::MissingFile)?;

    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Checks every `script:` citation in every `*.md` directly under `docs_dir` against `scripts_root`.
/// Paths in failure lines are shown relative to `display_root`.
///
/// # Errors
/// Returns an error when the notes directory cannot be listed or the scripts root is missing.
pub fn run(docs_dir: &Path, scripts_root: &Path, display_root: &Path) -> Result<Report, RunError> {
    if !scripts_root.is_dir() {
        return Err(RunError::ScriptsRoot(scripts_root.to_path_buf()));
    }

    let docs_error = |source| RunError::Docs {
        path: docs_dir.to_path_buf(),
        source,
    };
    let mut notes = Vec::new();

    for entry in fs::read_dir(docs_dir).map_err(docs_error)? {
        let path = entry.map_err(docs_error)?.path();

        if path.extension().is_some_and(|extension| extension == "md") && path.is_file() {
            notes.push(path);
        }
    }

    notes.sort();

    let mut cache: HashMap<String, Result<String, CheckError>> = HashMap::new();
    let mut report = Report {
        files: notes.len(),
        ..Report::default()
    };

    for note in &notes {
        let shown = note
            .strip_prefix(display_root)
            .unwrap_or(note)
            .display()
            .to_string();
        let text = String::from_utf8_lossy(&fs::read(note).map_err(docs_error)?).into_owned();
        let scan = scan_text(&text);

        report.citations += scan.citations.len();
        report.bin_citations += scan.bin_citations;

        for bad in scan.malformed {
            report.failures.push(Failure {
                doc: shown.clone(),
                doc_line: bad.doc_line,
                cited: format!("`{}`", bad.snippet),
                reason: "malformed citation, expected script:<path>:<line> \"<token>\"".to_owned(),
            });
        }

        for citation in scan.citations {
            let source = cache
                .entry(citation.path.clone())
                .or_insert_with(|| load_script(scripts_root, &citation.path));
            let outcome = match source {
                Ok(text) => check_against(&citation, text),
                Err(error) => Err(match error {
                    CheckError::UnsafePath => CheckError::UnsafePath,
                    _ => CheckError::MissingFile,
                }),
            };

            if let Err(error) = outcome {
                report.failures.push(Failure {
                    doc: shown.clone(),
                    doc_line: citation.doc_line,
                    cited: format!(
                        "script:{}:{} \"{}\"",
                        citation.path, citation.line, citation.token
                    ),
                    reason: error.to_string(),
                });
            }
        }
    }

    Ok(report)
}

#[cfg(test)]
mod tests {
    //! Unit tests. `cargo test` runs them natively; under `wasm32-unknown-unknown` the
    //! `wasm-bindgen-test-runner` runs the pure ones in Node. The file-system test is native only.

    use super::{CheckError, Citation, check_against, scan_text};

    /// Builds a citation for the checker tests.
    fn cite(line: usize, token: &str) -> Citation {
        Citation {
            doc_line: 1,
            path: "a.cs".to_owned(),
            line,
            token: token.to_owned(),
        }
    }

    /// A plain citation inside backticks is found with its path, line and token.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn finds_a_citation() {
        let scan = scan_text("Rule: `script:base/main.cs:25 \"$OfflineMode\"` holds.");
        assert_eq!(
            scan.citations,
            vec![cite_at("base/main.cs", 25, "$OfflineMode")]
        );
        assert!(scan.malformed.is_empty(), "no malformed mention");
    }

    /// Builds the citation `scan_text` should return for the first note line.
    fn cite_at(path: &str, line: usize, token: &str) -> Citation {
        Citation {
            doc_line: 1,
            path: path.to_owned(),
            line,
            token: token.to_owned(),
        }
    }

    /// Escaped quotes and backslashes are unescaped; other backslashes stay.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn unescapes_the_token() {
        let scan = scan_text(r#"script:x.cs:3 "a = \"1\" \\ \n""#);
        assert_eq!(scan.citations.len(), 1, "one citation");
        assert_eq!(
            scan.citations.first().map(|c| c.token.as_str()),
            Some("a = \"1\" \\ \\n")
        );
    }

    /// Several citations on one line and the line numbers of the note are tracked.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn finds_many_and_tracks_note_lines() {
        let scan = scan_text("one\nscript:a.cs:1 \"x\" and script:b.cs:2 \"y\"");
        let lines: Vec<(usize, &str)> = scan
            .citations
            .iter()
            .map(|c| (c.doc_line, c.path.as_str()))
            .collect();
        assert_eq!(lines, vec![(2, "a.cs"), (2, "b.cs")]);
    }

    /// The format description, a trailing `script:` and words ending in `script:` are prose.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn skips_prose() {
        let scan = scan_text(
            "Use `script:<path>:<line> \"<token>\"`; the `script:` form; postscript:x.cs:1 \"y\"",
        );
        assert!(scan.citations.is_empty(), "nothing cited");
        assert!(scan.malformed.is_empty(), "nothing malformed");
    }

    /// A path without a line, or a line without a token, is reported as malformed.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn flags_malformed() {
        let scan = scan_text("script:a.cs and script:b.cs:2 and script:c.cs:3 \"open");
        assert_eq!(scan.malformed.len(), 3, "three bad mentions");
        assert!(scan.citations.is_empty(), "none well-formed");
    }

    /// Binary citations are counted, and `bin:` words without a hex address are not.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn counts_bin_citations() {
        let scan = scan_text("see `bin:0x45b920` and bin:0x71cf4c, not bin:0xzz or cabin:0x1");
        assert_eq!(scan.bin_citations, 2, "two real bin citations");
    }

    /// A line holding the token passes; a missing token, a bad line and an empty token fail.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn checks_lines() {
        let source = "first\nsecond line\r\nthird";
        assert_eq!(check_against(&cite(2, "second"), source), Ok(()));
        assert_eq!(check_against(&cite(3, "third"), source), Ok(()));
        assert_eq!(
            check_against(&cite(1, "second"), source),
            Err(CheckError::TokenMissing {
                text: "first".to_owned()
            })
        );
        assert_eq!(
            check_against(&cite(9, "x"), source),
            Err(CheckError::LineOutOfRange { total: 3 })
        );
        assert_eq!(
            check_against(&cite(0, "x"), source),
            Err(CheckError::LineZero)
        );
        assert_eq!(
            check_against(&cite(1, ""), source),
            Err(CheckError::EmptyToken)
        );
    }
}

#[cfg(test)]
#[cfg(not(target_arch = "wasm32"))]
mod native_tests {
    //! Tests that touch the file system, so they run natively only.

    use std::fs;
    use std::path::PathBuf;

    use super::{find_repo_root, run};

    /// Makes an empty scratch directory unique to this test process.
    fn scratch(name: &str) -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("cite-check-{name}-{}", std::process::id()));
        let _removed = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).expect("create scratch directory");
        directory
    }

    /// A good citation passes; a wrong token, a missing file and a path that climbs out fail.
    #[test]
    fn run_reports_good_and_bad_citations() {
        let root = scratch("run");
        let scripts = root.join("scripts");
        let docs = root.join("docs");
        fs::create_dir_all(&scripts).expect("scripts dir");
        fs::create_dir_all(&docs).expect("docs dir");
        fs::write(scripts.join("a.cs"), "one\n$x = 1;\n").expect("write script");
        fs::write(
            docs.join("n.md"),
            "ok script:a.cs:2 \"$x = 1\"\nbad script:a.cs:1 \"$x\"\nnone script:b.cs:1 \"q\"\nup script:../n:1 \"q\"\n",
        )
        .expect("write note");

        let report = run(&docs, &scripts, &root).expect("run");
        assert_eq!(report.citations, 4, "four citations");
        assert_eq!(report.failures.len(), 3, "three failures");
        assert!(!report.passed(), "not a pass");
        assert!(
            report
                .render()
                .trim_end()
                .ends_with("FAIL cite-check: 3 failures among 4 script citations in 1 notes")
        );
        fs::remove_dir_all(&root).expect("clean up");
    }

    /// Only good citations give a PASS line; a missing scripts root is an error, not a pass.
    #[test]
    fn run_passes_and_rejects_missing_root() {
        let root = scratch("pass");
        let scripts = root.join("scripts");
        let docs = root.join("docs");
        fs::create_dir_all(&scripts).expect("scripts dir");
        fs::create_dir_all(&docs).expect("docs dir");
        fs::write(scripts.join("a.cs"), "$x = 1;\n").expect("write script");
        fs::write(docs.join("n.md"), "script:a.cs:1 \"$x\" and bin:0x10\n").expect("write note");

        let report = run(&docs, &scripts, &root).expect("run");
        assert!(report.passed(), "passes");
        assert!(
            report
                .render()
                .starts_with("PASS cite-check: 1 script citations in 1 notes")
        );
        assert!(
            run(&docs, &root.join("absent"), &root).is_err(),
            "missing root is an error"
        );
        fs::remove_dir_all(&root).expect("clean up");
    }

    /// With no citation at all the check does not pass vacuously.
    #[test]
    fn no_citations_is_not_a_pass() {
        let root = scratch("none");
        fs::create_dir_all(root.join("docs")).expect("docs dir");
        fs::create_dir_all(root.join("scripts")).expect("scripts dir");
        fs::write(root.join("docs").join("n.md"), "no citations\n").expect("write note");

        let report = run(&root.join("docs"), &root.join("scripts"), &root).expect("run");
        assert!(!report.passed(), "vacuous run fails");
        fs::remove_dir_all(&root).expect("clean up");
    }

    /// The repository root is found from a nested directory by its `pnpm-workspace.yaml`.
    #[test]
    fn finds_repo_root() {
        let root = scratch("root");
        fs::create_dir_all(root.join("a").join("b")).expect("nested dir");
        fs::write(root.join("pnpm-workspace.yaml"), "packages: []\n").expect("marker");
        assert_eq!(
            find_repo_root(&root.join("a").join("b")),
            Some(root.clone())
        );
        fs::remove_dir_all(&root).expect("clean up");
    }
}
