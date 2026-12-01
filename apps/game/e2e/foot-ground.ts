// T-532: how far the port's drawn feet are from the drawn ground. For each spot of `work/t-531/spots.json` (map, Torque
// position, yaw, slope, surface) the harness places a bot (`window.botzin.sim.placeBot`), turns it to the spot's yaw with
// the mouse as `map-capture.ts` does, lets it settle, then reads `window.botzin.match.footGround(id)`
// (`src/debug/foot-ground.ts`): the lowest skinned vertex of each foot, the drawn ground under it (terrain level of
// detail, interiors, statics) and the simulation's ground under it (its ray over terrain and statics, and the terrain
// alone). It prints one row per spot and writes a side-on frame with the camera level with the ground, to
// `work/t-531/port/<spot id>.png` (the ids are `<map>-<kind>-<n>`), and every reading to `work/t-531/port/foot-ground.json`.
//
//   bun apps/game/e2e/foot-ground.ts [--map <map>] [--only <spot id>] [--limit <metres>] [--sunk <metres>] [--out <dir>]
//     [--timeout <s>]
//
// The last line is `PASS|FAIL foot-ground ...`: PASS when every spot was measured and every planted foot (the one whose
// sole vertex is nearest the ground under it) is within `--limit` (default 0.05 m) of the drawn ground. The gap is measured, not fixed here (T-534, T-535).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { waitFrames } from './frames.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match?.footGround !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** The frame size: the original's render size (`prefs.cs` 800x600, as `map-capture.ts`). */
const VIEW = { height: 600, width: 800 } as const;
/** Sim time a placed bot gets to fall and settle before it is read, milliseconds. */
const SETTLE_MS = 2500;
/** The side camera: metres from the bot, height over the ground under the bot, horizontal field of view. */
const CAMERA = { distance: 4.5, fov: 35, height: 0.1 } as const;
/** How far the second, distant reading's eye is from the bot, metres (terrain level of detail). */
const FAR = 80;
/** The default gap limit, metres. */
const LIMIT = 0.05;
/** The default deepest a planted sole may be drawn under the drawn ground, metres (T-534's Done-when). */
const SUNK = 0.02;

/** One foot of `match.footGround`. */
type Foot = null | {
  collisionGround: null | number;
  collisionTerrain: null | number;
  drawnGround: null | number;
  drawnSurface: string;
  lowest: [number, number, number];
  nearest: null | {
    collisionClearance: number;
    collisionGround: number;
    drawnClearance: null | number;
    drawnGround: null | number;
    point: [number, number, number];
  };
  vertices: number;
};

/** `match.footGround`. */
type Reading =
  | {
      bodyLowest: [number, number, number];
      drawnOrigin: [number, number, number];
      left: Foot;
      originCollisionGround: null | number;
      originCollisionTerrain: null | number;
      originDrawnGround: null | number;
      originDrawnSurface: string;
      right: Foot;
      skinnedMeshes: string[];
    }
  | { error: string };

/** One spot of `spots.json`. */
type Spot = {
  id: string;
  /** Why a listed spot is not measured (spots are never renamed; a replacement is appended). */
  invalid?: string;
  map: string;
  position: [number, number, number];
  slope: number;
  surface: string;
  yaw: number;
};

/** A command-line flag's value. */
const flag = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);

  return at === -1 ? undefined : process.argv[at + 1];
};

/** A port that is free now. */
const freePort = () => {
  const server = Bun.serve({
    /** Answers nothing: the server only reserves a port. */
    fetch: () => new Response(),
    port: 0
  });
  const { port } = server;

  void server.stop(true);

  return port;
};

/** Starts `astro dev` (the e2e config) and waits until it answers. */
const startServer = async () => {
  const port = freePort();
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
        stderr: 'pipe',
        stdout: 'pipe'
      }
    )
  );
  const url = gamePageUrl(port);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) {
        return {
          /** Stops the server and its cache. */
          stop: () => {
            child.kill();
            cache.remove();
          },
          url
        };
      }
    } catch {
      // Not listening yet.
    }

    await Bun.sleep(POLL_MS);
  }

  child.kill();
  throw new Error(`astro dev did not answer on ${url}`);
};

/** Polls a page expression until it is truthy. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) return;

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Wraps an angle into -pi..pi. */
const wrap = (angle: number) => {
  let a = angle % (2 * Math.PI);

  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;

  return a;
};

/** Formats a number or null to `digits` decimals. */
const num = (value: null | number | undefined, digits = 3) =>
  value === null || value === undefined ? '-' : value.toFixed(digits);

/** A foot's gap: its sole vertex nearest the ground, to the drawn ground (metres); null when missing. */
const drawnGap = (foot: Foot) => foot?.nearest?.drawnClearance ?? null;

/** The same vertex's gap to the simulation's ground. */
const collisionGap = (foot: Foot) => foot?.nearest?.collisionClearance ?? null;

/** The lowest vertex's height over the drawn ground under it. */
const lowestGap = (foot: Foot) =>
  foot?.drawnGround === null || foot?.drawnGround === undefined
    ? null
    : foot.lowest[2] - foot.drawnGround;

/** The planted foot: the one nearer the ground. */
const planted = (left: Foot, right: Foot) => {
  if (left === null) return right;
  if (right === null) return left;

  return (drawnGap(left) ?? Infinity) <= (drawnGap(right) ?? Infinity)
    ? left
    : right;
};

/**
 * The side-on camera for a bot at `position` facing Torque yaw `yaw` (forward = sin, cos), on ground `ground`: the eye
 * `CAMERA.distance` to its side, `CAMERA.height` over the ground under the bot, aimed level at the bot. The side (right,
 * left, then 20 and 40 degrees off them) is the first whose sight line clears the simulation's ground by 2 cm at 12
 * samples (`match.simGround`); when none does, the clearest side with the eye raised until it clears. Runs in the page.
 */
const sideCameraExpression = (
  position: readonly number[],
  yaw: number,
  ground: number
) => `(() => {
  const [x, y] = ${JSON.stringify(position)};
  const yaw = ${String(yaw)};
  const ground = ${String(ground)};
  const D = ${String(CAMERA.distance)};
  const z = ground + ${String(CAMERA.height)};
  const offsets = [90, -90, 70, -70, 110, -110, 50, -50, 130, -130];
  let best = null;
  for (const degrees of offsets) {
    const a = yaw + (degrees * Math.PI) / 180;
    const ex = x + Math.sin(a) * D;
    const ey = y + Math.cos(a) * D;
    let need = 0;
    for (let i = 1; i <= 12; i += 1) {
      const f = i / 12;
      const g = window.botzin.match.simGround(x + (ex - x) * f, y + (ey - y) * f, z + 2);
      if (g === null) continue;
      // The sight line at f runs from the target (z) to the eye (z + lift); the lift that clears g by 2 cm here.
      const lift = (g + 0.02 - z) / f;
      need = Math.max(need, lift);
    }
    if (best === null || need < best.need) best = { degrees, ex, ey, need };
    if (need <= 0) break;
  }
  const ez = z + Math.max(0, best.need);
  const f = (v) => v.toFixed(3);
  return { degrees: best.degrees, lift: Math.max(0, best.need), view: f(best.ex) + ',' + f(best.ey) + ',' + f(ez) + ';' + f(x) + ',' + f(y) + ',' + f(z) + ';${String(CAMERA.fov)}h' };
})()`;

/** Measures every spot of one map; the page is opened again when a placement fails (a bot lost to lava, a turn change). */
const measureMap = async (
  map: string,
  spots: Spot[],
  url: string,
  out: string
) => {
  const browser = createBrowser({});
  const rows: unknown[] = [];
  /** Feeds the manual clock `ms` in steps of at most 32. */
  const step = async (ms: number) => {
    for (let left = ms; left > 0; left -= 32) {
      await browser.evaluate(
        `window.botzin.match.advance(${String(Math.min(32, left))})`
      );
    }
  };
  /** Evaluates a page expression whose value must exist. */
  const need = async <T>(expression: string) => {
    const value = await browser.evaluate<T>(expression);

    if (value === undefined)
      throw new Error(`the page gave nothing for ${expression}`);

    return value;
  };
  /** A bot's position, stored yaw, life and animation state. */
  const pose = (id: number) =>
    need<null | {
      body: unknown;
      life: string;
      p: number[];
      prev: number[];
      yaw: number;
    }>(
      `(() => { const s = window.botzin.match.snapshot(); const b = s?.entities.find((e) => e.kind === 'bot' && e.id === ${String(id)}); return b === undefined ? null : { life: b.life, p: b.curr.position, prev: b.prev.position, yaw: b.curr.yaw, body: { alpha: s.alpha, sequence: b.bodySequence, position: b.bodyPosition, blend: b.bodyBlend, timeScale: b.bodyTimeScale } }; })()`
    );
  /** Opens the map's sandbox match and returns the measured bot and the other one. */
  const open = async () => {
    await browser.run([
      'open',
      `${url}?match&type=sandbox&debug&clock=manual&map=${map}&scenario=${encodeURIComponent(JSON.stringify({ turnClient: 0 }))}`
    ]);
    await waitFor(browser, READY, `${map}: the match to be ready`);

    for (let i = 0; i < 60; i += 1) {
      await browser.evaluate('window.botzin.match.advance(250)');
      await Bun.sleep(60);

      if (
        (await browser.evaluate<string>(
          'window.botzin.match.cameraState().modePhase'
        )) === 'active'
      )
        break;
    }

    const bots = await browser.evaluate<{ client: number; id: number }[]>(
      'window.botzin.sim.bots()'
    );
    const admin = await browser.evaluate<null | number>(
      'window.botzin.match.snapshot()?.hud.clients.find((c) => c.isAdmin)?.id ?? null'
    );
    const me =
      bots?.find((b) => b.client === admin)?.id ??
      bots?.find((b) => b.client === 0)?.id ??
      bots?.[0]?.id;

    if (me === undefined) throw new Error(`${map}: no bot`);

    await browser.evaluate(
      "document.querySelectorAll('[data-testid^=hud]').forEach((e) => e.style.setProperty('visibility', 'hidden'))"
    );

    return { me, other: bots?.find((b) => b.id !== me)?.id };
  };
  /** Places, turns and settles the bot on a spot; the settled pose and its drift, or why it failed. */
  const place = async (
    spot: Spot,
    me: number,
    other: number | undefined
  ): Promise<
    | { drift: number; settled: NonNullable<Awaited<ReturnType<typeof pose>>> }
    | { error: string }
  > => {
    const [x, y, z] = spot.position;
    const forward = [Math.sin(spot.yaw), Math.cos(spot.yaw)] as const;

    // The other bot waits 25 m ahead of the spot, off the side-on frame, high enough to fall onto whatever is there.
    if (other !== undefined) {
      await browser.evaluate(
        `window.botzin.sim.placeBot(${String(other)}, ${JSON.stringify([x + forward[0] * 25, y + forward[1] * 25, z + 25])})`
      );
    }

    await browser.evaluate(
      `window.botzin.sim.placeBot(${String(me)}, ${JSON.stringify([x, y, z + 0.5])})`
    );
    await step(64);

    // The port stores yaw counter-clockwise (`map-capture.ts` `portYaw`): the stored yaw of Torque `yaw` is `-yaw`.
    for (let turn = 0; turn < 40; turn += 1) {
      const now = await pose(me);

      if (now === null) break;

      const d = wrap(now.yaw + spot.yaw);

      if (Math.abs(d) < 1e-3) break;

      const dx = Math.round(d / 0.005);

      await browser.evaluate(
        `window.dispatchEvent(new MouseEvent('mousemove', { movementX: ${String(dx === 0 ? Math.sign(-d) : dx)}, movementY: 0 }))`
      );
      await waitFrames(browser, 1);
      await step(32);
    }

    await step(SETTLE_MS);

    const before = await pose(me);

    await step(250);

    const settled = await pose(me);

    if (settled === null || before === null)
      return { error: 'the bot is gone' };
    if (settled.life !== 'alive')
      return { error: `the bot is ${settled.life}` };

    const off = Math.hypot((settled.p[0] ?? 0) - x, (settled.p[1] ?? 0) - y);

    if (off > 1) {
      return {
        error: `the bot settled ${off.toFixed(2)} m from the spot (${settled.p.map((v) => v.toFixed(2)).join(',')})`
      };
    }

    return {
      drift: Math.hypot(...settled.p.map((v, i) => v - (before.p[i] ?? 0))),
      settled
    };
  };

  try {
    await browser.run([
      'set',
      'viewport',
      String(VIEW.width),
      String(VIEW.height),
      '1'
    ]);

    let bots = await open();

    for (const spot of spots) {
      let placed = await place(spot, bots.me, bots.other);

      if ('error' in placed) {
        console.log(`RETRY ${spot.id}: ${placed.error}; opening the map again`);
        bots = await open();
        placed = await place(spot, bots.me, bots.other);
      }

      if ('error' in placed) {
        console.log(`SKIP ${spot.id}: ${placed.error}`);
        rows.push({ error: placed.error, spot });
        bots = await open();
        continue;
      }

      const { drift, settled } = placed;
      const { me } = bots;
      const yaw = -settled.yaw;
      // The camera is set level with the drawn ground under the bot (the simulation's when nothing drawn is hit).
      let reading = await need<Reading>(
        `window.botzin.match.footGround(${String(me)})`
      );
      const groundGuess =
        'error' in reading
          ? (settled.p[2] ?? 0)
          : (reading.originDrawnGround ??
            reading.originCollisionGround ??
            settled.p[2] ??
            0);
      const camera = await need<{
        degrees: number;
        lift: number;
        view: string;
      }>(sideCameraExpression(settled.p, yaw, groundGuess));
      const refused = await need<null | string>(
        `window.botzin.match.camera(${JSON.stringify(camera.view)})`
      );

      if (refused !== null) throw new Error(`${spot.id}: camera ${refused}`);

      await waitFrames(browser, 6);
      reading = await need<Reading>(
        `window.botzin.match.footGround(${String(me)})`
      );

      // T-534 (additive): the ground drop's state for this bot, near camera (null without the drop).
      const drop = await browser.evaluate<unknown>(
        `window.botzin.match.groundDrop?.(${String(me)}) ?? null`
      );

      console.log(`DROP ${spot.id} ${JSON.stringify(drop)}`);

      const file = join(out, `${spot.id}.png`);

      await browser.run(['screenshot', file]);

      // The drawn terrain's level of detail follows the eye (`packages/terrain-view` `TerrainLodDriver.update`): the same
      // feet read again with the eye `FAR` m away and 20 m up, as a distant player sees the bot.
      const [px = 0, py = 0, pz = 0] = settled.p;
      const farView = `${(px + Math.cos(yaw) * FAR).toFixed(3)},${(py - Math.sin(yaw) * FAR).toFixed(3)},${(pz + 20).toFixed(3)};${px.toFixed(3)},${py.toFixed(3)},${pz.toFixed(3)};90h`;

      await browser.evaluate(
        `window.botzin.match.camera(${JSON.stringify(farView)})`
      );
      await waitFrames(browser, 6);

      const far = await need<Reading>(
        `window.botzin.match.footGround(${String(me)})`
      );

      await browser.evaluate('window.botzin.match.camera(null)');

      if ('error' in reading) {
        console.log(`SKIP ${spot.id}: ${reading.error}`);
        rows.push({ error: reading.error, spot });
        continue;
      }

      const foot = planted(reading.left, reading.right);
      const row = {
        body: settled.body,
        camera,
        drift,
        drop,
        far,
        file,
        gap: drawnGap(foot),
        gapCollision: collisionGap(foot),
        /** The planted foot's gap with the eye `FAR` m away, and that reading. */
        gapFar: 'error' in far ? null : drawnGap(planted(far.left, far.right)),
        gapLowest: lowestGap(foot),
        reading,
        sim: settled.p,
        simGroundGap:
          reading.originCollisionGround === null
            ? null
            : (settled.p[2] ?? 0) - reading.originCollisionGround,
        spot,
        yaw
      };

      rows.push(row);
      console.log(
        [
          'ROW',
          spot.id.padEnd(28),
          spot.surface.padEnd(8),
          `slope ${num(spot.slope, 1).padStart(5)}`,
          `sim ${settled.p.map((v) => num(v, 2)).join(',')}`,
          `simGround ${num(reading.originCollisionGround)}`,
          `simGap ${num(row.simGroundGap)}`,
          `L ${num(reading.left?.lowest[2])}/${num(reading.left?.drawnGround)}/${num(reading.left?.collisionGround)} near ${num(drawnGap(reading.left))}`,
          `R ${num(reading.right?.lowest[2])}/${num(reading.right?.drawnGround)}/${num(reading.right?.collisionGround)} near ${num(drawnGap(reading.right))}`,
          `gap ${num(row.gap)}`,
          `gapColl ${num(row.gapCollision)}`,
          `gapLow ${num(row.gapLowest)}`,
          `gapFar ${num(row.gapFar)}`,
          `drift ${num(drift)}`,
          `cam ${String(camera.degrees)}deg+${num(camera.lift, 2)}`
        ].join(' | ')
      );
    }
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }

  return rows;
};

if (import.meta.main) {
  await enterHarness('foot-ground', 1500);

  const out = resolve(flag('out') ?? join(ROOT, 'work', 't-531', 'port'));
  const limit = Number(flag('limit') ?? LIMIT);
  const only = flag('only');
  const onlyMap = flag('map');
  const doc = JSON.parse(
    readFileSync(join(ROOT, 'work', 't-531', 'spots.json'), 'utf8')
  ) as { spots: Spot[] };
  const spots = doc.spots.filter(
    (spot) =>
      spot.invalid === undefined &&
      (onlyMap === undefined || spot.map === onlyMap) &&
      (only === undefined || spot.id === only)
  );
  const maps = [...new Set(spots.map((spot) => spot.map))];

  mkdirSync(out, { recursive: true });

  if (spots.length === 0) {
    console.log('FAIL foot-ground no spot matches the filters');
    process.exit(1);
  }

  console.log(
    'ROW columns: spot | surface | slope deg | sim position (Torque) | sim ground under origin | sim z - sim ground | L foot lowest vertex z/drawn ground/collision ground under it, then the nearest sole vertex clearance to the drawn ground | R same | gap (planted foot: nearest sole vertex - drawn ground) | the same to the collision ground | lowest vertex - drawn ground | gap with the eye 80 m away (terrain LOD) | drift over 250 ms | camera side and lift'
  );

  const server = await startServer();
  const all: unknown[] = [];

  try {
    for (const map of maps) {
      const rows = await measureMap(
        map,
        spots.filter((spot) => spot.map === map),
        server.url,
        out
      );

      all.push(...rows);
    }
  } finally {
    server.stop();
    writeFileSync(
      join(
        out,
        `foot-ground${only === undefined && onlyMap === undefined ? '' : `.${only ?? onlyMap ?? ''}`}.json`
      ),
      JSON.stringify(all, null, 1)
    );
  }

  const measured = all.filter(
    (row): row is { gap: null | number; spot: Spot } =>
      typeof row === 'object' && row !== null && 'gap' in row
  );
  const over = measured.filter(
    (row) => row.gap === null || Math.abs(row.gap) > limit
  );
  const gaps = measured
    .map((row) => row.gap)
    .filter((gap): gap is number => gap !== null);
  const mean =
    gaps.length === 0 ? 0 : gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const verdict =
    over.length === 0 && measured.length === spots.length ? 'PASS' : 'FAIL';

  console.log(
    `${verdict} foot-ground ${String(measured.length)}/${String(spots.length)} spots measured, ${String(over.length)} over the ${String(limit)} m limit, gap mean ${mean.toFixed(3)} m min ${num(Math.min(...gaps))} max ${num(Math.max(...gaps))} (planted foot sole vertex nearest the ground - drawn ground)`
  );
  // T-534 (additive): the same limit on the `gapFar` column (the eye 80 m away), and the deepest sole drawn under the
  // drawn ground over both columns against `--sunk` (default 0.02 m). The line above stays the verdict this harness had.
  const sunkLimit = Number(flag('sunk') ?? SUNK);
  const fars = all.filter(
    (row): row is { gapFar: null | number; spot: Spot } =>
      typeof row === 'object' && row !== null && 'gapFar' in row
  );
  const overFar = fars.filter(
    (row) => row.gapFar === null || Math.abs(row.gapFar) > limit
  );
  const farGaps = fars
    .map((row) => row.gapFar)
    .filter((gap): gap is number => gap !== null);
  const deepest = Math.min(...gaps, ...farGaps);
  const farVerdict =
    overFar.length === 0 && fars.length === spots.length ? 'PASS' : 'FAIL';
  const sunkVerdict =
    gaps.length + farGaps.length > 0 && deepest >= -sunkLimit ? 'PASS' : 'FAIL';

  console.log(
    `${farVerdict} foot-ground-far ${String(fars.length)}/${String(spots.length)} spots measured, ${String(overFar.length)} over the ${String(limit)} m limit with the eye ${String(FAR)} m away (${overFar.map((row) => row.spot.id).join(', ') || 'none'}), max ${num(Math.max(...farGaps))} min ${num(Math.min(...farGaps))}`
  );
  console.log(
    `${sunkVerdict} foot-ground-sunk deepest planted sole ${num(deepest)} m against -${String(sunkLimit)} m (near and far)`
  );
  process.exitCode = verdict === 'PASS' ? 0 : 1;
}
