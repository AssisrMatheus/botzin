import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { summariseLog } from './analysis.ts';

/** Finds the repository root so paths are repository-relative whatever the working directory. */
export const findRoot = (from: string) => {
  let directory = from;

  while (!existsSync(resolve(directory, 'pnpm-workspace.yaml'))) {
    const parent = dirname(directory);

    if (parent === directory) {
      return from;
    }

    directory = parent;
  }

  return directory;
};

export const root = findRoot(process.env.INIT_CWD ?? process.cwd());
export const workDirectory = join(root, 'work', 't-020');
export const gameDirectory = join(workDirectory, 'game');
export const prefixDirectory = join(workDirectory, 'prefix');
const stageDirectory = 'base/t020';
const source = join(root, 'vendor', 'Botzin!!!');
const installSource = join(
  source,
  'drive_c',
  'Program Files (x86)',
  'Green Land Studios',
  'BOTZIN'
);
const patchSource = join(source, 'Install', 'patch_install');

/** Prints a repository-relative path with forward slashes. */
export const shown = (path: string) =>
  relative(root, path).replaceAll('\\', '/');

/** Skips the uninstaller when copying the retail install. */
const keepInstallFile = (path: string) => !basename(path).startsWith('unins');

/** Skips the patch folder's runtime log and launcher batch file. */
const keepPatchFile = (path: string) =>
  !['console.log', 'play-mase.bat'].includes(basename(path));

/** Copies the patched install to `work/t-020/game` once. Never writes under `vendor/` (spec: docs/architecture/reverse-engineering.md#safety). */
export const prepare = () => {
  if (existsSync(join(gameDirectory, 'botzin.patch.exe'))) {
    return undefined;
  }

  if (!existsSync(installSource) || !existsSync(patchSource)) {
    return new Error(`original install not found under ${shown(source)}`);
  }

  cpSync(installSource, gameDirectory, {
    filter: keepInstallFile,
    recursive: true
  });
  cpSync(patchSource, gameDirectory, {
    filter: keepPatchFile,
    recursive: true
  });
  mkdirSync(prefixDirectory, { recursive: true });

  return undefined;
};

/** Looks a program up on PATH. */
const onPath = (name: string) =>
  spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
    stdio: 'ignore'
  }).status === 0;

/** Picks the launcher for this host: direct on Windows, Wine elsewhere (spec: docs/architecture/reverse-engineering.md#safety); Xvfb on Linux when present. */
const launcher = (args: readonly string[]) => {
  const environment = {
    ...process.env,
    WINEDEBUG: '-all',
    WINEDLLOVERRIDES: 'mscoree,mshtml=d',
    WINEPREFIX: prefixDirectory
  };

  if (process.platform === 'win32') {
    return {
      args: [...args],
      command: join(gameDirectory, 'botzin.patch.exe'),
      environment: process.env,
      mode: 'direct'
    };
  }

  const wine = onPath('wine') ? 'wine' : 'wine64';
  const wineArgs = [wine, 'botzin.patch.exe', ...args];

  return process.platform === 'linux' && onPath('xvfb-run')
    ? {
        args: ['-a', '-s', '-screen 0 1024x768x24', ...wineArgs],
        command: 'xvfb-run',
        environment,
        mode: 'wine+xvfb'
      }
    : { args: wineArgs.slice(1), command: wine, environment, mode: 'wine' };
};

/** Stops the game and every Wine process of this prefix. */
const stop = (child: ChildProcess) => {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore'
    });

    return;
  }

  spawnSync('wineserver', ['-k'], {
    env: { ...process.env, WINEPREFIX: prefixDirectory },
    stdio: 'ignore'
  });

  try {
    process.kill(-(child.pid ?? 0), 'SIGKILL');
  } catch {
    // The group already ended once wineserver closed the session.
  }
};

/** Lists every `.dso` under a directory, repository-relative to it. */
const listDsos = (directory: string): string[] =>
  readdirSync(directory, { recursive: true, withFileTypes: true }).flatMap(
    (entry) =>
      entry.isFile() && entry.name.endsWith('.dso')
        ? [join(entry.parentPath, entry.name)]
        : []
  );

export type Run = {
  readonly dsos: readonly {
    readonly bytes: Uint8Array;
    readonly path: string;
  }[];
  readonly elapsedMs: number;
  readonly log: ReturnType<typeof summariseLog>;
  readonly mode: string;
  readonly probeExecuted: boolean;
  readonly reachedMarker: boolean;
};

/**
 * Runs the engine once with the probe as its `-prefs` script, waits until it has initialised the server, then kills Wine.
 * `-prefs` is the one command-line route that executes a loose `.cs` (docs/research/scripts.md, compile harness).
 */
export const runOnce = async (
  probe: string,
  index: number,
  timeoutMs: number
): Promise<Run> => {
  // The engine and its console log use `/`-separated virtual paths on every platform.
  const staged = posix.join(stageDirectory, basename(probe));
  const logPath = join(gameDirectory, 'console.log');

  mkdirSync(join(gameDirectory, stageDirectory), { recursive: true });
  cpSync(probe, join(gameDirectory, stageDirectory, basename(probe)));
  rmSync(logPath, { force: true });

  for (const stale of listDsos(gameDirectory)) {
    rmSync(stale);
  }

  const { args, command, environment, mode } = launcher([
    '-mase',
    'none',
    '-prefs',
    staged
  ]);
  const output = join(workDirectory, `run-${String(index)}.log`);
  const child = spawn(command, args, {
    cwd: gameDirectory,
    detached: process.platform !== 'win32',
    env: environment,
    stdio: 'ignore'
  });
  const started = Date.now();
  const state = { exited: false };

  child.on('exit', () => {
    state.exited = true;
  });
  child.on('error', () => {
    state.exited = true;
  });

  /** Reads the engine's console log, empty until the engine creates it. */
  const readLog = () =>
    existsSync(logPath) ? readFileSync(logPath, 'latin1') : '';

  while (
    !state.exited &&
    Date.now() - started < timeoutMs &&
    !summariseLog(readLog()).booted
  ) {
    await sleep(500);
  }

  await sleep(2000);
  stop(child);

  const log = readLog();

  writeFileSync(output, log);

  const summary = summariseLog(log);

  return {
    dsos: listDsos(gameDirectory).map((path) => ({
      bytes: readFileSync(path),
      path
    })),
    elapsedMs: Date.now() - started,
    log: summary,
    mode,
    probeExecuted: summary.executing.includes(staged),
    reachedMarker: summary.booted
  };
};
