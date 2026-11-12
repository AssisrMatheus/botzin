//! The T-082 capture driver: the unmodified game under Proton, one batched run, `moves.txt` for the move pipeline.
//!
//! It starts the proxy and GDB as [`crate::evcapture`] does (same [`Options`], same cleanup) and runs the stop script
//! of [`crate::moverec`] at every stop. The run is driven by injected `Con::evaluate` scripts, sequenced by the driver
//! from what it has recorded: `--action-dir` holds numbered files `action-N.txt` and `finish.txt`
//!
//! ```text
//! when places 1 after 40    optional: wait until every condition holds, tested at each server frame
//! bot1:setTransform@script:base/server/game.cs:707
//! <TorqueScript, the rest of the file>
//! ```
//!
//! Conditions: `players N` (distinct server players ticked), `collects N`, `sends N`, `moves N` (server ticks of a
//! player given a move: the player is the connection's control object), `places N` (`setTransform` calls of server
//! players after the first such tick, so not the game's spawn placement), `jumps N` (`canJump` true), `frames N`
//! (server frames), `actions N` (actions run so far), `after N` (engine ticks, 32 ms each, since the previous action
//! ran). An effect is `<selector>:<call>@script:<path>:<line>`; `botN` is the N-th server player
//! seen, `all` every player. Only a `botN` effect writes an `action` record. `finish.txt` holds a `when` line only.
//!
//! An action runs at a server frame stop (`advanceServerTime` entry, nothing in progress). While an evaluate runs every
//! breakpoint is disabled (a stop inside a function the debugger called would abandon the call), so a script must not
//! rely on a record from inside the evaluate: a `setTransform` must come from a scheduled event (`schedule(1, ...)`),
//! which the engine runs outside the evaluate where the recorder sees it.
//!
//! **Provenance.** `run.txt` lists every memory write (the `Con::evaluate` buffer, one write per action) with the raw
//! tick it ran at, the declared `effect` lines, and `prefs_file`: whether `base/prefs.cs` existed in the game directory
//! at launch (the packet-rate pref is read from it, `docs/mail/T-082.md`), with its SHA-256.

use std::fs;
use std::io::Write as _;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use crate::capture::Options;
use crate::evcapture::{Cleanup, Effect, sha256, wait_for_proxy};
use crate::evrec::parse_stop;
use crate::gdb::{Gdb, WriteRec};
use crate::moverec::{BREAKPOINTS, MoveRecorder, Progress};
use crate::recorder::CaptureError;
use crate::trace::{Rec, render, word_text};

/// One condition of a `when` line.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Cond {
    /// At least this many distinct server players ticked.
    Players(usize),
    /// At least this many `collect` records.
    Collects(usize),
    /// At least this many `send` records.
    Sends(usize),
    /// At least this many server-player ticks with a move (the player is the control object).
    Moves(usize),
    /// At least this many `place` records after the first such tick.
    Places(usize),
    /// At least this many `jump_gate` records with `canJump` true.
    Jumps(usize),
    /// At least this many `frame` records.
    Frames(usize),
    /// At least this many actions have run.
    Actions(usize),
    /// At least this many engine ticks since the previous action ran.
    After(u64),
}

/// One action file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Action {
    /// The conditions of its `when` line.
    pub when: Vec<Cond>,
    /// The declared effects.
    pub effects: Vec<Effect>,
    /// The `TorqueScript` to evaluate; empty for `finish.txt`.
    pub script: String,
}

/// Parses a `when` line (without the word `when`).
///
/// # Errors
///
/// Returns the message naming the bad condition.
pub fn parse_when(line: &str) -> Result<Vec<Cond>, String> {
    let tokens: Vec<&str> = line.split_whitespace().collect();
    let mut out = Vec::new();
    for pair in tokens.chunks(2) {
        let [word, number] = pair else {
            return Err(format!("when {:?}: needs a number", pair.first()));
        };
        let n: u64 = number
            .parse()
            .map_err(|_| format!("when {word}: {number:?} is not a number"))?;
        let size = usize::try_from(n).map_err(|_| format!("when {word}: {n} is too large"))?;
        out.push(match *word {
            "players" => Cond::Players(size),
            "collects" => Cond::Collects(size),
            "sends" => Cond::Sends(size),
            "moves" => Cond::Moves(size),
            "places" => Cond::Places(size),
            "jumps" => Cond::Jumps(size),
            "frames" => Cond::Frames(size),
            "actions" => Cond::Actions(size),
            "after" => Cond::After(n),
            other => return Err(format!("when: unknown condition {other:?}")),
        });
    }
    Ok(out)
}

/// Parses an action file: an optional `when` line, the effects line, then the script.
///
/// # Errors
///
/// Returns the message naming what is missing or malformed.
pub fn parse_action(text: &str, finish: bool) -> Result<Action, String> {
    let mut lines = text.lines().peekable();
    let when = match lines.next_if(|line| line.starts_with("when ")) {
        Some(line) => parse_when(line.trim_start_matches("when "))?,
        None => Vec::new(),
    };
    if finish {
        return Ok(Action {
            when,
            effects: Vec::new(),
            script: String::new(),
        });
    }
    let effects_line = lines.next().ok_or("an action needs an effects line")?;
    let mut effects = Vec::new();
    for item in effects_line.split_whitespace() {
        let (call, cite) = item
            .split_once("@script:")
            .ok_or_else(|| format!("effect {item:?} has no @script: citation"))?;
        let (selector, call) = call
            .split_once(':')
            .ok_or_else(|| format!("effect {item:?} is not <selector>:<call>@script:..."))?;
        let bot = selector
            .strip_prefix("bot")
            .is_some_and(|n| n.parse::<usize>().is_ok_and(|n| n >= 1));
        if selector != "all" && !bot {
            return Err(format!("effect {item:?}: selector is `all` or `botN`"));
        }
        effects.push(Effect {
            selector: selector.to_owned(),
            call: call.to_owned(),
            cite: format!("script:{cite}"),
        });
    }
    if effects.is_empty() {
        return Err("an action declares at least one effect".to_owned());
    }
    let script = lines.collect::<Vec<_>>().join("\n");
    if script.trim().is_empty() {
        return Err("an action needs a script".to_owned());
    }
    Ok(Action {
        when,
        effects,
        script: script.trim().to_owned(),
    })
}

/// True when every condition of `when` holds. `since_action` is the tick of the previous action, if any.
#[must_use]
pub fn holds(when: &[Cond], progress: &Progress, since_action: Option<u64>) -> bool {
    let ticks = since_action.map(|from| progress.tick.saturating_sub(from) / 32);
    when.iter().all(|cond| match *cond {
        Cond::Players(n) => progress.players >= n,
        Cond::Collects(n) => progress.collects >= n,
        Cond::Sends(n) => progress.sends >= n,
        Cond::Moves(n) => progress.moves >= n,
        Cond::Places(n) => progress.places >= n,
        Cond::Jumps(n) => progress.jumps >= n,
        Cond::Frames(n) => progress.frames >= n,
        Cond::Actions(n) => progress.actions >= n,
        Cond::After(n) => ticks.is_some_and(|t| t >= n),
    })
}

/// The players an effect selector resolves to; `None` when `botN` has not been seen yet.
fn resolve(selector: &str, players: &[u32]) -> Option<Vec<u32>> {
    if selector == "all" {
        return Some(players.to_vec());
    }
    let n: usize = selector.strip_prefix("bot")?.parse().ok()?;
    players.get(n.checked_sub(1)?).map(|player| vec![*player])
}

/// What the run did, for `run.txt`.
#[derive(Default)]
struct Journal {
    /// The memory writes (one per evaluated action).
    writes: Vec<WriteRec>,
    /// `(declared effects, resolved players per effect)` per action.
    actions: Vec<(usize, Vec<Effect>, Vec<Vec<u32>>)>,
    /// The engine's reply to each evaluate.
    replies: Vec<String>,
}

/// `base/prefs.cs` of the game directory at launch: `present <sha256>` or `absent`.
fn prefs_file(game: &Path) -> Result<String, CaptureError> {
    let path = game
        .parent()
        .map(|dir| dir.join("base").join("prefs.cs"))
        .ok_or_else(|| CaptureError::Unexpected("game has no directory".into()))?;
    if path.is_file() {
        Ok(format!("present {}", sha256(&path)?))
    } else {
        Ok("absent none".to_owned())
    }
}

/// Joins the writes and the effects into the provenance records.
fn provenance(
    options: &Options,
    journal: &Journal,
    prefs: &str,
    players: &[u32],
) -> Result<Vec<Rec>, CaptureError> {
    let env = |name: &str| std::env::var(name).unwrap_or_else(|_| "unset".into());
    let proton = std::env::var("PROTONPATH")
        .ok()
        .and_then(|path| {
            Path::new(&path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "unknown".into());
    let notes = match &options.notes {
        Some(path) => fs::read_to_string(path)?
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        None => String::new(),
    };
    let cite = "run";
    let mut run = vec![
        Rec::text("exe_sha256", &[&sha256(&options.game)?], cite),
        Rec::text("exe", &[&options.game.to_string_lossy()], cite),
        Rec::text(
            "command",
            &[&std::env::args().collect::<Vec<_>>().join(" ")],
            cite,
        ),
        Rec::text(
            "environment",
            &[&format!(
                "DISPLAY={} WINEPREFIX={} GAMEID={}",
                env("DISPLAY"),
                env("WINEPREFIX"),
                env("GAMEID")
            )],
            cite,
        ),
        Rec::text("proton", &[&proton], cite),
        Rec::text("input_notes", &[&notes], cite),
        Rec::text(
            "prefs_file",
            &prefs.split_whitespace().collect::<Vec<_>>(),
            "base/prefs.cs",
        ),
        Rec::text("writes", &[&journal.writes.len().to_string()], cite),
    ];
    if let Some((retail, how)) = &options.exe_origin {
        run.insert(1, Rec::text("exe_origin", &[retail, how], cite));
    }
    for write in &journal.writes {
        let mut tokens = vec![
            word_text(write.address),
            write.bytes.clone(),
            write.tick.to_string(),
        ];
        tokens.extend(write.reason.split_whitespace().map(str::to_owned));
        let refs: Vec<&str> = tokens.iter().map(String::as_str).collect();
        run.push(Rec::text("write", &refs, cite));
    }
    for (index, effects, resolved) in &journal.actions {
        for (effect, targets) in effects.iter().zip(resolved) {
            let list: &[u32] = if effect.selector == "all" {
                players
            } else {
                targets
            };
            for player in list {
                run.push(Rec::text(
                    "effect",
                    &[&index.to_string(), &word_text(*player), &effect.call],
                    &effect.cite,
                ));
            }
        }
    }
    for caveat in [
        "an action runs at a server frame stop (bin:0x48df70) through Con::evaluate with every breakpoint disabled; a setTransform comes from a scheduled event so that the recorder sees it",
        "the tick column is the raw server ProcessList lastTick (bin:0x93c828), read in the same debugger stop as every other field; client fields use the client list (bin:0x93caa8, 0x93caac)",
    ] {
        run.push(Rec::text("caveat", &[caveat], cite));
    }
    for reply in &journal.replies {
        run.push(Rec::text("evaluate_reply", &[reply], cite));
    }
    Ok(run)
}

/// Starts the proxy and GDB, runs the capture loop and writes the run directory.
///
/// # Errors
///
/// Returns an error when the proxy, GDB or a read the recorder needs fails; the records written so far are kept.
pub fn capture_moves(options: &Options) -> Result<String, CaptureError> {
    if !cfg!(target_os = "linux") {
        return Err(CaptureError::Unexpected(
            "capture is supported on Linux with Proton only (INV-PLATFORM-005)".into(),
        ));
    }
    fs::create_dir_all(&options.out)?;
    let prefs = prefs_file(&options.game)?;
    let (launcher, args) = options
        .launcher
        .split_first()
        .ok_or_else(|| CaptureError::Unexpected("no launcher given".into()))?;
    let directory = options
        .game
        .parent()
        .ok_or_else(|| CaptureError::Unexpected("game has no directory".into()))?;
    let proxy = Command::new(launcher)
        .args(args)
        .arg(&options.game)
        .args(["-mase", "none"])
        .current_dir(directory)
        .stdout(Stdio::from(fs::File::create(
            options.out.join("proxy.log"),
        )?))
        .stderr(Stdio::from(fs::File::create(
            options.out.join("proxy-error.log"),
        )?))
        .spawn()?;
    let mut guard = Cleanup {
        proxy,
        wineserver: options.wineserver.clone(),
    };
    wait_for_proxy(&mut guard.proxy, options.port)?;
    let mut gdb = Gdb::start(
        &options.gdb,
        options.port,
        &options.game,
        &options.out.join("gdb.log"),
        Duration::from_secs(options.idle_secs),
    )?;
    let mut recorder = MoveRecorder::new();
    let mut journal = Journal::default();
    let result = drive(options, &mut gdb, &mut recorder, &mut journal);
    gdb.finish();
    drop(guard);
    fs::write(options.out.join("moves.txt"), render(recorder.rows()))?;
    let run = provenance(options, &journal, &prefs, recorder.players())?;
    fs::write(options.out.join("run.txt"), render(&run))?;
    let summary = format!(
        "moves {} records, {} actions, {} server players, base/prefs.cs {prefs}",
        recorder.rows().len(),
        journal.actions.len(),
        recorder.players().len()
    );
    result?;
    Ok(summary)
}

/// Reads an action file by name.
fn read_action(dir: &Path, name: &str, finish: bool) -> Result<Option<Action>, CaptureError> {
    let path = dir.join(name);
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path)?;
    parse_action(&text, finish)
        .map(Some)
        .map_err(|why| CaptureError::Unexpected(format!("{}: {why}", path.display())))
}

/// The stop loop.
fn drive(
    options: &Options,
    gdb: &mut Gdb,
    recorder: &mut MoveRecorder,
    journal: &mut Journal,
) -> Result<(), CaptureError> {
    let dir = options
        .action_dir
        .clone()
        .ok_or_else(|| CaptureError::Unexpected("--action-dir is required".into()))?;
    for address in BREAKPOINTS {
        gdb.breakpoint(address)?;
    }
    let script = MoveRecorder::stop_script();
    let mut file = fs::File::create(options.out.join("moves.txt"))?;
    let mut next_action = 1_usize;
    let mut previous: Option<u64> = None;
    let mut stops = 0_u64;
    loop {
        let lines = gdb.resume_with(&script)?;
        let stop = parse_stop(&lines)?;
        stops += 1;
        let reaction = recorder.handle(&stop)?;
        let new = recorder.take_new();
        if !new.is_empty() {
            file.write_all(render(new).as_bytes())?;
        }
        if stops.is_multiple_of(200) {
            file.flush()?;
            progress(options, recorder, next_action)?;
        }
        if !reaction.safe_point {
            continue;
        }
        let mut state = recorder.progress();
        state.actions = next_action.saturating_sub(1);
        if let Some(finish) = read_action(&dir, "finish.txt", true)?
            && holds(&finish.when, &state, previous)
        {
            file.flush()?;
            progress(options, recorder, next_action)?;
            return Ok(());
        }
        let Some(action) = read_action(&dir, &format!("action-{next_action}.txt"), false)? else {
            continue;
        };
        if !holds(&action.when, &state, previous) {
            continue;
        }
        let resolved: Vec<Option<Vec<u32>>> = action
            .effects
            .iter()
            .map(|effect| resolve(&effect.selector, recorder.players()))
            .collect();
        if resolved.iter().any(Option::is_none) {
            continue;
        }
        let tick = stop.regs.tick;
        let (made, reply) = gdb.evaluate_quiet(&action.script, tick)?;
        let index = journal.writes.len() + 1;
        journal.writes.extend(made);
        journal.replies.extend(reply);
        let targets: Vec<Vec<u32>> = resolved.into_iter().flatten().collect();
        for (effect, bots) in action.effects.iter().zip(&targets) {
            if effect.selector != "all" {
                for bot in bots {
                    recorder.action(tick, index, *bot, &effect.call, &effect.cite);
                }
            }
        }
        journal
            .actions
            .push((index, action.effects.clone(), targets));
        fs::write(dir.join(format!("done-{next_action}")), b"")?;
        next_action += 1;
        previous = Some(tick);
        file.write_all(render(recorder.take_new()).as_bytes())?;
        file.flush()?;
        progress(options, recorder, next_action)?;
    }
}

/// Records progress where the input script can read it.
fn progress(
    options: &Options,
    recorder: &MoveRecorder,
    next_action: usize,
) -> Result<(), CaptureError> {
    let state: Progress = recorder.progress();
    fs::write(
        options.out.join("progress.txt"),
        format!(
            "records {}\nnext_action {next_action}\nplayers {}\ncollects {}\nsends {}\nmoves {}\nplaces {}\njumps {}\nframes {}\ntick {}\n",
            recorder.rows().len(),
            state.players,
            state.collects,
            state.sends,
            state.moves,
            state.places,
            state.jumps,
            state.frames,
            state.tick
        ),
    )?;
    Ok(())
}

#[cfg(test)]
/// Tests the action files and the conditions.
mod tests {
    use super::{Cond, holds, parse_action, parse_when, resolve};
    use crate::moverec::Progress;

    /// A `when` line parses its conditions and rejects unknown ones.
    #[test]
    fn when_lines() {
        assert_eq!(
            parse_when("places 1 after 40").unwrap(),
            vec![Cond::Places(1), Cond::After(40)]
        );
        assert_eq!(
            parse_when("moves 1 actions 10 jumps 2 after 40").unwrap(),
            vec![
                Cond::Moves(1),
                Cond::Actions(10),
                Cond::Jumps(2),
                Cond::After(40)
            ]
        );
        assert!(parse_when("later 3").is_err());
        assert!(parse_when("places").is_err());
    }

    /// An action has effects with citations and a script; `finish` has neither.
    #[test]
    fn action_files() {
        let text = "when jumps 1\nbot1:setTransform@script:base/server/game.cs:707 all:echo@script:base/server/game.cs:1375\necho(1);\nfoo();\n";
        let action = parse_action(text, false).unwrap();
        assert_eq!(action.when, vec![Cond::Jumps(1)]);
        assert_eq!(action.effects.len(), 2);
        assert_eq!(action.script, "echo(1);\nfoo();");
        assert!(parse_action("x:y@script:a:1\n", false).is_err());
        assert!(parse_action("echo@script:a:1\nfoo();\n", false).is_err());
        let finish = parse_action("when jumps 3 after 80\n", true).unwrap();
        assert_eq!(finish.when, vec![Cond::Jumps(3), Cond::After(80)]);
    }

    /// Conditions read the recorder's counters; `after` counts engine ticks of 32 ms.
    #[test]
    fn conditions() {
        let progress = Progress {
            players: 1,
            places: 2,
            tick: 3200,
            ..Progress::default()
        };
        assert!(holds(&[Cond::Players(1), Cond::Places(2)], &progress, None));
        assert!(!holds(&[Cond::Jumps(1)], &progress, None));
        assert!(holds(&[Cond::After(100)], &progress, Some(0)));
        assert!(!holds(&[Cond::After(101)], &progress, Some(0)));
        assert!(!holds(&[Cond::After(1)], &progress, None));
        // `after` alone is relative to the previous action, so a finish that must wait for the last action also needs
        // `actions`; `moves` is zero until the player is the control object.
        let early = Progress {
            moves: 0,
            actions: 2,
            jumps: 2,
            tick: 3200,
            ..Progress::default()
        };
        let finish = [Cond::Actions(10), Cond::Jumps(2), Cond::After(40)];
        assert!(!holds(&finish, &early, Some(0)));
        assert!(!holds(&[Cond::Moves(1)], &early, None));
        let done = Progress {
            moves: 5,
            actions: 10,
            ..early
        };
        assert!(holds(&finish, &done, Some(0)));
        assert!(holds(&[Cond::Moves(1)], &done, None));
    }

    /// `botN` resolves to the N-th seen player; an unseen one waits.
    #[test]
    fn selectors() {
        assert_eq!(resolve("all", &[10, 20]), Some(vec![10, 20]));
        assert_eq!(resolve("bot2", &[10, 20]), Some(vec![20]));
        assert_eq!(resolve("bot3", &[10, 20]), None);
        assert_eq!(resolve("other", &[10]), None);
    }

    /// The T-082 action files parse (`#[ignore]`d when `work/` is absent).
    #[test]
    #[ignore = "reads work/t-082/actions (git-ignored)"]
    #[cfg(not(target_arch = "wasm32"))]
    fn t082_action_files_parse() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/t-082/actions");
        for number in 1..=10 {
            let text = std::fs::read_to_string(dir.join(format!("action-{number}.txt"))).unwrap();
            let action = parse_action(&text, false).unwrap();
            assert!(!action.effects.is_empty(), "action {number}");
        }
        let finish = std::fs::read_to_string(dir.join("finish.txt")).unwrap();
        assert_eq!(
            parse_action(&finish, true).unwrap().when,
            vec![Cond::Actions(10), Cond::Jumps(2), Cond::After(40)]
        );
        let second = std::fs::read_to_string(dir.join("action-2.txt")).unwrap();
        assert_eq!(
            parse_action(&second, false).unwrap().when,
            vec![Cond::Moves(1), Cond::After(5)]
        );
        let walk = std::fs::read_to_string(dir.join("action-3.txt")).unwrap();
        assert_eq!(
            parse_action(&walk, false).unwrap().when,
            vec![Cond::Moves(1), Cond::Places(1), Cond::After(40)]
        );
    }
}
