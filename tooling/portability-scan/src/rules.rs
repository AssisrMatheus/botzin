//! The detection rules, one function per kind of file: package scripts, git hooks and source files.
//!
//! Rules are plain string tests so they run, and are tested, under WebAssembly too.

use crate::{Disposition, Finding, Kind};

/// POSIX utilities that have no equivalent on a stock Windows machine.
const POSIX_UTILITIES: &[&str] = &[
    "awk", "basename", "cat", "chmod", "chown", "cp", "curl", "cut", "date", "df", "diff",
    "dirname", "du", "egrep", "env", "find", "grep", "gzip", "head", "id", "install", "kill",
    "killall", "ln", "ls", "mkdir", "mv", "patch", "pkill", "ps", "readlink", "realpath", "rm",
    "rmdir", "rsync", "scp", "sed", "sleep", "sort", "ssh", "tail", "tar", "tee", "touch", "tr",
    "uname", "uniq", "unzip", "wc", "wget", "which", "whoami", "xargs",
];

/// Shell builtins a package script should not rely on.
const SHELL_BUILTINS: &[&str] = &[
    ".", "[", "[[", "alias", "cd", "eval", "exec", "export", "set", "source", "test", "trap",
    "ulimit", "unset",
];

/// Toolchain commands that only work when the toolchain's `bin` directory is on `PATH`.
const TOOLCHAIN: &[&str] = &[
    "cargo",
    "emcc",
    "em++",
    "rustc",
    "rustfmt",
    "rustup",
    "wasm-pack",
];

/// Commands that exist on one operating system only, or need a POSIX session.
const LINUX_COMMANDS: &[&str] = &[
    "apt",
    "apt-get",
    "brew",
    "ldd",
    "lsof",
    "nohup",
    "open",
    "python3",
    "setsid",
    "strace",
    "sudo",
    "systemctl",
    "taskset",
    "xdg-open",
    "xvfb-run",
];

/// Quoted literals in JavaScript that start a toolchain program by name.
const TOOLCHAIN_LITERALS: &[&str] = &["cargo", "emcc", "rustc", "rustup", "wasm-pack"];

/// Text that shows a file finds the toolchain itself: `$CARGO_HOME`, or rust-gate's `runStep`, which does.
const TOOLCHAIN_LOOKUP: &[&str] = &["CARGO_HOME", "./run.ts"];

/// Shells and shell-script launchers.
const SHELLS: &[&str] = &["ash", "bash", "dash", "sh", "zsh"];

/// Quoted literals in code that name a binary found on one operating system only.
const LINUX_LITERALS: &[&str] = &[
    "ldd",
    "lsof",
    "md5sum",
    "nohup",
    "pkill",
    "killall",
    "readlink",
    "setsid",
    "sha1sum",
    "sha256sum",
    "strace",
    "taskset",
    "xdg-open",
    "xvfb-run",
];

/// Wine and the programs that run Windows binaries elsewhere; portable when the file branches on the platform.
const WINE_LITERALS: &[&str] = &["wine", "wine64", "winedbg", "wineserver"];

/// Shell launchers a program should not start.
const SHELL_LITERALS: &[&str] = &["/bin/sh", "bash", "dash", "sh", "zsh"];

/// Windows-only shell launchers; portable when the file branches on the platform.
const WINDOWS_SHELL_LITERALS: &[&str] = &["cmd", "cmd.exe", "powershell", "powershell.exe"];

/// Tools installed as `.cmd` shims on Windows, which Node's `spawn` and Rust's `Command` do not find by name.
const SHIMMED_TOOLS: &[&str] = &[
    "astro", "bunx", "eslint", "npm", "npx", "pnpm", "prettier", "tsc", "turbo", "vite", "yarn",
];

/// Absolute path prefixes that name one operating system's layout.
const HARDCODED_PREFIXES: &[&str] = &[
    "/Users/",
    "/bin/",
    "/dev/",
    "/etc/",
    "/home/",
    "/mnt/",
    "/opt/",
    "/proc/",
    "/run/user/",
    "/sbin/",
    "/sys/",
    "/usr/",
    "/var/",
    "C:\\",
    "C:/",
    "c:\\",
    "c:/",
];

/// Text that marks a platform branch in a file.
const PLATFORM_BRANCH: &[&str] = &[
    "process.platform",
    "win32",
    "cfg!(windows)",
    "cfg!(target_os",
    "cfg(windows)",
    "cfg(target_os",
    "cfg(not(windows))",
    "consts::OS",
];

/// Words in a name that suggest a value is a directory.
const DIRECTORY_WORDS: &[&str] = &[
    "cwd",
    "dir",
    "folder",
    "home",
    "path",
    "root",
    "stage",
    "tmp",
    "workspace",
];

/// What the scanner reads a file as.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Lang {
    /// TypeScript, JavaScript and their module flavours.
    Script,
    /// Rust.
    Rust,
    /// POSIX shell.
    Shell,
    /// Python.
    Python,
}

impl Lang {
    /// Picks a language from a file extension, or `None` for a file the scanner skips.
    #[must_use]
    pub fn from_extension(extension: &str) -> Option<Self> {
        match extension {
            "ts" | "tsx" | "mts" | "cts" | "js" | "jsx" | "mjs" | "cjs" => Some(Self::Script),
            "rs" => Some(Self::Rust),
            "sh" | "bash" | "zsh" => Some(Self::Shell),
            "py" => Some(Self::Python),
            _ => None,
        }
    }

    /// True when a trimmed line is a comment in this language.
    fn is_comment(self, trimmed: &str) -> bool {
        match self {
            Self::Script | Self::Rust => {
                trimmed.starts_with('*') || trimmed.starts_with("//") || trimmed.starts_with("/*")
            }
            Self::Shell | Self::Python => trimmed.starts_with('#'),
        }
    }
}

/// Returns the 1-based line of `shellEmulator: true` in `pnpm-workspace.yaml`, when it is set.
#[must_use]
pub fn shell_emulator_line(workspace_yaml: &str) -> Option<usize> {
    workspace_yaml
        .lines()
        .position(|line| line.trim() == "shellEmulator: true")
        .map(|index| index.saturating_add(1))
}

/// A word of a shell command line.
struct Word {
    /// The word with quotes removed.
    text: String,
    /// True when it holds a `$(` or backtick substitution outside single quotes.
    substitutes: bool,
}

/// Splits a package script into simple commands at `&&`, `||`, `;`, `|` and `&` outside quotes.
fn split_commands(script: &str) -> Vec<Vec<Word>> {
    let mut commands: Vec<Vec<Word>> = Vec::new();
    let mut words: Vec<Word> = Vec::new();
    let mut text = String::new();
    let mut substitutes = false;
    let mut in_word = false;
    let mut quote: Option<char> = None;
    let mut chars = script.chars().peekable();

    while let Some(c) = chars.next() {
        if let Some(open) = quote {
            if c == open {
                quote = None;
            } else {
                if open == '"' && (c == '`' || (c == '$' && chars.peek() == Some(&'('))) {
                    substitutes = true;
                }
                text.push(c);
            }
            continue;
        }
        match c {
            '\'' | '"' => {
                quote = Some(c);
                in_word = true;
            }
            '`' => {
                substitutes = true;
                in_word = true;
                text.push(c);
            }
            '$' => {
                if chars.peek() == Some(&'(') {
                    substitutes = true;
                }
                in_word = true;
                text.push(c);
            }
            ' ' | '\t' | '\n' | ';' | '&' | '|' => {
                if in_word {
                    words.push(Word {
                        text: std::mem::take(&mut text),
                        substitutes,
                    });
                    substitutes = false;
                    in_word = false;
                }
                if matches!(c, ';' | '&' | '|') && !words.is_empty() {
                    commands.push(std::mem::take(&mut words));
                }
            }
            other => {
                in_word = true;
                text.push(other);
            }
        }
    }
    if in_word {
        words.push(Word { text, substitutes });
    }
    if !words.is_empty() {
        commands.push(words);
    }
    commands
}

/// True for `NAME=value`, the form of an inline environment assignment.
fn is_assignment(word: &str) -> bool {
    word.split_once('=').is_some_and(|(name, _)| {
        !name.is_empty()
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            && !name.starts_with(|c: char| c.is_ascii_digit())
    })
}

/// Scans one package script. `emulator` is true when pnpm's shell emulator is on, which makes inline
/// environment assignments portable.
#[must_use]
pub fn scan_package_script(path: &str, line: usize, script: &str, emulator: bool) -> Vec<Finding> {
    let mut found = Vec::new();
    let mut add = |kind: Kind, disposition: Disposition| {
        let mut finding = Finding::open(path, line, kind, script);
        finding.disposition = disposition;
        found.push(finding);
    };

    for words in split_commands(script) {
        let mut rest = words.iter().peekable();
        while rest.peek().is_some_and(|word| is_assignment(&word.text)) {
            let disposition = if emulator {
                Disposition::Covered("pnpm shellEmulator is on".to_owned())
            } else {
                Disposition::Open
            };
            add(Kind::EnvAssign, disposition);
            let _ = rest.next();
        }
        let Some(command) = rest.next() else { continue };
        let name = command.text.as_str();
        if let Some(kind) = classify_command(name) {
            add(kind, Disposition::Open);
        }
        for word in std::iter::once(command).chain(rest) {
            if word.substitutes {
                add(Kind::ShellExpansion, Disposition::Open);
            }
            if let Some(kind) = classify_argument(&word.text) {
                add(kind, Disposition::Open);
            }
        }
    }
    found
}

/// Classifies the command word of a simple command.
fn classify_command(name: &str) -> Option<Kind> {
    if SHELL_BUILTINS.contains(&name) {
        Some(Kind::ShellBuiltin)
    } else if TOOLCHAIN.contains(&name) {
        Some(Kind::DirectToolchain)
    } else if SHELLS.contains(&name)
        || [".sh", ".bash", ".ps1", ".bat", ".cmd"]
            .iter()
            .any(|suffix| name.ends_with(suffix))
    {
        Some(Kind::ShellScript)
    } else if POSIX_UTILITIES.contains(&name) {
        Some(Kind::PosixUtility)
    } else if LINUX_COMMANDS.contains(&name) {
        Some(Kind::LinuxBinary)
    } else if name.starts_with('/') || name.starts_with("./") || name.starts_with("../") {
        Some(Kind::PathCommand)
    } else {
        None
    }
}

/// Classifies one argument: a hard-coded absolute path or a `~` shortcut.
fn classify_argument(word: &str) -> Option<Kind> {
    if word == "/tmp" || word.starts_with("/tmp/") || word.starts_with("/var/tmp") {
        Some(Kind::TmpPath)
    } else if word.starts_with("~/") || word == "~" {
        Some(Kind::TildePath)
    } else if HARDCODED_PREFIXES
        .iter()
        .any(|prefix| word.starts_with(prefix))
    {
        Some(Kind::HardcodedPath)
    } else {
        None
    }
}

/// Reads a `portability-ok: <kind> -- <reason>` comment and returns its reason when it answers `kind`.
fn allow_reason(line: &str, kind: Kind) -> Option<String> {
    let (_, rest) = line.split_once("portability-ok:")?;
    let (named, reason) = rest.split_once(" -- ")?;
    let reason = reason.trim().trim_end_matches("*/").trim();
    (named.trim() == kind.name() && !reason.is_empty()).then(|| reason.to_owned())
}

/// Applies `portability-ok:` comments on the same or the previous line.
fn apply_allowances(findings: &mut [Finding], lines: &[&str]) {
    for finding in findings
        .iter_mut()
        .filter(|finding| finding.disposition == Disposition::Open)
    {
        let index = finding.line.saturating_sub(1);
        let reason = lines
            .get(index)
            .and_then(|line| allow_reason(line, finding.kind))
            .or_else(|| {
                index
                    .checked_sub(1)
                    .and_then(|before| lines.get(before))
                    .and_then(|line| allow_reason(line, finding.kind))
            });
        if let Some(reason) = reason {
            finding.disposition = Disposition::Allowed(reason);
        }
    }
}

/// Scans a git hook. Husky runs hooks with `sh`, which Git for Windows bundles, so shell syntax is fine; the scan
/// looks for bash-only syntax and for programs and paths that are not on every platform.
#[must_use]
pub fn scan_hook(path: &str, text: &str) -> Vec<Finding> {
    let lines: Vec<&str> = text.lines().collect();
    let mut found = Vec::new();

    for (index, raw) in lines.iter().enumerate() {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let line = index.saturating_add(1);
        if [
            "[[",
            "source ",
            "function ",
            "<<<",
            "<(",
            "&>",
            "echo -e",
            "=(",
        ]
        .iter()
        .any(|bash| trimmed.contains(bash))
        {
            found.push(Finding::open(path, line, Kind::Bashism, trimmed));
        }
        for words in split_commands(trimmed) {
            let mut rest = words.iter().skip_while(|word| is_assignment(&word.text));
            let Some(command) = rest.next() else { continue };
            let kind = classify_command(&command.text).filter(|kind| {
                !matches!(
                    kind,
                    Kind::ShellBuiltin | Kind::EnvAssign | Kind::ShellExpansion
                )
            });
            if let Some(kind) = kind {
                found.push(Finding::open(path, line, kind, trimmed));
            }
            for word in std::iter::once(command).chain(rest) {
                if let Some(kind) = classify_argument(&word.text) {
                    found.push(Finding::open(path, line, kind, trimmed));
                }
            }
        }
    }
    apply_allowances(&mut found, &lines);
    found
}

/// True when `line` holds a quoted literal that is `name` alone, or `name` followed by a space (a command line).
fn has_literal(line: &str, name: &str) -> bool {
    ['"', '\'', '`'].iter().any(|quote| {
        line.contains(&format!("{quote}{name}{quote}")) || line.contains(&format!("{quote}{name} "))
    })
}

/// True when a quote character is followed by `prefix`.
fn quoted_prefix(line: &str, prefix: &str) -> bool {
    ['"', '\'', '`']
        .iter()
        .any(|quote| line.contains(&format!("{quote}{prefix}")))
}

/// True when `line` names a directory-like value on the left of a literal `/`.
fn directory_word_before(line: &str, slash_at: usize) -> bool {
    let before = line.get(..slash_at).unwrap_or_default().trim_end();
    let name: String = before
        .chars()
        .rev()
        .take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '.')
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let lower = name.to_lowercase();
    DIRECTORY_WORDS.iter().any(|word| lower.contains(word))
}

/// True when a line builds a path as `${dir}/${name}`, `{dir}/{name}` or `dir + '/' + name`.
fn joins_directory_with_slash(line: &str) -> bool {
    if line.contains("://") || line.contains("http") {
        return false;
    }
    let mut found = false;
    for pattern in ["}/${", "}/{"] {
        for (at, _) in line.match_indices(pattern) {
            // `at` points at the closing brace: the interpolation's name is what precedes it.
            found |= directory_word_before(line, at);
        }
    }
    for pattern in ["+ '/' +", "+ \"/\" +"] {
        for (at, _) in line.match_indices(pattern) {
            found |= directory_word_before(line, at);
        }
    }
    found
}

/// True for a line that reads an operating-system path before splitting or joining it on `/`.
fn handles_os_path(line: &str) -> bool {
    [
        "to_string_lossy",
        ".display()",
        "dirname",
        "import.meta.dir",
        "process.cwd",
        "fileURLToPath",
        "canonicalize",
        "current_dir",
        "__dirname",
        "path.parent",
    ]
    .iter()
    .any(|marker| line.contains(marker))
        && !line.contains("sep")
        && !line.contains("SEPARATOR")
        && !line.contains("replace")
}

/// Reads `HOME` where Windows sets `USERPROFILE`.
fn reads_home(line: &str) -> bool {
    let after = |needle: &str| {
        line.match_indices(needle).any(|(at, _)| {
            line.get(at.saturating_add(needle.len())..)
                .and_then(|rest| rest.chars().next())
                .is_none_or(|next| !(next.is_alphanumeric() || next == '_'))
        })
    };
    after("process.env.HOME")
        || line.contains("env['HOME']")
        || line.contains("env[\"HOME\"]")
        || (has_literal(line, "HOME") && line.contains("env"))
}

/// What the whole file says about the platform, found once per file.
struct FileFacts {
    /// The file branches on the platform somewhere.
    branch: bool,
    /// The file also reads `USERPROFILE` or calls `homedir`.
    home: bool,
    /// The file finds cargo itself, through `$CARGO_HOME` or rust-gate's `runStep`.
    toolchain: bool,
}

/// What the surrounding file says about the platform, shared by every rule of one line.
struct Context<'a> {
    /// Facts about the whole file.
    file: &'a FileFacts,
    /// A platform check sits within three lines above.
    nearby: bool,
}

/// A covered disposition with its reason.
fn covered(reason: &str) -> Disposition {
    Disposition::Covered(reason.to_owned())
}

/// Covered when `condition` holds, else open.
fn covered_if(condition: bool, reason: &str) -> Disposition {
    if condition {
        covered(reason)
    } else {
        Disposition::Open
    }
}

/// Rules about paths and the environment: temporary and absolute paths, `HOME`, `PATH`, slash-joined paths.
fn path_findings(line: &str, lang: Lang, context: &Context<'_>) -> Vec<(Kind, Disposition)> {
    let mut found = Vec::new();
    if ["/tmp", "/var/tmp", "/dev/shm"]
        .iter()
        .any(|dir| quoted_prefix(line, dir))
        || line.contains("$TMPDIR")
    {
        found.push((Kind::TmpPath, Disposition::Open));
    }
    if HARDCODED_PREFIXES
        .iter()
        .any(|prefix| quoted_prefix(line, prefix))
    {
        found.push((Kind::HardcodedPath, Disposition::Open));
    }
    if reads_home(line) {
        found.push((
            Kind::HomeEnv,
            covered_if(
                context.file.home,
                "the file also reads USERPROFILE or calls homedir",
            ),
        ));
    }
    if line.contains("PATH")
        && !line.contains("delimiter")
        && !line.contains("split_paths")
        && [
            "split(':')",
            "split(\":\")",
            "split(':'",
            "join(':')",
            "join(\":\")",
            ":${",
        ]
        .iter()
        .any(|m| line.contains(m))
    {
        found.push((Kind::PathDelimiter, Disposition::Open));
    }
    let splits_os_path = handles_os_path(line)
        && [
            "join('/')",
            "join(\"/\")",
            "split('/')",
            "split(\"/\")",
            "rsplit('/')",
            "rsplit(\"/\")",
            "lastIndexOf('/')",
            "rfind('/')",
        ]
        .iter()
        .any(|m| line.contains(m));
    if joins_directory_with_slash(line) || splits_os_path {
        found.push((Kind::PathJoin, Disposition::Open));
    }
    if lang == Lang::Script && line.contains("\\''") {
        found.push((Kind::PosixQuoting, Disposition::Open));
    }
    found
}

/// Rules about programs: Linux-only binaries, Wine, shells and `.cmd` shims.
fn program_findings(line: &str, lang: Lang, context: &Context<'_>) -> Vec<(Kind, Disposition)> {
    let mut found = Vec::new();
    let file_guard = covered_if(context.file.branch, "the file branches on the platform");
    if LINUX_LITERALS.iter().any(|name| has_literal(line, name)) {
        found.push((
            Kind::LinuxBinary,
            covered_if(
                context.nearby,
                "a platform check sits within three lines above",
            ),
        ));
    }
    if WINE_LITERALS.iter().any(|name| has_literal(line, name)) {
        found.push((Kind::LinuxBinary, file_guard.clone()));
    }
    if SHELL_LITERALS.iter().any(|name| has_literal(line, name))
        || line.contains("shell: true")
        || line.contains("execSync(")
    {
        found.push((Kind::ShellSpawn, Disposition::Open));
    }
    if WINDOWS_SHELL_LITERALS
        .iter()
        .any(|name| has_literal(line, name))
    {
        found.push((Kind::ShellSpawn, file_guard.clone()));
    }
    if lang == Lang::Script
        && TOOLCHAIN_LITERALS
            .iter()
            .any(|name| has_literal(line, name))
    {
        found.push((
            Kind::DirectToolchain,
            covered_if(
                context.file.toolchain,
                "the file finds the toolchain through CARGO_HOME or rust-gate",
            ),
        ));
    }
    if spawns_shimmed_tool(line) {
        found.push((Kind::CmdShim, file_guard));
    }
    found
}

/// Scans one source file. `text` is the whole file; findings come back in line order.
#[must_use]
pub fn scan_source(path: &str, text: &str, lang: Lang) -> Vec<Finding> {
    let lines: Vec<&str> = text.lines().collect();
    let has_branch = |text: &str| PLATFORM_BRANCH.iter().any(|marker| text.contains(marker));
    let file = FileFacts {
        branch: has_branch(text),
        home: text.contains("USERPROFILE") || text.contains("homedir"),
        toolchain: TOOLCHAIN_LOOKUP.iter().any(|marker| text.contains(marker)),
    };
    let mut found = Vec::new();

    for (index, raw) in lines.iter().enumerate() {
        let trimmed = raw.trim();
        if trimmed.is_empty() || lang.is_comment(trimmed) || trimmed.starts_with("#!") {
            continue;
        }
        let nearby = lines
            .get(index.saturating_sub(3)..=index)
            .is_some_and(|window| window.iter().any(|above| has_branch(above)));
        let context = Context {
            file: &file,
            nearby,
        };
        for (kind, disposition) in path_findings(trimmed, lang, &context)
            .into_iter()
            .chain(program_findings(trimmed, lang, &context))
        {
            let mut finding = Finding::open(path, index.saturating_add(1), kind, trimmed);
            finding.disposition = disposition;
            found.push(finding);
        }
    }
    apply_allowances(&mut found, &lines);
    found
}

/// True when Node's `spawn` or Rust's `Command` starts a tool that Windows installs as a `.cmd` shim.
fn spawns_shimmed_tool(line: &str) -> bool {
    if line.contains("Bun.spawn") {
        return false;
    }
    SHIMMED_TOOLS.iter().any(|tool| {
        ["(", "["].iter().any(|open| {
            ['"', '\''].iter().any(|quote| {
                line.contains(&format!("{open}{quote}{tool}{quote}"))
                    || line.contains(&format!("{open} {quote}{tool}{quote}"))
            })
        })
    }) && ["spawn", "Command::new", "execFile"]
        .iter()
        .any(|call| line.contains(call))
}
