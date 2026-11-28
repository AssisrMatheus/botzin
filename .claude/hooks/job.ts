// Runs one shell command for the agent, the way AGENTS.md "Jobs" asks: inside `botzin.slice` on Linux (a named scope,
// stopped afterwards so nothing the command started survives), with a hard time limit, and with every failure turned
// into exit 2 and a one-line reason on stderr. `pre-bash.ts` rewrites heavy commands to call this.
//
//   bun .claude/hooks/job.ts --name <class> --timeout <seconds, 0 = none> --background <true|false> --cmd <base64>
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

import { BLOCK, sliceAvailable } from './lib.ts';

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

const command = Buffer.from(arg('cmd') ?? '', 'base64').toString('utf8');
const name = arg('name') ?? 'job';
const limit = Number(arg('timeout') ?? 0);
const background = arg('background') === 'true';
const started = Date.now();
const unit = `bz-${name}-${String(process.pid)}-${String(started)}`;
const inSlice = sliceAvailable();
const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
const events = `/sys/fs/cgroup/user.slice/user-${String(uid)}.slice/user@${String(uid)}.service/botzin.slice/memory.events`;

/** The slice's count of out-of-memory kills (0 off Linux). */
const oomKills = () => {
  if (!inSlice || !existsSync(events)) return 0;

  return Number(/oom_kill (\d+)/.exec(readFileSync(events, 'utf8'))?.[1] ?? 0);
};

/** Seconds since the job started, one decimal. */
const elapsed = () => Math.round((Date.now() - started) / 100) / 10;

/** Prints the reason for a failed job and exits with the blocking code. */
const fail = (reason: string): never => {
  process.stderr.write(`\n${reason}\n`);
  process.exit(BLOCK);
};

const oomBefore = oomKills();
const argv = inSlice
  ? [
      'systemd-run',
      '--user',
      '--scope',
      '--collect',
      '-q',
      // systemd-run expands `${VAR}` in the command it is given; the command is the agent's own shell text (quoted
      // heredocs included), so bash alone must expand it.
      '--expand-environment=no',
      '--slice=botzin.slice',
      `--unit=${unit}`
    ]
      .concat(limit > 0 ? ['-p', `RuntimeMaxSec=${String(limit + 30)}`] : [])
      .concat(['bash', '-c', command])
  : ['bash', '-c', command];
const [program = 'bash', ...args] = argv;
const child = spawn(program, args, {
  detached: !inSlice && process.platform !== 'win32',
  env: {
    ...process.env,
    BOTZIN_IN_SLICE: inSlice ? '1' : process.env.BOTZIN_IN_SLICE,
    CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4'
  },
  stdio: 'inherit'
});

let timedOut = false;

/** Stops the command and everything it started. */
const stopAll = () => {
  if (inSlice) {
    spawnSync('systemctl', ['--user', 'stop', `${unit}.scope`], {
      stdio: 'ignore'
    });
  } else if (process.platform === 'win32' && child.pid !== undefined) {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
      stdio: 'ignore'
    });
  } else if (child.pid !== undefined) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
};

const timer =
  limit > 0
    ? setTimeout(() => {
        timedOut = true;
        stopAll();
      }, limit * 1000)
    : undefined;

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    stopAll();
    process.exit(BLOCK);
  });
}

child.on('exit', (code, signal) => {
  if (timer) clearTimeout(timer);
  // Anything the command left behind (dev servers, browsers) goes with its scope.
  if (inSlice)
    spawnSync('systemctl', ['--user', 'stop', `${unit}.scope`], {
      stdio: 'ignore'
    });

  if (timedOut) {
    fail(
      `TIMED OUT after ${String(elapsed())} s (limit ${String(limit)} s): the run is invalid, not a FAIL. ` +
        (background
          ? 'Narrow it (one --mode, --only, --rows, one test file, cargo test -p <crate> <filter>) or find what hangs.'
          : 'Run it again with run_in_background: true (you are notified on exit), or narrow it.')
    );
  }
  if (oomKills() > oomBefore && code !== 0) {
    fail(
      'KILLED FOR MEMORY: botzin.slice (20 GB soft, 22 GB hard) ran out. The run is invalid, not a FAIL: run it again when fewer jobs are running, or narrow it.'
    );
  }
  if (code !== 0)
    fail(
      `FAILED (${signal ?? `exit ${String(code)}`}) after ${String(elapsed())} s. Read the output above.`
    );
  process.exit(0);
});
