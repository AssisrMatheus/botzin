//! Scans the repository's package scripts, git hooks, lint-staged configuration and tool sources for constructs
//! that run on one operating system only (T-025, INV-PLATFORM-005).
//!
//! Every hit is a [`Finding`] with a repository-relative path, a 1-based line and a [`Kind`]. A finding is
//! [`Disposition::Open`] until it is fixed, answered by a `portability-ok: <kind> -- <reason>` comment, covered by
//! a mitigation the scanner can see (pnpm's shell emulator, a platform branch in the file) or tracked by a task in
//! the known-findings file. Only open findings, and tracked entries that no longer match, fail the scan.
//!
//! The rules are text heuristics, not a parser: they favour a short list of real hits over completeness, and each
//! rule names the fix in [`Kind::fix`].

mod known;
mod report;
mod rules;
mod scan;

pub use known::{Stale, apply_known};
pub use report::{Report, render};
pub use rules::{Lang, scan_hook, scan_package_script, scan_source, shell_emulator_line};
pub use scan::{FileCounts, Scan, ScanError, scan_repo};

/// One class of construct that ties a piece of the repository to one operating system.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum Kind {
    /// A bash-only construct (`[[`, `source`, arrays, process substitution) in a script run by `sh`.
    Bashism,
    /// A `cmd`, `powershell` or POSIX shell started from code, or `exec`-style string commands.
    ShellSpawn,
    /// A `.sh`, `.bash`, `.zsh`, `.ps1` or `.bat` file, or a script that starts one.
    ShellScript,
    /// A shell builtin (`cd`, `export`, `source`, `test`) as a package-script command.
    ShellBuiltin,
    /// A POSIX utility (`rm`, `cp`, `grep`, `sed`, `curl`) as a command.
    PosixUtility,
    /// `cargo`, `rustc`, `rustup` or `emcc` called by name, which needs the toolchain on `PATH`.
    DirectToolchain,
    /// `VAR=value command` in a package script, which only a POSIX shell understands.
    EnvAssign,
    /// A `$(...)` or backtick substitution in a script.
    ShellExpansion,
    /// A `~` home shortcut in a path.
    TildePath,
    /// A command word that is itself a path.
    PathCommand,
    /// An absolute POSIX or Windows path in code (`/home`, `/usr`, `/proc`, `C:\`).
    HardcodedPath,
    /// A hard-coded temporary directory (`/tmp`, `/var/tmp`, `/dev/shm`, `$TMPDIR`).
    TmpPath,
    /// A binary that exists on one operating system only (`setsid`, `sha256sum`, `wine`, `cmd`).
    LinuxBinary,
    /// `HOME` read where Windows sets `USERPROFILE`.
    HomeEnv,
    /// `PATH` split or joined on `:`, which is `;` on Windows.
    PathDelimiter,
    /// A tool such as `pnpm` or `npm` spawned by name, which is a `.cmd` shim on Windows.
    CmdShim,
    /// An operating-system path built or split with a literal `/`.
    PathJoin,
    /// The POSIX `'\''` quoting idiom in JavaScript.
    PosixQuoting,
}

impl Kind {
    /// Every kind, in report order.
    pub const ALL: [Self; 18] = [
        Self::Bashism,
        Self::ShellSpawn,
        Self::ShellScript,
        Self::ShellBuiltin,
        Self::PosixUtility,
        Self::DirectToolchain,
        Self::EnvAssign,
        Self::ShellExpansion,
        Self::TildePath,
        Self::PathCommand,
        Self::HardcodedPath,
        Self::TmpPath,
        Self::LinuxBinary,
        Self::HomeEnv,
        Self::PathDelimiter,
        Self::CmdShim,
        Self::PathJoin,
        Self::PosixQuoting,
    ];

    /// The kebab-case name used in reports, `portability-ok:` comments and the known-findings file.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Bashism => "bashism",
            Self::ShellSpawn => "shell-spawn",
            Self::ShellScript => "shell-script",
            Self::ShellBuiltin => "shell-builtin",
            Self::PosixUtility => "posix-utility",
            Self::DirectToolchain => "direct-toolchain",
            Self::EnvAssign => "env-assign",
            Self::ShellExpansion => "shell-expansion",
            Self::TildePath => "tilde-path",
            Self::PathCommand => "path-command",
            Self::HardcodedPath => "hardcoded-path",
            Self::TmpPath => "tmp-path",
            Self::LinuxBinary => "linux-binary",
            Self::HomeEnv => "home-env",
            Self::PathDelimiter => "path-delimiter",
            Self::CmdShim => "cmd-shim",
            Self::PathJoin => "path-join",
            Self::PosixQuoting => "posix-quoting",
        }
    }

    /// Parses a name produced by [`Kind::name`].
    #[must_use]
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.name() == name)
    }

    /// The usual fix, one line, for the report.
    #[must_use]
    pub const fn fix(self) -> &'static str {
        match self {
            Self::Bashism => "write POSIX sh, or move the logic into a Rust tool",
            Self::ShellSpawn => "spawn the program directly with an argument list, no shell",
            Self::ShellScript => "replace the script with a Rust or Node launcher",
            Self::ShellBuiltin => {
                "move the step into the program, or set the working directory in the launcher"
            }
            Self::PosixUtility => "use a Node or Rust equivalent (node:fs, std::fs) in a launcher",
            Self::DirectToolchain => {
                "call it through `rust-gate cargo ...`, which finds $CARGO_HOME/bin"
            }
            Self::EnvAssign => {
                "set `shellEmulator: true` in pnpm-workspace.yaml, or set the variable in a launcher"
            }
            Self::ShellExpansion => "compute the value in a launcher instead of the shell",
            Self::TildePath => "resolve the home directory with os.homedir() or dirs",
            Self::PathCommand => "call the program by name through a package bin",
            Self::HardcodedPath => {
                "derive the path from the repository root, the home directory or an argument"
            }
            Self::TmpPath => "use os.tmpdir() or std::env::temp_dir()",
            Self::LinuxBinary => {
                "branch on the platform, or replace it with a Node or Rust implementation"
            }
            Self::HomeEnv => {
                "use os.homedir() or std::env::home_dir-style lookup that reads USERPROFILE on Windows"
            }
            Self::PathDelimiter => "use node:path delimiter or std::env::split_paths",
            Self::CmdShim => {
                "resolve the shim (`pnpm.cmd` on Windows) or run the tool through `pnpm exec`"
            }
            Self::PathJoin => "build the path with node:path join or Path::join",
            Self::PosixQuoting => {
                "quote with the quote character the value lacks, or pass an argument list"
            }
        }
    }
}

/// What became of a [`Finding`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Disposition {
    /// Not fixed, not answered, not tracked: it fails the scan.
    Open,
    /// A mitigation the scanner can see makes the construct portable; the reason says which.
    Covered(String),
    /// A `portability-ok:` comment answers it; the reason is the comment's.
    Allowed(String),
    /// The known-findings file names the task that will fix it.
    Tracked(String),
}

/// One hit of one rule.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Finding {
    /// Repository-relative path with `/` separators.
    pub path: String,
    /// 1-based line.
    pub line: usize,
    /// Which rule fired.
    pub kind: Kind,
    /// The offending text, trimmed and cut to a readable length.
    pub text: String,
    /// Whether the finding still counts against the scan.
    pub disposition: Disposition,
}

impl Finding {
    /// Builds an open finding with the text cut for display.
    #[must_use]
    pub fn open(path: &str, line: usize, kind: Kind, text: &str) -> Self {
        Self {
            path: path.to_owned(),
            line,
            kind,
            text: text.trim().chars().take(100).collect(),
            disposition: Disposition::Open,
        }
    }
}

#[cfg(test)]
mod tests;
