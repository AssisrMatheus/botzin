import { startRelay } from '@botzin/relay-transport/test-server';
import Turn from 'node-turn';
import { createSocket } from 'node:dgram';
// T-057 oracle, browser part. Builds the app, serves it (`astro preview`, then `astro dev`), and drives Chrome
// through agent-browser (INV-PLATFORM-006) with WebGPU on. PASS needs every check below; the first output line
// is PASS or FAIL, then one line per check.
//
//   1. the renderer backend is WebGPU (never WebGL), and a browser without WebGPU gets the unsupported message
//   2. the canvas backing size equals CSS size x devicePixelRatio, at DPR 1 and 2, live and after a resize
//   3. the React HUD sits over the canvas and scales by CSS `zoom` at 960x540, 1280x720 and 1920x1080
//      (rule: round(min(w/1280, h/720) x user / 0.25) x 0.25, clamped to 0.5..3), while the canvas is never scaled
//   4. the label drawn by the renderer follows the moving object (constant pixel offset and size over time)
//   5. HUD and renderer exchange state only through the bus: HUD buttons change the rendered frame, renderer
//      events reach the HUD
//   6. the console and the page-error list are empty
//   7. the preview (production) build ignores `?match` (INV-ORIGINALS-002)
// The dev pass also loads world_1 from work/ when it exists (INV-ORIGINALS-002: never in the build), and then runs
// the T-059 match checks (`match.ts`), the T-065 animation checks (`animation.ts`) and the T-079 audio checks
// (`audio.ts`, a Web Audio spy), each in a browser session of its own.
// `--mode net` runs only the T-066 two-browser match (`net.ts`): it needs public Nostr relays, so it is not part of
// `both`.
// `--mode relay` runs the same match over the relay transport of T-085 (`relay.ts`), chosen by the page URL alone; it
// needs no public network, only the Rust relay built by cargo.
// `--mode inspector` runs only the T-095 Inspector checks against the dev server (`inspector.ts`), for quick reruns; the
// full `dev` pass includes them too.
// `--mode mvp` runs the T-117 MVP oracle (`mvp.ts`): two browsers play one match over the Rust relay, one PASS/FAIL line
// per MVP step 1 to 7 and a summary (`--strict` exits 1 when a step FAILs).
// T-136: `preview` is the production build (no handle); `debug` is the `build:debug` output, which runs the handle checks.
// `--mode levers` runs the T-137 lever oracle (`levers.ts`): the bundle grep with its positive control, the production
// preview, the debug build and the dev server, by `eval` only.
// `--mode effects` runs only the T-150 effects checks (`effects.ts`) against the dev server, for quick reruns; the full `dev`
// pass includes them too.
// `--mode allocation` runs only the T-158 steady-state allocation checks (`allocation.ts`) against the dev server, for quick
// reruns; the full `dev` pass includes them too.
// `--mode bots` runs only the T-159 two-bots-per-player relay match (`bots.ts`); `both` includes it.
// `--mode difficulty` runs only the T-156 room checks (`difficulty.ts`) against the dev server: the ceiling each room gives, the aid drawn up to it, and a frame per room under `work/t-156/` (or `--shot DIR`).
// Usage: bun run e2e/run.ts [--mode preview|debug|dev|both|net|relay|inspector|levers|mvp|effects|allocation|bots|difficulty] [--browser PATH] [--shot DIR]
import { existsSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { allocationChecks } from './allocation.ts';
import { animationChecks } from './animation.ts';
import { audioChecks } from './audio.ts';
import { botsChecks } from './bots.ts';
import { createBrowser } from './browser.ts';
import { cameraFollowChecks } from './camera-follow.ts';
import { cameraChecks, cameraProductionChecks } from './camera.ts';
import { aidPlacementChecks, difficultyChecks } from './difficulty.ts';
import { effectsChecks } from './effects.ts';
import {
  inspectorChecks,
  inspectorDefaultChecks,
  inspectorProductionChecks
} from './inspector.ts';
import {
  leverBundleChecks,
  leverChecks,
  leverProductionChecks
} from './levers.ts';
import { matchChecks } from './match.ts';
import { materialChecks } from './materials.ts';
import { mvpSteps } from './mvp.ts';
import { netChecks } from './net.ts';
import { poseChecks, poseProductionChecks } from './pose.ts';
import { relayChecks } from './relay.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TERRAIN_INPUTS = [
  `${ROOT}packages/terrain/dist/botzin_terrain.wasm`,
  `${ROOT}work/assets/data/missions/world_1.ter`
];
/** The match needs the terrain inputs, the simulation module, the content and the converted bot (dev only). */
const MATCH_INPUTS = [
  ...TERRAIN_INPUTS,
  `${ROOT}packages/sim/dist/botzin_sim.wasm`,
  `${ROOT}packages/game-schema/fixtures/content.mvp.json`,
  `${ROOT}work/converted/data/shapes/player/bot01/player.glb`
];
/** The WebAssembly modules the dev server serves; built here when `dist` is missing. */
const WASM_PACKAGES = [
  {
    dist: 'packages/terrain/dist/botzin_terrain.wasm',
    name: '@botzin/terrain'
  },
  { dist: 'packages/sim/dist/botzin_sim.wasm', name: '@botzin/sim' }
] as const;
const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const ATTEMPTS = 3;

/** The documented HUD scale rule, written out as the expected values the page must show. */
const SCALE_CASES = [
  { height: 540, scale: 0.75, width: 960 },
  { height: 720, scale: 1, width: 1280 },
  { height: 1080, scale: 1.5, width: 1920 }
] as const;
/** The panel is authored 40 units wide, with a unit of 0.5rem = 8 CSS px at 16px root font size. */
const PANEL_CSS_WIDTH = 320;
/** The label pill is 24 CSS px tall and floats 24 CSS px above the object's centre. */
const LABEL_HEIGHT_CSS = 24;
const LABEL_GAP_CSS = 24;
const TOLERANCE_PX = 3;
/** Banners the dev tooling prints on its own: Vite's connection lines and React's DevTools hint. */
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
/** The page expression that is true once the engine runs and the HUD shows it (needs the debug handle). */
const READY =
  "window.botzin !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** The same without the handle: the production build has none (T-136, ADR 0019 Decision 4). */
const READY_NO_HANDLE =
  "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

type Blob = {
  count: number;
  height: number;
  width: number;
  x: number;
  y: number;
};
type Check = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};
type Probe = { height: number; label: Blob; object: Blob; width: number };

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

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

/** Runs a package script and returns its exit code and output. */
const runScript = async (args: string[]) => {
  const child = Bun.spawn(['bun', 'run', ...args], {
    cwd: APP,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);

  return { code, text: `${out}${err}` };
};

/** Starts `astro preview` or `astro dev` on a free port and waits until it answers. */
const startServer = async (
  mode: 'dev' | 'preview',
  relayUrl?: string,
  networkEnv: Record<string, string> = {}
) => {
  const port = freePort();
  const child = Bun.spawn(
    [
      'bun',
      'run',
      mode,
      '--host',
      '127.0.0.1',
      '--ignore-lock',
      '--port',
      String(port)
    ],
    {
      cwd: APP,
      env: {
        ...process.env,
        ...networkEnv,
        ASTRO_TELEMETRY_DISABLED: '1',
        ...(relayUrl === undefined
          ? {}
          : {
              PUBLIC_BOTZIN_RELAY_ALLOWLIST: '',
              PUBLIC_BOTZIN_RELAY_URL: relayUrl
            })
      },
      stderr: 'pipe',
      stdout: 'pipe'
    }
  );
  const url = `http://127.0.0.1:${String(port)}/`;
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) {
        return {
          /** Stops the server process. */
          stop: () => {
            child.kill();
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
  throw new Error(`astro ${mode} did not answer on ${url}`);
};

/**
 * Serves `dist-debug/` (the `astro build --mode debug` output) on a free port. `astro preview` takes no output
 * directory flag, so this is a plain static file server over that directory (T-136).
 */
const startDebugServer = () => {
  const root = resolvePath(APP, 'dist-debug');
  const server = Bun.serve({
    /** Answers one request with the file under `dist-debug/`, or a 404. */
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      const relative = pathname.endsWith('/')
        ? `${pathname}index.html`
        : pathname;
      const file = resolvePath(root, `.${relative}`);

      if (!file.startsWith(root) || !existsSync(file)) {
        return new Response('not found', { status: 404 });
      }

      return new Response(Bun.file(file));
    },
    hostname: '127.0.0.1',
    port: 0
  });

  return {
    /** Stops the server. */
    stop: () => {
      void server.stop(true);
    },
    url: `http://127.0.0.1:${String(server.port)}/`
  };
};

/** Polls a page expression until it is truthy, or throws with the last value. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let last: unknown;

  while (Date.now() < deadline) {
    last = await browser.evaluate<unknown>(expression);

    if (last) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(
    `timed out waiting for ${what} (last: ${JSON.stringify(last)})`
  );
};

/** Sets the viewport (CSS px and device pixel ratio) and waits until the page reports it. */
const setViewport = async (
  browser: Browser,
  width: number,
  height: number,
  dpr = 1,
  reloadUrl?: string
) => {
  await browser.run([
    'set',
    'viewport',
    String(width),
    String(height),
    String(dpr)
  ]);

  // Chrome with an emulated pixel ratio sends no event when only the ratio changes (a real monitor move does,
  // through the `resolution` media query), so a change of ratio reloads the page, as opening it at that ratio.
  if (reloadUrl !== undefined) {
    await browser.run(['open', reloadUrl]);
    await waitFor(browser, READY, 'the renderer to be ready');
  }

  await waitFor(
    browser,
    `(() => { const c = document.querySelector('canvas'); return innerWidth === ${String(width)} && devicePixelRatio === ${String(dpr)} && c.width === Math.round(c.clientWidth * devicePixelRatio) && c.width === ${String(width * dpr)}; })()`,
    `canvas ${String(width * dpr)}px wide at ${String(dpr)}x`
  );
};

/** Reads geometry of the HUD, the panel and the canvas, in the page's real pixels. */
const geometry = (browser: Browser) =>
  browser.evaluate<{
    canvasWidth: number;
    canvasZoom: number;
    hudAttr: string;
    hudHeight: number;
    hudWidth: number;
    innerHeight: number;
    innerWidth: number;
    panelLeft: number;
    panelWidth: number;
    zoom: string;
  }>(`(() => {
    const hud = document.querySelector('[data-testid=hud]');
    const panel = document.querySelector('[data-testid=hud-panel]');
    const canvas = document.querySelector('canvas');
    const h = hud.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const c = canvas.getBoundingClientRect();
    return {
      canvasWidth: c.width,
      canvasZoom: c.width / canvas.offsetWidth,
      hudAttr: hud.dataset.scale,
      hudHeight: h.height,
      hudWidth: h.width,
      innerHeight,
      innerWidth,
      panelLeft: p.left,
      panelWidth: p.width,
      zoom: getComputedStyle(hud).zoom
    };
  })()`);

/** Whether `a` is within `tolerance` of `b`. */
const near = (a: number, b: number, tolerance = TOLERANCE_PX) =>
  Math.abs(a - b) <= tolerance;

/** Probes the current frame; a page that returns nothing is a failure of the check. */
const probeNow = async (browser: Browser) => {
  const probe = await browser.evaluate<Probe>('window.botzin.probe()');

  if (probe === undefined) {
    throw new Error('window.botzin.probe() returned nothing');
  }

  return probe;
};

/** Places the object at one scene time and probes the frame. */
const probeAt = async (browser: Browser, seconds: number) => {
  await browser.evaluate(`window.botzin.setTime(${String(seconds)})`);
  await Bun.sleep(250);

  return probeNow(browser);
};

/** All the checks that need the app running with WebGPU. */
const webgpuChecks = async (
  browser: Browser,
  url: string,
  terrainExpected: boolean
) => {
  const checks: Check[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  const page = `${url}?debug&clock=manual`;

  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run(['open', page]);
  await waitFor(browser, READY, 'the renderer to be ready');

  // 1. WebGPU backend.
  const backend = await browser.evaluate<string>('window.botzin.backend');
  const hudBackend = await browser.evaluate<string>(
    "document.querySelector('[data-testid=hud-backend]').textContent"
  );
  const canvases = await browser.evaluate<number>(
    'document.querySelectorAll("canvas").length'
  );

  add(
    'WebGPU backend',
    backend === 'webgpu' && hudBackend === 'webgpu' && canvases === 1,
    `engine=${String(backend)} hud=${String(hudBackend)} canvases=${String(canvases)}`
  );

  const terrain = await browser.evaluate<string>(
    "document.querySelector('[data-testid=hud-terrain]').textContent"
  );

  add(
    'terrain only where allowed',
    terrainExpected ? terrain === 'dev terrain' : terrain === 'flat',
    `terrain=${String(terrain)} expected ${terrainExpected ? 'dev terrain' : 'flat'}`
  );

  // 2. Canvas backing size at two DPRs, live.
  for (const dpr of [1, 2]) {
    await setViewport(browser, 1280, 720, dpr, page);

    const size = await browser.evaluate<number[]>(
      '(() => { const c = document.querySelector("canvas"); return [c.width, c.height, c.clientWidth, c.clientHeight, devicePixelRatio]; })()'
    );
    const [width = 0, height = 0, cssWidth = 0, cssHeight = 0, ratio = 0] =
      size ?? [];

    add(
      `canvas backing size at DPR ${String(dpr)}`,
      width === Math.round(cssWidth * ratio) &&
        height === Math.round(cssHeight * ratio) &&
        ratio === dpr,
      `backing ${String(width)}x${String(height)}, css ${String(cssWidth)}x${String(cssHeight)}, dpr ${String(ratio)}`
    );
  }

  // 3. HUD zoom at three viewport sizes (DPR 1), canvas unscaled.
  await setViewport(browser, 1280, 720, 1, page);

  for (const { height, scale, width } of SCALE_CASES) {
    await setViewport(browser, width, height);

    const g = await geometry(browser);
    const detail = JSON.stringify(g);

    add(
      `HUD zoom ${String(scale)} at ${String(width)}x${String(height)}`,
      g !== undefined &&
        Number(g.zoom) === scale &&
        Number(g.hudAttr) === scale &&
        near(g.panelWidth, PANEL_CSS_WIDTH * scale) &&
        near(g.hudWidth, g.innerWidth) &&
        near(g.hudHeight, g.innerHeight) &&
        near(g.panelLeft, 0.015 * g.innerWidth, 2) &&
        near(g.canvasWidth, g.innerWidth) &&
        near(g.canvasZoom, 1, 0.001),
      detail
    );
  }

  // 3b. The user's HUD scale setting goes HUD -> bus -> HUD.
  await setViewport(browser, 1280, 720);
  await browser.run(['click', '[data-testid=hud-larger]']);
  await waitFor(
    browser,
    `getComputedStyle(document.querySelector('[data-testid=hud]')).zoom === '1.25'`,
    'HUD zoom 1.25 after A+'
  );

  const larger = await geometry(browser);

  add(
    'user HUD scale 1.25 at 1280x720',
    near(larger?.panelWidth ?? 0, PANEL_CSS_WIDTH * 1.25),
    JSON.stringify(larger)
  );
  await browser.run(['click', '[data-testid=hud-smaller]']);
  await waitFor(
    browser,
    `getComputedStyle(document.querySelector('[data-testid=hud]')).zoom === '1'`,
    'HUD zoom back to 1'
  );

  // 4. The label follows the object, at both DPRs.
  for (const dpr of [1, 2]) {
    await setViewport(browser, 1280, 720, dpr, page);

    const probes = [
      await probeAt(browser, 0),
      await probeAt(browser, 2),
      await probeAt(browser, 5)
    ];
    const offsets = probes.map((p) => ({
      dx: p.label.x - p.object.x,
      dy: p.label.y - p.object.y
    }));
    const expectedDy = -(LABEL_GAP_CSS + LABEL_HEIGHT_CSS / 2) * dpr;
    const moved = Math.hypot(
      (probes[1]?.object.x ?? 0) - (probes[0]?.object.x ?? 0),
      (probes[1]?.object.y ?? 0) - (probes[0]?.object.y ?? 0)
    );
    const tolerance = TOLERANCE_PX * dpr;

    add(
      `label follows the object at DPR ${String(dpr)}`,
      probes.every((p) => p.label.count > 0 && p.object.count > 0) &&
        moved > 100 * dpr &&
        offsets.every(
          (o) => near(o.dx, 0, tolerance) && near(o.dy, expectedDy, tolerance)
        ) &&
        probes.every((p) =>
          near(p.label.height, LABEL_HEIGHT_CSS * dpr, tolerance)
        ),
      `object moved ${moved.toFixed(1)}px; offsets ${JSON.stringify(offsets.map((o) => [Number(o.dx.toFixed(1)), Number(o.dy.toFixed(1))]))} expected dy ${String(expectedDy)}; label heights ${JSON.stringify(probes.map((p) => p.label.height))}`
    );
  }

  // 5. HUD -> renderer through the bus: Labels hides the drawn label; renderer -> HUD: laps arrive as events.
  await setViewport(browser, 1280, 720, 1, page);
  await probeAt(browser, 1);
  await browser.run(['click', '[data-testid=hud-labels]']);
  await waitFor(
    browser,
    `document.querySelector('[data-testid=hud-labels]').getAttribute('aria-pressed') === 'false'`,
    'Labels off'
  );
  await Bun.sleep(250);

  const hidden = await probeNow(browser);

  await browser.run(['click', '[data-testid=hud-labels]']);
  await waitFor(
    browser,
    `document.querySelector('[data-testid=hud-labels]').getAttribute('aria-pressed') === 'true'`,
    'Labels on'
  );
  await Bun.sleep(250);

  const shown = await probeNow(browser);

  add(
    'HUD Labels button reaches the renderer',
    hidden.label.count === 0 &&
      hidden.object.count > 0 &&
      shown.label.count > 0,
    `label pixels off=${String(hidden.label.count)} on=${String(shown.label.count)}`
  );

  await browser.evaluate('window.botzin.setTime(17)');
  await waitFor(
    browser,
    `document.querySelector('[data-testid=hud-laps]').textContent !== '0'`,
    'a lap event to reach the HUD'
  );

  const laps = await browser.evaluate<string>(
    "document.querySelector('[data-testid=hud-laps]').textContent"
  );

  add(
    'renderer lap event reaches the HUD',
    laps === '1',
    `laps=${String(laps)}`
  );

  // 6. Console and page errors.
  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };
  // The dev server and React's dev build print their own banners; nothing else is allowed.
  const consoleMessages = (consoleJson.data?.messages ?? []).filter(
    (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
  );
  const pageErrors = errorsJson.data?.errors ?? [];

  add(
    'console is empty',
    consoleMessages.length === 0,
    JSON.stringify(consoleMessages).slice(0, 400)
  );
  add(
    'no page errors',
    pageErrors.length === 0,
    JSON.stringify(pageErrors).slice(0, 400)
  );

  if (terrainExpected) {
    const frame = await probeNow(browser);

    add(
      'terrain frame still shows label and object',
      frame.label.count > 0 && frame.object.count > 0,
      JSON.stringify(frame)
    );
  }

  return checks;
};

/** A browser that has no WebGPU adapter gets the unsupported message, not a WebGL canvas. */
const unsupportedCheck = async (url: string): Promise<Check> => {
  const browser = createBrowser({ adapter: false, webgpu: false });
  const name = 'unsupported browser message';

  try {
    await browser.run(['open', url]);
    await waitFor(
      browser,
      `document.querySelector('[role=alert]')?.textContent.includes('WebGPU') || document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'`,
      'the unsupported message or a ready renderer'
    );

    const ready = await browser.evaluate<boolean>(
      "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'"
    );

    if (ready) {
      return {
        detail:
          'this platform finds a WebGPU adapter in the stock browser, so the refusal path is not reachable',
        name: `${name} (skipped)`,
        ok: true
      };
    }

    const alerts = await browser.evaluate<number>(
      'document.querySelectorAll("[role=alert]").length'
    );
    const backend = await browser.evaluate<string>(
      "document.querySelector('[data-testid=hud-backend]').textContent"
    );

    return {
      detail: `alerts=${String(alerts)} backend=${String(backend)}`,
      name,
      ok: alerts === 1 && backend === 'none'
    };
  } catch (error) {
    return {
      detail: error instanceof Error ? error.message : String(error),
      name,
      ok: false
    };
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }
};

/** The production page's own checks, none of which need a handle: backend from the HUD, no handle at `?debug`. */
const productionPageChecks = async (
  browser: Browser,
  url: string
): Promise<Check[]> => {
  await browser.run(['open', `${url}?debug&clock=manual`]);
  await waitFor(browser, READY_NO_HANDLE, 'the renderer to be ready');

  const seen = await browser.evaluate<{
    backend: string;
    canvases: number;
    handle: string;
  }>(`({
    backend: document.querySelector('[data-testid=hud-backend]').textContent,
    canvases: document.querySelectorAll('canvas').length,
    handle: typeof window.botzin
  })`);

  return [
    {
      detail: JSON.stringify(seen),
      name: 'production build exposes no window.botzin at ?debug (WebGPU backend from the HUD)',
      ok:
        seen?.handle === 'undefined' &&
        seen.backend === 'webgpu' &&
        seen.canvases === 1
    }
  ];
};

/** The production build ignores `?match`: no match panel, no simulation seam, the flat demo scene (INV-ORIGINALS-002). */
const productionGateCheck = async (
  browser: Browser,
  url: string
): Promise<Check> => {
  const name =
    'production build ignores ?match (no original or converted file can be reached)';

  await browser.run(['open', `${url}?match&debug&clock=manual`]);
  await waitFor(browser, READY_NO_HANDLE, 'the renderer to be ready');

  const seen = await browser.evaluate<{
    match: boolean;
    panel: boolean;
    terrain: string;
  }>(`({
    match: window.botzin?.match !== undefined,
    panel: document.querySelector('[data-testid=hud-match]') !== null,
    terrain: document.querySelector('[data-testid=hud-terrain]').textContent
  })`);

  return {
    detail: JSON.stringify(seen),
    name,
    ok: seen?.match === false && !seen.panel && seen.terrain === 'flat'
  };
};

/** Builds the WebAssembly modules the dev server serves, when their `dist` is missing. */
const ensureWasm = async () => {
  for (const { dist, name } of WASM_PACKAGES) {
    if (!existsSync(`${ROOT}${dist}`)) {
      const child = Bun.spawn(['pnpm', '--filter', name, 'build'], {
        cwd: ROOT,
        stderr: 'pipe',
        stdout: 'pipe'
      });

      await child.exited;
    }
  }
};

/** One full pass against one served mode, retried because WebGPU adapters are flaky in a reused Chrome. */
const runMode = async (mode: 'debug' | 'dev' | 'preview') => {
  const terrainExpected =
    mode === 'dev' && TERRAIN_INPUTS.every((path) => existsSync(path));
  const matchExpected =
    mode === 'dev' && MATCH_INPUTS.every((path) => existsSync(path));
  const server =
    mode === 'debug' ? startDebugServer() : await startServer(mode);
  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
  let failure = '';

  try {
    for (let tries = 1; tries <= ATTEMPTS; tries += 1) {
      const browser = createBrowser({
        launchArgs:
          executablePath === undefined
            ? []
            : ['--executable-path', executablePath]
      });

      try {
        // The production page has no handle, so its own checks differ; the handle checks run on the debug build.
        const checks =
          mode === 'preview'
            ? await productionPageChecks(browser, server.url)
            : await webgpuChecks(browser, server.url, terrainExpected);
        const shot = arg('shot');

        if (shot !== undefined) {
          await browser.run(['screenshot', `${shot}/${mode}.png`]);
        }

        if (mode === 'preview') {
          return [
            ...checks,
            await productionGateCheck(browser, server.url),
            ...(await cameraProductionChecks(browser, server.url)),
            ...(await poseProductionChecks(browser, server.url)),
            ...(await inspectorProductionChecks(browser, server.url)),
            await unsupportedCheck(server.url)
          ];
        }

        // The match has its own browser session, so its console and error lists start empty.
        if (matchExpected) {
          const matchBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(...(await matchChecks(matchBrowser, server.url)));

            if (shot !== undefined) {
              await matchBrowser.run(['screenshot', `${shot}/match.png`]);
            }
          } finally {
            await matchBrowser.run(['close']).catch(() => undefined);
          }

          // T-065: the animation threads, in a session of their own so its console list starts empty.
          const animationBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(
              ...(await animationChecks(animationBrowser, server.url))
            );
          } finally {
            await animationBrowser.run(['close']).catch(() => undefined);
          }

          // T-084: every material in the loaded scene is a TSL node material, in a session of its own.
          const materialBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(...(await materialChecks(materialBrowser, server.url)));
          } finally {
            await materialBrowser.run(['close']).catch(() => undefined);
          }

          // T-096: the dev camera seam and its reference captures, in a session of its own.
          const cameraBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(...(await cameraChecks(cameraBrowser, server.url)));
          } finally {
            await cameraBrowser.run(['close']).catch(() => undefined);
          }

          // T-151: the mouse turns the bot and the chase camera follows, in a session of its own.
          const followBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(
              ...(await cameraFollowChecks(followBrowser, server.url))
            );
          } finally {
            await followBrowser.run(['close']).catch(() => undefined);
          }

          // T-028: the dev pose seam holds the bot at the original's read, in a session of its own.
          const poseBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(...(await poseChecks(poseBrowser, server.url)));
          } finally {
            await poseBrowser.run(['close']).catch(() => undefined);
          }

          // T-095: the dev-only three.js Inspector and its Parameters panel, in a session of its own (it keeps its own
          // state in localStorage, and its tabs add console traffic).
          const inspectorBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(
              ...(await inspectorDefaultChecks(inspectorBrowser, server.url)),
              ...(await inspectorChecks(inspectorBrowser, server.url))
            );
          } finally {
            await inspectorBrowser.run(['close']).catch(() => undefined);
          }

          // T-079: the match's sounds against a Web Audio spy, in a session of its own for the same reason.
          const audioBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(...(await audioChecks(audioBrowser, server.url)));
          } finally {
            await audioBrowser.run(['close']).catch(() => undefined);
          }

          // T-150: SingleCannon's projectile, explosion, debris and pools, in a session of its own.
          const effectsBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(...(await effectsChecks(effectsBrowser, server.url)));
          } finally {
            await effectsBrowser.run(['close']).catch(() => undefined);
          }

          // T-156: the three rooms' trajectory ceilings and the aid, in a session of its own.
          const difficultyBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(
              ...(await difficultyChecks(
                difficultyBrowser,
                server.url,
                arg('shot')
              )),
              ...(await aidPlacementChecks(
                difficultyBrowser,
                server.url,
                arg('shot')
              ))
            );
          } finally {
            await difficultyBrowser.run(['close']).catch(() => undefined);
          }

          // T-158: the steady state's allocation, in a session of its own.
          const allocationBrowser = createBrowser({
            launchArgs:
              executablePath === undefined
                ? []
                : ['--executable-path', executablePath]
          });

          try {
            checks.push(
              ...(await allocationChecks(allocationBrowser, server.url))
            );
          } finally {
            await allocationBrowser.run(['close']).catch(() => undefined);
          }
        }

        return checks;
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      } finally {
        await browser.run(['close']).catch(() => undefined);
      }
    }

    return [
      {
        detail: failure,
        name: `${mode}: page ran after ${String(ATTEMPTS)} attempts`,
        ok: false
      }
    ] satisfies Check[];
  } finally {
    server.stop();
  }
};

/** Starts a loopback Nostr test relay supporting Trystero's event subscriptions. */
const startSignaling = () => {
  const subscriptions = new Map<
    Bun.ServerWebSocket<unknown>,
    Map<string, string[]>
  >();
  const events: { tags: string[][] }[] = [];
  const server = Bun.serve<unknown>({
    /** Upgrades clients to the signaling socket. */
    fetch: (request, listener) =>
      listener.upgrade(request, { data: undefined })
        ? undefined
        : new Response('test relay'),
    hostname: '127.0.0.1',
    port: 0,
    websocket: {
      /** Discards subscriptions on disconnect. */
      close: (socket) => {
        subscriptions.delete(socket);
      },
      /** Forwards matching Nostr events to active subscribers. */
      message: (socket, message) => {
        const data = JSON.parse(String(message)) as unknown[];
        if (data[0] === 'REQ' && typeof data[1] === 'string') {
          const filter = data[2] as { '#x'?: string[] };
          const topics = filter['#x'] ?? [];
          subscriptions.get(socket)?.set(data[1], topics);
          for (const event of events) {
            if (
              event.tags.some(
                (tag) => tag[0] === 'x' && topics.includes(tag[1] ?? '')
              )
            )
              socket.send(JSON.stringify(['EVENT', data[1], event]));
          }
          socket.send(JSON.stringify(['EOSE', data[1]]));
        } else if (data[0] === 'CLOSE' && typeof data[1] === 'string') {
          subscriptions.get(socket)?.delete(data[1]);
        } else if (data[0] === 'EVENT') {
          const event = data[1] as { id: string; tags: string[][] };
          events.push(event);
          socket.send(JSON.stringify(['OK', event.id, true, '']));
          for (const [peer, entries] of subscriptions) {
            for (const [id, topics] of entries) {
              if (
                event.tags.some(
                  (tag) => tag[0] === 'x' && topics.includes(tag[1] ?? '')
                )
              )
                peer.send(JSON.stringify(['EVENT', id, event]));
            }
          }
        }
      },
      /** Tracks a new subscriber. */
      open: (socket) => {
        subscriptions.set(socket, new Map());
      }
    }
  });
  return {
    /** Closes the test relay. */
    stop: () => {
      void server.stop(true);
    },
    url: `ws://127.0.0.1:${String(server.port)}`
  };
};

/** Reserves a UDP port for the TURN listener. */
const freeUdpPort = () =>
  new Promise<number>((resolve, reject) => {
    const socket = createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close(() => {
        resolve(port);
      });
    });
  });

/** Starts local signaling and an authenticated TURN service for the self-hosted matrix. */
const startLocalNetwork = async () => {
  const signaling = startSignaling();
  const port = await freeUdpPort();
  const turn = new Turn({
    authMech: 'long-term',
    credentials: { botzin: 'test-password' },
    debugLevel: 'OFF',
    listeningIps: ['127.0.0.1'],
    listeningPort: port,
    relayIps: ['127.0.0.1']
  });
  turn.start();
  return {
    env: {
      PUBLIC_BOTZIN_ICE_MODE: '',
      PUBLIC_BOTZIN_SIGNALING_URLS: signaling.url,
      PUBLIC_BOTZIN_STUN_URLS: `stun:127.0.0.1:${String(port)}`,
      PUBLIC_BOTZIN_TURN_SERVERS: JSON.stringify([
        {
          credential: 'test-password',
          urls: `turn:127.0.0.1:${String(port)}?transport=udp`,
          username: 'botzin'
        }
      ])
    },
    /** Closes both local services. */
    stop: () => {
      turn.stop();
      signaling.stop();
    }
  };
};

/** The two-browser match using either public services or test-owned local services. */
const runNet = async (
  transport: 'p2p' | 'relay',
  configuration: 'public' | 'self'
) => {
  const relay = transport === 'relay' ? await startRelay() : undefined;
  const local =
    configuration === 'self' ? await startLocalNetwork() : undefined;
  const networkEnv = local?.env ?? {
    PUBLIC_BOTZIN_ICE_MODE: '',
    PUBLIC_BOTZIN_SIGNALING_URLS:
      process.env.PUBLIC_BOTZIN_SIGNALING_URLS ?? 'wss://nos.lol',
    PUBLIC_BOTZIN_STUN_URLS:
      process.env.PUBLIC_BOTZIN_STUN_URLS ?? 'stun:stun.l.google.com:19302',
    PUBLIC_BOTZIN_TURN_SERVERS: ''
  };
  let server: Awaited<ReturnType<typeof startServer>> | undefined;

  try {
    server = await startServer('dev', relay?.url, {
      ...networkEnv,
      ...(relay === undefined
        ? { PUBLIC_BOTZIN_RELAY_ALLOWLIST: '', PUBLIC_BOTZIN_RELAY_URL: '' }
        : {})
    });
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
    const launchArgs =
      executablePath === undefined ? [] : ['--executable-path', executablePath];

    return relay === undefined
      ? await netChecks(
          server.url,
          launchArgs,
          undefined,
          configuration === 'self'
        )
      : await relayChecks(server.url, launchArgs, relay.url);
  } finally {
    server?.stop();
    relay?.stop();
    local?.stop();
  }
};

/** The T-117 MVP oracle: the relay and the dev server are this run's, and both are stopped when it ends. */
const runMvp = async () => {
  const relay = await startRelay();
  let server: Awaited<ReturnType<typeof startServer>> | undefined;

  try {
    server = await startServer('dev', relay.url, {
      PUBLIC_BOTZIN_ICE_MODE: '',
      PUBLIC_BOTZIN_RELAY_ALLOWLIST: '',
      PUBLIC_BOTZIN_RELAY_URL: relay.url,
      PUBLIC_BOTZIN_TURN_SERVERS: ''
    });
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;

    return await mvpSteps(
      server.url,
      executablePath === undefined ? [] : ['--executable-path', executablePath],
      relay.url
    );
  } finally {
    server?.stop();
    relay.stop();
  }
};

/** The T-159 oracle: two bots per player over the relay; the relay and the dev server are this run's. */
const runBots = async () => {
  const relay = await startRelay();
  let server: Awaited<ReturnType<typeof startServer>> | undefined;

  try {
    server = await startServer('dev', relay.url, {
      PUBLIC_BOTZIN_ICE_MODE: '',
      PUBLIC_BOTZIN_RELAY_ALLOWLIST: '',
      PUBLIC_BOTZIN_RELAY_URL: relay.url,
      PUBLIC_BOTZIN_TURN_SERVERS: ''
    });
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;

    return await botsChecks(
      server.url,
      executablePath === undefined ? [] : ['--executable-path', executablePath],
      relay.url
    );
  } finally {
    server?.stop();
    relay.stop();
  }
};

/** The T-137 lever oracle: build both bundles, grep them, then drive levers in the preview, debug and dev servers. */
const runLevers = async () => {
  for (const script of ['build', 'build:debug']) {
    const built = await runScript([script]);

    if (built.code !== 0) {
      return { lines: [built.text.slice(-600)], ok: false };
    }
  }

  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
  const launchArgs =
    executablePath === undefined ? [] : ['--executable-path', executablePath];
  const checks: Check[] = leverBundleChecks();
  const matchReady = MATCH_INPUTS.every((path) => existsSync(path));
  const passes = [
    {
      /** Drives one lever pass against its server. */
      run: async (browser: Browser, url: string) =>
        leverProductionChecks(browser, url),
      /** Starts the server this pass runs against. */
      server: () => startServer('preview')
    },
    {
      /** Drives one lever pass against its server. */
      run: async (browser: Browser, url: string) =>
        leverChecks(browser, url, { panel: false }),
      /** Starts the server this pass runs against. */
      server: () => startDebugServer()
    },
    {
      /** Drives one lever pass against its server. */
      run: async (browser: Browser, url: string) =>
        leverChecks(browser, url, { panel: true }),
      /** Starts the server this pass runs against. */
      server: () => startServer('dev')
    }
  ];

  for (const pass of passes) {
    const server = await pass.server();
    const browser = createBrowser({ launchArgs });

    try {
      checks.push(...(await pass.run(browser, server.url)));
    } catch (error: unknown) {
      checks.push({
        detail: error instanceof Error ? error.message : String(error),
        name: 'lever pass ran',
        ok: false
      });
    } finally {
      await browser.run(['close']).catch(() => undefined);
      server.stop();
    }
  }

  if (!matchReady) {
    checks.push({
      detail: 'the dev panel pass needs the terrain, sim and bot inputs',
      name: 'match inputs present',
      ok: false
    });
  }

  return {
    lines: checks.map(
      (check) =>
        `${check.ok ? 'ok  ' : 'FAIL'} [levers] ${check.name}: ${check.detail}`
    ),
    ok: checks.every((check) => check.ok)
  };
};

/** Builds, runs the requested passes and prints the verdict. */
const main = async () => {
  const requested = arg('mode') ?? 'both';

  await ensureWasm();

  if (requested === 'mvp') {
    const steps = await runMvp();
    const failed = steps.filter((step) => !step.ok).length;

    console.log(
      steps
        .map(
          (step) =>
            `${step.ok ? 'PASS' : 'FAIL'} MVP step ${String(step.n)}: ${step.name}: ${step.detail}`
        )
        .join('\n')
    );
    console.log(
      `MVP summary: ${String(steps.length - failed)}/${String(steps.length)} steps PASS, ${String(failed)} FAIL`
    );
    process.exit(failed > 0 && process.argv.includes('--strict') ? 1 : 0);
  }

  if (requested === 'net' || requested === 'relay') {
    const configuration = arg('configuration') ?? 'public';
    if (configuration !== 'public' && configuration !== 'self')
      throw new Error('configuration must be public or self');
    const checks = await runNet(
      requested === 'net' ? 'p2p' : 'relay',
      configuration
    );

    return {
      lines: checks.map(
        (check) =>
          `${check.ok ? 'ok  ' : 'FAIL'} [${requested}] ${check.name}: ${check.detail}`
      ),
      ok: checks.every((check) => check.ok)
    };
  }

  if (requested === 'inspector') {
    const server = await startServer('dev');
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
    const browser = createBrowser({
      launchArgs:
        executablePath === undefined
          ? []
          : ['--executable-path', executablePath]
    });

    try {
      const checks = [
        ...(await inspectorDefaultChecks(browser, server.url)),
        ...(await inspectorChecks(browser, server.url))
      ];

      return {
        lines: checks.map(
          (check) =>
            `${check.ok ? 'ok  ' : 'FAIL'} [inspector] ${check.name}: ${check.detail}`
        ),
        ok: checks.every((check) => check.ok)
      };
    } finally {
      await browser.run(['close']).catch(() => undefined);
      server.stop();
    }
  }

  if (requested === 'effects') {
    const server = await startServer('dev');
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
    const browser = createBrowser({
      launchArgs:
        executablePath === undefined
          ? []
          : ['--executable-path', executablePath]
    });

    try {
      const checks = await effectsChecks(browser, server.url);

      return {
        lines: checks.map(
          (check) =>
            `${check.ok ? 'ok  ' : 'FAIL'} [effects] ${check.name}: ${check.detail}`
        ),
        ok: checks.every((check) => check.ok)
      };
    } finally {
      await browser.run(['close']).catch(() => undefined);
      server.stop();
    }
  }

  if (requested === 'difficulty') {
    const server = await startServer('dev');
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
    const browser = createBrowser({
      launchArgs:
        executablePath === undefined
          ? []
          : ['--executable-path', executablePath]
    });

    try {
      const checks = [
        ...(await difficultyChecks(browser, server.url, arg('shot'))),
        ...(await aidPlacementChecks(browser, server.url, arg('shot')))
      ];

      return {
        lines: checks.map(
          (check) =>
            `${check.ok ? 'ok  ' : 'FAIL'} [difficulty] ${check.name}: ${check.detail}`
        ),
        ok: checks.every((check) => check.ok)
      };
    } finally {
      await browser.run(['close']).catch(() => undefined);
      server.stop();
    }
  }

  if (requested === 'allocation') {
    const server = await startServer('dev');
    const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
    const browser = createBrowser({
      launchArgs:
        executablePath === undefined
          ? []
          : ['--executable-path', executablePath]
    });

    try {
      const checks = await allocationChecks(browser, server.url);

      return {
        lines: checks.map(
          (check) =>
            `${check.ok ? 'ok  ' : 'FAIL'} [allocation] ${check.name}: ${check.detail}`
        ),
        ok: checks.every((check) => check.ok)
      };
    } finally {
      await browser.run(['close']).catch(() => undefined);
      server.stop();
    }
  }

  if (requested === 'bots') {
    const checks = await runBots();

    return {
      lines: checks.map(
        (check) =>
          `${check.ok ? 'ok  ' : 'FAIL'} [bots] ${check.name}: ${check.detail}`
      ),
      ok: checks.every((check) => check.ok)
    };
  }

  if (requested === 'levers') {
    return runLevers();
  }

  const build = await runScript(['build']);

  if (build.code !== 0) {
    return { lines: [build.text.slice(-600)], ok: false };
  }

  // T-136: the debug build (`astro build --mode debug`) carries the handle the T-057 checks need.
  const debugBuild = await runScript(['build:debug']);

  if (debugBuild.code !== 0) {
    return { lines: [debugBuild.text.slice(-600)], ok: false };
  }

  const results = new Map<string, Check[]>();

  for (const mode of ['preview', 'debug', 'dev'] as const) {
    if (requested === 'both' || requested === mode) {
      results.set(mode, await runMode(mode));
    }
  }

  if (requested === 'both') {
    // T-159: two bots per player over the relay, one more two-browser session of its own.
    results.set('bots', await runBots());
  }

  const lines = [...results].flatMap(([mode, checks]) =>
    checks.map(
      (check) =>
        `${check.ok ? 'ok  ' : 'FAIL'} [${mode}] ${check.name}: ${check.detail}`
    )
  );

  return {
    lines,
    ok: [...results.values()].every((checks) =>
      checks.every((check) => check.ok)
    )
  };
};

const { lines, ok } = await main();

console.log(ok ? 'PASS game e2e' : 'FAIL game e2e');
console.log(lines.join('\n'));
process.exit(ok ? 0 : 1);
