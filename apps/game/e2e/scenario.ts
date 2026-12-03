// T-164 oracle, browser part: a match scenario (`?scenario=`, inline JSON or a named file under `apps/game/scenarios/`) overrides
// the match's start in the Rust sim, and the snapshot reads it back. Dev server only (the match loads the original terrain from
// `work/`, spec: docs/specs/release/versions.md#static-release-staging). The match runs on the manual clock.
//
//   1. inline JSON: "two bots facing each other 40 m apart, no wind, round 3": the bots stand exactly 40 m apart (x), their
//      yaws are -pi/2 and +pi/2 (forward is (-sin yaw, cos yaw)), the wind is 0, and the first turn is round 3
//   2. the named file `facing-40m` gives the same positions, facing, wind and round
//   3. no `?scenario=` is the ported start: the bots are not where the scenario puts them
//   4. a refused scenario (round 0) starts no match and says why
//   5. the console command `window.botzin.scenario.apply(...)` restarts into the scenario; a bad one returns its message and
//      restarts nothing
//   6. the console and the page errors are empty
import type { Browser } from './browser.ts';

/** One check's verdict. */
export type ScenarioCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
/** Simulated milliseconds per stepped frame. */
const STEP_MS = 96;
/** Frames to wait for the first turn to start. */
const MAX_STEPS = 400;
/** The scenario of the oracle's example, as inline JSON (the same as `apps/game/scenarios/facing-40m.json`). */
const FACING = {
  bots: [
    { client: 0, position: [-20, -300], yaw: -1.5707964 },
    { client: 1, lookAtClient: 0, position: [20, -300] }
  ],
  round: 3,
  turnClient: 0,
  wind: { direction: [1, 0], speed: 0 }
};

type Reading = {
  readonly bots: readonly {
    readonly name: string;
    readonly pitch: number;
    readonly position: readonly number[];
    readonly yaw: number;
  }[];
  readonly phase: string;
  readonly round: number;
  readonly turnNum: number;
  readonly windSpeed: number;
};

/** Polls a page expression until it is truthy. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression).catch(() => false)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Page code: reads the bots at the start (before they move), steps to the first turn, then reads its round and the wind. */
const READ = `(() => {
  const m = window.botzin.match;
  const bots = m.snapshot().entities.filter((entity) => entity.kind === 'bot').map((entity) => ({
    name: entity.name, pitch: entity.curr.pitch, position: [...entity.curr.position], yaw: entity.curr.yaw
  })).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (let i = 0; i < ${String(MAX_STEPS)} && m.snapshot().hud.turnNum < 1; i += 1) m.advance(${String(STEP_MS)});
  const snapshot = m.snapshot();
  return { bots, phase: snapshot.hud.phase, round: snapshot.hud.roundNum, turnNum: snapshot.hud.turnNum, windSpeed: snapshot.hud.windSpeed };
})()`;

/** Opens `query` on the dev server and reads the first turn. */
const open = async (browser: Browser, url: string, query: string) => {
  await browser.run(['open', `${url}?match&debug&clock=manual${query}`]);
  await waitFor(browser, READY, `the match of ${query}`);

  return browser.evaluate<Reading>(READ);
};

/** True when the reading is the example: 40 m apart in x, facing each other, no wind, round 3. */
const isFacing = (reading: Reading | undefined) => {
  const [first, second] = reading?.bots ?? [];

  return (
    first !== undefined &&
    second !== undefined &&
    reading?.round === 3 &&
    reading.windSpeed === 0 &&
    Math.abs((second.position[0] ?? 0) - (first.position[0] ?? 0) - 40) <
      1e-4 &&
    first.position[1] === -300 &&
    second.position[1] === -300 &&
    Math.abs(first.yaw + Math.PI / 2) < 1e-5 &&
    Math.abs(second.yaw - Math.PI / 2) < 1e-5
  );
};

/** All the scenario checks. */
export const scenarioChecks = async (browser: Browser, url: string) => {
  const checks: ScenarioCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1280', '720']);

  const inline = await open(
    browser,
    url,
    `&scenario=${encodeURIComponent(JSON.stringify(FACING))}`
  );

  add(
    'inline JSON: two bots 40 m apart facing each other, no wind, round 3',
    isFacing(inline),
    JSON.stringify(inline)
  );

  const named = await open(browser, url, '&scenario=facing-40m');

  add(
    'the named file facing-40m gives the same start',
    isFacing(named) &&
      JSON.stringify(named?.bots) === JSON.stringify(inline?.bots),
    JSON.stringify(named)
  );

  const plain = await open(browser, url, '');

  add(
    'no scenario is the ported start (spawn rule, not the scenario)',
    !isFacing(plain) && plain?.round === 1,
    JSON.stringify(plain)
  );

  await browser.run([
    'open',
    `${url}?match&debug&clock=manual&scenario=${encodeURIComponent('{"round":0}')}`
  ]);
  await Bun.sleep(3000);
  const refused = await browser.evaluate<string>(
    "document.querySelector('[data-testid=hud-status]')?.textContent ?? ''"
  );
  const refusedDetail = await browser.evaluate<string>(
    'document.body.innerText'
  );

  add(
    'a refused scenario starts no match and says why',
    refused !== 'ready' && (refusedDetail ?? '').includes('document.round'),
    JSON.stringify({ refused, text: (refusedDetail ?? '').slice(0, 160) })
  );

  await open(browser, url, '');
  const bad = await browser.evaluate<string>(
    'window.botzin.scenario.apply({ round: 0 })'
  );
  const stillPlain = await browser.evaluate<boolean>(READY);
  const target = await browser.evaluate<string>(
    `window.botzin.scenario.apply(${JSON.stringify(FACING)})`
  );

  await waitFor(
    browser,
    `location.search.includes('scenario=') && ${READY}`,
    'the restart into the scenario'
  );
  const commanded = await browser.evaluate<Reading>(READ);

  add(
    'the console command refuses a bad scenario (no restart) and restarts into a good one',
    (bad ?? '').includes('document.round') &&
      stillPlain === true &&
      (target ?? '').includes('scenario=') &&
      isFacing(commanded),
    JSON.stringify({ bad, commanded })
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
  const errors = errorsJson.data?.errors ?? [];

  add(
    'the console and the page errors are empty',
    messages.length === 0 && errors.length === 0,
    JSON.stringify({ errors, messages })
  );

  return checks;
};
