//! Cross-platform `OpenMASE` server status probes and start/stop/foreground lifecycle.
//!
//! Uses non-intrusive loopback bind checks (matching `tooling/trace-capture`) so status probes work on Windows, Linux
//! and macOS without spawning `ss` or `lsof` (`INV-PLATFORM-005`).

use std::fs::{self, OpenOptions};
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener, UdpSocket};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::db::{DbCounts, query_counts};
use crate::{Error, Layout};

/// MASE TCP port (login, user boot, avatar, shop).
pub const MASE_PORT: u16 = 33600;
/// Buddy TCP port (buddy list and chat).
pub const BUDDY_PORT: u16 = 33650;
/// `HackBuster` keepalive TCP port.
pub const HB_PORT: u16 = 27999;
/// Master / server-list UDP port.
pub const SERVERLIST_PORT: u16 = 28002;

/// Protocol of a listened port.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Proto {
    /// TCP listener.
    Tcp,
    /// UDP listener.
    Udp,
}

impl Proto {
    /// Printable uppercase protocol label.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Tcp => "TCP",
            Self::Udp => "UDP",
        }
    }
}

/// Presence state of an expected file or directory on disk.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Presence {
    /// Item exists on disk.
    Present,
    /// Item is missing.
    Missing,
}

impl Presence {
    /// Maps a boolean existence check to [`Presence`].
    #[must_use]
    pub const fn from_bool(present: bool) -> Self {
        if present {
            Self::Present
        } else {
            Self::Missing
        }
    }

    /// True when the item exists on disk.
    #[must_use]
    pub const fn is_present(self) -> bool {
        matches!(self, Self::Present)
    }

    /// Printable `"yes"` or `"no"` label.
    #[must_use]
    pub const fn yes_no(self) -> &'static str {
        match self {
            Self::Present => "yes",
            Self::Missing => "no",
        }
    }
}

/// Status of one `OpenMASE` network listener.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PortState {
    /// Human-readable service name.
    pub service: &'static str,
    /// Transport protocol.
    pub proto: Proto,
    /// Port number.
    pub port: u16,
    /// True when a local listener is currently bound on this port.
    pub listening: bool,
}

/// Complete read-only status snapshot of the local `OpenMASE` runtime.
#[derive(Clone, Debug)]
pub struct RuntimeStatus {
    /// Whether `vendor/Botzin.OpenMASE/src` exists.
    pub vendor_openmase: Presence,
    /// Whether `vendor/Botzin!!!` install + patch directories exist.
    pub vendor_game: Presence,
    /// Whether `<out>/bin/openmase[.exe]` exists.
    pub binary_present: Presence,
    /// Whether `<out>/server/.env` exists.
    pub env_present: Presence,
    /// Whether `<out>/server/botzin.db` exists.
    pub db_present: Presence,
    /// Row counts when `botzin.db` exists and `sqlite3` is available.
    pub db_counts: Option<DbCounts>,
    /// Whether `<out>/game/botzin.patch.exe` exists.
    pub game_present: Presence,
    /// Whether `<out>/game/base/prefs-openmase.cs` exists.
    pub prefs_present: Presence,
    /// PID recorded in `<out>/server/openmase.pid`, if present.
    pub recorded_pid: Option<u32>,
    /// Listener states for all four `OpenMASE` ports.
    pub ports: [PortState; 4],
}

impl RuntimeStatus {
    /// True when all four `OpenMASE` ports are currently bound.
    #[must_use]
    pub fn all_ports_listening(&self) -> bool {
        self.ports.iter().all(|port| port.listening)
    }

    /// True when every staged runtime artifact is present on disk.
    #[must_use]
    pub const fn runtime_staged(&self) -> bool {
        self.binary_present.is_present()
            && self.env_present.is_present()
            && self.db_present.is_present()
            && self.game_present.is_present()
            && self.prefs_present.is_present()
    }
}

/// Outcome of [`start_server`].
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StartOutcome {
    /// True when `OpenMASE` was already listening before this call.
    pub already_running: bool,
    /// Server PID when known.
    pub pid: Option<u32>,
}

/// Non-intrusively checks whether a local TCP listener holds `port`.
#[must_use]
pub fn tcp_listening(port: u16) -> bool {
    let addrs: [IpAddr; 2] = [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()];
    addrs.iter().any(|ip| {
        TcpListener::bind((*ip, port)).is_err_and(|err| err.kind() == io::ErrorKind::AddrInUse)
    })
}

/// Non-intrusively checks whether a local UDP listener holds `port`.
#[must_use]
pub fn udp_listening(port: u16) -> bool {
    let addrs: [IpAddr; 2] = [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()];
    addrs.iter().any(|ip| {
        UdpSocket::bind((*ip, port)).is_err_and(|err| err.kind() == io::ErrorKind::AddrInUse)
    })
}

/// Probes all four `OpenMASE` ports without sending network traffic.
#[must_use]
pub fn probe_ports() -> [PortState; 4] {
    [
        PortState {
            service: "MASE",
            proto: Proto::Tcp,
            port: MASE_PORT,
            listening: tcp_listening(MASE_PORT),
        },
        PortState {
            service: "Buddy",
            proto: Proto::Tcp,
            port: BUDDY_PORT,
            listening: tcp_listening(BUDDY_PORT),
        },
        PortState {
            service: "HackBuster",
            proto: Proto::Tcp,
            port: HB_PORT,
            listening: tcp_listening(HB_PORT),
        },
        PortState {
            service: "ServerList",
            proto: Proto::Udp,
            port: SERVERLIST_PORT,
            listening: udp_listening(SERVERLIST_PORT),
        },
    ]
}

/// Collects a read-only status snapshot without modifying any files or processes.
#[must_use]
pub fn status(layout: &Layout) -> RuntimeStatus {
    let db_path = layout.db_path();
    let db_exists = db_path.is_file();
    let db_counts = if db_exists {
        query_counts(&db_path).ok()
    } else {
        None
    };
    let recorded_pid = fs::read_to_string(layout.pid_path())
        .ok()
        .and_then(|text| text.trim().parse::<u32>().ok());
    RuntimeStatus {
        vendor_openmase: Presence::from_bool(
            layout.vendor_openmase_src().is_dir() && layout.vendor_items_sql().is_file(),
        ),
        vendor_game: Presence::from_bool(
            layout.vendor_game_install().is_dir() && layout.vendor_patch_install().is_dir(),
        ),
        binary_present: Presence::from_bool(layout.server_bin().is_file()),
        env_present: Presence::from_bool(layout.server_env().is_file()),
        db_present: Presence::from_bool(db_exists),
        db_counts,
        game_present: Presence::from_bool(layout.game_exe().is_file()),
        prefs_present: Presence::from_bool(layout.prefs_openmase().is_file()),
        recorded_pid,
        ports: probe_ports(),
    }
}

/// Validates that the staged server binary, `.env` and `botzin.db` exist before running the server.
fn ensure_server_inputs(layout: &Layout) -> Result<(), Error> {
    if !layout.server_bin().is_file() {
        return Err(Error::MissingInput {
            path: layout.rel(&layout.server_bin()),
            hint: "run `openmase-local stage` or `openmase-local build` first".to_owned(),
        });
    }
    if !layout.server_env().is_file() {
        return Err(Error::MissingInput {
            path: layout.rel(&layout.server_env()),
            hint: "run `openmase-local stage` first to copy .env.example".to_owned(),
        });
    }
    if !layout.db_path().is_file() {
        return Err(Error::MissingInput {
            path: layout.rel(&layout.db_path()),
            hint: "run `openmase-local init-db` or `openmase-local stage` first".to_owned(),
        });
    }
    Ok(())
}

/// Spawns the server directly with `stdin=null` and stdout/stderr appended to `log_path`.
fn spawn_direct_server(layout: &Layout, log_path: &Path) -> Result<Option<u32>, Error> {
    let log_out = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)
        .map_err(|e| Error::io(log_path, e))?;
    let log_err = log_out.try_clone().map_err(|e| Error::io(log_path, e))?;
    let child = Command::new(layout.server_bin())
        .current_dir(layout.server_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::from(log_out))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|source| Error::Spawn {
            program: layout.rel(&layout.server_bin()),
            source,
        })?;
    let child_pid = child.id();
    fs::write(layout.pid_path(), format!("{child_pid}\n"))
        .map_err(|e| Error::io(&layout.pid_path(), e))?;
    Ok(Some(child_pid))
}

/// Starts `OpenMASE` in the background (idempotent) and waits up to `wait_secs` for all four ports.
///
/// Spawns `<out>/bin/openmase[.exe]` directly with `stdin=null` and stdout/stderr appended to
/// `<out>/logs/openmase.log`. On Linux, wrap the CLI externally in `botzin.slice` when running under a host scope.
///
/// # Errors
///
/// Fails when required runtime files are missing, spawning fails, or the ports do not bind in time.
pub fn start_server(layout: &Layout, wait_secs: u64) -> Result<StartOutcome, Error> {
    ensure_server_inputs(layout)?;
    if probe_ports().iter().all(|port| port.listening) {
        let pid = fs::read_to_string(layout.pid_path())
            .ok()
            .and_then(|text| text.trim().parse::<u32>().ok());
        return Ok(StartOutcome {
            already_running: true,
            pid,
        });
    }

    let log_path = layout.log_path();
    if let Some(parent) = log_path.parent() {
        fs::create_dir_all(parent).map_err(|e| Error::io(parent, e))?;
    }
    fs::write(&log_path, b"").map_err(|e| Error::io(&log_path, e))?;

    let pid = spawn_direct_server(layout, &log_path)?;

    let deadline = Instant::now() + Duration::from_secs(wait_secs.max(1));
    while Instant::now() < deadline {
        if probe_ports().iter().all(|port| port.listening) {
            return Ok(StartOutcome {
                already_running: false,
                pid,
            });
        }
        thread::sleep(Duration::from_millis(100));
    }

    Err(Error::ServerReadyTimeout {
        secs: wait_secs,
        log: layout.rel(&log_path),
    })
}

/// Runs `OpenMASE` in the foreground inside `<out>/server` with `stdin=null`.
///
/// # Errors
///
/// Fails when inputs are missing or the binary cannot start.
pub fn run_server_foreground(layout: &Layout) -> Result<i32, Error> {
    ensure_server_inputs(layout)?;
    let status = Command::new(layout.server_bin())
        .current_dir(layout.server_dir())
        .stdin(Stdio::null())
        .status()
        .map_err(|source| Error::Spawn {
            program: layout.rel(&layout.server_bin()),
            source,
        })?;
    Ok(status.code().unwrap_or(1))
}

/// Stops the local `OpenMASE` server via its recorded PID and clears `openmase.pid`.
///
/// # Errors
///
/// Fails only if `openmase.pid` cannot be removed when present.
pub fn stop_server(layout: &Layout) -> Result<(), Error> {
    let pid_path = layout.pid_path();
    if let Ok(text) = fs::read_to_string(&pid_path) {
        if let Ok(pid) = text.trim().parse::<u32>() {
            terminate_pid(pid);
        }
        let _ = fs::remove_file(&pid_path);
    }
    Ok(())
}

/// Sends a termination signal to `pid` using the platform's process control command.
fn terminate_pid(pid: u32) {
    if cfg!(windows) {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    } else {
        let _ = Command::new("kill")
            .arg(pid.to_string())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

#[cfg(test)]
mod tests {
    use std::net::{Ipv4Addr, TcpListener, UdpSocket};

    use super::{Proto, tcp_listening, udp_listening};

    /// Loopback bind probes detect active TCP and UDP listeners without sending traffic.
    #[test]
    fn loopback_probes_detect_bound_ports() {
        let Ok(tcp) = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)) else {
            return;
        };
        if let Ok(addr) = tcp.local_addr() {
            assert!(tcp_listening(addr.port()));
        }
        let Ok(udp) = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)) else {
            return;
        };
        if let Ok(addr) = udp.local_addr() {
            assert!(udp_listening(addr.port()));
        }
        assert_eq!(Proto::Tcp.as_str(), "TCP");
        assert_eq!(Proto::Udp.as_str(), "UDP");
    }
}
