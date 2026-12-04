// T-552: the stutter capture run. It plays the way the owner does: a guest enters the Classic menu, picks the onboarding
// screen's "Modern graphics", raises Texture quality to Ultra, creates a room, fills every other seat with Pro CPU seats
// and starts the match on the real clock and the real GPU. The guest's own seat fires by the debug build's scripted
// trigger (`script=fire&aim=enemy`, added to the launch entry with `debug`), so every seat takes its turns. The page's
// stutter capture (`src/debug/stutter-capture.ts`, `window.botzin.stutter`) records the whole match; nothing is logged to
// the console while it records. At the end the harness saves:
//
//   <out>/capture.jsonl   the capture's JSON lines (header, frames, events, inputs, marks, long frames, network, GPU)
//   <out>/console.json    the browser console and page errors
//   <out>/network.jsonl   every resource timing entry of the page (the capture keeps those inside its window only)
//   <out>/run.json        the run's settings, the adapter and the event counts
//
// Then run `bun run e2e/stutter-analyse.ts <out>/capture.jsonl` for the per-event report.
//
// The run FAILs on any WebGPU validation, out-of-memory or internal error, uncaptured device error or refused command
// buffer in the console or the page errors, and prints the first one (`webgpuErrorsOf`); it drains the bounded console
// buffer at every look so none scrolls out.
//
//   bun run e2e/stutter.ts --out <dir> [--seconds 420] [--port N] [--timeout 1500] [--mode room|teleport]
//
// `--mode teleport` (T-552): no Pro CPU teleported in 420 s of a room match, and simulation debug commands exist only in
// sandbox rooms, so this mode opens a sandbox match as the same Modern/Ultra guest instead. Every seat holds only the
// TeleportGun and fires it by the scripted trigger, so each turn is a teleport (fade out, move, fade in, the teleport
// burst). Every `KILL_EVERY_LOOKS` looks the harness kills the last living bot (`window.botzin.sim.kill`), so the run also
// holds deaths, destroys and the respawns that follow them.
// Dev server only (the match loads the original terrain from `work/`, spec: docs/specs/release/versions.md#static-release-staging).
// spec: docs/specs/game/scenes/validation.md#measurement
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Browser, createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';
import { webgpuErrorsOf } from './stutter-analysis.ts';

await enterHarness('stutter', 1500);

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 180_000;
const POLL_MS = 250;
/** How often the harness looks at the match while it plays (each look is a `mark` in the capture). */
const LOOK_EVERY_MS = 20_000;
/** The event kinds the owner named; the run reports how often each happened. */
const NAMED_EVENTS = [
  'weaponEquipped',
  'shotFired',
  'teleportEffect',
  'explosion',
  'killed',
  'destroyed',
  'itemAppeared',
  'boobyTrapExploded',
  'turnStarted'
] as const;

/**
 * The debug commands that cause an event kind the match did not produce by itself (`window.botzin.sim`, T-183): a kill
 * (then its `destroyed`), and a booby trap dropped on a bot so it picks it up at once. `bot` is the last living bot.
 */
const FORCED: readonly (readonly [string, string])[] = [
  ['killed', 'window.botzin.sim.kill(bot.id)'],
  [
    'boobyTrapExploded',
    "window.botzin.sim.spawnItemNear(bot.id, 'BoobyTrap', [0, 0, 0])"
  ]
];
/** How long the harness lets a forced event play out before the next. */
const FORCE_SETTLE_MS = 6000;

/** A `--name value` argument. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index < 0 ? undefined : process.argv[index + 1];
};

const seconds = Number(arg('seconds') ?? 420);
/** `room` (the owner's room match) or `teleport` (a sandbox match of TeleportGun seats with forced kills). */
const mode = arg('mode') ?? 'room';

if (mode !== 'room' && mode !== 'teleport')
  throw new Error(`--mode must be room or teleport, not ${mode}`);
/** In teleport mode, the harness kills the last living bot every this many looks. */
const KILL_EVERY_LOOKS = 2;
/** The teleport mode's sandbox match: two clients of two bots, TeleportGun only, every seat on the scripted trigger. */
const TELEPORT_MATCH =
  '?match&type=sandbox&debug&difficulty=novice&roster=Bot01Shape,Bot02Shape&bots=2&items=TeleportGun&script=fire&aim=enemy&shots=1000';
const out = resolve(arg('out') ?? join(ROOT, 'work', 'stutter', 'before'));

/** Reserves a free local port. */
const freePort = () => {
  const server = Bun.serve({
    /** Answers nothing; the server only holds the port while it is read. */
    fetch: () => new Response(),
    port: 0
  });
  const { port } = server;

  void server.stop(true);

  return port;
};

/** Starts `astro dev` with the e2e config (no file watcher) and waits until it answers. */
const startServer = async () => {
  const port = arg('port') === undefined ? freePort() : Number(arg('port'));
  const cache = devCache(port);
  const child = trackProcess(
    Bun.spawn(
      [
        'bun',
        'run',
        'dev',
        '--host',
        '127.0.0.1',
        '--ignore-lock',
        '--port',
        String(port),
        '--config',
        'e2e/astro.e2e.config.mjs'
      ],
      {
        cwd: APP,
        env: { ...process.env, ...cache.env, ASTRO_TELEMETRY_DISABLED: '1' },
        stderr: 'ignore',
        stdout: 'ignore'
      }
    )
  );
  const url = gamePageUrl(port);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return { port, url };
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(POLL_MS);
  }
  child.kill();
  throw new Error(`astro dev did not answer on ${url}`);
};

/** Waits in the page for a predicate (agent-browser's own wait). */
const until = (page: Browser, predicate: string, timeoutMs = 120_000) =>
  page.run(['wait', '--fn', predicate, '--timeout', String(timeoutMs)]);

/** Presses one visible, localized button by its accessible name. */
const click = (page: Browser, name: string) =>
  page.run(['find', 'role', 'button', 'click', '--name', name, '--exact']);

/** Logs one progress line. */
const say = (text: string) => {
  console.log(`STUTTER ${new Date().toISOString().slice(11, 19)} ${text}`);
};

/** The guest login, the onboarding "Modern graphics" choice, and Texture quality Ultra in the profile's graphics. */
const enterAsModernGuest = async (page: Browser, root: string) => {
  await page.run(['open', `${root}?debug`]);
  await page.run(['set', 'viewport', '1280', '720']);
  await until(
    page,
    "!!document.querySelector('[data-login-mode], [data-onboarding-choice], .classic-menu-frame')"
  );
  if (
    await page.evaluate<boolean>(
      "!!document.querySelector('[data-login-mode]')"
    )
  )
    await click(page, 'GUEST');
  await until(
    page,
    "!!document.querySelector('[data-onboarding-choice], .classic-menu-frame')"
  );
  if (
    await page.evaluate<boolean>(
      "!!document.querySelector('[data-onboarding-choice=modern]')"
    )
  )
    await page.run(['click', '[data-onboarding-choice=modern]']);
  await until(page, "!!document.querySelector('.classic-menu-frame')");
  // The onboarding saved the Modern experience in the profile's graphics record; Texture quality goes to Ultra there,
  // where the options screen saves it (`engine/player-graphics.ts`). The match reads it when its page loads.
  const graphics = await page.evaluate<null | Record<string, unknown>>(`(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('botzin.player.v1.') && name.endsWith('.graphics'));
    if (key === undefined) return null;
    const values = JSON.parse(localStorage.getItem(key) ?? '{}');
    values.textureQuality = 'ultra';
    localStorage.setItem(key, JSON.stringify(values));
    return values;
  })()`);

  if (graphics === null || graphics === undefined)
    throw new Error(
      'the onboarding saved no graphics record (Modern graphics was not chosen)'
    );
  say(`graphics ${JSON.stringify(graphics)}`);

  return graphics;
};

/** Creates a room, fills every free seat with a Pro CPU, and starts it with the debug switches in its launch entry. */
const createAndStartRoom = async (page: Browser) => {
  await click(page, 'NOVICE');
  await click(page, 'Create');
  await page.run([
    'find',
    'role',
    'textbox',
    'fill',
    `Stutter ${crypto.randomUUID().slice(0, 6)}`,
    '--name',
    'Name',
    '--exact'
  ]);
  await page.run(['click', '.classic-dialog button[aria-label="Create"]']);
  await until(page, '!!document.querySelector("[data-share-lobby]")');

  // Each Add CPU card opens its difficulty rows; Pro is the last row. The card leaves once its team is full.
  for (let added = 0; added < 12; added += 1) {
    const before = await page.evaluate<number>(
      "document.querySelectorAll('button[aria-haspopup=menu]').length"
    );

    if (before === 0) break;
    await page.run(['click', 'button[aria-haspopup=menu]']);
    await until(page, "!!document.querySelector('[role=menu] button')", 10_000);
    const chose = await page.evaluate<boolean>(`(() => {
      const row = [...document.querySelectorAll('[role=menu] button')].find((button) => button.textContent.trim() === 'Pro');
      row?.click();
      return row !== undefined;
    })()`);

    if (chose !== true) throw new Error('the Add CPU rows have no Pro row');
    await page.run(['wait', '1500']);
  }
  const cpus = await page.evaluate<number>(
    "document.body.innerText.split('\\n').filter((line) => /\\bPro\\b/.test(line)).length"
  );

  say(`room filled; lines naming Pro: ${String(cpus)}`);

  // The launch keeps its setup in the history entry (`pages/_match-navigation.ts`); the debug build reads `debug` (the
  // capture and `window.botzin`) and the scripted trigger for the guest's seat from it, exactly as a URL match would.
  await page.evaluate(`(() => {
    const push = history.pushState.bind(history);
    history.pushState = (state, title, url) => {
      if (state && typeof state.setupSearch === 'string') {
        const search = new URLSearchParams(state.setupSearch);
        search.set('debug', '');
        search.set('script', 'fire');
        search.set('aim', 'enemy');
        search.set('shots', '1000');
        state = { ...state, setupSearch: '?' + search.toString() };
      }
      return push(state, title, url);
    };
    return true;
  })()`);
  await click(page, 'Ready');
  await until(
    page,
    "document.querySelector('button[aria-label=Start]')?.disabled===false"
  );
  await click(page, 'Start');
};

/** Reads the whole capture, page by page, as JSON lines. */
const readCapture = async (page: Browser) => {
  const chunks: string[] = [];
  let from: null | number = 0;

  while (from !== null) {
    const result: undefined | { lines: string; next: null | number } =
      await page.evaluate(`window.botzin.stutter.dump(${String(from)}, 20000)`);

    if (result === undefined) throw new Error('the capture returned no page');
    chunks.push(result.lines);
    from = result.next;
  }

  return `${chunks.join('\n')}\n`;
};

/** The console lines kept for `console.json` (the run still counts every WebGPU fault past this many). */
const KEPT_CONSOLE = 2000;
/** Every console message drained so far (the first `KEPT_CONSOLE`), and the WebGPU faults among all of them. */
const consoleSeen = {
  first: undefined as string | undefined,
  kept: [] as unknown[],
  total: 0,
  webgpu: 0
};

/**
 * Reads and clears agent-browser's console buffer, which holds a bounded number of messages: drained at every look,
 * no WebGPU fault scrolls out unseen (T-552 round 2).
 */
const drainConsole = async (page: Browser) => {
  const raw = await page.run(['console', '--json']).catch(() => '{}');
  const parsed = JSON.parse(raw) as {
    data?: { messages?: { text?: unknown }[] };
  };
  const messages = parsed.data?.messages ?? [];
  const faults = webgpuErrorsOf(messages);

  await page.run(['console', '--clear']).catch(() => undefined);
  consoleSeen.total += messages.length;
  consoleSeen.webgpu += faults.count;
  consoleSeen.first ??= faults.first;
  for (const message of messages) {
    if (consoleSeen.kept.length >= KEPT_CONSOLE) break;
    consoleSeen.kept.push(message);
  }
};

/** Counts the named game events in the JSON lines. */
const countEvents = (jsonl: string) => {
  const counts: Record<string, number> = {};

  for (const line of jsonl.split('\n')) {
    if (!line.includes('"k":"event"')) continue;
    const kind = (JSON.parse(line) as { kind?: string }).kind ?? '?';

    counts[kind] = (counts[kind] ?? 0) + 1;
  }

  return counts;
};

const server = await startServer();
// `--enable-precise-memory-info`: `performance.memory` moves with every allocation, so a heap drop marks a collection.
const page = createBrowser({
  extraArgs: ['--enable-precise-memory-info'],
  onboarded: false,
  realDisplay: true
});
const startedAt = new Date().toISOString();

try {
  await mkdir(out, { recursive: true });
  const graphics = await enterAsModernGuest(page, server.url);

  if (mode === 'teleport') {
    await page.run(['open', `${server.url}${TELEPORT_MATCH}`]);
  } else {
    await createAndStartRoom(page);
  }
  await until(
    page,
    'window.botzin?.match !== undefined && window.botzin?.stutter !== undefined',
    BOOT_TIMEOUT_MS
  );
  const setup = await page.evaluate<Record<string, unknown>>(`(() => {
    const search = new URLSearchParams(history.state?.setupSearch ?? '');
    const snapshot = window.botzin.match.snapshot();
    return {
      href: location.href,
      roster: JSON.parse(search.get('roster') ?? '[]'),
      textureQuality: typeof window.botzin.textures?.quality === 'function' ? window.botzin.textures.quality() : null,
      stored: Object.entries(localStorage).filter(([k]) => k.endsWith('.graphics')).map(([, v]) => JSON.parse(v))[0] ?? null,
      bots: snapshot?.entities.filter((e) => e.kind === 'bot').length ?? 0
    };
  })()`);

  say(`match ready: ${JSON.stringify(setup).slice(0, 600)}`);
  await drainConsole(page);
  await page.evaluate("window.botzin.stutter.start('before')");
  say(`recording ${String(seconds)} s`);

  const endAt = Date.now() + seconds * 1000;
  let looks = 0;

  while (Date.now() < endAt) {
    await Bun.sleep(Math.min(LOOK_EVERY_MS, endAt - Date.now()));
    looks += 1;
    if (mode === 'teleport' && looks % KILL_EVERY_LOOKS === 0) {
      const killed = await page.evaluate<string>(`(() => {
        const bot = window.botzin.sim?.bots().filter((found) => found.life === 'alive').at(-1);
        if (bot === undefined) return 'no living bot';
        window.botzin.stutter.mark('harness kill', { botId: bot.id });
        return String(window.botzin.sim.kill(bot.id));
      })()`);

      say(`kill ${String(killed)}`);
    }
    const look = await page.evaluate<Record<string, unknown>>(`(() => {
      window.botzin.stutter.mark('harness look');
      const hud = window.botzin.match.snapshot()?.hud;
      return { ...window.botzin.stutter.status(), round: hud?.roundNum, turn: hud?.turnNum, winner: hud?.winnerTeam };
    })()`);

    say(`look ${JSON.stringify(look)}`);
    await drainConsole(page);
  }

  // Events no seat caused in the timed window are caused once by debug command, each marked, with time to settle.
  const seen = await page.evaluate<string[]>(
    '[...new Set(window.botzin.net.events().map((e) => e.kind))]'
  );
  const forced: string[] = [];

  for (const [kind, command] of FORCED) {
    if (seen?.includes(kind) === true) continue;
    const result = await page.evaluate<string>(`(() => {
      // Only a sandbox room's match takes simulation debug commands (scenes/match/debug-seam.ts, simDebug).
      if (window.botzin.sim === undefined) return 'not forced: this room has no simulation debug commands (sandbox rooms only)';
      const bots = window.botzin.sim.bots().filter((bot) => bot.life === 'alive');
      const bot = bots.at(-1);
      if (bot === undefined) return 'no living bot';
      window.botzin.stutter.mark('harness force ${kind}', { botId: bot.id });
      return String(${command});
    })()`);

    forced.push(`${kind}: ${String(result)}`);
    say(`forced ${kind}: ${String(result)}`);
    await Bun.sleep(FORCE_SETTLE_MS);
  }
  await page.evaluate("window.botzin.stutter.mark('harness stop')");
  await page.evaluate('window.botzin.stutter.stop()');
  const capture = await readCapture(page);
  const counts = countEvents(capture);
  const missing = NAMED_EVENTS.filter((kind) => (counts[kind] ?? 0) === 0);

  await writeFile(join(out, 'capture.jsonl'), capture);
  const network = await page.evaluate<unknown[]>(
    "performance.getEntriesByType('resource').map((e) => ({ name: e.name, initiator: e.initiatorType, start: e.startTime, ms: e.duration, transfer: e.transferSize, decoded: e.decodedBodySize, status: e.responseStatus }))"
  );

  await writeFile(
    join(out, 'network.jsonl'),
    `${(network ?? []).map((entry) => JSON.stringify(entry)).join('\n')}\n`
  );
  await drainConsole(page);
  const errors = await page.run(['errors', '--json']).catch(() => '{}');
  const pageErrors = webgpuErrorsOf(
    (
      JSON.parse(errors) as {
        data?: { errors?: { text?: unknown }[] };
      }
    ).data?.errors ?? []
  );

  await writeFile(
    join(out, 'console.json'),
    JSON.stringify(
      {
        console: {
          messages: consoleSeen.kept,
          total: consoleSeen.total,
          webgpuErrors: consoleSeen.webgpu
        },
        errors: JSON.parse(errors) as unknown
      },
      null,
      1
    )
  );
  await writeFile(
    join(out, 'run.json'),
    JSON.stringify(
      {
        counts,
        endedAt: new Date().toISOString(),
        graphics,
        missing,
        mode,
        seconds,
        setup,
        startedAt
      },
      null,
      1
    )
  );
  say(`events ${JSON.stringify(counts)}`);
  if (missing.length > 0) say(`never happened: ${missing.join(', ')}`);
  const webgpuErrors = consoleSeen.webgpu + pageErrors.count;

  say(
    `console ${String(consoleSeen.total)} messages, WebGPU errors ${String(webgpuErrors)}`
  );
  // A WebGPU validation error, a refused command buffer or an uncaptured device error fails the run: the frames it
  // drops look like pacing, not like errors (T-552 round 2).
  if (webgpuErrors > 0)
    throw new Error(
      `${String(webgpuErrors)} WebGPU errors in the console; the first: ${(consoleSeen.first ?? pageErrors.first ?? '').slice(0, 600)}`
    );
  console.log(`PASS stutter ${out}`);
} catch (error) {
  console.error(
    'FAIL stutter',
    error instanceof Error ? error.message : String(error)
  );
  // What was recorded is kept even when a later step failed.
  try {
    await page.evaluate('window.botzin?.stutter?.stop()');
    await writeFile(
      join(out, 'capture.partial.jsonl'),
      await readCapture(page)
    );
    console.error(`kept ${join(out, 'capture.partial.jsonl')}`);
  } catch {
    // No capture on the page.
  }
  await page
    .run(['screenshot', join(out, 'failure.png')])
    .catch(() => undefined);
  process.exitCode = 1;
} finally {
  await page.run(['close']).catch(() => undefined);
}
process.exit();
