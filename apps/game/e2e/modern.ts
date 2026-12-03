// T-452: the Modern milestone's measurement harness. It opens validation scenes (the kitchen sink on a map, or a feature
// scene) on the real GPU at a given size and settings mix, sets levers through the console, saves one frame per named
// camera pose (plus the triggered strike and explosion), checks each frame is drawn, and writes the scene's
// `window.botzin.perf.snapshot()` JSON; `--compare-classic` also captures a Classic match from the world_1 sink's `sky`
// pose and scores the two frames (the 95 % look rule). Same lifecycle as the other harnesses (T-281): the slice, muted,
// headed on the real GPU, a hard timeout, every server and browser stopped on every exit path. Console commands only
// (INV-LEVERS-002). Dev server only (the world loads from work/, spec: docs/specs/release/versions.md#static-release-staging).
//
//   bun run e2e/modern.ts [--scenes sink:world_1,sink:swamp,sink:world_4,sink:metalworld_2,feature:caster]
//     [--size 2560x1440] [--settings classic|low|medium|high|ultra|<json>] [--levers <json>] [--perf-frames 300]
//     [--poses bot,sky] [--camera 'x,y,z;tx,ty,tz;fov|...'] [--no-triggers] [--compare-classic] [--variants FILE] [--out DIR] [--port N] [--timeout 900] [--swiftshader]
//     [--mixes '<name>=<json>|<name>=<json>'] [--mix-settle 64] [--pairs [settings]] [--pair-levels classic,low,high]
//     [--guard-search]
//
// `--pairs` (T-450 fix wave, `modern-pairs.ts`): every distinct mix of two of the settings at the pair levels, one frame,
// the drawn check and the console problems per mix, `<scene>/pairs.json`. `--guard-search`: the sink's shadow guard also
// reads its nine diagnostic suns (the verdict stays the mission's sun).
//
// A feature scene whose `describe()` gives `probes` (screen fractions, `{ inside, outside }`) has each frame's luma
// measured there: one `PROBE <scene>/<pose> inside=<luma> outside=<luma> ratio=<inside/outside>` line per frame and
// `<out>/<scene>/probes.json` (T-454, the `shadows` scene).
//
// `--mixes` (T-456) runs several settings mixes in one page instead of the pose and trigger flow: for each mix it sets
// the settings on all-classic (a `"levers"` key in the JSON is set through `window.botzin.levers.setMany`), draws
// `--mix-settle` frames (a temporal resolve converges), takes `<pose>.<mix>.png` per pose with the edge-gradient measure
// (`edgeStats`), then `perf.<mix>.json` over `--perf-frames` frames.
//
// `--variants FILE` (T-457, `modern-variants.ts`): after the scene's own frames and snapshot, one frame per pose and one
// snapshot per variant of the file, and `<out>/<scene>/variants.json`.
//
// Output: <out>/<scene>/<pose>.png, <out>/<scene>/perf.json, <out>/summary.json and one summary line,
// `PASS|FAIL modern summary: ...`. The default <out> is work/runs/<key>/modern/ (`tooling/run-record key`), else
// work/modern/<time>/ when the key cannot be computed.
// spec: docs/specs/game/scenes/validation.md#the-harness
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
import {
  agreement,
  edgeStats,
  frameStats,
  isDrawn,
  probeLuma
} from './modern-frames.ts';
import {
  DEFAULT_PAIR_LEVELS,
  DEFAULT_PAIR_SETTINGS,
  pairMixes
} from './modern-pairs.ts';
import { runVariants } from './modern-variants.ts';
import { gamePageUrl } from './page-url.ts';
import { assertNoProfile } from './srgb-capture.ts';

await enterHarness('modern', 900);

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 120_000;
const POLL_MS = 150;
/** Frames drawn after a pose or lever change before the frame is taken. */
const SETTLE_FRAMES = 20;
/** The tolerance and the share of the `--compare-classic` look check (AGENTS.md: visual parity is 95 %). */
const CLASSIC_TOLERANCE = 12;
const CLASSIC_SHARE = 0.95;
const DEFAULT_SCENES =
  'sink:world_1,sink:swamp,sink:world_4,sink:metalworld_2,feature:caster';
/** The thunderstorm sink: its frames add a lightning strike. */
const STORM_MAPS = new Set(['deadcolony', 'swamp']);

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};
const sizeText = arg('size') ?? '2560x1440';
const [width = 2560, height = 1440] = sizeText.split('x').map(Number);
const settings = arg('settings') ?? 'classic';
const levers = arg('levers');
const perfFrames = Number(arg('perf-frames') ?? 300);
const compareClassic = process.argv.includes('--compare-classic');
/** `--poses a,b`: only these poses (a narrow smoke); every pose by default. */
const onlyPoses = arg('poses')?.split(',');
/** `--camera 'x,y,z;tx,ty,tz;fov|...'` (Torque world): an extra `camera<i>.png` frame from each free camera. */
const cameraText = arg('camera');
/** `--variants FILE`: settings and lever variants measured in the same boot (T-457). */
const variantsFile = arg('variants');
/** `--no-triggers`: skip the explosion and strike frames. */
const triggers = !process.argv.includes('--no-triggers');
/** `--mixes name=json|name=json`: named settings mixes run in one page (T-456). */
const mixes = arg('mixes')
  ?.split('|')
  .map((entry) => {
    const at = entry.indexOf('=');

    if (at <= 0) throw new Error(`--mixes: ${entry} is not <name>=<json>`);

    return { json: entry.slice(at + 1), name: entry.slice(0, at) };
  });
/** Frames drawn after a mix is applied, before its frames (a temporal history converges in about 32). */
const mixSettle = Number(arg('mix-settle') ?? 64);
/**
 * `--pairs [settings]` (T-450 fix wave): the pair sweep of `modern-pairs.ts` in one page per scene, every distinct mix of
 * two of the settings (default: Shadow, Volumetrics, AA, Reflection, GI, AO) at `--pair-levels` (default
 * `classic,low,high`); per mix a frame of the first pose, the drawn check and the console problems since the mix.
 */
const pairsWanted = process.argv.includes('--pairs');
/** `--guard-search`: the shadow guard also reads its nine diagnostic suns (`search` in `shadow.<mix>.json`; never the verdict). */
const guardSearch = process.argv.includes('--guard-search');
const pairsArg = arg('pairs');
const pairs = pairsWanted
  ? pairMixes(
      pairsArg === undefined || pairsArg.startsWith('--')
        ? DEFAULT_PAIR_SETTINGS
        : pairsArg.split(','),
      arg('pair-levels')?.split(',') ?? DEFAULT_PAIR_LEVELS
    )
  : undefined;
const scenes = (arg('scenes') ?? DEFAULT_SCENES).split(',').map((entry) => {
  const [kind = '', name = ''] = entry.split(':');

  if ((kind !== 'sink' && kind !== 'feature') || name === '') {
    throw new Error(`--scenes: ${entry} is not sink:<map> or feature:<name>`);
  }

  return { kind, name };
});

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
    { cwd: ROOT, stderr: 'ignore', stdout: 'pipe' }
  );
  const match = /^key: (\S+)/mu.exec(child.stdout.toString());

  return match?.[1];
};
const out =
  arg('out') ??
  (() => {
    const key = runKey();

    return key === undefined
      ? join(
          ROOT,
          'work',
          'modern',
          new Date().toISOString().replaceAll(':', '-')
        )
      : join(ROOT, 'work', 'runs', key, 'modern');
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

/** Starts `astro dev` on a free port with the e2e config and waits until it answers. */
const startServer = async () => {
  // `--port N`: a fixed port, so parallel worktrees keep theirs apart; a free one otherwise.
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

/**
 * The page expression that is true once the Modern lighting has settled (T-467): the ambient's static BVH built, its
 * rebake scheduler idle with nothing pending, and the probe GI baked. True at once when no Modern ambient is built
 * (Classic), so a Classic frame waits for nothing.
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
const LIGHTING_SETTLED = `(() => { const d = window.botzin.match?.pipeline?.(); const a = d?.ambient; if (a === undefined) return true; const s = a.scheduler; return a.bvh !== 'building' && s.state === 'idle' && s.pending === 0 && (a.probes === null || a.probes.ready); })()`;

/** The longest the shadow guard may take: nine suns, each settling the lighting (T-467). */
const SHADOW_GUARD_TIMEOUT_MS = 300_000;

/** The longest wait for the lighting to settle: a GI rebake at `ultra` takes a few seconds on the host. */
const LIGHTING_TIMEOUT_MS = 90_000;

/**
 * Waits until the Modern lighting has settled (`LIGHTING_SETTLED`), then draws `count` frames so the rebake's blend and
 * a temporal resolve converge. Without it a frame is taken before the probe GI has baked (darker, with a dark probe
 * block on iceland: T-467).
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
const settleLighting = async (browser: Browser, count: number) => {
  await drawFrames(browser, 2);
  await waitFor(
    browser,
    LIGHTING_SETTLED,
    'the lighting to settle',
    LIGHTING_TIMEOUT_MS
  );
  await drawFrames(browser, count);
};

/** Waits until the page has drawn `count` more frames (the perf probe's CPU window counts them). */
const drawFrames = async (
  browser: Browser,
  count: number,
  timeout = 60_000
) => {
  await browser.evaluate('window.botzin.perf.reset()');
  await waitFor(
    browser,
    `window.botzin.perf.samples().cpu >= ${String(count)}`,
    `${String(count)} frames`,
    timeout
  );
};

/**
 * Hides everything over the canvas (the DOM HUD, the Inspector), so a screenshot holds the frame alone. The Inspector's
 * own elements (its FPS toggle sets its own visibility) are taken out of the layout (`DEV_INSPECTOR_MARKER`).
 */
const HIDE = `(() => { let s = document.getElementById('modern-harness-hide'); if (s === null) { s = document.createElement('style'); s.id = 'modern-harness-hide'; document.head.append(s); } s.textContent = 'body > *:not(#game) { visibility: hidden !important; } #game main > *:not(canvas) { visibility: hidden !important; } [data-testid=botzin-dev-inspector], [data-testid=botzin-dev-inspector] *, .profiler-toggle, .profiler-panel, .profiler-shell { display: none !important; }'; return true; })()`;

/** The scene's own numbers without the canvas HUD (`scenes/match/validation/scene-stats.ts`), as `frameStats` gives them. */
type SceneStats = ReturnType<typeof frameStats>;

/**
 * Takes the page's frame into `path`, checks it carries no colour profile, decodes it and scores it. With `seam` (`sink`
 * or `feature`), `drawn` is judged on the scene read back with no overlay layer (`sceneStats`), not on the screenshot:
 * the canvas HUD (radar, wind arrow, nameplates) drawn over a black or flat scene kept the screenshot above the bounds
 * (T-450 wave-B fix); `scene` holds those numbers.
 */
const shoot = async (browser: Browser, path: string, seam?: string) => {
  await browser.evaluate(HIDE);
  await browser.run(['screenshot', path]);

  const bytes = new Uint8Array(readFileSync(path));

  assertNoProfile(bytes, path);

  const image = decodePng(bytes);
  const stats = frameStats(image);
  const scene =
    seam === undefined
      ? undefined
      : ((await browser.evaluate<null | SceneStats>(
          `window.botzin.${seam}.sceneStats?.() ?? null`
        )) ?? undefined);

  return { drawn: isDrawn(scene ?? stats), image, scene, stats };
};

/** One frame's line: the screenshot's luma and, when read, the HUD-free scene's. */
const lumaText = (shot: { scene?: SceneStats; stats: SceneStats }) =>
  `luma ${shot.stats.meanLuma.toFixed(1)}${shot.scene === undefined ? '' : ` scene ${shot.scene.meanLuma.toFixed(1)} sd ${shot.scene.lumaStdev.toFixed(1)}`}`;

/** One verdict line. */
type Result = { detail: string; item: string; ok: boolean };

/** The settings commands for `--settings`: a level applies to every setting; JSON is set on top of all-classic. */
const applySettings = async (browser: Browser) => {
  const level = /^(classic|low|medium|high|ultra)$/u.test(settings);
  const report = await browser.evaluate<unknown>(
    level
      ? `window.botzin.graphics.applyToAll(${JSON.stringify(settings)})`
      : `(() => { window.botzin.graphics.applyToAll('classic'); return window.botzin.graphics.setMany(${settings}); })()`
  );

  if (typeof report === 'object' && report !== null && 'error' in report) {
    throw new Error(`--settings refused: ${JSON.stringify(report)}`);
  }
};

/** What a complete perf snapshot holds (the oracle's "perf snapshot JSON complete"). */
const perfComplete = (perf: Record<string, unknown>) => {
  const gpu = perf.gpu as {
    frames?: number;
    passes?: unknown[];
    source?: string;
  };
  const render = perf.render as { drawCalls?: number; triangles?: number };
  const size = perf.renderSize as { height?: number; width?: number };
  const fps = perf.fps as { mean?: number };
  const cpu = perf.cpuFrameMs as { count?: number };
  const adapter = perf.adapter as { architecture?: string; vendor?: string };
  const graphics = perf.graphics as null | { id?: string; settings?: object };
  const missing = [
    gpu.source === 'inspector' ? '' : `gpu.source ${String(gpu.source)}`,
    (gpu.frames ?? 0) > 0 ? '' : 'gpu.frames',
    (gpu.passes?.length ?? 0) > 0 ? '' : 'gpu.passes',
    (cpu.count ?? 0) > 0 ? '' : 'cpuFrameMs',
    (fps.mean ?? 0) > 0 ? '' : 'fps',
    (render.drawCalls ?? 0) > 0 ? '' : 'render.drawCalls',
    (render.triangles ?? 0) > 0 ? '' : 'render.triangles',
    size.width === width && size.height === height
      ? ''
      : `renderSize ${String(size.width)}x${String(size.height)}`,
    (adapter.vendor ?? '') === '' && (adapter.architecture ?? '') === ''
      ? 'adapter'
      : '',
    graphics?.settings === undefined ? 'graphics' : '',
    typeof perf.memory === 'object' ? '' : 'memory'
  ].filter(Boolean);

  return missing;
};

/** What the harness reads of `pipeline.describe().resolve` (T-456). */
type ResolveRecord = {
  readonly kind: string;
  readonly renderScale: number;
  readonly resolution: {
    readonly trace: {
      readonly reason: readonly string[];
      readonly scale: readonly number[];
    };
  };
  readonly scenePassSize: { readonly height: number; readonly width: number };
};

/** The `--mixes` flow (T-456): per mix, frames per pose with the edge measure, then its perf snapshot. */
const runMixes = async (
  browser: Browser,
  seam: string,
  dir: string,
  label: string,
  poseNames: readonly string[]
) => {
  const results: Result[] = [];

  for (const mix of mixes ?? []) {
    const parsed = JSON.parse(mix.json) as Record<string, unknown> & {
      levers?: Record<string, unknown>;
    };
    const { levers: mixLevers, ...mixSettings } = parsed;

    // A marker in the page's console, so `console.json` places each problem after the mix that caused it.
    await browser.evaluate(
      `console.info(${JSON.stringify(`modern-harness: mix ${mix.name}`)})`
    );
    const report = await browser.evaluate<unknown>(
      // T-467: every mix starts from the lever defaults, so a mix never inherits the levers of the one before it.
      // `reset` is asynchronous (it writes every lever, `graphics.*` included): awaited, or it lands after the settings.
      `(async () => { await window.botzin.levers.reset(); window.botzin.graphics.applyToAll('classic'); return window.botzin.graphics.setMany(${JSON.stringify(mixSettings)}); })()`
    );

    if (typeof report === 'object' && report !== null && 'error' in report) {
      results.push({
        detail: JSON.stringify(report),
        item: `${label} ${mix.name}: settings`,
        ok: false
      });
      continue;
    }

    if (mixLevers !== undefined) {
      const set = await browser.evaluate<unknown>(
        `window.botzin.levers.setMany(${JSON.stringify(mixLevers)})`
      );

      if (typeof set === 'object' && set !== null && 'error' in set) {
        results.push({
          detail: JSON.stringify(set),
          item: `${label} ${mix.name}: levers`,
          ok: false
        });
        continue;
      }
    }

    const shots: string[] = [];
    let drawn = true;

    for (const pose of poseNames) {
      await browser.evaluate(
        `window.botzin.${seam}.setPose(${JSON.stringify(pose)})`
      );
      await settleLighting(browser, mixSettle);

      const shot = await shoot(
        browser,
        join(dir, `${pose}.${mix.name}.png`),
        seam
      );
      const edges = edgeStats(shot.image);

      drawn &&= shot.drawn;
      shots.push(
        `${pose} hard ${String(edges.hardEdges)} (${(edges.hardShare * 100).toFixed(3)}%) meanStep ${edges.meanStep.toFixed(3)} ${lumaText(shot)}`
      );
    }

    if (seam === 'sink') {
      // The sun-shadow guard (T-450 wave-B shadow fix): the ground in the bot's shadow against the ground beside it, at
      // the `bot` pose; `shadow.<mix>.json` and one verdict whenever a sun shadow is built.
      await browser.evaluate("window.botzin.sink.setPose('bot')");
      await drawFrames(browser, SETTLE_FRAMES);

      // T-467: the guard settles the lighting after each of its nine suns, longer than one evaluation may take: it is
      // started, and its result polled from the page.
      await browser.evaluate(
        '(() => { window.__botzinShadow = undefined; const run = window.botzin.sink.shadowCheck?.(true, ' +
          JSON.stringify(guardSearch) +
          '); if (run === undefined) { window.__botzinShadow = null; return true; } run.then((result) => { window.__botzinShadow = result === null ? null : JSON.parse(JSON.stringify(result)); }, (error) => { window.__botzinShadow = { pass: false, why: String(error) }; }); return true; })()'
      );
      await waitFor(
        browser,
        'window.__botzinShadow !== undefined',
        'the shadow guard',
        SHADOW_GUARD_TIMEOUT_MS
      );
      const shadow = await browser.evaluate<null | {
        caster?: null | { caster?: string; pass?: boolean; ratio?: number };
        pass?: boolean;
        ratio?: number;
      }>('window.__botzinShadow');

      if (shadow !== null && shadow !== undefined) {
        // The check's own view, kept for a look, then the pose back.
        await shoot(browser, join(dir, `shadow.${mix.name}.png`));
        await browser.evaluate("window.botzin.sink.setPose('bot')");
        writeFileSync(
          join(dir, `shadow.${mix.name}.json`),
          `${JSON.stringify(shadow, undefined, 1)}\n`
        );
        results.push({
          detail: `ratio ${String(shadow.ratio?.toFixed(3))}; see ${join(dir, `shadow.${mix.name}.json`)}`,
          item: `${label} ${mix.name}: the bot's sun shadow reads darker than the ground beside it`,
          ok: shadow.pass === true
        });
        // T-467 round 4: the guard's second probe, a building's or a large shape's shadow on the ground.
        if (shadow.caster !== null && shadow.caster !== undefined) {
          results.push({
            detail: `${String(shadow.caster.caster)} ratio ${String(shadow.caster.ratio?.toFixed(3))}`,
            item: `${label} ${mix.name}: a large caster's sun shadow reads darker than the ground beside it`,
            ok: shadow.caster.pass === true
          });
        }
      }
    }

    if (seam === 'feature') {
      // T-459: a feature's own frame check, per mix, at the first pose: `check.<mix>.json` and one verdict.
      await browser.evaluate(
        `window.botzin.feature.setPose(${JSON.stringify(poseNames[0] ?? '')})`
      );
      await drawFrames(browser, SETTLE_FRAMES);

      const check = await browser.evaluate<null | { pass?: boolean }>(
        'window.botzin.feature.check?.().then((result) => JSON.parse(JSON.stringify(result))) ?? null'
      );

      if (check !== null && check !== undefined) {
        writeFileSync(
          join(dir, `check.${mix.name}.json`),
          `${JSON.stringify(check, undefined, 1)}\n`
        );
        results.push({
          detail: `see ${join(dir, `check.${mix.name}.json`)}`,
          item: `${label} ${mix.name}: the feature's frame check`,
          ok: check.pass === true
        });
      }
    }

    await drawFrames(browser, perfFrames, 180_000);

    const perf =
      (await browser.evaluate<Record<string, unknown>>(
        `JSON.parse(JSON.stringify(window.botzin.perf.snapshot(${String(perfFrames)})))`
      )) ?? {};

    writeFileSync(
      join(dir, `perf.${mix.name}.json`),
      `${JSON.stringify(perf, undefined, 1)}\n`
    );

    const gpu = perf.gpu as
      undefined | { frameMs?: { mean?: number; p90?: number } };
    const fps = perf.fps as undefined | { mean?: number };
    const resolve = (
      perf.pipeline as null | undefined | { resolve?: ResolveRecord }
    )?.resolve;
    const trace = resolve?.resolution.trace;
    // The frame cap the page resolved, not only the mix's own keys: a level turns it on too (`low` caps at 30, T-456),
    // and judging such a mix as uncapped left a standing FAIL (T-466).
    const resolvedCap = (await browser.evaluate<{
      limitFps: unknown;
      targetFps: unknown;
    }>(
      "({ limitFps: window.botzin.graphics.get('limitFps'), targetFps: window.botzin.graphics.get('targetFps') })"
    )) ?? { limitFps: undefined, targetFps: undefined };
    const capped =
      mixSettings.limitFps === true || resolvedCap.limitFps === true;
    const cap =
      typeof mixSettings.targetFps === 'number'
        ? mixSettings.targetFps
        : typeof resolvedCap.targetFps === 'number'
          ? resolvedCap.targetFps
          : 60;
    // A capped mix is judged by its rate: the Inspector resolves no timestamps on the skipped callbacks.
    const measured = capped
      ? Math.abs((fps?.mean ?? 0) - cap) <= 0.05 * cap
      : perfComplete(perf).length === 0;
    const resolved =
      resolve === undefined
        ? ''
        : `; resolve ${resolve.kind} scale ${String(resolve.renderScale)} scene ${String(resolve.scenePassSize.width)}x${String(resolve.scenePassSize.height)}`;
    const traced =
      trace === undefined || trace.scale.length === 0
        ? ''
        : `; trace ${String(trace.scale.length)} frames, scale ${String(trace.scale[0])} to ${String(trace.scale.at(-1))}, moves ${trace.reason.filter((reason) => reason !== 'hold').join(',')}`;

    results.push({
      detail: `${shots.join('; ')}; gpu ${String(gpu?.frameMs?.mean?.toFixed(3))} ms, fps ${String(fps?.mean?.toFixed(1))}${resolved}${traced}`,
      item: `${label} ${mix.name}: frames drawn, edge measure and ${capped ? `fps within 5% of ${String(cap)}` : 'perf'}`,
      ok: drawn && shots.length === poseNames.length && measured
    });
  }

  return results;
};

/**
 * The `--pairs` flow (T-450 fix wave): per mix, on top of all-classic and the lever defaults, the lighting settled and
 * `--mix-settle` frames drawn, one frame of `pose` (`<pose>.<mix>.png`), the drawn check on the HUD-free scene, and the
 * console problems logged since the mix's marker. One verdict per mix; `pairs.json` holds every mix's numbers.
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
const runPairs = async (
  browser: Browser,
  seam: string,
  dir: string,
  label: string,
  pose: string,
  sweep: NonNullable<typeof pairs>
) => {
  const results: Result[] = [];
  const rows: {
    drawn: boolean;
    luma: number;
    name: string;
    problems: string[];
    settings: Record<string, string>;
  }[] = [];
  let seen = 0;
  let seenErrors = 0;

  for (const mix of sweep) {
    await browser.evaluate(
      `console.info(${JSON.stringify(`modern-harness: mix ${mix.name}`)})`
    );
    const report = await browser.evaluate<unknown>(
      `(async () => { await window.botzin.levers.reset(); window.botzin.graphics.applyToAll('classic'); return window.botzin.graphics.setMany(${JSON.stringify(mix.settings)}); })()`
    );

    await browser.evaluate(
      `window.botzin.${seam}.setPose(${JSON.stringify(pose)})`
    );
    await settleLighting(browser, mixSettle);

    const shot = await shoot(
      browser,
      join(dir, `${pose}.${mix.name}.png`),
      seam
    );
    const messages = parseConsole(await browser.run(['console', '--json']));
    const errors = parseErrors(await browser.run(['errors', '--json']));
    // Console problems and page errors counted apart: the page errors come after every console line in the list.
    const logged = consoleProblems(messages, []);
    const thrown = consoleProblems([], errors);
    const problems = [...logged.slice(seen), ...thrown.slice(seenErrors)];
    const refused =
      typeof report === 'object' && report !== null && 'error' in report
        ? [`settings refused: ${JSON.stringify(report)}`]
        : [];

    seen = logged.length;
    seenErrors = thrown.length;
    rows.push({
      drawn: shot.drawn,
      luma: (shot.scene ?? shot.stats).meanLuma,
      name: mix.name,
      problems: [...refused, ...problems.slice(0, 5)],
      settings: { ...mix.settings }
    });
    results.push({
      detail: `${problems.length === 0 ? '0 problems' : `${String(problems.length)} problems, first: ${(problems[0] ?? '').slice(0, 200)}`}; ${lumaText(shot)}`,
      item: `${label} pair ${mix.name}: drawn, no console error, WebGPU error or page error`,
      ok: shot.drawn && problems.length === 0 && refused.length === 0
    });
  }

  writeFileSync(
    join(dir, 'pairs.json'),
    `${JSON.stringify(rows, undefined, 1)}\n`
  );

  return results;
};

/** A console problem that is a WebGPU validation error (three's `onError` text, Chrome's own). */
const GPU_ERROR = /GPUValidationError|WebGPU.*error|uncaptured GPU error/iu;

/**
 * The page's console and page errors since it opened, kept as `<dir>/console.json`; any console error, WebGPU warning
 * or page error fails the scene (`modern-console.ts`). It also prints T-462's `WEBGPU-ERRORS <scene>: <n>` line.
 */
const consoleVerdict = async (
  browser: Browser,
  dir: string,
  label: string
): Promise<Result> => {
  try {
    const messages = parseConsole(await browser.run(['console', '--json']));
    const errors = parseErrors(await browser.run(['errors', '--json']));
    const problems = consoleProblems(messages, errors);

    // T-462's summary line, kept for its readers: the problems that are WebGPU validation errors.
    console.log(
      `WEBGPU-ERRORS ${label}: ${String(problems.filter((problem) => GPU_ERROR.test(problem)).length)}`
    );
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
  } catch (error) {
    return {
      detail: error instanceof Error ? error.message : String(error),
      item: `${label}: console read`,
      ok: false
    };
  }
};

/** Runs one scene: frames per pose, the triggers, the perf snapshot. Returns its verdicts and the sky frame (world_1). */
const runScene = async (
  server: { url: string },
  scene: { kind: string; name: string }
) => {
  const results: Result[] = [];
  const label = `${scene.kind}-${scene.name.replace('@', '-')}`;
  const dir = join(out, label);
  // T-465: `feature:<name>@<map>` stages a feature under another map's Sun, Sky and weather.
  const [featureName = '', featureMap] = scene.name.split('@');
  const query =
    scene.kind === 'sink'
      ? `?match&debug&inspector&sink&map=${scene.name}`
      : `?match&debug&inspector&feature=${featureName}${featureMap === undefined ? '' : `&map=${featureMap}`}`;
  const seam = scene.kind === 'sink' ? 'sink' : 'feature';
  const browser = createBrowser();
  let sky: Image | undefined;
  let skyPose: string | undefined;

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run(['open', `${server.url}${query}`]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      `window.botzin?.perf !== undefined && window.botzin?.${seam} !== undefined && window.botzin?.levers !== undefined`,
      `the ${label} scene`
    );
    await applySettings(browser);
    if (levers !== undefined) {
      const set = await browser.evaluate<unknown>(
        `window.botzin.levers.setMany(${levers})`
      );

      if (typeof set === 'object' && set !== null && 'error' in set) {
        throw new Error(`--levers refused: ${JSON.stringify(set)}`);
      }
    }

    const poses =
      (await browser.evaluate<Record<string, string>>(
        `window.botzin.${seam}.poses()`
      )) ?? {};

    if (mixes !== undefined) {
      results.push(
        ...(await runMixes(
          browser,
          seam,
          dir,
          label,
          Object.keys(poses).filter(
            (name) => onlyPoses === undefined || onlyPoses.includes(name)
          )
        ))
      );
      return { results, sky, skyPose };
    }
    if (pairs !== undefined) {
      const pose =
        onlyPoses?.[0] ??
        (Object.keys(poses).includes('bot') ? 'bot' : Object.keys(poses)[0]);

      if (pose === undefined) throw new Error(`${label}: no pose for --pairs`);
      results.push(...(await runPairs(browser, seam, dir, label, pose, pairs)));

      return { results, sky, skyPose };
    }
    const frames: {
      drawn: boolean;
      name: string;
      scene?: SceneStats;
      stats: SceneStats;
    }[] = [];
    const probes: Record<
      string,
      { inside: number; outside: number; ratio: number }
    > = {};

    for (const pose of Object.keys(poses).filter(
      (name) => onlyPoses === undefined || onlyPoses.includes(name)
    )) {
      const refused = await browser.evaluate<null | string>(
        `window.botzin.${seam}.setPose(${JSON.stringify(pose)})`
      );

      if (refused !== null && refused !== undefined)
        throw new Error(`pose ${pose}: ${refused}`);
      await settleLighting(browser, SETTLE_FRAMES);

      const shot = await shoot(browser, join(dir, `${pose}.png`), seam);

      frames.push({ ...shot, name: pose });
      if (scene.kind === 'feature') {
        const described = await browser.evaluate<{
          feature?: {
            probes?: null | {
              inside?: null | number[];
              outside?: null | number[];
            };
          };
        }>('JSON.parse(JSON.stringify(window.botzin.feature.describe()))');
        const inside = described?.feature?.probes?.inside;
        const outside = described?.feature?.probes?.outside;

        if (Array.isArray(inside) && Array.isArray(outside)) {
          const lumaIn = probeLuma(shot.image, inside[0] ?? 0, inside[1] ?? 0);
          const lumaOut = probeLuma(
            shot.image,
            outside[0] ?? 0,
            outside[1] ?? 0
          );

          probes[pose] = {
            inside: lumaIn,
            outside: lumaOut,
            ratio: lumaIn / lumaOut
          };
          console.log(
            `PROBE ${label}/${pose} inside=${lumaIn.toFixed(1)} outside=${lumaOut.toFixed(1)} ratio=${(lumaIn / lumaOut).toFixed(3)} at ${JSON.stringify({ inside, outside })}`
          );
        }
      }
      if (pose === 'sky') {
        sky = shot.image;
        skyPose = poses[pose];
      }
    }

    for (const [index, text] of (cameraText?.split('|') ?? []).entries()) {
      // `--camera`: one more frame per free camera through the match seam, for a view no named pose gives.
      const refused = await browser.evaluate<null | string>(
        `window.botzin.match.camera(${JSON.stringify(text)})`
      );

      if (refused !== null && refused !== undefined)
        throw new Error(`--camera ${text}: ${refused}`);
      await settleLighting(browser, SETTLE_FRAMES);
      frames.push({
        ...(await shoot(
          browser,
          join(dir, `camera${String(index)}.png`),
          seam
        )),
        name: `camera${String(index)}`
      });
    }

    if (scene.kind === 'sink' && triggers) {
      // The triggers, through the `sink` levers: an explosion seen from the bot pose; a strike on the storm map.
      await browser.evaluate("window.botzin.sink.setPose('bot')");
      await drawFrames(browser, SETTLE_FRAMES);
      await browser.evaluate("window.botzin.levers.set('sink.explode', true)");
      await drawFrames(browser, 15);
      frames.push({
        ...(await shoot(browser, join(dir, 'explosion.png'), seam)),
        name: 'explosion'
      });
      if (STORM_MAPS.has(scene.name)) {
        await browser.evaluate("window.botzin.sink.setPose('overview')");
        await drawFrames(browser, SETTLE_FRAMES);
        await browser.evaluate("window.botzin.levers.set('sink.strike', true)");
        await drawFrames(browser, 4);
        frames.push({
          ...(await shoot(browser, join(dir, 'strike.png'), seam)),
          name: 'strike'
        });
      }

      const described = await browser.evaluate<{
        explosions: number;
        strikes: number;
      }>('window.botzin.sink.describe()');
      const strikesWanted = STORM_MAPS.has(scene.name) ? 1 : 0;

      results.push({
        detail: `explosions ${String(described?.explosions)}, strikes ${String(described?.strikes)}`,
        item: `${label}: the sink levers fired the explosion${strikesWanted === 1 ? ' and the strike' : ''}`,
        ok: described?.explosions === 1 && described.strikes === strikesWanted
      });
    }

    if (scene.kind === 'feature') {
      // A feature's own frame check (T-455's `fog`), at the first pose: recorded as `check.json` and one verdict.
      await browser.evaluate(
        `window.botzin.feature.setPose(${JSON.stringify(onlyPoses?.[0] ?? Object.keys(poses)[0] ?? '')})`
      );
      await drawFrames(browser, SETTLE_FRAMES);

      const check = await browser.evaluate<null | { pass?: boolean }>(
        'window.botzin.feature.check?.().then((result) => JSON.parse(JSON.stringify(result))) ?? null'
      );

      if (check !== null && check !== undefined) {
        writeFileSync(
          join(dir, 'check.json'),
          `${JSON.stringify(check, undefined, 1)}\n`
        );
        results.push({
          detail: `see ${join(dir, 'check.json')}`,
          item: `${label}: the feature's frame check`,
          ok: check.pass === true
        });
      }
    }

    const dark = frames.filter((frame) => !frame.drawn);

    results.push({
      detail: frames
        .map(
          (frame) =>
            `${frame.name} ${lumaText(frame)} lit ${(frame.stats.litFraction * 100).toFixed(1)}%`
        )
        .join('; '),
      item: `${label}: ${String(frames.length)} frames at ${sizeText}, every frame drawn (not black; the scene judged without the HUD)`,
      ok: frames.length > 0 && dark.length === 0
    });

    // The measurement: the first pose, a fresh window of `perfFrames` frames, then the snapshot.
    await browser.evaluate(
      `window.botzin.${seam}.setPose(${JSON.stringify(onlyPoses?.[0] ?? Object.keys(poses)[0] ?? '')})`
    );
    await drawFrames(browser, perfFrames, 180_000);

    const perf =
      (await browser.evaluate<Record<string, unknown>>(
        `JSON.parse(JSON.stringify(window.botzin.perf.snapshot(${String(perfFrames)})))`
      )) ?? {};

    writeFileSync(
      join(dir, 'perf.json'),
      `${JSON.stringify(perf, undefined, 1)}\n`
    );
    if (Object.keys(probes).length > 0) {
      writeFileSync(
        join(dir, 'probes.json'),
        `${JSON.stringify(probes, undefined, 1)}\n`
      );
    }

    const fps = perf.fps as undefined | { mean?: number };
    const gpu = perf.gpu as undefined | { frameMs?: { mean?: number } };
    // A level with the frame cap on (`low`: 30 fps, T-456) is judged by its rate, as a capped mix is: the Inspector
    // resolves no timestamps on the skipped callbacks, so its GPU record may be short (T-466).
    const cap = (await browser.evaluate<{
      limitFps: unknown;
      targetFps: unknown;
    }>(
      "({ limitFps: window.botzin.graphics.get('limitFps'), targetFps: window.botzin.graphics.get('targetFps') })"
    )) ?? { limitFps: undefined, targetFps: undefined };
    const cappedAt =
      cap.limitFps === true && typeof cap.targetFps === 'number'
        ? cap.targetFps
        : undefined;
    const missing = [
      ...perfComplete(perf).filter(
        (entry) => cappedAt === undefined || !entry.startsWith('gpu')
      ),
      ...(cappedAt === undefined ||
      Math.abs((fps?.mean ?? 0) - cappedAt) <= 0.05 * cappedAt
        ? []
        : [
            `fps ${String(fps?.mean)} not within 5% of the cap ${String(cappedAt)}`
          ])
    ];

    results.push({
      detail:
        missing.length === 0
          ? `fps ${String(fps?.mean?.toFixed(1))}${cappedAt === undefined ? '' : ` (capped at ${String(cappedAt)})`}, gpu ${String(gpu?.frameMs?.mean?.toFixed(2))} ms`
          : `missing ${missing.join(', ')}`,
      item: `${label}: perf snapshot complete`,
      ok: missing.length === 0
    });

    if (variantsFile !== undefined) {
      const records = await runVariants(browser, {
        dir,
        file: variantsFile,
        hooks: {
          /** Draws frames through the perf probe. */
          draw: (count, timeout) => drawFrames(browser, count, timeout),
          /** Takes the frame. */
          shoot: (path) => shoot(browser, path)
        },
        perfFrames,
        poses: Object.keys(poses).filter(
          (name) => onlyPoses === undefined || onlyPoses.includes(name)
        ),
        seam,
        settleFrames: SETTLE_FRAMES
      });

      results.push({
        detail: records
          .map(
            (record) =>
              `${record.name} gpu ${String(record.gpuFrameMs?.toFixed(3))} ms`
          )
          .join('; '),
        item: `${label}: ${String(records.length)} variants measured`,
        ok: records.every(
          (record) => record.gpuFrameMs !== null && record.gpuFrameMs > 0
        )
      });
    }
  } catch (error) {
    results.push({
      detail: error instanceof Error ? error.message : String(error),
      item: `${label}: harness`,
      ok: false
    });
  } finally {
    results.push(await consoleVerdict(browser, dir, label));
    await browser.run(['close']).catch(() => '');
  }

  return { results, sky, skyPose };
};

/** The Classic match from the world_1 sink's `sky` pose, scored against the sink's frame. */
const compareWithMatch = async (
  server: { url: string },
  sinkSky: Image,
  pose: string
) => {
  const browser = createBrowser();
  const dir = join(out, 'classic-match-world_1');

  mkdirSync(dir, { recursive: true });

  try {
    await browser
      .run(['set', 'viewport', String(width), String(height)])
      .catch(() => '');
    await browser.run([
      'open',
      `${server.url}?match&debug&map=world_1&camera=${encodeURIComponent(pose)}`
    ]);
    await browser.run(['set', 'viewport', String(width), String(height)]);
    await waitFor(
      browser,
      "window.botzin?.perf !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'",
      'the Classic match'
    );
    await drawFrames(browser, SETTLE_FRAMES);

    const { image } = await shoot(browser, join(dir, 'sky.png'));
    const whole = agreement(sinkSky, image, CLASSIC_TOLERANCE);
    // The upper half: the sky, the haze and the far terrain, where neither scene draws a bot or an effect.
    const upper = agreement(sinkSky, image, CLASSIC_TOLERANCE, {
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 0.5
    });

    return {
      detail: `whole frame ${(whole.share * 100).toFixed(2)}% within ${String(CLASSIC_TOLERANCE)} (mean diff ${whole.meanDifference.toFixed(2)}); upper half ${(upper.share * 100).toFixed(2)}% (mean diff ${upper.meanDifference.toFixed(2)})`,
      item: `classic: world_1 sink sky pose against a Classic match at the same ?camera=, >= ${String(CLASSIC_SHARE * 100)}% of pixels within ${String(CLASSIC_TOLERANCE)} LSB`,
      ok: whole.share >= CLASSIC_SHARE
    };
  } catch (error) {
    return {
      detail: error instanceof Error ? error.message : String(error),
      item: 'classic: harness',
      ok: false
    };
  } finally {
    await browser.run(['close']).catch(() => '');
  }
};

/** Runs every scene and the optional Classic comparison; prints one line per verdict and the summary line. */
const main = async () => {
  mkdirSync(out, { recursive: true });

  const server = await startServer();
  const results: Result[] = [];

  try {
    for (const scene of scenes) {
      const ran = await runScene(server, scene);

      results.push(...ran.results);
      if (compareClassic && scene.kind === 'sink' && scene.name === 'world_1') {
        results.push(
          ran.sky === undefined || ran.skyPose === undefined
            ? {
                detail: 'the world_1 sink has no sky frame',
                item: 'classic: comparison',
                ok: false
              }
            : await compareWithMatch(server, ran.sky, ran.skyPose)
        );
      }
    }
  } finally {
    server.stop();
  }

  for (const result of results) {
    console.log(
      `${result.ok ? 'PASS' : 'FAIL'} ${result.item}: ${result.detail}`
    );
  }

  const passed = results.every((result) => result.ok);

  writeFileSync(
    join(out, 'summary.json'),
    `${JSON.stringify({ height, results, scenes, settings, width }, undefined, 1)}\n`
  );
  console.log(
    `${passed ? 'PASS' : 'FAIL'} modern summary: ${String(results.filter((result) => result.ok).length)}/${String(results.length)} checks, ${String(scenes.length)} scenes at ${sizeText}, settings ${settings}, out ${out}`
  );

  return passed ? 0 : 1;
};

process.exit(await main());
