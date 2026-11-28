// Cross-platform build script for `@botzin/accounts` (INV-PLATFORM-005, T-509).
// Installs `worker-build` 0.9.0 only when missing, then runs `worker-build --release`.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const WORKER_BUILD_VERSION = '0.9.0';
const EXE_SUFFIX = process.platform === 'win32' ? '.exe' : '';

/** Finds `worker-build` on PATH or under `~/.cargo/bin`. */
const findWorkerBuild = (): string | undefined => {
  const probe = spawnSync('worker-build', ['--version'], {
    stdio: 'pipe'
  });

  if (probe.status === 0) {
    return 'worker-build';
  }

  const cargoBin = join(
    homedir(),
    '.cargo',
    'bin',
    `worker-build${EXE_SUFFIX}`
  );

  if (existsSync(cargoBin)) {
    const binProbe = spawnSync(cargoBin, ['--version'], { stdio: 'pipe' });

    if (binProbe.status === 0) {
      return cargoBin;
    }
  }

  return undefined;
};

/** Runs a child process and exits with its code on failure. */
const runOrExit = (command: string, args: readonly string[]): void => {
  const result = spawnSync(command, args, {
    env: process.env,
    stdio: 'inherit'
  });

  if (result.error !== undefined) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

let workerBuild = findWorkerBuild();

if (workerBuild === undefined) {
  runOrExit('cargo', [
    'install',
    'worker-build',
    '--version',
    WORKER_BUILD_VERSION,
    '--locked'
  ]);
  workerBuild = findWorkerBuild() ?? 'worker-build';
}

runOrExit(workerBuild, [
  process.env.BOTZIN_WORKER_DEV === '1' ? '--dev' : '--release'
]);
