//! Cross-platform launcher for the staged v1.17 `botzin.patch.exe` client.
//!
//! Supports both optional local `OpenMASE` launches (`--mode openmase`) and preserved normal offline launches
//! (`--mode offline`, `-mase none`). Follows spec: docs/architecture/reverse-engineering.md#safety and `INV-PLATFORM-005`:
//! - Windows: executes `botzin.patch.exe` directly.
//! - Linux: holds `work/.proton.lock` and runs under `umu-run` (Proton). Wrap externally in `botzin.slice` when
//!   running on a Linux host with the repository systemd slice.
//! - macOS: holds `work/.proton.lock` and runs under `wine`.

use std::env;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

use crate::{Error, Layout};

/// Default lock wait timeout (seconds) when waiting on `work/.proton.lock`.
pub const DEFAULT_LOCK_WAIT_SECS: u64 = 3600;

/// Client launch mode.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LaunchMode {
    /// Optional local `OpenMASE` mode (`-mase <ip>` plus `-prefs base/prefs-openmase.cs`).
    OpenMase,
    /// Preserved normal offline mode (`-mase none`, no `OpenMASE` prefs override).
    Offline,
}

impl LaunchMode {
    /// Parses `"openmase"` or `"offline"`.
    ///
    /// # Errors
    ///
    /// Returns [`Error::Usage`] for any other string.
    pub fn parse(raw: &str) -> Result<Self, Error> {
        match raw {
            "openmase" => Ok(Self::OpenMase),
            "offline" => Ok(Self::Offline),
            other => Err(Error::Usage(format!(
                "invalid --mode `{other}` (expected `openmase` or `offline`)"
            ))),
        }
    }

    /// Canonical CLI string.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::OpenMase => "openmase",
            Self::Offline => "offline",
        }
    }
}

/// Host platform selector (separated for deterministic unit testing).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HostOs {
    /// Windows native execution.
    Windows,
    /// Linux Proton (`umu-run`) execution.
    Linux,
    /// macOS Wine execution.
    MacOs,
}

impl HostOs {
    /// Returns the compiled host platform.
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::MacOs
        } else {
            Self::Linux
        }
    }

    /// Printable platform name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Windows => "windows",
            Self::Linux => "linux",
            Self::MacOs => "macos",
        }
    }
}

/// Options for `openmase-local launch`.
#[derive(Clone, Debug)]
pub struct LaunchOptions {
    /// `openmase` (optional) or `offline` (preserved default offline mode).
    pub mode: LaunchMode,
    /// MASE IP address used in `openmase` mode (default `127.0.0.1`).
    pub mase_ip: String,
    /// Language flag passed to `-lang` (default `en-us`).
    pub lang: String,
    /// Optional `-prefs <path>` override; defaults to `base/prefs-openmase.cs` in `openmase` mode and none in `offline`.
    pub prefs: Option<String>,
    /// Optional X11 `DISPLAY` override on Linux.
    pub display: Option<String>,
    /// Optional `WINEPREFIX` override on Linux/macOS.
    pub prefix: Option<PathBuf>,
    /// Optional `PROTONPATH` override on Linux.
    pub proton: Option<PathBuf>,
    /// `umu-run` executable name or path on Linux (default `umu-run`).
    pub umu_run: OsString,
    /// `wine` executable name or path on macOS (default `wine`).
    pub wine: OsString,
    /// Lock wait timeout for `work/.proton.lock` in seconds.
    pub lock_wait_secs: u64,
    /// When true, prints the planned command and environment without launching the game.
    pub dry_run: bool,
}

impl Default for LaunchOptions {
    fn default() -> Self {
        Self {
            mode: LaunchMode::OpenMase,
            mase_ip: "127.0.0.1".to_owned(),
            lang: "en-us".to_owned(),
            prefs: None,
            display: None,
            prefix: None,
            proton: None,
            umu_run: OsString::from("umu-run"),
            wine: OsString::from("wine"),
            lock_wait_secs: DEFAULT_LOCK_WAIT_SECS,
            dry_run: false,
        }
    }
}

/// Concrete launch plan built from [`LaunchOptions`] and [`HostOs`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaunchPlan {
    /// Target host OS.
    pub host_os: HostOs,
    /// Program to execute (`botzin.patch.exe`, `umu-run`, or `wine`).
    pub program: OsString,
    /// Command arguments.
    pub args: Vec<OsString>,
    /// Working directory (`<out>/game`).
    pub cwd: PathBuf,
    /// Environment variables to set.
    pub env_set: Vec<(String, OsString)>,
    /// Environment variables to remove.
    pub env_remove: Vec<String>,
    /// Lock file to hold exclusively during execution (`work/.proton.lock` on Linux/macOS, `None` on Windows).
    pub lock_file: Option<PathBuf>,
}

/// Builds the Torque CLI arguments for `botzin.patch.exe`.
#[must_use]
pub fn game_args(options: &LaunchOptions) -> Vec<OsString> {
    let (mase_arg, default_prefs) = match options.mode {
        LaunchMode::OpenMase => (options.mase_ip.as_str(), Some("base/prefs-openmase.cs")),
        LaunchMode::Offline => ("none", None),
    };
    let mut args = vec![
        OsString::from("-mase"),
        OsString::from(mase_arg),
        OsString::from("-windowed"),
        OsString::from("-lang"),
        OsString::from(&options.lang),
    ];
    let effective_prefs = options.prefs.as_deref().or(default_prefs);
    if let Some(prefs) = effective_prefs {
        args.push(OsString::from("-prefs"));
        args.push(OsString::from(prefs));
    }
    args
}

/// Returns the user's home directory from `HOME` or `USERPROFILE`.
#[must_use]
pub fn user_home() -> Option<PathBuf> {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// Discovers a Proton installation directory from `--proton`, `PROTONPATH`, or Steam's `compatibilitytools.d`.
#[must_use]
pub fn discover_proton_path(override_path: Option<&Path>) -> Option<PathBuf> {
    if let Some(path) = override_path {
        return Some(path.to_path_buf());
    }
    if let Some(env_path) = env::var_os("PROTONPATH")
        && !env_path.is_empty()
    {
        return Some(PathBuf::from(env_path));
    }
    let home = user_home()?;
    let compat_dir = home
        .join(".steam")
        .join("steam")
        .join("compatibilitytools.d");
    let entries = fs::read_dir(compat_dir).ok()?;
    let mut candidates: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("GE-Proton") || n.starts_with("UMU-Proton"))
        })
        .collect();
    candidates.sort();
    candidates.pop()
}

/// Builds a [`LaunchPlan`] for the given `host_os`.
#[must_use]
pub fn build_plan(layout: &Layout, options: &LaunchOptions, host_os: HostOs) -> LaunchPlan {
    let exe = layout.game_exe();
    let cwd = layout.game_dir();
    let g_args = game_args(options);

    match host_os {
        HostOs::Windows => LaunchPlan {
            host_os,
            program: exe.into_os_string(),
            args: g_args,
            cwd,
            env_set: Vec::new(),
            env_remove: Vec::new(),
            lock_file: None,
        },
        HostOs::MacOs => {
            let prefix = options
                .prefix
                .clone()
                .or_else(|| env::var_os("WINEPREFIX").map(PathBuf::from))
                .unwrap_or_else(|| layout.default_prefix());
            let mut args = Vec::with_capacity(1 + g_args.len());
            args.push(exe.into_os_string());
            args.extend(g_args);
            LaunchPlan {
                host_os,
                program: options.wine.clone(),
                args,
                cwd,
                env_set: vec![("WINEPREFIX".to_owned(), prefix.into_os_string())],
                env_remove: Vec::new(),
                lock_file: Some(layout.proton_lock()),
            }
        }
        HostOs::Linux => {
            let prefix = options
                .prefix
                .clone()
                .or_else(|| env::var_os("WINEPREFIX").map(PathBuf::from))
                .unwrap_or_else(|| layout.default_prefix());
            let mut env_set = vec![
                ("WINEPREFIX".to_owned(), prefix.into_os_string()),
                ("GAMEID".to_owned(), OsString::from("0")),
                ("UMU_RUNTIME_UPDATE".to_owned(), OsString::from("0")),
                ("PROTONFIXES_DISABLE".to_owned(), OsString::from("1")),
            ];
            if let Some(proton) = discover_proton_path(options.proton.as_deref()) {
                env_set.push(("PROTONPATH".to_owned(), proton.into_os_string()));
            }
            if let Some(display) = options.display.clone().or_else(|| env::var("DISPLAY").ok()) {
                env_set.push(("DISPLAY".to_owned(), OsString::from(display)));
            }

            let mut umu_args = Vec::with_capacity(1 + g_args.len());
            umu_args.push(exe.into_os_string());
            umu_args.extend(g_args);

            LaunchPlan {
                host_os,
                program: options.umu_run.clone(),
                args: umu_args,
                cwd,
                env_set,
                env_remove: vec!["WAYLAND_DISPLAY".to_owned()],
                lock_file: Some(layout.proton_lock()),
            }
        }
    }
}

/// Acquires an exclusive lock on `path` (interoperable with `flock(1)` on Unix) within `wait`.
///
/// # Errors
///
/// Returns [`Error::LockTimeout`] if the lock remains busy, or [`Error::Io`] on filesystem failure.
pub fn acquire_lock(path: &Path, wait: Duration) -> Result<File, Error> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| Error::io(parent, e))?;
    }
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)
        .map_err(|e| Error::io(path, e))?;
    let started = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::WouldBlock) if started.elapsed() < wait => {
                thread::sleep(Duration::from_millis(50));
            }
            Err(TryLockError::WouldBlock) => {
                return Err(Error::LockTimeout {
                    path: path.display().to_string(),
                    secs: wait.as_secs(),
                });
            }
            Err(TryLockError::Error(err)) => return Err(Error::io(path, err)),
        }
    }
}

/// Validates staged files, builds the [`LaunchPlan`], and executes it unless `options.dry_run` is true.
///
/// # Errors
///
/// Fails when `<out>/game/botzin.patch.exe` is missing, lock acquisition times out, or spawning fails.
pub fn execute_launch(
    layout: &Layout,
    options: &LaunchOptions,
) -> Result<(LaunchPlan, Option<i32>), Error> {
    if !layout.game_exe().is_file() {
        return Err(Error::MissingInput {
            path: layout.rel(&layout.game_exe()),
            hint: "run `openmase-local stage` first to stage the game copy under work/".to_owned(),
        });
    }
    let host_os = HostOs::current();
    let plan = build_plan(layout, options, host_os);
    if options.dry_run {
        return Ok((plan, None));
    }

    let _lock_guard = if let Some(lock_path) = &plan.lock_file {
        Some(acquire_lock(
            lock_path,
            Duration::from_secs(options.lock_wait_secs),
        )?)
    } else {
        None
    };

    if let Some((_, prefix_val)) = plan.env_set.iter().find(|(key, _)| key == "WINEPREFIX") {
        let prefix_path = PathBuf::from(prefix_val);
        fs::create_dir_all(&prefix_path).map_err(|e| Error::io(&prefix_path, e))?;
    }

    let mut cmd = Command::new(&plan.program);
    let _ = cmd.args(&plan.args).current_dir(&plan.cwd);
    for (key, value) in &plan.env_set {
        let _ = cmd.env(key, value);
    }
    for key in &plan.env_remove {
        let _ = cmd.env_remove(key);
    }
    let status = cmd.status().map_err(|source| Error::Spawn {
        program: plan.program.to_string_lossy().into_owned(),
        source,
    })?;
    Ok((plan, Some(status.code().unwrap_or(1))))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use crate::Layout;

    use super::{HostOs, LaunchMode, LaunchOptions, build_plan, game_args};

    /// `OpenMASE` mode passes `-mase <ip>` and `-prefs base/prefs-openmase.cs`; offline mode passes `-mase none` only.
    #[test]
    fn game_args_preserve_offline_mode() {
        let om = game_args(&LaunchOptions::default());
        let om_text: Vec<String> = om
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            om_text,
            [
                "-mase",
                "127.0.0.1",
                "-windowed",
                "-lang",
                "en-us",
                "-prefs",
                "base/prefs-openmase.cs"
            ]
        );

        let off = game_args(&LaunchOptions {
            mode: LaunchMode::Offline,
            ..LaunchOptions::default()
        });
        let off_text: Vec<String> = off
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        assert_eq!(off_text, ["-mase", "none", "-windowed", "-lang", "en-us"]);
    }

    /// Windows executes `botzin.patch.exe` directly; Linux uses `umu-run` and `work/.proton.lock`;
    /// macOS uses `wine` and `work/.proton.lock` (spec: docs/architecture/reverse-engineering.md#safety, `INV-PLATFORM-005`).
    #[test]
    fn plans_follow_platform_rules() {
        let Ok(layout) = Layout::default_for(&PathBuf::from("repo")) else {
            return;
        };
        let opts = LaunchOptions {
            prefix: Some(PathBuf::from("repo/work/openmase-local/proton-prefix")),
            proton: Some(PathBuf::from("proton-dir")),
            display: Some(":0".to_owned()),
            ..LaunchOptions::default()
        };

        let win = build_plan(&layout, &opts, HostOs::Windows);
        assert_eq!(win.program, layout.game_exe().into_os_string());
        assert!(win.lock_file.is_none());

        let lin = build_plan(&layout, &opts, HostOs::Linux);
        assert_eq!(lin.program, "umu-run");
        assert_eq!(lin.lock_file, Some(layout.proton_lock()));
        assert!(lin.env_remove.contains(&"WAYLAND_DISPLAY".to_owned()));

        let mac = build_plan(&layout, &opts, HostOs::MacOs);
        assert_eq!(mac.program, "wine");
        assert_eq!(mac.lock_file, Some(layout.proton_lock()));
    }
}
