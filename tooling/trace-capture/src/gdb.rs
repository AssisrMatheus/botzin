//! A GDB process driven over pipes, connected to the `WineDbg` GDB proxy that debugs the game under Proton.
//!
//! Commands are written to GDB's standard input, each followed by an `echo` marker; output is read until the
//! marker comes back. The session only reads memory and sets breakpoints, except for [`Gdb::evaluate`], whose
//! writes are returned to the caller for the provenance list.

use std::ffi::OsStr;
use std::fmt::Write as _;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use crate::addr;
use crate::recorder::{CaptureError, Regs, Target};

/// A write the session made to the debuggee, for the provenance list.
#[derive(Clone, Debug)]
pub struct WriteRec {
    /// Address written.
    pub address: u32,
    /// Bytes written, as lowercase hex.
    pub bytes: String,
    /// The server tick the write ran at, counted by [`crate::capture`]'s tick clock.
    pub tick: u64,
    /// Why; starts with `Con::evaluate` for the injected script.
    pub reason: String,
}

/// One GDB process and its output.
pub struct Gdb {
    /// The GDB process.
    child: Child,
    /// Its standard input.
    stdin: ChildStdin,
    /// Output lines from standard output and standard error.
    lines: Receiver<String>,
    /// Transcript of every line, kept as provenance.
    log: File,
    /// Counter that makes each marker unique.
    serial: u32,
    /// How long to wait for the debuggee to stop.
    idle: Duration,
}

/// Maps an I/O error to a debugger error.
fn io(error: &std::io::Error) -> CaptureError {
    CaptureError::Debugger(error.to_string())
}

impl Gdb {
    /// Starts GDB, selects the 32-bit architecture and connects to the proxy on `port`.
    ///
    /// # Errors
    ///
    /// Returns an error when GDB cannot start or the connection fails.
    pub fn start(
        gdb: &OsStr,
        port: u16,
        exe: &Path,
        log: &Path,
        idle: Duration,
    ) -> Result<Self, CaptureError> {
        let mut child = Command::new(gdb)
            .args(["-q", "-nx"])
            .arg(exe)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let (sender, lines) = mpsc::channel();
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| CaptureError::Debugger("no stdin".into()))?;
        if let Some(out) = child.stdout.take() {
            let sender = sender.clone();
            let _ = thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    if sender.send(line).is_err() {
                        break;
                    }
                }
            });
        }
        if let Some(err) = child.stderr.take() {
            let _ = thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    if sender.send(format!("E: {line}")).is_err() {
                        break;
                    }
                }
            });
        }
        let mut session = Self {
            child,
            stdin,
            lines,
            log: File::create(log)?,
            serial: 0,
            idle,
        };
        for command in [
            "set pagination off",
            "set confirm off",
            "set width 0",
            "set height 0",
            "set debuginfod enabled off",
            "set architecture i386",
            "set auto-solib-add off",
        ] {
            let _ = session.run(command, Duration::from_secs(30))?;
        }
        let _ = session.run(
            &format!("target remote 127.0.0.1:{port}"),
            Duration::from_secs(120),
        )?;
        Ok(session)
    }

    /// Sends one command and returns its output lines.
    fn run(&mut self, command: &str, timeout: Duration) -> Result<Vec<String>, CaptureError> {
        self.serial += 1;
        let marker = format!("@@END{}", self.serial);
        writeln!(self.stdin, "{command}\necho {marker}\\n").map_err(|e| io(&e))?;
        self.stdin.flush().map_err(|e| io(&e))?;
        let deadline = Instant::now() + timeout;
        let mut out = Vec::new();
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(left.min(Duration::from_secs(1))) {
                Ok(line) => {
                    writeln!(self.log, "{line}")?;
                    if line.contains(&marker) {
                        return Ok(out);
                    }
                    out.push(line);
                }
                Err(RecvTimeoutError::Timeout) if Instant::now() < deadline => {}
                Err(_) => {
                    return Err(CaptureError::Debugger(format!(
                        "no answer to `{command}` (timeout or GDB exited)"
                    )));
                }
            }
        }
    }

    /// Sets a persistent breakpoint at `address`.
    ///
    /// # Errors
    ///
    /// Returns an error when GDB does not answer.
    pub fn breakpoint(&mut self, address: u32) -> Result<(), CaptureError> {
        self.run(&format!("break *0x{address:x}"), Duration::from_secs(30))
            .map(|_| ())
    }

    /// Sets a one-shot breakpoint at `address`.
    ///
    /// # Errors
    ///
    /// Returns an error when GDB does not answer.
    pub fn tbreak(&mut self, address: u32) -> Result<(), CaptureError> {
        self.run(&format!("tbreak *0x{address:x}"), Duration::from_secs(30))
            .map(|_| ())
    }

    /// Resumes the debuggee and returns the registers at the next stop.
    ///
    /// # Errors
    ///
    /// Returns an error when nothing stops within the idle time or the debuggee exits.
    pub fn resume(&mut self) -> Result<Regs, CaptureError> {
        let idle = self.idle;
        let lines = self.run(
            "continue\nprintf \"@@REGS %x %x %x %x\\n\", $pc, $ecx, $esp, $eax",
            idle,
        )?;
        let regs = lines
            .iter()
            .find_map(|line| line.split_once("@@REGS ").map(|(_, rest)| rest.to_owned()))
            .ok_or_else(|| CaptureError::Debugger(format!("debuggee did not stop: {lines:?}")))?;
        let parsed: Vec<u32> = regs
            .split_whitespace()
            .filter_map(|t| u32::from_str_radix(t, 16).ok())
            .collect();
        match parsed.as_slice() {
            [pc, ecx, esp, eax] => Ok(Regs {
                pc: *pc,
                ecx: *ecx,
                esp: *esp,
                eax: *eax,
            }),
            _ => Err(CaptureError::Debugger(format!(
                "unreadable registers: {regs}"
            ))),
        }
    }

    /// Resumes the debuggee and runs `script` (GDB commands) at the next stop, returning every output line.
    ///
    /// One round trip per stop: the stop script reads what the recorder needs while the target is halted. The caller
    /// parses the lines (see [`crate::evrec`]).
    ///
    /// # Errors
    ///
    /// Returns an error when nothing stops within the idle time or the debuggee exits.
    pub fn resume_with(&mut self, script: &str) -> Result<Vec<String>, CaptureError> {
        let idle = self.idle;
        self.run(&format!("continue\n{script}"), idle)
    }

    /// Runs GDB commands without resuming and returns their output lines.
    ///
    /// # Errors
    ///
    /// Returns an error when GDB does not answer.
    pub fn commands(&mut self, script: &str) -> Result<Vec<String>, CaptureError> {
        self.run(script, Duration::from_secs(60))
    }

    /// Like [`Gdb::evaluate`], with every breakpoint disabled while the injected script runs.
    ///
    /// A breakpoint hit inside a function the debugger called would abandon the call. The events the script causes are
    /// therefore not seen at their stops; the caller reads what it needs from memory afterwards.
    ///
    /// # Errors
    ///
    /// Returns an error when GDB cannot call into the game.
    pub fn evaluate_quiet(
        &mut self,
        script: &str,
        tick: u64,
    ) -> Result<(Vec<WriteRec>, Vec<String>), CaptureError> {
        let _ = self.run("disable", Duration::from_secs(30))?;
        let result = self.evaluate(script, tick);
        let _ = self.run("enable", Duration::from_secs(30))?;
        result
    }

    /// Runs script text in the game through `Con::evaluate`, as an injected console command.
    ///
    /// The text is copied into a `Con::getReturnBuffer` buffer, word by word; the writes are returned, stamped with the
    /// server `tick` the caller counted.
    ///
    /// # Errors
    ///
    /// Returns an error when GDB cannot call into the game.
    pub fn evaluate(
        &mut self,
        script: &str,
        tick: u64,
    ) -> Result<(Vec<WriteRec>, Vec<String>), CaptureError> {
        let timeout = Duration::from_secs(60);
        let size = script.len() + 8;
        let call = format!(
            "set $buf = (unsigned int)((char*(*)(unsigned int))0x{:x})({size})",
            addr::RETURN_BUFFER
        );
        let _ = self.run(&call, timeout)?;
        let shown = self.run("printf \"@@BUF %x\\n\", $buf", timeout)?;
        let buffer = shown
            .iter()
            .find_map(|line| {
                line.split_once("@@BUF ")
                    .and_then(|(_, hex)| u32::from_str_radix(hex.trim(), 16).ok())
            })
            .filter(|buffer| *buffer != 0)
            .ok_or_else(|| {
                CaptureError::Debugger("Con::getReturnBuffer returned no buffer".into())
            })?;
        let mut bytes = script.as_bytes().to_vec();
        bytes.resize(size.div_ceil(4) * 4, 0);
        for (index, chunk) in bytes.chunks(4).enumerate() {
            let word = chunk
                .iter()
                .rev()
                .fold(0_u32, |acc, byte| acc << 8 | u32::from(*byte));
            let at = buffer.wrapping_add(u32::try_from(index * 4).unwrap_or(0));
            let _ = self.run(
                &format!("set {{unsigned int}}0x{at:x} = 0x{word:x}"),
                timeout,
            )?;
        }
        let reply = self.run(
            &format!(
                "print ((int(*)(const char*,int,const char*))0x{:x})(0x{buffer:x},0,0)",
                addr::EVALUATE
            ),
            timeout,
        )?;
        let writes = vec![WriteRec {
            address: buffer,
            bytes: bytes.iter().fold(String::new(), |mut hex, byte| {
                let _ = write!(hex, "{byte:02x}");
                hex
            }),
            tick,
            reason: "Con::evaluate injected script text, copied into a Con::getReturnBuffer buffer"
                .into(),
        }];
        Ok((writes, reply))
    }

    /// Kills the debuggee, ends GDB and waits for it.
    pub fn finish(&mut self) {
        let _ = self.run("kill", Duration::from_secs(20));
        let _ = writeln!(self.stdin, "quit");
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Parses the hexadecimal words after the colon of each `x/Nwx` output line.
#[must_use]
pub fn parse_words(lines: &[String]) -> Vec<u32> {
    lines
        .iter()
        .filter_map(|line| line.split_once(':').map(|(_, rest)| rest))
        .flat_map(str::split_whitespace)
        .filter_map(|token| {
            token
                .strip_prefix("0x")
                .and_then(|hex| u32::from_str_radix(hex, 16).ok())
        })
        .collect()
}

/// Extracts the quoted string from an `x/s` output line.
#[must_use]
pub fn parse_string(lines: &[String]) -> Option<String> {
    let line = lines.iter().find(|line| line.contains('"'))?;
    let start = line.find('"')? + 1;
    let end = line.rfind('"')?;
    line.get(start..end).map(str::to_owned)
}

impl Target for Gdb {
    fn words(&mut self, address: u32, count: usize) -> Result<Vec<u32>, CaptureError> {
        let lines = self.run(
            &format!("x/{count}wx 0x{address:x}"),
            Duration::from_secs(30),
        )?;
        if let Some(line) = lines
            .iter()
            .find(|line| line.contains("Cannot access memory"))
        {
            return Err(CaptureError::Debugger(format!(
                "read 0x{address:x}: {line}"
            )));
        }
        let words = parse_words(&lines);
        if words.len() == count {
            Ok(words)
        } else {
            Err(CaptureError::Debugger(format!(
                "read 0x{address:x}: expected {count} words, got {lines:?}"
            )))
        }
    }

    fn cstr(&mut self, address: u32) -> Result<String, CaptureError> {
        let lines = self.run(&format!("x/s 0x{address:x}"), Duration::from_secs(30))?;
        parse_string(&lines)
            .ok_or_else(|| CaptureError::Debugger(format!("read string 0x{address:x}: {lines:?}")))
    }
}

#[cfg(test)]
/// Tests the GDB output parsers.
mod tests {
    use super::{parse_string, parse_words};

    /// Words are read from every line, after the colon, and the address column is ignored.
    #[test]
    fn words_from_x_output() {
        let lines = vec![
            "(gdb) 0x1cf1e4:\t0x41de0866\t0xc39c6419\t0x428da312\t0x00000000".to_owned(),
            "0x1cf1f4 <sym+4>:\t0x00000001".to_owned(),
        ];
        assert_eq!(
            parse_words(&lines),
            vec![0x41de_0866, 0xc39c_6419, 0x428d_a312, 0, 1]
        );
    }

    /// The string is the text between the first and last quote.
    #[test]
    fn string_from_x_output() {
        let lines = vec!["0x8100:\t\"SingleCannonProjectile\"".to_owned()];
        assert_eq!(
            parse_string(&lines).as_deref(),
            Some("SingleCannonProjectile")
        );
    }
}
