// T-028 oracle, browser part: the dev-only `?debug&pose=` seam holds one bot where the original's ghost bot was read
// (`work/t-028/original.json`, from `work/t-028/capture.py`), and the port prints the same numbers as the original read.
// Dev pass (`poseChecks`):
//
//   1. at 1024x768, with the T-096 camera seam at the original's camera, the camera, the bot's matrix, the root
//      sequence and thread position, the arm thread, the mounted weapon, its image state and image thread position equal
//      what the original printed, within the tolerances below (float32 in the original, double here)
//   2. the pose is upright: the head is above the feet (a blend sequence's axis map once turned it over)
//   3. a bad pose text is refused and changes nothing, and `pose(null)` releases the bot
//   4. the console and the page errors are empty
// Preview pass (`poseProductionChecks`): the production page has no pose seam and its bundle holds no trace of the
// seam module.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { waitFrames } from './frames.ts';

/** One check's verdict. */
export type PoseCheck = {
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
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
/** Must equal `DEV_POSE_MARKER` in `src/renderer/dev-pose.ts`; the production bundle must not contain it. */
const SEAM_MARKER = 'botzin-dev-pose-seam';

/**
 * What the original printed for the ghost of `Bot01Shape` holding `SingleCannon` (`work/t-028/original.json`; frame F2 of
 * `work/t-028/run/stops.json`, stops A3 and A4, the frame `work/t-028/run/stop-6.png` shows). Sources of each field:
 * the camera block of `GuiTSCtrl` at `this+0x1b0` (`bin:0x56d686`), the object's world matrix at `+0x9c`, its action
 * thread at `+0x8ac` (`bin:0x4a4e77` and the T-101 layout), the arm thread at `+0x8c0`, the mounted image slot at
 * `+0x32c` and its thread; positions of threads are the `TSThread` position at `+0xc`.
 */
const ORIGINAL = {
  armPosition: 0.5,
  botMatrix: [
    1, 0, 0, 14.345315933227539, 0, 1, 0, -323.8975830078125, 0, 0, 1,
    61.729862213134766, 0, 0, 0, 1
  ],
  cameraForward: [0, 1, 0],
  cameraPosition: [14.595293045043945, -328.4206237792969, 62.96073913574219],
  horizontalFovDegrees: 90,
  imagePosition: 1,
  imageScale: 2.6666665077209473,
  rootPosition: 0.5024010539054871,
  rootScale: 1
} as const;

/**
 * What the original printed for the same bot running (T-028 attempt 2, `work/t-028/original-move.json`; frame `move3` of
 * `work/t-028/run2/capture2.json`, the frame `work/t-028/run2/move-move3.png` shows): the action thread plays `run`
 * (sequence index 2 of the shape, read through the thread's own shape), the arm thread rests at 0.5 and the `look` thread
 * (`Player+0x8c4`, index 1) follows the pitch, the mounted image is in `Moving` playing `Deactivate`
 * (`bin:0x4a4180`, `script:base/server/weapons/singlecannon.cs:263-291`). The pitch is the float at `Player+0x7c4`.
 */
const MOVE = {
  armPosition: 0.5,
  botMatrix: [
    1, 0, 0, 12.333274841308594, 0, 1, 0, -331.259033203125, 0, 0, 1,
    57.123477935791016, 0, 0, 0, 1
  ],
  cameraForward: [0, 0.9553613662719727, -0.29543980956077576],
  cameraPosition: [12.36063289642334, -335.67041015625, 59.92096710205078],
  imagePosition: 1,
  imageScale: 1,
  lookPosition: 0.6074256896972656,
  pitch: 0.2999891, // `Player+0x7c4`, float32
  rootPosition: 0.26357126235961914,
  rootScale: 1
} as const;

/**
 * What the original printed for the same bot in the `Fire` image state (T-028 attempt 3,
 * `work/t-028/original-fire.json`; frame `fire1` of `work/t-028/run3/capture-a3b.json`, the frame
 * `work/t-028/run3/a3b-fire-fire1.png` shows): the first frame the game view drew after the control ghost entered `Fire`
 * (`bin:0x4d49f0`, state 4, name string `fire`), with the camera held on the bot by redefining
 * `GameConnection::focusOnObject` and `controlObject` (`work/t-028/run3/provenance.md`). The image thread plays sequence
 * index 1 of the weapon shape (`Fire`); the capture wrote its position 0.5 and its time scale 0 so it stood still. The pitch
 * is the float at `Player+0x7c4`, the look thread rests at 0.5 and the arm thread follows the pitch (action index 0).
 */
const FIRE = {
  armPosition: 0.37468719482421875,
  botMatrix: [
    1, 0, 0, -142.80886840820313, 0, 1, 0, -268.3691101074219, 0, 0, 1,
    76.96183776855469, 0, 0, 0, 1
  ],
  cameraForward: [0, 0.9393935203552246, 0.3428408205509186],
  cameraPosition: [-142.65899658203125, -272.59210205078125, 76.60470581054688],
  imagePosition: 0.5,
  imageScale: 0,
  lookPosition: 0.5,
  pitch: -0.34993937611579895, // `Player+0x7c4`, float32
  rootPosition: 0.08738807588815689,
  rootScale: 1
} as const;

/** The seam's texts: the original's camera, aimed along its forward axis, and the bot's pose. */
const CAMERA_TEXT = `${ORIGINAL.cameraPosition.join(',')};${ORIGINAL.cameraPosition
  .map((value, axis) => value + (ORIGINAL.cameraForward[axis] ?? 0))
  .join(',')};90h`;
/** The pose text for the bot with entity id `bot`. */
const poseText = (bot: number) =>
  `${String(bot)};${[3, 7, 11].map((index) => ORIGINAL.botMatrix[index]).join(',')};0;shotrifleroot;${String(ORIGINAL.rootPosition)};${String(ORIGINAL.imagePosition)}`;

type CameraState = {
  aspect: number;
  forwardTorque: number[];
  horizontalFovDegrees: number;
  positionTorque: number[];
};

type PoseState = {
  armClip: string;
  armPosition: number;
  headAboveFeet: null | number;
  held: boolean;
  id: number;
  imagePosition: number;
  imageScale: number;
  imageSequence: string;
  imageState: string;
  lookClip: string;
  lookPosition: number;
  matrixTorque: number[];
  rootClip: string;
  rootPosition: number;
  rootScale: number;
  weapon: string;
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

/** Whether two numeric lists agree within `tolerance`. */
const close = (a: readonly number[], b: readonly number[], tolerance: number) =>
  a.length === b.length &&
  a.every(
    (value, index) => Math.abs(value - (b[index] ?? Number.NaN)) <= tolerance
  );

/** All the dev-pass pose checks. */
export const poseChecks = async (browser: Browser, url: string) => {
  const checks: PoseCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1024', '768']);
  await browser.run(['open', `${url}?match&debug&clock=manual&script=fire`]);
  await waitFor(browser, READY, 'the match to be ready');

  // Row 58: a bot spawns unarmed and the script's `equipSlot: 0` mounts SingleCannon at the start of its turn. Step to
  // the first tick a bot holds it, let its shape load, then step on to the `ready` state the original was read in.
  const mounted = await browser.evaluate<null | number>(`(() => {
    const m = window.botzin.match;
    for (let i = 0; i < 3000; i += 1) {
      m.advance(32);
      const e = m.snapshot().entities.find((x) => x.kind !== 'projectile' && x.mountedWeapon === 'SingleCannon');
      if (e) return e.id;
    }
    return null;
  })()`);

  if (mounted !== null && mounted !== undefined) {
    await waitFor(
      browser,
      `window.botzin.match.clips().some((c) => c.id === ${String(mounted)} && c.weaponLoaded)`,
      'the weapon shape to load'
    );
  }

  const bot = await browser.evaluate<null | number>(`(() => {
    const m = window.botzin.match;
    for (let i = 0; i < 3000; i += 1) {
      const e = m.snapshot().entities.find((x) => x.kind !== 'projectile' && x.mountedWeapon === 'SingleCannon' && x.imageState === 'ready');
      if (e) return e.id;
      m.advance(32);
    }
    return null;
  })()`);

  if (bot === null || bot === undefined) {
    add(
      'pose: a bot holds SingleCannon in ready',
      false,
      'none within 3000 ticks'
    );

    return checks;
  }

  // The weapon shape arrives after the bot: wait until its image thread has started.
  await waitFor(
    browser,
    `window.botzin.match.clips().some((c) => c.id === ${String(bot)} && c.weaponLoaded)`,
    'the weapon shape to load'
  );

  const placedCamera = await browser.evaluate<null | string>(
    `window.botzin.match.camera(${JSON.stringify(CAMERA_TEXT)})`
  );
  const placedPose = await browser.evaluate<null | string>(
    `window.botzin.match.pose(${JSON.stringify(poseText(bot))})`
  );

  await waitFrames(browser, 4);

  const camera = await browser.evaluate<CameraState>(
    'window.botzin.match.cameraState()'
  );
  const pose =
    (await browser.evaluate<null | PoseState>(
      'window.botzin.match.poseState()'
    )) ?? null;

  add(
    'pose: the seams took the original read',
    placedCamera === null && placedPose === null && pose !== null,
    JSON.stringify({ placedCamera, placedPose })
  );

  if (pose === null) {
    return checks;
  }

  add(
    'pose: camera position, forward and horizontal FOV equal the original read',
    camera !== undefined &&
      close(camera.positionTorque, ORIGINAL.cameraPosition, 1e-4) &&
      close(camera.forwardTorque, ORIGINAL.cameraForward, 1e-6) &&
      Math.abs(camera.horizontalFovDegrees - ORIGINAL.horizontalFovDegrees) <
        1e-4 &&
      Math.abs(camera.aspect - 1024 / 768) < 1e-9,
    JSON.stringify(camera)
  );
  add(
    'pose: the bot world matrix equals the original read',
    close(pose.matrixTorque, ORIGINAL.botMatrix, 1e-4),
    JSON.stringify(pose.matrixTorque)
  );
  add(
    'pose: root sequence shotrifleroot, its position and time scale, and the arm thread equal the original read',
    pose.rootClip === 'shotrifleroot' &&
      Math.abs(pose.rootPosition - ORIGINAL.rootPosition) < 1e-6 &&
      Math.abs(pose.rootScale - ORIGINAL.rootScale) < 1e-6 &&
      pose.armClip === 'shotriflelook' &&
      Math.abs(pose.armPosition - ORIGINAL.armPosition) < 1e-6,
    JSON.stringify({
      arm: [pose.armClip, pose.armPosition],
      root: [pose.rootClip, pose.rootPosition, pose.rootScale]
    })
  );
  add(
    'pose: the mounted SingleCannon is in ready with its Activate thread held at the end, scaled 1.6 s over 0.6 s, as read',
    pose.weapon === 'SingleCannon' &&
      pose.imageState === 'ready' &&
      pose.imageSequence === 'Activate' &&
      Math.abs(pose.imagePosition - ORIGINAL.imagePosition) < 1e-6 &&
      Math.abs(pose.imageScale - ORIGINAL.imageScale) < 1e-6,
    JSON.stringify({
      position: pose.imagePosition,
      scale: pose.imageScale,
      sequence: pose.imageSequence,
      state: pose.imageState
    })
  );
  add(
    'pose: the animated head is above the feet (upright, not turned over by a blend sequence)',
    pose.headAboveFeet !== null && pose.headAboveFeet > 0.5,
    `head above feet ${String(pose.headAboveFeet)}`
  );

  // The same bot running (pose 3 of the oracle): the camera, the pose and the pitch read from the original.
  const moveCamera = `${MOVE.cameraPosition.join(',')};${MOVE.cameraPosition
    .map((value, axis) => value + (MOVE.cameraForward[axis] ?? 0))
    .join(',')};90h`;
  const movePose = `${String(bot)};${[3, 7, 11].map((index) => MOVE.botMatrix[index]).join(',')};0;run;${String(MOVE.rootPosition)};${String(MOVE.imagePosition)};${String(MOVE.pitch)};moving;Deactivate`;
  const placedMove = await browser.evaluate<null | string>(
    `[window.botzin.match.camera(${JSON.stringify(moveCamera)}), window.botzin.match.pose(${JSON.stringify(movePose)})].join('')`
  );

  await waitFrames(browser, 4);

  const moving = await browser.evaluate<null | PoseState>(
    'window.botzin.match.poseState()'
  );
  const movingCamera = await browser.evaluate<CameraState>(
    'window.botzin.match.cameraState()'
  );

  const moved = moving ?? undefined;

  add(
    'pose: running, the camera, bot matrix, run thread, arm at rest, look thread following the pitch and the Moving image equal the original read',
    placedMove === '' &&
      moved !== undefined &&
      movingCamera !== undefined &&
      close(movingCamera.positionTorque, MOVE.cameraPosition, 1e-4) &&
      close(movingCamera.forwardTorque, MOVE.cameraForward, 1e-6) &&
      close(moved.matrixTorque, MOVE.botMatrix, 1e-4) &&
      moved.rootClip === 'run' &&
      Math.abs(moved.rootPosition - MOVE.rootPosition) < 1e-6 &&
      Math.abs(moved.rootScale - MOVE.rootScale) < 1e-6 &&
      moved.armClip === 'shotriflelook' &&
      Math.abs(moved.armPosition - MOVE.armPosition) < 1e-6 &&
      moved.lookClip === 'look' &&
      Math.abs(moved.lookPosition - MOVE.lookPosition) < 1e-6 &&
      moved.imageState === 'moving' &&
      moved.imageSequence.toLowerCase() === 'deactivate' &&
      Math.abs(moved.imagePosition - MOVE.imagePosition) < 1e-6 &&
      Math.abs(moved.imageScale - MOVE.imageScale) < 1e-6,
    JSON.stringify({
      look: [moving?.lookClip, moving?.lookPosition],
      placedMove,
      root: [moving?.rootClip, moving?.rootPosition],
      state: moving?.imageState
    })
  );

  // The same bot in Fire (pose 2 of the oracle): the camera, the pose and the pitch read from the original.
  const fireCamera = `${FIRE.cameraPosition.join(',')};${FIRE.cameraPosition
    .map((value, axis) => value + (FIRE.cameraForward[axis] ?? 0))
    .join(',')};90h`;
  const firePose = `${String(bot)};${[3, 7, 11].map((index) => FIRE.botMatrix[index]).join(',')};0;shotrifleroot;${String(FIRE.rootPosition)};${String(FIRE.imagePosition)};${String(FIRE.pitch)};fire;Fire;${String(FIRE.imageScale)}`;
  const placedFire = await browser.evaluate<null | string>(
    `[window.botzin.match.camera(${JSON.stringify(fireCamera)}), window.botzin.match.pose(${JSON.stringify(firePose)})].join('')`
  );

  await waitFrames(browser, 4);

  const firing = await browser.evaluate<null | PoseState>(
    'window.botzin.match.poseState()'
  );
  const firingCamera = await browser.evaluate<CameraState>(
    'window.botzin.match.cameraState()'
  );
  const fired = firing ?? undefined;

  add(
    'pose: firing, the camera, bot matrix, root thread, arm following the pitch, look at rest and the Fire image thread equal the original read',
    placedFire === '' &&
      fired !== undefined &&
      firingCamera !== undefined &&
      close(firingCamera.positionTorque, FIRE.cameraPosition, 1e-4) &&
      close(firingCamera.forwardTorque, FIRE.cameraForward, 1e-6) &&
      close(fired.matrixTorque, FIRE.botMatrix, 1e-4) &&
      fired.rootClip === 'shotrifleroot' &&
      Math.abs(fired.rootPosition - FIRE.rootPosition) < 1e-6 &&
      Math.abs(fired.rootScale - FIRE.rootScale) < 1e-6 &&
      fired.armClip === 'shotriflelook' &&
      Math.abs(fired.armPosition - FIRE.armPosition) < 1e-6 &&
      fired.lookClip === 'look' &&
      Math.abs(fired.lookPosition - FIRE.lookPosition) < 1e-6 &&
      fired.imageState === 'fire' &&
      fired.imageSequence.toLowerCase() === 'fire' &&
      Math.abs(fired.imagePosition - FIRE.imagePosition) < 1e-6 &&
      Math.abs(fired.imageScale - FIRE.imageScale) < 1e-6,
    JSON.stringify({
      arm: [firing?.armClip, firing?.armPosition],
      image: [
        firing?.imageState,
        firing?.imageSequence,
        firing?.imagePosition,
        firing?.imageScale
      ],
      placedFire,
      root: [firing?.rootClip, firing?.rootPosition]
    })
  );

  const refused = await browser.evaluate<string>(
    "window.botzin.match.pose('1;1,2;0;root;0;0')"
  );
  const unchanged = await browser.evaluate<PoseState>(
    'window.botzin.match.poseState()'
  );
  const released = await browser.evaluate<null | string>(
    'window.botzin.match.pose(null)'
  );

  await Bun.sleep(300);

  const free = await browser.evaluate<PoseState>(
    `window.botzin.match.poseState(${String(bot)})`
  );

  add(
    'pose: a bad text is refused and changes nothing; null releases the bot',
    typeof refused === 'string' &&
      unchanged?.held === true &&
      released === null &&
      free?.held === false,
    JSON.stringify({ free: free?.held, refused, released })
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
    'pose: console and page errors are empty',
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
export const poseProductionChecks = async (browser: Browser, url: string) => {
  await browser.run([
    'open',
    `${url}?match&debug&clock=manual&pose=${encodeURIComponent('1;1,2,3;0;root;0;0')}`
  ]);
  // T-392 (owner Q17 of T-370): the match is in every build; a production host serves no dev assets, so the page
  // settles on the match's boot stop ("error" with its reason) rather than "ready".
  await waitFor(
    browser,
    "['ready', 'error'].includes(document.querySelector('[data-testid=hud-status]')?.textContent ?? '')",
    'the page to settle'
  );
  const seam = await browser.evaluate<{ match: boolean; pose: boolean }>(
    `({ match: window.botzin?.match !== undefined, pose: window.botzin?.match?.pose !== undefined })`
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
      name: 'pose: production build ignores ?debug&pose= (no seam on the page, no seam module in the bundle)',
      ok:
        seam?.match === false &&
        !seam.pose &&
        built.length > 0 &&
        leaking.length === 0
    }
  ] satisfies PoseCheck[];
};
