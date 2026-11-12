// T-281 oracle part: a harness killed mid-run leaves no orphan, a timeout cleans up and exits 124, a throw cleans up,
// a bare launch lands in botzin.slice and a wrapped one does not nest.
import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sweepCaches, sweepMarked, TIMEOUT_EXIT } from './harness-lifecycle.ts';

const FIXTURE = fileURLToPath(
  new URL('./harness-lifecycle.fixture.ts', import.meta.url)
);

/** True while the process exists. */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

/** Starts the fixture and resolves with the child it reported once it printed READY. */
const start = async (
  args: string[] = [],
  env: Record<string, string> = { BOTZIN_IN_SLICE: '1' }
) => {
  const harness = Bun.spawn([process.execPath, FIXTURE, ...args], {
    env: { ...process.env, ...env },
    stderr: 'ignore',
    stdout: 'pipe'
  });
  const reader = harness.stdout.getReader();
  let text = '';

  while (!text.includes('\n')) {
    const { done, value } = await reader.read();

    if (done) break;
    text += new TextDecoder().decode(value);
  }

  const [, pid, marker, cgroup] = text.split(' ');

  return {
    cgroup: cgroup ?? '',
    harness,
    marker,
    pid: Number(pid),
    /** Reads the rest of the harness output. */
    rest: async () => {
      let more = text;

      for (;;) {
        const { done, value } = await reader.read();

        if (done) break;
        more += new TextDecoder().decode(value);
      }

      return more;
    }
  };
};

/** Polls until the process is gone (the kill is synchronous in the harness, this only absorbs reaping). */
const gone = async (pid: number) => {
  for (let i = 0; i < 50 && alive(pid); i += 1) await Bun.sleep(100);

  return !alive(pid);
};

test.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)(
  '%s mid-run leaves no orphan',
  async (signal) => {
    const run = await start();

    expect(alive(run.pid)).toBe(true);
    run.harness.kill(signal);
    await run.harness.exited;
    expect(await gone(run.pid)).toBe(true);
  }
);

test('a thrown error leaves no orphan', async () => {
  const run = await start(['--throw']);

  expect(await run.harness.exited).toBe(1);
  expect(await gone(run.pid)).toBe(true);
});

test('the hard timeout cleans up and exits with a summary', async () => {
  const run = await start(['--timeout', '2']);
  const code = await run.harness.exited;

  expect(code).toBe(TIMEOUT_EXIT);
  expect(await run.rest()).toContain('summary: TIMED OUT after 2 s');
  expect(await gone(run.pid)).toBe(true);
});

test('a SIGKILLed harness is swept by the next start', async () => {
  const run = await start();

  run.harness.kill('SIGKILL');
  await run.harness.exited;
  expect(alive(run.pid)).toBe(true);

  const next = await start(['--timeout', '3']);

  expect(await gone(run.pid)).toBe(true);
  next.harness.kill('SIGTERM');
  await next.harness.exited;
});

const sliceReady =
  process.platform === 'linux' &&
  spawnSync('systemctl', ['--user', 'cat', 'botzin.slice'], { stdio: 'ignore' })
    .status === 0;

test.skipIf(!sliceReady)(
  'a bare launch lands in botzin.slice and a wrapped one does not nest',
  async () => {
    const bare = await start(['--timeout', '20'], {
      BOTZIN_FORCE_SLICE: '1',
      BOTZIN_IN_SLICE: '0'
    });

    expect(bare.cgroup).toContain('botzin.slice');
    expect(bare.cgroup).toContain('bz-harness-fixture-');
    bare.harness.kill('SIGTERM');
    await bare.harness.exited;
    expect(await gone(bare.pid)).toBe(true);

    const wrapped = await start(['--timeout', '20'], { BOTZIN_IN_SLICE: '1' });

    expect(wrapped.cgroup).not.toContain('bz-harness-fixture-');
    wrapped.harness.kill('SIGTERM');
    await wrapped.harness.exited;
  }
);

/** Starts a detached marked process (reparented to init or a subreaper) and returns its pid. */
const detached = async (owner: string | undefined) => {
  const shell = Bun.spawn(
    [
      'sh',
      '-c',
      `"${process.execPath}" -e "setInterval(() => {}, 1000)" >/dev/null 2>&1 & echo $!`
    ],
    {
      env: {
        ...process.env,
        ...(owner === undefined ? {} : { BOTZIN_HARNESS_OWNER: owner })
      },
      stdout: 'pipe'
    }
  );

  return Number((await new Response(shell.stdout).text()).trim());
};

test.skipIf(process.platform !== 'linux')(
  'the sweep kills only processes marked with a dead harness',
  async () => {
    const unmarked = await detached(undefined);
    const live = await detached(String(process.pid));
    const dead = await detached('999999');

    expect(alive(dead)).toBe(true);
    sweepMarked();
    expect(await gone(dead)).toBe(true);
    expect(alive(unmarked)).toBe(true);
    expect(alive(live)).toBe(true);
    process.kill(unmarked);
    process.kill(live);
  }
);

test('the cache sweep removes only the directories of dead harnesses', () => {
  const root = mkdtempSync(join(tmpdir(), 'botzin-cache-'));
  const names = {
    dead: '.vite-e2e-999999-4000',
    deadOld: '.vite-e2e-old-999999-4000',
    live: `.vite-e2e-${String(process.pid)}-4001`,
    template: '.vite-e2e',
    unrelated: '.vite'
  };

  for (const name of Object.values(names)) {
    mkdirSync(join(root, name, 'deps'), { recursive: true });
  }

  sweepCaches(root);
  expect(existsSync(join(root, names.dead))).toBe(false);
  expect(existsSync(join(root, names.deadOld))).toBe(false);
  expect(existsSync(join(root, names.live))).toBe(true);
  expect(existsSync(join(root, names.template))).toBe(true);
  expect(existsSync(join(root, names.unrelated))).toBe(true);
  rmSync(root, { force: true, recursive: true });
});
