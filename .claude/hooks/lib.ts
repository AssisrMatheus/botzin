// Shared helpers for the Claude Code hooks in this directory (`.claude/settings.json`). Every hook reads one JSON event
// on stdin, finishes in well under a second unless it is the end-of-turn gate, and reports a problem the agent must act
// on by printing it to stderr and exiting with 2, which Claude Code feeds back to the agent. Node built-ins only, run
// by Bun, so the hooks work on Windows, Linux and macOS (INV-PLATFORM-005).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root. */
export const ROOT =
  process.env.CLAUDE_PROJECT_DIR ??
  fileURLToPath(new URL('../../', import.meta.url));

/**
 * The repository's pinned Bun (root devDependency `bun`), which has `bun lint` and `bun fmt`. The hooks themselves run
 * on whatever `bun` is on PATH; the npm package names its binary `bun.exe` on every platform.
 */
export const REPO_BUN = join(ROOT, 'node_modules', 'bun', 'bin', 'bun.exe');

/** The exit code that makes Claude Code show stderr to the agent and block or continue. */
export const BLOCK = 2;

/** The fields of a hook event this directory reads. */
export type HookEvent = {
  agent_id?: string;
  agent_type?: string;
  hook_event_name?: string;
  session_id?: string;
  stop_hook_active?: boolean;
  task_subject?: string;
  tool_input?: Record<string, unknown>;
  tool_name?: string;
};

/** Reads the hook event from stdin. */
export const readEvent = (): HookEvent => {
  try {
    return JSON.parse(readFileSync(0, 'utf8')) as HookEvent;
  } catch {
    return {};
  }
};

/** Prints what the agent must do and exits with the blocking code. */
export const block = (lines: string[]): never => {
  process.stderr.write(`${lines.join('\n')}\n`);
  process.exit(BLOCK);
};

/** Prints a JSON object on stdout and exits 0. */
export const reply = (value: unknown): never => {
  process.stdout.write(JSON.stringify(value));
  process.exit(0);
};

/** The repository-relative path with forward slashes, or undefined when the path is outside the repository. */
export const repoPath = (path: string) => {
  const rel = relative(ROOT, path);

  return rel.startsWith('..') || rel === ''
    ? undefined
    : rel.split(sep).join('/');
};

/** Paths no hook formats, lints or tests: external sources, scratch, build output and dependencies. */
export const isSkipped = (rel: string) =>
  /^(vendor|work|binaries|target)\//.test(rel) ||
  /(^|\/)(node_modules|dist|dist-debug|\.astro|\.turbo)\//.test(rel);

/** Where the hooks keep their per-session state (git-ignored). */
const STATE = join(ROOT, 'work', '.claude-hooks');

/** The state file of one agent (the main agent or a subagent) in one session. */
export const stateFile = (event: HookEvent, kind: string) => {
  mkdirSync(STATE, { recursive: true });

  return join(
    STATE,
    `${event.session_id ?? 'none'}-${event.agent_id ?? 'main'}.${kind}`
  );
};

/** The files this agent edited in this session, oldest first, without duplicates. */
export const editedFiles = (event: HookEvent) => {
  const file = stateFile(event, 'edits');

  return existsSync(file)
    ? [
        ...new Set(readFileSync(file, 'utf8').split('\n').filter(Boolean))
      ].filter((rel) => existsSync(join(ROOT, rel)))
    : [];
};

/** A fingerprint of the given files' current contents (path, size and modification time). */
export const fingerprint = (rels: string[]) =>
  createHash('sha256')
    .update(
      rels
        .map((rel) => {
          const stat = statSync(join(ROOT, rel));

          return `${rel}:${String(stat.size)}:${String(stat.mtimeMs)}`;
        })
        .join('\n')
    )
    .digest('hex')
    .slice(0, 16);

/** Reads a small state value, or an empty string. */
export const readState = (event: HookEvent, kind: string) => {
  const file = stateFile(event, kind);

  return existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
};

/** Writes a small state value. */
export const writeState = (event: HookEvent, kind: string, value: string) => {
  writeFileSync(stateFile(event, kind), value);
};

/** The nearest directory at or above `rel`'s folder that holds `marker`, repository-relative ('' for the root). */
export const nearest = (rel: string, marker: string) => {
  let dir = dirname(join(ROOT, rel));

  while (dir.startsWith(ROOT)) {
    if (existsSync(join(dir, marker)))
      return relative(ROOT, dir).split(sep).join('/');
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return '';
};

/** True on Linux when `botzin.slice` exists and this process is not already inside it. */
export const sliceAvailable = () => {
  if (process.platform !== 'linux' || process.env.BOTZIN_IN_SLICE === '1')
    return false;
  if (
    !existsSync(join(homedir(), '.config', 'systemd', 'user', 'botzin.slice'))
  )
    return false;
  try {
    return !readFileSync('/proc/self/cgroup', 'utf8').includes('botzin.slice');
  } catch {
    return false;
  }
};

/** The outcome of one command. */
export type RunResult = {
  code: number;
  output: string;
  seconds: number;
  timedOut: boolean;
};

/**
 * Runs a command to completion, inside `botzin.slice` when it is available (a named scope that is stopped afterwards, so
 * nothing it started survives), with a hard timeout. Output is captured, stdout and stderr together.
 */
export const run = (
  command: string[],
  options: { cwd?: string; name: string; timeoutSeconds: number }
) => {
  const started = Date.now();
  const unit = `bz-hook-${options.name}-${String(process.pid)}-${String(started)}`;
  const argv = sliceAvailable()
    ? [
        'systemd-run',
        '--user',
        '--scope',
        '--collect',
        '-q',
        '--slice=botzin.slice',
        `--unit=${unit}`,
        '-p',
        `RuntimeMaxSec=${String(options.timeoutSeconds + 30)}`,
        ...command
      ]
    : command;
  const [program = '', ...args] = argv;
  const result = spawnSync(program, args, {
    cwd: join(ROOT, options.cwd ?? ''),
    encoding: 'utf8',
    env: {
      ...process.env,
      BOTZIN_IN_SLICE: argv === command ? process.env.BOTZIN_IN_SLICE : '1',
      FORCE_COLOR: '0'
    },
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeoutSeconds * 1000
  });

  if (argv !== command)
    spawnSync('systemctl', ['--user', 'stop', `${unit}.scope`], {
      stdio: 'ignore'
    });

  return {
    code: result.status ?? (result.error ? 127 : 1),
    output: `${result.stdout}${result.stderr}`,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    timedOut:
      result.error !== undefined &&
      'code' in result.error &&
      result.error.code === 'ETIMEDOUT'
  } satisfies RunResult;
};

/** The last `count` lines of a command's output. */
export const tail = (output: string, count: number) =>
  output.trimEnd().split('\n').slice(-count).join('\n');

/** Holds the pid of a closing-suites run in progress (`closing-suites.ts`); `pre-bash.ts` refuses commits meanwhile. */
export const CLOSING_RUN =
  process.env.BOTZIN_CLOSING_RUN ??
  join(ROOT, 'work', '.claude-hooks', 'closing-suites.run');

/** True while a process with this pid is alive. */
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** True while a closing-suites run is in progress. */
export const closingSuitesRunning = () =>
  existsSync(CLOSING_RUN) && alive(Number(readFileSync(CLOSING_RUN, 'utf8')));

/**
 * Why finishing the task file `rel` (text `text`) closes a unit of work, given the texts of every task still open or
 * blocked; undefined when its parent still has an open or blocked child. A parent (`## Children`, or `children:` on
 * its Agent line) and a task with no parent close their unit; a child closes its parent's section when it is the last.
 */
export const closesUnit = (rel: string, text: string, pending: string[]) => {
  const id = /T-\d+/.exec(rel)?.[0] ?? rel;
  if (/^## Children\b/m.test(text) || text.includes('(children:'))
    return `${id} (parent) is done`;
  // Both forms in use: `- **Parent:** T-360` and `Parent: [T-223](T-223-all-missions.md)`.
  const parent = /Parent:\**\s*\[?(T-\d+)\b/.exec(text)?.[1];
  if (parent === undefined) return `${id} is done`;
  const siblings = new RegExp(`Parent:\\**\\s*\\[?${parent}\\b`);
  return pending.some((other) => siblings.test(other))
    ? undefined
    : `${id} was the last open child of ${parent}`;
};
