// T-281: what every browser harness entry point shares. `enterHarness` (1) relaunches the run into `botzin.slice` on
// Linux (owner, 2026-11-12: the harness puts itself in the slice so its launch is bound by the slice's memory limits;
// Windows and macOS run directly), (2) arms a hard per-run timeout, (3) makes every exit path (normal end, thrown
// error, timeout, SIGINT, SIGTERM, SIGHUP) stop what the run started, and (4) sweeps orphans left by crashed runs.
// Servers and browser sessions register through `trackProcess` and `trackSession` (`browser.ts` does the latter).
// Cleanup is synchronous so it also runs from the `exit` event.
import { spawn, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Set in the environment of a run that is already inside `botzin.slice` (or that must not relaunch). */
export const SLICE_MARKER = 'BOTZIN_IN_SLICE';
/** Exit code of a run that hit its hard timeout (the `timeout(1)` convention). */
export const TIMEOUT_EXIT = 124;
/** Environment variable holding the pid of the harness that started a process, for the sweep. */
export const OWNER_MARKER = 'BOTZIN_HARNESS_OWNER';
/** Where the per-server Vite caches live (`dev-cache.ts`); each is `.vite-e2e-<harness pid>-<port>`, a retired template is `.vite-e2e-old-<harness pid>-<n>`. */
export const CACHE_ROOT = fileURLToPath(
  new URL('../node_modules/', import.meta.url)
);
const SLICE = 'botzin.slice';
const LEASES = join(tmpdir(), 'botzin-harness');

const cleanups: (() => void)[] = [];
const sessions = new Set<string>();
const pids = new Set<number>();
let lease: string | undefined;
let cleaned = false;

/** One process of the table. */
type Row = { args: string; etime: number; pid: number; ppid: number };

/** Seconds in a `ps` `etime` field (`[[dd-]hh:]mm:ss`). */
const elapsedSeconds = (field: string) => {
  const [days, clock] = field.includes('-')
    ? (field.split('-') as [string, string])
    : ['0', field];
  const parts = clock.split(':').map(Number);

  return (
    Number(days) * 86_400 +
    parts.reduceRight(
      (sum, part, index) => sum + part * 60 ** (parts.length - 1 - index),
      0
    )
  );
};

/** The process table (empty on Windows). */
const processTable = (): Row[] => {
  if (process.platform === 'win32') return [];

  const result = spawnSync('ps', ['-eo', 'pid=,ppid=,etime=,args='], {
    encoding: 'utf8'
  });

  return result.stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);

    return match === null
      ? []
      : [
          {
            args: match[4] ?? '',
            etime: elapsedSeconds(match[3] ?? '0'),
            pid: Number(match[1]),
            ppid: Number(match[2])
          }
        ];
  });
};

/** Kills `pid` and everything below it, leaves first. */
export const killTree = (pid: number, table: Row[] = processTable()) => {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);

    return;
  }

  const order: number[] = [];
  /** Visits one process and its children, children first. */
  const visit = (parent: number) => {
    for (const row of table) {
      if (row.ppid === parent) visit(row.pid);
    }

    order.push(parent);
  };

  visit(pid);

  for (const target of order) {
    try {
      process.kill(target, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
};

/** True while a process with this id exists. */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** Closes one agent-browser session; its daemon, Chrome and Xvfb go with it. */
const closeSession = (session: string) => {
  spawnSync('agent-browser', ['--session', session, 'close'], {
    stdio: 'ignore',
    timeout: 15_000
  });
};

/** Lists live daemons without opening a session. An unavailable CLI leaves orphan leases for a later sweep. */
const activeSessions = () => {
  const result = spawnSync('agent-browser', ['session', 'list', '--json'], {
    encoding: 'utf8',
    timeout: 15_000
  });
  if (result.status !== 0) return undefined;

  try {
    const list = JSON.parse(result.stdout) as {
      data?: { sessions?: string[] };
    };
    return Array.isArray(list.data?.sessions)
      ? new Set(list.data.sessions)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Writes this run's lease: the sessions and process ids the sweep must treat as a live run's, or as orphans if it dies. */
const writeLease = () => {
  if (lease === undefined) return;

  try {
    writeFileSync(
      lease,
      JSON.stringify({ pids: [...pids], sessions: [...sessions] })
    );
  } catch {
    // The lease only helps the sweep.
  }
};

/** Registers a cleanup that runs once at the end of the run, last registered first. */
export const track = (cleanup: () => void) => {
  cleanups.push(cleanup);
};

/** Registers a child process (a dev server, a relay): its whole tree is killed at the end. */
export const trackProcess = <T extends { kill: () => unknown; pid: number }>(
  child: T
) => {
  pids.add(child.pid);
  writeLease();
  track(() => {
    killTree(child.pid);
  });

  return child;
};

/** Registers an agent-browser session: it is closed at the end. */
export const trackSession = (session: string) => {
  if (sessions.has(session)) return;

  sessions.add(session);
  writeLease();
};

/** Removes a successfully closed session from both exit cleanup and crash recovery. */
export const releaseSession = (session: string) => {
  if (sessions.delete(session)) writeLease();
};

/** Runs every registered cleanup once, then drops this run's lease. */
export const cleanupAll = () => {
  if (cleaned) return;

  cleaned = true;

  for (const session of sessions) closeSession(session);
  sessions.clear();

  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      cleanup();
    } catch {
      // One failed cleanup never blocks the others.
    }
  }

  if (lease !== undefined) rmSync(lease, { force: true });
};

/** The value of `--name <value>` in argv. */
const flag = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** Reads `/proc/self/cgroup` (Linux) and says whether the run already sits in the slice. */
const insideSlice = () => {
  if (process.env[SLICE_MARKER] === '1') return true;
  if (process.env.BOTZIN_FORCE_SLICE === '1') return false;

  try {
    return readFileSync('/proc/self/cgroup', 'utf8').includes(SLICE);
  } catch {
    return false;
  }
};

/** True when `systemd-run --user` works and the slice unit exists. */
const sliceAvailable = () =>
  spawnSync('systemctl', ['--user', 'cat', SLICE], { stdio: 'ignore' })
    .status === 0 &&
  spawnSync('systemd-run', ['--version'], { stdio: 'ignore' }).status === 0;

/** Re-runs this command in the slice and resolves to the child's exit code. */
const relaunch = (name: string, timeoutSeconds: number) =>
  new Promise<number>((resolve) => {
    const child = spawn(
      'systemd-run',
      [
        '--user',
        '--scope',
        '--collect',
        '-q',
        // systemd-run would expand `${VAR}` in the forwarded arguments; pass them through unchanged.
        '--expand-environment=no',
        `--slice=${SLICE}`,
        `--unit=bz-harness-${name}-${String(process.pid)}`,
        '-p',
        `RuntimeMaxSec=${String(Math.ceil(timeoutSeconds * 2 + 120))}`,
        process.execPath,
        ...process.argv.slice(1)
      ],
      { env: { ...process.env, [SLICE_MARKER]: '1' }, stdio: 'inherit' }
    );

    for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) {
      process.on(signal, () => child.kill(signal));
    }

    child.on('exit', (code, signal) => {
      resolve(code ?? (signal === null ? 1 : 128));
    });
    child.on('error', () => {
      resolve(-1);
    });
  });

/** The harness pid a process was started under (`OWNER_MARKER` in its environment), when readable (Linux). */
const ownerOf = (pid: number) => {
  try {
    const environment = readFileSync(`/proc/${String(pid)}/environ`, 'utf8');
    const owner = new RegExp(`(?:^|\\0)${OWNER_MARKER}=(\\d+)`).exec(
      environment
    )?.[1];

    return owner === undefined ? undefined : Number(owner);
  } catch {
    return undefined;
  }
};

/**
 * T-268: removes the per-server cache directories of harnesses that are no longer alive (`.vite-e2e-<pid>-...` in `root`).
 * The same owner rule as the process sweep: a directory whose harness is alive, or is this one, is never touched; the
 * shared template (`.vite-e2e`, no pid) is never touched either.
 */
export const sweepCaches = (root: string = CACHE_ROOT) => {
  let names: string[] = [];

  try {
    names = readdirSync(root);
  } catch {
    return;
  }

  for (const name of names) {
    const owner = /^\.vite-e2e-(?:old-)?(\d+)-/.exec(name)?.[1];

    if (
      owner !== undefined &&
      Number(owner) !== process.pid &&
      !alive(Number(owner))
    ) {
      rmSync(join(root, name), { force: true, recursive: true });
    }
  }
};

/**
 * Kills every process whose environment carries `OWNER_MARKER` naming a harness that is no longer alive (its servers,
 * agent-browser daemons, Chrome and Xvfb all inherit the marker). A process without the marker, or whose harness is
 * alive, is never touched: sessions and servers started by anyone else are safe.
 */
export const sweepMarked = (table: Row[] = processTable()) => {
  for (const row of table) {
    const owner = ownerOf(row.pid);

    if (owner !== undefined && owner !== process.pid && !alive(owner)) {
      killTree(row.pid, table);
    }
  }

  sweepCaches();
};

/**
 * Sweeps orphans of crashed runs: the sessions and servers named by dead leases, then every process marked with a
 * dead harness's pid (`sweepMarked`). Nothing a harness did not start is touched.
 */
export const sweepOrphans = () => {
  mkdirSync(LEASES, { recursive: true });
  const table = processTable();

  let liveSessions: Set<string> | undefined;
  for (const file of readdirSync(LEASES)) {
    const owner = Number(file.replace('.json', ''));
    const path = join(LEASES, file);

    if (!Number.isInteger(owner) || owner === process.pid) continue;

    let body: { pids?: number[]; sessions?: string[] } = {};

    try {
      body = JSON.parse(readFileSync(path, 'utf8')) as typeof body;
    } catch {
      // An unreadable lease counts as empty.
    }

    if (alive(owner)) continue;

    if (body.sessions?.length) {
      liveSessions ??= activeSessions();
      if (liveSessions === undefined) continue;
      for (const session of body.sessions) {
        if (liveSessions.delete(session)) closeSession(session);
      }
    }
    rmSync(path, { force: true });
  }

  sweepMarked(table);
};

/**
 * Call first in an entry point. On Linux outside the slice it relaunches the whole command into `botzin.slice` and
 * exits with its code; otherwise it arms the timeout (`--timeout <seconds>`, default `defaultSeconds`), the signal
 * and exit handlers and the start-up sweep, and returns.
 */
export const enterHarness = async (name: string, defaultSeconds: number) => {
  const timeoutSeconds = Number(flag('timeout') ?? defaultSeconds);

  if (
    process.platform === 'linux' &&
    !insideSlice() &&
    process.env.BOTZIN_NO_SLICE !== '1' &&
    sliceAvailable()
  ) {
    const code = await relaunch(name, timeoutSeconds);

    if (code >= 0) process.exit(code);
  }

  mkdirSync(LEASES, { recursive: true });
  process.env[OWNER_MARKER] = String(process.pid);
  lease = join(LEASES, `${String(process.pid)}.json`);
  writeLease();
  sweepOrphans();

  /** Runs the cleanup, then leaves with the given code. */
  const leave = (code: number) => {
    cleanupAll();
    process.exit(code);
  };

  process.on('exit', cleanupAll);
  process.on('SIGHUP', () => {
    leave(129);
  });
  process.on('SIGINT', () => {
    leave(130);
  });
  process.on('SIGTERM', () => {
    leave(143);
  });
  process.on('uncaughtException', (error) => {
    console.error(error);
    leave(1);
  });
  process.on('unhandledRejection', (error) => {
    console.error(error);
    leave(1);
  });

  setTimeout(() => {
    console.log(
      `FAIL ${name} summary: TIMED OUT after ${String(timeoutSeconds)} s (--timeout)`
    );
    leave(TIMEOUT_EXIT);
  }, timeoutSeconds * 1000).unref();
};
