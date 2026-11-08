// T-065 oracle, browser part: the bots' animation threads follow the simulation's image state across one scripted
// SingleCannon shot (dev server only, like `match.ts`). The expected clips come from the original's scripts, not from
// the renderer's table:
//   * the body threads are `shot<itemType>root` / `shot<itemType>look` for the mounted weapon, and do not change with
//     the state (`script:base/server/player.cs:1506-1513`); `SingleCannonImage` has `itemType = "rifle"`
//   * the weapon shape plays `stateSequence` on entering a state: Activate -> `Activate`, Fire -> `Fire`,
//     Reload -> `Reload`, NoAmmo -> `NoAmmo`; Ready, Power, StartFire and DryFire have none, so the clip stays
//     (`singlecannon.cs:258-295`, `shapeImage.cc:1591` of stock TGE 1.4)
// The image thread's clip on the weapon shape is asserted when the dev server serves the weapon shape (manifest
// `weapons: true`); the sequence the thread selected is asserted either way.
import type { Browser } from './browser.ts';

/** One check's verdict. */
export type AnimationCheck = {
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
/** `stateSequence` of the image states the simulation enters, from `singlecannon.cs` (lower case: `findSequence`). */
const STATE_SEQUENCE = {
  activate: 'activate',
  fire: 'fire',
  moving: 'deactivate',
  noAmmo: 'noammo',
  reload: 'reload'
} as const;
/** What `weapon.glb` plays: its durations over the state timeouts of `SingleCannonImage` (0.6 s, 0.2 s, 0.8 s). */
const TIME_SCALE = { activate: 1.6 / 0.6, fire: 1 / 3 / 0.2, reload: 1 / 0.8 };

type Seen = {
  armClip: null | string;
  bodySequence: null | number;
  id: number;
  imageClip: null | string;
  imageScale: number;
  imageSequence: null | string;
  imageState: null | string;
  rootClip: null | string;
  weapon: null | string;
  weaponLoaded: boolean;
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

/** All the animation checks. */
export const animationChecks = async (browser: Browser, url: string) => {
  const checks: AnimationCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run(['open', `${url}?match&debug&clock=manual&script=fire`]);
  await waitFor(browser, READY, 'the match to be ready');

  // One tick per step (32 ms), so no state shorter than a frame is missed; every change of any thread is logged.
  const log = await browser.evaluate<{
    phases: string[];
    seen: Seen[];
  }>(`(() => {
    const m = window.botzin.match;
    const seen = [];
    const phases = [];
    const last = new Map();
    for (let i = 0; i < 4000; i += 1) {
      m.advance(32);
      const phase = m.snapshot().hud.phase;
      if (phases.at(-1) !== phase) phases.push(phase);
      for (const c of m.clips()) {
        // The root thread's position moves every tick (T-149); a change of clip, state or sequence is what is logged.
        const key = JSON.stringify({ ...c, rootPosition: 0 });
        if (last.get(c.id) !== key) { last.set(c.id, key); seen.push(c); }
      }
      if (phase === 'ending') break;
    }
    return { phases, seen };
  })()`);
  const seen = log?.seen ?? [];
  const states = [...new Set(seen.map((entry) => entry.imageState))];

  // The state each bot walked through, per bot, in order.
  const byBot = Map.groupBy(seen, (entry) => entry.id);
  // Row 58: a bot is unarmed until its client's equip input (`equipSlot: 0`, sent by the script in `starting`), so
  // the rifle threads are asserted on the observations with a weapon mounted; the unarmed ones stay on `root` / `look`.
  // T-149: the root thread follows the sim's action thread, so only the entries on a root pose (sequence 0 or 10, or none)
  // are held to `root` / `shotrifleroot`; a hit, a fall or a landing plays its own clip (`impact`, `fall`, `land`).
  /** Whether the entry is on a root pose. */
  const onRootPose = (entry: Seen) =>
    entry.bodySequence === null ||
    entry.bodySequence === 0 ||
    entry.bodySequence === 10;
  const wrongBody = seen.filter(
    (entry) =>
      onRootPose(entry) &&
      entry.weapon !== null &&
      (entry.rootClip !== 'shotrifleroot' || entry.armClip !== 'shotriflelook')
  );
  const unarmedWrong = seen.filter(
    (entry) =>
      onRootPose(entry) &&
      entry.weapon === null &&
      (entry.rootClip !== 'root' || entry.armClip !== 'look')
  );

  add(
    'animation: the body threads are shotrifleroot / shotriflelook for the mounted rifle-type weapon in every image state',
    seen.length > 0 &&
      wrongBody.length === 0 &&
      unarmedWrong.length === 0 &&
      seen.some((entry) => entry.weapon !== null) &&
      byBot.size === 2,
    `${String(seen.length)} observations of ${String(byBot.size)} bots, wrong: ${JSON.stringify(wrongBody.slice(0, 2))}`
  );

  // T-149: a bot that takes a non-lethal hit plays `impact` (`Armor::onDamage`, `player.cs:1299`, sequence 26), and the
  // thread returns to a root pose when it ends; the root clip is the sim's body sequence by name at every observation.
  const impactAt = seen.findIndex((entry) => entry.rootClip === 'impact');
  const impacted = seen[impactAt];
  const afterImpact = seen
    .slice(impactAt + 1)
    .find((entry) => entry.id === impacted?.id && entry.rootClip !== 'impact');
  const clipNames = [
    'root',
    'look',
    'run',
    'back',
    'strafel',
    'strafer',
    'fall',
    'land',
    'jump',
    'standjump',
    'shotrifleroot'
  ];
  const mismatched = seen.filter(
    (entry) =>
      entry.bodySequence !== null &&
      entry.rootClip?.toLowerCase() !==
        (entry.bodySequence === 26 ? 'impact' : clipNames[entry.bodySequence])
  );

  add(
    'animation: the body thread plays the snapshot sequence by name, a non-lethal hit plays impact (sequence 26) and the thread returns to a root pose',
    seen.length > 0 &&
      mismatched.length === 0 &&
      impacted?.bodySequence === 26 &&
      afterImpact !== undefined &&
      onRootPose(afterImpact),
    JSON.stringify({
      afterImpact,
      impacted,
      mismatched: mismatched.slice(0, 2)
    })
  );

  // The sequence is sticky: a state with a stateSequence selects it, any other state keeps the previous one.
  const wrongSequence: Seen[] = [];

  for (const entries of byBot.values()) {
    let expected: null | string = null;

    for (const entry of entries) {
      const own =
        entry.imageState !== null &&
        Object.hasOwn(STATE_SEQUENCE, entry.imageState)
          ? STATE_SEQUENCE[entry.imageState as keyof typeof STATE_SEQUENCE]
          : undefined;

      expected = own ?? expected;

      if ((entry.imageSequence?.toLowerCase() ?? null) !== expected) {
        wrongSequence.push(entry);
      }
    }
  }

  add(
    'animation: the image thread selects the original stateSequence of each state across one scripted shot, and keeps it through states with none',
    wrongSequence.length === 0 &&
      ['activate', 'ready', 'power', 'startFire', 'fire', 'reload'].every(
        (state) => states.includes(state)
      ),
    `states seen ${JSON.stringify(states)}; phases ${JSON.stringify(log?.phases)}; wrong ${JSON.stringify(wrongSequence.slice(0, 2))}`
  );

  const firing = seen.find((entry) => entry.imageState === 'fire');
  const reloading = seen.find((entry) => entry.imageState === 'reload');
  const activating = seen.find((entry) => entry.imageState === 'activate');
  const loaded = seen.some((entry) => entry.weaponLoaded);

  add(
    'animation: the shot fired plays Fire then Reload on the weapon shape (the shooter shows both, the other bot neither)',
    firing?.imageSequence === 'Fire' &&
      reloading?.imageSequence === 'Reload' &&
      activating?.imageSequence === 'Activate' &&
      seen.filter((entry) => entry.imageState === 'fire').length === 1,
    JSON.stringify({ activating, firing, reloading })
  );

  if (loaded) {
    const wrongClip = seen.filter(
      (entry) =>
        entry.weaponLoaded &&
        entry.imageSequence !== null &&
        entry.imageClip?.toLowerCase() !== entry.imageSequence.toLowerCase()
    );
    const scaled = (['activate', 'fire', 'reload'] as const).every((state) => {
      const entry = seen.find((one) => one.imageState === state);

      return (
        entry !== undefined &&
        Math.abs(entry.imageScale - TIME_SCALE[state]) < 0.01
      );
    });

    add(
      'animation: the weapon shape plays the clip of each entered state (weapon.glb), scaled duration / timeout',
      wrongClip.length === 0 && scaled,
      `wrong ${JSON.stringify(wrongClip.slice(0, 2))}; scaled ${String(scaled)}`
    );
  } else {
    add(
      'animation: the weapon shape is not served by this dev server (manifest weapons: false), so only the selected sequences were asserted',
      true,
      'needs the /__dev/weapons/<name>/weapon.glb route in apps/game/astro.config.mjs (docs/mail/T-065.md)'
    );
  }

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
    'animation: console and page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};
