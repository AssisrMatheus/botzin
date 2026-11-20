// T-117: the recorded MVP oracle. Two agent-browser Chrome sessions open one match link over the Rust relay
// (`apps/relay`, chosen by the page URL alone, INV-PLATFORM-004), play one match with scripted inputs, and every MVP
// step of the task is judged from the page's state (the snapshot, the confirmed events, the confirmed state hashes,
// the React HUD DOM and `renderer.info`), never from a screenshot. Expected values come from the ported Rust sim and
// the content it reads (`packages/sim/src/{score,turn,flight,damage_model}.rs`, `/content.json`), cited per step.
//
//   1. both pages join by URL and agree on the match (clients, entities, state hash at a tick)
//   2. turns alternate; a turn nobody fires in is passed on by the clock after `turnTime + turnEnd + turnStart`
//   3. a shot from each side flies, explodes, damages by the event's amount, and the hit bot is pushed
//   4. a death is scored as `score.rs` `on_death` says, the same on both pages
//   5. the match verdict follows `score.rs` `verdict`; the game restarts on the same map (bots at full health), scores
//      and kills are cleared (`docs/research/match-flow.md`), and the HUD shows the snapshot's score
//   6. the state hashes of every tick are equal on both pages
//   7. after a match restart, `renderer.info` memory counts and the pool sizes return to their first-start values
//
// A step the game lacks prints FAIL (the oracle does not implement features); the exit code is 0 when the run
// completed, 1 with `--strict` when any step FAILed, 2 when the harness crashed.
import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';

/** One step's verdict. */
export type MvpStep = {
  readonly detail: string;
  readonly n: number;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 90_000;
const JOIN_TIMEOUT_MS = 120_000;
/** Bots per player in the MVP match (`requirements.md` "Match size"; `?bots=`, T-159). */
const BOTS_PER_PLAYER = 2;
/** Readings (about 1 s each) the restart check waits for a settled match: the field-item limit's turn ends (4 on world_1) and a margin. */
const SETTLE_ATTEMPTS = 120;

// T-153 (orchestrator-approved): T-144's round limit ends a no-kill match at about tick 30 236-32 394, past 720 s.
const PLAY_TIMEOUT_MS = 1_200_000;
const POLL_MS = 250;
const LAG_MS = 60;
/** Own turns each client leaves to the turn clock first (step 2), then shots per client (steps 3 to 5). */
const IDLE_TURNS = 1;
const SHOTS = 40;
/** After `gameOver`, how long the harness keeps watching: `delaysMs.end` 10 s plus margin, in ticks. */
const AFTER_GAME_OVER_TICKS = 700;
/** Ticks after an explosion over which a hit bot's displacement is read. */
const PUSH_TICKS = 30;
const READY =
  "window.botzin?.net !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

type Event = {
  readonly botId: null | number;
  readonly event: Record<string, unknown> & { kind: string };
  readonly id: number;
  readonly kind: string;
  readonly tick: number;
};
type PageLog = {
  readonly browser: Browser;
  readonly events: Map<number, Event>;
  readonly trace: Map<number, Trace>;
};
type Ruleset = {
  readonly delaysMs: { turnEnd: number; turnStart: number };
  readonly score: {
    killedByEnemy: number;
    killEnemy: number;
    selfKill: number;
  };
  readonly tickMs: number;
};
type Stats = {
  readonly confirmedTick: number;
  readonly desyncTick: number;
  readonly tick: number;
};
/** A trace entry per tick: bots `[id, health, life, x, y, z]`, projectile count, scores `[id, score, kills]`. */
type Trace = {
  readonly b: readonly (readonly [
    number,
    number,
    string,
    number,
    number,
    number
  ])[];
  readonly c: readonly (readonly [number, number, number])[];
  /** The HUD score elements' text at the sample, read from the DOM beside the snapshot: each team's total under `hud-score` (T-413's `Score`, T-415). */
  readonly d?: readonly string[];
  readonly l: number;
  readonly p: number;
  readonly ph: string;
  readonly r: number;
  readonly t: number;
  readonly w: null | number;
};
type Vec = readonly number[];

/** Prints a progress line to stderr. */
const log = (message: string) => {
  console.error(`[mvp ${new Date().toISOString().slice(11, 19)}] ${message}`);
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

/** Samples the snapshot into a buffer the harness drains; installed by the harness, not by the app. */
const RECORDER = `(() => {
  const m = (window.__mvp = { buf: [], last: -1 });
  const sample = () => {
    const s = window.botzin.match.snapshot();
    if (!s || s.tick === m.last) return;
    m.last = s.tick;
    const bots = s.entities.filter((e) => e.kind === 'bot');
    m.buf.push([s.tick, {
      b: bots.map((e) => [e.id, e.health, e.life, e.curr.position[0], e.curr.position[1], e.curr.position[2]]),
      c: s.hud.clients.map((c) => [c.id, c.score, c.kills]),
      p: s.entities.length - bots.length,
      ph: s.hud.phase,
      l: s.hud.roundLimit,
      r: s.hud.roundNum,
      t: s.hud.turnNum,
      w: s.hud.winnerTeam,
      d: [...document.querySelectorAll('[data-testid=hud-score] [data-team]')].map((e) => e.textContent)
    }]);
  };
  setInterval(sample, 20);
})()`;

/** Pulls what happened since the last drain: the new trace entries, the confirmed events and the counters. */
const drain = async (page: PageLog) => {
  const got = await page.browser.evaluate<null | {
    buf: [number, Trace][];
    events: Event[];
    stats: Stats;
  }>(
    `(() => { if (!window.__mvp) return null; const b = window.__mvp.buf; window.__mvp.buf = []; return { buf: b, events: window.botzin.net.events(), stats: window.botzin.net.stats() }; })()`
  );

  if (got === null || got === undefined) {
    throw new Error(
      'page reloaded during the run (a source file changed under the dev server)'
    );
  }

  for (const [tick, entry] of got.buf) {
    page.trace.set(tick, entry);
  }

  for (const event of got.events) {
    page.events.set(event.id, event);
  }

  return got.stats;
};

/** The latest trace entry at or before `tick` (within `back` ticks), the page's state as it was then. */
const at = (page: PageLog, tick: number, back = 40) => {
  for (let t = tick; t > tick - back; t -= 1) {
    const entry = page.trace.get(t);

    if (entry !== undefined) {
      return entry;
    }
  }

  return undefined;
};

/** The first trace entry at or after `tick` (within `ahead` ticks). */
const after = (page: PageLog, tick: number, ahead = 40) => {
  for (let t = tick; t < tick + ahead; t += 1) {
    const entry = page.trace.get(t);

    if (entry !== undefined) {
      return entry;
    }
  }

  return undefined;
};

/** A page's confirmed events in id order. */
const ordered = (page: PageLog) =>
  [...page.events.values()].toSorted((a, b) => a.id - b.id);
/** The distance between two points. */
const distance = (a: Vec, b: Vec) =>
  Math.hypot(
    (a[0] ?? 0) - (b[0] ?? 0),
    (a[1] ?? 0) - (b[1] ?? 0),
    (a[2] ?? 0) - (b[2] ?? 0)
  );
/** The scoreboard of a trace entry as comparable text. */
const scoreVector = (entry: Trace | undefined) =>
  JSON.stringify(entry?.c.map(([id, score, kills]) => [id, score, kills]));

/** The text and test ids of the match HUD in the React DOM. */
const readDom = (browser: Browser) =>
  browser.evaluate<{ ids: string[]; scoreTexts: string[]; text: string }>(
    `(() => { const ids = [...document.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')); return { ids, scoreTexts: [...document.querySelectorAll('[data-testid=hud-score] [data-team]')].map((e) => e.textContent), text: document.querySelector('[data-testid=hud-match]')?.textContent ?? '' }; })()`
  );

/** Steps 1 to 6: the two-browser match. */
const playMatch = async (
  url: string,
  launchArgs: string[],
  relayUrl: string,
  add: (n: number, name: string, ok: boolean, detail: string) => void
) => {
  const credentials = createRoomCredentials();
  // T-153 (orchestrator-approved): `aim=enemy` aims each shot at the other bot; a neutral 10-tick shot cannot reach it.
  const page = `${url}?match&bots=${String(BOTS_PER_PLAYER)}&debug&script=fire&aim=enemy&shots=${String(SHOTS)}&idle=${String(IDLE_TURNS)}&lag=${String(LAG_MS)}&relay=${encodeURIComponent(relayUrl)}${formatRoomFragment(credentials)}`;
  const browsers = [
    createBrowser({ launchArgs }),
    createBrowser({ launchArgs })
  ];
  const [a, b] = browsers;

  if (a === undefined || b === undefined) {
    throw new Error('two browsers expected');
  }

  const pages: PageLog[] = browsers.map((browser) => ({
    browser,
    events: new Map(),
    trace: new Map()
  }));
  const [pa, pb] = pages as [PageLog, PageLog];

  try {
    // T-415: `url` is the locale's page (`/en/`, T-405); the dev routes sit at the server's root.
    const ruleset = (
      (await (await fetch(new URL('/__dev/content.json', url))).json()) as {
        ruleset: Ruleset;
      }
    ).ruleset;

    await Promise.all(browsers.map((browser) => browser.run(['open', page])));
    await Promise.all(
      browsers.map((browser) => waitFor(browser, READY, 'the page to be ready'))
    );
    await Promise.all(
      browsers.map((browser) =>
        waitFor(
          browser,
          "window.botzin.net.status() === 'playing'",
          'the opponent to join',
          JOIN_TIMEOUT_MS
        )
      )
    );
    await Promise.all(browsers.map((browser) => browser.evaluate(RECORDER)));
    log('both pages joined; playing');

    // Play until the verdict and a margin after it, or the time limit.
    const deadline = Date.now() + PLAY_TIMEOUT_MS;
    let gameOverTick: number | undefined;
    let lastLogged = 0;

    while (Date.now() < deadline) {
      const stats = await Promise.all(pages.map((p) => drain(p)));
      const over = ordered(pa).find((event) => event.kind === 'gameOver');

      if (over !== undefined) {
        gameOverTick ??= over.tick;
      }

      if (Date.now() - lastLogged > 15_000) {
        lastLogged = Date.now();
        log(
          `tick ${String(stats[0]?.tick)} events ${String(pa.events.size)} turn ${String(at(pa, stats[0]?.tick ?? 0)?.t)}`
        );
      }

      if (
        gameOverTick !== undefined &&
        (stats[0]?.confirmedTick ?? 0) >= gameOverTick + AFTER_GAME_OVER_TICKS
      ) {
        break;
      }

      await Bun.sleep(700);
    }

    // Pause both pages on one tick and let every tick up to it be confirmed (as `net.ts` does).
    const reached =
      (await Promise.all(pages.map((p) => drain(p))))[0]?.tick ?? 0;
    const target = reached + 64;

    await Promise.all(
      browsers.map((browser) =>
        browser.evaluate(`window.botzin.net.limit(${String(target)})`)
      )
    );
    await Promise.all(
      browsers.map((browser) =>
        waitFor(
          browser,
          `(() => { const s = window.botzin.net.stats(); return s.tick === ${String(target)} && s.confirmedTick === ${String(target)}; })()`,
          `tick ${String(target)} to be confirmed`,
          PLAY_TIMEOUT_MS
        )
      )
    );
    const finalStats = await Promise.all(pages.map((p) => drain(p)));
    const events = ordered(pa);
    const tickMs = ruleset.tickMs;
    /** Events as comparable text. */
    const kindsOf = (list: readonly Event[]) =>
      JSON.stringify(list.map((event) => [event.id, event.tick, event.event]));

    // Step 1.
    const infos = await Promise.all(
      browsers.map((browser) =>
        browser.evaluate<{ client: number; transport: string }>(
          'window.botzin.net.info()'
        )
      )
    );
    const hashes = await Promise.all(
      browsers.map((browser) =>
        browser.evaluate<{ hash: string; tick: number }[]>(
          'window.botzin.net.hashes(0)'
        )
      )
    );
    const [hashesA = [], hashesB = []] = hashes.map((list) => list ?? []);
    const probe = Math.min(100, hashesA.length);
    const entitiesAgree =
      JSON.stringify(
        at(pa, finalStats[0]?.tick ?? 0)?.b.map((bot) => bot[0])
      ) ===
      JSON.stringify(at(pb, finalStats[1]?.tick ?? 0)?.b.map((bot) => bot[0]));
    const clientCount = at(pa, finalStats[0]?.tick ?? 0)?.c.length;
    // T-153 (orchestrator-approved, 2026-11-08): the MVP match is two players with two bots each (requirements.md
    // "Match size"); both bots of a client exist from the match start (`game.cs:537`, T-159).
    const startBots = [pa, pb].map(
      (page) => page.trace.get(Math.min(...page.trace.keys()))?.b.length
    );

    add(
      1,
      'both pages join by URL and agree on the match',
      infos
        .map((info) => info?.client)
        .toSorted()
        .join() === '0,1' &&
        infos.every((info) => info?.transport === 'relay') &&
        clientCount === 2 &&
        at(pb, finalStats[1]?.tick ?? 0)?.c.length === 2 &&
        probe > 0 &&
        hashesA[probe - 1]?.hash === hashesB[probe - 1]?.hash &&
        entitiesAgree &&
        startBots.every((count) => count === 2 * BOTS_PER_PLAYER),
      `clients ${JSON.stringify(infos.map((info) => info?.client))} over ${JSON.stringify(infos.map((info) => info?.transport))}, client count ${String(clientCount)}, bots at the start ${JSON.stringify(startBots)} (want ${String(2 * BOTS_PER_PLAYER)}), hash at tick ${String(probe)} ${String(hashesA[probe - 1]?.hash)} / ${String(hashesB[probe - 1]?.hash)}, same entity ids ${String(entitiesAgree)}`
    );

    // Step 2: `turn.rs` `next_turn`/`start_turn`/`end_turn`: consecutive starts are `turnTime + turnEnd + turnStart` apart
    // when the clock ends the turn.
    const starts = events.filter((event) => event.kind === 'turnStarted');
    const shots = events.filter((event) => event.kind === 'shotFired');
    /** The client a `turnStarted` event names. */
    const clientOf = (event: Event) => event.event.clientId as number;
    // T-171 (orchestrator-approved, 2026-11-09): a new game rebuilds the turn order from a fresh shuffle
    // (`script:base/server/game.cs:405-416`, `:339`; port `setup.rs` `restart_playing_order`), so the same client may
    // play the last turn of one game and the first of the next. Turns alternate within a game, not across a `gameOver`.
    const overTicks = events
      .filter((event) => event.kind === 'gameOver')
      .map((event) => event.tick);
    const alternate = starts.every((event, index) => {
      const previous = starts[index - 1];

      return (
        previous === undefined ||
        overTicks.some((tick) => tick >= previous.tick && tick <= event.tick) ||
        clientOf(event) !== previous.event.clientId
      );
    });
    const expired = starts.flatMap((event, index) => {
      const next = starts[index + 1];

      if (
        next === undefined ||
        shots.some(
          (shot) => shot.tick >= event.tick && shot.tick < next.tick
        ) ||
        // T-153 (orchestrator-approved, 2026-11-08): when `gameOver` falls in this turn, the next `turnStarted` is
        // the new game's, `EndDelay` later (`script:base/server/game.cs:1304`), not a clock-passed turn.
        events.some(
          (other) =>
            other.kind === 'gameOver' &&
            other.tick >= event.tick &&
            other.tick < next.tick
        )
      ) {
        return [];
      }

      return [
        {
          expectedMs:
            (event.event.turnTimeMs as number) +
            ruleset.delaysMs.turnEnd +
            ruleset.delaysMs.turnStart,
          gapMs: (next.tick - event.tick) * tickMs,
          turn: event.event.turnNum
        }
      ];
    });
    const warned = events.filter(
      (event) => event.kind === 'clockWarning'
    ).length;

    add(
      2,
      'turns alternate and the clock passes a turn nobody fires in',
      starts.length >= 3 &&
        alternate &&
        expired.length >= 1 &&
        expired.every(
          (turn) => Math.abs(turn.gapMs - turn.expectedMs) <= 2 * tickMs
        ) &&
        warned >= 1,
      `${String(starts.length)} turns, clients ${JSON.stringify(starts.map(clientOf))}, alternate ${String(alternate)}, clock-ended ${JSON.stringify(expired)}, clockWarnings ${String(warned)}`
    );

    // Step 3: per shot, a projectile in flight, an explosion, `damaged` events; health drops by the amount
    // (`flight.rs` `apply_damage`) and `velocity_after_impulse` moves the hit bot.
    const sides = new Map<number, string[]>();
    const healthErrors: string[] = [];
    const pushes: number[] = [];
    const ownerOf = new Map<number, number>();

    for (const shot of shots) {
      const turn = starts.findLast((event) => event.tick <= shot.tick);

      if (turn !== undefined && shot.botId !== null) {
        ownerOf.set(shot.botId, clientOf(turn));
      }
    }

    for (const [index, shot] of shots.entries()) {
      const nextShot = shots[index + 1]?.tick ?? Infinity;
      const explosion = events.find(
        (event) =>
          event.kind === 'explosion' &&
          event.tick >= shot.tick &&
          event.tick < nextShot
      );
      const flew = [...pa.trace].some(
        ([tick, entry]) =>
          tick >= shot.tick &&
          tick <= (explosion?.tick ?? shot.tick) &&
          entry.p > 0
      );
      const damages = explosion
        ? events.filter(
            (event) =>
              event.kind === 'damaged' &&
              event.tick >= explosion.tick &&
              event.tick <= explosion.tick + 1
          )
        : [];
      // T-153 (orchestrator-approved): only damage to a bot other than the shooter's counts as a hit; self-damage
      // passed this step before.
      // T-153 (orchestrator-approved, 2026-11-08): two bots per client (T-159), so a side is the client that
      // fired, and a hit is damage to a bot of the other client (a teammate hit does not count).
      const side = ownerOf.get(shot.botId ?? -1) ?? -1;
      const hits = damages.filter(
        (event) =>
          ownerOf.get(event.event.botId as number) !==
          ownerOf.get(shot.botId ?? -1)
      );
      const observed = sides.get(side) ?? [];

      observed.push(
        `shot@${String(shot.tick)} flew=${String(flew)} exploded=${String(explosion !== undefined)} damaged=${String(hits.length)}`
      );
      sides.set(side, observed);

      if (explosion === undefined) {
        continue;
      }

      for (const damage of damages) {
        const bot = damage.event.botId as number;
        // T-153 follow-up (orchestrator, 2026-11-08): a direct hit damages the bot twice in one explosion, direct then
        // radius (`packages/sim/src/flight.rs` `DamageKind::Direct` before `explode`), so the drop is the bot's sum.
        const amount = damages
          .filter((other) => other.event.botId === bot)
          .reduce((sum, other) => sum + (other.event.amount as number), 0);
        const before = at(pa, shot.tick)?.b.find((entry) => entry[0] === bot);
        const later = after(pa, explosion.tick + 3, 8)?.b.find(
          (entry) => entry[0] === bot
        );
        const killed = events.some(
          (event) =>
            event.kind === 'killed' &&
            event.tick >= explosion.tick &&
            event.tick <= explosion.tick + 3 &&
            event.event.botId === bot
        );

        if (before !== undefined && later !== undefined && !killed) {
          const drop = before[1] - later[1];

          if (Math.abs(drop - amount) > 0.01) {
            healthErrors.push(
              `bot ${String(bot)} dropped ${drop.toFixed(3)}, event amount ${amount.toFixed(3)}`
            );
          }
        }

        const start = after(pa, explosion.tick, 6)?.b.find(
          (entry) => entry[0] === bot
        );
        const end = after(pa, explosion.tick + PUSH_TICKS, 10)?.b.find(
          (entry) => entry[0] === bot
        );

        if (start !== undefined && end !== undefined && !killed) {
          pushes.push(
            distance(start.slice(3) as number[], end.slice(3) as number[])
          );
        }
      }
    }

    const shooters = [...sides.keys()].filter((id) => id >= 0);
    const everySideHit =
      shooters.length === 2 &&
      shooters.every((id) =>
        (sides.get(id) ?? []).some(
          (line) =>
            line.includes('flew=true exploded=true') &&
            !line.endsWith('damaged=0')
        )
      );

    add(
      3,
      'a shot from each side flies, explodes, damages by the sim amount and pushes the bot',
      everySideHit &&
        healthErrors.length === 0 &&
        pushes.some((metres) => metres > 0.05),
      `${JSON.stringify(Object.fromEntries(sides))}, health mismatches ${JSON.stringify(healthErrors)}, pushes ${JSON.stringify(pushes.map((v) => Number(v.toFixed(2))))}`
    );

    // Step 4: `score.rs` `on_death`.
    const kills = events.filter((event) => event.kind === 'killed');
    const killReport = kills.map((kill) => {
      const bot = kill.event.botId as number;
      const killer = kill.event.killerClient as null | number;
      const other = [0, 1].find((id) => id !== killer);
      const victim = ownerOf.get(bot) ?? (killer === null ? undefined : other);
      const beforeEntry = at(pa, kill.tick - 1);
      const afterEntry = after(pa, kill.tick + 5);
      const expected = new Map<number, [number, number]>();

      for (const [id, score, kills_] of beforeEntry?.c ?? []) {
        expected.set(id, [score, kills_]);
      }

      /** Adds a score and kill change to a client's expected line. */
      const bump = (id: number | undefined, delta: number, kill = 0) => {
        const row = id === undefined ? undefined : expected.get(id);

        if (row !== undefined) {
          row[0] += delta;
          row[1] += kill;
        }
      };

      if (killer === null) {
        bump(victim, ruleset.score.selfKill);
      } else {
        bump(killer, ruleset.score.killEnemy, 1);
        bump(victim, ruleset.score.killedByEnemy);
      }

      const want = JSON.stringify(
        [...expected].map(([id, [s, k]]) => [id, s, k])
      );
      const got = scoreVector(afterEntry);
      const later = at(pb, kill.tick + 40, 80);
      const laterA = at(pa, kill.tick + 40, 80);

      return {
        bothPages:
          later !== undefined && scoreVector(later) === scoreVector(laterA),
        got,
        killer,
        ok: want === got,
        tick: kill.tick,
        want
      };
    });

    add(
      4,
      'a bot dies and the death is scored as on_death says, on both pages',
      killReport.length >= 1 && killReport.every((r) => r.ok && r.bothPages),
      `${String(kills.length)} deaths ${JSON.stringify(killReport)}`
    );

    // Step 5: `score.rs` `verdict`, then the round reset and the HUD.
    const over = events.find((event) => event.kind === 'gameOver');
    const finalEntry = at(pa, finalStats[0]?.tick ?? 0, 400);
    // T-153 (orchestrator-approved, 2026-11-08): the deciding kill is scored and judged in the same tick
    // (`script:base/server/game.cs:960-982`), so read the scores at the `gameOver` tick itself.
    const beforeOver = over === undefined ? undefined : at(pa, over.tick);
    /** The score of the team whose client id is `team - 1`. */
    const teamScore = (entry: Trace | undefined, team: number) =>
      (entry?.c ?? [])
        .filter(([id]) => id === team - 1)
        .reduce((sum, [, score]) => sum + score, 0);
    /** The kills of the team whose client id is `team - 1`. */
    const teamKills = (entry: Trace | undefined, team: number) =>
      (entry?.c ?? [])
        .filter(([id]) => id === team - 1)
        .reduce((sum, [, , kills]) => sum + kills, 0);
    /** Higher wins; `undefined` on a tie. */
    const higher = (one: number, two: number) =>
      one > two ? 1 : one < two ? 2 : undefined;
    // T-153 (orchestrator-approved, 2026-11-08): the original always names a winner: score, then kills, then team
    // size, then `getRandom("1", "2")` (`script:base/server/game.cs:1277-1290`, `score.rs:223-236`). Team sizes
    // are one client each here, so a full tie accepts either team.
    const winnerWant =
      beforeOver === undefined
        ? undefined
        : (higher(teamScore(beforeOver, 1), teamScore(beforeOver, 2)) ??
          higher(teamKills(beforeOver, 1), teamKills(beforeOver, 2)));
    const tieOk =
      beforeOver !== undefined &&
      winnerWant === undefined &&
      (over?.event.winnerTeam === 1 || over?.event.winnerTeam === 2);
    // T-153 (orchestrator-approved, 2026-11-08): the new game's first shell lands about 800 ticks after
    // `gameOver`, so read the respawn state at the new game's first `turnStarted`, with all four bots.
    const newTurn =
      over === undefined
        ? undefined
        : events.find(
            (event) => event.kind === 'turnStarted' && event.tick > over.tick
          );
    const freshEntry =
      newTurn === undefined ? undefined : after(pa, newTurn.tick);
    const respawned =
      over !== undefined &&
      (freshEntry?.b.length ?? 0) === 2 * BOTS_PER_PLAYER &&
      freshEntry?.b.every((bot) => bot[2] === 'alive' && bot[1] >= 100);
    // Cleared, not carried: `endMission` resets every client's score and kills (`docs/research/match-flow.md`).
    const cleared =
      over !== undefined &&
      (freshEntry?.c ?? []).every(
        ([, score, kills_]) => score === 0 && kills_ === 0
      );
    const dom = await readDom(a);
    // HUD against snapshot: settled scoreboards (unchanged for 10 ticks) before `gameOver`, read from the
    // DOM and the snapshot in the same sample, on both pages.
    const hudPairs =
      over === undefined
        ? []
        : [pa, pb].flatMap((page, pageIndex) => {
            const ticks = [...page.trace.keys()]
              .filter((t) => t < over.tick)
              .sort((x, y) => x - y);
            const pairs: {
              hud: number[];
              page: number;
              shown: boolean;
              snapshot: number[];
              tick: number;
            }[] = [];
            let runStart = 0;

            for (let i = 1; i <= ticks.length; i += 1) {
              const cur = page.trace.get(ticks[i] ?? -1);
              const first = page.trace.get(ticks[runStart] ?? -1);

              if (
                cur !== undefined &&
                scoreVector(cur) === scoreVector(first)
              ) {
                continue;
              }
              const lastTick = ticks[i - 1] ?? 0;
              const entry = page.trace.get(lastTick);

              if (i - runStart >= 10 && entry !== undefined) {
                const texts = entry.d ?? [];

                pairs.push({
                  hud: texts.flatMap((text) =>
                    (text.match(/-?\d+/g) ?? []).map(Number)
                  ),
                  page: pageIndex,
                  shown: texts.length > 0,
                  snapshot: [...entry.c]
                    .sort((x, y) => x[0] - y[0])
                    .map(([, score]) => score),
                  tick: lastTick
                });
              }
              runStart = i;
            }

            return pairs;
          });
    const scoreShown = hudPairs.length > 0 && hudPairs.every((p) => p.shown);
    const hudEqual =
      scoreShown &&
      hudPairs.every(
        (p) => JSON.stringify(p.hud) === JSON.stringify(p.snapshot)
      );
    const hudVerdict = !scoreShown
      ? 'no HUD score element'
      : hudEqual
        ? 'HUD score equals the snapshot'
        : 'HUD score differs from the snapshot';

    const respawnReport = kills.map((kill) => {
      const bot = kill.event.botId as number;
      const spawn = events.find(
        (event) =>
          event.kind === 'spawned' &&
          event.tick > kill.tick &&
          event.event.botId === bot
      );
      const health =
        spawn === undefined
          ? undefined
          : after(pa, spawn.tick, 40)?.b.find((entry) => entry[0] === bot)?.[1];

      return { bot, health, killedAt: kill.tick, spawnedAt: spawn?.tick };
    });
    const last = at(pa, finalStats[0]?.tick ?? 0, 400);

    add(
      5,
      'the match ends per score.rs, the new game clears scores and kills, and the HUD shows the score',
      over !== undefined &&
        (over.event.winnerTeam === winnerWant || tieOk) &&
        respawned === true &&
        cleared &&
        hudEqual,
      `after ${String(finalStats[0]?.tick)} ticks the round counter is ${String(last?.r)} of limit ${String(last?.l)}; respawns after deaths ${JSON.stringify(respawnReport)}; gameOver ${JSON.stringify(over?.event)} at tick ${String(over?.tick)} (team scores before: ${String(teamScore(beforeOver, 1))}/${String(teamScore(beforeOver, 2))}, expected winner ${String(winnerWant)}), after the end delay: bots ${JSON.stringify(finalEntry?.b)}, scores before ${scoreVector(beforeOver)} after ${scoreVector(finalEntry)}, ${hudVerdict}: pairs ${JSON.stringify(hudPairs)}, HUD score elements after the end delay ${JSON.stringify(dom?.scoreTexts)} of test ids ${JSON.stringify(dom?.ids)}`
    );

    // Step 6.
    const firstDifference = hashesA.findIndex(
      (entry, index) =>
        entry.tick !== hashesB[index]?.tick ||
        entry.hash !== hashesB[index].hash
    );

    add(
      6,
      'the state hashes of every tick are equal on both pages',
      hashesA.length === target &&
        hashesB.length === target &&
        firstDifference === -1 &&
        finalStats.every((s) => s.desyncTick === 0) &&
        kindsOf(events).length > 0 &&
        // The confirmed events are the same list on both pages.
        kindsOf(ordered(pb).filter((event) => event.tick <= target)) ===
          kindsOf(events.filter((event) => event.tick <= target)),
      `${String(hashesA.length)} / ${String(hashesB.length)} hashes to tick ${String(target)}, first difference at index ${String(firstDifference)}, desync ticks ${JSON.stringify(finalStats.map((s) => s.desyncTick))}`
    );
  } finally {
    await Promise.all(
      browsers.map((browser) => browser.run(['close']).catch(() => undefined))
    );
  }
};

/** One reading of the counters: the match's resources, the live field items, the page's live handles and the GPU content cache. */
const READING =
  "({ ...window.botzin.resources(), items: window.botzin.match.snapshot().entities.filter((e) => e.kind === 'item').length, maxItems: window.botzin.match.maxItems ?? null, live: window.botzin.live?.counts() ?? null, gpu: window.botzin.gpu === undefined ? null : { builds: window.botzin.gpu.builds(), bytes: window.botzin.gpu.bytes(), entries: window.botzin.gpu.entries() } })";

/** The page is ready and its debug handle has the resources and the live counters. */
const READY_WITH_RESOURCES =
  "window.botzin?.resources !== undefined && window.botzin.live !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

/**
 * The counters a scene owns outright, which a scene loaded again must bring back to their first-load values (T-379,
 * engine-and-scene.md "Disposal"): the page's live timers, frames and listeners and the match's pools and scene
 * children, and (T-390) the renderer's GPU memory counters once the GPU content cache is flushed.
 */
const SCENE_OWNED = [
  // T-390: the renderer's GPU memory is gated too. Every template is leased from the engine's GPU content cache or freed
  // by its scene, so after a reload and a cache flush (`window.botzin.gpu.flush()`) the counters equal the first load's, and
  // `gpu.builds` shows that the reload built no template again.
  'attributes',
  'attributesSize',
  'geometries',
  'gpu.',
  'indexAttributes',
  'indexAttributesSize',
  'renderObjects.',
  'renderTargets',
  'textures',
  'texturesSize',
  'uniformBuffers',
  'uniformBuffersSize',
  'uniformGroups.',
  'live.',
  'entities',
  'sceneChildren',
  'items',
  'registered',
  'shadowSlots',
  'audio.',
  'decals.',
  'effects.',
  'shadows.',
  'worldEmitters.'
];

/** Whether `key` (a flat counter name) is one the scene owns. */
const isSceneOwned = (key: string) =>
  SCENE_OWNED.some((owned) =>
    owned.endsWith('.') ? key.startsWith(owned) : key === owned
  );

/** The `resources()` keys the restart check leaves out of the comparison with the first start: draw calls follow culling. */
const UNGATED = new Set(['calls']);

/**
 * The numbers the restart check compares, flat: every numeric `renderer.info.memory` counter (`uniformBuffers`,
 * `uniformBuffersSize`, `renderTargets`, `textures`, `programs`, `geometries`, `total`, ...), the pool sizes the engine
 * reports (`entities`, `sceneChildren`, `decals.*`, `effects.*`, `features.*`, the shadow slots, the lighting's registered
 * roots) and the live timers, frames and listeners the page holds (`live.*`, `debug/live-registry.ts`).
 */
export const flattenResources = (
  value: unknown,
  prefix = ''
): Record<string, number> => {
  const out: Record<string, number> = {};

  if (typeof value === 'number') {
    out[prefix] = value;
  } else if (Array.isArray(value)) {
    out[`${prefix}.length`] = value.length;
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      if (prefix === '' && UNGATED.has(key)) {
        continue;
      }

      Object.assign(
        out,
        flattenResources(inner, prefix === '' ? key : `${prefix}.${key}`)
      );
    }
  }

  return out;
};

/**
 * The counters one settled reading is judged by: `flattenResources` with `total` less `programsSize`. The program size is the
 * length of the generated shader text; it stepped by 19 bytes once, at the first restart, in every measurement
 * (`work/t-216/memstep.log`, `work/t-220/`), and is then constant, so it is gated apart: restarts 2 and 3 must equal
 * restart 1 (a later restart that grows the programs fails), and `total` is compared without it.
 */
export const gatedCounters = (reading: Record<string, unknown>) => {
  const flat = flattenResources(reading);

  flat.total = (flat.total ?? 0) - (flat.programsSize ?? 0);

  return flat;
};

/**
 * The keys of `round` that differ from `baseline`, as `key first -> now`. `entities` and `sceneChildren` are compared less the
 * live field items (they respawn at every turn end, `script:base/server/game.cs:1534`).
 */
export const growthOf = (
  baseline: Record<string, number>,
  round: Record<string, number>
) => {
  /** A reading's value for `key`, less the live items for the two counts that include them. */
  const less = (values: Record<string, number>, key: string) =>
    (values[key] ?? 0) -
    (key === 'entities' || key === 'sceneChildren' ? (values.items ?? 0) : 0);

  return [...new Set([...Object.keys(baseline), ...Object.keys(round)])]
    .filter(
      (key) => key !== 'items' && less(baseline, key) !== less(round, key)
    )
    .map(
      (key) =>
        `${key} ${String(less(baseline, key))} -> ${String(less(round, key))}`
    );
};

/**
 * Step 7: the local match's restart (`scene/reset`, the HUD button) returns the renderer's resources, and the page's timers,
 * frames and listeners (T-220). `plant` opens the page with `?leak`, which makes each restart leak one mesh with its own
 * material and geometry, one interval and one listener (`debug/planted-leak.ts`): the positive control, which must FAIL.
 */
export const memoryStep = async (
  url: string,
  launchArgs: string[],
  add: (n: number, name: string, ok: boolean, detail: string) => void,
  options: { readonly plant?: boolean; readonly reload?: boolean } = {}
) => {
  // Another edit to the sources reloads the dev page and loses `window.botzin` (the same cause `mvpSteps` retries on): the
  // measurement starts again from a fresh page, up to twice more.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await measureRestarts(url, launchArgs, add, options);

      return;
    } catch (error) {
      const reloaded =
        error instanceof Error &&
        /reading '(?:resources|match|live)'|page reloaded/u.test(error.message);

      if (!reloaded || attempt >= 2) {
        throw error;
      }

      log(
        `restart check: the page reloaded; trying again (${String(attempt + 1)})`
      );
    }
  }
};

/** One run of the restart measurement on a fresh page. */
const measureRestarts = async (
  url: string,
  launchArgs: string[],
  add: (n: number, name: string, ok: boolean, detail: string) => void,
  options: { readonly plant?: boolean; readonly reload?: boolean }
) => {
  const browser = createBrowser({ launchArgs });
  /**
   * Advances the match until the counters stop changing with every field item the rules allow alive, then returns them flat.
   * T-242: a start gains one item per turn end (about every 10 s, 2461 ticks for the fourth) until the match's field-item limit (`window.botzin.match.maxItems`, T-252). The old
   * loop compared the raw text, which never stayed equal, so it ran to its 40-reading cap and returned the last reading: it
   * fell just before the fourth spawn, or on it (3 items in most rounds, 4 and a live timeout in one:
   * `work/t-226-val/restart.log`). Now the reading is taken at a defined point (the gated counters equal for 4 readings,
   * with every item alive), and a match that never gets there fails instead of returning an unsettled reading.
   */
  const settle = async (flush = false) => {
    let previous = '';
    let equal = 0;
    let limit = 0;

    for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt += 1) {
      await browser.evaluate('window.botzin.match.advance(1000)');
      await Bun.sleep(1000);
      // T-153 (orchestrator-approved, 2026-11-08): field items respawn at every turn end
      // (`script:base/server/game.cs:339`, `:1534-1540`), so their count is read beside the resources.
      const reading = await browser.evaluate<Record<string, unknown>>(READING);

      if (reading === undefined) {
        throw new Error(
          'restart check: the page returned no resources reading'
        );
      }
      // Only the gated numbers decide whether the match is still moving: the shadow slots' float centres and the draw calls
      // change at every reading (T-242, `work/t-242/diag2.log`), so comparing the raw text never settled and the cap
      // returned whatever reading came last.
      const counters = gatedCounters(reading);
      const now = JSON.stringify(counters);
      const items = counters.items ?? 0;
      const { maxItems } = reading;

      // T-252: the limit is the running match's own (`fieldItems.maxItems` of its content, `$Game::MaxItems`).
      if (typeof maxItems !== 'number') {
        throw new Error(
          'restart check: the match reports no field-item limit (window.botzin.match.maxItems)'
        );
      }

      equal = now === previous ? equal + 1 : 0;
      previous = now;
      limit = maxItems;

      if (equal >= 4 && items >= maxItems) {
        if (!flush) return reading;

        // T-390: the cache keeps unleased templates across scenes on purpose; the baseline is read after it is flushed.
        await browser.evaluate('window.botzin.gpu.flush()');
        await Bun.sleep(500);

        return (
          (await browser.evaluate<Record<string, unknown>>(READING)) ?? reading
        );
      }
    }

    throw new Error(
      `restart check: the match did not settle at ${String(limit)} field items in ${String(SETTLE_ATTEMPTS)} readings; last gated counters ${previous}`
    );
  };

  try {
    await browser.run([
      'open',
      `${url}?match&bots=${String(BOTS_PER_PLAYER)}&debug${options.plant === true ? '&leak' : ''}`
    ]);
    await waitFor(browser, READY_WITH_RESOURCES, 'the local match');
    const first = await settle(options.reload === true);
    const rounds: Record<string, unknown>[] = [];

    // T-170 (orchestrator-approved, 2026-11-09): three restarts, so a growth after the one-time item template upload
    // below still shows as a difference between two later restarts.
    for (let restart = 0; restart < 3; restart += 1) {
      if (options.reload === true) {
        // T-379: the whole scene again through the engine's `loadScene` (the match is exclusive: the old scene is
        // disposed first), instead of the match's own restart.
        const outcome = await browser.evaluate<string>(
          'window.botzin.reloadScene()'
        );

        if (outcome !== 'ready') {
          throw new Error(
            `scene reload check: loadScene ended ${String(outcome)}, not ready`
          );
        }

        await waitFor(browser, READY_WITH_RESOURCES, 'the reloaded match');
      } else {
        await browser.evaluate(
          "document.querySelector('[data-testid=hud-reset]').click()"
        );
        await Bun.sleep(500);
      }

      rounds.push(await settle(options.reload === true));
    }

    // T-170: the item model template (`loadItemModel`, `match-model.ts`) owns geometries, textures, programs and uniform
    // buffers shared by every item clone; the GPU uploads them on the first item's draw and caches them for the engine's
    // life. When the first start has no live item (they appear at a turn end, `respawnItems`, `game.cs:1534`), the baseline
    // may step up once, in the first round with a live item; every other round must equal it exactly, so a growth per
    // restart still fails. With items live at the first start (4 in `work/t-220/`), nothing is allowed.
    /** A reading's counters without the program text size, which is gated between restarts below. */
    const comparable = (reading: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(gatedCounters(reading)).filter(
          ([key]) =>
            key !== 'programsSize' &&
            (options.reload !== true || isSceneOwned(key))
        )
      );
    let baseline = comparable(first);
    let templateSeen = (baseline.items ?? 0) > 0;
    const growth: string[][] = [];

    for (const round of rounds) {
      const flat = comparable(round);
      let differences = growthOf(baseline, flat);

      if (differences.length > 0 && !templateSeen && (flat.items ?? 0) > 0) {
        templateSeen = true;
        baseline = flat;
        differences = [];
      }

      templateSeen ||= (flat.items ?? 0) > 0;
      growth.push(differences);
    }

    // The program text size: no growth after the first restart.
    const sizes = rounds.map((round) => gatedCounters(round).programsSize ?? 0);

    growth.push(
      sizes.flatMap((size) =>
        size === sizes[0]
          ? []
          : [`programsSize ${String(sizes[0])} -> ${String(size)}`]
      )
    );

    const keys = [
      'uniformBuffers',
      'uniformBuffersSize',
      'renderTargets',
      'textures',
      'programs',
      'geometries',
      'total',
      'programsSize',
      'live.listeners',
      'live.intervals',
      'live.timeouts',
      'live.frames',
      'entities',
      'sceneChildren',
      'registered'
    ];
    /** One line of the counters the task names, for a round. */
    const line = (round: Record<string, unknown>) => {
      const flat = gatedCounters(round);

      return keys.map((key) => `${key}=${String(flat[key])}`).join(' ');
    };

    // Every counter that differs from the first start in any restart, with its value at each: `key first | r1 | r2 | r3`.
    const readings = [first, ...rounds].map((reading) =>
      gatedCounters(reading)
    );
    const changed = [...new Set(readings.flatMap((flat) => Object.keys(flat)))]
      .filter((key) =>
        readings.some((flat) => flat[key] !== readings[0]?.[key])
      )
      .map(
        (key) =>
          `${key} ${readings.map((flat) => String(flat[key])).join(' | ')}`
      );
    const ok = growth
      // The program text size is not gated on a reload (the new scene's shaders are generated again); every other counter is (T-390).
      .slice(0, options.reload === true ? rounds.length : undefined)
      .every((differences) => differences.length === 0);

    add(
      7,
      options.reload === true
        ? 'after the match is loaded again through loadScene and the GPU content cache is flushed, the renderer memory, the uniform groups, the pool sizes, sceneChildren and the live timers and listeners return to the first-load values, and no template is built again'
        : 'after a match restart the renderer memory, the pool sizes and the live timers and listeners return to the first-start values',
      ok,
      `counters that differ from the first start (first | restart 1 | restart 2 | restart 3): ${changed.length === 0 ? 'none' : changed.join('; ')}${ok ? '' : `; items per reading ${readings.map((flat) => String(flat.items)).join(' | ')}`}; first start [${line(first)}], restart 1 [${line(rounds[0] ?? {})}], restart 2 [${line(rounds[1] ?? {})}], restart 3 [${line(rounds[2] ?? {})}]; growth per restart ${JSON.stringify(growth.slice(0, 3))}, program text growth after restart 1 ${JSON.stringify(growth[3])}; ${String(Object.keys(comparable(first)).length)} counters compared (total is less programsSize); full first start ${JSON.stringify(first)} (local match: a match over the network has no restart, scenes/match/scene.ts reset)`
    );
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }
};

/** Runs the MVP oracle against `url` and returns the steps in order. */
export const mvpSteps = async (
  url: string,
  launchArgs: string[],
  relayUrl: string
) => {
  const steps: MvpStep[] = [];
  /** Records one step. */
  const add = (n: number, name: string, ok: boolean, detail: string) => {
    steps.push({ detail, n, name, ok });
  };

  try {
    await playMatch(url, launchArgs, relayUrl, add).catch(
      async (error: unknown) => {
        // A dev-server reload (another edit to the sources) loses the page state: one more try, from a fresh room.
        if (
          error instanceof Error &&
          error.message.startsWith('page reloaded') &&
          steps.length === 0
        ) {
          log(`${error.message}; retrying once`);
          await playMatch(url, launchArgs, relayUrl, add);

          return;
        }

        throw error;
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    for (let n = 1; n <= 6; n += 1) {
      if (!steps.some((step) => step.n === n)) {
        add(n, 'the two-browser match ran', false, `harness error: ${message}`);
      }
    }
  }

  try {
    await memoryStep(url, launchArgs, add);
  } catch (error) {
    add(
      7,
      'the restart memory check ran',
      false,
      `harness error: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  return steps.toSorted((a, b) => a.n - b.n);
};
