// T-096 oracle, browser part: the dev-only `?debug&camera=<x,y,z>;<tx,ty,tz>;<fov>` seam places and freezes the match
// camera in Torque world coordinates, and the production build ignores it. Dev pass (`cameraChecks`):
//
//   1. at 1024x768, each reference camera of T-087, T-089 and T-093 (`work/t-0NN/original/README.md`) is placed exactly
//      (Torque position, forward, and the vertical FOV a horizontal 90 degrees gives at that aspect), and stays put after
//      the match advances and a resize-free redraw; `camera(null)` releases it and a bad parameter changes nothing
//   2. a 1024x768 screenshot of each is saved beside the original as `port-ref.png` (when that folder exists)
//   3. the three screenshots are three different images
//   4. the console and the page errors are empty
// Preview pass (`cameraProductionChecks`): the production page given `?match&debug&camera=...` has no match seam, and
// the built bundle holds no trace of the seam module.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { waitFrames } from './frames.ts';

/** One check's verdict. */
export type CameraCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
/** Torque's horizontal 90 degrees (1.57079637 rad in the reference reads) at 1024x768. */
const ASPECT = 1024 / 768;
const VERTICAL_FOV =
  (2 * Math.atan(Math.tan(Math.PI / 4) / ASPECT) * 180) / Math.PI;
/** Must equal `DEV_CAMERA_MARKER` in `src/renderer/dev-camera.ts`; the production bundle must not contain it. */
const SEAM_MARKER = 'botzin-dev-camera-seam';

/** The reference cameras: eye, eye + forward (the READMEs' inverted matrices), horizontal FOV 1.5708 rad. */
const REFERENCES = [
  {
    folder: 'work/t-087/original',
    name: 'T-087 sky-water',
    position: [-142.5401, -257.8982, 79.3956],
    target: [-141.9446, -258.6953, 79.2956]
  },
  {
    folder: 'work/t-089/original',
    name: 'T-089 fog',
    position: [-142.8579, -260.4836, 79.2854],
    target: [-141.9014, -260.7578, 79.1854]
  },
  {
    folder: 'work/t-093/original',
    name: 'T-093 sun-bot',
    position: [-139.7789, -265.7829, 78.9222],
    target: [-139.7789, -264.7829, 78.9222]
  }
] as const;

type State = {
  aspect: number;
  forwardTorque: number[];
  frozen: boolean;
  positionTorque: number[];
  verticalFovDegrees: number;
};

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** The camera parameter text of a reference. */
const parameter = (reference: (typeof REFERENCES)[number]) =>
  `${reference.position.join(',')};${reference.target.join(',')};90h`;

/** Whether two numeric lists agree within `tolerance`. */
const close = (a: readonly number[], b: readonly number[], tolerance: number) =>
  a.length === b.length &&
  a.every(
    (value, index) => Math.abs(value - (b[index] ?? Number.NaN)) <= tolerance
  );

/** The unit vector from `from` to `to`. */
const direction = (from: readonly number[], to: readonly number[]) => {
  const delta = to.map((value, index) => value - (from[index] ?? 0));
  const length = Math.hypot(...delta);

  return delta.map((value) => value / length);
};

/** Reads the seam's camera state. */
const read = (browser: Browser) =>
  browser.evaluate<State>('window.botzin.match.cameraState()');

/** All the dev-pass camera checks. */
export const cameraChecks = async (browser: Browser, url: string) => {
  const checks: CameraCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const sizes: number[] = [];

  await browser.run(['set', 'viewport', '1024', '768']);

  for (const reference of REFERENCES) {
    await browser.run([
      'open',
      `${url}?match&debug&clock=manual&script=fire&camera=${encodeURIComponent(parameter(reference))}`
    ]);
    await waitFor(browser, READY, 'the match to be ready');
    // Let frames draw with the frozen camera, then run the match on: a followed camera would move with the bots.
    await waitFrames(browser, 3);
    const before = await read(browser);

    await browser.evaluate('window.botzin.match.advance(32 * 40)');
    await waitFrames(browser, 3);
    const after = await read(browser);
    const forward = direction(reference.position, reference.target);

    add(
      `camera: ${reference.name} placed exactly in Torque coordinates, frozen, vertical FOV from horizontal 90`,
      before !== undefined &&
        after !== undefined &&
        before.frozen &&
        close(after.positionTorque, reference.position, 1e-3) &&
        close(after.forwardTorque, forward, 1e-4) &&
        Math.abs(after.aspect - ASPECT) < 1e-3 &&
        Math.abs(after.verticalFovDegrees - VERTICAL_FOV) < 1e-3 &&
        close(before.positionTorque, after.positionTorque, 1e-9),
      JSON.stringify({ after, forward })
    );

    const shot = `${ROOT}${reference.folder}/port-ref.png`;

    if (existsSync(`${ROOT}${reference.folder}`)) {
      await browser.run(['screenshot', shot]);
      sizes.push(statSync(shot).size);
    }
  }

  add(
    'camera: port-ref.png saved beside each original, three different images',
    sizes.length === REFERENCES.length && new Set(sizes).size === sizes.length,
    `byte sizes ${JSON.stringify(sizes)}`
  );

  // Release, refuse, and re-place through the seam.
  const refused = await browser.evaluate<string>(
    "window.botzin.match.camera('1,2;3')"
  );
  const stillFrozen = (await read(browser))?.frozen;
  const released = await browser.evaluate<null | string>(
    'window.botzin.match.camera(null)'
  );
  const free = await read(browser);
  const placed = await browser.evaluate<null | string>(
    "window.botzin.match.camera('0,0,100;0,100,100;55')"
  );

  await Bun.sleep(500);

  const again = await read(browser);

  add(
    'camera: a bad parameter is refused and changes nothing; null releases; a new text re-places',
    typeof refused === 'string' &&
      stillFrozen === true &&
      released === null &&
      free?.frozen === false &&
      placed === null &&
      again?.frozen === true &&
      again.verticalFovDegrees === 55 &&
      close(again.positionTorque, [0, 0, 100], 1e-3),
    JSON.stringify({ again, free, refused })
  );

  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
  );

  add(
    'camera: console and page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};

/** Every file under `directory`, recursively. */
const filesUnder = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(`${directory}${entry.name}/`)
      : [`${directory}${entry.name}`]
  );

/** The production checks: the page ignores the parameter, and the built files hold no trace of the seam. */
export const cameraProductionChecks = async (browser: Browser, url: string) => {
  await browser.run([
    'open',
    `${url}?match&debug&clock=manual&camera=${encodeURIComponent('0,0,100;0,100,100;55')}`
  ]);
  // T-392 (owner Q17 of T-370): the match is in every build; a production host serves no dev assets, so the page
  // settles on the match's boot stop ("error" with its reason) rather than "ready".
  await waitFor(
    browser,
    "['ready', 'error'].includes(document.querySelector('[data-testid=hud-status]')?.textContent ?? '')",
    'the page to settle'
  );
  const seam = await browser.evaluate<{ camera: boolean; match: boolean }>(
    `({ camera: window.botzin?.match?.camera !== undefined, match: window.botzin?.match !== undefined })`
  );
  const built = existsSync(DIST)
    ? filesUnder(DIST).filter((file) => /\.(?:js|html|css)$/u.test(file))
    : [];
  const leaking = built.filter((file) =>
    readFileSync(file, 'utf8').includes(SEAM_MARKER)
  );

  return [
    {
      detail: `seam=${JSON.stringify(seam)} built files=${String(built.length)} leaking=${JSON.stringify(leaking)}`,
      name: 'camera: production build ignores ?debug&camera= (no seam on the page, no seam module in the bundle)',
      ok:
        seam?.match === false &&
        !seam.camera &&
        built.length > 0 &&
        leaking.length === 0
    }
  ] satisfies CameraCheck[];
};
