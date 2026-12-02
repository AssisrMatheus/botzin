// Real-GPU browser validation for Space World (`world_2`) non-Classic sky: verifies Classic stays unchanged,
// non-Classic Clouds (`low`..`ultra`) builds the fixed orbital sky (deterministic small star dots, Earth with
// Maxime Heckel's illuminated atmospheric limb, bare cratered Moon, small distant ringed Saturn with back-ring
// occlusion), all bodies follow the shared scene sun, and sessions produce identical deterministic frames.
//
//   bun run e2e/space-sky.ts [--shot DIR] [--swiftshader]
//
// spec: docs/modern-rendering/clouds.md#space-world-sky
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import {
  SPACE_EARTH,
  SPACE_MOON,
  SPACE_SATURN,
  type Vec3Tuple
} from '../src/render-kit/stack/features/clouds/space-sky-math.ts';
import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { decodePng, type Image } from './map-capture.ts';
import { gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

const shotDir = arg('shot') ?? join(ROOT, 'work/space-sky-val');

/** Reserves a free local port. */
const freePort = () => {
  const server = Bun.serve({
    /** Placeholder handler while reserving an ephemeral port. */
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
  const baseUrl = `http://127.0.0.1:${String(port)}`;
  const server = trackProcess(
    Bun.spawn(
      [
        'pnpm',
        'exec',
        'astro',
        'dev',
        '--host',
        '127.0.0.1',
        '--port',
        String(port)
      ],
      {
        cwd: APP,
        env: {
          ...process.env,
          ...devCache(port).env,
          BOTZIN_E2E_NO_WATCH: '1'
        },
        stderr: 'pipe',
        stdout: 'pipe'
      }
    )
  );
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(baseUrl);

      if (response.ok) return { baseUrl, port, server };
    } catch {
      // Server still booting.
    }

    await Bun.sleep(POLL_MS);
  }

  server.kill();
  throw new Error(`dev server did not answer on ${baseUrl}`);
};

/** Polls a JS predicate in the page until true. */
const waitFor = async (browser: Browser, expression: string, label: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<boolean>(expression)) return;
    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${label}`);
};

/** Waits for `count` animation frames to complete. */
const waitFrames = async (browser: Browser, count = 4) => {
  await browser.evaluate(
    `new Promise((resolve) => { let n = ${String(count)}; const step = () => { if (--n <= 0) resolve(true); else requestAnimationFrame(step); }; requestAnimationFrame(step); })`
  );
};

/** Builds a `window.botzin.match.camera` string aiming from high above the station along a three.js sky direction. */
const cameraSpecForDir = (dir: Vec3Tuple, fov: number): string => {
  // Inverse of `toScene(tx, ty, tz) = (tx, tz, -ty)`: `toTorque(sx, sy, sz) = (sx, -sz, sy)`.
  const eyeX = 0;
  const eyeY = 0;
  const eyeZ = 500;
  const dist = 200;
  const lookX = eyeX + dir[0] * dist;
  const lookY = eyeY - dir[2] * dist;
  const lookZ = eyeZ + dir[1] * dist;

  return `${String(eyeX)},${String(eyeY)},${String(eyeZ)};${lookX.toFixed(3)},${lookY.toFixed(3)},${lookZ.toFixed(3)};${String(fov)}`;
};

/** Captures the live page through `agent-browser screenshot` and decodes the PNG for pixel assertions. */
const capturePng = async (
  browser: Browser,
  filePath: string
): Promise<Image> => {
  await browser.run(['screenshot', filePath]);

  return decodePng(await readFile(filePath));
};

/** Mean RGB and max luma of the HUD-free central sky crop (`x in [200, 600)`, `y in [100, 460)`). */
const imageStats = (img: Image) => {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let maxLuma = 0;
  let brightCount = 0;
  let count = 0;
  const x0 = Math.min(200, img.width);
  const x1 = Math.min(600, img.width);
  const y0 = Math.min(100, img.height);
  const y1 = Math.min(460, img.height);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * img.width + x) * 3;
      const r = img.data[i] ?? 0;
      const g = img.data[i + 1] ?? 0;
      const b = img.data[i + 2] ?? 0;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      sumR += r;
      sumG += g;
      sumB += b;
      count += 1;
      if (l > maxLuma) maxLuma = l;
      if (l > 30) brightCount += 1;
    }
  }

  return {
    brightShare: brightCount / Math.max(count, 1),
    maxLuma,
    meanB: sumB / Math.max(count, 1),
    meanG: sumG / Math.max(count, 1),
    meanR: sumR / Math.max(count, 1)
  };
};

/** Mean absolute per-channel difference between two same-size images over the HUD-free central sky crop. */
const meanDiff = (a: Image, b: Image): number => {
  let sum = 0;
  let count = 0;
  const x0 = Math.min(200, a.width);
  const x1 = Math.min(600, a.width);
  const y0 = Math.min(100, a.height);
  const y1 = Math.min(460, a.height);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * a.width + x) * 3;

      sum +=
        Math.abs((a.data[i] ?? 0) - (b.data[i] ?? 0)) +
        Math.abs((a.data[i + 1] ?? 0) - (b.data[i + 1] ?? 0)) +
        Math.abs((a.data[i + 2] ?? 0) - (b.data[i + 2] ?? 0));
      count += 3;
    }
  }

  return sum / Math.max(count, 1);
};

await enterHarness('space-sky', 300);

await mkdir(shotDir, { recursive: true });
const { port, server } = await startServer();
const browser = createBrowser();

const checks: { detail: string; name: string; pass: boolean }[] = [];

/** Records and prints one check line. */
const check = (name: string, pass: boolean, detail: string) => {
  checks.push({ detail, name, pass });
  console.log(`CHECK ${name} ${pass ? 'PASS' : 'FAIL'} (${detail})`);
};

try {
  const url = `${gamePageUrl(port)}?match&map=world_2&debug&clock=manual`;

  await browser.run(['open', url]);
  await browser.run(['set', 'viewport', '800', '600']);
  await waitFor(browser, READY, 'world_2 match ready');
  await waitFrames(browser, 4);

  // 1. Classic leaves sky_cosmo untouched (no Modern clouds/space sky built).
  await browser.evaluate(
    "window.botzin.graphics.set('cloudsQuality', 'classic')"
  );
  await waitFrames(browser, 4);
  const classicDesc =
    (await browser.evaluate<{ clouds?: unknown }>(
      'window.botzin.match.pipeline()'
    )) ?? {};
  const classicImg = await capturePng(browser, join(shotDir, 'classic.png'));

  check(
    'classic-unchanged',
    classicDesc.clouds === undefined,
    `clouds=${String(classicDesc.clouds)} mean=(${imageStats(classicImg).meanR.toFixed(1)},${imageStats(classicImg).meanG.toFixed(1)},${imageStats(classicImg).meanB.toFixed(1)})`
  );

  // 2. Non-Classic (`low`) builds the Space World sky on world_2.
  await browser.evaluate("window.botzin.graphics.set('cloudsQuality', 'low')");
  await waitFrames(browser, 6);
  const lowDesc =
    (await browser.evaluate<{
      clouds?: {
        bodies?: string[];
        kind?: string;
        shRuns?: number;
      };
    }>('window.botzin.match.pipeline()')) ?? {};

  check(
    'space-sky-built',
    lowDesc.clouds?.kind === 'space' &&
      Array.isArray(lowDesc.clouds.bodies) &&
      lowDesc.clouds.bodies.includes('earth') &&
      lowDesc.clouds.bodies.includes('moon') &&
      lowDesc.clouds.bodies.includes('saturn') &&
      (lowDesc.clouds.shRuns ?? 0) >= 1,
    JSON.stringify(lowDesc.clouds)
  );

  // Gameplay default view with Space Sky.
  await capturePng(browser, join(shotDir, 'gameplay.png'));

  // 3. Aim at Earth.
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(SPACE_EARTH.direction, 32))})`
  );
  await waitFrames(browser, 4);
  const earthImg = await capturePng(browser, join(shotDir, 'earth.png'));
  const earthStats = imageStats(earthImg);

  check(
    'earth-visible-and-blue-lit',
    earthStats.maxLuma > 100 && earthStats.meanB > earthStats.meanR,
    `mean=(${earthStats.meanR.toFixed(1)},${earthStats.meanG.toFixed(1)},${earthStats.meanB.toFixed(1)}) maxLuma=${earthStats.maxLuma.toFixed(1)}`
  );

  // 4. Aim at Earth + Moon together.
  const midEarthMoon: Vec3Tuple = [
    (SPACE_EARTH.direction[0] + SPACE_MOON.direction[0]) * 0.5,
    (SPACE_EARTH.direction[1] + SPACE_MOON.direction[1]) * 0.5,
    (SPACE_EARTH.direction[2] + SPACE_MOON.direction[2]) * 0.5
  ];

  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(midEarthMoon, 58))})`
  );
  await waitFrames(browser, 4);
  await capturePng(browser, join(shotDir, 'earth-moon.png'));

  // 5. Aim at Moon (bare limb).
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(SPACE_MOON.direction, 14))})`
  );
  await waitFrames(browser, 4);
  const moonImg = await capturePng(browser, join(shotDir, 'moon.png'));
  const moonStats = imageStats(moonImg);

  check(
    'moon-visible',
    moonStats.maxLuma > 90 && moonStats.brightShare > 0.02,
    `brightShare=${moonStats.brightShare.toFixed(3)} maxLuma=${moonStats.maxLuma.toFixed(1)}`
  );

  // 6. Aim at Saturn (tilted rings + occlusion).
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(SPACE_SATURN.direction, 12))})`
  );
  await waitFrames(browser, 4);
  const saturnImg = await capturePng(browser, join(shotDir, 'saturn.png'));
  const saturnStats = imageStats(saturnImg);

  check(
    'saturn-visible',
    saturnStats.maxLuma > 90 &&
      saturnStats.brightShare > 0.02 &&
      saturnStats.meanR > saturnStats.meanB,
    `brightShare=${saturnStats.brightShare.toFixed(3)} mean=(${saturnStats.meanR.toFixed(1)},${saturnStats.meanG.toFixed(1)},${saturnStats.meanB.toFixed(1)})`
  );

  // 7. Aim at open deep starfield (away from all 3 bodies).
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir([-0.8, 0.4, 0.45], 50))})`
  );
  await waitFrames(browser, 4);
  const starsImg = await capturePng(browser, join(shotDir, 'stars.png'));
  const starsStats = imageStats(starsImg);

  check(
    'starfield-small-dots',
    starsStats.meanB < 8 &&
      starsStats.maxLuma > 80 &&
      starsStats.brightShare < 0.05,
    `meanB=${starsStats.meanB.toFixed(2)} maxLuma=${starsStats.maxLuma.toFixed(1)} brightShare=${starsStats.brightShare.toFixed(4)}`
  );

  // 8. Shared scene sun lighting check: rotate the shared scene sun and confirm Earth's lit side & limb follow.
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(SPACE_EARTH.direction, 32))})`
  );
  const originalSun = await browser.evaluate<[number, number, number]>(
    'window.botzin.match.sunPosition()'
  );

  await browser.evaluate(
    'window.botzin.match.sunPosition([0.75, -0.35, -0.55])'
  );
  await waitFrames(browser, 5);
  const earthShiftedImg = await capturePng(
    browser,
    join(shotDir, 'earth-sun-shifted.png')
  );
  const sunShiftDiff = meanDiff(earthImg, earthShiftedImg);

  check(
    'shared-sun-lighting',
    sunShiftDiff > 4,
    `meanDiff=${sunShiftDiff.toFixed(2)} after rotating shared scene sun`
  );
  if (originalSun !== undefined) {
    await browser.evaluate(
      `window.botzin.match.sunPosition(${JSON.stringify(originalSun)})`
    );
    await waitFrames(browser, 4);
  }

  // 8b. Native skybox gate: toggling native skybox ON suppresses the entire celestial backdrop; toggling OFF restores it.
  await browser.evaluate('window.botzin.match.skyBox(true)');
  await waitFrames(browser, 4);
  const suppressedDesc =
    (await browser.evaluate<{
      clouds?: { celestialVisible?: boolean; nativeSkyboxRendering?: boolean };
    }>('window.botzin.match.pipeline()')) ?? {};
  const earthSuppressedImg = await capturePng(
    browser,
    join(shotDir, 'earth-native-skybox-on.png')
  );
  const suppressedDiff = meanDiff(earthImg, earthSuppressedImg);

  await browser.evaluate('window.botzin.match.skyBox(false)');
  await waitFrames(browser, 4);
  const restoredDesc =
    (await browser.evaluate<{
      clouds?: { celestialVisible?: boolean; nativeSkyboxRendering?: boolean };
    }>('window.botzin.match.pipeline()')) ?? {};
  const earthRestoredImg = await capturePng(
    browser,
    join(shotDir, 'earth-native-skybox-restored.png')
  );
  const restoredDiff = meanDiff(earthImg, earthRestoredImg);

  check(
    'native-skybox-suppresses-and-restores',
    suppressedDesc.clouds?.nativeSkyboxRendering === true &&
      suppressedDesc.clouds.celestialVisible === false &&
      suppressedDiff > 10 &&
      restoredDesc.clouds?.nativeSkyboxRendering === false &&
      restoredDesc.clouds.celestialVisible === true &&
      restoredDiff < 0.25,
    `suppressed=(${String(suppressedDesc.clouds?.celestialVisible)}, diff=${suppressedDiff.toFixed(2)}) restored=(${String(restoredDesc.clouds?.celestialVisible)}, diff=${restoredDiff.toFixed(4)})`
  );

  // 8c. Quality ladder: low -> medium -> high -> ultra report ascending tiers and atmosphereSteps.
  const tiers: { steps?: number; tier?: string }[] = [];

  for (const level of ['low', 'medium', 'high', 'ultra']) {
    await browser.evaluate(
      `window.botzin.graphics.set('cloudsQuality', '${level}')`
    );
    await waitFrames(browser, 5);
    const desc =
      (await browser.evaluate<{
        clouds?: { atmosphereSteps?: number; tier?: string };
      }>('window.botzin.match.pipeline()')) ?? {};

    tiers.push({
      steps: desc.clouds?.atmosphereSteps,
      tier: desc.clouds?.tier
    });
  }

  check(
    'quality-ladder-low-to-ultra',
    tiers.map((t) => t.tier).join(',') === 'low,medium,high,ultra' &&
      (tiers[0]?.steps ?? 0) < (tiers[1]?.steps ?? 0) &&
      (tiers[1]?.steps ?? 0) < (tiers[2]?.steps ?? 0) &&
      (tiers[2]?.steps ?? 0) < (tiers[3]?.steps ?? 0),
    JSON.stringify(tiers)
  );

  // 9. Determinism across a fresh reload at Ultra.
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(SPACE_EARTH.direction, 32))})`
  );
  await waitFrames(browser, 4);
  const earthUltraFirst = await capturePng(
    browser,
    join(shotDir, 'earth-ultra-1.png')
  );

  await browser.run(['open', url]);
  await browser.run(['set', 'viewport', '800', '600']);
  await waitFor(browser, READY, 'world_2 reload ready');
  await browser.evaluate(
    "window.botzin.graphics.set('cloudsQuality', 'ultra')"
  );
  await waitFrames(browser, 6);
  await browser.evaluate(
    `window.botzin.match.camera(${JSON.stringify(cameraSpecForDir(SPACE_EARTH.direction, 32))})`
  );
  await waitFrames(browser, 4);
  const earthUltraImg = await capturePng(
    browser,
    join(shotDir, 'earth-ultra.png')
  );
  const determinismDiff = meanDiff(earthUltraFirst, earthUltraImg);

  check(
    'deterministic-across-sessions',
    determinismDiff < 0.25,
    `meanDiff(ultra vs reload ultra)=${determinismDiff.toFixed(4)}`
  );

  // 10. Clean round-trip back to Classic + zero page errors.
  await browser.evaluate(
    "window.botzin.graphics.set('cloudsQuality', 'classic')"
  );
  await waitFrames(browser, 4);
  const backDesc =
    (await browser.evaluate<{ clouds?: unknown }>(
      'window.botzin.match.pipeline()'
    )) ?? {};
  const errorText = (await browser.run(['errors'])).trim();

  check(
    'classic-roundtrip-and-no-errors',
    backDesc.clouds === undefined && errorText.length === 0,
    `clouds=${String(backDesc.clouds)} errors=${JSON.stringify(errorText)}`
  );

  const failed = checks.filter((item) => !item.pass);

  console.log(
    `${failed.length === 0 ? 'PASS' : 'FAIL'} space-sky summary: ${String(checks.length - failed.length)}/${String(checks.length)} passed (shots in ${shotDir})`
  );
  process.exitCode = failed.length === 0 ? 0 : 1;
} finally {
  await browser.run(['close']);
  server.kill();
}
