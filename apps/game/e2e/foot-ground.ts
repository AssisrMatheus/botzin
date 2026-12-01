// T-532: how far the port's drawn feet are from the drawn ground. For each spot of `work/t-531/spots.json` (map, Torque
// position, yaw, slope, surface) the harness places a bot (`window.botzin.sim.placeBot`), turns it to the spot's yaw with
// the mouse as `map-capture.ts` does, lets it settle, then reads `window.botzin.match.footGround(id)`
// (`src/debug/foot-ground.ts`): the lowest skinned vertex of each foot, the drawn ground under it (terrain level of
// detail, interiors, statics) and the simulation's ground under it (its ray over terrain and statics, and the terrain
// alone). It prints one row per spot and writes a side-on frame with the camera level with the ground, to
// `work/t-531/port/<spot id>.png` (the ids are `<map>-<kind>-<n>`), and every reading to `work/t-531/port/foot-ground.json`.
//
//   bun apps/game/e2e/foot-ground.ts [--map <map>] [--only <spot id>] [--limit <metres>] [--sunk <metres>] [--out <dir>]
//     [--timeout <s>] [--both-feet] [--original-camera] [--matched <dir>] [--lever <group.key>=<value> ...]
//     [--run-trace <ticks>] [--states] [--bots <all|class,...>] [--alloc <s>]
//
// T-535 (additive): `--both-feet` prints a `BOTH` row per spot with each sole's nearest vertex clearance to the drawn ground
// under it and a `PASS|FAIL foot-ground-both` line (both soles within `--both-limit`, default 0.03 m, near camera).
// `--original-camera` also captures each spot with the original's capture camera (2.5 m on the bot's right
// `(+cos yaw, -sin yaw)`, level, at the bot's z + 0.25, 90 degrees horizontal: `work/t-531/original/provenance.md`) into
// `--matched` (default `work/t-531/matched/<groundDrop.mode>`). `--lever` sets a lever through the page's `?levers=`.
// `--run-trace <ticks>` prints the drop's cost standing and running (`COST`) and a per-tick trace of a run (`RUN`).
// A spot whose drawn ground under the two soles differs by more than the rig's legs can take up (`reachLimit`: the rig's
// leg lengths and spans from the drop, never a spot id) is reach-limited: it prints `BOTH ... reach-limited`, is listed on a
// `foot-ground-reach` line with both gaps, and `foot-ground-both` judges every other spot (orchestrator grant, T-535).
// `--alloc <seconds>` prints an `ALLOC` line: bytes a sampling heap profile attributes to the ground drop's modules per frame,
// after `--alloc-warm <frames>` drawn frames (default 3000).
// The `DROP` line's JSON carries `rigHash`: the shape's sole rig hash, equal on every page load.
// T-536 (additive): `--bots <all|class or shape dir,...>` measures each bot of `docs/research/bot-roster.md` (both clients
// play it, `?roster=`) on the roster spots (`ROSTER_SPOTS`: a flat, a gentle and a steep spot of swamp and world_1, unless
// `--only` or `--map`), its frames to `<--out, default work/t-531/roster>/<shape dir>/<spot>.png`, the summary lines per bot
// after a `BOT <class> summary` line, and a last `PASS|FAIL foot-ground-roster` line.
// T-535 (additive): `--states` runs, on world_1 before its spots, a jump, a stand in shallow water and a death from the first
// world_1 spot, printing a `STATE` line per tick (the drop's grounded weight, offset and each leg's IK weight) and a
// `PASS|FAIL foot-ground-states` line: the offset and IK weights are 0 in the air, in water and when dead, and ease back
// to full on landing.
//
// T-537 (additive): `--setting footIk=<on|off>` stores the player's Foot IK setting before each match opens, the way the
// Options screens store it (`writePlayerSettings`, `src/engine/player-settings.ts`: the profile's `settings` JSON and the
// device-wide key it is seeded from), not as a lever; a `SETTING` line names it, and the `DROP` line carries the mode.
//
// The last line is `PASS|FAIL foot-ground ...`: PASS when every spot was measured and every planted foot (the one whose
// sole vertex is nearest the ground under it) is within `--limit` (default 0.05 m) of the drawn ground. The gap is measured, not fixed here (T-534, T-535).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ProfileNode, SamplingProfile } from './allocation-profile.ts';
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
/** T-535: the default limit on each sole's clearance to the drawn ground under it, metres (`--both-feet`). */
const BOTH_LIMIT = 0.03;
/** T-535: the original's capture camera: metres to the bot's right, height over the bot's origin, horizontal field of view. */
const ORIGINAL_CAMERA = { distance: 2.5, fov: 90, height: 0.25 } as const;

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

/** T-535: one sole sample of `match.footGround`. */
type SoleSample = {
  clearance: null | number;
  drawnGround: null | number;
  point: [number, number, number];
};

/**
 * T-535: a sole's heel and toe (its samples furthest back and forward along the bot's facing, Torque `(sin yaw, cos yaw)`),
 * their clearances to the drawn ground, the sole's pitch along the facing and the drawn ground's pitch between the same two
 * points, degrees (positive rises forward). Null without samples.
 */
const heelToe = (samples: null | SoleSample[] | undefined, yaw: number) => {
  if (samples === null || samples === undefined || samples.length === 0)
    return null;

  const fx = Math.sin(yaw);
  const fy = Math.cos(yaw);
  /** A sample's place along the facing. */
  const along = (s: SoleSample) => s.point[0] * fx + s.point[1] * fy;
  const sorted = [...samples].sort((a, b) => along(a) - along(b));
  const heel = sorted[0];
  const toe = sorted.at(-1);

  if (heel === undefined || toe === undefined) return null;

  const run = along(toe) - along(heel);
  /** The pitch of a rise over the heel-to-toe run, degrees. */
  const degrees = (rise: number) =>
    run > 0 ? (Math.atan2(rise, run) * 180) / Math.PI : 0;

  return {
    groundPitch:
      heel.drawnGround === null || toe.drawnGround === null
        ? null
        : degrees(toe.drawnGround - heel.drawnGround),
    heel: heel.clearance,
    solePitch: degrees(toe.point[2] - heel.point[2]),
    toe: toe.clearance
  };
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
      /** T-535: each sole sample of the drop's rig where the drawn pose puts it, the drawn ground under it. */
      soles?: {
        left: null | SoleSample[];
        right: null | SoleSample[];
      };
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

/** Every value of a repeated command-line flag. */
const flags = (name: string) =>
  process.argv.flatMap((arg, at) =>
    arg === `--${name}` && process.argv[at + 1] !== undefined
      ? [process.argv[at + 1] ?? '']
      : []
  );

/** T-537: the `--setting footIk=<on|off>` value as the stored field, or undefined without the flag. */
const footIkSetting = () => {
  for (const entry of flags('setting')) {
    const [name, value] = entry.split('=');

    if (name === 'footIk' && (value === 'on' || value === 'off'))
      return value === 'on';
  }

  return undefined;
};

/**
 * T-537: the page expression that stores Foot IK as the Options screens do: merged into the device-wide settings JSON
 * (`botzin.player-settings.v1`) and into every profile's `settings` field (`botzin.player.v1.<profile>.settings`), which
 * `readPlayerValue` reads first.
 */
const storeSettingExpression = (footIk: boolean) =>
  `(() => { const keys = ['botzin.player-settings.v1']; for (let i = 0; i < localStorage.length; i += 1) { const key = localStorage.key(i); if (key !== null && key.startsWith('botzin.player.v1.') && key.endsWith('.settings')) keys.push(key); } for (const key of keys) { let value = {}; try { const old = JSON.parse(localStorage.getItem(key) ?? '{}'); if (old && typeof old === 'object' && !Array.isArray(old)) value = old; } catch {} localStorage.setItem(key, JSON.stringify({ ...value, footIk: ${String(footIk)} })); } return keys.length; })()`;

/** T-535: the `--lever group.key=value` settings as a `?levers=` diff (numbers and booleans parsed, else strings). */
const leverDiff = () => {
  const diff: Record<string, boolean | number | string> = {};

  for (const entry of flags('lever')) {
    const at = entry.indexOf('=');

    if (at <= 0) continue;

    const value = entry.slice(at + 1);
    const number = Number(value);

    diff[entry.slice(0, at)] =
      value === 'true'
        ? true
        : value === 'false'
          ? false
          : value !== '' && Number.isFinite(number)
            ? number
            : value;
  }

  return diff;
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

/** Frames drawn before `--alloc` samples (the allocation gate's settle: V8's TurboFan invocation threshold). */
const WARM_FRAMES = 3000;
/** The ground drop's modules: a sampled allocation with one of them on its stack is the drop's (`--alloc`). */
const DROP_MODULES =
  /\/(ground-drop-driver|ground-drop|foot-ik|sole-footprint)\.ts/;

/**
 * T-535 (additive): `--alloc <seconds>`: a V8 sampling heap profile (CDP `HeapProfiler`, 512 B interval, freed objects
 * included, as the allocation gate takes it) over that many seconds of a standing bot, near camera, after 3000 drawn
 * frames, and the bytes sampled
 * with a ground-drop module on the stack, per drawn frame. A narrow check of the drop's frame path, not the gate.
 */
const profileDrop = async (browser: Browser, seconds: number) => {
  const endpoint = new URL((await browser.run(['get', 'cdp-url'])).trim());
  const targets = (await (
    await fetch(`http://${endpoint.host}/json/list`)
  ).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((item) => item.type === 'page');

  if (target === undefined) throw new Error('no CDP page');

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const replies = new Map<number, (result: unknown) => void>();
  let next = 0;

  await new Promise<void>((done, fail) => {
    socket.addEventListener('open', () => {
      done();
    });
    socket.addEventListener('error', () => {
      fail(new Error('CDP connection failed'));
    });
  });
  socket.addEventListener('message', (event: MessageEvent) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      result?: unknown;
    };

    if (message.id !== undefined) replies.get(message.id)?.(message.result);
  });

  /** Sends one CDP command and waits for its result. */
  const send = (method: string, params: object = {}) =>
    new Promise<unknown>((done) => {
      next += 1;
      replies.set(next, done);
      socket.send(JSON.stringify({ id: next, method, params }));
    });

  try {
    // Warm-up as the gate's settle (rule v2 part E): 3000 drawn frames, V8's TurboFan invocation threshold, so the profile
    // sees the optimised frame path, not the interpreter's boxed numbers.
    await browser.evaluate(
      '(() => { window.__dropFrames = 0; const tick = () => { window.__dropFrames += 1; window.__dropRaf = requestAnimationFrame(tick); }; tick(); return true; })()'
    );
    for (
      let drawn = 0;
      drawn < Number(flag('alloc-warm') ?? WARM_FRAMES);
      drawn =
        (await browser.evaluate<number>('window.__dropFrames')) ?? Infinity
    ) {
      await Bun.sleep(POLL_MS);
    }
    await browser.evaluate(
      '(() => { cancelAnimationFrame(window.__dropRaf); return true; })()'
    );
    await send('HeapProfiler.enable');
    await send('HeapProfiler.startSampling', {
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
      samplingInterval: 512
    });
    await browser.evaluate(
      '(() => { window.__dropFrames = 0; const tick = () => { window.__dropFrames += 1; window.__dropRaf = requestAnimationFrame(tick); }; tick(); return true; })()'
    );
    await Bun.sleep(seconds * 1000);

    const frames =
      (await browser.evaluate<number>(
        '(() => { cancelAnimationFrame(window.__dropRaf); return window.__dropFrames; })()'
      )) ?? 0;
    const { profile } = (await send('HeapProfiler.stopSampling')) as {
      profile: SamplingProfile;
    };
    let bytes = 0;
    let total = 0;
    const sites = new Map<string, number>();
    /** Walks the tree: a node's own bytes count as the drop's when a drop module is on its stack. */
    const walk = (node: ProfileNode, inDrop: string | undefined) => {
      const here = DROP_MODULES.test(node.callFrame.url)
        ? `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.replace(/^.*\//, '')}:${String(node.callFrame.lineNumber + 1)}`
        : inDrop;

      total += node.selfSize;
      if (here !== undefined && node.selfSize > 0) {
        // The site: the drop frame, and the function that allocated when it is another one (a callee of the drop).
        const leaf = `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.replace(/^.*\//, '')}:${String(node.callFrame.lineNumber + 1)}`;
        const key = leaf === here ? here : `${here} <- ${leaf}`;

        bytes += node.selfSize;
        sites.set(key, (sites.get(key) ?? 0) + node.selfSize);
      }
      for (const child of node.children) walk(child, here);
    };

    walk(profile.head, undefined);

    return { bytes, frames, sites: [...sites], total };
  } finally {
    socket.close();
  }
};

/** T-536: one bot of `docs/research/bot-roster.md`'s registration table: its class, shape directory and generation. */
type RosterBot = { dir: string; g2: boolean; id: string };

/**
 * T-536: the bots `--bots` names: `all` is every row of the registration table of `docs/research/bot-roster.md` (item,
 * display name, class, shape directory), else a comma list of classes or shape directories from it.
 */
const rosterBots = (wanted: string): RosterBot[] => {
  const table = readFileSync(
    join(ROOT, 'docs', 'research', 'bot-roster.md'),
    'utf8'
  );
  const rows = [
    ...table.matchAll(
      /^\|\s*\d+\s*\|\s*(G[12])[^|]*\|\s*(\w+)\s*\|\s*(\w+)\s*\|/gmu
    )
  ].map((match) => ({
    dir: match[3] ?? '',
    g2: match[1] === 'G2',
    id: match[2] ?? ''
  }));

  if (wanted === 'all') return rows;

  const names = wanted.split(',').map((name) => name.trim().toLowerCase());

  const listed = rows.filter(
    (row) =>
      names.includes(row.id.toLowerCase()) ||
      names.includes(row.dir.toLowerCase())
  );
  // A `...Shape` class the registration table does not list (Bot07Shape, the port's owner-requested G1 choice, the
  // same page's "Bot07" paragraph) is measured as a G1 bot under its own name.
  const extra = wanted
    .split(',')
    .map((name) => name.trim())
    .filter(
      (name) =>
        name.endsWith('Shape') &&
        !rows.some((row) => row.id.toLowerCase() === name.toLowerCase())
    )
    .map((name) => ({
      dir: name.toLowerCase().replace('shape', ''),
      g2: false,
      id: name
    }));

  return [...listed, ...extra];
};

/** T-536: the spots `--bots` measures unless `--only` or `--map` says otherwise: a flat, a gentle and a steep one of two maps. */
const ROSTER_SPOTS = /^(swamp|world_1)-(flat|gentle|steep)-1$/u;

/** T-535 `--states`: what one tick of the drop seam and the bot's pose read. */
type StateTick = {
  alive: number;
  ikL: number;
  ikR: number;
  ms: number;
  offset: number;
  solved: number;
  touches: number;
  weight: number;
  wet: number;
  z: number;
};

/** T-535 `--states`: the verdict of each phase, filled by `measureMap` on world_1. */
const stateVerdicts: string[] = [];
/** T-535 `--states`: the grounded weight under which the drop counts as off, and over which it counts as back on. */
const STATE_OFF = 0.05;
const STATE_ON = 0.95;
/** T-535 `--states`: world_1's one `WaterBlock` (`world_1.mis`, `render-kit/effects/water-volume.test.ts`): x, y extent, top. */
const WORLD_1_WATER_BOX = {
  surface: -6.7925 + 50,
  x: [-112, 400],
  y: [-592, -80]
} as const;

/** `IK_REACH` of `foot-ik.ts`: the solve stretches a leg to this share of thigh plus calf. */
const IK_REACH = 0.999;

/**
 * T-535: whether a spot is past the rig's leg reach, from the measured drawn ground under each sole's nearest vertex and
 * the rig's legs as the drop reports them (`ik` cells 12-17: each leg's animated hip-ankle span, thigh and calf). The
 * uphill leg can shorten from its span to its fold (`|thigh - calf|` plus the solve's margin) and the downhill leg
 * lengthen to `IK_REACH` of its length; a ground difference past that sum by more than the both-feet limit leaves the
 * downhill sole over the limit whatever the body does. Never decided from a spot id.
 */
const reachLimit = (row: {
  drop?: unknown;
  reading: Reading;
}): { absorb: null | number; diff: null | number; limited: boolean } => {
  const none = { absorb: null, diff: null, limited: false };

  if ('error' in row.reading) return none;

  const groundL = row.reading.left?.nearest?.drawnGround ?? null;
  const groundR = row.reading.right?.nearest?.drawnGround ?? null;
  const ik = (row.drop as null | undefined | { ik?: number[] })?.ik;

  if (
    groundL === null ||
    groundR === null ||
    ik === undefined ||
    ik.length < 18
  )
    return none;

  /** One leg's fold, reach and animated span (0 left, 1 right). */
  const leg = (side: number) => {
    const span = ik[12 + side] ?? 0;
    const thigh = ik[14 + side * 2] ?? 0;
    const calf = ik[15 + side * 2] ?? 0;

    return {
      fold: Math.abs(thigh - calf) + (thigh + calf) * (1 - IK_REACH),
      reach: (thigh + calf) * IK_REACH,
      span
    };
  };
  // Validation (T-535): a drop that reports no leg (mode `off` or `drop`, or a rig without one) has zero lengths, and
  // zero lengths would excuse every sloped spot. Only a measured leg can make a spot reach-limited.
  if (leg(0).reach <= 0 || leg(1).reach <= 0) return none;

  const up = groundL >= groundR ? leg(0) : leg(1);
  const down = groundL >= groundR ? leg(1) : leg(0);
  const absorb =
    Math.max(0, up.span - up.fold) + Math.max(0, down.reach - down.span);
  const diff = Math.abs(groundL - groundR);
  const limit = Number(flag('both-limit') ?? BOTH_LIMIT);

  return { absorb, diff, limited: diff - absorb > limit };
};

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
  out: string,
  matched?: string,
  bot?: RosterBot
) => {
  const browser = createBrowser({});
  const levers = leverDiff();
  // T-536 (additive): `--bots` gives both clients one bot of the roster (`?roster=`, the G2 room for a G2 bot).
  const leverQuery = `${
    Object.keys(levers).length === 0
      ? ''
      : `&levers=${encodeURIComponent(JSON.stringify(levers))}`
  }${bot === undefined ? '' : `&roster=${bot.id}${bot.g2 ? '&difficulty=g2' : ''}`}`;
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
    // T-537 (additive): the stored Foot IK setting, written on the page's origin before the match loads.
    const setting = footIkSetting();

    if (setting !== undefined) {
      await browser.run(['open', new URL('/favicon.ico', url).href]);
      const keys = await browser.evaluate<number>(
        storeSettingExpression(setting)
      );

      console.log(
        `SETTING footIk=${setting ? 'on' : 'off'} stored in ${String(keys)} key(s)`
      );
    }

    await browser.run([
      'open',
      `${url}?match&type=sandbox&debug&clock=manual&map=${map}&scenario=${encodeURIComponent(JSON.stringify({ turnClient: 0 }))}${leverQuery}`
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

  /** T-535 `--states`: steps the manual clock 32 ms, waits two frames and reads one tick. */
  const stateTick = async (id: number) =>
    need<null | StateTick>(`(async () => {
      window.botzin.match.advance(32);
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      const s = window.botzin.match.snapshot();
      const b = s?.entities.find((e) => e.kind === 'bot' && e.id === ${String(id)});
      const d = window.botzin.match.groundDrop(${String(id)});
      if (b === undefined || d === null || d === undefined) return null;
      const reach = d.ik[0];
      return { alive: d.alive ? 1 : 0, ikL: d.weight * d.ik[1] * reach * d.ik[7], ikR: d.weight * d.ik[2] * reach * d.ik[7], ms: performance.now(), offset: d.offset, solved: d.ik[7], touches: d.touches ? 1 : 0, weight: d.weight, wet: d.inWater ? 1 : 0, z: b.curr.position[2] };
    })()`);
  /** T-535 `--states`: prints one tick. */
  const logTick = (phase: string, tick: number, t: StateTick) => {
    console.log(
      `STATE ${phase.padEnd(5)} tick ${String(tick).padStart(3)} ms ${t.ms.toFixed(0)} z ${num(t.z)} touches ${String(t.touches)} wet ${String(t.wet)} alive ${String(t.alive)} weight ${num(t.weight)} offset ${num(t.offset)} ikL ${num(t.ikL)} ikR ${num(t.ikR)} solved ${String(t.solved)}`
    );
  };
  /**
   * T-535 `--states`: from a settled spot, a jump (air, then landing), shallow water and a death. Each phase's verdict goes to
   * `stateVerdicts`.
   */
  const states = async (spot: Spot, me: number, other: number | undefined) => {
    const placed = await place(spot, me, other);

    if ('error' in placed) {
      stateVerdicts.push(`FAIL setup ${placed.error}`);

      return;
    }

    // Air and landing: a tapped space bar, then ticks until the bot has been back on the ground for 30 ticks.
    /** The space bar down or up: down on one tick and up on the next, as `swamp-player-water.ts` jumps. */
    const space = (down: boolean) =>
      browser.evaluate(
        `window.dispatchEvent(new KeyboardEvent('${down ? 'keydown' : 'keyup'}', { code: 'Space', bubbles: true }))`
      );

    await space(true);

    const air: StateTick[] = [];
    let landedAt = -1;
    let left = false;
    const after: StateTick[] = [];
    let phase = 'jump';

    for (let tick = 0; tick < 150; tick += 1) {
      if (tick === 1) await space(false);
      // No lift-off from the jump within 30 ticks: the bot is put 6 m over its spot and falls (also off the ground).
      if (tick === 30 && !left) {
        phase = 'fall';
        console.log(
          `STATE note: no lift-off 30 ticks after the jump; placing the bot 6 m over ${spot.id}`
        );
        await browser.evaluate(
          `window.botzin.sim.placeBot(${String(me)}, ${JSON.stringify([spot.position[0], spot.position[1], spot.position[2] + 6])})`
        );
      }

      const t = await stateTick(me);

      if (t === null) break;
      logTick(phase, tick, t);
      if (t.touches === 0) {
        left = true;
        air.push(t);
      } else if (left && landedAt < 0) landedAt = t.ms;
      if (landedAt >= 0) after.push(t);
      if (after.length >= 30) break;
    }

    // In the air: once off the ground for 4 ease times (`groundDrop.easeMs` 80), the weight, offset and IK weights are 0.
    const settledAir = air.filter((t) => t.ms - (air[0]?.ms ?? 0) >= 320);
    const airBad = settledAir.filter(
      (t) =>
        t.weight > STATE_OFF ||
        Math.abs(t.offset) > 0.005 ||
        t.ikL > STATE_OFF ||
        t.ikR > STATE_OFF
    );

    stateVerdicts.push(
      `${air.length > 0 && settledAir.length > 0 && airBad.length === 0 ? 'PASS' : 'FAIL'} air (${phase}) ${String(settledAir.length)}/${String(air.length)} airborne ticks judged, worst weight ${num(Math.max(...settledAir.map((t) => t.weight)))} offset ${num(Math.max(...settledAir.map((t) => Math.abs(t.offset))))} ik ${num(Math.max(...settledAir.map((t) => Math.max(t.ikL, t.ikR))))}`
    );

    // Landing: the weight is back over `STATE_ON` within 500 ms of touch-down and stays there.
    const back = after.find((t) => t.weight >= STATE_ON);
    const last = after.at(-1);

    stateVerdicts.push(
      `${back !== undefined && back.ms - landedAt <= 500 && last !== undefined && last.weight >= STATE_ON ? 'PASS' : 'FAIL'} landing weight back over ${String(STATE_ON)} ${back === undefined ? 'never' : `${(back.ms - landedAt).toFixed(0)} ms`} after touch-down, last weight ${num(last?.weight)} ik L ${num(last?.ikL)} R ${num(last?.ikR)}`
    );

    // Water: the first point of world_1's block whose simulation ground lies 0.3-1.2 m under the surface (a bot standing
    // on the bottom with its origin under water), on a 4 m grid from the block's west edge.
    const wade = await need<null | number[]>(`(() => {
      const box = ${JSON.stringify(WORLD_1_WATER_BOX)};
      for (let x = box.x[0] + 4; x < box.x[1]; x += 4) {
        for (let y = box.y[0] + 4; y < box.y[1]; y += 4) {
          const g = window.botzin.match.simGround(x, y, box.surface + 5);
          if (g !== null && g < box.surface - 0.3 && g > box.surface - 1.2) return [x, y, g];
        }
      }
      return null;
    })()`);

    if (wade === null) stateVerdicts.push('FAIL water no shallow water found');
    else {
      await browser.evaluate(
        `window.botzin.sim.placeBot(${String(me)}, ${JSON.stringify([wade[0], wade[1], (wade[2] ?? 0) + 0.3])})`
      );

      const wet: StateTick[] = [];

      for (let tick = 0; tick < 90; tick += 1) {
        const t = await stateTick(me);

        if (t === null) break;
        if (tick % 10 === 0 || tick >= 80) logTick('water', tick, t);
        if (tick >= 80) wet.push(t);
      }

      const wetBad = wet.filter(
        (t) =>
          t.wet !== 1 ||
          t.weight > STATE_OFF ||
          Math.abs(t.offset) > 0.005 ||
          t.ikL > STATE_OFF ||
          t.ikR > STATE_OFF
      );

      stateVerdicts.push(
        `${wet.length > 0 && wetBad.length === 0 ? 'PASS' : 'FAIL'} water at ${wade.map((v) => v.toFixed(2)).join(',')} ${String(wet.length - wetBad.length)}/${String(wet.length)} ticks in water with the drop off, last weight ${num(wet.at(-1)?.weight)} offset ${num(wet.at(-1)?.offset)}`
      );
    }

    // Dead: back on the spot, killed; read for 600 ms (its `Destroyed` follows 1000 ms after the kill).
    const again = await place(spot, me, other);

    if ('error' in again) {
      stateVerdicts.push(`FAIL dead setup ${again.error}`);

      return;
    }

    await browser.evaluate(`window.botzin.sim.kill(${String(me)})`);

    const dead: StateTick[] = [];

    for (let tick = 0; tick < 28; tick += 1) {
      const t = await stateTick(me);

      if (t === null) break;
      logTick('dead', tick, t);
      dead.push(t);
    }

    const killedAt = dead.find((t) => t.alive === 0)?.ms;
    const settledDead = dead.filter(
      (t) => killedAt !== undefined && t.ms - killedAt >= 320
    );
    const deadBad = settledDead.filter(
      (t) =>
        t.alive !== 0 ||
        t.weight > STATE_OFF ||
        Math.abs(t.offset) > 0.005 ||
        t.ikL > STATE_OFF ||
        t.ikR > STATE_OFF
    );

    stateVerdicts.push(
      `${settledDead.length > 0 && deadBad.length === 0 ? 'PASS' : 'FAIL'} dead ${String(settledDead.length)} ticks judged 320 ms after the kill, last weight ${num(dead.at(-1)?.weight)} offset ${num(dead.at(-1)?.offset)} ik ${num(Math.max(dead.at(-1)?.ikL ?? 0, dead.at(-1)?.ikR ?? 0))}`
    );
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

    // T-535 (additive): `--states` on world_1, from its first spot, before the spots (the jump needs the turn the fresh
    // page gives; HYPOTHESIS: after the spots' settles it had run out and the bot did not lift off), then a fresh page.
    const first = spots[0];

    if (
      process.argv.includes('--states') &&
      map === 'world_1' &&
      first !== undefined
    ) {
      await states(first, bots.me, bots.other);
      bots = await open();
    }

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

      // T-535 (additive): the same pose through the original's capture camera.
      if (matched !== undefined) {
        const [ox = 0, oy = 0, oz = 0] = settled.p;
        const eyeZ = oz + ORIGINAL_CAMERA.height;
        const originalView = `${(ox + Math.cos(yaw) * ORIGINAL_CAMERA.distance).toFixed(3)},${(oy - Math.sin(yaw) * ORIGINAL_CAMERA.distance).toFixed(3)},${eyeZ.toFixed(3)};${ox.toFixed(3)},${oy.toFixed(3)},${eyeZ.toFixed(3)};${String(ORIGINAL_CAMERA.fov)}h`;

        await browser.evaluate(
          `window.botzin.match.camera(${JSON.stringify(originalView)})`
        );
        await waitFrames(browser, 6);
        await browser.run(['screenshot', join(matched, `${spot.id}.png`)]);
      }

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

      // T-535 (additive): `--run-trace <ticks>`: the ground drop's cost standing, then the bot runs forward (W held) for
      // that many ticks; each tick prints the feet's planted weights and sole heights in the clip, and four frames from
      // a camera that follows the bot's right side go to `<out>/run/<spot>-<tick>.png`.
      const allocSeconds = Number(flag('alloc') ?? 0);

      if (allocSeconds > 0) {
        const alloc = await profileDrop(browser, allocSeconds);

        console.log(
          `ALLOC ${spot.id} ground drop ${String(alloc.bytes)} B sampled over ${String(alloc.frames)} frames (${num(alloc.frames === 0 ? 0 : alloc.bytes / alloc.frames, 1)} B/frame; page total ${String(alloc.total)} B) sites ${JSON.stringify(alloc.sites)}`
        );
      }

      const runTicks = Number(flag('run-trace') ?? 0);

      if (runTicks > 0) {
        await browser.evaluate(
          `window.botzin.match.groundDropTimed(${String(me)}, true)`
        );

        const standing = await need<number[]>(`(async () => {
          const out = [];
          for (let i = 0; i < 120; i += 1) {
            await new Promise((resolve) => requestAnimationFrame(() => resolve()));
            out.push(window.botzin.match.groundDrop(${String(me)}).ik[10]);
          }
          return out;
        })()`);
        const mean = standing.reduce((a, b) => a + b, 0) / standing.length;

        console.log(
          `COST ${spot.id} standing ik update ${mean.toFixed(4)} ms mean over ${String(standing.length)} frames, max ${num(Math.max(...standing), 4)}, 8 bots ${(mean * 8).toFixed(3)} ms/frame`
        );

        const runDir = join(out, 'run');

        mkdirSync(runDir, { recursive: true });
        await browser.evaluate(
          "window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))"
        );

        const costs: number[] = [];

        for (let tick = 0; tick < runTicks; tick += 1) {
          const sample = await need<{
            ik: number[];
            p: number[];
            seq: null | number;
            weight: number;
            yaw: number;
          }>(`(async () => {
            window.botzin.match.advance(32);
            await new Promise((resolve) => requestAnimationFrame(() => resolve()));
            await new Promise((resolve) => requestAnimationFrame(() => resolve()));
            const s = window.botzin.match.snapshot();
            const b = s.entities.find((e) => e.kind === 'bot' && e.id === ${String(me)});
            const d = window.botzin.match.groundDrop(${String(me)});
            return { ik: d.ik, p: b.curr.position, seq: b.bodySequence, weight: d.weight, yaw: -b.curr.yaw };
          })()`);
          const [rx = 0, ry = 0, rz = 0] = sample.p;

          costs.push(sample.ik[10] ?? 0);
          console.log(
            `RUN ${spot.id} tick ${String(tick).padStart(3)} seq ${String(sample.seq)} weight ${num(sample.weight)} plant L ${num(sample.ik[1])} R ${num(sample.ik[2])} height L ${num(sample.ik[3])} R ${num(sample.ik[4])} lift L ${num(sample.ik[5])} R ${num(sample.ik[6])} solved ${String(sample.ik[7])} reach ${num(sample.ik[0])}`
          );

          if (tick > 0 && tick % Math.max(1, Math.floor(runTicks / 4)) === 0) {
            const side = `${(rx + Math.cos(sample.yaw) * 3.5).toFixed(3)},${(ry - Math.sin(sample.yaw) * 3.5).toFixed(3)},${(rz + 0.6).toFixed(3)};${rx.toFixed(3)},${ry.toFixed(3)},${(rz + 0.4).toFixed(3)};60h`;

            await browser.evaluate(
              `window.botzin.match.camera(${JSON.stringify(side)})`
            );
            await waitFrames(browser, 2);
            await browser.run([
              'screenshot',
              join(runDir, `${spot.id}-${String(tick)}.png`)
            ]);
            await browser.evaluate('window.botzin.match.camera(null)');
          }
        }

        await browser.evaluate(
          "window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }))"
        );
        await browser.evaluate(
          `window.botzin.match.groundDropTimed(${String(me)}, false)`
        );

        const runMean = costs.reduce((a, b) => a + b, 0) / costs.length;

        console.log(
          `COST ${spot.id} running ik update ${runMean.toFixed(4)} ms mean over ${String(costs.length)} ticks, max ${num(Math.max(...costs), 4)}, 8 bots ${(runMean * 8).toFixed(3)} ms/frame`
        );
      }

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

      // T-535 (additive): each sole's heel and toe clearance and its pitch against the ground's, near camera.
      if (process.argv.includes('--both-feet')) {
        /** One sole's heel, toe and pitches. */
        const sole = (side: 'left' | 'right') => {
          const h = heelToe(reading.soles?.[side], yaw);

          return h === null
            ? '-'
            : `heel ${num(h.heel)} toe ${num(h.toe)} pitch ${num(h.solePitch, 1)} ground ${num(h.groundPitch, 1)}`;
        };

        console.log(
          `SOLE ${spot.id.padEnd(28)} slope ${num(spot.slope, 1).padStart(5)} L ${sole('left')} | R ${sole('right')}`
        );
      }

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
      (only === undefined || spot.id === only) &&
      // T-536: `--bots` alone measures the roster spots.
      (flag('bots') === undefined ||
        only !== undefined ||
        onlyMap !== undefined ||
        ROSTER_SPOTS.test(spot.id))
  );
  const maps = [...new Set(spots.map((spot) => spot.map))];
  const matched = process.argv.includes('--original-camera')
    ? resolve(
        flag('matched') ??
          join(
            ROOT,
            'work',
            't-531',
            'matched',
            String(leverDiff()['groundDrop.mode'] ?? 'ik')
          )
      )
    : undefined;

  mkdirSync(out, { recursive: true });
  if (matched !== undefined) mkdirSync(matched, { recursive: true });

  if (spots.length === 0) {
    console.log('FAIL foot-ground no spot matches the filters');
    process.exit(1);
  }

  console.log(
    'ROW columns: spot | surface | slope deg | sim position (Torque) | sim ground under origin | sim z - sim ground | L foot lowest vertex z/drawn ground/collision ground under it, then the nearest sole vertex clearance to the drawn ground | R same | gap (planted foot: nearest sole vertex - drawn ground) | the same to the collision ground | lowest vertex - drawn ground | gap with the eye 80 m away (terrain LOD) | drift over 250 ms | camera side and lift'
  );

  const server = await startServer();
  const all: unknown[] = [];
  const bots = flag('bots');
  /** T-536: each bot's rows (`--bots`). */
  const perBot: { bot: RosterBot; rows: unknown[] }[] = [];

  try {
    if (bots === undefined) {
      for (const map of maps) {
        const rows = await measureMap(
          map,
          spots.filter((spot) => spot.map === map),
          server.url,
          out,
          matched
        );

        all.push(...rows);
      }
    } else {
      // T-536 (additive): each bot of the roster on the roster spots, its frames to `work/t-531/roster/<shape dir>/`.
      for (const bot of rosterBots(bots)) {
        const rows: unknown[] = [];
        const botOut = resolve(
          flag('out') ?? join(ROOT, 'work', 't-531', 'roster'),
          bot.dir
        );

        mkdirSync(botOut, { recursive: true });
        console.log(`BOT ${bot.id} (${bot.dir}${bot.g2 ? ', G2' : ''})`);
        for (const map of maps) {
          rows.push(
            ...(await measureMap(
              map,
              spots.filter((spot) => spot.map === map),
              server.url,
              botOut,
              undefined,
              bot
            ))
          );
        }
        writeFileSync(
          join(botOut, 'foot-ground.json'),
          JSON.stringify(rows, null, 1)
        );
        perBot.push({ bot, rows });
        all.push(...rows);
      }
    }
  } finally {
    server.stop();
    if (bots === undefined) {
      writeFileSync(
        join(
          out,
          `foot-ground${only === undefined && onlyMap === undefined ? '' : `.${only ?? onlyMap ?? ''}`}.json`
        ),
        JSON.stringify(all, null, 1)
      );
    }
  }

  /** The summary lines of one run (with `--bots`, of one bot's); returns its verdicts. */
  const summarize = (all: unknown[], spots: Spot[]) => {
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
      gaps.length + farGaps.length > 0 && deepest >= -sunkLimit
        ? 'PASS'
        : 'FAIL';

    console.log(
      `${farVerdict} foot-ground-far ${String(fars.length)}/${String(spots.length)} spots measured, ${String(overFar.length)} over the ${String(limit)} m limit with the eye ${String(FAR)} m away (${overFar.map((row) => row.spot.id).join(', ') || 'none'}), max ${num(Math.max(...farGaps))} min ${num(Math.min(...farGaps))}`
    );
    console.log(
      `${sunkVerdict} foot-ground-sunk deepest planted sole ${num(deepest)} m against -${String(sunkLimit)} m (near and far)`
    );
    // T-535 (additive): each sole's nearest vertex clearance to the drawn ground under it, near camera, against
    // `--both-limit` (default 0.03 m). The verdicts above are unchanged.
    let bothVerdict = 'PASS';

    if (process.argv.includes('--both-feet')) {
      const bothLimit = Number(flag('both-limit') ?? BOTH_LIMIT);
      const both = all.filter(
        (row): row is { reading: Reading; spot: Spot } =>
          typeof row === 'object' &&
          row !== null &&
          'reading' in row &&
          !('error' in (row as { reading: Reading }).reading)
      );
      const overBoth: string[] = [];
      const reachLimited: string[] = [];
      let worst = 0;

      for (const row of both) {
        if ('error' in row.reading) continue;

        const left = drawnGap(row.reading.left);
        const right = drawnGap(row.reading.right);
        // T-535 (granted by the orchestrator): a spot whose drawn ground under the two soles differs by more than the rig's
        // legs can take up (`reachLimit`) is judged by `foot-ground` (nearer sole) only and printed on its own line.
        const reach = reachLimit(row);

        if (reach.limited) {
          reachLimited.push(
            `${row.spot.id} (ground diff ${num(reach.diff)} m, legs take up ${num(reach.absorb)} m, L ${num(left)} R ${num(right)})`
          );
          console.log(
            `BOTH ${row.spot.id.padEnd(28)} slope ${num(row.spot.slope, 1).padStart(5)} L ${num(left)} R ${num(right)} reach-limited`
          );
          continue;
        }

        const bad =
          left === null ||
          right === null ||
          Math.abs(left) > bothLimit ||
          Math.abs(right) > bothLimit;

        worst = Math.max(
          worst,
          Math.abs(left ?? Infinity),
          Math.abs(right ?? Infinity)
        );
        if (bad) overBoth.push(row.spot.id);
        console.log(
          `BOTH ${row.spot.id.padEnd(28)} slope ${num(row.spot.slope, 1).padStart(5)} L ${num(left)} R ${num(right)} ${bad ? 'over' : 'ok'}`
        );
      }

      bothVerdict =
        overBoth.length === 0 && both.length === spots.length ? 'PASS' : 'FAIL';

      console.log(
        `foot-ground-reach ${String(reachLimited.length)} reach-limited spots, judged by foot-ground only: ${reachLimited.join('; ') || 'none'}`
      );
      console.log(
        `${bothVerdict} foot-ground-both ${String(both.length)}/${String(spots.length)} spots measured (${String(reachLimited.length)} reach-limited, above), ${String(overBoth.length)} with a sole over the ${String(bothLimit)} m limit (${overBoth.join(', ') || 'none'}), worst ${num(worst)} m (each sole's nearest vertex - drawn ground under it)`
      );
    }

    return { both: bothVerdict, sunk: sunkVerdict, verdict };
  };

  let verdict = 'PASS';

  if (bots === undefined) verdict = summarize(all, spots).verdict;
  else {
    // T-536 (additive): the summary lines per bot, then one roster line.
    const failed: string[] = [];

    for (const { bot, rows } of perBot) {
      console.log(`BOT ${bot.id} summary`);

      const result = summarize(rows, spots);

      if (
        result.verdict !== 'PASS' ||
        result.sunk !== 'PASS' ||
        result.both !== 'PASS'
      )
        failed.push(bot.id);
    }

    verdict = perBot.length > 0 && failed.length === 0 ? 'PASS' : 'FAIL';
    console.log(
      `${verdict} foot-ground-roster ${String(perBot.length - failed.length)}/${String(perBot.length)} bots pass foot-ground, foot-ground-sunk and foot-ground-both on ${String(spots.length)} spots (${failed.join(', ') || 'none failed'})`
    );
  }

  // T-535 (additive): the `--states` phases (air, landing, water, dead) on world_1.
  if (process.argv.includes('--states')) {
    for (const line of stateVerdicts) console.log(`STATES ${line}`);

    const statesVerdict =
      stateVerdicts.length >= 4 &&
      stateVerdicts.every((line) => line.startsWith('PASS'))
        ? 'PASS'
        : 'FAIL';

    console.log(
      `${statesVerdict} foot-ground-states ${String(stateVerdicts.filter((line) => line.startsWith('PASS')).length)}/${String(stateVerdicts.length)} phases pass (air, landing, water, dead; the drop's weight, offset and both legs' IK weights)${stateVerdicts.length === 0 ? ': no world_1 spot ran' : ''}`
    );
  }

  process.exitCode = verdict === 'PASS' ? 0 : 1;
}
