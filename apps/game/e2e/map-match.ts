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
// Dev server only (the match loads the original terrain from `work/`, spec: docs/specs/release/versions.md#static-release-staging). The match runs on the manual clock.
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
  readonly contents: readonly {
    actual: unknown;
    expected: unknown;
    kind: string;
  }[];
  readonly spawnsBelow: boolean;
  readonly surface: null | number;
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
  (map: string, urlMap = map) =>
  async (browser: Browser, url: string) => {
    const checks: MapMatchCheck[] = [];
    /** Records one check. */
    const add = (name: string, ok: boolean, detail: string) => {
      checks.push({ detail, name, ok });
    };

    await browser.run(['set', 'viewport', '1280', '720']);
    await browser.run([
      'open',
      `${url}?match&type=sandbox&debug&clock=manual&bots=2&map=${urlMap}`
    ]);
    await waitFor(browser, READY, `the match on ${map}`);
    add(
      `?map=${urlMap} loads and the match is ready`,
      true,
      'hud-status ready'
    );

    const start = await browser.evaluate<Start>(`(async () => {
      const content = await (await fetch('/__dev/content.json')).json();
      const mapDef = content.maps[${JSON.stringify(map)}];
      const { datablocks, objects } = content.environments[${JSON.stringify(map)}];
      const water = mapDef.water[0];
      const match = window.botzin.match;
      const sceneObjects = match.sceneObjects().items;
      const geometry = match.mapGeometry();
      const byClass = (name) => objects.filter((object) => object.class === name);
      const expectedShapes = byClass('StaticShape').map((object) =>
        datablocks.find((block) =>
          block.class === 'StaticShapeData' && block.name === object.fields.dataBlock
        )?.fields.shapeFile?.replace(/^~[/]data[/]shapes[/]/u, '')
      ).sort();
      // A map may have no WaterBlock: nothing to stay above.
      return {
        area: mapDef.missionArea.area,
        bots: window.botzin.sim.bots(),
        contents: [
          { kind: 'terrain', actual: geometry.terrain, expected: mapDef.terrain !== undefined },
          { kind: 'sky', actual: geometry.sky, expected: byClass('Sky').length },
          { kind: 'water blocks', actual: geometry.waters, expected: mapDef.water.length },
          { kind: 'foliage', actual: match.foliage().length > 0, expected: byClass('fxFoliageReplicator').length > 0 },
          { kind: 'statics', actual: match.statics().length, expected: mapDef.statics.length },
          { kind: 'interiors', actual: match.interiors().length, expected: mapDef.interiors?.length ?? 0 },
          { kind: 'movies', actual: sceneObjects.filter((item) => item.class === 'Actor').length, expected: byClass('Movie').length },
          { kind: 'static scenery', actual: sceneObjects.filter((item) => item.class === 'StaticShape').map((item) => item.shape).sort(), expected: expectedShapes },
          { kind: 'particle emitter nodes', actual: window.botzin.resources().worldEmitters?.nodes ?? 0, expected: byClass('ParticleEmitterNode').length },
          { kind: 'precipitation systems', actual: match.precipitation().length, expected: byClass('Precipitation').length },
          { kind: 'lightning systems', actual: match.lightning().length, expected: byClass('Lightning').length }
        ],
        // Every spawn sphere under the surface (world_3, T-236): the match is played under the water.
        spawnsBelow: water !== undefined && mapDef.spawns.length > 0 &&
          mapDef.spawns.every((s) => s.position[2] < water.position[2] + water.scale[2]),
        surface: water === undefined ? null : water.position[2] + water.scale[2]
      };
    })()`);
    if (start === undefined)
      throw new Error('the page returned no map contents');

    for (const { actual, expected, kind } of start.contents) {
      add(
        `loads the mission's ${kind}`,
        JSON.stringify(actual) === JSON.stringify(expected),
        JSON.stringify({ actual, expected })
      );
    }
    const bots = start.bots;
    const [areaX = 0, areaY = 0, width = 0, height = 0] = start.area;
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
      'every bot is inside the mission area and on the side of the water surface its spawns are on (above, or all under)',
      bots.every((bot) => {
        const [x = NaN, y = NaN, z = NaN] = bot.position;

        return (
          x >= areaX &&
          x <= areaX + width &&
          y >= areaY &&
          y <= areaY + height &&
          (start.spawnsBelow
            ? z < (start.surface ?? Infinity)
            : z > (start.surface ?? -Infinity))
        );
      }),
      JSON.stringify({
        area: start.area,
        spawnsBelow: start.spawnsBelow,
        surface: start.surface
      })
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

    // T-235: a map with a `Lightning` fires its strikes on the sim clock (`bin:0x504a20`: 5 a minute strikes at tick 376), and
    // each strike asks the session for its target on the tick that fires it. Maps without one report `null` and pass.
    const hasStorm = await browser.evaluate<boolean>(
      `window.botzin.match.lightning().length > 0`
    );

    if (hasStorm) {
      await browser.evaluate(`(() => {
        const m = window.botzin.match;
        for (let i = 0; i < ${String(MAX_STEPS)} && m.snapshot().tick < 380; i += 1) m.advance(${String(STEP_MS)});
        return m.snapshot().tick;
      })()`);
      // The animation loop draws the latest snapshot, which is what starts the strike (`advance` draws nothing): wait for a
      // frame that has seen it (a software-rendered frame can take a second).
      for (
        let waited = 0;
        waited < 10_000 &&
        ((await browser.evaluate<number>(
          `window.botzin.match.lightning()[0].spawned`
        )) ?? 0) < 1;
        waited += POLL_MS
      ) {
        await Bun.sleep(POLL_MS);
      }
    }
    const storm = hasStorm
      ? await browser.evaluate<{
          readonly spawned: number;
          readonly tick: number;
        }>(
          `({ spawned: window.botzin.match.lightning()[0].spawned, tick: window.botzin.match.snapshot().tick })`
        )
      : null;

    add(
      'a map with a Lightning fires its first strike on the sim clock',
      storm === null ||
        ((storm?.tick ?? 0) >= 376 && (storm?.spawned ?? 0) >= 1),
      JSON.stringify(storm)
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
