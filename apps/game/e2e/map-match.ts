// T-223 child oracle item 2, browser part (T-232 `Islands`): `?map=<stem>&bots=2` starts a match of 2 clients x 2 bots that
// plays to a verdict. Everything is read from the page's own simulation and the content pack, with no per-map value:
//
//   1. the match loads and says `ready` (the map's terrain, statics, water, sky and lightmap all fetched)
//   2. 4 bots, 2 per client, all alive, inside the mission area and above the map's water surface
//   3. the first turn starts (the clock runs, a client holds the turn)
//   4. the second client's bots are killed through the debug seam (`Armor::Damage`, `GameConnection::onDeath` scores a
//      self kill, `script:base/server/game.cs:979`); the score gap passes the limit, `checkGameState` ends the match
//      (`game.cs:1258-1266`): the HUD names the winner (team 1) and the phase is `over`
//   5. the console and the page errors are empty
// Dev server only (the match loads the original terrain from `work/`, INV-ORIGINALS-002). The match runs on the manual clock.
import type { Browser } from './browser.ts';

/** One check's verdict. */
export type MapMatchCheck = {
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
/** Frames to wait for a turn or the verdict (about 40 s of simulated time). */
const MAX_STEPS = 400;

/** What the page reports of the start. */
type Start = {
  readonly area: readonly number[];
  readonly bots: readonly {
    readonly client: null | number;
    readonly id: number;
    readonly life: string;
    readonly position: readonly number[];
  }[];
  readonly surface: number;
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

/** The checks of one map's match, from a mission stem such as `Islands`. */
export const mapMatchChecks =
  (map: string) => async (browser: Browser, url: string) => {
    const checks: MapMatchCheck[] = [];
    /** Records one check. */
    const add = (name: string, ok: boolean, detail: string) => {
      checks.push({ detail, name, ok });
    };

    await browser.run(['set', 'viewport', '1280', '720']);
    await browser.run([
      'open',
      `${url}?match&debug&clock=manual&bots=2&map=${map}`
    ]);
    await waitFor(browser, READY, `the match on ${map}`);
    add(`?map=${map} loads and the match is ready`, true, 'hud-status ready');

    const start = await browser.evaluate<Start>(`(async () => {
      const content = await (await fetch('/__dev/content.json')).json();
      const mapDef = content.maps[${JSON.stringify(map)}];
      const water = mapDef.water[0];
      return {
        area: mapDef.missionArea.area,
        bots: window.botzin.sim.bots(),
        surface: water.position[2] + water.scale[2]
      };
    })()`);
    const bots = start?.bots ?? [];
    const [areaX = 0, areaY = 0, width = 0, height = 0] = start?.area ?? [];
    const perClient = new Map<null | number, number>();

    for (const bot of bots) {
      perClient.set(bot.client, (perClient.get(bot.client) ?? 0) + 1);
    }
    add(
      '2 clients x 2 bots, all alive',
      bots.length === 4 &&
        perClient.size === 2 &&
        [...perClient.values()].every((count) => count === 2) &&
        bots.every((bot) => bot.life === 'alive'),
      JSON.stringify(bots)
    );
    add(
      'every bot is inside the mission area and above the water surface',
      bots.every((bot) => {
        const [x = NaN, y = NaN, z = NaN] = bot.position;

        return (
          x >= areaX &&
          x <= areaX + width &&
          y >= areaY &&
          y <= areaY + height &&
          z > (start?.surface ?? Infinity)
        );
      }),
      JSON.stringify({ area: start?.area, surface: start?.surface })
    );

    const turn = await browser.evaluate<{ clock: null | number; turn: number }>(
      `(() => {
        const m = window.botzin.match;
        for (let i = 0; i < ${String(MAX_STEPS)} && m.snapshot().hud.phase !== 'active'; i += 1) m.advance(${String(STEP_MS)});
        const hud = m.snapshot().hud;
        return { clock: hud.clockRemainingMs, phase: hud.phase, turn: hud.turnNum };
      })()`
    );

    add(
      'the first turn starts and its clock runs',
      (turn?.turn ?? 0) >= 1 && (turn?.clock ?? 0) > 0,
      JSON.stringify(turn)
    );

    const verdict = await browser.evaluate<{
      killed: number;
      phase: string;
      winner: null | number;
    }>(`(() => {
      const m = window.botzin.match;
      const sim = window.botzin.sim;
      const victims = sim.bots().filter((bot) => bot.client === 1);
      for (const bot of victims) sim.kill(bot.id);
      for (let i = 0; i < ${String(MAX_STEPS)} && m.snapshot().hud.winnerTeam === null; i += 1) m.advance(${String(STEP_MS)});
      const hud = m.snapshot().hud;
      return { killed: victims.length, phase: hud.phase, winner: hud.winnerTeam };
    })()`);

    add(
      "killing the second client's bots ends the match with team 1 the winner",
      verdict?.killed === 2 && verdict.winner === 1 && verdict.phase === 'over',
      JSON.stringify(verdict)
    );

    const consoleJson = JSON.parse(
      await browser.run(['console', '--json'])
    ) as { data?: { messages?: unknown[] } };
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
      JSON.stringify({ errors, messages }).slice(0, 400)
    );

    return checks;
  };
