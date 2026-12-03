// T-159 oracle, browser part: two agent-browser Chrome sessions play one relay match with `?bots=2` (two bots per
// player, `serverCmdSelectNumBotz`, `base/server/gamelobby.cs:168-183`). Dev server only (the match loads the original
// terrain and the converted bot from work/, spec: docs/specs/release/versions.md#static-release-staging).
//
//   1. both pages show four live bots, two on each team, from the start
//   2. the turn passes client by client: the turn events alternate between client 0 and client 1
//   3. each client fires from both of its bots (the script presses Tab from its second own turn): four distinct
//      shooters, two per team
//   4. both pages stop on the same tick with every tick confirmed and the state hashes of ticks 1..N equal
//   5. the console and the page errors of both pages are empty
import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';

import type { Browser } from './browser.ts';
import type { NetCheck } from './net.ts';

import { createBrowser } from './browser.ts';

const JOIN_TIMEOUT_MS = 120_000;
const BOOT_TIMEOUT_MS = 90_000;
const PLAY_TIMEOUT_MS = 240_000;
const POLL_MS = 250;
const SETTLE_TICKS = 64;
/** Own turns of each client: the first fires the first bot, the second the other. */
const OWN_TURNS = 2;
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
const READY =
  "window.botzin?.net !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

type Entity = { id: number; kind: string; life: string; team: number };
type Event = {
  botId?: number;
  event: { clientId?: number; turnNum?: number };
  kind: string;
};

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (
  browser: Browser,
  expression: string,
  what: string,
  timeoutMs = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeoutMs;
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

/** Plays the `bots=2` relay match and returns every check. */
export const botsChecks = async (
  url: string,
  launchArgs: string[],
  relayUrl: string
) => {
  const checks: NetCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const credentials = createRoomCredentials();
  const page = `${url}?match&debug&script=fire&shots=${String(OWN_TURNS)}&bots=2&relay=${encodeURIComponent(relayUrl)}${formatRoomFragment(credentials)}`;
  const pages = [createBrowser({ launchArgs }), createBrowser({ launchArgs })];
  const [first, second] = pages;

  if (first === undefined || second === undefined) {
    throw new Error('two browsers expected');
  }

  try {
    await Promise.all(pages.map((browser) => browser.run(['open', page])));
    await Promise.all(
      pages.map((browser) => waitFor(browser, READY, 'the page to be ready'))
    );
    await Promise.all(
      pages.map((browser) =>
        waitFor(
          browser,
          "window.botzin.net.status() === 'playing'",
          'the opponent to join',
          JOIN_TIMEOUT_MS
        )
      )
    );

    // 1. Four bots.
    const starts = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<Entity[]>(
          'window.botzin.match.snapshot().entities.filter((e) => e.kind === "bot").map((e) => ({ id: e.id, kind: e.kind, life: e.life, team: e.team }))'
        )
      )
    );

    add(
      'bots=2: both pages show four live bots, two per team',
      starts.every(
        (bots) =>
          bots?.length === 4 &&
          bots.every((bot) => bot.life === 'alive') &&
          bots.filter((bot) => bot.team === 1).length === 2 &&
          bots.filter((bot) => bot.team === 2).length === 2
      ),
      JSON.stringify(starts)
    );

    // Four turns: each client fires twice.
    await waitFor(
      first,
      `window.botzin.match.snapshot().hud.turnNum >= ${String(OWN_TURNS * 2 + 1)}`,
      'the turn after both clients played twice',
      PLAY_TIMEOUT_MS
    );
    const reached = await first.evaluate<number>(
      'window.botzin.net.stats().tick'
    );
    const target = (reached ?? 0) + SETTLE_TICKS;

    await Promise.all(
      pages.map((browser) =>
        browser.evaluate(`window.botzin.net.limit(${String(target)})`)
      )
    );
    await Promise.all(
      pages.map((browser) =>
        waitFor(
          browser,
          `(() => { const s = window.botzin.net.stats(); return s.tick === ${String(target)} && s.confirmedTick === ${String(target)}; })()`,
          `tick ${String(target)} to be simulated and confirmed`,
          PLAY_TIMEOUT_MS
        )
      )
    );

    const events = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<Event[]>('window.botzin.net.events()')
      )
    );
    const turns = (events[0] ?? [])
      .filter((event) => event.kind === 'turnStarted')
      .map((event) => event.event.clientId);

    add(
      'bots=2: the turn passes client by client (A, B, A, B, ...; the shuffled order picks A)',
      turns.length >= OWN_TURNS * 2 &&
        turns.every((client, index) => client === turns[index % 2]) &&
        turns[0] !== turns[1] &&
        JSON.stringify(
          events[0]?.filter((e) => e.kind === 'turnStarted').map((e) => e.event)
        ) ===
          JSON.stringify(
            events[1]
              ?.filter((e) => e.kind === 'turnStarted')
              .map((e) => e.event)
          ),
      JSON.stringify(turns)
    );

    const teamOf = new Map((starts[0] ?? []).map((bot) => [bot.id, bot.team]));
    const shooters = [
      ...new Set(
        (events[0] ?? [])
          .filter((event) => event.kind === 'shotFired')
          .map((event) => event.botId)
      )
    ];
    const perTeam = [1, 2].map(
      (team) =>
        shooters.filter((id) => id !== undefined && teamOf.get(id) === team)
          .length
    );

    add(
      'bots=2: each client fires from both of its bots (four distinct shooters, two per team)',
      shooters.length === 4 && perTeam.join() === '2,2',
      JSON.stringify({ perTeam, shooters })
    );

    // 4. Hashes.
    const stats = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<{
          confirmedTick: number;
          desyncTick: number;
          tick: number;
        }>('window.botzin.net.stats()')
      )
    );
    const hashes = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<{ hash: string; tick: number }[]>(
          'window.botzin.net.hashes(0)'
        )
      )
    );
    const [a = [], b = []] = hashes.map((list) => list ?? []);
    const differ = a.findIndex(
      (entry, index) =>
        entry.tick !== b[index]?.tick || entry.hash !== b[index].hash
    );

    add(
      `bots=2: the state hashes of ticks 1..${String(target)} are equal on both pages`,
      a.length === target &&
        b.length === target &&
        differ === -1 &&
        stats.every(
          (s) =>
            s?.tick === target &&
            s.confirmedTick === target &&
            s.desyncTick === 0
        ),
      `${String(a.length)} and ${String(b.length)} hashes, first difference at ${String(differ)}, ${JSON.stringify(stats)}`
    );

    // 5. Console and page errors.
    const quiet = await Promise.all(
      pages.map(async (browser) => {
        const consoleJson = JSON.parse(
          await browser.run(['console', '--json'])
        ) as { data?: { messages?: unknown[] } };
        const errorsJson = JSON.parse(
          await browser.run(['errors', '--json'])
        ) as {
          data?: { errors?: unknown[] };
        };

        return {
          errors: errorsJson.data?.errors ?? [],
          messages: (consoleJson.data?.messages ?? []).filter(
            (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
          )
        };
      })
    );

    add(
      'bots=2: console and page errors of both pages are empty',
      quiet.every((q) => q.messages.length === 0 && q.errors.length === 0),
      JSON.stringify(quiet).slice(0, 600)
    );
  } catch (error) {
    add(
      'bots=2: the two-browser match ran',
      false,
      error instanceof Error ? error.message : String(error)
    );
  } finally {
    await Promise.all(
      pages.map((browser) => browser.run(['close']).catch(() => undefined))
    );
  }

  return checks;
};
