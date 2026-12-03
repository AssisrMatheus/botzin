// T-466: the closing phase's match harness. A real match (not the kitchen sink) at every setting's highest level, on the
// real GPU, in three modes:
//
//   shots   per map: the match loads at `graphics.applyToAll('ultra')`, the scripted shot fires (manual clock, stepped by
//           `match.advance`, a frame drawn between steps), frames are taken with the projectile in flight and at the
//           explosion (swamp adds a lightning strike), the local lights drawn at each are read from the pipeline, and
//           any console error, WebGPU validation message or page error fails the map (`modern-console.ts`).
//   motion  world_1, real clock: the camera is frozen beside the controlled bot, which the dev pose walks along a line
//           (its `run` sequence playing) under the temporal resolve, motion blur and depth of field off; the velocity view
//           must mark the bot and leave the box above it still, and the stretch of path the bot left behind must match the
//           same stretch once it has walked on and the history has converged, against a control above it (no ghost trail).
//   memory  world_1, manual clock: the owned counters (`window.botzin.resources()`: `renderer.info.memory`, the
//           features' resources, the effects' pools, the live timers and listeners) at all-highest, after three match
//           restarts (each equal to the first), and over three cycles that raise every setting to its highest level and
//           back to `classic` one by one, then all at once (cycles 2 and 3 equal to cycle 1, whose one-time caches are
//           reported); the console problems are counted per phase.
//
//   leaks   the memory mode's diagnostic: each setting to its highest level and back twice on all-classic (`--base ultra`:
//           to `classic` and back on all-highest); the counters that grew over the second round trip and the console
//           problems it added, per setting.
//
//   skyblend the world_1 kitchen sink (the `sky` levers live there): a `sky.elevationOffset` change must cross the ambient's sky SH (rebake entry 7) over
//           time: at least two in-between readings, at least 300 ms, ending equal to the clouds' live projection.
//
//   cycle   per map's kitchen sink at all-highest (T-450 final validator): Clouds quality classic..ultra..classic twice
//           (settled, then fast) at noon and at dusk, and a lever reset; any console or page error fails the map.
//   drift   feature:sky (T-450 final validator): the ground's cloud-shadow mask moves with the clouds' scroll, along the
//           wind at its speed, at every Clouds level low to ultra, and is the same mask at every level.
//
//   bun run e2e/modern-match.ts --mode shots|motion|memory|leaks|skyblend|probe|cycle|drift [--maps world_1,iceland,swamp] [--size 2560x1440]
//     [--port N] [--out DIR] [--timeout 600] [--swiftshader]
//
// Output: <out>/<mode>/<map>/*.png and *.json, one `PASS|FAIL <check>` line per check and
// `PASS|FAIL modern-match summary: ...`. The default <out> is work/runs/<key>/modern-match/ (`tooling/run-record key`).
// Same lifecycle as the other harnesses (T-281): the slice, muted, headed on the real GPU, a hard timeout, the server and
// every browser stopped on every exit path. Console commands only (INV-LEVERS-002). Dev server only (spec: docs/specs/release/versions.md#static-release-staging).
// spec: docs/specs/game/scenes/validation.md#the-match-harness-t-466
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { adapterName, createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { decodePng, type Image } from './map-capture.ts';
import {
  consoleProblems,
  parseConsole,
  parseErrors
} from './modern-console.ts';
import { frameStats, isDrawn } from './modern-frames.ts';
import {
  bestShift,
  boxDifference,
  brighterShare,
  brightIn,
  clampBox,
  type Counters,
  countersDiffer,
  movingShare,
  ndcToPixel,
  ownedCounters,
  type PixelBox,
  ratioCorrelation,
  ratioMap,
  type RatioMap,
  ratioSpread
} from './modern-match-checks.ts';
import { gatedCounters } from './mvp.ts';
import { gamePageUrl } from './page-url.ts';
import { assertNoProfile } from './srgb-capture.ts';

await enterHarness('modern-match', 600);

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 120_000;
const POLL_MS = 150;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};
const mode = arg('mode') ?? 'shots';
const sizeText = arg('size') ?? '2560x1440';
const [width = 2560, height = 1440] = sizeText.split('x').map(Number);
const maps = (
  arg('maps') ?? (mode === 'shots' ? 'world_1,iceland,swamp' : 'world_1')
).split(',');

/** The run-record key of this tree, or undefined when it cannot be computed. */
const runKey = () => {
  const child = Bun.spawnSync(
    [
      'pnpm',
      '--filter',
      '@botzin/run-record',
      'start',
      'key',
      '--adapter',
      adapterName()
    ],
    {
      cwd: ROOT,
      stderr: 'ignore',
      stdout: 'pipe'
    }
  );

  return /^key: (\S+)/mu.exec(child.stdout.toString())?.[1];
};
const out =
  arg('out') ??
  (() => {
    const key = runKey();

    return key === undefined
      ? join(
          ROOT,
          'work',
          'modern-match',
          new Date().toISOString().replaceAll(':', '-')
        )
      : join(ROOT, 'work', 'runs', key, 'modern-match');
  })();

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

/** Starts `astro dev` with the e2e config and waits until it answers. */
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
          /** Stops the server process. */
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
  cache.remove();
  throw new Error(`astro dev did not answer on ${url}`);
};

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (
  browser: Browser,
  expression: string,
  what: string,
  timeout = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) return;
    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** The match is ready with its debug handles. */
const READY =
  "window.botzin?.match?.effects !== undefined && window.botzin?.graphics !== undefined && window.botzin?.resources !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

/** Page code: draws `n` animation frames (the manual clock draws them with a zero delta). */
const frames = (count: number) =>
  `(async () => { for (let i = 0; i < ${String(count)}; i += 1) await new Promise((r) => requestAnimationFrame(() => r())); return true; })()`;

/** Hides the DOM HUD and the Inspector, so a screenshot holds the canvas alone. */
const HIDE = `(() => { let s = document.getElementById('modern-match-hide'); if (s === null) { s = document.createElement('style'); s.id = 'modern-match-hide'; document.head.append(s); } s.textContent = 'body > *:not(#game) { visibility: hidden !important; } #game main > *:not(canvas) { visibility: hidden !important; } [data-testid=botzin-dev-inspector], [data-testid=botzin-dev-inspector] *, .profiler-toggle, .profiler-panel, .profiler-shell { display: none !important; }'; return true; })()`;

/** Takes the frame into `path`, checks it carries no colour profile and decodes it. */
const shoot = async (browser: Browser, path: string): Promise<Image> => {
  await browser.evaluate(HIDE);
  await browser.run(['screenshot', path]);

  const bytes = new Uint8Array(readFileSync(path));

  assertNoProfile(bytes, path);

  return decodePng(bytes);
};

/** One verdict. */
type Result = { detail: string; item: string; ok: boolean };

/** Applies every setting's highest level; throws on a refusal. Returns the resolver's report. */
const applyUltra = async (browser: Browser) => {
  const report = await browser.evaluate<unknown>(
    "window.botzin.graphics.applyToAll('ultra')"
  );

  if (typeof report === 'object' && report !== null && 'error' in report) {
    throw new Error(`applyToAll('ultra') refused: ${JSON.stringify(report)}`);
  }

  return report;
};

/** The console and page errors since the page opened; any problem fails (`modern-console.ts`). */
const consoleVerdict = async (
  browser: Browser,
  dir: string,
  label: string
): Promise<Result> => {
  const messages = parseConsole(await browser.run(['console', '--json']));
  const errors = parseErrors(await browser.run(['errors', '--json']));
  const problems = consoleProblems(messages, errors);

  writeFileSync(
    join(dir, 'console.json'),
    `${JSON.stringify({ errors, messages, problems }, undefined, 1)}\n`
  );

  return {
    detail:
      problems.length === 0
        ? `${String(messages.length)} console messages, none an error`
        : `${String(problems.length)} problems, first: ${(problems[0] ?? '').slice(0, 300)}; see ${join(dir, 'console.json')}`,
    item: `${label}: no console error, WebGPU validation error or page error`,
    ok: problems.length === 0
  };
};

/** Simulated milliseconds between two drawn frames of the shot run (as `effects.ts`). */
const STEP_MS = 96;
/** Steps one evaluation takes at most. */
const CHUNK = 20;

/**
 * Page code: steps the match until `until` holds (an expression over `s`, the snapshot, and `d`, the effects), at most
 * `chunk` steps; returns whether it holds and the step count so far.
 */
const stepUntil = (until: string, chunk = CHUNK) => `(async () => {
  const m = window.botzin.match;
  window.__mm ??= { step: 0, explosions: 0, seen: [] };
  const out = window.__mm;
  const seen = new Set(out.seen);
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  let held = false;
  for (let n = 0; n < ${String(chunk)} && !held; n += 1) {
    out.step += 1;
    m.advance(${String(STEP_MS)});
    await frame();
    const s = m.snapshot();
    for (const e of s.events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      if (e.event.kind === 'explosion') out.explosions += 1;
    }
    const d = m.effects();
    held = Boolean(${until});
  }
  out.seen = [...seen];
  return { held, step: out.step };
})()`;

/** Steps until the expression holds, in chunks, up to `maxSteps`. */
const stepTo = async (
  browser: Browser,
  until: string,
  what: string,
  maxSteps = 1200
) => {
  for (;;) {
    const result = await browser.evaluate<{ held: boolean; step: number }>(
      stepUntil(until)
    );

    if (result?.held === true) return result.step;
    if ((result?.step ?? maxSteps) >= maxSteps)
      throw new Error(`${what}: not reached in ${String(maxSteps)} steps`);
  }
};

/** The emissive views' lift over the same view without the effect (LSB). */
const EMISSIVE_LIFT = 24;

/** The share of the frame the explosion's emissive output must light. */
const EMISSIVE_SHARE = 0.002;

/**
 * The pixels of the projectile's glow box its emissive output must light, and the lift (LSB) it counts, in the `emissive`
 * view at stretch 1 (at the default 20 the ball read 0 to 17 LSB). The ball is small at the shot's distance: 411, 27 and
 * 3 to 4 pixels above 64 LSB on world_1, iceland and swamp; none with the effect gains zeroed (M8, `work/t-450/fix-b/`),
 * so one lit pixel passes and none fails.
 */
const EMISSIVE_BOX_PIXELS = 1;
const EMISSIVE_BOX_LIFT = 64;

/**
 * Takes one frame through a `frame.view` debug view (two frames drawn after the switch) at an HDR view's `stretch` (the
 * pipeline's 20 by default), then turns the view off and puts the stretch back.
 */
const viewShot = async (
  browser: Browser,
  view: string,
  path: string,
  stretch = 20
) => {
  await browser.evaluate(
    `window.botzin.levers.set('frame.viewStretch', ${String(stretch)})`
  );
  await browser.evaluate(`window.botzin.levers.set('frame.view', '${view}')`);
  await browser.evaluate(frames(2));

  const image = await shoot(browser, path);

  await browser.evaluate("window.botzin.levers.set('frame.view', 'off')");
  await browser.evaluate("window.botzin.levers.set('frame.viewStretch', 20)");
  await browser.evaluate(frames(2));

  return image;
};

/** Page code: what the frame shows of the shot now: lights, effects, projectile place on screen. */
const SHOT_STATE = `(() => {
  const m = window.botzin.match;
  const s = m.snapshot();
  const p = s.entities.find((e) => e.kind === 'projectile');
  const pipeline = m.pipeline();
  const lights = pipeline.localLights ?? null;
  const at = p === undefined ? null : m.screenOf(p.curr.position[0], p.curr.position[1], p.curr.position[2]);
  return { effects: m.effects(), lights: lights === null ? null : { lights: lights.lights, submitted: lights.submitted, mode: lights.mode }, projectile: at };
})()`;

type ShotState = {
  effects: Record<string, unknown>;
  lights: null | { lights: number; mode?: string; submitted: number };
  projectile: null | { front: boolean; x: number; y: number };
};

/** A box of `half` pixels around a device-coordinate point. */
const around = (
  ndc: { x: number; y: number },
  image: Image,
  half: number
): PixelBox => {
  const centre = ndcToPixel(ndc, image);

  return {
    x0: centre.x - half,
    x1: centre.x + half,
    y0: centre.y - half,
    y1: centre.y + half
  };
};

/** The shots mode on one map. */
const runShots = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  const results: Result[] = [];
  const dir = join(out, 'shots', map);
  const browser = createBrowser();

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run([
      'open',
      `${server.url}?match&debug&clock=manual&script=fire&map=${map}`
    ]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(browser, READY, `the ${map} match`);

    const report = await applyUltra(browser);

    writeFileSync(
      join(dir, 'report.json'),
      `${JSON.stringify(report, undefined, 1)}\n`
    );
    await browser.evaluate(frames(90));

    const before = await browser.evaluate<ShotState>(SHOT_STATE);
    const baseLights = before?.lights?.lights ?? 0;
    const start = await shoot(browser, join(dir, 'start.png'));
    const startStats = frameStats(start);
    const startEmissive = await viewShot(
      browser,
      'emissive',
      join(dir, 'start.emissive.png'),
      1
    );

    results.push({
      detail: `luma ${startStats.meanLuma.toFixed(1)} sd ${startStats.lumaStdev.toFixed(1)}`,
      item: `${map}: the match loads and draws at all-highest`,
      ok: isDrawn(startStats)
    });

    // The projectile in flight: a few steps after it appears, so its trail and light are up; the temporal history
    // converges over the frames drawn before the shot.
    const fired = await stepTo(
      browser,
      "s.entities.some((e) => e.kind === 'projectile')",
      `${map}: a shot`
    );

    await browser.evaluate(stepUntil('false', 3));
    await browser.evaluate(frames(24));

    const flying = await browser.evaluate<ShotState>(SHOT_STATE);
    const flight = await shoot(browser, join(dir, 'projectile.png'));
    const glowBox =
      flying?.projectile === null || flying?.projectile === undefined
        ? undefined
        : around(flying.projectile, flight, Math.round(height / 30));
    const glow =
      glowBox === undefined ? { count: 0, peak: 0 } : brightIn(flight, glowBox);
    // The glow against the scene behind it (T-466): an absolute luma bar failed a dark storm map (swamp's peak 181)
    // whose halo is plain in the frame. The share of the box brighter than before the shot by more than 40 LSB.
    const lift =
      glowBox === undefined ? 0 : brighterShare(start, flight, glowBox);

    const flightEmissive = await viewShot(
      browser,
      'emissive',
      join(dir, 'projectile.emissive.png'),
      1
    );
    const emittedBox =
      glowBox === undefined ? undefined : clampBox(glowBox, flightEmissive);
    const emitted =
      emittedBox === undefined
        ? 0
        : Math.round(
            brighterShare(
              startEmissive,
              flightEmissive,
              emittedBox,
              EMISSIVE_BOX_LIFT
            ) *
              (emittedBox.x1 - emittedBox.x0) *
              (emittedBox.y1 - emittedBox.y0)
          );

    // The projectile's own emissive output (T-450 final validator, mutation M8: the effect and fire emission gains
    // zeroed survived every check, the glow check being relative to the scene): the MRT `emissive` attachment through
    // the `frame.view` debug view at stretch 1, in the projectile's box, against the same view before the shot.
    results.push({
      detail: `${String(emitted)} pixels of the projectile's box brighter by > ${String(EMISSIVE_BOX_LIFT)} LSB in the emissive view (stretch 1) than before the shot (start.emissive.png, projectile.emissive.png)`,
      item: `${map}: the projectile writes its emissive output (>= ${String(EMISSIVE_BOX_PIXELS)} pixels of its box lit in the emissive view)`,
      ok: emitted >= EMISSIVE_BOX_PIXELS
    });
    results.push({
      detail: `fired at step ${String(fired)}; lights drawn ${JSON.stringify(flying?.lights)}; projectile on screen ${JSON.stringify(flying?.projectile)}; ${(100 * lift).toFixed(1)} % of its box brighter than before the shot by > 40 LSB; bright pixels ${String(glow.count)}, peak luma ${glow.peak.toFixed(0)}`,
      item: `${map}: a shot fires and the projectile glows (a light drawn beyond the ${String(baseLights)} before the shot, >= 5 % of its box brightened by > 40 LSB)`,
      ok:
        flying?.projectile !== null &&
        flying?.projectile !== undefined &&
        (flying.lights?.lights ?? 0) > baseLights &&
        lift >= 0.05
    });

    // The explosion: the first step with an explosion in the effects pool.
    await stepTo(browser, 'd.explosions > 0', `${map}: the explosion`);
    await browser.evaluate(frames(4));

    const blowing = await browser.evaluate<ShotState>(SHOT_STATE);
    const blast = await shoot(browser, join(dir, 'explosion.png'));
    const blastStats = frameStats(blast);

    // The explosion's own emissive output (T-450 final validator): its layers are additive, so their output is the
    // additive pass's sum (bloom's input), the `particleEmissive` debug view, at the same held instant; judged below
    // against the same view once the explosion has ended.
    const blastEmissive = await viewShot(
      browser,
      'particleEmissive',
      join(dir, 'explosion.particles.png')
    );

    results.push({
      detail: `lights drawn ${JSON.stringify(blowing?.lights)}; effects ${JSON.stringify(blowing?.effects).slice(0, 300)}; frame luma ${blastStats.meanLuma.toFixed(1)} against ${startStats.meanLuma.toFixed(1)} before the shot`,
      item: `${map}: the explosion lights the scene (a light drawn beyond the ${String(baseLights)} before the shot)`,
      ok: (blowing?.lights?.lights ?? 0) > baseLights && isDrawn(blastStats)
    });

    if (map === 'swamp' || map === 'deadcolony') {
      // A strike beside the controlled bot (the debug `strike` command). Its bolts draw after their render delay (up to
      // 0.25 s, `packages/sim/src/lightning.rs` `RENDER_TIME_MAX`) on the render clock, which the manual clock moves
      // with `advance`: four steps (0.38 s) later every bolt is drawn and none has faded (lifetime 1 s).
      const placed = await browser.evaluate<boolean>(
        `(() => { const m = window.botzin.match; const s = m.snapshot(); const b = s.entities.find((e) => e.kind === 'bot'); if (b === undefined) return false; m.strike(b.curr.position[0] + 20, b.curr.position[1] + 20); return true; })()`
      );

      await browser.evaluate(stepUntil('false', 4));
      await browser.evaluate(frames(2));

      const struck = await browser.evaluate<{ drawn?: number }[]>(
        'window.botzin.match.lightning()'
      );
      const strike = await shoot(browser, join(dir, 'strike.png'));
      const drawn = (struck ?? []).reduce(
        (sum, entry) => sum + (entry.drawn ?? 0),
        0
      );

      results.push({
        detail: `bolt segments drawn ${String(drawn)}; lightning ${JSON.stringify(struck).slice(0, 240)}; frame luma ${frameStats(strike).meanLuma.toFixed(1)}`,
        item: `${map}: a lightning strike draws (bolt segments drawn)`,
        ok: placed === true && drawn > 0 && isDrawn(frameStats(strike))
      });
    }

    // Let the explosion end, then the console.
    await stepTo(
      browser,
      'd.explosions === 0 && d.particles === 0',
      `${map}: the explosion's end`,
      2400
    );
    await browser.evaluate(frames(10));
    await shoot(browser, join(dir, 'after.png'));
    const afterEmissive = await viewShot(
      browser,
      'particleEmissive',
      join(dir, 'after.particles.png')
    );
    const whole = {
      x0: 0,
      x1: blastEmissive.width,
      y0: 0,
      y1: blastEmissive.height
    };
    const blastLit = brighterShare(
      afterEmissive,
      blastEmissive,
      whole,
      EMISSIVE_LIFT
    );

    results.push({
      detail: `${(100 * blastLit).toFixed(3)} % of the particles' emissive view brighter by > ${String(EMISSIVE_LIFT)} LSB at the explosion than after it (explosion.particles.png, after.particles.png)`,
      item: `${map}: the explosion writes its emissive output (>= ${(100 * EMISSIVE_SHARE).toFixed(2)} % of the frame's particle emissive view lit by it)`,
      ok: blastLit >= EMISSIVE_SHARE
    });
    results.push(await consoleVerdict(browser, dir, map));
  } catch (error) {
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${map}: shots run`,
      ok: false
    });
    await browser.run(['screenshot', join(dir, 'error.png')]).catch(() => '');
    results.push(
      await consoleVerdict(browser, dir, map).catch((caught: unknown) => ({
        detail: String(caught),
        item: `${map}: console`,
        ok: false
      }))
    );
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/** Page code: the controlled bot's Torque position and yaw. */
const BOT = `(() => {
  const s = window.botzin.match.snapshot();
  const id = s.camera?.follow ?? null;
  const b = s.entities.find((e) => e.kind === 'bot' && (id === null || e.id === id));
  return b === undefined ? null : { id: b.id, position: b.curr.position, yaw: b.curr.yaw };
})()`;

type BotState = { id: number; position: [number, number, number]; yaw: number };

/** The walk's half length in metres: the bot runs from `middle - HALF` to `middle + HALF` and back. */
const HALF = 5;
/** The walk's speed, m/s (a bot's run is about this fast). */
const SPEED = 4;

/**
 * Page code: moves the bot back and forth on a straight Torque line through `middle` with the dev pose (`match.pose`:
 * held at a render-side place, its `run` sequence advancing), one step per animation frame, until `window.__walk.on` is
 * false. `window.__walk` keeps the place (`at`), the leg's sign along `direction` (`sign`) and the metres into the leg
 * (`into`).
 */
const startWalk = (
  bot: number,
  middle: readonly number[],
  direction: readonly number[]
) => `(() => {
  const fx = ${String(direction[0])};
  const fy = ${String(direction[1])};
  const mx = ${String(middle[0])};
  const my = ${String(middle[1])};
  const mz = ${String(middle[2])};
  const w = { at: [mx - fx * ${String(HALF)}, my - fy * ${String(HALF)}, mz], into: 0, on: true, sign: 1, t0: performance.now() };
  window.__walk = w;
  const step = (now) => {
    if (!w.on) return;
    const t = Math.max(0, (now - w.t0) / 1000);
    const leg = ${String(2 * HALF)};
    const u = (${String(SPEED)} * t) % (2 * leg);
    w.sign = u < leg ? 1 : -1;
    w.into = u < leg ? u : u - leg;
    const s = w.sign > 0 ? -${String(HALF)} + w.into : ${String(HALF)} - w.into;
    w.at = [mx + fx * s, my + fy * s, mz];
    const yaw = Math.atan2(fx * w.sign, fy * w.sign);
    window.botzin.match.pose(${String(bot)} + ';' + w.at.join(',') + ';' + yaw + ';run;' + ((t * 1.4) % 1) + ';0');
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return true;
})()`;

/** The bot's screen box: its feet to 2.2 m up, a metre either side, in pixels; `lift` raises the whole box. */
const botBox = async (
  browser: Browser,
  position: readonly number[],
  image: Image,
  lift = 0
): Promise<null | PixelBox> => {
  const [x = 0, y = 0, z = 0] = position;
  const points = await browser.evaluate<
    { front: boolean; x: number; y: number }[]
  >(
    `[[0,0,0],[0,0,2.2],[1,0,1],[-1,0,1],[0,1,1],[0,-1,1]].map(([dx, dy, dz]) => window.botzin.match.screenOf(${String(x)} + dx, ${String(y)} + dy, ${String(z + lift)} + dz))`
  );

  if (points === undefined || points.some((point) => !point.front)) return null;

  const pixels = points.map((point) => ndcToPixel(point, image));
  const xs = pixels.map((point) => point.x);
  const ys = pixels.map((point) => point.y);

  return {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys)
  };
};

/** The walk's state now. */
type Walk = { at: number[]; into: number; sign: number };

/** Reads the walk's state and the camera as drawn. */
const walkState = async (browser: Browser) =>
  (await browser.evaluate<Walk & { camera: unknown }>(
    '({ at: window.__walk.at, into: window.__walk.into, sign: window.__walk.sign, camera: window.botzin.match.cameraState() })'
  )) ?? { at: [0, 0, 0], camera: null, into: 0, sign: 1 };

/** The motion mode: velocity on a moving bot and no ghost trail under the temporal resolve. */
const runMotion = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  const results: Result[] = [];
  const dir = join(out, 'motion', map);
  const browser = createBrowser();

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run(['open', `${server.url}?match&debug&map=${map}`]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(browser, READY, `the ${map} match`);
    await applyUltra(browser);
    // Motion blur, depth of field and camera shake would blur or move the frame on their own: classic for this check.
    await browser.evaluate(
      "(() => { const g = window.botzin.graphics; const l = g.list(); const c = (id) => l.find((s) => s.id === id).levels.classic; return g.setMany({ cameraShake: c('cameraShake'), motionBlur: c('motionBlur') }); })()"
    );
    await waitFor(browser, `(${BOT}) !== null`, 'the controlled bot');

    const resolve = await browser.evaluate<unknown>(
      'window.botzin.match.pipeline().resolve ?? null'
    );
    const bot = await browser.evaluate<BotState>(BOT);

    if (bot === undefined) throw new Error('no controlled bot');
    // The path along the bot's heading, centred where it stands; the camera 13 m to its side, 3 m up, aimed at the
    // middle, frozen for the whole check.
    const fx = Math.sin(bot.yaw);
    const fy = Math.cos(bot.yaw);
    const middle = bot.position;
    const [mx, my, mz] = middle;
    const camera = `${String(mx + fy * 13)},${String(my - fx * 13)},${String(mz + 3)};${String(mx)},${String(my)},${String(mz + 1)};55`;
    const placed = await browser.evaluate<null | string>(
      `window.botzin.match.camera(${JSON.stringify(camera)})`
    );

    if (placed !== null) throw new Error(`camera refused: ${String(placed)}`);
    await browser.evaluate(startWalk(bot.id, middle, [fx, fy]));
    await browser.evaluate(frames(30));

    const moving = await shoot(browser, join(dir, 'moving.png'));
    const atMoving = await walkState(browser);

    await browser.evaluate(
      "window.botzin.levers.set('frame.view', 'velocity')"
    );
    await browser.evaluate(frames(6));

    const atVelocityBefore = await walkState(browser);
    const velocity = await shoot(browser, join(dir, 'velocity.png'));
    const atVelocityAfter = await walkState(browser);

    await browser.evaluate("window.botzin.levers.set('frame.view', 'off')");

    // Back to the resolved frame while walking, so the history holds the motion again. The measured frame is taken
    // once the bot is at least 4.5 m into a leg, so the 1.5 to 3.5 m behind it were crossed on this leg.
    await browser.evaluate(frames(30));
    await waitFor(
      browser,
      'window.__walk.into >= 4.5 && window.__walk.into <= 7',
      'the bot 4.5 m into a leg',
      20_000
    );

    const atTrailBefore = await walkState(browser);
    const trail = await shoot(browser, join(dir, 'trail.png'));
    const atTrail = await walkState(browser);

    // Stop: the bot stays held where it is, the history converges.
    await browser.evaluate(
      '(() => { window.__walk.on = false; return true; })()'
    );
    await browser.evaluate(frames(90));

    const still = await shoot(browser, join(dir, 'still.png'));
    const atStill = await walkState(browser);
    // Velocity: the box of the path the bot covered while the velocity frame was taken moves; the box 6 m above it does
    // not (the camera is frozen).
    /** The middle of the path walked between two readings. */
    const span = (from: Walk, to: Walk) => [
      ((from.at[0] ?? 0) + (to.at[0] ?? 0)) / 2,
      ((from.at[1] ?? 0) + (to.at[1] ?? 0)) / 2,
      from.at[2] ?? 0
    ];
    const botAtVelocity = await botBox(
      browser,
      span(atVelocityBefore, atVelocityAfter),
      velocity
    );
    const background = await botBox(
      browser,
      span(atVelocityBefore, atVelocityAfter),
      velocity,
      6
    );
    const botMoving =
      botAtVelocity === null ? 0 : movingShare(velocity, botAtVelocity);
    const backgroundMoving =
      background === null ? 1 : movingShare(velocity, background);

    results.push({
      detail: `resolve ${JSON.stringify(resolve).slice(0, 120)}; bot box ${JSON.stringify(botAtVelocity)} moving share ${botMoving.toFixed(3)}; box 6 m above it moving share ${backgroundMoving.toFixed(3)}`,
      item: `${map}: the walking bot writes motion vectors (velocity view: bot box >= 0.05 moving and 5x the box above it, which is <= 0.02)`,
      ok:
        botMoving >= 0.05 &&
        botMoving >= 5 * backgroundMoving &&
        backgroundMoving <= 0.02
    });

    // Ghost: the path 1.5 to 3.5 m behind the bot at the trail frame (crossed on this leg), against the same pixels once
    // it has stopped and the history has converged; the control is the same boxes 3 m higher (never covered by the bot,
    // the same history age).
    const behind = [1.5, 2.5, 3.5].map((back) => [
      (atTrailBefore.at[0] ?? 0) - fx * atTrailBefore.sign * back,
      (atTrailBefore.at[1] ?? 0) - fy * atTrailBefore.sign * back,
      atTrailBefore.at[2] ?? 0
    ]);
    const boxes = (
      await Promise.all(behind.map((point) => botBox(browser, point, trail)))
    ).filter((box): box is PixelBox => box !== null);
    const controls = (
      await Promise.all(behind.map((point) => botBox(browser, point, trail, 3)))
    ).filter((box): box is PixelBox => box !== null);
    const stillBox = await botBox(browser, atStill.at, still);
    /** Whether a box lies clear of the bot's box at the still frame. */
    const apart = (box: PixelBox) =>
      stillBox === null ||
      box.x1 < stillBox.x0 ||
      box.x0 > stillBox.x1 ||
      box.y1 < stillBox.y0 ||
      box.y0 > stillBox.y1;
    const clear = boxes.filter(apart);
    const ghost = clear.map((box) => boxDifference(trail, still, box));
    const control = controls.map((box) => boxDifference(trail, still, box));
    /** The entry with the largest share above the level. */
    const worst = (list: ReturnType<typeof boxDifference>[]) =>
      list.reduce((most, entry) => (entry.above > most.above ? entry : most), {
        above: 0,
        mean: 0,
        p99: 0,
        pixels: 0
      });
    const ghostWorst = worst(ghost);
    const controlWorst = worst(control);

    writeFileSync(
      join(dir, 'motion.json'),
      `${JSON.stringify({ atMoving, atStill, atTrail, atTrailBefore, atVelocityAfter, atVelocityBefore, background, botAtVelocity, boxes, camera, clear, control, controls, ghost, resolve, stillBox }, undefined, 1)}\n`
    );
    results.push({
      detail: `moving frame drawn ${String(isDrawn(frameStats(moving)))}; ${String(clear.length)} boxes behind the bot clear of it at the still frame; worst share above 24 LSB ${ghostWorst.above.toFixed(4)} (mean ${ghostWorst.mean.toFixed(2)}, p99 ${String(ghostWorst.p99)}); control 3 m above ${controlWorst.above.toFixed(4)} (mean ${controlWorst.mean.toFixed(2)})`,
      item: `${map}: no ghost trail behind the walking bot under the temporal resolve (share off by > 24 LSB <= control + 0.02)`,
      ok: clear.length >= 2 && ghostWorst.above <= controlWorst.above + 0.02
    });
    results.push(await consoleVerdict(browser, dir, `${map} motion`));
  } catch (error) {
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${map}: motion run`,
      ok: false
    });
    await browser.run(['screenshot', join(dir, 'error.png')]).catch(() => '');
  } finally {
    await browser
      .evaluate(
        '(() => { if (window.__walk) window.__walk.on = false; return true; })()'
      )
      .catch(() => undefined);
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/** Page code: the resources reading (as `mvp.ts` `READING`). */
const READING =
  "({ ...window.botzin.resources(), items: window.botzin.match.snapshot().entities.filter((e) => e.kind === 'item').length, maxItems: window.botzin.match.maxItems ?? null, live: window.botzin.live?.counts() ?? null, gpu: window.botzin.gpu === undefined ? null : { builds: window.botzin.gpu.builds(), bytes: window.botzin.gpu.bytes(), entries: window.botzin.gpu.entries() } })";

/** Reads the owned counters after `count` frames. */
const read = async (browser: Browser, count = 8): Promise<Counters> => {
  await browser.evaluate(frames(count));

  const reading = await browser.evaluate<Record<string, unknown>>(READING);

  if (reading === undefined) throw new Error('no resources reading');

  return ownedCounters(gatedCounters(reading));
};

/**
 * Advances the manual clock until every field item the match allows is alive and the owned counters hold for four
 * readings (as `mvp.ts` `settle`); returns the reading.
 */
const settle = async (browser: Browser): Promise<Counters> => {
  let previous: Counters = {};
  let equal = 0;
  let moved: string[] = [];

  for (let attempt = 0; attempt < 200; attempt += 1) {
    await browser.evaluate('window.botzin.match.advance(1000)');

    const reading = await read(browser, 4);
    // Only the gated counters must hold: render objects and uniform groups follow what the frame drew (a storm's
    // lightning on swamp changes them every few seconds).
    const now = owned(reading);
    const maxItems =
      (await browser.evaluate<number>('window.botzin.match.maxItems ?? 0')) ??
      0;

    moved = countersDiffer(previous, now);
    equal = moved.length === 0 ? equal + 1 : 0;
    previous = now;
    if (equal >= 4 && (reading.items ?? 0) >= maxItems) return reading;
  }

  throw new Error(
    `the match did not settle; still moving: ${moved.slice(0, 8).join('; ')}`
  );
};

/**
 * The counters a restart or a settings round trip must bring back exactly: GPU objects and their bytes, buffers, the
 * page's live listeners and timers, the features' owned resources, the effects' pools, the scene's children and
 * holders, and the sky's LUT render objects (one per sky mesh). Per-context render objects, uniform groups and
 * buffers vary with what the frame drew; programs are a cache that plateaus; they are reported, not gated.
 */
const OWNED_KEYS =
  /^(geometries|textures|texturesSize|renderTargets|storageAttributes|storageAttributesSize|attributes|attributesSize|indexAttributes|indexAttributesSize|live\.(listeners|intervals|timeouts)|features\..*|effects\..*|decals\.(capacity|live|meshes)|entities|sceneChildren|registered|items|renderObjects\.-\/Mesh:SkyViewLUT)$/u;

/** The gated part of a reading. */
const owned = (counters: Counters): Counters =>
  Object.fromEntries(
    Object.entries(counters).filter(([key]) => OWNED_KEYS.test(key))
  );

/** The memory mode: restarts and settings round trips at all-highest return every owned counter to its baseline. */
const runMemory = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  const results: Result[] = [];
  const dir = join(out, 'memory', map);
  const browser = createBrowser();
  const readings: Record<string, Counters> = {};
  const problemsAt: Record<string, number> = {};
  /** Records a comparison of the owned counters against a baseline. */
  const compare = (
    item: string,
    baseline: Counters,
    now: Counters,
    gate = true
  ) => {
    const differences = countersDiffer(owned(baseline), owned(now));

    results.push({
      detail:
        differences.length === 0
          ? `${String(Object.keys(owned(now)).length)} owned counters equal`
          : differences.slice(0, 16).join('; '),
      item: `${map}: ${item}${gate ? '' : ' (report only)'}`,
      ok: !gate || differences.length === 0
    });
  };
  /** Counts the console problems so far under `phase`. */
  const mark = async (phase: string) => {
    problemsAt[phase] = consoleProblems(
      parseConsole(await browser.run(['console', '--json'])),
      parseErrors(await browser.run(['errors', '--json']))
    ).length;
  };

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run([
      'open',
      `${server.url}?match&debug&clock=manual&map=${map}`
    ]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      `${READY} && window.botzin.live !== undefined`,
      `the ${map} match`
    );

    readings.classic = await settle(browser);
    await mark('classic');
    await applyUltra(browser);
    readings.ultra = await read(browser, 120);
    await mark('ultra');

    // Three restarts at all-highest (the HUD's reset: a local match restarts in place, its settings kept).
    for (let restart = 1; restart <= 3; restart += 1) {
      await browser.evaluate(
        "document.querySelector('[data-testid=hud-reset]').click()"
      );
      await browser.evaluate(frames(4));

      const level = await browser.evaluate<unknown>(
        "window.botzin.graphics.get('shadowQuality')"
      );

      readings[`restart${String(restart)}`] = await settle(browser);
      await mark(`restart${String(restart)}`);
      results.push({
        detail: `shadowQuality after the restart: ${JSON.stringify(level)}`,
        item: `${map}: restart ${String(restart)} keeps the settings`,
        ok: level === 'ultra'
      });
    }

    compare(
      'restart 2 equals restart 1 at all-highest',
      readings.restart1 ?? {},
      readings.restart2 ?? {}
    );
    compare(
      'restart 3 equals restart 1 at all-highest',
      readings.restart1 ?? {},
      readings.restart3 ?? {}
    );

    // The settings, each to its highest level and back from all-classic, then all at once up and back; three cycles.
    // The first cycle may leave one-time caches (as `mvp.ts` allows the item template); cycles 2 and 3 must equal it.
    const list =
      (await browser.evaluate<
        { id: string; levels: Record<string, unknown> }[]
      >(
        'window.botzin.graphics.list().map((s) => ({ id: s.id, levels: s.levels }))'
      )) ?? [];

    await browser.evaluate("window.botzin.graphics.applyToAll('classic')");
    readings.classicAfterRestarts = await read(browser, 60);
    await mark('classicAfterRestarts');

    for (let cycle = 1; cycle <= 3; cycle += 1) {
      for (const setting of list) {
        await browser.evaluate(
          `window.botzin.graphics.set(${JSON.stringify(setting.id)}, ${JSON.stringify(setting.levels.ultra)})`
        );
        await browser.evaluate(frames(6));
        await browser.evaluate(
          `window.botzin.graphics.set(${JSON.stringify(setting.id)}, ${JSON.stringify(setting.levels.classic)})`
        );
        await browser.evaluate(frames(6));
      }

      readings[`cycleClassic${String(cycle)}`] = await read(browser, 60);
      await mark(`cycleClassic${String(cycle)}`);
      await applyUltra(browser);
      readings[`cycleUltra${String(cycle)}`] = await read(browser, 120);
      await mark(`cycleUltra${String(cycle)}`);
      await browser.evaluate("window.botzin.graphics.applyToAll('classic')");
      readings[`cycleBack${String(cycle)}`] = await read(browser, 60);
      await mark(`cycleBack${String(cycle)}`);
    }

    for (const cycle of [2, 3]) {
      compare(
        `cycle ${String(cycle)}: every setting up and back, all-classic equals cycle 1`,
        readings.cycleClassic1 ?? {},
        readings[`cycleClassic${String(cycle)}`] ?? {}
      );
      compare(
        `cycle ${String(cycle)}: all-highest equals cycle 1`,
        readings.cycleUltra1 ?? {},
        readings[`cycleUltra${String(cycle)}`] ?? {}
      );
      compare(
        `cycle ${String(cycle)}: back to all-classic equals cycle 1`,
        readings.cycleBack1 ?? {},
        readings[`cycleBack${String(cycle)}`] ?? {}
      );
    }

    compare(
      'all-highest after the cycles equals the settled all-highest after the restarts',
      readings.restart3 ?? {},
      readings.cycleUltra3 ?? {}
    );
    compare(
      'one-time residue: the first all-classic start against all-classic after cycle 1',
      readings.classic,
      readings.cycleBack1 ?? {},
      false
    );

    writeFileSync(
      join(dir, 'readings.json'),
      `${JSON.stringify({ problemsAt, readings }, undefined, 1)}\n`
    );
    results.push({
      detail: JSON.stringify(problemsAt),
      item: `${map}: console problems per phase (cumulative)`,
      ok: Object.values(problemsAt).every((count) => count === 0)
    });
    results.push(await consoleVerdict(browser, dir, `${map} memory`));
  } catch (error) {
    writeFileSync(
      join(dir, 'readings.json'),
      `${JSON.stringify({ problemsAt, readings }, undefined, 1)}\n`
    );
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${map}: memory run`,
      ok: false
    });
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/**
 * The probe mode (a diagnostic): all-highest on the manual clock, the page expression in `--before FILE` (if any), one
 * restart, then the page expression in the file `--expression FILE`, whose JSON result is written to
 * `<out>/probe/<map>/probe.json` and printed.
 */
const runProbe = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  const dir = join(out, 'probe', map);
  const browser = createBrowser();
  const file = arg('expression');

  mkdirSync(dir, { recursive: true });

  try {
    if (file === undefined) throw new Error('--expression FILE is required');
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    // `--sink`: the kitchen sink on the real clock (the `sky` levers live there), no settle and no restart.
    const sink = process.argv.includes('--sink');

    await browser.run([
      'open',
      `${server.url}?match&debug&${sink ? 'sink' : 'clock=manual'}&map=${map}`
    ]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      sink
        ? 'window.botzin?.sink !== undefined && window.botzin?.graphics !== undefined && window.botzin?.match?.rebakeState !== undefined'
        : `${READY} && window.botzin.live !== undefined`,
      `the ${map} scene`
    );
    if (!sink) await settle(browser);
    await applyUltra(browser);
    await browser.evaluate(frames(60));

    const before = arg('before');

    if (before !== undefined)
      await browser.evaluate(readFileSync(before, 'utf8'));
    if (!sink) {
      await browser.evaluate(
        "document.querySelector('[data-testid=hud-reset]').click()"
      );
      await settle(browser);
    } else {
      await Bun.sleep(4000);
    }

    const value = await browser.evaluate<unknown>(readFileSync(file, 'utf8'));

    writeFileSync(
      join(dir, 'probe.json'),
      `${JSON.stringify(value, undefined, 1)}\n`
    );
    console.log(`PROBE ${JSON.stringify(value).slice(0, 4000)}`);

    return [await consoleVerdict(browser, dir, `${map} probe`)];
  } catch (error) {
    return [
      {
        detail: error instanceof Error ? error.message : String(error),
        item: `${map}: probe`,
        ok: false
      }
    ];
  } finally {
    await browser.run(['close']).catch(() => '');
  }
};

/** The counters the leak walk reports: GPU objects, buffers, listeners and the sky's LUT render objects. */
const LEAK_KEYS =
  /^(geometries|textures|renderTargets|storageAttributes|storageAttributesSize|uniformBuffers|attributes|indexAttributes|live\.listeners|live\.intervals|live\.timeouts|renderObjects\.-\/Mesh:SkyViewLUT|features\..*)$/u;

/**
 * The leaks mode (a diagnostic of the memory mode): on all-classic, each setting goes to its highest level and back
 * twice; the counters that changed over the second round trip (a steady leak), and the console problems each setting
 * added, are reported per setting.
 */
const runLeaks = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  /** `--base ultra`: start from all-highest and take each setting to `classic` and back instead. */
  const base = arg('base') ?? 'classic';
  const results: Result[] = [];
  const dir = join(out, 'leaks', map);
  const browser = createBrowser();
  const report: Record<string, unknown> = {};

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run([
      'open',
      `${server.url}?match&debug&clock=manual&map=${map}`
    ]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      `${READY} && window.botzin.live !== undefined`,
      `the ${map} match`
    );
    await settle(browser);
    if (base === 'ultra') await applyUltra(browser);

    const list =
      (await browser.evaluate<
        { id: string; levels: Record<string, unknown> }[]
      >(
        'window.botzin.graphics.list().map((s) => ({ id: s.id, levels: s.levels }))'
      )) ?? [];
    /** Problems in the console so far. */
    const problems = async () =>
      consoleProblems(
        parseConsole(await browser.run(['console', '--json'])),
        parseErrors(await browser.run(['errors', '--json']))
      );
    /** One round trip of a setting. */
    const roundTrip = async (setting: {
      id: string;
      levels: Record<string, unknown>;
    }) => {
      const [away, home] =
        base === 'ultra'
          ? [setting.levels.classic, setting.levels.ultra]
          : [setting.levels.ultra, setting.levels.classic];
      const up = await browser.evaluate<unknown>(
        `window.botzin.graphics.set(${JSON.stringify(setting.id)}, ${JSON.stringify(away)})`
      );

      await browser.evaluate(frames(8));
      await browser.evaluate(
        `window.botzin.graphics.set(${JSON.stringify(setting.id)}, ${JSON.stringify(home)})`
      );
      await browser.evaluate(frames(8));

      return up;
    };

    for (const setting of list) {
      const before = (await problems()).length;

      await roundTrip(setting);

      const first = await read(browser, 4);
      const up = await roundTrip(setting);
      const second = await read(browser, 4);
      const growth = countersDiffer(first, second).filter((line) =>
        LEAK_KEYS.test(line.split(' ')[0] ?? '')
      );
      const added = (await problems()).slice(before);

      report[setting.id] = { added: added.slice(0, 3), growth, up };
      results.push({
        detail:
          growth.length === 0 && added.length === 0
            ? 'nothing grew, no console problem'
            : `grew: ${growth.join('; ') || 'nothing'}; console problems added ${String(added.length)}${added.length > 0 ? `, first: ${(added[0] ?? '').slice(0, 200)}` : ''}`,
        item: `${map}: ${setting.id} from all-${base} away and back twice leaks nothing`,
        ok: growth.length === 0 && added.length === 0
      });
    }

    writeFileSync(
      join(dir, 'leaks.json'),
      `${JSON.stringify(report, undefined, 1)}\n`
    );
  } catch (error) {
    writeFileSync(
      join(dir, 'leaks.json'),
      `${JSON.stringify(report, undefined, 1)}\n`
    );
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${map}: leaks run`,
      ok: false
    });
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/** One SH reading: the shown copy and the clouds' live projection, the first coefficient's RGB of each. */
type ShPair = { live: number[]; shown: number[]; t: number };

/** The largest absolute difference of two coefficient lists. */
const shGap = (a: readonly number[], b: readonly number[]) =>
  a.reduce(
    (most, value, index) => Math.max(most, Math.abs(value - (b[index] ?? 0))),
    0
  );

/**
 * The skyblend mode (T-466, item 5): a `sky` lever's change must not pop the ambient. At all-highest on the real clock,
 * `sky.elevationOffset` moves by 20 degrees; the shown sky SH (entry 7, `match.ambientRead('skySh')`) must pass through
 * at least two in-between readings over at least 300 ms after the live projection (`skyShLive`) changed, and end equal
 * to it.
 */
const runSkyBlend = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  const results: Result[] = [];
  const dir = join(out, 'skyblend', map);
  const browser = createBrowser();

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    // The kitchen sink: the `sky` levers exist there (a match in play changes no sky until the simulation's sky block).
    await browser.run(['open', `${server.url}?match&debug&sink&map=${map}`]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      'window.botzin?.sink !== undefined && window.botzin?.graphics !== undefined && window.botzin?.levers !== undefined && window.botzin?.match?.ambientRead !== undefined',
      `the ${map} sink`
    );
    await applyUltra(browser);
    await Bun.sleep(4000);

    // The lever moves; the page follows the rebake scheduler's state once per drawn frame and reads both copies back
    // once it is idle again. No read-back runs during the blend: one there stalled the page, and a blend driven by frame
    // time then crossed in two frames. The in-between values are the entry's `mix( previous, live, t )`. A refusal
    // names the lever.
    const run = await browser.evaluate<{
      before?: ShPair;
      blendFrames: number;
      blendMs: number;
      entries?: string[];
      error?: string;
      samples?: ShPair[];
    }>(
      "(async () => { const m = window.botzin.match; const read = async () => ({ live: (await m.ambientRead('skyShLive')) ?? [], shown: (await m.ambientRead('skySh')) ?? [], t: performance.now() }); let quiet = 0; const settleStart = performance.now(); while (quiet < 30 && performance.now() - settleStart < 20000) { await new Promise((r) => requestAnimationFrame(r)); quiet = m.rebakeState() === 'idle' ? quiet + 1 : 0; } const before = await read(); const set = await window.botzin.levers.set('sky.elevationOffset', 20); if (set && set.error) return { error: String(set.error) }; const start = performance.now(); let blendFrames = 0; let blendStart = 0; let blendEnd = 0; let seenBlend = false; while (performance.now() - start < 8000) { await new Promise((r) => requestAnimationFrame(r)); const state = m.rebakeState(); if (state === 'blending') { if (!seenBlend) { seenBlend = true; blendStart = performance.now(); } blendFrames += 1; } else if (seenBlend) { blendEnd = performance.now(); break; } } const last = await read(); return { before, blendFrames, blendMs: blendEnd - blendStart, entries: m.pipeline().ambient?.scheduler?.entries ?? [], samples: [last] }; })()"
    );

    if (run?.error !== undefined)
      throw new Error('sky lever refused: ' + run.error);

    const samples: ShPair[] = run?.samples ?? [];

    await browser.evaluate(
      "window.botzin.levers.set('sky.elevationOffset', 0)"
    );

    const before = run?.before ?? { live: [], shown: [], t: 0 };
    const last = samples.at(-1) ?? before;
    const scale = Math.max(1e-6, shGap(last.live, before.live));
    const entries = run?.entries ?? [];
    const blendFrames = run?.blendFrames ?? 0;
    const blendMs = run?.blendMs ?? 0;

    writeFileSync(
      join(dir, 'skyblend.json'),
      `${JSON.stringify({ before, blendFrames, blendMs, entries, last }, undefined, 1)}\n`
    );
    results.push({
      detail: `before: shown vs live ${shGap(before.shown, before.live).toExponential(2)}; live moved by ${scale.toExponential(2)}; blend ${String(blendFrames)} frames over ${String(Math.round(blendMs))} ms; entries ${entries.join(',')}; end gap ${shGap(last.shown, last.live).toExponential(2)}`,
      item: `${map}: a sky lever change crosses the ambient's sky SH (entry sky-cube, blend >= 20 frames and >= 300 ms, starts and ends equal to the live SH)`,
      ok:
        shGap(before.shown, before.live) <= 1e-4 * Math.max(1, scale) &&
        scale > 1e-3 &&
        entries.includes('sky-cube') &&
        blendFrames >= 20 &&
        blendMs >= 300 &&
        shGap(last.shown, last.live) <= 1e-4 * Math.max(1, scale)
    });
    results.push(await consoleVerdict(browser, dir, `${map} skyblend`));
  } catch (error) {
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${map}: skyblend run`,
      ok: false
    });
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/** The Clouds quality levels the cycle mode walks, twice (T-450 final validator, item 1). */
const CLOUD_CYCLE = [
  'classic',
  'low',
  'medium',
  'high',
  'ultra',
  'classic'
] as const;

/** Frames a level lives in the fast rounds of the cycle mode. */
const CYCLE_FAST = [2, 6, 12, 20, 30, 45] as const;

/** The suns the cycle mode walks at: noon and dusk (`sky.elevationOffset`, as the sky checks set them). */
const CYCLE_SUNS = [
  ['noon', 35],
  ['dusk', -22]
] as const;

/**
 * The cycle mode (T-450 final validator, item 1): every Clouds level change must leave no page error. On the map's kitchen
 * sink at all-highest, at noon and at dusk, Clouds quality walks classic, low, medium, high, ultra and back to classic
 * twice: once settled (90 frames a level) and once fast (3 frames a level, so a level is torn down while its sky still
 * compiles), then a lever reset; any console error, WebGPU validation message or page error fails the map.
 */
const runCycle = async (
  server: { url: string },
  map: string
): Promise<Result[]> => {
  const results: Result[] = [];
  const dir = join(out, 'cycle', map);
  const browser = createBrowser();

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run(['open', `${server.url}?match&debug&sink&map=${map}`]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      'window.botzin?.sink !== undefined && window.botzin?.graphics !== undefined && window.botzin?.levers !== undefined',
      `the ${map} sink`
    );
    await applyUltra(browser);
    await browser.evaluate(frames(60));

    let changes = 0;
    let resets = 0;

    for (const [sun, offset] of CYCLE_SUNS) {
      await browser.evaluate(
        `window.botzin.levers.set('sky.elevationOffset', ${String(offset)})`
      );
      await browser.evaluate(frames(60));

      // Settled, then fast: a level torn down at 2 to 45 frames old, so inside its compile, its anchor's four readbacks
      // and its first bakes (the validator's errors came from a sky disposed while `measureAnchor` awaited a readback).
      for (const settles of [[90], CYCLE_FAST]) {
        for (const [index, level] of CLOUD_CYCLE.entries()) {
          const report = await browser.evaluate<unknown>(
            `window.botzin.graphics.set('cloudsQuality', '${level}')`
          );

          if (
            typeof report === 'object' &&
            report !== null &&
            'error' in report
          ) {
            throw new Error(
              `cloudsQuality ${level} refused: ${JSON.stringify(report)}`
            );
          }

          changes += 1;
          await browser.evaluate(frames(settles[index % settles.length] ?? 3));
        }
      }

      // The `modern.ts --mixes` pattern in one call: a lever reset, all-classic, then all-highest (the sky the last mix
      // built is disposed by the reset and a new one built at once), torn down again after each settle.
      for (const settle of CYCLE_FAST) {
        await browser.evaluate(
          "(async () => { await window.botzin.levers.reset(); window.botzin.graphics.applyToAll('classic'); return window.botzin.graphics.setMany({ cloudsQuality: 'ultra', shadowQuality: 'ultra' }); })()"
        );
        await browser.evaluate(
          `window.botzin.levers.set('sky.elevationOffset', ${String(offset)})`
        );
        resets += 1;
        await browser.evaluate(frames(settle));
      }

      // Every compile and readback the fast round left in flight settles, and the last level's frame is kept.
      await Bun.sleep(3000);
      await browser.evaluate(frames(30));
      await shoot(browser, join(dir, `${sun}.png`));
      await browser.evaluate(
        '(async () => { await window.botzin.levers.reset(); return true; })()'
      );
      await applyUltra(browser);
      await browser.evaluate(frames(30));
    }

    await Bun.sleep(2000);
    results.push({
      detail: `${String(changes)} Clouds level changes and ${String(resets)} reset-and-rebuild mixes at ${CYCLE_SUNS.map(([sun]) => sun).join(' and ')}`,
      item: `${map}: the Clouds level cycle ran`,
      ok: changes === CLOUD_CYCLE.length * 2 * CYCLE_SUNS.length
    });
    results.push(await consoleVerdict(browser, dir, `${map} cycle`));
  } catch (error) {
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${map}: cycle run`,
      ok: false
    });
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/** The clouds' read-out the drift mode takes from `feature:sky` (`features/sky.ts` `describe`). */
type CloudRead = {
  drift: { angle: number; speed: number };
  offset: [number, number];
  t: number;
};

/** Metres per cloud-map tile (`clouds-params.ts` `TILE_METRES`). */
const TILE_METRES = 8192;

/** The drift pose's height (`features/sky.ts` `groundWide`): 800 m across at the 90 degree horizontal FOV. */
const WIDE_HEIGHT = 400;

/** Pixels per block of the drift mode's ratio maps. */
const DRIFT_BLOCK = 8;

/** The wind the drift mode sets: azimuth (degrees from Torque +y toward +x) and speed, and the clouds' metres a second per unit. */
const DRIFT_WIND = { azimuth: 60, cloudSpeed: 10, speed: 4 } as const;

/** Page code: the clouds' offset and drift with the page clock (null before the clouds exist). */
const CLOUD_READ =
  '(() => { const c = window.botzin.feature.describe().feature?.clouds; return c ? { drift: c.drift, offset: c.offset, t: performance.now() } : null; })()';

/** The shortest signed wrap of a tile-unit difference. */
const wrapTile = (value: number) => value - Math.round(value);

/**
 * The drift mode (T-450 final validator, item 2): on `feature:sky`, straight down from 400 m, at each Clouds level low to
 * ultra, the ground's cloud-shadow mask (the on/off luma ratio, the static ground cancels) must:
 *   move between two frames 3 s apart by the clouds' integrated scroll (the offset's change times the tile), within
 *     25 % or 2 blocks, the best match far better than no move;
 *   move along the wind (the offset's change points along the `weather` wind within 5 degrees) at its speed (the
 *     offset's rate within 15 % of wind x `clouds.speed`);
 * and, before any wind (one scroll offset, coverage 1), be the same mask at every level (correlation with low's at least
 * 0.9, each with shape).
 */
const runDrift = async (server: { url: string }): Promise<Result[]> => {
  const results: Result[] = [];
  const dir = join(out, 'drift', 'feature-sky');
  const browser = createBrowser();
  const pixelsPerMetre = width / (2 * WIDE_HEIGHT);

  mkdirSync(dir, { recursive: true });

  /** Two reads around a screenshot: the frame and the mean read. */
  const capture = async (path: string) => {
    const before = await browser.evaluate<CloudRead | null>(CLOUD_READ);
    const image = await shoot(browser, path);
    const after = await browser.evaluate<CloudRead | null>(CLOUD_READ);

    if (
      before === null ||
      before === undefined ||
      after === null ||
      after === undefined
    )
      throw new Error('no clouds read-out on feature:sky');

    return { after, before, image };
  };
  /** Sets levers; throws on a refusal. */
  const setLevers = async (values: Record<string, unknown>) => {
    const set = await browser.evaluate<unknown>(
      `window.botzin.levers.setMany(${JSON.stringify(values)})`
    );

    if (typeof set === 'object' && set !== null && 'error' in set)
      throw new Error(`levers refused: ${JSON.stringify(set)}`);
  };
  /** Sets the level on all-classic with the real-time lighting model (the cloud shadow rides the sun term). */
  const setLevel = async (level: string) => {
    await browser.evaluate("window.botzin.graphics.applyToAll('classic')");

    const report = await browser.evaluate<unknown>(
      `window.botzin.graphics.setMany({ cloudsQuality: '${level}', shadowQuality: 'medium' })`
    );

    if (typeof report === 'object' && report !== null && 'error' in report)
      throw new Error(`${level} refused: ${JSON.stringify(report)}`);
  };

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run(['open', `${server.url}?match&debug&feature=sky`]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      'window.botzin?.feature !== undefined && window.botzin?.graphics !== undefined && window.botzin?.levers !== undefined',
      'the sky feature'
    );
    await browser.evaluate("window.botzin.feature.setPose('groundWide')");

    const base = {
      'clouds.evolvePeriod': 600,
      'clouds.speed': DRIFT_WIND.cloudSpeed,
      'clouds.windEase': 0.5,
      'fog.distanceScale': 4,
      'fog.visibleScale': 4,
      'weather.windAzimuth': DRIFT_WIND.azimuth,
      'weather.windOverride': true
    };
    const radians = (DRIFT_WIND.azimuth * Math.PI) / 180;
    // The wind in scene XZ: Torque (sin, cos) of the azimuth is scene (x, -y).
    const wind = [Math.sin(radians), -Math.cos(radians)] as const;
    const still: Record<string, RatioMap> = {};

    // The mask pass first, with no wind ever set: a level change rebuilds the clouds with their scroll at zero, so every
    // level's still frame is at one offset (the evolution's 600 s period moves the shapes little in a minute). Coverage 1
    // shades up to half the ground, so every 800 m window holds patch edges to compare.
    for (const level of ['low', 'medium', 'high', 'ultra']) {
      await setLevel(level);
      await setLevers({
        ...base,
        'clouds.coverage': 1,
        'weather.windSpeed': 0
      });
      await Bun.sleep(4000);

      const stillOn = await shoot(browser, join(dir, `${level}.still.png`));

      await setLevers({ 'clouds.coverage': 0 });
      await Bun.sleep(1500);

      const stillOff = await shoot(
        browser,
        join(dir, `${level}.still-off.png`)
      );

      still[level] = ratioMap(stillOn, stillOff, DRIFT_BLOCK);
    }

    for (const level of ['low', 'medium', 'high', 'ultra']) {
      await setLevel(level);
      await setLevers({
        ...base,
        'clouds.coverage': -1,
        'weather.windSpeed': DRIFT_WIND.speed
      });
      await Bun.sleep(4000);

      const a = await capture(join(dir, `${level}.a.png`));

      await Bun.sleep(3000);

      const b = await capture(join(dir, `${level}.b.png`));

      // The ground without cloud shadow (coverage 0): the ratios' denominator.
      await setLevers({ 'clouds.coverage': 0 });
      await Bun.sleep(1500);

      const off = await shoot(browser, join(dir, `${level}.off.png`));

      await setLevers({ 'clouds.coverage': -1 });

      const mapA = ratioMap(a.image, off, DRIFT_BLOCK);
      const mapB = ratioMap(b.image, off, DRIFT_BLOCK);

      /** A capture's offset and time, the mean of its two reads. */
      const middle = (read: { after: CloudRead; before: CloudRead }) => ({
        t: (read.before.t + read.after.t) / 2,
        x:
          read.before.offset[0] +
          wrapTile(read.after.offset[0] - read.before.offset[0]) / 2,
        z:
          read.before.offset[1] +
          wrapTile(read.after.offset[1] - read.before.offset[1]) / 2
      });
      const ma = middle(a);
      const mb = middle(b);
      // The scroll in scene metres between the two frames; the frame's x is scene +x, its y (down) scene +z.
      const metres = [
        wrapTile(mb.x - ma.x) * TILE_METRES,
        wrapTile(mb.z - ma.z) * TILE_METRES
      ] as const;
      const expected = [
        (metres[0] * pixelsPerMetre) / DRIFT_BLOCK,
        (metres[1] * pixelsPerMetre) / DRIFT_BLOCK
      ] as const;
      // The reads' own spread over a screenshot, in blocks: the frame was taken somewhere inside it.
      const blur =
        ((Math.hypot(
          wrapTile(a.after.offset[0] - a.before.offset[0]),
          wrapTile(a.after.offset[1] - a.before.offset[1])
        ) +
          Math.hypot(
            wrapTile(b.after.offset[0] - b.before.offset[0]),
            wrapTile(b.after.offset[1] - b.before.offset[1])
          )) *
          TILE_METRES *
          pixelsPerMetre) /
        DRIFT_BLOCK /
        2;
      const reach = Math.ceil(Math.hypot(expected[0], expected[1]) * 1.6) + 4;
      const shift = bestShift(mapA, mapB, reach);
      const miss = Math.hypot(shift.x - expected[0], shift.y - expected[1]);
      const length = Math.hypot(expected[0], expected[1]);
      const upwind = Math.hypot(shift.x + expected[0], shift.y + expected[1]);
      const seconds = (mb.t - ma.t) / 1000;
      const rate = Math.hypot(metres[0], metres[1]) / Math.max(seconds, 1e-3);
      const along =
        Math.hypot(metres[0], metres[1]) > 0
          ? (metres[0] * wind[0] + metres[1] * wind[1]) /
            Math.hypot(metres[0], metres[1])
          : 0;
      const spread = ratioSpread(mapA);

      writeFileSync(
        join(dir, `${level}.drift.json`),
        `${JSON.stringify({ a: { after: a.after, before: a.before }, b: { after: b.after, before: b.before }, blur, expected, metres, pixelsPerMetre, rate, seconds, shift, spread, upwind }, undefined, 1)}
`
      );
      results.push({
        detail: `scroll ${metres.map((value) => value.toFixed(1)).join(',')} m over ${seconds.toFixed(2)} s = ${rate.toFixed(1)} m/s (wind ${String(DRIFT_WIND.speed)} x clouds.speed ${String(DRIFT_WIND.cloudSpeed)} = ${String(DRIFT_WIND.speed * DRIFT_WIND.cloudSpeed)}), cos to the wind ${along.toFixed(3)}`,
        item: `drift ${level}: the clouds scroll along the wind at its speed (cos >= 0.996, rate within 15 %)`,
        ok:
          along >= 0.996 &&
          Math.abs(rate - DRIFT_WIND.speed * DRIFT_WIND.cloudSpeed) <=
            0.15 * DRIFT_WIND.speed * DRIFT_WIND.cloudSpeed
      });
      results.push({
        detail: `mask moved ${shift.x.toFixed(2)},${shift.y.toFixed(2)} blocks, scroll ${expected[0].toFixed(2)},${expected[1].toFixed(2)} (miss ${miss.toFixed(2)}, upwind miss ${upwind.toFixed(2)}, read spread ${blur.toFixed(2)}); difference ${shift.error.toFixed(4)} moved vs ${shift.still.toFixed(4)} still; mask spread ${spread.toFixed(3)}`,
        item: `drift ${level}: the ground's cloud-shadow patches move with the clouds (miss <= 25 % or 2 blocks + read spread, best match < 0.6 x unmoved)`,
        ok:
          spread > 0.02 &&
          length > 4 &&
          miss <= Math.max(0.25 * length, 2) + blur &&
          shift.error < 0.6 * shift.still
      });
    }

    const reference = still.low;

    for (const level of ['low', 'medium', 'high', 'ultra']) {
      const map = still[level];

      if (map === undefined || reference === undefined) continue;

      const spread = ratioSpread(map);
      const correlation = ratioCorrelation(reference, map);

      // One 800 m view is too small a sample of the shaded share; the cap is `modern-sky-check.ts`'s, over nine patches.
      results.push({
        detail: `correlation with low's mask ${correlation.toFixed(3)}, mask spread ${spread.toFixed(3)} (low's ${ratioSpread(reference).toFixed(3)})`,
        item: `mask ${level}: the same ground mask as low (correlation >= 0.9, both masks with shape: spread >= 0.02)`,
        ok:
          correlation >= 0.9 && spread >= 0.02 && ratioSpread(reference) >= 0.02
      });
    }

    results.push(await consoleVerdict(browser, dir, 'feature:sky drift'));
  } catch (error) {
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: 'drift run',
      ok: false
    });
  } finally {
    await browser.run(['close']).catch(() => '');
  }

  return results;
};

/** Runs the mode on every map; prints one line per verdict and the summary line. */
const main = async () => {
  mkdirSync(out, { recursive: true });

  const server = await startServer();
  const results: Result[] = [];

  try {
    if (mode === 'drift') results.push(...(await runDrift(server)));

    for (const map of mode === 'drift' ? [] : maps) {
      const run =
        mode === 'cycle'
          ? runCycle
          : mode === 'motion'
            ? runMotion
            : mode === 'memory'
              ? runMemory
              : mode === 'leaks'
                ? runLeaks
                : mode === 'probe'
                  ? runProbe
                  : mode === 'skyblend'
                    ? runSkyBlend
                    : runShots;

      results.push(...(await run(server, map)));
    }
  } finally {
    server.stop();
  }

  for (const result of results)
    console.log(
      `${result.ok ? 'PASS' : 'FAIL'} ${result.item}: ${result.detail}`
    );

  const passed = results.length > 0 && results.every((result) => result.ok);

  writeFileSync(
    join(out, `summary.${mode}.json`),
    `${JSON.stringify({ height, maps, mode, results, width }, undefined, 1)}\n`
  );
  console.log(
    `${passed ? 'PASS' : 'FAIL'} modern-match summary: ${String(results.filter((result) => result.ok).length)}/${String(results.length)} checks, mode ${mode}, maps ${maps.join(',')} at ${sizeText}, out ${out}`
  );

  return passed ? 0 : 1;
};

process.exit(await main());
