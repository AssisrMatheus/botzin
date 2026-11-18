//! The command line: argument parsing and the orchestration of a run (in place or across worktree shards).

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::Error;
use crate::equivalent;
use crate::list::{FileMap, Mutant, check_anchors, merge_lists, parse_list, targets};
use crate::plan::{PortSpec, merge, results_text, shard_plan, shift_ports};
use crate::runner::{CheckPlan, CommandChecker, Outcome, Run, TimeoutMode, baseline, run_mutants};
use crate::snapshot::Snapshot;
use crate::worktree::{self, WorktreeSpec};

/// The usage text.
pub const HELP: &str = "mutate: runs a fixed mutation oracle (T-397)

  mutate run --list <mutants.json>... [--file <key>=<path>]... [options] -- <check command> [args]...
  mutate check-list --list <mutants.json>... [--file <key>=<path>]... [--root <dir>]
  mutate equivalent --results <results.json> --equivalent <file>

run options:
- --list         a mutant list (JSON array of id, file, find, repl|replace, occ|occurrence, desc, check); repeatable
- --file         maps a list's `file` key to a path under the root; repeatable
- --cwd          where the check runs, relative to the tree (default .)
- --suite        run the check through `run-record run --suite <name>` (records, `--timeout auto`)
- --run-record   the run-record binary (default <root>/target/debug/run-record)
- --timeout      <secs>, auto or auto:<factor> (default auto: run-record's p99 limit, else baseline x factor, at least 30 s)
- --shards       worktree shards (default 1: every mutant runs in a scope-only worktree, never in the main tree)
- --in-place     run in the main tree instead (one worker; the live mutant is in the main tree's files)
- --scope        sparse-checkout directories of a worktree (default apps packages tooling)
- --paths        paths whose uncommitted changes and untracked files go into a worktree (default: the scope)
- --link / --copy  path under the root linked (copied where symlinks are not permitted) or copied into every worktree; repeatable
- --port         <file>=<port>[,<port>...]: those literals shift by shard index x --port-step (default 10); repeatable
- --clean        worktrees from HEAD alone: no uncommitted change, untracked file or lockfile is carried (use when the
                 main tree is mid-edit; the targets must still equal the main tree's)
- --no-install   skip `pnpm install` in a worktree
- --keep         keep the worktrees (logs are archived either way)
- --only <id>... only these mutants
- --no-baseline  skip the unmutated check
- --equivalent   a list of equivalent survivors with reasons; the run passes only when every survivor is on it
- --out          output directory (default work/mutate/<unix time>)
- --root         repository root (default: git toplevel of the current directory)
";

/// A parsed `run` request.
#[derive(Clone, Debug)]
pub struct RunArgs {
    /// Repository root.
    pub root: PathBuf,
    /// The lists.
    pub lists: Vec<PathBuf>,
    /// The `file` key map.
    pub files: FileMap,
    /// The check command.
    pub check: Vec<String>,
    /// Where it runs, relative to the tree.
    pub cwd: PathBuf,
    /// The `run-record` suite.
    pub suite: Option<String>,
    /// The `run-record` binary.
    pub run_record: Option<PathBuf>,
    /// The time limit.
    pub timeout: TimeoutMode,
    /// The number of worktree shards.
    pub shards: usize,
    /// Run in the main tree.
    pub in_place: bool,
    /// What the worktrees carry.
    pub worktree: WorktreeSpec,
    /// Port literals to shift per shard.
    pub ports: Vec<PortSpec>,
    /// The shift per shard index.
    pub port_step: u32,
    /// Keep the worktrees.
    pub keep: bool,
    /// Only these ids.
    pub only: Vec<String>,
    /// Skip the baseline.
    pub no_baseline: bool,
    /// The equivalent list.
    pub equivalent: Option<PathBuf>,
    /// The output directory.
    pub out: PathBuf,
}

/// What the command line asked for.
#[derive(Clone, Debug)]
pub enum Request {
    /// Print the usage.
    Help,
    /// Run a list.
    Run(Box<RunArgs>),
    /// Check the anchors of a list.
    CheckList {
        /// Repository root.
        root: PathBuf,
        /// The lists.
        lists: Vec<PathBuf>,
        /// The `file` key map.
        files: FileMap,
    },
    /// Judge a results file against an equivalent list.
    Equivalent {
        /// `results.json` of a run.
        results: PathBuf,
        /// The equivalent list.
        list: PathBuf,
    },
}

/// The repository root: the git toplevel of the current directory.
///
/// # Errors
/// [`Error::Helper`] when git cannot say.
pub fn repo_root() -> Result<PathBuf, Error> {
    let out = Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .map_err(|e| Error::Helper {
            command: "git rev-parse".into(),
            detail: e.to_string(),
        })?;
    if !out.status.success() {
        return Err(Error::Helper {
            command: "git rev-parse".into(),
            detail: "not in a git repository; pass --root".into(),
        });
    }
    Ok(PathBuf::from(String::from_utf8_lossy(&out.stdout).trim()))
}

/// Parses the arguments after the program name.
///
/// # Errors
/// [`Error::Usage`] for an unknown option, a missing value or a missing required option.
pub fn parse_args(args: impl IntoIterator<Item = String>) -> Result<Request, Error> {
    let mut args = args.into_iter();
    let Some(command) = args.next() else {
        return Ok(Request::Help);
    };
    if matches!(command.as_str(), "--help" | "-h" | "help") {
        return Ok(Request::Help);
    }
    let usage = |m: String| Error::Usage(m);
    let mut root: Option<PathBuf> = None;
    let mut lists = Vec::new();
    let mut files = FileMap::new();
    let mut results = None;
    let mut equivalent_list: Option<PathBuf> = None;
    let mut run = RunDraft::default();
    while let Some(arg) = args.next() {
        if arg == "--" {
            run.check = args.by_ref().collect();
            break;
        }
        let mut value = |name: &str| {
            args.next()
                .ok_or_else(|| usage(format!("{name} needs a value")))
        };
        match arg.as_str() {
            "--root" => root = Some(value("--root")?.into()),
            "--list" => lists.push(PathBuf::from(value("--list")?)),
            "--file" => {
                let v = value("--file")?;
                let (key, path) = v
                    .split_once('=')
                    .ok_or_else(|| usage(format!("--file {v}: expected <key>=<path>")))?;
                let _ = files.insert(key.to_string(), PathBuf::from(path));
            }
            "--results" => results = Some(PathBuf::from(value("--results")?)),
            "--equivalent" => equivalent_list = Some(PathBuf::from(value("--equivalent")?)),
            other => run.option(other, &mut value)?,
        }
    }
    match command.as_str() {
        "run" => {
            if lists.is_empty() {
                return Err(usage("run needs --list".into()));
            }
            if run.check.is_empty() {
                return Err(usage("run needs the check command after `--`".into()));
            }
            run.finish(root, lists, files, equivalent_list)
        }
        "check-list" => {
            if lists.is_empty() {
                return Err(usage("check-list needs --list".into()));
            }
            Ok(Request::CheckList {
                root: root.map_or_else(repo_root, Ok)?,
                lists,
                files,
            })
        }
        "equivalent" => Ok(Request::Equivalent {
            results: results.ok_or_else(|| usage("equivalent needs --results".into()))?,
            list: equivalent_list.ok_or_else(|| usage("equivalent needs --equivalent".into()))?,
        }),
        other => Err(usage(format!("unknown command {other}"))),
    }
}

/// The `run` options as they are read, before defaults.
#[derive(Default)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "one bool per command-line flag"
)]
struct RunDraft {
    /// The check command.
    check: Vec<String>,
    /// `--cwd`.
    cwd: Option<PathBuf>,
    /// `--suite`.
    suite: Option<String>,
    /// `--run-record`.
    run_record: Option<PathBuf>,
    /// `--timeout`.
    timeout: Option<TimeoutMode>,
    /// `--shards`.
    shards: Option<usize>,
    /// `--in-place`.
    in_place: bool,
    /// `--scope`, `--paths`, `--link`, `--copy`.
    worktree: WorktreeSpec,
    /// `--no-install`.
    no_install: bool,
    /// `--port`.
    ports: Vec<PortSpec>,
    /// `--port-step`.
    port_step: Option<u32>,
    /// `--keep`.
    keep: bool,
    /// `--only`.
    only: Vec<String>,
    /// `--no-baseline`.
    no_baseline: bool,
    /// `--out`.
    out: Option<PathBuf>,
}

impl RunDraft {
    /// Reads one `run` option.
    fn option(
        &mut self,
        arg: &str,
        value: &mut dyn FnMut(&str) -> Result<String, Error>,
    ) -> Result<(), Error> {
        let number = |name: &str, text: String| {
            text.parse::<u32>()
                .map_err(|_| Error::Usage(format!("{name}: not a number")))
        };
        match arg {
            "--cwd" => self.cwd = Some(value("--cwd")?.into()),
            "--suite" => self.suite = Some(value("--suite")?),
            "--run-record" => self.run_record = Some(value("--run-record")?.into()),
            "--timeout" => self.timeout = Some(TimeoutMode::parse(&value("--timeout")?)?),
            "--shards" => self.shards = Some(number("--shards", value("--shards")?)? as usize),
            "--in-place" => self.in_place = true,
            "--scope" => self.worktree.scope.push(value("--scope")?),
            "--paths" => self.worktree.paths.push(value("--paths")?),
            "--link" => self.worktree.links.push(value("--link")?),
            "--copy" => self.worktree.copies.push(value("--copy")?),
            "--no-install" => self.no_install = true,
            "--clean" => self.worktree.clean = true,
            "--port" => self.ports.push(PortSpec::parse(&value("--port")?)?),
            "--port-step" => self.port_step = Some(number("--port-step", value("--port-step")?)?),
            "--keep" => self.keep = true,
            "--only" => self.only.push(value("--only")?),
            "--no-baseline" => self.no_baseline = true,
            "--out" => self.out = Some(value("--out")?.into()),
            other => return Err(Error::Usage(format!("unknown option {other}"))),
        }
        Ok(())
    }

    /// Applies the defaults.
    fn finish(
        mut self,
        root: Option<PathBuf>,
        lists: Vec<PathBuf>,
        files: FileMap,
        equivalent: Option<PathBuf>,
    ) -> Result<Request, Error> {
        let root = root.map_or_else(repo_root, Ok)?;
        if self.in_place && self.shards.is_some_and(|s| s > 1) {
            return Err(Error::Usage(
                "--in-place runs one worker; drop --shards".into(),
            ));
        }
        if self.worktree.scope.is_empty() {
            self.worktree.scope = ["apps", "packages", "tooling"].map(String::from).to_vec();
        }
        if self.worktree.paths.is_empty() {
            self.worktree.paths.clone_from(&self.worktree.scope);
        }
        self.worktree.install = !self.no_install;
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let cwd = std::env::current_dir().map_err(|e| Error::io(".", e))?;
        let out = self.out.map_or_else(
            || root.join("work").join("mutate").join(stamp.to_string()),
            |o| cwd.join(o),
        );
        Ok(Request::Run(Box::new(RunArgs {
            root,
            lists,
            files,
            check: self.check,
            cwd: self.cwd.unwrap_or_default(),
            suite: self.suite,
            run_record: self.run_record,
            timeout: self.timeout.unwrap_or(TimeoutMode::Auto(3.0)),
            shards: self.shards.unwrap_or(1).max(1),
            in_place: self.in_place,
            worktree: self.worktree,
            ports: self.ports,
            port_step: self.port_step.unwrap_or(10),
            keep: self.keep,
            only: self.only,
            no_baseline: self.no_baseline,
            equivalent,
            out,
        })))
    }
}

/// The exit code of a stop request (128 + SIGINT).
pub const STOPPED_EXIT: u8 = 130;

/// Shared, line-atomic output.
type Out = Mutex<Box<dyn Write + Send>>;

/// Writes one line to the shared output.
fn say(out: &Out, line: &str) {
    if let Ok(mut guard) = out.lock() {
        let _ = writeln!(guard, "{line}");
        let _ = guard.flush();
    }
}

/// Reads and merges the lists, applies `--only`.
fn load(lists: &[PathBuf], files: &FileMap, only: &[String]) -> Result<Vec<Mutant>, Error> {
    let mut parsed = Vec::new();
    for list in lists {
        let path = if list.is_absolute() {
            list.clone()
        } else {
            std::env::current_dir()
                .map_err(|e| Error::io(".", e))?
                .join(list)
        };
        let text = fs::read_to_string(&path).map_err(|e| Error::io(&path, e))?;
        parsed.push(parse_list(&text, files)?);
    }
    let mut all = merge_lists(parsed)?;
    if !only.is_empty() {
        for id in only {
            if !all.iter().any(|m| &m.id == id) {
                return Err(Error::List(format!("--only {id}: no such mutant")));
            }
        }
        all.retain(|m| only.contains(&m.id));
    }
    Ok(all)
}

/// Runs the request, writing the report to `out`; returns the exit code (0 pass, 1 fail, 2 error, 130 stopped).
pub fn execute(request: Request, stop: &Arc<AtomicBool>, out: Box<dyn Write + Send>) -> u8 {
    let out: Out = Mutex::new(out);
    let result = match request {
        Request::Help => {
            say(&out, HELP);
            Ok(0)
        }
        Request::CheckList { root, lists, files } => check_list(&root, &lists, &files, &out),
        Request::Equivalent { results, list } => judge_file(&results, &list, &out),
        Request::Run(args) => run(&args, stop, &out),
    };
    match result {
        Ok(code) => code,
        Err(error) => {
            say(&out, &format!("FAIL mutate: {error}"));
            2
        }
    }
}

/// `check-list`: every anchor against the tree.
fn check_list(root: &Path, lists: &[PathBuf], files: &FileMap, out: &Out) -> Result<u8, Error> {
    let mutants = load(lists, files, &[])?;
    let problems = check_anchors(&mutants, &mut |p| {
        fs::read_to_string(root.join(p)).map_err(|e| Error::io(root.join(p), e))
    });
    for problem in &problems {
        say(out, &format!("- {problem}"));
    }
    say(
        out,
        &format!(
            "{} mutants, {} anchor problems",
            mutants.len(),
            problems.len()
        ),
    );
    say(
        out,
        if problems.is_empty() {
            "PASS mutate check-list"
        } else {
            "FAIL mutate check-list"
        },
    );
    Ok(u8::from(!problems.is_empty()))
}

/// `equivalent`: a results file against a list.
fn judge_file(results: &Path, list: &Path, out: &Out) -> Result<u8, Error> {
    let text = fs::read_to_string(results).map_err(|e| Error::io(results, e))?;
    let outcomes: Vec<Outcome> =
        serde_json::from_str(&text).map_err(|e| Error::List(e.to_string()))?;
    let listed = fs::read_to_string(list).map_err(|e| Error::io(list, e))?;
    Ok(report_equivalence(&outcomes, &listed, out))
}

/// Prints the equivalence verdict; returns 0 for PASS.
fn report_equivalence(outcomes: &[Outcome], listed_text: &str, out: &Out) -> u8 {
    let verdict = equivalent::check(outcomes, &equivalent::parse(listed_text));
    for (id, reason) in &verdict.explained {
        say(out, &format!("- {id}: listed, {reason}"));
    }
    for id in &verdict.unexplained {
        say(out, &format!("- {id}: NOT listed with a reason"));
    }
    say(
        out,
        &format!(
            "equivalence list: {}",
            if verdict.pass() { "PASS" } else { "FAIL" }
        ),
    );
    u8::from(!verdict.pass())
}

/// One shard's work.
struct Shard<'a> {
    /// The shard index.
    index: usize,
    /// Its mutants.
    mutants: Vec<Mutant>,
    /// The request.
    args: &'a RunArgs,
    /// The check command.
    plan: &'a CheckPlan,
    /// The shared stop flag.
    stop: &'a AtomicBool,
    /// Shared output.
    out: &'a Out,
    /// The main tree's changed files carried into the worktree.
    carried: &'a [PathBuf],
}

/// `run`.
fn run(args: &RunArgs, stop: &Arc<AtomicBool>, out: &Out) -> Result<u8, Error> {
    let mutants = load(&args.lists, &args.files, &args.only)?;
    let target_files = targets(&mutants);
    fs::create_dir_all(&args.out).map_err(|e| Error::io(&args.out, e))?;
    // The main tree's targets are snapshotted first: an unreadable or ambiguous anchor refuses the run before any
    // worktree is made, and a changed snapshot from an earlier start of the same --out refuses it too.
    let main = Snapshot::take(&args.root, &target_files)?;
    let problems = check_anchors(&mutants, &mut |p| main.text(p));
    if !problems.is_empty() {
        return Err(Error::Anchors(problems));
    }
    let manifest_path = args.out.join("orig.sha256");
    if let Ok(previous) = fs::read_to_string(&manifest_path)
        && previous != main.manifest()
    {
        return Err(Error::Snapshot(vec![format!(
            "targets differ from {} (an earlier start of this run)",
            manifest_path.display()
        )]));
    }
    fs::write(&manifest_path, main.manifest()).map_err(|e| Error::io(&manifest_path, e))?;
    let run_record = args.run_record.clone().unwrap_or_else(|| {
        // WHY: the binary is `run-record.exe` on Windows (INV-PLATFORM-005).
        args.root
            .join("target")
            .join("debug")
            .join(format!("run-record{}", std::env::consts::EXE_SUFFIX))
    });
    if args.suite.is_some() && !run_record.is_file() {
        return Err(Error::Usage(format!(
            "{} not found; build it (cargo build -p botzin-run-record) or pass --run-record",
            run_record.display()
        )));
    }
    let plan = CheckPlan {
        argv: args.check.clone(),
        cwd: args.cwd.clone(),
        suite: args.suite.clone(),
        run_record,
        timeout: args.timeout,
    };
    say(
        out,
        &format!(
            "# mutate\n\n{} mutants over {} files; {}; out {}",
            mutants.len(),
            target_files.len(),
            if args.in_place {
                "in place".to_string()
            } else {
                format!(
                    "{} worktree shard(s)",
                    args.shards.min(mutants.len()).max(1)
                )
            },
            args.out.display()
        ),
    );
    let parts = if args.in_place {
        vec![in_place(args, &mutants, &main, &plan, stop, out)]
    } else {
        sharded(args, &mutants, &plan, stop, out)
    };
    // The main tree must be what it was at the start, whichever way the run went.
    let drift = main.verify();
    if !drift.is_empty() && !args.in_place {
        return Err(Error::Snapshot(
            drift
                .into_iter()
                .map(|d| format!("main tree changed during the run: {d}"))
                .collect(),
        ));
    }
    let mut runs = Vec::new();
    for part in parts {
        runs.push(part?);
    }
    let stopped = runs.iter().any(|r| r.stopped);
    let merged = merge(&mutants, runs.into_iter().map(|r| r.outcomes).collect())?;
    summarise(args, &mutants, &merged, stopped, out)
}

/// Runs the whole list in the main tree.
fn in_place(
    args: &RunArgs,
    mutants: &[Mutant],
    main: &Snapshot,
    plan: &CheckPlan,
    stop: &AtomicBool,
    out: &Out,
) -> Result<Run, Error> {
    let checker = CommandChecker::new(plan.clone(), args.root.clone());
    if !args.no_baseline {
        match baseline(&checker, &args.out, "main", stop)? {
            Some(d) => {
                checker.set_baseline(d);
                say(out, &format!("baseline passed in {:.1} s", d.as_secs_f64()));
            }
            None => {
                return Ok(Run {
                    outcomes: Vec::new(),
                    stopped: true,
                });
            }
        }
    }
    run_mutants(main, mutants, &checker, &args.out, stop, &mut |o| {
        say(out, &o.line());
    })
}

/// Runs the list across worktree shards, each in its own thread; any error stops the others.
fn sharded(
    args: &RunArgs,
    mutants: &[Mutant],
    plan: &CheckPlan,
    stop: &Arc<AtomicBool>,
    out: &Out,
) -> Vec<Result<Run, Error>> {
    let split = shard_plan(mutants.len(), args.shards);
    let carried = match if args.worktree.clean {
        Ok(Vec::new())
    } else {
        worktree::carried_files(&args.root, &args.worktree.paths)
    } {
        Ok(c) => c,
        Err(e) => return vec![Err(e)],
    };
    let git_lock = Mutex::new(());
    // WHY: a worktree name is unique per run (process id, time, counter), never derived from `--out`, so two runs
    // can never share one and a run only ever removes what it made itself.
    let stamp = worktree::run_id();
    thread::scope(|scope| {
        let handles: Vec<_> = split
            .iter()
            .enumerate()
            .map(|(index, picks)| {
                let shard = Shard {
                    index,
                    mutants: picks
                        .iter()
                        .filter_map(|i| mutants.get(*i).cloned())
                        .collect(),
                    args,
                    plan,
                    stop,
                    out,
                    carried: &carried,
                };
                let (git_lock, stamp) = (&git_lock, &stamp);
                scope.spawn(move || {
                    let result = run_shard(&shard, git_lock, stamp);
                    if result.is_err() {
                        shard.stop.store(true, Ordering::SeqCst);
                    }
                    result
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|h| {
                h.join()
                    .unwrap_or_else(|_| Err(Error::Usage("a shard thread panicked".into())))
            })
            .collect()
    })
}

/// One shard: make the worktree, check it against the main tree, run, archive and remove.
fn run_shard(shard: &Shard<'_>, git_lock: &Mutex<()>, stamp: &str) -> Result<Run, Error> {
    let args = shard.args;
    let label = format!("shard-{}", shard.index);
    let out_dir = args.out.join(&label);
    fs::create_dir_all(&out_dir).map_err(|e| Error::io(&out_dir, e))?;
    let tree = args
        .root
        .join("work")
        .join("wt")
        .join(format!("mut-{stamp}-{}", shard.index));
    say(
        shard.out,
        &format!("[{label}] creating worktree {}", tree.display()),
    );
    let created = worktree::create(
        &args.root,
        &tree,
        &args.worktree,
        git_lock,
        shard.carried,
        &out_dir.join("worktree.txt"),
    );
    // A path that already existed is not this run's: it is neither run in nor archived nor removed.
    if let Err(error @ Error::WorktreeExists(_)) = created {
        return Err(error);
    }
    let result = created.and_then(|()| shard_body(shard, &tree, &out_dir));
    if args.keep {
        say(
            shard.out,
            &format!("[{label}] worktree kept at {}", tree.display()),
        );
    } else {
        // Evidence first: logs and run records go to the archive before the worktree is deleted.
        let archive = out_dir.join("archive");
        if let Err(e) = worktree::archive_and_remove(&args.root, &tree, &archive) {
            say(
                shard.out,
                &format!("[{label}] could not remove {}: {e}", tree.display()),
            );
        } else {
            say(
                shard.out,
                &format!(
                    "[{label}] worktree removed, logs archived in {}",
                    archive.display()
                ),
            );
        }
    }
    result
}

/// The part of a shard that runs inside its worktree.
fn shard_body(shard: &Shard<'_>, tree: &Path, out_dir: &Path) -> Result<Run, Error> {
    let args = shard.args;
    let label = format!("shard-{}", shard.index);
    // Every carried file and every target must be the main tree's bytes before any mutant runs.
    let target_files = targets(&shard.mutants);
    let mut check: Vec<PathBuf> = shard.carried.to_vec();
    check.extend(target_files.iter().cloned());
    let problems = worktree::verify_matches(&args.root, tree, &check);
    if !problems.is_empty() {
        return Err(Error::Snapshot(problems));
    }
    // Fixed ports differ per shard: shift the literals, then snapshot the shifted files.
    let offset = u32::try_from(shard.index).unwrap_or(0) * args.port_step;
    for spec in &args.ports {
        let path = tree.join(&spec.file);
        let text = fs::read_to_string(&path).map_err(|e| Error::io(&path, e))?;
        fs::write(&path, shift_ports(&text, &spec.ports, offset))
            .map_err(|e| Error::io(&path, e))?;
    }
    let snapshot = Snapshot::take(tree, &target_files)?;
    let problems = check_anchors(&shard.mutants, &mut |p| snapshot.text(p));
    if !problems.is_empty() {
        return Err(Error::Anchors(problems));
    }
    let checker = CommandChecker::new(shard.plan.clone(), tree.to_path_buf());
    if !args.no_baseline {
        match baseline(&checker, out_dir, &label, shard.stop)? {
            Some(d) => {
                checker.set_baseline(d);
                say(
                    shard.out,
                    &format!("[{label}] baseline passed in {:.1} s", d.as_secs_f64()),
                );
            }
            None => {
                return Ok(Run {
                    outcomes: Vec::new(),
                    stopped: true,
                });
            }
        }
    }
    run_mutants(
        &snapshot,
        &shard.mutants,
        &checker,
        out_dir,
        shard.stop,
        &mut |o| say(shard.out, &format!("[{label}] {}", o.line())),
    )
}

/// Writes `results.txt` and `results.json`, prints the summary and judges the survivors.
fn summarise(
    args: &RunArgs,
    mutants: &[Mutant],
    merged: &[Outcome],
    stopped: bool,
    out: &Out,
) -> Result<u8, Error> {
    let txt = args.out.join("results.txt");
    fs::write(&txt, results_text(merged)).map_err(|e| Error::io(&txt, e))?;
    let json = args.out.join("results.json");
    let body = serde_json::to_string_pretty(merged).map_err(|e| Error::List(e.to_string()))?;
    fs::write(&json, body).map_err(|e| Error::io(&json, e))?;
    let killed = merged.iter().filter(|o| o.status.killed()).count();
    let survivors: Vec<&str> = merged
        .iter()
        .filter(|o| !o.status.killed())
        .map(|o| o.id.as_str())
        .collect();
    let timeouts: Vec<&str> = merged
        .iter()
        .filter(|o| o.status == crate::runner::Status::KilledTimeout)
        .map(|o| o.id.as_str())
        .collect();
    say(
        out,
        &format!(
            "\n## summary\n\nkilled {killed} (by timeout: {}), survived {}: {}\nran {} of {} mutants\nresults: {}",
            timeouts.join(" "),
            survivors.len(),
            survivors.join(" "),
            merged.len(),
            mutants.len(),
            txt.display()
        ),
    );
    if stopped {
        say(
            out,
            "STOPPED: the live mutant was restored; the results are partial",
        );
        return Ok(STOPPED_EXIT);
    }
    if survivors.is_empty() {
        say(out, "PASS mutate: every mutant killed");
        return Ok(0);
    }
    let Some(list) = &args.equivalent else {
        say(out, "FAIL mutate: survivors and no --equivalent list");
        return Ok(1);
    };
    let listed = fs::read_to_string(list).map_err(|e| Error::io(list, e))?;
    let code = report_equivalence(merged, &listed, out);
    say(
        out,
        if code == 0 {
            "PASS mutate: every survivor is on the equivalent list"
        } else {
            "FAIL mutate: survivors not on the equivalent list"
        },
    );
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Request, Error> {
        parse_args(args.iter().map(ToString::to_string))
    }

    /// A full `run` command line parses into its fields and defaults.
    #[test]
    fn parses_a_run() {
        let request = parse(&[
            "run",
            "--root",
            "/r",
            "--list",
            "a.json",
            "--list",
            "b.json",
            "--file",
            "tp=apps/game/x.ts",
            "--suite",
            "mut",
            "--shards",
            "2",
            "--clean",
            "--port",
            "e2e.ts=4321",
            "--only",
            "T01",
            "--out",
            "o",
            "--",
            "bun",
            "test",
            "a",
        ])
        .unwrap();
        let Request::Run(args) = request else {
            panic!("not a run")
        };
        assert_eq!(args.lists.len(), 2);
        assert_eq!(args.files.get("tp"), Some(&PathBuf::from("apps/game/x.ts")));
        assert_eq!(args.check, ["bun", "test", "a"]);
        assert_eq!(
            (args.shards, args.suite.as_deref(), args.port_step),
            (2, Some("mut"), 10)
        );
        assert_eq!(args.timeout, TimeoutMode::Auto(3.0));
        assert_eq!(args.worktree.scope, ["apps", "packages", "tooling"]);
        assert_eq!(args.worktree.paths, args.worktree.scope);
        assert!(args.worktree.install && !args.in_place && args.worktree.clean);
        assert_eq!(args.ports[0].ports, [4321]);
    }

    /// Missing pieces and conflicting options are usage errors.
    #[test]
    fn usage_errors() {
        assert!(matches!(parse(&[]).unwrap(), Request::Help));
        assert!(parse(&["run", "--root", "/r", "--", "x"]).is_err());
        assert!(parse(&["run", "--root", "/r", "--list", "a"]).is_err());
        assert!(
            parse(&[
                "run",
                "--root",
                "/r",
                "--list",
                "a",
                "--in-place",
                "--shards",
                "2",
                "--",
                "x"
            ])
            .is_err()
        );
        assert!(parse(&["run", "--root", "/r", "--list", "a", "--bogus", "--", "x"]).is_err());
        assert!(parse(&["nope"]).is_err());
        assert!(parse(&["equivalent", "--results", "r"]).is_err());
    }
}
