// T-132 oracle, ADR 0018 Decision 7 (e) items (2), (3) and (4): the Classic -> Modern -> Classic preset switch through
// console commands only (`window.botzin.match.preset(id)`, `window.botzin.resources()`; INV-LEVERS-002). Dev server only
// (the world loads from work/, spec: docs/specs/release/versions.md#static-release-staging).
//
//   bun run e2e/presets.ts [--browser PATH] [--shot DIR]
//
//   (2) resources() at Classic, then preset('modern'), 3 frames, record, preset('classic'), 3 frames, record; three
//       cycles: every Classic record equals the first exactly, every Modern record equals the first Modern record,
//       and no uncaptured GPU error is logged.
//   (3) the Classic readback (`match.capture`) after the cycles is within 1 LSB of the one before them.
//   (4) with Modern on, `match.pipeline()` lists the `bloom` stage enabled and MRT `emissive`, and the Inspector's
//       Performance tab lists the named bloom pass with a GPU time (`?debug&inspector`).
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const CYCLES = 3;
const FRAMES = 3;
const MAX_LSB = 1;
const WATER_SECONDS = 12.5;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** The renderer memory set of ADR 0018 Decision 5 (`Info.js:117-137`) plus the per-feature owned counts. */
const RECORD = `(() => {
  const r = window.botzin.resources();
  const keys = ['geometries', 'textures', 'texturesSize', 'renderTargets', 'programs', 'attributesSize', 'uniformBuffers', 'storageAttributes', 'storageAttributesSize'];
  // ADR 0018 amendment (owner, 2026-11-09): \`programsSize\` is the WGSL source length, not GPU memory; compare
  // \`total - programsSize\`. A missing \`programsSize\` would silently compare the full total, so it fails instead.
  const totalLessPrograms = typeof r.programsSize === 'number' ? r.total - r.programsSize : 'programsSize missing';
  return JSON.stringify({ ...Object.fromEntries(keys.map((key) => [key, r[key]])), totalLessPrograms, features: r.features });
})()`;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};
const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
const launchArgs =
  executablePath === undefined ? [] : ['--executable-path', executablePath];
const shotDir = arg('shot') ?? `${ROOT}work/t-132`;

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

/** Starts `astro dev` on a free port and waits until it answers. */
const startServer = async () => {
  const port = freePort();
  // T-332: the e2e config (watcher off, toolbar off) and a Vite cache of this server's own, as run.ts.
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
  throw new Error(`astro dev did not answer on ${url}`);
};

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (
  browser: Browser,
  expression: string,
  what: string,
  timeout = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Waits until the page has drawn `FRAMES` more frames. */
const drawFrames = async (browser: Browser) => {
  const start = await browser.evaluate<number>(
    'window.botzin.match.performance().frameNumber'
  );

  await waitFor(
    browser,
    `window.botzin.match.performance().frameNumber >= ${String((start ?? 0) + FRAMES)}`,
    `${String(FRAMES)} frames`,
    120_000
  );
};

/** Captures the match frame into `window.<slot>` and returns its size. */
const capture = async (browser: Browser, slot: string) => {
  await browser.evaluate(
    `(() => { window.__capDone = null; window.botzin.match.capture(${String(WATER_SECONDS)}).then((r) => { window.${slot} = r.pixels; window.__capDone = true; }, (e) => { window.__capDone = String(e); }); return 1; })()`
  );
  await waitFor(browser, 'window.__capDone !== null', 'the capture', 240_000);

  return browser.evaluate<boolean | string>('window.__capDone');
};

/** Runs the three items and prints one PASS or FAIL line each. */
const main = async () => {
  const server = await startServer();
  const browser = createBrowser({ launchArgs });
  const results: { detail: string; item: string; ok: boolean }[] = [];
  /** Records one verdict. */
  const add = (item: string, ok: boolean, detail: string) => {
    results.push({ detail, item, ok });
  };

  try {
    await mkdir(shotDir, { recursive: true });
    await browser.run([
      'open',
      `${server.url}?match&debug&clock=manual&script=fire`
    ]);
    await waitFor(browser, READY, 'the match to be ready');
    await waitFor(
      browser,
      'window.botzin.match.performance().frameNumber > 1',
      'a first frame'
    );
    await browser.evaluate('window.botzin.match.advance(500)');
    await drawFrames(browser);

    // (3) before: the Classic readback.
    const beforeOk = await capture(browser, '__before');

    // (2) the cycles, console commands only.
    const classic: string[] = [];
    const modern: string[] = [];
    const ids: unknown[] = [];

    classic.push((await browser.evaluate<string>(RECORD)) ?? '');
    // Control, not a verdict: the same Classic state after three more frames and no switch.
    await drawFrames(browser);
    const control = (await browser.evaluate<string>(RECORD)) ?? '';
    for (let cycle = 0; cycle < CYCLES; cycle += 1) {
      ids.push(
        await browser.evaluate<string>("window.botzin.match.preset('modern')")
      );
      await drawFrames(browser);
      modern.push((await browser.evaluate<string>(RECORD)) ?? '');
      if (cycle === 0) {
        await browser.run(['screenshot', `${shotDir}/modern.png`]);
      }
      ids.push(
        await browser.evaluate<string>("window.botzin.match.preset('classic')")
      );
      await drawFrames(browser);
      classic.push((await browser.evaluate<string>(RECORD)) ?? '');
      if (cycle === 0) {
        await browser.run(['screenshot', `${shotDir}/classic-after-cycle.png`]);
      }
    }

    const consoleJson = JSON.parse(
      await browser.run(['console', '--json'])
    ) as {
      data?: { messages?: { text?: string; type?: string }[] };
    };
    const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
      data?: { errors?: unknown[] };
    };
    const bad = [
      ...(consoleJson.data?.messages ?? []).filter(
        (message) =>
          message.type === 'error' ||
          /uncaptured|validation|webgpu.*error/i.test(message.text ?? '')
      ),
      ...(errorsJson.data?.errors ?? [])
    ];
    /** Every record carries a numeric `total - programsSize` (ADR 0018 amendment); a missing field fails item 2. */
    const numeric = [...classic, ...modern].every(
      (record) =>
        typeof (JSON.parse(record || '{}') as { totalLessPrograms?: unknown })
          .totalLessPrograms === 'number'
    );
    const classicSame = classic.every((record) => record === classic[0]);
    const modernSame = modern.every((record) => record === modern[0]);
    const switched =
      JSON.stringify(ids) ===
      JSON.stringify(
        Array.from({ length: CYCLES }).flatMap(() => ['modern', 'classic'])
      );

    await Bun.write(
      `${shotDir}/records.json`,
      JSON.stringify({ classic, control, modern }, undefined, 1)
    );
    add(
      '(2) Classic -> Modern -> Classic x3: Classic records identical, Modern records identical, no GPU error',
      numeric &&
        classicSame &&
        modernSame &&
        switched &&
        bad.length === 0 &&
        classic[0] !== modern[0],
      `switch ids ${JSON.stringify(ids)}; classic ${classicSame ? 'identical' : 'DIFFER'} ${classic[0] ?? ''}; modern ${modernSame ? 'identical' : 'DIFFER'} ${modern[0] ?? ''}; errors ${JSON.stringify(bad).slice(0, 300)}${classicSame ? '' : `; classic records ${JSON.stringify(classic)}`}${modernSame ? '' : `; modern records ${JSON.stringify(modern)}`}`
    );

    // (3) after: the Classic readback, within 1 LSB of the one before.
    const afterOk = await capture(browser, '__after');
    const worst = await browser.evaluate<number>(
      '(() => { const a = window.__before, b = window.__after; if (a.length !== b.length) return -1; let m = 0; for (let i = 0; i < a.length; i += 1) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; } return m; })()'
    );

    add(
      `(3) Classic readback after the cycles is within ${String(MAX_LSB)} LSB of the one before`,
      beforeOk === true &&
        afterOk === true &&
        worst !== undefined &&
        worst >= 0 &&
        worst <= MAX_LSB,
      `max per-channel difference ${String(worst)} (before ${String(beforeOk)}, after ${String(afterOk)})`
    );

    // (4a) Modern on: describe() lists the bloom stage enabled and MRT emissive.
    await browser.evaluate("window.botzin.match.preset('modern')");
    await drawFrames(browser);
    const described = await browser.evaluate<string>(
      'JSON.stringify(window.botzin.match.pipeline())'
    );
    const pipeline = JSON.parse(described ?? '{}') as {
      features?: { bloom?: { enabled?: boolean } };
      mrt?: string[];
      stages?: { enabled: boolean; id: string }[];
    };
    const stageOn =
      pipeline.stages?.some(
        (stage) => stage.id === 'bloom' && stage.enabled
      ) === true;

    add(
      '(4) with Modern on, describe() lists the bloom stage enabled and MRT emissive',
      stageOn &&
        pipeline.mrt?.includes('emissive') === true &&
        pipeline.features?.bloom?.enabled === true,
      `stages ${JSON.stringify(pipeline.stages?.map((stage) => `${stage.id}:${String(stage.enabled)}`))}, mrt ${JSON.stringify(pipeline.mrt)}, bloom ${JSON.stringify(pipeline.features?.bloom)}`
    );
    await browser.evaluate("window.botzin.match.preset('classic')");
    await browser.run(['close']).catch(() => '');

    // (4b) the Inspector's Performance tab lists the named bloom pass with a GPU time.
    const inspected = createBrowser({ launchArgs });

    try {
      await inspected.run([
        'open',
        `${server.url}?match&debug&inspector&preset=modern&clock=manual&script=fire`
      ]);
      await waitFor(inspected, READY, 'the match to be ready');
      await inspected.evaluate("window.botzin.match.preset('modern')");
      const root =
        "document.querySelector('.profiler-shell, .profiler-panel')?.parentElement";
      await inspected.evaluate(
        `(() => { const panel = document.querySelector('.profiler-panel'); if (panel !== null && !panel.classList.contains('visible')) document.querySelector('.profiler-toggle')?.click(); const tab = [...document.querySelectorAll('.tab-btn')].find((t) => t.textContent === 'Performance'); tab?.click(); return ${root} !== undefined; })()`
      );
      await waitFor(
        inspected,
        "/Render Pipeline/.test(document.querySelector('.performance-content')?.innerText ?? '')",
        'Performance numbers',
        120_000
      );
      const text =
        (await inspected.evaluate<string>(
          "(document.querySelector('.performance-content')?.innerText ?? '').replace(/\\s+/g, ' ')"
        )) ?? '';

      await inspected.run([
        'screenshot',
        `${shotDir}/inspector-performance.png`
      ]);
      add(
        "(4) the Inspector's Performance tab lists the named bloom pass with a GPU time",
        /bloom/i.test(text) && /bloom[^0-9]{0,40}\d+\.\d+/i.test(text),
        text.slice(0, 600)
      );
    } finally {
      await inspected.run(['close']).catch(() => '');
    }
  } catch (error) {
    add(
      'harness',
      false,
      error instanceof Error ? error.message : String(error)
    );
  } finally {
    await browser.run(['close']).catch(() => '');
    server.stop();
  }

  for (const result of results) {
    console.log(
      `${result.ok ? 'PASS' : 'FAIL'} ${result.item}: ${result.detail}`
    );
  }

  return results.every((result) => result.ok) ? 0 : 1;
};

await enterHarness('presets', 900);

process.exit(await main());
