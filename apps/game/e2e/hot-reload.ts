// T-332 oracle item 1: the e2e dev server (`e2e/astro.e2e.config.mjs`) never hot-updates or reloads a page when a source
// file is saved. It starts the server, opens a match, sets a marker on `window`, rewrites `Hud.tsx`, `PureHud.tsx`, a renderer
// file and an effects file with their current bytes (a repeated touch loop, so a worker's own edits in the same files are
// never reverted), waits, and checks the console, the marker and `window.botzin`.
//
//   bun run e2e/hot-reload.ts [--config e2e/astro.e2e.config.mjs] [--seconds 8] [--browser PATH]
//
//   1. no `[vite]` hot update, page reload or full reload line in the page console
//   2. the marker set before the touch is still on `window` (the same page instance)
//   3. `window.botzin` is defined
//
// `--config` takes a path relative to the app (or absolute): the T-332 failing-first run points it at HEAD's config.
// The touch rewrites bytes synchronously (read, write in one tick) and uses no POSIX tool (INV-PLATFORM-005).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 100;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** The files the check rewrites: both HUDs, a renderer file and an effects file (all imported by a match page). */
const TOUCHED = [
  'src/shell/Hud.tsx',
  'src/shell/PureHud.tsx',
  'src/scenes/match/scene.ts',
  'src/render-kit/effects/splash.ts'
];
const TOUCH_INTERVAL_MS = 500;
/** What a hot update, a reload or a re-optimisation prints (`vite/dist/client/client.mjs`). */
const UPDATE_LINE =
  /\[vite\] (hot updated|page reload|invalidate|program reload|css hot updated|server connection lost|optimized dependencies changed)/;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) return;

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Starts the e2e dev server with the given config on a free port and waits until it answers. */
const startServer = async (config: string) => {
  const probe = Bun.serve({
    /** Holds a free port briefly for the dev server. */
    fetch: () => new Response(''),
    port: 0
  });
  const port = probe.port ?? 0;

  void probe.stop(true);

  const cache = devCache(port);
  const child = trackProcess(
    Bun.spawn(
      [
        'bun',
        'run',
        'dev',
        '--host',
        '127.0.0.1',
        '--ignore-lock',
        '--port',
        String(port),
        '--config',
        config
      ],
      {
        cwd: APP,
        env: { ...process.env, ...cache.env, ASTRO_TELEMETRY_DISABLED: '1' },
        stderr: 'pipe',
        stdout: 'pipe'
      }
    )
  );
  const url = gamePageUrl(port);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) {
        return {
          /** Stops the server process. */
          stop: () => {
            child.kill();
            cache.remove();
          },
          url
        };
      }
    } catch {
      // Not listening yet.
    }

    await Bun.sleep(POLL_MS);
  }

  child.kill();
  cache.remove();
  throw new Error(`the dev server did not answer on ${url}`);
};

/** Rewrites each file with the bytes it holds now: the content never changes, only the modification time. */
const touch = () => {
  for (const file of TOUCHED) {
    const path = resolve(APP, file);

    writeFileSync(path, readFileSync(path));
  }
};

/** Opens a match, touches the files for `seconds` and returns the checks. */
export const hotReloadChecks = async (
  url: string,
  launchArgs: string[],
  seconds: number
) => {
  const checks: { detail: string; name: string; ok: boolean }[] = [];
  const browser = createBrowser({ launchArgs });

  try {
    await browser.run(['open', `${url}?match&debug&script=fire`]);
    await waitFor(browser, READY, 'the match to be ready');
    await browser.evaluate('window.__t332 = "marker"');
    await Bun.sleep(1000);

    const end = Date.now() + seconds * 1000;
    let touches = 0;

    while (Date.now() < end) {
      touch();
      touches += 1;
      await Bun.sleep(TOUCH_INTERVAL_MS);
    }

    await Bun.sleep(2000);

    const consoleJson = JSON.parse(
      await browser.run(['console', '--json'])
    ) as {
      data?: { messages?: { text?: string }[] };
    };
    const updates = (consoleJson.data?.messages ?? []).filter((message) =>
      UPDATE_LINE.test(JSON.stringify(message))
    );
    const state = await browser.evaluate<{ botzin: boolean; marker: unknown }>(
      '({ botzin: window.botzin !== undefined, marker: window.__t332 ?? null })'
    );

    checks.push(
      {
        detail: `${String(touches)} touches of ${TOUCHED.join(', ')}; ${JSON.stringify(updates)}`,
        name: 'no [vite] update or reload line in the console',
        ok: updates.length === 0
      },
      {
        detail: JSON.stringify(state),
        name: 'the marker set before the touch is still on window',
        ok: state?.marker === 'marker'
      },
      {
        detail: JSON.stringify(state),
        name: 'window.botzin is defined',
        ok: state?.botzin === true
      }
    );
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }

  return checks;
};

if (import.meta.main) {
  await enterHarness('hot-reload', 600);

  const server = await startServer(arg('config') ?? 'e2e/astro.e2e.config.mjs');
  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;

  try {
    const checks = await hotReloadChecks(
      server.url,
      executablePath === undefined ? [] : ['--executable-path', executablePath],
      Number(arg('seconds') ?? 8)
    );

    for (const check of checks) {
      console.log(
        `${check.ok ? 'PASS' : 'FAIL'} ${check.name} ${check.detail}`
      );
    }

    const ok = checks.every((check) => check.ok);

    console.log(
      `${ok ? 'PASS' : 'FAIL'} hot-reload ${String(checks.length)} checks`
    );
    process.exitCode = ok ? 0 : 1;
  } finally {
    server.stop();
  }
}
