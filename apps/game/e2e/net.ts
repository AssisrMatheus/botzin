// T-066 oracle, browser part: two agent-browser Chrome sessions open the same match URL (room id and secret in the
// fragment, INV-NET-003), connect through `@botzin/transport` (Trystero over public Nostr relays, no TURN), exchange the
// simulation module's messages (`TickInputs` frames) on the unreliable channel and play rollback netcode per ADR 0006
// and ADR 0010. Dev server only: the match loads the original terrain and the converted bot from work/ (spec: docs/specs/release/versions.md#static-release-staging).
//
//   1. one URL, two pages: both join the room, get distinct clients, and the secret is in the fragment only
//   2. no TURN: the transport was configured with direct ICE and no relay servers, and the match still ran
//      (with `relayUrl`, T-085: the match ran over the relay chosen by the `?relay=` configuration alone, no ICE)
//   3. one full turn each: the turn counter reaches 3 and each client's bot fired one shot, seen by both pages
//   4. both pages stop at the same tick N (a pause that keeps messages flowing) with every tick up to N confirmed
//   5. the state hashes of ticks 1..N are equal on both pages (no gaps), and no checkpoint hash ever disagreed
//   6. the HUDs agree: phase, turn, clock, health, ammo, power, tick and last event are identical at tick N
//   7. prediction and rollback really ran (`--lag` makes every received frame late), inside the 8-tick window
//   8. the console and the page errors of both pages are empty
import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';

/** One check's verdict. */
export type NetCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

/** Nostr relays and the WebRTC handshake take a while; two software-WebGPU Chromes boot slowly. */
const JOIN_TIMEOUT_MS = 120_000;
const BOOT_TIMEOUT_MS = 90_000;
const PLAY_TIMEOUT_MS = 180_000;
const POLL_MS = 250;
/** Every received frame is held this long, so each page predicts about two ticks (`?lag=`, a test knob). */
const LAG_MS = 60;
/** How far past the moment turn 3 begins both pages run before they pause on a common tick. */
const SETTLE_TICKS = 64;
/** The rollback window of ADR 0006. */
const WINDOW = 8;
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
const READY =
  "window.botzin?.net !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

type Hashes = { hash: string; tick: number }[];
type Stats = {
  confirmedTick: number;
  delay: number;
  desyncTick: number;
  maxDelay: number;
  maxDepth: number;
  predicted: number;
  received: number;
  rejected: number;
  rollbacks: number;
  stalls: number;
  tick: number;
};

/** Polls a page expression until it is truthy, or throws with the last value. */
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

/** The text of every HUD value the two pages must agree on. */
const HUD_IDS = [
  'hud-phase',
  'hud-turn',
  'hud-turn-client',
  'hud-clock',
  'hud-hp-1',
  'hud-hp-2',
  'hud-ammo',
  'hud-power',
  'hud-tick',
  'hud-last-event'
] as const;

/** Reads the HUD values of one page, by test id. */
const readHud = (browser: Browser) =>
  browser.evaluate<Record<string, null | string>>(
    `Object.fromEntries(${JSON.stringify(HUD_IDS)}.map((id) => [id, document.querySelector('[data-testid=' + id + ']')?.textContent ?? null]))`
  );

/** The console messages and page errors of one page, minus the dev tooling's own banners. */
const noise = async (browser: Browser) => {
  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };

  return {
    errors: errorsJson.data?.errors ?? [],
    messages: (consoleJson.data?.messages ?? []).filter(
      (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
    )
  };
};

/** Runs the two-browser match and returns every check. `relayUrl` selects the relay transport by configuration (T-085). */
export const netChecks = async (
  url: string,
  launchArgs: string[] = [],
  relayUrl?: string,
  expectTurn = false
) => {
  const checks: NetCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const credentials = createRoomCredentials();
  const relay =
    relayUrl === undefined ? '' : `&relay=${encodeURIComponent(relayUrl)}`;
  const page = `${url}?match&debug&script=fire&lag=${String(LAG_MS)}${relay}${formatRoomFragment(credentials)}`;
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

    // 1 and 2. One URL, two clients, the secret only in the fragment, no TURN.
    const infos = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<{
          client: number;
          hashHasSecret: boolean;
          iceMode: string;
          searchHasSecret: boolean;
          transport: string;
          turnServers: number;
        }>(
          `({ ...window.botzin.net.info(), searchHasSecret: location.search.includes(${JSON.stringify(credentials.secret)}), hashHasSecret: location.hash.includes(${JSON.stringify(credentials.secret)}) })`
        )
      )
    );
    const clients = infos.map((info) => info?.client).toSorted();

    add(
      'net: one URL, two pages, distinct clients; the room secret is in the fragment only',
      clients.join() === '0,1' &&
        infos.every(
          (info) => info?.hashHasSecret === true && !info.searchHasSecret
        ),
      JSON.stringify(infos)
    );
    if (relayUrl === undefined) {
      add(
        expectTurn
          ? 'net: TURN configured with relay-only ICE'
          : 'net: works without TURN (direct ICE, no relay servers configured)',
        infos.every((info) =>
          expectTurn
            ? info?.iceMode === 'relay-only' && info.turnServers === 1
            : info?.iceMode === 'direct' && info.turnServers === 0
        ),
        JSON.stringify(infos.map((info) => [info?.iceMode, info?.turnServers]))
      );
    } else {
      add(
        'net: ran over the relay transport, selected by configuration alone (no ICE, no TURN)',
        infos.every(
          (info) =>
            info?.transport === 'relay' &&
            info.iceMode === 'none' &&
            info.turnServers === 0
        ),
        JSON.stringify(infos.map((info) => [info?.transport, info?.iceMode]))
      );
    }

    // 3. One full turn each: turn 3 starts after both clients played.
    await waitFor(
      first,
      'window.botzin.match.snapshot().hud.turnNum >= 3',
      'turn 3 to start',
      PLAY_TIMEOUT_MS
    );

    const reached = await first.evaluate<number>(
      'window.botzin.net.stats().tick'
    );
    const target = (reached ?? 0) + SETTLE_TICKS;

    // 4. Pause both pages on the same tick, and let the messages settle until every tick up to it is confirmed.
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
    await Promise.all(
      pages.map((browser) =>
        waitFor(
          browser,
          `document.querySelector('[data-testid=hud-tick]')?.textContent === '${String(target)}'`,
          'the HUD to show the last tick'
        )
      )
    );

    const stats = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<Stats>('window.botzin.net.stats()')
      )
    );
    const events = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<{ botId: null | number; kind: string }[]>(
          'window.botzin.net.events()'
        )
      )
    );
    const shooters = events.map((list) =>
      [
        ...new Set(
          (list ?? [])
            .filter((event) => event.kind === 'shotFired')
            .map((event) => event.botId)
        )
      ].toSorted()
    );

    add(
      'net: both pages play one full turn each (turn 3 reached, one shot per client, seen by both)',
      shooters.every((ids) => ids.length === 2) &&
        JSON.stringify(shooters[0]) === JSON.stringify(shooters[1]),
      JSON.stringify({ shooters, target })
    );
    add(
      `net: both pages stopped at tick ${String(target)} with every tick confirmed`,
      stats.every((s) => s?.tick === target && s.confirmedTick === target),
      JSON.stringify(stats)
    );

    // 5. The hashes of every confirmed tick.
    const hashes = await Promise.all(
      pages.map((browser) =>
        browser.evaluate<Hashes>('window.botzin.net.hashes(0)')
      )
    );
    const [hashesA = [], hashesB = []] = hashes.map((list) => list ?? []);
    const firstDifference = hashesA.findIndex(
      (entry, index) =>
        entry.tick !== hashesB[index]?.tick ||
        entry.hash !== hashesB[index].hash
    );
    const contiguous = hashesA.every(
      (entry, index) => entry.tick === index + 1
    );

    add(
      `net: the state hashes of ticks 1..${String(target)} are equal on both pages at every confirmed tick`,
      hashesA.length === target &&
        hashesB.length === target &&
        contiguous &&
        firstDifference === -1 &&
        stats.every((s) => s?.desyncTick === 0),
      `${String(hashesA.length)} and ${String(hashesB.length)} hashes, first difference at index ${String(firstDifference)}, last ${JSON.stringify(hashesA.at(-1))}`
    );

    // 6. The HUDs agree.
    const huds = await Promise.all(pages.map((browser) => readHud(browser)));

    add(
      'net: the HUDs agree (phase, turn, clock, health, ammo, power, tick, last event)',
      JSON.stringify(huds[0]) === JSON.stringify(huds[1]) &&
        huds[0]?.['hud-turn'] !== null &&
        Number(huds[0]?.['hud-turn']) >= 3,
      JSON.stringify(huds)
    );

    // 7. Prediction and rollback.
    const predicted = stats.reduce((sum, s) => sum + (s?.predicted ?? 0), 0);
    const rollbacks = stats.reduce((sum, s) => sum + (s?.rollbacks ?? 0), 0);

    add(
      'net: prediction and rollback ran, inside the window, with the delay inside its bounds',
      predicted > 0 &&
        rollbacks > 0 &&
        stats.every(
          (s) =>
            (s?.maxDepth ?? WINDOW + 1) <= WINDOW && (s?.maxDelay ?? 9) <= 3
        ),
      JSON.stringify(
        stats.map((s) => ({
          delay: s?.maxDelay,
          depth: s?.maxDepth,
          predicted: s?.predicted,
          received: s?.received,
          rejected: s?.rejected,
          rollbacks: s?.rollbacks,
          stalls: s?.stalls
        }))
      )
    );

    // 8. Console and page errors.
    const quiet = await Promise.all(pages.map((browser) => noise(browser)));

    add(
      'net: console and page errors of both pages are empty',
      quiet.every(
        (item) => item.messages.length === 0 && item.errors.length === 0
      ),
      JSON.stringify(quiet).slice(0, 600)
    );
  } catch (error) {
    add(
      'net: the two-browser match ran',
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
