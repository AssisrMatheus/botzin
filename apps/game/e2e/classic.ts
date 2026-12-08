// T-130 oracle (ADR 0018 Decision 3 and Decision 7 (c)): the Classic fidelity suite. One command,
// `pnpm --filter @botzin/game test:classic`, runs every row of the Classic fidelity table and prints one PASS, FAIL or
// SKIP line per row plus a summary. It validates from the code and from stored original captures; it never plays a
// match. Dev server only (the world loads from work/, spec: docs/specs/release/versions.md#static-release-staging).
//
//   bun run e2e/classic.ts [--bless] [--rows 1,5,6] [--browser PATH] [--evidence DIR]
//
// Row 3 and 4 evidence (the port's pose captures and row 3's full compare output) is kept per run in `--evidence DIR`
// (default `work/t-130/evidence/<UTC stamp>/`), not only in the shared `work/t-130/pose/port/` that every run overwrites.
//
// Rows (Decision 3 table, plus the Resolution bullet's DPR 2 run):
//   1 readback        e2e/readback.ts at 1280x720, DPR 1, views shot and tick0, against the stored golden (<= 1 LSB)
//   2 materials       e2e/materials.ts (every audit and `pipeline()` check, T-084 and T-091)
//   3 pose numbers    work/t-028 `compare-numbers.py final` and `compare-poses.py fire` on fresh port captures
//   4 shape shading   T-107 mean RGB over the bot and cannon silhouettes at the two poses, within +-10%
//   5 nameplate       src/scenes/match/hud/nameplate.test.ts
//   6 sky, water, fog src/render-kit/world/world-environment.test.ts and world-fog.test.ts
//   7 terrain         T-103 four near points against work/t-102 run-4 detail-on capture, +-10% per channel
//   8 scene objects   src/scenes/match/world/scene-objects.test.ts
//   9 restart memory  the T-117 step 7 check (`memoryStep` in e2e/mvp.ts)
//  10 DPR 2           backing store `round(css x dpr x min(1, 1.75 / dpr))` and an unchanged `pipeline()`
//
// `--bless` stores the row 1 golden from the current tree (work/t-091/classic-golden-*): do it only for a tree whose
// look is the reference. A row whose inputs under work/ are missing prints SKIP and does not count as a FAIL.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

import type { Browser } from './browser.ts';

import {
  backendName,
  createBrowser,
  goldenName,
  WEBGL2_GOLDEN_SKIP
} from './browser.ts';
import { devCache } from './dev-cache.ts';
import { cleanupAll, enterHarness, trackProcess } from './harness-lifecycle.ts';
import { materialChecks } from './materials.ts';
import { memoryStep } from './mvp.ts';
import { gamePageUrl } from './page-url.ts';
import { jobsFromArguments, runJobs } from './pool.ts';
import { assertNoProfile } from './srgb-capture.ts';
import { timingReport } from './timing.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = `${ROOT}work/t-130/`;
const POSE_DIR = `${OUT}pose/`;
const T028 = `${ROOT}work/t-028/`;
const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
/** Classic's `maxRenderDpr` (`preset.render.maxRenderDpr`, read by `scenes/match/scene.ts`, ADR 0018 Decision 3, "Resolution"). */
const MAX_RENDER_DPR = 1.75;
const MATCH_READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** T-093 reference camera, the one T-102 and T-103 captured the original at (1024x768). */
const REFERENCE_CAMERA =
  '-150.9303,-275.8508,80.6000;-150.9303,-274.8508,80.6000;90h';
/** The four run-4 points of T-103 (`work/t-102/ratios-run6.py`), a 9x9 window each. */
const TERRAIN_POINTS = [
  [130, 450],
  [230, 500],
  [425, 530],
  [850, 490]
] as const;
const RATIO_MIN = 0.9;
const RATIO_MAX = 1.1;
/** Bot boxes of T-107 (reproduce the documented `measure.py` ratios on the stored captures). */
const SHAPE_BOX = {
  fire: [445, 340, 570, 530],
  pose1: [430, 345, 560, 540]
} as const;

type RowResult = { detail: string; verdict: Verdict };
type Verdict = 'FAIL' | 'PASS' | 'SKIP';

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};
const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
const launchArgs =
  executablePath === undefined ? [] : ['--executable-path', executablePath];
/** Where this run keeps its row 3 and 4 captures and row 3's compare output (T-247). */
const EVIDENCE_DIR =
  arg('evidence') ??
  `${OUT}evidence/${new Date().toISOString().replaceAll(/[:.]/g, '-')}/`;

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

/** Starts `astro dev` on a free port and waits until it answers. */
const startServer = async () => {
  const port = freePort();
  // T-252: the e2e config (dev toolbar off, watcher off) and a Vite cache of this server's own, as `run.ts`.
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
        env: {
          ...process.env,
          ...cache.env,
          ASTRO_TELEMETRY_DISABLED: '1'
        },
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
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Runs a command to completion, returning its exit code and combined output. */
const exec = async (command: string[], cwd: string) => {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);

  return { code, text: `${out}${err}` };
};

/** Runs Bun unit test files under `apps/game`; PASS only when every test passes. */
const unitRow = async (files: string[]): Promise<RowResult> => {
  const { code, text } = await exec(['bun', 'test', ...files], APP);
  const counts = [...text.matchAll(/^\s*(\d+) (pass|fail)\s*$/gm)]
    .map((match) => `${String(match[1])} ${String(match[2])}`)
    .join(', ');
  const failed = [...text.matchAll(/^\(fail\) (.+)$/gm)]
    .map((match) => String(match[1]))
    .slice(0, 3);

  return {
    detail: `${files.join(' + ')}: ${counts}${failed.length > 0 ? `; failing: ${failed.join(' | ')}` : ''}`,
    verdict: code === 0 ? 'PASS' : 'FAIL'
  };
};

/** Opens a match page at a viewport and waits until it is ready and has drawn. */
const openMatch = async (
  browser: Browser,
  url: string,
  query: string,
  width: number,
  height: number,
  dpr = 1
) => {
  await browser.run([
    'set',
    'viewport',
    String(width),
    String(height),
    String(dpr)
  ]);
  await browser.run(['open', `${url}?${query}`]);
  await waitFor(browser, MATCH_READY, 'the match to be ready');
  await waitFor(
    browser,
    'window.botzin.match.performance().frameNumber > 1',
    'a first frame'
  );
};

/** A fresh browser session, closed by the caller. */
const session = () => createBrowser({ launchArgs });

/** Row 1: the T-091 readback, two views, against the stored golden. */
const readbackRow = async (bless: boolean): Promise<RowResult> => {
  /** Runs one readback.ts command. */
  const run = (...args: string[]) =>
    exec(['bun', 'run', 'e2e/readback.ts', ...args], APP);
  /** Captures one view and compares it with its golden (or blesses it); the views are independent, so they run at once. */
  const one = async (view: 'shot' | 'tick0') => {
    const golden = goldenName(view);
    const now = `classic-now-${view}`;
    const goldenFile = `${ROOT}work/t-091/${golden}.rgba`;

    if (bless) {
      const saved = await run('save', golden, view);

      return {
        line: `${view}: blessed (${saved.text.trim().split('\n').at(-1) ?? ''})`,
        ok: saved.code === 0
      };
    }

    if (!existsSync(goldenFile)) {
      return {
        line: `${view}: no golden (${goldenFile}); run once with --bless`,
        ok: false
      };
    }

    const saved = await run('save', now, view);
    const compared = await run('compare', golden, now);
    const report = compared.text.trim().split('\n').at(-1) ?? '';
    const max = /"max":(\d+)/.exec(report)?.[1] ?? '?';

    return {
      line: `${view}: ${compared.code === 0 && saved.code === 0 ? 'ok' : 'FAIL'} max channel delta ${max} LSB`,
      ok: saved.code === 0 && compared.code === 0
    };
  };
  const views = await Promise.all([one('shot'), one('tick0')]);
  const lines = views.map((view) => view.line);
  const ok = views.every((view) => view.ok);

  return { detail: lines.join('; '), verdict: ok ? 'PASS' : 'FAIL' };
};

/** Row 2: every check of `materials.ts` (non-node audit, fog, `describe()` of the pipeline). */
const materialsRow = async (url: string): Promise<RowResult> => {
  const browser = session();

  try {
    const checks = await materialChecks(browser, url);
    const failed = checks.filter((check) => !check.ok);

    return {
      detail:
        failed.length === 0
          ? `${String(checks.length)} audit and pipeline checks`
          : `${String(failed.length)}/${String(checks.length)} FAIL: ${failed
              .map((check) => `${check.name}: ${check.detail}`)
              .join(' | ')
              .slice(0, 500)}`,
      verdict: failed.length === 0 ? 'PASS' : 'FAIL'
    };
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }
};

/** One decoded PNG, RGBA8. */
type Image = { data: Uint8Array; height: number; width: number };

/** Decodes a non-interlaced 8-bit RGB or RGBA PNG (what agent-browser and the original captures are). */
const decodePng = (file: Uint8Array): Image => {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const parts: Uint8Array[] = [];

  while (offset < file.length) {
    const length = view.getUint32(offset);
    const type = String.fromCodePoint(...file.subarray(offset + 4, offset + 8));
    const body = file.subarray(offset + 8, offset + 8 + length);

    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const depth = file[offset + 16];
      const colour = file[offset + 17];
      const interlace = file[offset + 20];

      if (depth !== 8 || interlace !== 0 || (colour !== 2 && colour !== 6)) {
        throw new Error(
          `unsupported PNG (depth ${String(depth)}, colour ${String(colour)}, interlace ${String(interlace)})`
        );
      }

      channels = colour === 2 ? 3 : 4;
    } else if (type === 'IDAT') {
      parts.push(body);
    }

    offset += length + 12;
  }

  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const current = new Uint8Array(stride);

    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? (current[x - channels] ?? 0) : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= channels ? (previous[x - channels] ?? 0) : 0;
      const value = line[x] ?? 0;
      let predictor = 0;

      if (filter === 1) {
        predictor = left;
      } else if (filter === 2) {
        predictor = up;
      } else if (filter === 3) {
        predictor = (left + up) >> 1;
      } else if (filter === 4) {
        const estimate = left + up - upLeft;
        const dLeft = Math.abs(estimate - left);
        const dUp = Math.abs(estimate - up);
        const dUpLeft = Math.abs(estimate - upLeft);

        predictor =
          dLeft <= dUp && dLeft <= dUpLeft
            ? left
            : dUp <= dUpLeft
              ? up
              : upLeft;
      }

      current[x] = (value + predictor) & 255;
    }

    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        out[(y * width + x) * 4 + c] =
          c < channels ? (current[x * channels + c] ?? 0) : 255;
      }
    }

    previous = current;
  }

  return { data: out, height, width };
};

/** Reads and decodes a PNG file. */
const readPng = async (path: string) =>
  decodePng(new Uint8Array(await Bun.file(path).arrayBuffer()));

/** The T-107 `measure.py` masks: bot body (blue and grey armour) and cannon (orange), inside a box. */
const silhouette = (image: Image, box: readonly number[]) => {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box;
  const body = new Set<number>();
  const cannon = new Set<number>();

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const index = (y * image.width + x) * 4;
      const r = image.data[index] ?? 0;
      const g = image.data[index + 1] ?? 0;
      const b = image.data[index + 2] ?? 0;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const saturation = max > 0 ? (max - min) / Math.max(max, 1) : 0;
      const hue = max > min ? (60 * (g - b)) / Math.max(max - min, 1) : 0;

      if (b >= 0.8 * r && max > 20) {
        body.add(index);
      }

      if (
        r > g &&
        g > b &&
        saturation > 0.5 &&
        hue > 12 &&
        hue < 46 &&
        r > 25
      ) {
        cannon.add(index);
      }
    }
  }

  return { body, cannon };
};

/** Mean RGB of `image` over a set of pixel indices. */
const meanRgb = (image: Image, indices: number[]) => {
  const sum = [0, 0, 0];

  for (const index of indices) {
    for (let c = 0; c < 3; c += 1) {
      sum[c] = (sum[c] ?? 0) + (image.data[index + c] ?? 0);
    }
  }

  return sum.map((value) => value / Math.max(indices.length, 1));
};

/** Whether every channel ratio is inside the +-10% band. */
const inBand = (ratios: number[]) =>
  ratios.every((ratio) => ratio >= RATIO_MIN && ratio <= RATIO_MAX);

/** The pose inputs the original gave (T-028), copied into the scratch directory the python oracles read. */
const POSE_INPUTS = [
  'original.json',
  'original-fire.json',
  'compare-numbers.py',
  'compare-poses.py'
] as const;

/** Places the camera and the bot as `work/t-028/capture-port*.ts` do, and saves the state JSON and a screenshot. */
const capturePose = async (
  browser: Browser,
  url: string,
  kind: 'final' | 'fire',
  prefix: string
) => {
  const original = JSON.parse(
    await Bun.file(
      `${POSE_DIR}${kind === 'final' ? 'original.json' : 'original-fire.json'}`
    ).text()
  ) as {
    bot: Record<string, unknown> & { position: number[] };
    camera: {
      fovDegrees: number;
      position: number[];
      target: number[];
    };
    pose?: Record<string, unknown> & { position: number[] };
  };

  // T-538 (orchestrator, 2026-12-01; owner asked for grounded feet): rows 3 and 4 compare the port's pose with the
  // original's capture, and the original draws a bot at its box-bottom position with no offset
  // (`docs/research/bot-animation.md`, "Where the body is drawn"). The ground drop and the foot IK depart from that on
  // purpose, so these captures run with `groundDrop.mode` off and keep judging the faithful pose.
  await openMatch(
    browser,
    url,
    `match&debug&clock=manual&script=fire&levers=${encodeURIComponent('{"groundDrop.mode":"off"}')}`,
    1024,
    768
  );

  // Row 58: bots spawn unarmed; the script's `equipSlot: 0` mounts SingleCannon at the start of the turn. Step to the
  // mount, let the weapon shape load, then on to `ready` (the state the original was read in).
  const mounted = await browser.evaluate<null | number>(`(() => {
    const m = window.botzin.match;
    for (let i = 0; i < 3000; i += 1) {
      m.advance(32);
      const e = m.snapshot().entities.find((x) => x.kind !== 'projectile' && x.mountedWeapon === 'SingleCannon');
      if (e) return e.id;
    }
    return null;
  })()`);

  if (mounted !== null && mounted !== undefined) {
    const deadline = Date.now() + 30_000;

    while (
      Date.now() < deadline &&
      !(await browser.evaluate<boolean>(
        `window.botzin.match.clips().some((c) => c.id === ${String(mounted)} && c.weaponLoaded)`
      ))
    ) {
      await Bun.sleep(100);
    }
  }

  const found = await browser.evaluate<null | { id: number }>(`(() => {
    const m = window.botzin.match;
    for (let i = 0; i < 3000; i += 1) {
      const e = m.snapshot().entities.find((x) => x.kind !== 'projectile' && x.mountedWeapon === 'SingleCannon' && x.imageState === 'ready');
      if (e) return { id: e.id };
      m.advance(32);
    }
    return null;
  })()`);

  if (!found) {
    throw new Error('no bot holding SingleCannon in ready');
  }

  const c = original.camera;
  const camera = `${c.position.join(',')};${c.target.join(',')};${String(c.fovDegrees)}h`;
  const p = original.pose ?? original.bot;
  const pose =
    kind === 'final'
      ? [
          found.id,
          p.position.join(','),
          p.yaw,
          p.rootSequence,
          p.rootPosition,
          p.imagePosition
        ].join(';')
      : [
          found.id,
          p.position.join(','),
          p.yaw,
          p.rootSequence,
          p.rootPosition,
          p.imagePosition,
          p.pitch ?? '',
          p.imageState ?? '',
          p.imageSequence ?? '',
          p.imageScale ?? ''
        ].join(';');
  const refusals = [
    await browser.evaluate(
      `window.botzin.match.camera(${JSON.stringify(camera)})`
    ),
    await browser.evaluate(`window.botzin.match.pose(${JSON.stringify(pose)})`)
  ];

  if (refusals.some((refusal) => refusal !== undefined && refusal !== null)) {
    throw new Error(`seam refused: ${JSON.stringify(refusals)}`);
  }

  // Wait for the state the check compares, not for a time: each frame applies the held pose, and a loaded host draws few
  // frames in 2.5 s (T-216 follow-up: the fire capture was read at `ready` / `activate`).
  const wantedState =
    typeof p.imageState === 'string' ? p.imageState.toLowerCase() : '';
  const wantedSequence =
    typeof p.imageSequence === 'string' ? p.imageSequence.toLowerCase() : '';
  const wantedRootScale = (
    original as { threadsA3?: { action?: { timeScale?: number } } }
  ).threadsA3?.action?.timeScale;
  const settleBy = Date.now() + 60_000;

  // `final` waits for the held pose's root time scale: `rootScale` reads 0 while the body thread is scrubbed by the sim's
  // body sequence, and the animator leaves that state only on the frame after the pin (`sync` runs before `pin` in the
  // match engine's frame, `scenes/match/animation-driver.ts` `syncBodyThread`, `scenes/match/driver.ts` `applyDevPose`), so a loaded host that
  // drew one frame in 2.5 s read it scrubbed (T-247).
  /** Whether the held pose shows the state the check compares. */
  const settled = async () =>
    kind === 'fire'
      ? wantedState !== '' &&
        (await browser.evaluate<boolean>(
          `(() => { const s = window.botzin.match.poseState(); return s !== null && s.held === true && String(s.imageState ?? '').toLowerCase() === ${JSON.stringify(wantedState)} && (${JSON.stringify(wantedSequence)} === '' || String(s.imageSequence ?? '').toLowerCase() === ${JSON.stringify(wantedSequence)}); })()`
        ))
      : wantedRootScale === undefined ||
        (await browser.evaluate<boolean>(
          `(() => { const s = window.botzin.match.poseState(); return s !== null && s.held === true && s.rootScale === ${JSON.stringify(wantedRootScale)}; })()`
        ));

  while (Date.now() < settleBy && !(await settled())) {
    await Bun.sleep(200);
  }

  await Bun.sleep(2500);
  const state = await browser.evaluate<unknown>(
    `({ camera: window.botzin.match.cameraState(), pose: window.botzin.match.poseState(), clips: window.botzin.match.clips() })`
  );

  await Bun.write(`${prefix}-state.json`, JSON.stringify(state));
  // T-175 (orchestrator-approved, 2026-11-09): the original's pose frames (`work/t-028/run3/`) were taken after the
  // turn dialogs' `%time * 1000` hide (`clientCmdClear...`), so no print shows in them. The port's capture holds sim
  // time at the pose, and its print, scaled like the original's (ADR 0023), would cover row 4's silhouette box.
  // It is hidden here so that both frames show the same state.
  await browser.evaluate(
    "document.querySelectorAll('[data-testid$=-print]').forEach((e) => { e.style.visibility = 'hidden'; })"
  );
  await browser.run(['screenshot', `${prefix}.png`]);
  assertNoProfile(readFileSync(`${prefix}.png`), `${prefix}.png`);
};

/** Fresh port captures at the two T-028 poses, once per run (rows 3 and 4 share them). */
const poseCaptures = async (url: string) => {
  const needed = [
    `${T028}original.json`,
    `${T028}original-fire.json`,
    `${T028}compare-numbers.py`,
    `${T028}compare-poses.py`,
    `${T028}run/stop-6.png`,
    `${T028}run3/a3b-fire-fire1.png`
  ];
  const missing = needed.filter((path) => !existsSync(path));

  if (missing.length > 0) {
    return { missing };
  }

  mkdirSync(`${POSE_DIR}port`, { recursive: true });

  for (const name of POSE_INPUTS) {
    copyFileSync(`${T028}${name}`, `${POSE_DIR}${name}`);
  }

  const browser = session();

  try {
    await capturePose(browser, url, 'final', `${POSE_DIR}port/final`);
    await capturePose(browser, url, 'fire', `${POSE_DIR}port/fire`);
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });

  for (const name of [
    'final-state.json',
    'final.png',
    'fire-state.json',
    'fire.png'
  ]) {
    if (existsSync(`${POSE_DIR}port/${name}`)) {
      copyFileSync(`${POSE_DIR}port/${name}`, `${EVIDENCE_DIR}${name}`);
    }
  }

  return { missing: [] };
};

/** Row 3: the T-028 python oracles on the fresh port state files. */
const poseRow = async (
  captures: Awaited<ReturnType<typeof poseCaptures>>
): Promise<RowResult> => {
  if (captures.missing.length > 0) {
    return {
      detail: `inputs missing: ${captures.missing.join(', ')}`,
      verdict: 'SKIP'
    };
  }

  const python = process.platform === 'win32' ? 'python' : 'python3';
  const parts: string[] = [];
  let ok = true;

  for (const [script, name] of [
    ['compare-numbers.py', 'final'],
    ['compare-poses.py', 'fire']
  ] as const) {
    const { code, text } = await exec([python, '-I', script, name], POSE_DIR);
    const last = text.trim().split('\n').at(-1) ?? '';

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      `${EVIDENCE_DIR}row3-${script.replace('.py', '')}-${name}.txt`,
      text
    );

    const passed = code === 0 && last.startsWith('PASS');

    parts.push(`${script} ${name}: ${last.slice(0, 80)}`);
    ok = ok && passed;
  }

  return { detail: parts.join('; '), verdict: ok ? 'PASS' : 'FAIL' };
};

/** Row 4: T-107 silhouette means, port against the stored original, at the two poses. */
const shapeRow = async (
  captures: Awaited<ReturnType<typeof poseCaptures>>
): Promise<RowResult> => {
  if (captures.missing.length > 0) {
    return {
      detail: `inputs missing: ${captures.missing.join(', ')}`,
      verdict: 'SKIP'
    };
  }

  const parts: string[] = [];
  let ok = true;

  for (const [name, original, port, box] of [
    [
      'pose1',
      `${T028}run/stop-6.png`,
      `${POSE_DIR}port/final.png`,
      SHAPE_BOX.pose1
    ],
    [
      'fire',
      `${T028}run3/a3b-fire-fire1.png`,
      `${POSE_DIR}port/fire.png`,
      SHAPE_BOX.fire
    ]
  ] as const) {
    const o = await readPng(original);
    const p = await readPng(port);
    const masksO = silhouette(o, box);
    const masksP = silhouette(p, box);

    for (const surface of ['body', 'cannon'] as const) {
      const both = [...masksO[surface]].filter((index) =>
        masksP[surface].has(index)
      );
      const mo = meanRgb(o, both);
      const mp = meanRgb(p, both);
      const ratios = mp.map((value, c) => value / Math.max(mo[c] ?? 1, 1e-9));
      const pass = both.length > 200 && inBand(ratios);

      parts.push(
        `${name} ${surface}: ${ratios.map((ratio) => ratio.toFixed(3)).join('/')} (${String(both.length)} px)${pass ? '' : ' OUT OF BAND'}`
      );
      ok = ok && pass;
    }
  }

  return { detail: parts.join('; '), verdict: ok ? 'PASS' : 'FAIL' };
};

/** Row 7: T-103 detail-on port frame at the reference camera against the original's run-4 capture. */
const terrainRow = async (url: string): Promise<RowResult> => {
  const original = `${ROOT}work/t-102/run4-0-1.png`;

  if (!existsSync(original)) {
    return { detail: `input missing: ${original}`, verdict: 'SKIP' };
  }

  const browser = session();

  try {
    mkdirSync(OUT, { recursive: true });
    await openMatch(
      browser,
      url,
      `match&debug&clock=manual&script=fire&camera=${encodeURIComponent(REFERENCE_CAMERA)}`,
      1024,
      768
    );
    await Bun.sleep(2000);
    await browser.run(['screenshot', `${OUT}terrain-port.png`]);
    assertNoProfile(readFileSync(`${OUT}terrain-port.png`), 'terrain-port.png');
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }

  const o = await readPng(original);
  const p = await readPng(`${OUT}terrain-port.png`);
  /** Mean RGB of the 9x9 window around a point. */
  const window9 = (image: Image, x: number, y: number) => {
    const indices: number[] = [];

    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        indices.push(((y + dy) * image.width + x + dx) * 4);
      }
    }

    return meanRgb(image, indices);
  };
  const passes: boolean[] = [];
  const parts = TERRAIN_POINTS.map(([x, y]) => {
    const mo = window9(o, x, y);
    const mp = window9(p, x, y);
    const ratios = mp.map((value, c) => value / Math.max(mo[c] ?? 1, 1e-9));

    passes.push(inBand(ratios));

    return `(${String(x)},${String(y)}) ${ratios.map((ratio) => ratio.toFixed(3)).join('/')}`;
  });

  return {
    detail: `port/original ${parts.join(', ')}`,
    verdict: passes.every(Boolean) ? 'PASS' : 'FAIL'
  };
};

/** Row 9: the T-117 step 7 restart-memory check. */
const memoryRow = async (url: string): Promise<RowResult> => {
  const results: { detail: string; ok: boolean }[] = [];

  await memoryStep(url, launchArgs, (_n, _name, ok, detail) => {
    results.push({ detail, ok });
  });

  const [result] = results;

  return {
    detail: result?.detail ?? 'no result',
    verdict: result?.ok === true ? 'PASS' : 'FAIL'
  };
};

/** Row 10: the DPR 2 run: backing store size by the Classic formula and `pipeline()` unchanged from DPR 1. */
const dprRow = async (url: string): Promise<RowResult> => {
  const browser = session();
  const query = 'match&debug&clock=manual&script=fire';

  try {
    await openMatch(browser, url, query, 1280, 720, 1);
    const at1 = await browser.evaluate<string>(
      'JSON.stringify(window.botzin.match.pipeline())'
    );

    await openMatch(browser, url, query, 1280, 720, 2);

    const size = await browser.evaluate<number[]>(
      '(() => { const c = document.querySelector("canvas"); return [c.width, c.height, c.clientWidth, c.clientHeight, devicePixelRatio]; })()'
    );
    const at2 = await browser.evaluate<string>(
      'JSON.stringify(window.botzin.match.pipeline())'
    );
    const [width = 0, height = 0, cssWidth = 0, cssHeight = 0, dpr = 0] =
      size ?? [];
    const scale = Math.min(1, MAX_RENDER_DPR / dpr);
    const expectedWidth = Math.round(cssWidth * dpr * scale);
    const expectedHeight = Math.round(cssHeight * dpr * scale);
    const sizeOk =
      // Chromium reports the emulated ratio as a float (2.000000089...), so compare with a tolerance.
      Math.abs(dpr - 2) < 1e-3 &&
      Math.abs(width - expectedWidth) <= 1 &&
      Math.abs(height - expectedHeight) <= 1;
    const sameDescribe = at1 === at2 && at1 !== undefined;

    return {
      detail: `backing ${String(width)}x${String(height)}, expected ${String(expectedWidth)}x${String(expectedHeight)} (css ${String(cssWidth)}x${String(cssHeight)}, dpr ${String(dpr)}, cap ${String(MAX_RENDER_DPR)}); pipeline() ${sameDescribe ? 'unchanged' : 'CHANGED'}`,
      verdict: sizeOk && sameDescribe ? 'PASS' : 'FAIL'
    };
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }
};

/** The row names, in table order (the row number is the index plus one). */
const ROW_NAMES = [
  'port-against-port readback (shot, tick0; 1280x720, DPR 1; at most 1 LSB)',
  'material audit and pipeline describe()',
  'bot pose numbers (T-028 final and fire)',
  'shape shading (T-107, +-10%)',
  'nameplate and health bar (T-109)',
  'sky, water, fog formulas (T-087, T-089, T-105)',
  'terrain base and detail (T-103, +-10%)',
  'scene objects (T-110)',
  'restart memory (T-117 step 7)',
  'DPR 2 backing store and unchanged describe()'
] as const;

/** Expected seconds per row, to start the longest first. */
const ROW_SECONDS: Record<number, number> = { 1: 40, 3: 30, 4: 30, 9: 50 };

/** One row of the table. */
type Row = { readonly id: number; readonly name: string };

/** Runs the suite and returns the process exit code. */
const main = async () => {
  if (backendName() === 'webgl2') {
    console.log(`SKIP classic goldens: ${WEBGL2_GOLDEN_SKIP}`);

    return 0;
  }

  const bless = process.argv.includes('--bless');
  const only = arg('rows')?.split(',').map(Number);
  const server = await startServer();
  let captures: ReturnType<typeof poseCaptures> | undefined;
  /** Captures the poses once, on first use. */
  const poses = () => (captures ??= poseCaptures(server.url));
  /** Runs one row by its number. */
  const runRow = (id: number): Promise<RowResult> => {
    switch (id) {
      case 1: {
        return readbackRow(bless);
      }
      case 2: {
        return materialsRow(server.url);
      }
      case 3: {
        return poses().then(poseRow);
      }
      case 4: {
        return poses().then(shapeRow);
      }
      case 5: {
        return unitRow(['src/scenes/match/hud/nameplate.test.ts']);
      }
      case 6: {
        return unitRow([
          'src/render-kit/world/world-environment.test.ts',
          'src/render-kit/stack/world-fog.test.ts'
        ]);
      }
      case 7: {
        return terrainRow(server.url);
      }
      case 8: {
        return unitRow(['src/scenes/match/world/scene-objects.test.ts']);
      }
      case 9: {
        return memoryRow(server.url);
      }
      default: {
        return dprRow(server.url);
      }
    }
  };
  const rows: Row[] = ROW_NAMES.map((name, index) => ({
    id: index + 1,
    name
  }));
  const selected = rows.filter(
    (row) => only === undefined || only.includes(row.id)
  );
  let results: { result: RowResult; row: Row }[] = [];

  try {
    // T-162: the rows are independent (each opens its own session), so a few run at once. Row 9 is the longest, so it starts first.
    const verdicts = await runJobs(
      selected.map((row) => ({
        name: `row ${String(row.id)}`,
        /** Runs the row; a throw is a FAIL verdict. */
        run: () =>
          runRow(row.id).catch((error: unknown): RowResult => ({
            detail: `harness error: ${error instanceof Error ? error.message : String(error)}`,
            verdict: 'FAIL'
          })),
        weight: ROW_SECONDS[row.id] ?? 0
      })),
      jobsFromArguments(process.argv)
    );

    results = selected.map((row, index) => ({
      result: verdicts[index] ?? { detail: 'no result', verdict: 'FAIL' },
      row
    }));

    const report = arg('report');

    if (report !== undefined) {
      await Bun.write(
        report,
        `${JSON.stringify(
          results.map(({ result, row }) => ({
            mode: 'classic',
            name: `Classic row ${String(row.id)}: ${row.name}`,
            ok: result.verdict !== 'FAIL'
          })),
          undefined,
          1
        )}\n`
      );
    }

    for (const { result, row } of results) {
      console.log(
        `${result.verdict} Classic row ${String(row.id)}: ${row.name}: ${result.detail}`
      );
    }
  } finally {
    server.stop();
  }

  /** How many rows ended with a verdict. */
  const count = (verdict: Verdict) =>
    results.filter((entry) => entry.result.verdict === verdict).length;

  cleanupAll();
  console.log(
    `Classic summary: ${String(count('PASS'))}/${String(results.length)} rows PASS, ${String(count('FAIL'))} FAIL, ${String(count('SKIP'))} SKIP`
  );

  return count('FAIL') > 0 ? 1 : 0;
};

await enterHarness('classic', 3600);

const code = await main();

console.log(timingReport());
process.exit(code);
