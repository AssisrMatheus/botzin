// T-552 round 2: the look check across a change. One Modern sandbox match on a manual clock, the owner's graphics
// (every setting medium, Texture quality ultra, a fixed 0.87 render scale), posed in six states through the debug
// seam and the sandbox's simulation commands: idle, a shot in flight, an explosion, a bot half faded in a teleport (its
// projected shadow in view), a respawned bot, and the camera under water after a deep-water death. Each state is drawn
// from a fixed camera placed off its subject, settled over a fixed number of frames, and read back through
// `match.capture` at a fixed water clock (the T-091 read-back), so two checkouts on the same simulation show the same
// state. `--app` serves another checkout's game app (the reference build), so one harness captures both sides.
//
//   bun run e2e/look-pairs.ts --out <dir> [--app <apps/game of a checkout>] [--only idle,shot,...] [--timeout 1500]
//
// Writes `<out>/<state>.png`, `<out>/<state>.rgba` and `<out>/states.json` (the subject, camera and tick of each state).
// Compare two outputs with `pnpm --filter @botzin/frame-compare start compare|cells`, and view every frame.
// Dev server only (the match loads the original terrain from `work/`, spec: docs/specs/release/versions.md#static-release-staging).
// spec: docs/architecture/validation.md
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Browser, createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { encodePng } from './map-capture.ts';
import { gamePageUrl } from './page-url.ts';

await enterHarness('look-pairs', 1500);

const HERE = fileURLToPath(new URL('../', import.meta.url));
const BOOT_TIMEOUT_MS = 180_000;
const POLL_MS = 200;
/** The water clock every read-back draws at, in seconds (as `readback.ts`). */
const WATER_SECONDS = 12.5;
/** Bytes per page-to-script transfer (binary); base64 inflates it by a third. */
const CHUNK = 600_000;
/** Frames drawn after the graphics change, before the first state (the features settle; `fix-b` used 240). */
const SETTLE_FRAMES = 240;
/** Frames drawn from the fixed camera before the read-backs (the temporal history converges on the still state). */
const STATE_FRAMES = 90;
/** Read-backs per state; the last is kept (the first ones settle the skinned bots, `readback.ts` keeps the third). */
const READBACKS = 8;
/** Simulated milliseconds per step; each step draws one frame. */
const STEP_MS = 32;
/** world_1's river block (`foot-ground.ts` `WORLD_1_WATER_BOX`): surface height and extent, Torque metres. */
const WATER = { surface: -6.7925 + 50, x: [-112, 400], y: [-592, -80] };
const MATCH =
  '?match&type=sandbox&debug&clock=manual&map=world_1&difficulty=novice&roster=Bot01Shape,Bot02Shape&bots=2&script=fire&aim=enemy&shots=1000';
const READY =
  "window.botzin?.match !== undefined && window.botzin?.sim !== undefined && window.botzin?.graphics !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

/** The states, in the order one page poses them; `teleport` takes a page of its own (TeleportGun seats). */
const STATES = [
  'idle',
  'shot',
  'explosion',
  'respawn',
  'underwater',
  'teleport'
] as const;

type State = (typeof STATES)[number];

/** A `--name value` argument. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index < 0 ? undefined : process.argv[index + 1];
};

const app = resolve(arg('app') ?? HERE);
const out = resolve(arg('out') ?? join(HERE, '../../work/look-pairs'));
const only = new Set(
  (arg('only') ?? STATES.join(',')).split(',').filter(Boolean)
);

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

/** Starts `astro dev` in `app` with the e2e config and waits until it answers. */
const startServer = async () => {
  const port = freePort();
  // The Vite cache template lives beside this checkout's modules; another checkout keeps its own default cache.
  const cache = app === resolve(HERE) ? devCache(port) : undefined;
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
        cwd: app,
        env: {
          ...process.env,
          ...cache?.env,
          ASTRO_TELEMETRY_DISABLED: '1'
        },
        stderr: 'ignore',
        stdout: 'ignore'
      }
    )
  );
  const url = gamePageUrl(port);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok)
        return {
          /** Stops the dev server. */
          stop: () => {
            child.kill();
          },
          url
        };
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(POLL_MS);
  }
  child.kill();
  throw new Error(`astro dev did not answer on ${url}`);
};

/** Polls a page expression until it is truthy. */
const waitFor = async (
  browser: Browser,
  expression: string,
  what: string,
  timeoutMs = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) return;
    await Bun.sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** Page code: draws `count` animation frames. */
const frames = (count: number) =>
  `(async () => { for (let i = 0; i < ${String(count)}; i += 1) await new Promise((r) => requestAnimationFrame(() => r())); return true; })()`;

/**
 * Page code: steps the simulation `STEP_MS` at a time, one drawn frame per step, until `until` (an expression over
 * `s`, the snapshot, and `e`, the events seen so far) holds or `max` steps ran; then `after` more steps. Returns the
 * steps, the tick and whether it held.
 */
const step = (until: string, max: number, after = 0) => `(async () => {
  const m = window.botzin.match;
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  window.__lp ??= { seen: new Set(), events: [] };
  const e = window.__lp.events;
  let held = false;
  let n = 0;
  const look = () => {
    const s = m.snapshot();
    for (const x of s.events) {
      if (window.__lp.seen.has(x.id)) continue;
      window.__lp.seen.add(x.id);
      e.push({ kind: x.event.kind, event: x.event, tick: m.frames().ticksRun });
    }
    return s;
  };
  for (; n < ${String(max)}; n += 1) {
    const s = look();
    if (${until}) { held = true; break; }
    m.advance(${String(STEP_MS)});
    await frame();
  }
  for (let k = 0; k < ${String(after)}; k += 1) { m.advance(${String(STEP_MS)}); await frame(); look(); }
  return { held, steps: n, tick: m.frames().ticksRun };
})()`;

/** Steps until `until` holds; throws when it never does. */
const stepTo = async (
  browser: Browser,
  until: string,
  what: string,
  max: number,
  after = 0
) => {
  const result = await browser.evaluate<{
    held: boolean;
    steps: number;
    tick: number;
  }>(step(until, max, after));

  if (result?.held !== true)
    throw new Error(`${what}: not reached in ${String(max)} steps`);

  return result;
};

/** A camera `distance` metres off `subject` (south-west and above), aimed at it, as a `match.camera` value. */
const cameraOn = (
  subject: readonly number[],
  distance = 9,
  height = 4,
  lift = 1
) => {
  const [x = 0, y = 0, z = 0] = subject;
  const eye = [x - distance * 0.7, y - distance * 0.7, z + height];
  const target = [x, y, z + lift];

  return `${eye.map((v) => v.toFixed(3)).join(',')};${target.map((v) => v.toFixed(3)).join(',')};70h`;
};

/** Places the fixed camera, settles the frame and reads it back `READBACKS` times; keeps the last. */
const shoot = async (
  browser: Browser,
  state: State,
  camera: string,
  details: Record<string, unknown>,
  record: Record<string, unknown>
) => {
  const refusal = await browser.evaluate<null | string>(
    `window.botzin.match.camera(${JSON.stringify(camera)})`
  );

  if (refusal !== null && refusal !== undefined)
    throw new Error(`${state}: camera refused: ${refusal}`);
  await browser.evaluate(frames(STATE_FRAMES));

  let size: [number, number] | undefined;

  for (let index = 0; index < READBACKS; index += 1) {
    await browser.evaluate(
      `(() => { window.__capSize = null; window.botzin.match.capture(${String(WATER_SECONDS)}).then((r) => { window.__cap = r.pixels; window.__capSize = [r.width, r.height]; }, (e) => { window.__capSize = String(e); }); return 1; })()`
    );
    await waitFor(browser, 'window.__capSize !== null', 'the capture');
    const read = await browser.evaluate<[number, number] | string>(
      'window.__capSize'
    );

    if (typeof read === 'string' || read === undefined)
      throw new Error(`${state}: capture failed: ${String(read)}`);
    size = read;
  }
  if (size === undefined) throw new Error(`${state}: no capture`);

  const [width, height] = size;
  const total = width * height * 4;
  const rgba = new Uint8Array(total);

  for (let from = 0; from < total; from += CHUNK) {
    const text = await browser.evaluate<string>(
      `(() => { const a = window.__cap.subarray(${String(from)}, ${String(from + CHUNK)}); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s); })()`
    );

    rgba.set(Buffer.from(text ?? '', 'base64'), from);
  }

  const rgb = new Uint8Array(width * height * 3);

  for (let pixel = 0; pixel < width * height; pixel += 1) {
    rgb[pixel * 3] = rgba[pixel * 4] ?? 0;
    rgb[pixel * 3 + 1] = rgba[pixel * 4 + 1] ?? 0;
    rgb[pixel * 3 + 2] = rgba[pixel * 4 + 2] ?? 0;
  }
  writeFileSync(join(out, `${state}.rgba`), rgba);
  writeFileSync(
    join(out, `${state}.png`),
    encodePng({ data: rgb, height, width })
  );
  record[state] = { camera, height, width, ...details };
  console.log(`LOOK ${state} ${JSON.stringify(details)}`);
};

/** Opens a sandbox match with the owner's Modern graphics and draws `SETTLE_FRAMES` frames. */
const openMatch = async (browser: Browser, url: string, query: string) => {
  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run(['open', `${url}${query}`]);
  await browser.run(['set', 'viewport', '1280', '720']);
  await waitFor(browser, READY, 'the sandbox match');
  const report = await browser.evaluate<unknown>(
    "(() => { const a = window.botzin.graphics.applyToAll('medium'); const b = window.botzin.graphics.setMany({ dynamicResolution: false, targetResolution: 0.87, textureQuality: 'ultra' }); return { a, b }; })()"
  );

  await browser.evaluate(frames(SETTLE_FRAMES));

  return report;
};

/** The living bots: id, life, opacity and position. */
const BOTS = `window.botzin.match.snapshot().entities.filter((x) => x.kind === 'bot').map((x) => ({ id: x.id, life: x.life, opacity: x.opacity, position: x.curr.position }))`;

type Bot = {
  id: number;
  life: string;
  opacity: number;
  position: [number, number, number];
};

/** The bots of the latest snapshot. */
const bots = async (browser: Browser) =>
  (await browser.evaluate<Bot[]>(BOTS)) ?? [];

/** The first page: idle, shot, explosion, respawn and under water, in that order. */
const runMain = async (
  browser: Browser,
  url: string,
  record: Record<string, unknown>
) => {
  record.graphics = await openMatch(browser, url, MATCH);

  if (only.has('idle')) {
    const [first] = await bots(browser);

    if (first === undefined) throw new Error('idle: no bot');
    await shoot(browser, 'idle', cameraOn(first.position, 12, 5), {}, record);
  }

  // The scripted seat fires; the projectile a few steps after it appears.
  const shot = await stepTo(
    browser,
    "s.entities.some((x) => x.kind === 'projectile')",
    'a shot',
    3000,
    4
  );
  const projectile = await browser.evaluate<null | number[]>(
    "window.botzin.match.snapshot().entities.find((x) => x.kind === 'projectile')?.curr.position ?? null"
  );

  if (only.has('shot')) {
    if (projectile === null || projectile === undefined)
      throw new Error('shot: the projectile left before the capture');
    await shoot(
      browser,
      'shot',
      cameraOn(projectile, 10, 3, 0),
      { projectile, tick: shot.tick },
      record
    );
  }

  // The explosion: a few steps after its event, so the fireball is up.
  const blast = await stepTo(
    browser,
    "e.some((x) => x.kind === 'explosion')",
    'an explosion',
    3000,
    3
  );
  const at = await browser.evaluate<null | number[]>(
    "(() => { const x = window.__lp.events.find((v) => v.kind === 'explosion'); const p = x?.event.position ?? x?.event.pos ?? null; return Array.isArray(p) ? p : null; })()"
  );
  const centre = at ?? projectile;

  if (only.has('explosion')) {
    if (centre === null || centre === undefined)
      throw new Error('explosion: no position');
    await shoot(
      browser,
      'explosion',
      cameraOn(centre, 14, 5, 1),
      { at: centre, tick: blast.tick },
      record
    );
  }

  if (only.has('respawn')) {
    const victim = (await bots(browser)).find((bot) => bot.life === 'alive');

    if (victim === undefined) throw new Error('respawn: no living bot');
    const killed = await browser.evaluate<string>(
      `window.botzin.sim.kill(${String(victim.id)})`
    );

    if (killed !== 'queued') throw new Error(`respawn: kill ${String(killed)}`);
    const back = await stepTo(
      browser,
      "e.some((x) => x.kind === 'spawned')",
      'a respawn',
      4000,
      20
    );
    const spawned = await browser.evaluate<null | number>(
      "window.__lp.events.filter((x) => x.kind === 'spawned').at(-1)?.event.botId ?? window.__lp.events.filter((x) => x.kind === 'spawned').at(-1)?.event.id ?? null"
    );
    const bot =
      (await bots(browser)).find((found) => found.id === spawned) ??
      (await bots(browser)).find((found) => found.id === victim.id);

    if (bot === undefined) throw new Error('respawn: the bot is gone');
    await shoot(
      browser,
      'respawn',
      cameraOn(bot.position),
      { bot: bot.id, opacity: bot.opacity, tick: back.tick },
      record
    );
  }

  if (only.has('underwater')) {
    const deep = await browser.evaluate<null | number[]>(`(() => {
      const box = ${JSON.stringify(WATER)};
      for (let x = box.x[0] + 4; x < box.x[1]; x += 4) {
        for (let y = box.y[0] + 4; y < box.y[1]; y += 4) {
          const g = window.botzin.match.simGround(x, y, box.surface + 5);
          if (g !== null && g < box.surface - 5) return [x, y, g];
        }
      }
      return null;
    })()`);

    if (deep === null || deep === undefined)
      throw new Error('underwater: no deep water');
    const swimmer = (await bots(browser)).find((bot) => bot.life === 'alive');

    if (swimmer === undefined) throw new Error('underwater: no living bot');
    const placed = await browser.evaluate<string>(
      `window.botzin.sim.placeBot(${String(swimmer.id)}, ${JSON.stringify([deep[0], deep[1], WATER.surface + 0.5])})`
    );

    if (placed !== 'queued')
      throw new Error(`underwater: place ${String(placed)}`);
    const drowned = await stepTo(
      browser,
      `s.entities.some((x) => x.id === ${String(swimmer.id)} && x.life !== 'alive')`,
      'a deep-water death',
      3000,
      20
    );
    const [x = 0, y = 0, ground = 0] = deep;
    const eyeZ = WATER.surface - 1.5;
    const camera = `${(x - 5).toFixed(3)},${(y - 5).toFixed(3)},${eyeZ.toFixed(3)};${x.toFixed(3)},${y.toFixed(3)},${Math.max(ground + 1, eyeZ - 2).toFixed(3)};70h`;
    const events = await browser.evaluate<string[]>(
      `window.__lp.events.filter((v) => v.tick >= ${String(drowned.tick - 400)}).map((v) => v.kind)`
    );

    await shoot(
      browser,
      'underwater',
      camera,
      { bot: swimmer.id, deep, events, tick: drowned.tick },
      record
    );
  }
};

/** The second page: TeleportGun seats; a bot half faded during its teleport, with its projected shadow. */
const runTeleport = async (
  browser: Browser,
  url: string,
  record: Record<string, unknown>
) => {
  await openMatch(browser, url, `${MATCH}&items=TeleportGun`);
  const fading = await stepTo(
    browser,
    "s.entities.some((x) => x.kind === 'bot' && x.opacity > 0.35 && x.opacity < 0.65)",
    'a half-faded bot',
    4000
  );
  const bot = (await bots(browser)).find(
    (found) => found.opacity > 0.35 && found.opacity < 0.65
  );

  if (bot === undefined) throw new Error('teleport: the fade moved on');
  await shoot(
    browser,
    'teleport',
    cameraOn(bot.position, 7, 6, 0),
    { bot: bot.id, opacity: bot.opacity, tick: fading.tick },
    record
  );
};

mkdirSync(out, { recursive: true });
const server = await startServer();
const record: Record<string, unknown> = { app, startedAt: new Date() };

try {
  const main = createBrowser({ realDisplay: true });

  try {
    if (
      ['idle', 'shot', 'explosion', 'respawn', 'underwater'].some((state) =>
        only.has(state)
      )
    )
      await runMain(main, server.url, record);
  } finally {
    await main.run(['close']).catch(() => '');
  }
  if (only.has('teleport')) {
    const second = createBrowser({ realDisplay: true });

    try {
      await runTeleport(second, server.url, record);
    } finally {
      await second.run(['close']).catch(() => '');
    }
  }
  writeFileSync(
    join(out, 'states.json'),
    `${JSON.stringify(record, undefined, 1)}\n`
  );
  console.log(`PASS look-pairs ${out}`);
} catch (error) {
  writeFileSync(
    join(out, 'states.json'),
    `${JSON.stringify(record, undefined, 1)}\n`
  );
  console.error(
    'FAIL look-pairs',
    error instanceof Error ? error.message : String(error)
  );
  process.exitCode = 1;
} finally {
  server.stop();
}
process.exit();
