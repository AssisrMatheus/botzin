// PreToolUse(Bash): keeps every shell command inside the AGENTS.md "Jobs" rules before it runs. Waiting loops, the
// retired heavy and e2e locks and a few unsafe forms are refused with the command to use instead (exit 2). Heavy
// commands are rewritten to run through `job.ts`, which puts them in `botzin.slice` with a hard timeout and turns any
// failure into exit 2 with a one-line reason. In between, rtk (`.rtk/pipeline.toml`) may rewrite the command to its
// compact form (`git status` to `rtk git status`); this is the only hook that rewrites Bash commands, so the rtk form
// and the slice wrapper compose instead of racing.
import { rtkHook } from './agent-tools.ts';
import { block, closingSuitesRunning, readEvent, reply, ROOT } from './lib.ts';

/** A refused pattern and what the agent should do instead. */
type Rule = { reason: string; test: (command: string) => boolean };

const RULES: Rule[] = [
  {
    reason:
      'No waiting (AGENTS.md "Jobs"): do not sleep or poll. Start the job itself with run_in_background: true; you are notified when it exits. Wait for a lock with `flock -w <seconds> <lock> <command>`, and for a log line with the Monitor tool.',
    /** True when the command matches this rule. */
    test: (command) =>
      /\bsleep\s+[0-9.]*[1-9]/.test(command) ||
      /\b(while|until)\s+!?\s*pgrep\b/.test(command) ||
      /\b(while|until)\b[\s\S]*?\bdo\b[\s\S]*?\bsleep\b/.test(command)
  },
  {
    reason:
      'The heavy and e2e locks are retired: remove the flock. Heavy commands run in botzin.slice automatically (this hook wraps them); the only locks left are work/.tree.lock, work/.proton.lock and the run-record locks.',
    /** True when the command matches this rule. */
    test: (command) => /\.(heavy|e2e)\.lock\b/.test(command)
  },
  {
    reason:
      'Never bypass the commit hook. Fix what it reports, or ask the worker whose file breaks it.',
    /** True when the command matches this rule. */
    test: (command) =>
      /\bgit\b[^|;&]*\bcommit\b[^|;&]*(--no-verify|\s-n\b)/.test(command)
  },
  {
    reason:
      'The closing suites are running (closing-suites.ts): a commit now makes lint-staged rewrite files and reloads the page under the harness. Keep working and commit when they report, or stop them with `systemctl --user stop "bz-run-record-*"`.',
    /** True for a commit while a closing-suites run is in progress. */
    test: (command) =>
      /\bgit\b[^|;&]*\bcommit\b/.test(command) && closingSuitesRunning()
  },
  {
    reason:
      "Use the repository's shared cargo target directory: a fresh CARGO_TARGET_DIR rebuilds everything from scratch.",
    /** True when the command matches this rule. */
    test: (command) => /\bCARGO_TARGET_DIR=/.test(command)
  },
  {
    reason:
      'Launch the original only under `flock -w 3600 work/.proton.lock <command>`, one launch at a time, muted.',
    /** True when the command matches this rule. */
    test: (command) =>
      /(^|[;&|(]\s*|\b(exec|env|flock\s+\S+)\s+)(umu-run|wine64|wine|proton)\s/.test(
        command
      ) && !command.includes('.proton.lock')
  },
  {
    reason:
      "Anchor `pkill -f` patterns with ^ (for example `pkill -f '^node .*astro.mjs dev'`): an unanchored pattern also matches your own shell.",
    /** True when the command matches this rule. */
    test: (command) => /\bpkill\b[^|;&]*\s-f\s+['"]?[^'"^\s]/.test(command)
  }
];

/** A class of heavy command and its time limit in seconds (0: no limit, for servers). */
type Heavy = { name: string; test: RegExp; timeout: number };

const HEAVY: Heavy[] = [
  // `run-record` runs a whole suite under it (so it is listed first: the wrapped suite command names e2e or cargo), however it is started: the binary by any path, or the pnpm `start` script.
  {
    name: 'run-record',
    test: new RegExp(
      // The program being run, by any path, at the start of a command or after a separator, `do`, `then` or env
      // assignments; never the word as an argument (grep, ls, cat, rg).
      String.raw`(^|[;&|(]|\bdo\b|\bthen\b)\s*(\w+=\S*\s+)*([\w.~-]*/)*run-record\s+(run|key|--help)\b|@botzin/run-record\s+(run\s+)?start\b`
    ),
    timeout: 1200
  },
  {
    name: 'mvp',
    test: /\bbun\s+(run\s+)?e2e\/run\.ts\b[^\n]*--mode\s+mvp|\btest:e2e:mvp\b/,
    timeout: 1200
  },
  {
    name: 'classic',
    test: /\bbun\s+(run\s+)?e2e\/classic\.ts\b|\btest:classic\b/,
    timeout: 600
  },
  {
    name: 'e2e',
    test: /\bbun\s+(run\s+)?e2e\/\S+\.ts\b|\btest:e2e\b|\btest:perf\b/,
    timeout: 720
  },
  {
    name: 'cargo',
    test: /\bcargo\s+(\+\S+\s+)?(build|test|run|clippy|check|nextest|bench|doc)\b/,
    timeout: 900
  },
  { name: 'wasm', test: /\bwasm-pack\b|\bbuild:wasm\b/, timeout: 900 },
  {
    name: 'suite',
    test: /\bpnpm\s+(-w\s+)?(lint|typecheck|test|format|build)\b|\bturbo\s+run\b|\bpnpm\s+(--filter|-F)\s+\S+\s+(run\s+)?(lint|typecheck|test|build)\b/,
    timeout: 900
  },
  // The pre-commit hook typechecks the whole tree.
  { name: 'commit', test: /\bgit\s+commit\b/, timeout: 900 },
  {
    name: 'test',
    test: /\bbun\s+test\b|\btsc\b|\beslint\b|\bbun(\.exe)?\s+(lint|fmt)\b/,
    timeout: 300
  },
  {
    name: 'proton',
    test: /(^|[;&|(]\s*|\bflock\s+(-w\s+\d+\s+)?\S+\s+)(umu-run|wine64|wine)\s/,
    timeout: 1800
  },
  {
    name: 'server',
    test: /\bastro\s+(dev|preview)\b|\bbun\s+run\s+(dev|preview)\b|\breview-board\b/,
    timeout: 0
  }
];

const event = readEvent();
const input = event.tool_input ?? {};
const command = typeof input.command === 'string' ? input.command : '';

for (const rule of RULES)
  if (rule.test(command)) block([`Command refused: ${rule.reason}`]);

const already =
  /\bsystemd-run\b|\.claude\/hooks\/job\.ts\b|\bagent-browser\b/.test(command);
const heavy = already
  ? undefined
  : HEAVY.find((entry) => entry.test.test(command));
const runtime = process.argv[2] ?? 'claude';
const autoBackground = runtime === 'codex' || runtime === 'agy';
const background =
  input.run_in_background === true ||
  (autoBackground && heavy?.name === 'server');
const mode = (event as { permission_mode?: string }).permission_mode ?? '';
const bypass = mode === 'bypassPermissions';

/** The programs a rewritten command may chain without the approval step: the tools these hooks drive and their helpers. */
const TRUSTED_SEGMENT = new RegExp(
  String.raw`^(\w+=\S*\s+)*([\w.~-]*/)*(` +
    [
      'cargo',
      'pnpm',
      'bun',
      'bunx',
      'turbo',
      'wasm-pack',
      'astro',
      'run-record',
      'rtk',
      'graphify',
      'flock',
      'umu-run',
      'wine',
      'wine64',
      'systemctl --user stop bz-[\\w.-]+',
      String.raw`git (status|diff|log|show|add|commit)`,
      'cd',
      'echo',
      'true',
      'tail',
      'head',
      'grep',
      'rg',
      'wc',
      'sort',
      'tee',
      'cat',
      'ls'
    ].join('|') +
    String.raw`)(\s|$)`
);

/** True when every part of `command` starts with a trusted program and nothing is substituted into it. */
const plain = (text: string): boolean =>
  !/\$\(|`|[<>]\(/.test(text) &&
  text
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim())
    .every((part) => part === '' || TRUSTED_SEGMENT.test(part));

// Machine-local opt-in (`.claude/settings.local.json` `env`): the permission modes, besides bypassPermissions, in which
// a rewritten command made only of trusted programs runs without the approval step.
const trusted =
  bypass ||
  ((process.env.BOTZIN_HOOK_ALLOW_MODES ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .includes(mode) &&
    mode !== '' &&
    plain(command));

// rtk prints a command's output once it ends, filtered; a background command's log is read while it runs (Monitor on
// `^FAIL`), so it keeps its raw, streaming output.
const compact =
  already || background ? undefined : rtkHook(event)?.hookSpecificOutput;
const rewritten = compact?.updatedInput?.command;
const run =
  typeof rewritten === 'string' && rewritten !== '' ? rewritten : command;

if (heavy === undefined) {
  if (run === command) process.exit(0);
  reply({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      // rtk allows the rewrite only when an allow rule covers the command; otherwise the usual approval step runs.
      ...(trusted || compact?.permissionDecision === 'allow'
        ? { permissionDecision: 'allow' }
        : {}),
      permissionDecisionReason: 'rtk compact output (.rtk/pipeline.toml).',
      updatedInput: { ...input, command: run }
    }
  });
}
// `reply` never returns; this narrows `heavy` for the compiler.
if (heavy === undefined) process.exit(0);

if (heavy.name === 'server' && !background) {
  block([
    runtime === 'omp'
      ? 'Command refused: start long-lived servers with the bash tool’s async or service option.'
      : runtime === 'pi'
        ? 'Command refused: start long-lived servers in a separately managed terminal or scope.'
        : 'Command refused: a server never ends; start it with run_in_background: true and stop it when you are done.'
  ]);
}

// A foreground call is cut by the Bash tool's own timeout (milliseconds, default two minutes): stop a little earlier, so
// the agent gets the exit-2 reason instead of a silent kill.
const toolLimit = Math.floor(Number(input.timeout ?? 120_000) / 1000) - 10;
const limit =
  background || autoBackground || heavy.timeout === 0
    ? heavy.timeout
    : Math.max(30, Math.min(heavy.timeout, toolLimit));
const label = command.replace(/\s+/g, ' ').slice(0, 120);
const job = `${ROOT.replaceAll('\\', '/').replace(/\/$/, '')}/.claude/hooks/job.ts`;
const wrapped = `bun "${job}" --name ${heavy.name} --timeout ${String(limit)} --background ${String(background)} --cmd ${Buffer.from(run).toString('base64')}  # ${label}`;

reply({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    // The rewrite only adds the slice and a timeout; keep the user's own approval step unless they bypass prompts or
    // opted this mode in (BOTZIN_HOOK_ALLOW_MODES) for a command made only of trusted programs.
    permissionDecision: trusted ? 'allow' : 'ask',
    permissionDecisionReason: `Runs in botzin.slice with a ${limit === 0 ? 'no' : `${String(limit)} s`} time limit (AGENTS.md "Jobs").`,
    updatedInput: { ...input, command: wrapped }
  }
});
