// T-091 look check (ADR 0015, "Review, 2026-10-30"): the match frame read back through the path the screen shows,
// before and after the seam change, must differ by at most 1 LSB per channel on every pixel. The capture is the
// debug seam `match.capture(seconds)`: fixed tick (a scripted shot in flight plus a fixed advance), manual clock, fixed
// water clock, 1280x720, DPR 1. Dev server only (the world loads from work/, spec: docs/specs/release/versions.md#static-release-staging).
//
//   bun run e2e/readback.ts save <name>        capture and store work/t-091/<name>.rgba (+ .json)
//   bun run e2e/readback.ts compare <a> <b>    diff two captures; first line PASS or FAIL; writes work/t-091/diff-<a>-<b>.json
//   bun run e2e/readback.ts determinism <name> two captures in one run, written as <name>-1 and <name>-2
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const OUT = fileURLToPath(new URL('../../../work/t-091/', import.meta.url));
const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
/** The water clock the capture uses, in seconds. */
const WATER_SECONDS = 12.5;
/** Extra simulated time after the first projectile appears, in milliseconds. */
const EXTRA_MS = 96;
/** Bytes per page-to-script transfer (binary), base64 inflates it by a third. */
const CHUNK = 600_000;
const MAX_LSB = 1;

/** The two states the check captures: a shot in flight, and the first snapshot (river in view). */
type View = 'shot' | 'tick0';
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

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

/** Polls a page expression until it is truthy. */
const waitFor = async (
  browser: ReturnType<typeof createBrowser>,
  expression: string,
  what: string,
  timeoutMs = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Captures `count` frames of the same state in one page session. */
const capture = async (count: number, view: View) => {
  const server = await startServer();
  const browser = createBrowser();

  try {
    await browser.run(['set', 'viewport', '1280', '720']);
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

    // `tick0` is the first snapshot, with the camera on the first bot, where the river is in view.
    const tick = await browser.evaluate<null | number>(
      view === 'tick0'
        ? 'window.botzin.match.frames().ticksRun'
        : `(() => {
      const m = window.botzin.match;
      for (let i = 0; i < 4000; i += 1) {
        m.advance(32);
        if (m.snapshot().entities.some((e) => e.kind === 'projectile')) {
          m.advance(${String(EXTRA_MS)});
          return m.frames().ticksRun;
        }
      }
      return null;
    })()`
    );

    if (tick === null || tick === undefined) {
      throw new Error('no projectile appeared');
    }

    const frames: { height: number; pixels: Uint8Array; width: number }[] = [];

    for (let index = 0; index < count; index += 1) {
      await browser.evaluate<number>(
        `(() => { window.__capSize = null; window.botzin.match.capture(${String(WATER_SECONDS)}).then((r) => { window.__cap = r.pixels; window.__capSize = [r.width, r.height]; }, (e) => { window.__capSize = String(e); }); return 1; })()`
      );
      await waitFor(
        browser,
        'window.__capSize !== null',
        'the capture',
        240_000
      );

      const size = await browser.evaluate<[number, number] | string>(
        'window.__capSize'
      );

      if (typeof size === 'string') {
        throw new Error(`capture failed: ${size}`);
      }

      if (size === undefined) {
        throw new Error('capture returned nothing');
      }

      const [width, height] = size;
      const total = width * height * 4;
      const pixels = new Uint8Array(total);

      for (let from = 0; from < total; from += CHUNK) {
        const text = await browser.evaluate<string>(
          `(() => { const a = window.__cap.subarray(${String(from)}, ${String(from + CHUNK)}); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s); })()`
        );

        pixels.set(Buffer.from(text ?? '', 'base64'), from);
      }

      frames.push({ height, pixels, width });
    }

    return { frames, tick };
  } finally {
    await browser.run(['close']).catch(() => '');
    server.stop();
  }
};

/** Writes one capture and its metadata. */
const store = async (
  name: string,
  frame: { height: number; pixels: Uint8Array; width: number },
  tick: number
) => {
  await mkdir(OUT, { recursive: true });
  await Bun.write(`${OUT}${name}.rgba`, frame.pixels);
  await Bun.write(
    `${OUT}${name}.json`,
    JSON.stringify(
      {
        height: frame.height,
        script: 'fire',
        tick,
        view,
        waterSeconds: WATER_SECONDS,
        width: frame.width
      },
      null,
      2
    )
  );
};

/** Diffs two stored captures by channel. */
const compare = async (a: string, b: string) => {
  const left = new Uint8Array(await Bun.file(`${OUT}${a}.rgba`).arrayBuffer());
  const right = new Uint8Array(await Bun.file(`${OUT}${b}.rgba`).arrayBuffer());

  if (left.length !== right.length) {
    throw new Error(
      `size differs: ${String(left.length)} against ${String(right.length)}`
    );
  }

  let max = 0;
  let sum = 0;
  let pixelsOver = 0;
  let pixelsDiffering = 0;
  let channelsDiffering = 0;
  const histogram: Record<string, number> = {};

  for (let pixel = 0; pixel < left.length; pixel += 4) {
    let worst = 0;

    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs(
        (left[pixel + channel] ?? 0) - (right[pixel + channel] ?? 0)
      );

      sum += delta;
      worst = Math.max(worst, delta);

      if (delta > 0) {
        channelsDiffering += 1;
        histogram[String(delta)] = (histogram[String(delta)] ?? 0) + 1;
      }
    }

    max = Math.max(max, worst);

    if (worst > 0) {
      pixelsDiffering += 1;
    }

    if (worst > MAX_LSB) {
      pixelsOver += 1;
    }
  }

  const report = {
    a,
    b,
    channelsDiffering,
    histogram,
    max,
    mean: sum / left.length,
    pixels: left.length / 4,
    pixelsDiffering,
    pixelsOver,
    verdict: max <= MAX_LSB ? 'PASS' : 'FAIL'
  };

  await Bun.write(`${OUT}diff-${a}-${b}.json`, JSON.stringify(report, null, 2));
  console.log(report.verdict);
  console.log(JSON.stringify(report));

  return report.verdict === 'PASS';
};

await enterHarness('readback', 600);

const [command, first, second] = process.argv.slice(2);
/** The view of `save` and `determinism`: the third argument, or the shot. */
const view: View = process.argv[4] === 'tick0' ? 'tick0' : 'shot';

if (command === 'save' && first !== undefined) {
  // The third draw of the same state: the first two settle the skinned bots (see `determinism`).
  const { frames, tick } = await capture(3, view);

  const settled = frames[2];

  if (settled === undefined) {
    throw new Error('no capture');
  }

  await store(first, settled, tick);
  console.log(`saved ${first} at tick ${String(tick)}`);
} else if (command === 'determinism' && first !== undefined) {
  const { frames, tick } = await capture(3, view);

  for (const [index, frame] of frames.entries()) {
    await store(`${first}-${String(index + 1)}`, frame, tick);
  }

  // The first draw after a load is not settled (the skinned bots pose one draw late), so frame 1 is information only.
  await compare(`${first}-1`, `${first}-2`);
  process.exitCode = (await compare(`${first}-2`, `${first}-3`)) ? 0 : 1;
} else if (
  command === 'compare' &&
  first !== undefined &&
  second !== undefined
) {
  process.exitCode = (await compare(first, second)) ? 0 : 1;
} else {
  console.error(
    'usage: readback.ts save <name> | determinism <name> | compare <a> <b>'
  );
  process.exitCode = 2;
}
