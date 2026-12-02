//! Command-line front end of `doc-links`: parses arguments, runs one subcommand, prints its report.
//!
//! All logic lives in the `doc_links` library.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use doc_links::repo::{Snapshot, merging, repo_root, staged_paths};
use doc_links::{Error, graph, report};

/// Usage text printed for `--help` and after an argument error.
const HELP: &str = "\
# doc-links: links between code and docs (docs/architecture/doc-links.md)

synopsis:
  doc-links check [--orphans] [--limit <n> | --all] [--root <dir>]
  doc-links task-counts [--root <dir>]
  doc-links matrix [--limit <n> | --all] [--root <dir>]
  doc-links refs <code path | docs/<path>.md[#heading] | T-NNN | INV-<DOMAIN>-NNN | ADR NNNN> [--limit <n> | --all]
  doc-links commit <commit message file> [--root <dir>]
  doc-links graph [--graph <file>] [--root <dir>]

- check   every citation in code (docs/<path>.md#<heading>, T-NNN, INV-<DOMAIN>-NNN, ADR NNNN) resolves to an
          existing doc, heading or id, and every `## Covers` entry is existing code; --orphans lists the pages under
          docs/specs/ and docs/architecture/ no code cites and with no Covers section
- task-counts  prints the progress table from the task files in each state directory
- matrix  for every invariant, spec, requirements section and ADR: how many citations come from code, unit tests
          (*.test.ts, tests/, Rust #[cfg(test)] modules) and e2e tests (e2e/); lists invariants no test cites
- refs    both directions: for a code path (file, or directory ending in /), what it cites and which docs cover
          or mention it; for a citation, which code cites it and what the doc covers
- commit  the commit-msg gate: broken links in staged files or pointing at staged docs fail; a staged change to
          code a spec covers fails unless the spec is staged too or the message has `Spec-unchanged: <why>`
- graph   adds the links to graphify-out/graph.json as EXTRACTED edges (cites, covers, references); run after
          `graphify update .` (the git hooks do)
- --limit  rows per table (default 50); --all shows every row
- --root   repository root (default: git toplevel of the current directory)

Last line of output is PASS or FAIL. Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O error.
Example: doc-links refs docs/specs/game/shell.md
";

/// Default rows per table.
const DEFAULT_LIMIT: usize = 50;

/// What the command line asked for.
enum Request {
    /// Print the usage text.
    Help,
    /// Check every link.
    Check {
        /// List uncited spec pages too.
        orphans: bool,
    },
    /// Count the task files in each state.
    TaskCounts,
    /// Show what code and tests cite each rule.
    Matrix,
    /// Show both directions for one code path or citation.
    Refs {
        /// The path or citation.
        query: String,
    },
    /// Run the commit-msg gate.
    Commit {
        /// The commit message file.
        message: PathBuf,
    },
    /// Add the links to the graph.
    Graph {
        /// The graph file, when given.
        graph: Option<PathBuf>,
    },
}

/// Parsed arguments: the request and the shared options.
struct Args {
    /// The subcommand.
    request: Request,
    /// Rows per table.
    limit: usize,
    /// Repository root, when given.
    root: Option<PathBuf>,
}

/// Parses the arguments after the program name; `Err` carries the message to print.
fn parse_args(args: impl Iterator<Item = String>) -> Result<Args, String> {
    let mut args = args;
    let mut command = None;
    let mut positional = None;
    let mut orphans = false;
    let mut limit = DEFAULT_LIMIT;
    let mut root = None;
    let mut graph = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => {
                return Ok(Args {
                    request: Request::Help,
                    limit,
                    root,
                });
            }
            "--orphans" => orphans = true,
            "--all" => limit = usize::MAX,
            "--limit" => {
                let value = args.next().ok_or("--limit needs a number")?;
                limit = value
                    .parse()
                    .map_err(|_| format!("--limit: not a number: {value}"))?;
            }
            "--root" => root = Some(args.next().ok_or("--root needs a directory")?.into()),
            "--graph" => graph = Some(args.next().ok_or("--graph needs a file")?.into()),
            other if other.starts_with("--") => return Err(format!("unknown option: {other}")),
            _ if command.is_none() => command = Some(arg),
            _ if positional.is_none() => positional = Some(arg),
            other => return Err(format!("unexpected argument: {other}")),
        }
    }
    let request = match (command.as_deref(), positional) {
        (Some("check"), None) => Request::Check { orphans },
        (Some("task-counts"), None) => Request::TaskCounts,
        (Some("matrix"), None) => Request::Matrix,
        (Some("refs"), Some(query)) => Request::Refs { query },
        (Some("commit"), Some(message)) => Request::Commit {
            message: message.into(),
        },
        (Some("graph"), None) => Request::Graph { graph },
        (None, _) => return Err("missing subcommand".to_owned()),
        (Some(other), _) => return Err(format!("bad use of subcommand: {other}")),
    };
    Ok(Args {
        request,
        limit,
        root,
    })
}

/// Runs a parsed request and returns its report and whether it passed.
fn execute(request: Request, limit: usize, root: &Path) -> Result<(String, bool), Error> {
    match request {
        Request::Help => Ok((HELP.to_owned(), true)),
        Request::Check { orphans } => Ok(report::check(&Snapshot::load(root)?, limit, orphans)),
        Request::TaskCounts => Ok((doc_links::catalog::task_counts(root)?, true)),
        Request::Matrix => Ok((report::matrix(&Snapshot::load(root)?, limit), true)),
        Request::Refs { query } => Ok((report::refs(&Snapshot::load(root)?, &query, limit), true)),
        Request::Commit { message } => {
            let message = if message.is_absolute() {
                message
            } else {
                root.join(message)
            };
            let text = fs::read_to_string(&message).map_err(|e| Error::Io {
                path: message,
                source: e,
            })?;
            let snapshot = Snapshot::load(root)?;
            let commit = snapshot.commit_report(&staged_paths(root)?, &text, merging(root)?);
            Ok(report::commit(&commit, limit))
        }
        Request::Graph { graph } => {
            let path = graph.unwrap_or_else(|| root.join("graphify-out").join("graph.json"));
            let bytes = fs::read(&path).map_err(|e| Error::Io {
                path: path.clone(),
                source: e,
            })?;
            let mut value: serde_json::Value =
                serde_json::from_slice(&bytes).map_err(|e| Error::Graph {
                    path: path.clone(),
                    detail: e.to_string(),
                })?;
            let stats = graph::inject(&mut value, &Snapshot::load(root)?.links());
            let text = serde_json::to_vec(&value).map_err(|e| Error::Graph {
                path: path.clone(),
                detail: e.to_string(),
            })?;
            let temporary = path.with_extension("json.doc-links");
            fs::write(&temporary, text).map_err(|e| Error::Io {
                path: temporary.clone(),
                source: e,
            })?;
            fs::rename(&temporary, &path).map_err(|e| Error::Io {
                path: path.clone(),
                source: e,
            })?;
            Ok((report::graph(&path.display().to_string(), stats), true))
        }
    }
}

/// Runs the tool and returns its exit code, or an I/O error from writing the report.
fn run() -> io::Result<ExitCode> {
    let mut out = io::stdout().lock();
    let args = match parse_args(std::env::args().skip(1)) {
        Ok(args) => args,
        Err(message) => {
            write!(out, "## Error\n\n{message}\n\n{HELP}")?;
            return Ok(ExitCode::from(2));
        }
    };
    let root = match args.root.map_or_else(repo_root, Ok) {
        Ok(root) => root,
        Err(error) => {
            writeln!(
                out,
                "## Error\n\n{error}\n\nRun it inside the repository, or pass --root <dir>."
            )?;
            return Ok(ExitCode::from(2));
        }
    };
    match execute(args.request, args.limit, &root) {
        Ok((text, pass)) => {
            write!(out, "{text}")?;
            Ok(if pass {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Err(error) => {
            writeln!(
                out,
                "## Error\n\n{error}\n\nCheck the path and that git works here, then run it again."
            )?;
            Ok(ExitCode::from(2))
        }
    }
}

/// Entry point: runs the tool; a failure to write the report is exit code 2.
fn main() -> ExitCode {
    run().unwrap_or_else(|_| ExitCode::from(2))
}
