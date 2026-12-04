// T-552 round 2: memory across matches. Two matches on different maps and rosters, alternated three times, each read
// once settled: the renderer's memory counters and programs, the kept and parked entity views, the page's live
// listeners, timers and frames (`window.botzin.resources()` and `.live`, the restart check's reading, `mvp.ts`).
//
//   page  The player's path: the menu, match A, back to the menu, match B, three times. Leaving a match replaces the
//         page (`Hud.tsx` `onReturnHome` -> `replaceLocation(SITE_ROOT)`) and starting one reloads it
//         (`_match-navigation.ts` `launchStandaloneMatch`), so every visit is a new document; the run records its
//         `performance.timeOrigin` beside the counters to show it.
//   scene The same alternation inside one page through the engine's `loadScene` (`window.botzin.reloadScene(search)`):
//         every switch disposes the previous match scene, its kept and parked views included, then builds the next.
//
// Each visit of a match is compared with its first visit (`gatedCounters`, `growthOf`); any difference FAILs.
//
//   bun run e2e/match-memory.ts [--path page|scene|both] [--plant] [--out <dir>] [--timeout 1500]
//
// Dev server only (the match loads the original terrain from `work/`, spec: docs/specs/release/versions.md#static-release-staging).
// spec: docs/best-practices/threejs.md#memory-leaks-and-object-pools
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Browser, createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gatedCounters, growthOf } from './mvp.ts';
import { gamePageUrl } from './page-url.ts';

await enterHarness('match-memory', 1500);

const APP = fileURLToPath(new URL('../', import.meta.url));
const BOOT_TIMEOUT_MS = 180_000;
const POLL_MS = 250;
/** Frames drawn on the manual clock before a reading, so every lazily built pass and view exists. */
const SETTLE_FRAMES = 120;
const CYCLES = 3;
/**
 * `--plant`: every visit restarts its match once, and each restart leaks one mesh, one interval and one listener
 * (`debug/planted-leak.ts`), so the `scene` path must FAIL (the `page` path's documents are new each visit).
 */
const PLANT = process.argv.includes('--plant') ? '&leak' : '';
/** The two matches: another map and another roster each. */
const MATCHES = {
  a: `?match&debug&clock=manual&map=world_1&roster=Bot01Shape,Bot02Shape&bots=2${PLANT}`,
  b: `?match&debug&clock=manual&map=iceland&roster=Bot04Shape,Bot05Shape&bots=1${PLANT}`
} as const;
const READY =
  "window.botzin?.resources !== undefined && window.botzin.live !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const MENU = "!!document.querySelector('.classic-menu-frame')";
/** One reading: the restart check's (`mvp.ts` `READING`) plus the document's time origin and the JS heap. */
const READING =
  "({ ...window.botzin.resources(), items: window.botzin.match.snapshot().entities.filter((e) => e.kind === 'item').length, live: window.botzin.live?.counts() ?? null, gpu: window.botzin.gpu === undefined ? null : { builds: window.botzin.gpu.builds(), bytes: window.botzin.gpu.bytes(), entries: window.botzin.gpu.entries() } })";

/** A `--name value` argument. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index < 0 ? undefined : process.argv[index + 1];
};

const path = arg('path') ?? 'both';
const out = resolve(arg('out') ?? join(APP, '../../work/match-memory'));

if (!['both', 'page', 'scene'].includes(path))
  throw new Error(`--path must be page, scene or both, not ${path}`);

/** Reserves a free local port. */
const freePort = () => {
  const server = Bun.serve({
    /** Answers nothing; the server only holds the port while it is read. */
    fetch: () => new Response(),
    port: 0
  });
  const { port } = server;

  void server.stop(true);

  return port;
};

/** Starts `astro dev` with the e2e config and waits until it answers. */
const startServer = async () => {
  const port = freePort();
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
        'e2e/astro.e2e.config.mjs'
      ],
      {
        cwd: APP,
        env: { ...process.env, ...cache.env, ASTRO_TELEMETRY_DISABLED: '1' },
        stderr: 'ignore',
        stdout: 'ignore'
      }
    )
  );
  const url = gamePageUrl(port);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok)
        return {
          /** Stops the dev server. */
          stop: () => {
            child.kill();
          },
          url
        };
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(POLL_MS);
  }
  child.kill();
  throw new Error(`astro dev did not answer on ${url}`);
};

/** Polls a page expression until it is truthy. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) return;
    await Bun.sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** Draws the settle frames, flushes the GPU content cache (T-390: it keeps unleased templates on purpose) and reads. */
const read = async (browser: Browser) => {
  // The planted leak lands on a restart (`scene.ts` `reset` -> `plantLeak`), so a planted run restarts once per visit.
  if (PLANT !== '')
    await browser.evaluate(
      "document.querySelector('[data-testid=hud-reset]').click()"
    );
  await browser.evaluate(
    `(async () => { for (let i = 0; i < ${String(SETTLE_FRAMES)}; i += 1) await new Promise((r) => requestAnimationFrame(() => r())); return true; })()`
  );
  await browser.evaluate('window.botzin.gpu?.flush()');
  await browser.evaluate(
    '(async () => { await new Promise((r) => requestAnimationFrame(() => r())); return true; })()'
  );
  const reading = await browser.evaluate<Record<string, unknown>>(READING);
  const origin = await browser.evaluate<number>('performance.timeOrigin');

  if (reading === undefined) throw new Error('no reading');

  return { origin, reading };
};

type Visit = {
  readonly match: keyof typeof MATCHES;
  readonly origin: number | undefined;
  readonly reading: Record<string, unknown>;
};

/** The summary numbers of one visit, for the log. */
const brief = (reading: Record<string, unknown>) => {
  const flat = gatedCounters(reading);
  const keys = [
    'programs',
    'textures',
    'renderTargets',
    'geometries',
    'uniformBuffers',
    'total',
    'entityViews.kept',
    'entityViews.parked',
    'live.listeners',
    'live.intervals',
    'live.timeouts',
    'live.frames',
    'sceneChildren',
    'gpu.bytes',
    'gpu.entries',
    'gpu.builds'
  ];

  return keys.map((key) => `${key}=${String(flat[key])}`).join(' ');
};

/**
 * Counters that count events since the page opened rather than what is held: `gpu.builds` is how many templates the
 * GPU content cache has built, and every reading flushes that cache first, so it climbs at each visit of one page while
 * `gpu.bytes` and `gpu.entries` (what it holds) stay compared. Printed, not judged.
 */
const CUMULATIVE = ['gpu.builds'];

/** Compares each visit with the first visit of its match; returns the failures. */
const judge = (label: string, visits: readonly Visit[]) => {
  const failures: string[] = [];
  const first = new Map<string, Record<string, number>>();

  for (const [index, visit] of visits.entries()) {
    const flat = gatedCounters(visit.reading);

    for (const key of CUMULATIVE) Reflect.deleteProperty(flat, key);
    const base = first.get(visit.match);

    console.log(
      `MEMORY ${label} visit ${String(index + 1)} match ${visit.match} origin ${String(visit.origin)} ${brief(visit.reading)}`
    );
    if (base === undefined) {
      first.set(visit.match, flat);
      continue;
    }
    const growth = growthOf(base, flat);

    if (growth.length > 0)
      failures.push(
        `${label} visit ${String(index + 1)} (${visit.match}): ${growth.join(', ')}`
      );
  }

  return failures;
};

/** The player's path: menu, A, menu, B, three times; each match a new document. */
const runPage = async (url: string) => {
  const browser = createBrowser({ realDisplay: true });
  const visits: Visit[] = [];

  try {
    await browser.run(['set', 'viewport', '1280', '720']);
    for (let cycle = 0; cycle < CYCLES; cycle += 1) {
      for (const match of ['a', 'b'] as const) {
        // Leaving to the menu is a page replacement (`replaceLocation(SITE_ROOT)`); opening the root does the same.
        await browser.run(['open', url]);
        await waitFor(browser, MENU, 'the menu');
        await browser.run(['open', `${url}${MATCHES[match]}`]);
        await waitFor(browser, READY, `match ${match}`);
        visits.push({ match, ...(await read(browser)) });
      }
    }
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return visits;
};

/** The same alternation in one page through `loadScene`: every switch disposes the previous match scene. */
const runScene = async (url: string) => {
  const browser = createBrowser({ realDisplay: true });
  const visits: Visit[] = [];

  try {
    await browser.run(['set', 'viewport', '1280', '720']);
    await browser.run(['open', `${url}${MATCHES.a}`]);
    await waitFor(browser, READY, 'match a');
    visits.push({ match: 'a', ...(await read(browser)) });
    for (let switchIndex = 1; switchIndex < CYCLES * 2; switchIndex += 1) {
      const match = switchIndex % 2 === 1 ? 'b' : 'a';
      const outcome = await browser.evaluate<string>(
        `window.botzin.reloadScene(${JSON.stringify(MATCHES[match])})`
      );

      if (outcome !== 'ready')
        throw new Error(`loadScene of match ${match} ended ${String(outcome)}`);
      await waitFor(browser, READY, `match ${match}`);
      visits.push({ match, ...(await read(browser)) });
    }
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return visits;
};

mkdirSync(out, { recursive: true });
const server = await startServer();

try {
  const result: Record<string, Visit[]> = {};
  const failures: string[] = [];

  if (path !== 'scene') {
    result.page = await runPage(server.url);
    failures.push(...judge('page', result.page));
  }
  if (path !== 'page') {
    result.scene = await runScene(server.url);
    failures.push(...judge('scene', result.scene));
  }
  writeFileSync(
    join(out, 'visits.json'),
    `${JSON.stringify(result, undefined, 1)}\n`
  );
  if (failures.length > 0) {
    for (const failure of failures) console.log(`GROWTH ${failure}`);
    console.log(
      `FAIL match-memory: ${String(failures.length)} visits differ from their first (${out})`
    );
    process.exitCode = 1;
  } else
    console.log(
      `PASS match-memory: every visit equals its match's first visit (${out})`
    );
} catch (error) {
  console.error(
    'FAIL match-memory',
    error instanceof Error ? error.message : String(error)
  );
  process.exitCode = 1;
} finally {
  server.stop();
}
process.exit();
