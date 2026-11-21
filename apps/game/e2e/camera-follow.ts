// T-151 oracle item 5, browser part: mouse movement turns the controlled bot and the chase camera follows it. The page
// gets `mousemove` events with `movementX` and `movementY` (what pointer lock delivers), the match advances a few ticks,
// and the checks read the camera's world heading and the bot's heading from the seam.
//
//   1. 100 px to the right: the camera's world heading turns right by `100 * 0.005` rad (`getMouseAdjustAmount`,
//      `default.bind.cs:161-167`) and the bot's heading turns the same way, by the same amount
//   2. the camera stays behind the bot, within the third-person distance
//   3. 40 px up: the camera looks up (the forward vector's `z` rises) and the bot's aim rises
//   4. free look (`z` held): the camera turns and the bot's heading does not
//   5. the console and the page errors are empty
import type { Browser } from './browser.ts';

import { waitFrames } from './frames.ts';

/** One check's verdict. */
export type FollowCheck = {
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
/** One tick of the match in milliseconds (`ruleset.tickMs`). */
const TICK_MS = 32;
/** The mouse amount of 100 px in third person at the default FOV: `100 * 1 * 0.005`. */
const MOUSE_YAW = 0.5;

type Snapshot = {
  camera: { follow: null | number };
  entities: {
    curr: { pitch: number; position: number[]; yaw: number };
    id: number;
  }[];
};
type State = {
  forwardTorque: number[];
  positionTorque: number[];
  rig: { headYaw: number };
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

/** The camera and the followed bot, as the seam reports them after the match has run `ticks` more ticks. */
const sample = async (browser: Browser, ticks: number) => {
  await browser.evaluate(
    `window.botzin.match.advance(${String(TICK_MS * ticks)})`
  );
  await waitFrames(browser, 2);
  const state = await browser.evaluate<State>(
    'window.botzin.match.cameraState()'
  );
  const snapshot = await browser.evaluate<Snapshot>(
    'window.botzin.match.snapshot()'
  );
  const bot = snapshot?.entities.find(
    (entity) => entity.id === snapshot.camera.follow
  );

  if (state === undefined || bot === undefined) {
    throw new Error('the camera follows no entity');
  }

  return {
    // The simulation's heading is counter-clockwise; clockwise is its negative.
    botHeading: -bot.curr.yaw,
    botPitch: bot.curr.pitch,
    // Clockwise from north, the way a player reads a turn to the right.
    cameraHeading: Math.atan2(
      state.forwardTorque[0] ?? 0,
      state.forwardTorque[1] ?? 1
    ),
    cameraPitch: state.forwardTorque[2] ?? 0,
    distance: Math.hypot(
      (state.positionTorque[0] ?? 0) - (bot.curr.position[0] ?? 0),
      (state.positionTorque[1] ?? 0) - (bot.curr.position[1] ?? 0)
    ),
    headYaw: state.rig.headYaw
  };
};

/** Moves the mouse by a relative amount, as a locked pointer reports it. */
const move = (browser: Browser, dx: number, dy: number) =>
  browser.evaluate(
    `window.dispatchEvent(new MouseEvent('mousemove', { movementX: ${String(dx)}, movementY: ${String(dy)} }))`
  );

/** Presses or releases a key. */
const key = (browser: Browser, code: string, down: boolean) =>
  browser.evaluate(
    `window.dispatchEvent(new KeyboardEvent('${down ? 'keydown' : 'keyup'}', { code: '${code}' }))`
  );

/** Wraps an angle into -pi..pi. */
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** All the camera-follow checks. */
export const cameraFollowChecks = async (browser: Browser, url: string) => {
  const checks: FollowCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1024', '768']);
  await browser.run(['open', `${url}?match&debug&clock=manual`]);
  await waitFor(browser, READY, 'the match to be ready');
  await waitFrames(browser, 2);
  const start = await sample(browser, 3);

  await move(browser, 100, 0);
  const right = await sample(browser, 3);
  const cameraTurn = wrap(right.cameraHeading - start.cameraHeading);
  const botTurn = wrap(right.botHeading - start.botHeading);

  add(
    'follow: 100 px right turns the camera and the bot right by 0.5 rad, together',
    Math.abs(cameraTurn - MOUSE_YAW) < 0.01 &&
      Math.abs(botTurn - MOUSE_YAW) < 0.01,
    JSON.stringify({ botTurn, cameraTurn })
  );
  add(
    'follow: the camera stays behind the bot within the third-person distance (cameraMaxDist 5)',
    right.distance > 1 && right.distance < 5.01,
    `distance ${String(right.distance)}`
  );

  await move(browser, 0, -40);
  const up = await sample(browser, 3);

  add(
    'follow: 40 px up raises the camera aim and the bot aim',
    up.cameraPitch > right.cameraPitch + 0.05 &&
      up.botPitch > right.botPitch + 0.05,
    JSON.stringify({ after: up.botPitch, before: right.botPitch })
  );

  await key(browser, 'KeyZ', true);
  await move(browser, 100, 0);
  const free = await sample(browser, 3);

  await key(browser, 'KeyZ', false);
  add(
    'follow: free look (z) turns the camera and leaves the bot heading',
    Math.abs(wrap(free.botHeading - up.botHeading)) < 1e-6 &&
      Math.abs(wrap(free.cameraHeading - up.cameraHeading)) > 0.1,
    JSON.stringify({
      botTurn: wrap(free.botHeading - up.botHeading),
      head: free.headYaw
    })
  );

  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
  );
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };

  add(
    'follow: the console and the page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};

/** Exercises the keyboard profile through the live two-bot match and its modal HUD. */
export const matchKeyboardChecks = async (
  browser: Browser,
  url: string
): Promise<FollowCheck[]> => {
  await browser.run(['open', url + '?match&debug&clock=manual&bots=2']);
  await waitFor(browser, READY, 'the match with two owned robots');
  /** Reads the target and elevation from the displayed simulation tick. */
  const observe = async () => {
    await sample(browser, 2);
    return browser.evaluate<{ bot: number; height: number }>(
      '({bot: window.botzin.match.snapshot().camera.follow, height: window.botzin.match.cameraState().positionTorque[2]})'
    );
  };
  // The pre-turn spawn camera stays on its original target even when the player switches selection.
  await browser.evaluate(
    "for (let i = 0; i < 500 && window.botzin.match.snapshot().hud.phase !== 'active'; i++) window.botzin.match.advance(32)"
  );
  await waitFor(
    browser,
    "window.botzin.match.snapshot().hud.phase === 'active'",
    'the acting player to receive control'
  );
  const first = await observe();
  await browser.run(['press', 'Tab']);
  const second = await observe();
  await browser.run(['press', 'F1']);
  const opened = await browser.evaluate<boolean>(
    "document.querySelector('dialog[open]') !== null"
  );
  await browser.run(['press', 'Tab']);
  const inDialog = await observe();
  await browser.run(['press', 'Escape']);
  await browser.run(['keydown', 'q']);
  for (let tick = 0; tick < 18; tick += 1)
    await browser.evaluate('window.botzin.match.advance(32)');
  const raised = await observe();
  await browser.run(['keyup', 'q']);
  for (let tick = 0; tick < 18; tick += 1)
    await browser.evaluate('window.botzin.match.advance(32)');
  const lowered = await observe();
  // Read the downloaded PNG inside the fresh browser session without writing to the user's Downloads.
  await browser.evaluate(`{
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = async function () {
      if (!this.download.endsWith('.png')) return click.call(this);
      HTMLAnchorElement.prototype.click = click;
      const bytes = await (await fetch(this.href)).arrayBuffer();
      const decoder = new ImageDecoder({data: bytes, type: 'image/png'});
      const {image} = await decoder.decode();
      const format = {format: 'RGBA'};
      const pixels = new Uint8Array(image.allocationSize(format));
      await image.copyTo(pixels, format);
      const colors = new Uint32Array(pixels.buffer);
      const visible = colors.some((pixel) => pixel !== colors[0]);
      image.close();
      decoder.close();
      document.body.dataset.keyboardScreenshot = visible ? this.download : 'blank';

    };
  }`);
  const modifier = (await browser.evaluate<boolean>(
    '/Mac/u.test(navigator.platform)'
  ))
    ? 'Meta'
    : 'Control';
  await browser.run(['press', modifier + '+s']);
  await waitFor(
    browser,
    'document.body.dataset.keyboardScreenshot',
    'the screenshot download'
  );
  const screenshot = await browser.evaluate<string>(
    'document.body.dataset.keyboardScreenshot'
  );
  await browser.run(['press', 'F3']);
  await browser.evaluate(
    'for (let i = 0; i < 12; i++) window.botzin.match.advance(32)'
  );
  await browser.run(['press', 'F4']);
  await waitFor(
    browser,
    '/demo[0-9]{3}/u.test(document.body.innerText)',
    'the recording save message'
  );
  const library = await browser.evaluate<string>(
    "new URL('recordings/', location.href).href"
  );
  if (!library) throw new Error('the recordings route could not be resolved');
  await browser.run(['open', library]);
  await waitFor(
    browser,
    "document.querySelector('#recordings a')",
    'the saved recording in the library'
  );
  const recorded = await browser.evaluate<string>(
    "document.querySelector('#recordings a')?.textContent"
  );
  const replay = await browser.evaluate<string>(
    "document.querySelector('#recordings a')?.href"
  );
  if (!replay) throw new Error('the recording has no playback link');
  await browser.run(['open', replay + '&debug&clock=manual']);
  await waitFor(browser, READY, 'the saved demo to load');
  const replayBot = await browser.evaluate<number>(
    'window.botzin.match.snapshot().camera.follow'
  );
  await browser.run(['press', 'Escape']);
  await waitFor(
    browser,
    "!new URLSearchParams(location.search).has('demo')",
    'Escape to leave playback'
  );
  return [
    {
      detail: String(screenshot),
      name: 'Mod+S saves the rendered match as a numbered PNG',
      ok: /^screenshot_[0-9]{3}-00001\.png$/u.test(screenshot ?? '')
    },
    {
      detail: JSON.stringify({ recorded, replayBot }),

      name: 'F3 and F4 save a playable recording to the library',
      ok: /^demo[0-9]{3}$/u.test(recorded ?? '') && replayBot === lowered?.bot
    },
    {
      detail: JSON.stringify({ first, second }),
      name: 'Tab changes the owned robot',
      ok:
        first?.bot !== undefined &&
        second?.bot !== undefined &&
        first.bot !== second.bot
    },
    {
      detail: JSON.stringify({ inDialog, opened }),
      name: 'the F1 sheet keeps Tab out of the simulation',
      ok: !!opened && second?.bot === inDialog?.bot
    },
    {
      detail: JSON.stringify({ lowered, raised, second }),
      name: 'holding and releasing Q raises and restores the camera',
      ok:
        raised !== undefined &&
        lowered !== undefined &&
        second !== undefined &&
        raised.height > second.height + 140 &&
        Math.abs(lowered.height - second.height) < 2
    }
  ];
};
