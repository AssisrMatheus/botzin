// T-306: the port's map frames at the original's render size. The original renders 800x600 (`prefs.cs` fullScreen 1,
// 800x600, `work/t-229/provenance.md:12`) and Proton's fullscreen path stretches that to the 1024x768 X screen the
// T-229 frames are grabbed from. This harness renders the port at 800x600 from a T-229 record
// (`work/t-229/<map>/frames/cameras.json`: camera-to-world matrix, bot pose, `sim=` time) and brings it to 1024x768
// with the scaler the original's frames went through (`SCALER`, evidence in `docs/research/original-capture-scaling.md`),
// then scores it against the original's frame with `frame-compare cells` and the masks the map's task already used.
//
//   bun run e2e/map-capture.ts capture <map> [--shot <name>] [--out <dir>]   render, scale (`<shot>.800.png`, `<shot>.png`)
//   bun run e2e/map-capture.ts score <map> [--out <dir>]                     frame-compare cells of the scaled frames
//   bun run e2e/map-capture.ts control [--out <dir>]                         scaler self-control on every original frame
//   bun run e2e/map-capture.ts run <map>                                     capture then score
//   Options: --shot <name> (one frame), --bot-unmasked (score the bot box too), --yaw-offset <rad> (diagnosis: turn the
//   port's bot off the record's heading). Each shot is taken at the original frame's age after the placement
//   (`Shot.frameAgeMs`, else `PLACE_TO_SHOT_MS`), then the map's `settleMs`. The last line of `score`/`run` is
//   `PASS|FAIL map-capture score ...` (run-record).
//
// Maps: world_4, swamp, world_3, metalworld_2, deadcolony (T-234 to T-238). Dev server only (the world loads from work/).
// Never run it beside Classic or `run.ts`'s browser modes without reading `docs/architecture/tooling.md`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { waitFrames } from './frames.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';
import { assertNoProfile } from './srgb-capture.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match?.effects !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

/** The size the original renders at (`prefs.cs` fullScreen 1, 800x600) and the port is rendered at. */
export const RENDER = { height: 600, width: 800 } as const;
/**
 * Sim time from the bot's placement to the record (T-299): `t229Place` ends with `schedule(3000, 0, "t229Rec")`
 * (`work/t-229/t229b.txt`), the time of the record's `tr`/`eyetr`. The frame itself is grabbed later, at the first
 * PlayGui render after the driver's SIGINT (`work/t-229/run.py:256`, 5.5 s of wall time; `run.py.attempt2:246`, 8 s for
 * the world_3 and world_4 launches), so a shot is taken at `Shot.frameAgeMs`; this is only the fallback for a shot whose
 * age the record cannot give (the last card of a launch, e.g. world_4 `bridges-lava`) and the base of a REC line's
 * placement time (T-299 re-architect, 2026-11-16).
 */
export const PLACE_TO_SHOT_MS = 3000;
/** The size of the original's captured frames: the X screen of T-229's Xvfb `:229` (`provenance.md:12`). */
export const SCREEN = { height: 768, width: 1024 } as const;
/**
 * The scaler between the two. Identified from the frames (`docs/research/original-capture-scaling.md`): a separable
 * bilinear (triangle) filter at pixel centres with clamped edges, which is what a GL_LINEAR fullscreen blit does. The
 * T-229 launch environment sets no scaling variable (no `WINE_FULLSCREEN_FSR`, no integer scaling), so the fullscreen
 * path of GE-Proton10-34 runs at its default filter.
 */
export const SCALER = 'bilinear' as const;

/** The weights of an axis position that does not exist (never read). */
const NO_WEIGHTS = { first: 0, weights: [] as number[] };

/** One image of 8-bit RGB. */
export type Image = { data: Uint8Array; height: number; width: number };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;

  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;

  return c >>> 0;
});

/** CRC-32 of a chunk's type and data, as PNG stores it. */
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;

  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);

  return (c ^ 0xffffffff) >>> 0;
};

/** The Paeth predictor of PNG filter type 4. */
const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);

  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG, keeping alpha only when requested. */
const decodePngPixels = (bytes: Uint8Array, keepAlpha: boolean) => {
  if (PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) {
    throw new Error('not a PNG');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idat: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let channels = 0;

  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);

    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);

      const [depth, color, , , interlace] = body.subarray(8);

      if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) {
        throw new Error(
          `unsupported PNG (depth ${String(depth)}, colour ${String(color)}, interlace ${String(interlace)})`
        );
      }

      channels = color === 2 ? 3 : 4;
    } else if (type === 'IDAT') {
      idat.push(body);
    }

    at += 12 + length;
  }

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const components = keepAlpha ? 4 : 3;
  const data = new Uint8Array(width * height * components);
  let previous = new Uint8Array(stride);

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = new Uint8Array(
      raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    );

    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? (line[x - channels] ?? 0) : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= channels ? (previous[x - channels] ?? 0) : 0;
      const predictor =
        filter === 0
          ? 0
          : filter === 1
            ? left
            : filter === 2
              ? up
              : filter === 3
                ? (left + up) >> 1
                : paeth(left, up, upLeft);

      line[x] = ((line[x] ?? 0) + predictor) & 0xff;
    }

    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * components;
      const input = x * channels;

      data.set(line.subarray(input, input + 3), at);
      if (keepAlpha)
        data[at + 3] = channels === 4 ? (line[input + 3] ?? 0) : 255;
    }

    previous = line;
  }

  return { data, height, width };
};

/** Decodes a capture for the RGB frame comparisons. */
export const decodePng = (bytes: Uint8Array): Image =>
  decodePngPixels(bytes, false);

/** Returns RGBA texels for checks that need the source's coverage. */
export const decodePngRgba = (bytes: Uint8Array) =>
  decodePngPixels(bytes, true).data;

/** Encodes RGB pixels as a PNG (filter 0 on every row). */
export const encodePng = ({ data, height, width }: Image) => {
  const rows = Buffer.alloc((width * 3 + 1) * height);

  for (let y = 0; y < height; y += 1) {
    rows.set(
      data.subarray(y * width * 3, (y + 1) * width * 3),
      y * (width * 3 + 1) + 1
    );
  }

  /** One chunk: length, type, data, CRC of type and data. */
  const chunk = (type: string, body: Uint8Array) => {
    const out = Buffer.alloc(12 + body.length);

    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    out.set(body, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);

    return out;
  };
  const header = Buffer.alloc(13);

  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);

  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', new Uint8Array())
  ]);
};

/**
 * Weights of a triangle-filter resample along one axis, pixel centres, edges clamped (the filter of PIL's `BILINEAR`:
 * the support widens by the shrink factor, so shrinking averages instead of skipping). Upscaling is plain bilinear.
 */
const axisWeights = (inSize: number, outSize: number) => {
  const scale = inSize / outSize;
  const filterScale = Math.max(scale, 1);

  return Array.from({ length: outSize }, (_, out) => {
    const centre = (out + 0.5) * scale;
    const first = Math.max(0, Math.floor(centre - filterScale + 0.5));
    const last = Math.min(inSize, Math.floor(centre + filterScale + 0.5));
    const raw = Array.from({ length: last - first }, (__, k) =>
      Math.max(0, 1 - Math.abs((first + k - centre + 0.5) / filterScale))
    );
    const sum = raw.reduce((a, b) => a + b, 0);

    return { first, weights: raw.map((w) => w / sum) };
  });
};

/** Resamples an image to a new size with the triangle filter (`SCALER`), rounding once at the end. */
export const resize = (image: Image, width: number, height: number): Image => {
  const across = axisWeights(image.width, width);
  const down = axisWeights(image.height, height);
  const middle = new Float32Array(width * image.height * 3);

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const { first, weights } = across[x] ?? NO_WEIGHTS;

      for (let c = 0; c < 3; c += 1) {
        let sum = 0;

        for (const [k, w] of weights.entries()) {
          sum += w * (image.data[(y * image.width + first + k) * 3 + c] ?? 0);
        }

        middle[(y * width + x) * 3 + c] = sum;
      }
    }
  }

  const data = new Uint8Array(width * height * 3);

  for (let y = 0; y < height; y += 1) {
    const { first, weights } = down[y] ?? NO_WEIGHTS;

    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;

        for (const [k, w] of weights.entries()) {
          sum += w * (middle[((first + k) * width + x) * 3 + c] ?? 0);
        }

        data[(y * width + x) * 3 + c] = Math.min(
          255,
          Math.max(0, Math.round(sum))
        );
      }
    }
  }

  return { data, height, width };
};

/** A map's inputs: its T-229 record folder, the task whose masks score it, and the capture calibrations it was scored with. */
type MapSpec = {
  /** Calibrations the map's own task applied to the port (`work/t-23x/run-capture.sh`); the owner accepts them. */
  calibration: {
    /**
     * Per-shot flare clock (T-289): scene seconds fed to `sceneTime` after the frame age and settle, so the sun flare is at
     * the phase the original was read at. deadcolony `bda-spawn`: `fxSunLight` `+0x36c` = 18.369949 s in the Proton read
     * (`work/t-289/proton/run/sun.json`).
     */
    sceneSeconds?: Record<string, number>;
    sceneT0?: number;
    settleMs?: Record<string, number>;
    wind?: { direction: [number, number]; speed: number };
  };
  /**
   * Per-shot original frame, relative to the repository root, where it is not the map's T-229 frame (T-289: the Proton
   * launch's frame, taken at the same stop as the flare read, so its flare phase is known).
   */
  reference?: Record<string, string>;
  task: string;
};

/**
 * The five maps. `wind` is the original's wind at the record (T-236 `run-capture.sh`, T-238 `run-capture.sh`), `sceneT0`
 * the whale's movie start fitted by T-236 (`work/t-236/whale-fit.ts`; scene time = record `sim` seconds minus it),
 * `settleMs` the 3 s the swamp's `smoke-water` splash needed (T-235 Attempt 1).
 */
export const MAPS: Record<string, MapSpec> = {
  deadcolony: {
    calibration: {
      sceneSeconds: { 'bda-spawn': 18.369949 },
      wind: { direction: [-0.9998, 0.0215], speed: 3 }
    },
    reference: { 'bda-spawn': 'work/t-289/proton/frames/bda-spawn.png' },
    task: 't-238'
  },
  metalworld_2: { calibration: {}, task: 't-237' },
  swamp: { calibration: { settleMs: { 'smoke-water': 3000 } }, task: 't-235' },
  world_3: {
    calibration: {
      sceneT0: 102,
      wind: { direction: [0.351, -0.937], speed: 5 }
    },
    task: 't-236'
  },
  world_4: {
    // T-299 (T-280): the destroy's explosion is gone after 9 s (`work/t-279/cap.ts` SETTLE=9000, cells 241-269 clean).
    calibration: { settleMs: { 'bridges-lava': 9000 } },
    task: 't-234'
  }
};

/** One camera record of a T-229 launch, reduced to what the port needs. */
export type Shot = {
  /** Bot position (the record's `tr`). */
  bot: [number, number, number];
  /**
   * Sim time from the placement to the frame, milliseconds, when the record has a next placement: the next card's
   * placement time minus this one's (a `T229PLACE` line's `sim=`, or a `T229REC` line's minus `PLACE_TO_SHOT_MS`). The
   * driver grabs the frame at the first PlayGui render after its SIGINT and then evaluates the next `t229Place` at the
   * next heartbeat stop (`work/t-229/run.py:254-272`), so this is the frame's age plus the sim time between that render
   * and that heartbeat (not recorded; deadcolony's 5502 ms against the 5.5 s wall wait bounds it to a few frames there).
   * The `root` idle thread (10.03 s, `player_root.dsq`) sways the upper body about 25 degrees each way, so its phase
   * at the frame decides which side the bot turns (T-299, `work/t-299/arch/shoulder_yaw.py`).
   */
  frameAgeMs?: number;
  /** Camera-to-world matrix, row-major, read at PlayGui's render. */
  matrix: number[];
  name: string;
  /** The original's `sim=` time of the record, milliseconds. */
  sim: number;
  /** The `z` the script placed the bot at (`t229Place`'s `%z`, the spot's fourth value), when it gave one: the bot fell from there. */
  spotZ?: number;
  /** The spot heading `rot` passed to `setTransform(x y z "0 0 1" rot)`. */
  yaw: number;
};

/** The port's stored bot yaw for an original heading (T-271, `work/t-271/port-yaw.ts`: stored yaw is counter-clockwise). */
export const portYaw = (rot: number) => -rot;

/** Reads the shots of `cameras.json` that carry a camera matrix and a `T229REC`/`T229PLACE` line (`ruins-far` has neither). */
export const readShots = (text: string): Shot[] => {
  const cards = JSON.parse(text) as {
    console?: string;
    m1c0?: number[];
    name: string;
    spot: (null | number)[];
  }[];
  const lines = cards.map((card) =>
    /T229(REC|PLACE) \S+ sim=(\d+) tr=(\S+) (\S+) (\S+)/.exec(
      card.console ?? ''
    )
  );
  /** The sim time `t229Place` ran at, from a card's line (the cards are in the order the driver placed them). */
  const placedAt = (index: number) => {
    const line = lines[index];

    return line === null || line === undefined
      ? undefined
      : Number(line[2]) - (line[1] === 'REC' ? PLACE_TO_SHOT_MS : 0);
  };

  return cards.flatMap((card, index) => {
    const line = lines[index];
    const placed = placedAt(index);
    const next = placedAt(index + 1);

    return card.m1c0 === undefined || line === null || line === undefined
      ? []
      : [
          {
            bot: [Number(line[3]), Number(line[4]), Number(line[5])] as [
              number,
              number,
              number
            ],
            ...(placed === undefined || next === undefined
              ? {}
              : { frameAgeMs: next - placed }),
            matrix: card.m1c0,
            name: card.name,
            sim: Number(line[2]),
            ...(card.spot[3] === null || card.spot[3] === undefined
              ? {}
              : { spotZ: card.spot[3] }),
            yaw: card.spot[2] ?? 0
          }
        ];
  });
};

/** `work/t-229/<map>/frames/` */
const recordDir = (map: string) => join(ROOT, 'work', 't-229', map, 'frames');

/** The original frame a shot is scored against: the map's `reference` for it, else its T-229 frame. */
const referenceOf = (map: string, shot: string) => {
  const reference = MAPS[map]?.reference?.[shot];

  return reference === undefined
    ? join(recordDir(map), `${shot}.png`)
    : join(ROOT, reference);
};

/** The shots of a map's record. */
const shotsOf = (map: string) =>
  readShots(readFileSync(join(recordDir(map), 'cameras.json'), 'utf8'));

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

/** Starts `astro dev` (the e2e config: toolbar and watcher off, Vite cache of its own) and waits until it answers. */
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
          /** Stops the server process and its cache. */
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

/** Renders one map's shots at 800x600 and writes `<shot>.800.png` (the render) and `<shot>.png` (scaled to 1024x768). */
const capture = async (
  map: string,
  out: string,
  only: string | undefined,
  native = false,
  yawOffset = 0
) => {
  /** `--native` (diagnosis only): render at the screen size, no scaler, as the map tasks did before T-306. */
  const size = native ? SCREEN : RENDER;
  const spec = MAPS[map];

  if (spec === undefined)
    throw new Error(
      `unknown map ${map}; known: ${Object.keys(MAPS).join(', ')}`
    );

  mkdirSync(out, { recursive: true });

  const { calibration } = spec;
  // T-299: the original's only player is `@Player` (client 0, red team), so it takes the turn: the mouse steers its bot and
  // the nameplate reads "Player (1)" as in the frames (`Scenario.turnClient`, `docs/architecture/scenarios.md`).
  const scenario = `&scenario=${encodeURIComponent(
    JSON.stringify({ turnClient: 0, wind: calibration.wind })
  )}`;
  const server = await startServer();
  const browser = createBrowser({});
  const log: unknown[] = [];
  /** The bot's position and stored yaw. */
  const pose = (id: number) =>
    browser.evaluate<null | { p: number[]; yaw: number }>(
      `(() => { const s = window.botzin.match.snapshot(); const b = s?.entities.find((e) => e.kind === 'bot' && e.id === ${String(id)}); return b === undefined ? null : { p: b.curr.position, yaw: b.curr.yaw }; })()`
    );
  /** The bot's animation and heading state as the renderer draws it (T-299 provenance in `capture.json`). */
  const anim = (id: number) =>
    browser.evaluate<unknown>(
      `(() => { const s = window.botzin.match.snapshot(); const b = s?.entities.find((e) => e.kind === 'bot' && e.id === ${String(id)}); return b === undefined ? null : { alpha: s.alpha, bodyBlend: b.bodyBlend, bodyPosition: b.bodyPosition, bodySequence: b.bodySequence, bodyTimeScale: b.bodyTimeScale, currYaw: b.curr.yaw, prevYaw: b.prev.yaw, currPos: b.curr.position, prevPos: b.prev.position }; })()`
    );
  /** Sim milliseconds fed to the manual clock so far. */
  let simMs = 0;
  /** Feeds the manual clock `ms` in steps of at most 32. */
  const step = async (ms: number) => {
    for (let left = ms; left > 0; left -= 32) {
      await browser.evaluate(
        `window.botzin.match.advance(${String(Math.min(32, left))})`
      );
      simMs += Math.min(32, left);
    }
  };

  try {
    await browser.run([
      'set',
      'viewport',
      String(size.width),
      String(size.height),
      '1'
    ]);

    for (const shot of shotsOf(map)) {
      if (only !== undefined && only !== shot.name) continue;

      await browser.run([
        'open',
        `${server.url}?match&type=sandbox&debug&clock=manual&map=${map}${scenario}`
      ]);
      await waitFor(browser, READY, 'the match to be ready');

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
      const state = await browser.evaluate<{ modeTurnClient: number }>(
        'window.botzin.match.cameraState()'
      );
      // T-299: the original's only player is the local `@Player` (its nameplate reads "Player", `work/t-229/*/frames/*.png`),
      // so the port places that client's bot (`isAdmin`, the `@` of the player list) and destroys the other; the turn
      // client's bot is the fallback.
      const admin = await browser.evaluate<null | number>(
        'window.botzin.match.snapshot()?.hud.clients.find((c) => c.isAdmin)?.id ?? null'
      );
      const me =
        bots?.find((b) => b.client === admin)?.id ??
        bots?.find((b) => b.client === state?.modeTurnClient)?.id ??
        bots?.[0]?.id;
      const other = bots?.find((b) => b.id !== me)?.id;

      if (me === undefined || other === undefined) {
        throw new Error('the match has fewer than two bots');
      }

      await browser.evaluate(`window.botzin.sim.destroy(${String(other)})`);
      await browser.evaluate(
        `window.botzin.sim.placeBot(${String(me)}, ${JSON.stringify([shot.bot[0], shot.bot[1], shot.spotZ ?? shot.bot[2]])})`
      );

      const placedAt = simMs;
      await step(64);

      for (let turn = 0; turn < 40; turn += 1) {
        const now = await pose(me);

        if (now === null || now === undefined) break;

        let d = (now.yaw - portYaw(shot.yaw) - yawOffset) % (2 * Math.PI);

        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        if (Math.abs(d) < 1e-3) break;

        const dx = Math.round(d / 0.005);

        await browser.evaluate(
          `window.dispatchEvent(new MouseEvent('mousemove', { movementX: ${String(dx === 0 ? Math.sign(-d) : dx)}, movementY: 0 }))`
        );
        // The mouse delta is read on a drawn frame: wait for one so a loaded software GPU does not drop the turn.
        await waitFrames(browser, 1);
        await step(32);
      }

      // A turn that did not land (the match not active yet, a loaded machine) would leave the bot at the wrong heading
      // and the frame would score as a pose difference: stop instead (T-299).
      const turned = await pose(me);
      let left =
        ((turned?.yaw ?? 0) - portYaw(shot.yaw) - yawOffset) % (2 * Math.PI);

      if (left > Math.PI) left -= 2 * Math.PI;
      if (left < -Math.PI) left += 2 * Math.PI;
      if (Math.abs(left) > 0.01) {
        throw new Error(
          `${shot.name}: the bot's heading is ${String(turned?.yaw)}, ${String(left)} rad off the record's`
        );
      }

      const m = shot.matrix;
      const [, , , ex = 0, , , , ey = 0, , , , ez = 0] = m;
      const eye = [ex, ey, ez];
      const forward = [m[1] ?? 0, m[5] ?? 0, m[9] ?? 0];
      const settle = calibration.settleMs?.[shot.name];

      // T-299: the original frame's sim time after the placement (`Shot.frameAgeMs`; `PLACE_TO_SHOT_MS` when the record
      // has no next placement), turn steps included; the map's `settleMs` is added on top of it.
      const age = shot.frameAgeMs ?? PLACE_TO_SHOT_MS;

      await step(Math.max(0, age - (simMs - placedAt)));

      if (settle !== undefined) await step(settle);

      const view = `${eye.join(',')};${eye.map((v, i) => v + (forward[i] ?? 0)).join(',')};90h`;

      const sceneSeconds = calibration.sceneSeconds?.[shot.name];

      if (sceneSeconds !== undefined) {
        await browser.evaluate(
          `window.botzin.match.sceneTime(${String(sceneSeconds)})`
        );
      }

      if (calibration.sceneT0 !== undefined) {
        await browser.evaluate(
          `window.botzin.match.sceneTime(${String(shot.sim / 1000 - calibration.sceneT0)})`
        );
      }

      const animation = await anim(me);

      console.log(
        `POSE ${map}/${shot.name} ${JSON.stringify({ ageMs: simMs - placedAt, ...(animation as object) })}`
      );
      log.push({
        anim: animation,
        camera: await browser.evaluate<unknown>(
          `window.botzin.match.camera(${JSON.stringify(view)})`
        ),
        // T-289: the flare's colour, brightness and clock as drawn, to show the phase the shot was taken at.
        flare: await browser.evaluate<unknown>(
          'window.botzin.match.sceneObjects().effects'
        ),
        me,
        other,
        placed: await pose(me),
        shot: shot.name,
        view
      });
      await waitFrames(browser, 8);
      await browser.evaluate(
        "document.querySelectorAll('[data-testid=hud-chat]').forEach((e) => e.style.setProperty('display', 'none'))"
      );
      await waitFrames(browser, 4);

      const raw = join(out, `${shot.name}.800.png`);

      await browser.run(['screenshot', raw]);

      // T-311: the browser is launched with sRGB output; a screenshot with a display profile is raw P3, never scored.
      const shotBytes = readFileSync(raw);

      assertNoProfile(shotBytes, shot.name);

      const image = decodePng(shotBytes);

      if (image.width !== size.width || image.height !== size.height) {
        throw new Error(
          `${shot.name}: the screenshot is ${String(image.width)}x${String(image.height)}, not ${String(RENDER.width)}x${String(RENDER.height)}`
        );
      }

      writeFileSync(
        join(out, `${shot.name}.png`),
        encodePng(native ? image : resize(image, SCREEN.width, SCREEN.height))
      );
      log.push({
        cameraState: await browser.evaluate<unknown>(
          'window.botzin.match.cameraState()'
        )
      });
      console.log(`CAPTURED ${map}/${shot.name}`);
    }

    log.push({
      errors: JSON.parse(await browser.run(['errors', '--json'])) as unknown
    });
  } finally {
    writeFileSync(
      join(out, `capture${only === undefined ? '' : `.${only}`}.json`),
      JSON.stringify(log, null, 1)
    );
    await browser.run(['close']).catch(() => undefined);
    server.stop();
  }
};

/** Result of one `frame-compare cells` run. */
type Cells = {
  compared: number;
  failing: number;
  first: string;
  ok: boolean;
  text: string;
};

/** Runs `frame-compare cells` (cell 50, bound 13, the cell rule) and parses its first lines; `masks` is a JSON file or none. */
const cells = (
  port: string,
  original: string,
  masks: string | undefined,
  prefix: string
): Cells => {
  /** One run; a cargo build lock or load can make a run end with no report, so it is repeated. */
  const run = () =>
    spawnSync(
      'pnpm',
      [
        '--filter',
        '@botzin/frame-compare',
        'start',
        'cells',
        port,
        original,
        '--cell',
        '50',
        '--bound',
        '13',
        ...(masks === undefined ? [] : ['--masks', masks]),
        '--masked-out',
        `${prefix}-masked`,
        '--heat',
        `${prefix}-heat.png`
      ],
      { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' }
    );
  let result = run();

  for (
    let again = 0;
    again < 3 && !/^(PASS|FAIL) frame-compare cells/m.test(result.stdout);
    again += 1
  ) {
    result = run();
  }

  const text = result.stdout
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .join('\n');

  writeFileSync(`${prefix}.txt`, text);

  const verdict =
    text
      .split('\n')
      .find((line) => /^(PASS|FAIL) frame-compare cells/.test(line)) ?? '';
  const failing = /(\d+) failing cell/.exec(verdict);
  // Region rows: `| name | cells | compared | failing | verdict |`.
  const regions = text.split('## Regions')[1]?.split('\n## ')[0] ?? '';
  const compared = regions
    .split('\n')
    .flatMap(
      (line) =>
        /^\| (?!Region|---)[^|]+\| \d+ \| (\d+) \|/.exec(line)?.slice(1) ?? []
    )
    .reduce((sum, value) => sum + Number(value), 0);

  return {
    compared,
    failing: Number(failing?.[1] ?? -1),
    first: verdict,
    ok: result.status === 0,
    text
  };
};

/**
 * Scores a map's scaled frames against the original's with the map task's masks; prints one row per frame and a final
 * `PASS|FAIL` summary line (the line `run-record` records). `only` scores one shot; `botUnmasked` drops the map's `bot` and `bot-*`
 * mask rectangles, so the bot box counts (T-299).
 */
const score = (
  map: string,
  out: string,
  only?: string,
  botUnmasked = false
) => {
  const spec = MAPS[map];

  if (spec === undefined) throw new Error(`unknown map ${map}`);

  const masksDir = join(ROOT, 'work', spec.task, 'masks');
  const scoreDir = join(out, 'score');

  mkdirSync(scoreDir, { recursive: true });

  let allPass = true;
  let failingCells = 0;
  let frames = 0;

  for (const shot of shotsOf(map)) {
    if (only !== undefined && only !== shot.name) continue;

    let masks = join(masksDir, `${shot.name}.json`);

    if (botUnmasked) {
      const parsed = JSON.parse(readFileSync(masks, 'utf8')) as {
        masks: { name: string }[];
      };

      parsed.masks = parsed.masks.filter(
        (mask) => !/^bot(-|$)/.test(mask.name)
      );
      masks = join(scoreDir, `${shot.name}.bot-unmasked.json`);
      writeFileSync(masks, JSON.stringify(parsed));
    }

    const result = cells(
      join(out, `${shot.name}.png`),
      referenceOf(map, shot.name),
      masks,
      join(scoreDir, shot.name)
    );

    allPass &&= result.ok;
    frames += 1;
    failingCells += Math.max(result.failing, 0);
    console.log(
      `SCORE ${map}/${shot.name}: ${result.first} compared ${String(result.compared)} failing ${String(result.failing)}`
    );
  }

  console.log(
    `${allPass && frames > 0 ? 'PASS' : 'FAIL'} map-capture score ${map}${only === undefined ? '' : `/${only}`}${botUnmasked ? ' (bot unmasked)' : ''}: ${String(frames)} frame(s), ${String(failingCells)} failing cell(s)`
  );

  return allPass && frames > 0;
};

/** The scaler control: each original frame, shrunk to 800x600 and stretched back by `resize`, must score 0 failing cells. */
const control = (out: string) => {
  let failing = 0;
  let frames = 0;

  for (const [map, spec] of Object.entries(MAPS)) {
    const dir = join(out, 'control', map);

    mkdirSync(dir, { recursive: true });

    for (const shot of shotsOf(map)) {
      const original = join(recordDir(map), `${shot.name}.png`);
      const native = resize(
        decodePng(readFileSync(original)),
        RENDER.width,
        RENDER.height
      );
      const again = resize(native, SCREEN.width, SCREEN.height);

      writeFileSync(join(dir, `${shot.name}.800.png`), encodePng(native));
      writeFileSync(join(dir, `${shot.name}.png`), encodePng(again));

      const original1024 = decodePng(readFileSync(original));
      let max = 0;
      let total = 0;

      for (const [i, value] of again.data.entries()) {
        const delta = Math.abs(value - (original1024.data[i] ?? 0));

        max = Math.max(max, delta);
        total += delta;
      }

      // Whole frame, no mask: the strictest form of the control; then with the map's masks (the scoring form).
      const bare = cells(
        join(dir, `${shot.name}.png`),
        original,
        undefined,
        join(dir, `${shot.name}.bare`)
      );
      const masked = cells(
        join(dir, `${shot.name}.png`),
        original,
        join(ROOT, 'work', spec.task, 'masks', `${shot.name}.json`),
        join(dir, `${shot.name}.masked`)
      );

      frames += 1;
      failing +=
        Math.max(bare.failing, 0) +
        Math.max(masked.failing, 0) +
        (bare.ok && masked.ok ? 0 : 1);
      console.log(
        `CONTROL ${map}/${shot.name}: no mask ${bare.first} compared ${String(bare.compared)} failing ${String(bare.failing)}; masks ${masked.first} compared ${String(masked.compared)} failing ${String(masked.failing)}; mean abs ${(total / again.data.length).toFixed(3)} max ${String(max)}`
      );
    }
  }

  console.log(
    `${failing === 0 ? 'PASS' : 'FAIL'} scaler control (${SCALER}): ${String(frames)} original frames, ${String(failing)} failing cells`
  );

  return failing === 0;
};

/** Value of `--name <value>` in the arguments. */
const flag = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);

  return at === -1 ? undefined : process.argv[at + 1];
};

if (import.meta.main) {
  await enterHarness('map-capture', 900);

  const [command, map] = process.argv.slice(2);
  /** Output folder of a command. */
  const outFor = (name: string) =>
    resolve(flag('out') ?? join(ROOT, 'work', 't-306', name));

  if (command === 'control') {
    process.exitCode = control(outFor('')) ? 0 : 1;
  } else if (
    (command === 'capture' || command === 'score' || command === 'run') &&
    map !== undefined
  ) {
    const out = outFor(map);

    if (command !== 'score')
      await capture(
        map,
        out,
        flag('shot'),
        process.argv.includes('--native'),
        Number(flag('yaw-offset') ?? 0)
      );
    if (command !== 'capture')
      process.exitCode = score(
        map,
        out,
        flag('shot'),
        process.argv.includes('--bot-unmasked')
      )
        ? 0
        : 1;
  } else {
    console.error(
      'usage: map-capture.ts capture|score|run <map> [--shot <name>] [--out <dir>] | control [--out <dir>]'
    );
    process.exitCode = 2;
  }
}
