//! Walks the repository and runs the rules over every file they apply to.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use crate::rules::{Lang, scan_hook, scan_package_script, scan_source, shell_emulator_line};
use crate::{Finding, Kind};

/// Directories that never hold project sources.
const SKIPPED_DIRECTORIES: &[&str] = &[
    ".astro",
    ".cache",
    ".git",
    ".turbo",
    "coverage",
    "dist",
    "node_modules",
    "target",
];

/// The workspace parents of `pnpm-workspace.yaml`.
const WORKSPACE_PARENTS: &[&str] = &["apps", "packages", "tooling"];

/// This tool's own directory: its rule tables name every pattern it looks for.
const OWN_DIRECTORY: &str = "tooling/portability-scan";

/// How many files of each kind the scan read.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct FileCounts {
    /// `package.json` files.
    pub packages: usize,
    /// Package scripts inside them.
    pub scripts: usize,
    /// Git hooks.
    pub hooks: usize,
    /// Source files.
    pub sources: usize,
}

/// Everything one scan of the repository produced.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Scan {
    /// Files read.
    pub files: FileCounts,
    /// Every finding, ordered by path then line.
    pub findings: Vec<Finding>,
    /// Line of `shellEmulator: true` in `pnpm-workspace.yaml`, when set.
    pub emulator_line: Option<usize>,
}

/// Why the scan could not run.
#[derive(Debug, thiserror::Error)]
pub enum ScanError {
    /// A directory or file could not be read.
    #[error("cannot read {path}: {source}")]
    Read {
        /// The path.
        path: PathBuf,
        /// The underlying error.
        source: io::Error,
    },
    /// A `package.json` is not valid JSON.
    #[error("{path} is not valid JSON: {message}")]
    Json {
        /// The path, repository-relative.
        path: String,
        /// The parser's message.
        message: String,
    },
}

/// Repository-relative path with `/` separators, whatever the platform.
fn display(root: &Path, path: &Path) -> String {
    let relative = path.strip_prefix(root).unwrap_or(path);
    relative
        .components()
        .filter_map(|part| match part {
            Component::Normal(name) => Some(name.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// Reads a file; a file that is not UTF-8 is skipped, any other failure is an error.
fn read(path: &Path) -> Result<Option<String>, ScanError> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(source) if source.kind() == io::ErrorKind::InvalidData => Ok(None),
        Err(source) => Err(ScanError::Read {
            path: path.to_owned(),
            source,
        }),
    }
}

/// Lists the entries of a directory in name order, so the report is deterministic.
fn entries(directory: &Path) -> Result<Vec<fs::DirEntry>, ScanError> {
    let read_error = |source| ScanError::Read {
        path: directory.to_owned(),
        source,
    };
    let mut list = fs::read_dir(directory)
        .map_err(read_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(read_error)?;
    list.sort_by_key(fs::DirEntry::file_name);
    Ok(list)
}

/// Collects every source file under `directory`, skipping build output and dependencies.
fn collect_sources(directory: &Path, out: &mut Vec<PathBuf>) -> Result<(), ScanError> {
    for entry in entries(directory)? {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        if kind.is_dir() {
            if !SKIPPED_DIRECTORIES.contains(&name.as_str()) {
                collect_sources(&path, out)?;
            }
        } else if kind.is_file()
            && path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| {
                    Lang::from_extension(ext).is_some() || matches!(ext, "ps1" | "bat" | "cmd")
                })
        {
            out.push(path);
        }
    }
    Ok(())
}

/// 1-based line of the `"<name>"` key inside the `"scripts"` object, or 1 when it cannot be found.
fn script_line(text: &str, name: &str) -> usize {
    let key = format!("\"{name}\"");
    let start = text
        .lines()
        .position(|line| line.trim_start().starts_with("\"scripts\""))
        .unwrap_or(0);
    text.lines()
        .enumerate()
        .skip(start)
        .find(|(_, line)| line.trim_start().starts_with(&key))
        .map_or(1, |(index, _)| index.saturating_add(1))
}

/// Scans the scripts of one `package.json`.
fn scan_package(
    root: &Path,
    path: &Path,
    emulator: bool,
    scan: &mut Scan,
) -> Result<(), ScanError> {
    let Some(text) = read(path)? else {
        return Ok(());
    };
    let shown = display(root, path);
    let json: serde_json::Value = serde_json::from_str(&text).map_err(|error| ScanError::Json {
        path: shown.clone(),
        message: error.to_string(),
    })?;
    scan.files.packages = scan.files.packages.saturating_add(1);
    if let Some(scripts) = json.get("scripts").and_then(serde_json::Value::as_object) {
        for (name, value) in scripts {
            if let Some(command) = value.as_str() {
                scan.files.scripts = scan.files.scripts.saturating_add(1);
                scan.findings.extend(scan_package_script(
                    &shown,
                    script_line(&text, name),
                    command,
                    emulator,
                ));
            }
        }
    }
    Ok(())
}

/// Scans one source file and records a [`Kind::ShellScript`] finding for a shell or batch file itself.
fn scan_file(root: &Path, path: &Path, scan: &mut Scan) -> Result<(), ScanError> {
    let shown = display(root, path);
    if shown.starts_with(OWN_DIRECTORY) {
        return Ok(());
    }
    let Some(text) = read(path)? else {
        return Ok(());
    };
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default();
    scan.files.sources = scan.files.sources.saturating_add(1);
    if matches!(extension, "sh" | "bash" | "zsh" | "ps1" | "bat" | "cmd") {
        scan.findings.push(Finding::open(
            &shown,
            1,
            Kind::ShellScript,
            &format!("{extension} file"),
        ));
    }
    if let Some(lang) = Lang::from_extension(extension) {
        scan.findings.extend(scan_source(&shown, &text, lang));
    }
    Ok(())
}

/// Scans the repository at `root`: package scripts, `.husky` hooks, root configuration and the sources of every
/// workspace under `apps/`, `packages/` and `tooling/`.
///
/// # Errors
///
/// Returns [`ScanError`] when a directory or file cannot be read or a `package.json` is not valid JSON.
pub fn scan_repo(root: &Path) -> Result<Scan, ScanError> {
    let mut scan = Scan::default();
    let workspace = fs::read_to_string(root.join("pnpm-workspace.yaml")).unwrap_or_default();
    scan.emulator_line = shell_emulator_line(&workspace);
    let emulator = scan.emulator_line.is_some();

    let mut packages = vec![root.join("package.json")];
    let mut sources = Vec::new();
    for parent in WORKSPACE_PARENTS {
        let directory = root.join(parent);
        if !directory.is_dir() {
            continue;
        }
        for entry in entries(&directory)? {
            let path = entry.path();
            if path.is_dir() && !entry.file_name().to_string_lossy().starts_with('.') {
                packages.push(path.join("package.json"));
                collect_sources(&path, &mut sources)?;
            }
        }
    }
    for entry in entries(root)? {
        let path = entry.path();
        if path.is_file()
            && path
                .extension()
                .and_then(|ext| ext.to_str())
                .and_then(Lang::from_extension)
                .is_some()
        {
            sources.push(path);
        }
    }
    for path in packages.iter().filter(|path| path.is_file()) {
        scan_package(root, path, emulator, &mut scan)?;
    }
    let hooks = root.join(".husky");
    if hooks.is_dir() {
        for entry in entries(&hooks)? {
            let path = entry.path();
            if path.is_file()
                && let Some(text) = read(&path)?
            {
                scan.files.hooks = scan.files.hooks.saturating_add(1);
                scan.findings
                    .extend(scan_hook(&display(root, &path), &text));
            }
        }
    }
    for path in &sources {
        scan_file(root, path, &mut scan)?;
    }
    scan.findings
        .sort_by(|a, b| (&a.path, a.line, a.kind).cmp(&(&b.path, b.line, b.kind)));
    scan.findings.dedup();
    Ok(scan)
}
