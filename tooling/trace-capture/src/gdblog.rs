//! Parser of the GDB transcript (`gdb.log`) that [`crate::gdb`] writes: stops, the memory reads that follow each
//! stop, and the replies of the injected `Con::evaluate` call.
//!
//! The transcript holds only GDB's output, not the commands. Every command's output ends with an `@@END<n>` marker
//! line; a `continue` is followed by one `@@REGS pc ecx esp [eax]` line (hexadecimal, no `0x`; `eax` since T-062, ignored here) and its marker, then each
//! memory read of the recorder is one more output chunk (`0xADDR:\tword...` or `0xADDR:\t"text"`), until the next
//! `Continuing.`. [`parse`] turns that into [`Stop`]s that carry their reads in order, so a later reader can replay
//! the capture and check that every read happened at the address the decompilation says.

/// One memory read printed by `x/Nwx` or `x/s`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Chunk {
    /// First address of the read.
    pub address: u32,
    /// Words read, in order (empty for a string read).
    pub words: Vec<u32>,
    /// The string, for an `x/s` read.
    pub text: Option<String>,
}

/// One stop of the debuggee with the reads made while it was stopped.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stop {
    /// One-based line of the `@@REGS` line in the transcript.
    pub line: usize,
    /// Program counter (the breakpoint address).
    pub pc: u32,
    /// `ECX` at the stop.
    pub ecx: u32,
    /// `ESP` at the stop.
    pub esp: u32,
    /// Memory reads made at this stop, in command order.
    pub reads: Vec<Chunk>,
}

/// A `$n = value` reply printed by `print`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reply {
    /// One-based line number.
    pub line: usize,
    /// The text after the prompt, for example `$1 = 30687360`.
    pub text: String,
}

/// The parsed transcript.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Log {
    /// Every stop in order.
    pub stops: Vec<Stop>,
    /// Every `print` reply in order.
    pub replies: Vec<Reply>,
    /// Every `@@BUF` line: `(line, buffer address)` of a `Con::getReturnBuffer` call.
    pub buffers: Vec<(usize, u32)>,
}

/// Removes the repeated `(gdb) ` prompts GDB prints before output.
fn strip_prompt(mut line: &str) -> &str {
    while let Some(rest) = line.strip_prefix("(gdb) ") {
        line = rest;
    }
    line.trim_end()
}

/// Parses whitespace-separated hexadecimal values, with or without `0x`.
fn hex_tokens(text: &str) -> Vec<u32> {
    text.split_whitespace()
        .filter_map(|token| u32::from_str_radix(token.strip_prefix("0x").unwrap_or(token), 16).ok())
        .collect()
}

/// Splits `0xADDR:\trest` or `0xADDR <sym+n>:\trest` into the address and the rest.
fn read_line(line: &str) -> Option<(u32, &str)> {
    let (head, rest) = line.split_once(':')?;
    let address = head.split_whitespace().next()?.strip_prefix("0x")?;
    Some((u32::from_str_radix(address, 16).ok()?, rest))
}

/// Builds the chunk of one command's output lines, if they are a memory read.
fn chunk_of(lines: &[String]) -> Option<Chunk> {
    let mut chunk: Option<Chunk> = None;
    for line in lines {
        let Some((address, rest)) = read_line(line) else {
            continue;
        };
        match chunk.as_mut() {
            None => {
                let text = rest.find('"').and_then(|start| {
                    let end = rest.rfind('"')?;
                    rest.get(start + 1..end).map(str::to_owned)
                });
                let words = if text.is_some() {
                    Vec::new()
                } else {
                    hex_tokens(rest)
                };
                chunk = Some(Chunk {
                    address,
                    words,
                    text,
                });
            }
            Some(chunk) => chunk.words.extend(hex_tokens(rest)),
        }
    }
    chunk
}

/// Parses the hexadecimal registers after `@@REGS `: `pc ecx esp`, plus `eax` in transcripts written since T-062.
fn regs(rest: &str) -> Option<(u32, u32, u32)> {
    match hex_tokens(rest).as_slice() {
        [pc, ecx, esp] | [pc, ecx, esp, _] => Some((*pc, *ecx, *esp)),
        _ => None,
    }
}

/// Parses a transcript.
#[must_use]
pub fn parse(text: &str) -> Log {
    let mut log = Log::default();
    let mut buffer: Vec<String> = Vec::new();
    let mut active = false;
    let mut resume_end = false;
    for (index, raw) in text.lines().enumerate() {
        let number = index + 1;
        let line = strip_prompt(raw);
        if let Some((_, rest)) = line.split_once("@@REGS ") {
            if let Some((pc, ecx, esp)) = regs(rest) {
                log.stops.push(Stop {
                    line: number,
                    pc,
                    ecx,
                    esp,
                    reads: Vec::new(),
                });
                active = true;
                resume_end = true;
                buffer.clear();
            }
        } else if line.contains("@@END") {
            if resume_end {
                resume_end = false;
            } else {
                finish_command(&mut log, &buffer, active);
            }
            buffer.clear();
        } else if line.starts_with("Continuing.") {
            active = false;
            buffer.clear();
        } else {
            buffer.push(line.to_owned());
            if let Some(address) = line
                .split_once("@@BUF ")
                .and_then(|(_, rest)| hex_tokens(rest).first().copied())
            {
                log.buffers.push((number, address));
            }
            if line.starts_with('$') && line.contains(" = ") {
                log.replies.push(Reply {
                    line: number,
                    text: line.to_owned(),
                });
            }
        }
    }
    log
}

/// Files the output of one finished command under the current stop.
fn finish_command(log: &mut Log, buffer: &[String], active: bool) {
    if !active {
        return;
    }
    if let (Some(stop), Some(chunk)) = (log.stops.last_mut(), chunk_of(buffer)) {
        stop.reads.push(chunk);
    }
}

#[cfg(test)]
/// Tests the transcript parser on a small excerpt in the recorded format.
mod tests {
    use super::parse;

    /// Stops, their reads and a string read are recovered; command noise is skipped.
    #[test]
    fn reads_follow_their_stop() {
        let text = "(gdb) Continuing.\n\nThread 1 hit Breakpoint 1, 0x004b5a90 in ?? ()\n(gdb) @@REGS 4b5a90 422cd10 d1fa30\n(gdb) @@END5\n(gdb) 0x422cd50:\t0x00000100\n(gdb) @@END6\n(gdb) 0x422d474:\t0xc30a79db\t0xc3870f5c\n0x422d47c:\t0x4295d062\t0x22909d77\n(gdb) @@END7\n(gdb) 0x3eeba10:\t\"SingleCannonProjectile\"\n(gdb) @@END8\n(gdb) Temporary breakpoint 9 at 0x40b55f\n(gdb) @@END9\n(gdb) $1 = 30687360\n(gdb) @@END10\n";
        let log = parse(text);
        let [stop] = log.stops.as_slice() else {
            panic!("one stop expected");
        };
        assert_eq!(
            (stop.pc, stop.ecx, stop.esp),
            (0x4b_5a90, 0x422_cd10, 0xd1_fa30)
        );
        assert_eq!(stop.reads.len(), 3);
        assert_eq!(stop.reads.get(1).map(|c| c.words.len()), Some(4));
        assert_eq!(
            stop.reads.get(2).and_then(|c| c.text.as_deref()),
            Some("SingleCannonProjectile")
        );
        assert_eq!(log.replies.len(), 1);
    }
}
