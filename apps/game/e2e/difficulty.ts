// T-156 oracle, browser part: each of the original's three rooms (`?difficulty=novice|advanced|pro`) starts a match whose
// snapshot carries the room's trajectory ceiling, and the Classic view draws the aid up to it. Dev server only: the match
// loads the original terrain and bot, and the aid's `reticle.png`, from `work/` (spec: docs/specs/release/versions.md#static-release-staging). The match runs on the
// manual clock: the first active turn equips the weapon (tray key 1), holds the trigger (mouse button 0) for about two
// seconds, and the page is read and captured while the charge is up.
//
//   1. `snapshot.hud.maxTrajectory` is 1, 0.5 and 0 for NOVICE, ADVANCED and PRO (`script:base/server/game.cs:414-432`, Bot01
//      with no account bonus)
//   2. the aid draws every dot of the path in NOVICE, the first part in ADVANCED and none in PRO, and the mesh is visible only
//      when there is a dot to show
//   3. no `?difficulty=` is NOVICE, the owner's default
//   4. the console and the page errors are empty
// The frame of each room is saved to `shotDir/difficulty-<room>.png`.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { LOCKED_PRESS } from './pointer-lock.ts';

/** Where the frames go without `--shot`: `work/t-156/` at the repository root, made when missing. */
const frameDirectory = (shotDir: string | undefined) => {
  const directory =
    shotDir ?? fileURLToPath(new URL('../../../work/t-156', import.meta.url));

  mkdirSync(directory, { recursive: true });

  return directory;
};

/** One check's verdict. */
export type DifficultyCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match?.trajectoryAid !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
/** Simulated milliseconds per stepped frame. */
const STEP_MS = 96;
/** Frames to wait for the first active turn. */
const MAX_STEPS = 600;
/** Frames the trigger is held: 22 x 96 ms = 2.1 s, a charge of about 0.7. */
const HOLD_STEPS = 22;

/** The rooms with the ceiling `baseOnMissionLoaded` gives Bot01. */
const ROOMS = [
  { ceiling: 1, name: 'novice', query: '&difficulty=novice' },
  { ceiling: 0.5, name: 'advanced', query: '&difficulty=advanced' },
  { ceiling: 0, name: 'pro', query: '&difficulty=pro' },
  { ceiling: 1, name: 'default', query: '' }
] as const;

type Reading = {
  readonly ceiling: number;
  readonly dots: number;
  readonly phase: string;
  readonly power: number;
  readonly visible: boolean;
};

/** Polls a page expression until it is truthy. */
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

/** Page code that steps `n` frames of the manual clock with no draw (a frame is slow here), and returns the phase. */
const advance = (n: number) =>
  `(() => { const m = window.botzin.match; for (let i = 0; i < ${String(n)}; i += 1) m.advance(${String(STEP_MS)}); return m.snapshot().hud.phase; })()`;

/**
 * Page code that dispatches a key press or a mouse button, as the player's hands would. The trigger is pressed on the
 * match canvas with the pointer lock held, as in a match: a press elsewhere never fires (c615715d) and the press that
 * takes the lock is consumed (f4e05eae), and an automated, covered window cannot take a real lock.
 */
const press = (kind: 'mousedown' | 'tray') =>
  kind === 'tray'
    ? `(() => { for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { bubbles: true, code: 'Digit1' })); return true; })()`
    : `(() => { ${LOCKED_PRESS} return true; })()`;

/** Page code: one frame is drawn, then the aid and the snapshot are read. */
const READ = `(async () => {
  const m = window.botzin.match;
  await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const hud = m.snapshot().hud;
  const aid = m.trajectoryAid();
  return { ceiling: hud.maxTrajectory, dots: aid?.dots ?? -1, phase: hud.phase, power: hud.power, visible: aid?.visible ?? false };
})()`;

/** Steps to the first active turn, equips, charges, and reads the aid. */
const charge = async (browser: Browser) => {
  for (let steps = 0; steps < MAX_STEPS; steps += 25) {
    if ((await browser.evaluate<string>(advance(25))) === 'active') {
      break;
    }
  }

  await browser.evaluate<boolean>(press('tray'));
  // Look up (a negative `movementY`) so the path clears the hill behind the bot and the frame shows a long arc.
  await browser.evaluate<boolean>(
    `(() => { window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 0, movementY: -90 })); return true; })()`
  );
  await browser.evaluate<string>(advance(8));
  await browser.evaluate<boolean>(press('mousedown'));
  await browser.evaluate<string>(advance(HOLD_STEPS));

  const reading = await browser.evaluate<Reading>(READ);

  if (reading === undefined) {
    throw new Error('the page returned no aid reading');
  }

  return reading;
};

/** All the difficulty checks; `shotDir` receives one PNG per room. */
export const difficultyChecks = async (
  browser: Browser,
  url: string,
  requestedShotDir: string | undefined
) => {
  const shotDir = frameDirectory(requestedShotDir);
  const checks: DifficultyCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const readings = new Map<string, Reading>();

  await browser.run(['set', 'viewport', '1280', '720']);

  for (const room of ROOMS) {
    await browser.run(['open', `${url}?match&debug&clock=manual${room.query}`]);
    await waitFor(browser, READY, `the ${room.name} match`);
    const reading = await charge(browser);

    await browser.run(['screenshot', `${shotDir}/difficulty-${room.name}.png`]);
    if (room.name === 'novice') {
      await browser.evaluate(
        "performance.clearResourceTimings(); performance.setResourceTimingBufferSize(4096); window.botzin.graphics.set('textureQuality', 'high')"
      );
      await waitFor(
        browser,
        `['compass','radar_base','reticle','reticlespot'].every(stem =>
        performance.getEntriesByType('resource').some(entry => entry.responseStatus === 200 && entry.name.endsWith('/reviewed-hud/' + stem + '.low.ktx2')))`,
        'the visible HUD KTX2 replacements'
      );
      const swapped = await browser.evaluate<Reading>(READ);
      add(
        'reviewed radar and trajectory textures arrive during a live shot preview',
        swapped?.visible === true && swapped.dots === reading.dots,
        JSON.stringify(swapped)
      );
      await browser.evaluate(
        "window.botzin.graphics.set('textureQuality', 'classic')"
      );
    }

    readings.set(room.name, reading);
    add(
      `${room.name}: the snapshot's trajectory ceiling is ${String(room.ceiling)} (Bot01, no account bonus)`,
      Math.abs(reading.ceiling - room.ceiling) < 1e-6,
      JSON.stringify(reading)
    );
  }

  const novice = readings.get('novice');
  const advanced = readings.get('advanced');
  const pro = readings.get('pro');
  const fallback = readings.get('default');

  add(
    'the aid draws the whole path in NOVICE, the first part in ADVANCED and nothing in PRO',
    novice !== undefined &&
      advanced !== undefined &&
      pro !== undefined &&
      novice.power > 0.5 &&
      novice.dots > 0 &&
      advanced.dots > 0 &&
      advanced.dots < novice.dots &&
      pro.dots === 0,
    JSON.stringify({
      advanced: advanced?.dots,
      novice: novice?.dots,
      pro: pro?.dots
    })
  );
  add(
    'the aid mesh is visible exactly when it has a dot to show',
    novice?.visible === true &&
      advanced?.visible === true &&
      pro?.visible === false,
    JSON.stringify({
      advanced: advanced?.visible,
      novice: novice?.visible,
      pro: pro?.visible
    })
  );
  add(
    'a match without ?difficulty= is NOVICE (owner default)',
    novice !== undefined &&
      fallback?.ceiling === novice.ceiling &&
      fallback.dots === novice.dots,
    JSON.stringify({ default: fallback, novice })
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
    'the console and the page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};

/** Page code: the aim, the camera and the aid's dots on screen, before the shot. */
const BEFORE = `(async () => {
  const m = window.botzin.match;
  await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const s = m.snapshot();
  const bot = s.entities.find((e) => e.kind === 'bot' && e.id === s.camera.follow);
  const { yaw, pitch } = bot.curr;
  const aim = [-Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
  const aid = m.trajectoryAid();
  const dots = aid.positions.map((p) => m.screenOf(p[0], p[1], p[2]));
  const forward = m.cameraState().forwardTorque;
  return { aim, aimDotCamera: aim[0] * forward[0] + aim[1] * forward[1] + aim[2] * forward[2], botPosition: bot.curr.position, dotPositions: aid.positions, dots, pitch, yaw };
})()`;

/** Page code: release the trigger and step until the shell exists. Returns the number of frames stepped. */
const RELEASE = `(() => {
  const m = window.botzin.match;
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
  let n = 0;
  while (n < 80 && !m.snapshot().entities.some((e) => e.kind === 'projectile')) { m.advance(32); n += 1; }
  return n;
})()`;

/** Page code: after a frame, the live shell and the aid's dots on screen, and the shell's distance to the dots' polyline. */
const SHELL = `(async () => {
  const m = window.botzin.match;
  await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const s = m.snapshot();
  const shell = s.entities.find((e) => e.kind === 'projectile');
  if (shell === undefined) return null;
  const at = shell.curr.position;
  const p = m.screenOf(at[0], at[1], at[2]);
  const dots = m.trajectoryAid().positions.map((d) => m.screenOf(d[0], d[1], d[2]));
  let best = Infinity;
  for (let i = 0; i + 1 < dots.length; i += 1) {
    const a = dots[i], b = dots[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return { distance: best, dots: dots.length, shell: p, shellPosition: at, tick: s.tick };
})()`;

/**
 * T-156 placement: one shot with the aid up. After release, the live shell must lie on the aid's path as the drawn frame shows
 * it (the same projection for both), at three moments, and the aid must lead away from the muzzle the way the shell does.
 */
export const aidPlacementChecks = async (
  browser: Browser,
  url: string,
  requestedShotDir: string | undefined
) => {
  const shotDir = frameDirectory(requestedShotDir);
  const checks: DifficultyCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run([
    'open',
    `${url}?match&debug&clock=manual&difficulty=novice`
  ]);
  await waitFor(browser, READY, 'the placement match');
  await charge(browser);
  const before = (await browser.evaluate<{
    aim: number[];
    aimDotCamera: number;
    botPosition: number[];
    dotPositions: number[][];
    dots: { front: boolean; x: number; y: number }[];
    pitch: number;
    yaw: number;
  }>(BEFORE)) as {
    aim: number[];
    aimDotCamera: number;
    botPosition: number[];
    dotPositions: number[][];
    dots: { front: boolean; x: number; y: number }[];
    pitch: number;
    yaw: number;
  };

  await browser.run(['screenshot', `${shotDir}/aid-placement-aiming.png`]);
  const first = before.dotPositions[0] ?? [0, 0, 0];
  const last = before.dotPositions.at(-1) ?? [0, 0, 0];

  add(
    'placement: the camera looks the way the bot aims (behind it): aim . camera forward > 0.5',
    before.aimDotCamera > 0.5,
    JSON.stringify({
      aimDotCamera: before.aimDotCamera,
      pitch: before.pitch,
      yaw: before.yaw
    })
  );
  add(
    'placement: the first dot is ahead of the bot along its aim, and the path rises first (aim up) before it falls',
    (first[0] ?? 0) * 0 +
      ((first[0] ?? 0) - (before.botPosition[0] ?? 0)) * (before.aim[0] ?? 0) +
      ((first[1] ?? 0) - (before.botPosition[1] ?? 0)) * (before.aim[1] ?? 0) >
      0 &&
      (before.pitch <= 0 ||
        (before.dotPositions[1]?.[2] ?? 0) > (first[2] ?? 0) - 1),
    JSON.stringify({ aim: before.aim, bot: before.botPosition, first, last })
  );
  await browser.evaluate<number>(RELEASE);
  const distances: number[] = [];

  for (const step of [1, 3, 4]) {
    await browser.evaluate<string>(advance(step));
    const reading = await browser.evaluate<null | {
      distance: number;
      dots: number;
      shell: { front: boolean; x: number; y: number };
      tick: number;
    }>(SHELL);

    if (reading !== null && reading !== undefined) {
      distances.push(reading.distance);
      add(
        `placement: the live shell lies on the aid's drawn path (tick ${String(reading.tick)}), within 0.05 of the screen`,
        reading.shell.front && reading.distance < 0.05,
        JSON.stringify(reading)
      );
    }

    if (distances.length === 2) {
      await browser.run(['screenshot', `${shotDir}/aid-placement-flying.png`]);
    }
  }

  add(
    'placement: the shell was seen in flight',
    distances.length >= 2,
    JSON.stringify(distances)
  );

  return checks;
};
