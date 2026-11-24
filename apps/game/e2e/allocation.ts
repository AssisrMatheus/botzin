// T-214 oracle item 2 (after T-158), rule v2 (T-333): the steady state of a dev match allocates nothing per frame or per tick
// in the port's own code. Dev server by default (`?match` is dev only, INV-ORIGINALS-002); `--server debug` (or
// `BOTZIN_ALLOCATION_SERVER=debug`) serves a built debug bundle instead (`run.ts`, T-333 oracle item 4).
//
// THE GATE is per site (owner rule, 2026-11-11: "It's ok for allocation to grow as the app grows, it just cannot
// allocate per frame"): a V8 sampling heap profile (CDP `HeapProfiler.startSampling`, samplingInterval 512 B, freed
// objects included) is taken over a 10 s window once on the real clock (ticks and frames) and once on the manual clock
// (frames only). Rule v2, from `work/t-314-gate/proposal.md` section 5:
//   A. one line per site: B/frame, samples, distinct frames, frame span, sizes, a 10-bin timeline, origin;
//   B. a per-frame marker (`__allocFrameMark`, one 8 KB object per drawn frame) gives every sample a frame index; the
//      window is INVALID, with its own exit code and summary line, when a `[vite]` update or a reload hit the page, the
//      page's `performance.timeOrigin` changed, or the HUD left `ready` (never a PASS or a FAIL);
//   C. a port site is ONE-OFF (2 or more samples, all in one frame: printed, never fails), SINGLE (1 sample) or
//      RECURRING (2 or more distinct frames); the last two fail unless accepted. No sample-count floor;
//   D. an accepted site carries `maxFrames` and `trigger` and fails when it spans more frames (`allocation-sites.ts`);
//   E. the window opens once 6 s, 3000 drawn frames (V8's TurboFan invocation threshold) AND, on the real clock, 10 shot
//      events have passed since READY (T-336, owner 2026-11-17; the first shot, damage and explosion deoptimise the hot frame
//      functions for 200 to 1000 frames, T-327 attempt 4). The harness presses the trigger from READY on, every 2 s (tray key 1,
//      mouse button 0, as the player's hands do), and counts shot events the HUD shows (`hud-last-event`: `shotFired`,
//      `explosion`, `damaged`, ...), a witness independent of any allocation site. A settle that reaches the harness
//      timeout (3 min) without 10 shot events is INVALID (exit 3). The manual clock fires nothing and settles on 6 s and
//      3000 frames only. The real-clock window must still hold a shot: it is lengthened up to twice when it holds none and
//      INVALID when it still holds none; no site is ever accepted to make it pass;
//   F. a `warm-up` entry needs a recorded run of 120 s or more where the site is absent, and no sample in the window's
//      second half.
// Raw profiles are written to `BOTZIN_ALLOCATION_DIR` (default `work/allocation`).
//
// REPORT-ONLY, never failing (owner rule above): the page's heap counter (`performance.memory.usedJSHeapSize`),
// sampled every 100 ms, summed as MB per second (real clock) and KB per drawn frame (manual clock), the frame marker's
// bytes subtracted. They replace T-158's `RATE_BOUND_MB_PER_S` (2.2) and `FRAME_BOUND_KB` (128) as gates; a fixed ceiling
// on growth is not the rule.
//
// POSITIVE CONTROL: `--plant` opens the page with `?leak=alloc`, which plants a 16 B allocation per drawn frame in port code
// (`src/debug/planted-leak.ts`, dev and debug builds only, INV-LEVERS-001). The run then checks that it FAILs as RECURRING.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser } from './browser.ts';

import {
  classOf,
  frameMarks,
  invalidLine,
  invalidReasons,
  noteOf,
  portSites,
  reportedChecks,
  type SamplingProfile,
  type Site,
  totalBytes,
  verdictOf
} from './allocation-profile.ts';

/** One check's verdict. A spoiled window (rule v2 part B) is no check: it prints `INVALID` lines and the summary (T-334). */
export type AllocationCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
/** The HUD's status text: the match runs without the debug handle, whose own bookkeeping (marks, GPU timing) would allocate. */
const READY =
  "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** Part E: the window opens once this many ms, this many drawn frames AND (real clock) `SETTLE_SHOTS` shot events have passed since READY. */
const SETTLE_MS = 6000;
/** V8's `--invocation-count-for-turbofan` default (node v24.22.2 `node --v8-options`; Chrome's value is a HYPOTHESIS, same V8 family). */
const SETTLE_FRAMES = 3000;
/** Shot events the HUD must show during the settle, real clock (T-336, owner decisions 2026-11-17: N = 3, raised to 10 because per-shot camera and audio code stayed in a low V8 tier after 3). */
const SETTLE_SHOTS = 10;
/** The settle's own timeout: reaching it without `SETTLE_SHOTS` shot events is INVALID, not a FAIL. 3 events took 18 to 26 s, so 10 need about 60 to 90 s; 180 s keeps 2x margin and, over `WINDOW_TRIES` settles plus the manual clock, stays under the 720 s e2e job limit (T-336). */
const SETTLE_TIMEOUT_MS = BOOT_TIMEOUT_MS * 3;
/** The measured window; lengthened by `WINDOW_STEP_MS` per retry when the real clock misses its shot (part E). */
const WINDOW_MS = 10_000;
const WINDOW_STEP_MS = 10_000;
const WINDOW_TRIES = 3;
/** The sampling heap profiler's interval (T-214 oracle item 1). */
const SAMPLING_INTERVAL_BYTES = 512;
/** HUD `lastEvent` kinds (`frame-reader.ts`) that only a shot produces: counted as the shot witness (part E). */
const SHOT_EVENTS =
  "['shotFired', 'explosion', 'damaged', 'killed', 'destroyed']";
/** Ms between the harness's trigger presses and how long each is held (the player's hands: tray key 1, mouse button 0). */
const FIRE_EVERY_MS = 2000;
const FIRE_HOLD_MS = 600;
/** The marker's bytes, an estimate for the report-only counter: a 2048-slot array, pointer-compressed (HYPOTHESIS: 8 KB elements + headers). */
const MARK_BYTES_ESTIMATE = 8216;
/** `--reload-mid-window`: reloads the page halfway through each window, the live proof that a spoiled window ends INVALID. */
const reloadMidWindow = process.argv.includes('--reload-mid-window');
/**
 * `--bots <n>`: bots per player in the measured match (`?bots=`), so a run can measure a fuller match (T-369's oracle:
 * four bots, two players of two). Absent, the match's default.
 */
const botsQuery = (() => {
  const index = process.argv.indexOf('--bots');
  const value = index > 0 ? Number(process.argv[index + 1]) : Number.NaN;

  return Number.isInteger(value) && value > 0 ? `&bots=${String(value)}` : '';
})();
/**
 * `--settings <level>` (T-466): every graphics setting at that level (`classic` to `ultra`) for the Modern milestone's
 * allocation profile. The page then opens with `?debug` (the settings handle, `window.botzin.graphics`, exists only there),
 * whose own bookkeeping allocates too: its sites are under `src/debug/` and read apart. The gate itself (no option) stays
 * the all-classic match without the debug handle.
 */
const settingsLevel = (() => {
  const index = process.argv.indexOf('--settings');
  const value = index > 0 ? process.argv[index + 1] : undefined;

  return value !== undefined && /^(classic|low|medium|high|ultra)$/u.test(value)
    ? value
    : undefined;
})();
/** Exit code of a run whose window was invalid (rule v2 part B). */
export const INVALID_EXIT_CODE = 3;

/** Invalid windows seen by this process, for `run.ts`'s summary and exit code. */
const invalidWindows: string[] = [];

/** The reasons of every invalid window so far. */
export const allocationInvalid = () => invalidWindows;

/**
 * Starts the sampler on the page; `window.__alloc` holds the heap rises and the drawn frames. `__allocFrameMark` is the
 * per-frame marker (part B): one 8 KB array per frame, a sampled allocation whose ordinal splits the samples into frames.
 */
const start = (shoot: boolean) => `(() => {
  const memory = performance.memory;
  if (memory === undefined) return false;
  const state = { frames: 0, last: memory.usedJSHeapSize, mark: undefined, rises: 0, samples: 0, shots: 0, stop: false };
  window.__alloc = state;
  const shotKinds = ${SHOT_EVENTS};
  let lastEvent = '';
  window.__allocShotTimer = setInterval(() => {
    const now = document.querySelector('[data-testid=hud-last-event]')?.textContent ?? '';
    if (now !== lastEvent && shotKinds.includes(now)) state.shots += 1;
    lastEvent = now;
  }, 25);
  if (${String(shoot)}) {
    const fire = () => {
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { bubbles: true, code: 'Digit1' }));
      window.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      setTimeout(() => window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })), ${String(FIRE_HOLD_MS)});
    };
    window.__allocFireTimer = setInterval(fire, ${String(FIRE_EVERY_MS)});
  }
  function __allocFrameMark() {
    if (state.stop) return;
    state.frames += 1;
    state.mark = new Array(2048);
    requestAnimationFrame(__allocFrameMark);
  }
  requestAnimationFrame(__allocFrameMark);
  window.__allocTimer = setInterval(() => {
    const now = performance.memory.usedJSHeapSize;
    if (now > state.last) state.rises += now - state.last;
    state.last = now;
    state.samples += 1;
  }, 100);
  return true;
})()`;

/** Stops the sampler and returns its totals, the page's `timeOrigin` and the HUD status. */
const STOP = `(() => {
  if (window.__alloc === undefined) {
    return { lost: true, status: document.querySelector('[data-testid=hud-status]')?.textContent ?? '', timeOrigin: performance.timeOrigin };
  }
  clearInterval(window.__allocTimer);
  window.__alloc.stop = true;
  clearInterval(window.__allocShotTimer);
  clearInterval(window.__allocFireTimer);
  return {
    frames: window.__alloc.frames,
    rises: window.__alloc.rises,
    samples: window.__alloc.samples,
    shots: window.__alloc.shots,
    status: document.querySelector('[data-testid=hud-status]')?.textContent ?? '',
    timeOrigin: performance.timeOrigin
  };
})()`;

/**
 * Counts drawn frames from READY on, for the settle (part E); stopped when the window opens. With `shoot` it also presses the
 * trigger and counts HUD shot events from READY (T-336), so the settle holds whole shot cycles.
 */
const settleStart = (shoot: boolean) => `(() => {
  const state = { frames: 0, shots: 0, stop: false };
  window.__allocSettle = state;
  const tick = () => { if (state.stop) return; state.frames += 1; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  if (${String(shoot)}) {
    const shotKinds = ${SHOT_EVENTS};
    let lastEvent = '';
    window.__allocSettleShotTimer = setInterval(() => {
      const now = document.querySelector('[data-testid=hud-last-event]')?.textContent ?? '';
      if (now !== lastEvent && shotKinds.includes(now)) state.shots += 1;
      lastEvent = now;
    }, 25);
    const fire = () => {
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { bubbles: true, code: 'Digit1' }));
      window.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      setTimeout(() => window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })), ${String(FIRE_HOLD_MS)});
    };
    fire();
    window.__allocSettleFireTimer = setInterval(fire, ${String(FIRE_EVERY_MS)});
  }
  return true;
})()`;

/** Stops the settle's counters and trigger timers (the window's own start again). */
const SETTLE_STOP = `(() => {
  window.__allocSettle.stop = true;
  clearInterval(window.__allocSettleShotTimer);
  clearInterval(window.__allocSettleFireTimer);
  return true;
})()`;

/** Waits until the page evaluates `expression` to something truthy. */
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
/** One CDP connection to the page of an agent-browser session. */
const connectCdp = async (browser: Browser) => {
  const endpoint = new URL((await browser.run(['get', 'cdp-url'])).trim());
  const targets = (await (
    await fetch(`http://${endpoint.host}/json/list`)
  ).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((item) => item.type === 'page');

  if (target === undefined) throw new Error('no CDP page');

  const socket = new WebSocket(target.webSocketDebuggerUrl);

  await new Promise<void>((resolve, reject) => {
    socket.addEventListener(
      'open',
      () => {
        resolve();
      },
      { once: true }
    );
    socket.addEventListener(
      'error',
      () => {
        reject(new Error('CDP connection failed'));
      },
      { once: true }
    );
  });

  let next = 0;
  /** Console lines the page printed since `Runtime.enable` (rule v2 part B). */
  const consoleLines: string[] = [];

  socket.addEventListener('message', (event: MessageEvent) => {
    const message = JSON.parse(String(event.data)) as {
      method?: string;
      params?: { args?: { description?: string; value?: unknown }[] };
    };

    if (message.method === 'Runtime.consoleAPICalled') {
      consoleLines.push(
        (message.params?.args ?? [])
          .map((arg) =>
            typeof arg.value === 'string'
              ? arg.value
              : (arg.description ?? String(arg.value))
          )
          .join(' ')
      );
    }
  });

  /** Sends one command and resolves with its result. */
  const send = <T>(method: string, params: object = {}) =>
    new Promise<T>((resolve, reject) => {
      next += 1;
      const id = next;
      const timer = setTimeout(() => {
        reject(new Error(`CDP ${method} timed out`));
      }, 120_000);
      /** Matches the response to this command. */
      const receive = (event: MessageEvent) => {
        const message = JSON.parse(String(event.data)) as {
          error?: unknown;
          id?: number;
          result?: T;
        };

        if (message.id !== id) return;

        clearTimeout(timer);
        socket.removeEventListener('message', receive);

        if (message.error === undefined) resolve(message.result as T);
        else reject(new Error(JSON.stringify(message.error)));
      };

      socket.addEventListener('message', receive);
      socket.send(JSON.stringify({ id, method, params }));
    });

  /** Closes the connection. */
  const close = () => {
    socket.close();
  };

  return { close, consoleLines, send };
};

/** What one window returned. */
type Window = {
  readonly frames: number;
  /** Why the window is not a measurement; empty when valid. */
  readonly invalid: readonly string[];
  readonly profile: SamplingProfile;
  readonly rises: number;
  readonly samples: number;
  /** Frames drawn, ms elapsed and shot events seen from READY to the window's start. */
  readonly settle: {
    readonly frames: number;
    readonly ms: number;
    readonly shots: number;
  };
  /** Shots the HUD showed over the window (`shotFired` or `explosion` events). */
  readonly shots: number;
  readonly windowMs: number;
};

/** The settle reached its timeout without the shot events it needs: INVALID (T-336 oracle item 2). */
class SettleShort extends Error {}

/** The page's document changed under the run: its harness state is gone (a reload), so the window is no measurement. */
class StateLost extends Error {}

/** A window that holds no measurement, only why (rule v2 part B). */
const spoiled = (reasons: readonly string[], windowMs: number): Window => ({
  frames: 0,
  invalid: reasons,
  profile: {
    head: {
      callFrame: {
        columnNumber: 0,
        functionName: '(root)',
        lineNumber: 0,
        url: ''
      },
      children: [],
      id: 1,
      selfSize: 0
    }
  },
  rises: 0,
  samples: 0,
  settle: { frames: 0, ms: 0, shots: 0 },
  shots: 0,
  windowMs
});

/** Opens `query`, settles (part E), and samples (`shoot`: the harness presses the trigger during the window so it holds a shot; real clock only) the heap profile and the heap rises over `windowMs`. */
const measure = async (
  browser: Browser,
  url: string,
  query: string,
  windowMs: number,
  shoot: boolean
) => {
  await browser.run(['open', `${url}?${query}`]);
  await waitFor(browser, READY, 'the match');
  if (settingsLevel !== undefined) {
    await waitFor(
      browser,
      'window.botzin?.graphics !== undefined',
      'the graphics settings'
    );
    await browser.evaluate(
      `window.botzin.graphics.applyToAll('${settingsLevel}')`
    );
  }

  const cdp = await connectCdp(browser);
  const readyOrigin =
    (await browser.evaluate<number>('performance.timeOrigin')) ?? 0;

  try {
    // Console lines from here on: a Vite update during the settle or the window makes the run INVALID.
    await cdp.send('Runtime.enable');

    const readyAt = Date.now();

    await browser.evaluate<boolean>(settleStart(shoot));

    const neededShots = shoot ? SETTLE_SHOTS : 0;
    let settleFrames = 0;
    let settleShots = 0;

    while (
      Date.now() - readyAt < SETTLE_MS ||
      settleFrames < SETTLE_FRAMES ||
      settleShots < neededShots
    ) {
      await Bun.sleep(POLL_MS);

      const counters = await browser.evaluate<null | {
        frames: number;
        shots: number;
      }>(
        'window.__allocSettle === undefined ? null : { frames: window.__allocSettle.frames, shots: window.__allocSettle.shots }'
      );

      if (counters === undefined || counters === null) {
        throw new StateLost('the settle counter is gone');
      }

      settleFrames = counters.frames;
      settleShots = counters.shots;

      if (Date.now() - readyAt > SETTLE_TIMEOUT_MS) {
        if (settleFrames >= SETTLE_FRAMES && settleShots < neededShots) {
          throw new SettleShort(
            `the settle saw ${String(settleShots)} of ${String(neededShots)} shot events in ${String(SETTLE_TIMEOUT_MS / 1000)} s (${String(settleFrames)} frames)`
          );
        }

        throw new Error(`the settle drew ${String(settleFrames)} frames only`);
      }
    }

    await browser.evaluate<boolean>(SETTLE_STOP);

    const settle = {
      frames: settleFrames,
      ms: Date.now() - readyAt,
      shots: settleShots
    };
    const startOrigin =
      (await browser.evaluate<number>('performance.timeOrigin')) ?? 0;

    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.startSampling', {
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
      samplingInterval: SAMPLING_INTERVAL_BYTES
    });

    if (!(await browser.evaluate<boolean>(start(shoot)))) {
      throw new Error('performance.memory is unavailable');
    }

    if (reloadMidWindow) {
      // The harness's own switch for the INVALID proof: reload the page halfway through the window.
      await Bun.sleep(windowMs / 2);
      await browser
        .evaluate<boolean>('setTimeout(() => location.reload(), 0), true')
        .catch(() => undefined);
      await Bun.sleep(windowMs / 2);
    } else {
      await Bun.sleep(windowMs);
    }

    const totals = await browser.evaluate<{
      frames: number;
      lost?: boolean;
      rises: number;
      samples: number;
      shots: number;
      status: string;
      timeOrigin: number;
    }>(STOP);

    if (totals === undefined || totals.lost === true) {
      throw new StateLost(
        'the harness state is gone from the page (it is a new document)'
      );
    }

    const { profile } = await cdp.send<{ profile: SamplingProfile }>(
      'HeapProfiler.stopSampling'
    );

    const invalid = invalidReasons({
      startOrigin,
      status: totals.status,
      stopOrigin: totals.timeOrigin,
      updates: cdp.consoleLines
    });

    return {
      frames: totals.frames,
      invalid,
      profile,
      rises: totals.rises,
      samples: totals.samples,
      settle,
      shots: totals.shots,
      windowMs
    } satisfies Window;
  } catch (error) {
    // After a reload the page has no harness state and its evaluations fail: that is INVALID, never a failed check.
    const origin = await browser
      .evaluate<number>('performance.timeOrigin')
      .catch(() => undefined);
    const status = await browser
      .evaluate<string>(
        "document.querySelector('[data-testid=hud-status]')?.textContent ?? ''"
      )
      .catch(() => '');

    if (
      error instanceof StateLost ||
      error instanceof SettleShort ||
      origin !== readyOrigin
    ) {
      return spoiled(
        [
          ...invalidReasons({
            startOrigin: readyOrigin,
            status: status ?? '',
            stopOrigin: origin ?? -1,
            updates: cdp.consoleLines
          }),
          error instanceof Error ? error.message : String(error)
        ],
        windowMs
      );
    }

    throw error;
  } finally {
    cdp.close();
  }
};

/** Bytes per drawn frame as KB, one decimal. */
const kbPerFrame = (bytes: number, frames: number) =>
  Number((bytes / 1e3 / Math.max(1, frames)).toFixed(1));

/** Bytes per drawn frame, one decimal (rule v2 part A). */
const bytesPerFrame = (bytes: number, frames: number) =>
  (bytes / Math.max(1, frames)).toFixed(1);

/** `516x676 520x3`: the sample sizes and their counts, most frequent first. */
const sizesOf = (site: Site) =>
  Object.entries(site.sizes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([size, count]) => `${size}x${String(count)}`)
    .join(' ');

/**
 * A site's printed line (rule v2 part A): verdict, class, module, frame, B/frame, samples, distinct frames and their span,
 * sizes, the 10-bin timeline and the origin.
 */
const siteLine = (site: Site, window: Window) => {
  const note = noteOf(site);
  const verdict = verdictOf(site);

  return [
    `${verdict.fail ? 'FAIL' : 'ok'} ${classOf(site)}${note === '' ? '' : `/${note}`} ${verdict.why}`,
    `${site.module} | ${site.frame} => ${site.callee} (leaf ${site.leaf})`,
    `${bytesPerFrame(site.bytes, window.frames)} B/frame`,
    `${String(site.samples)} samples in ${String(site.frames)} frames, frames ${String(site.firstFrame)}..${String(site.lastFrame)}`,
    `sizes ${sizesOf(site)}`,
    `bins ${site.bins.join(' ')}`,
    site.origin
  ].join(' | ');
};

/** Writes the raw profile and the site list of one window; returns the file written. */
const record = (label: string, window: Window, sites: readonly Site[]) => {
  const dir = process.env.BOTZIN_ALLOCATION_DIR ?? join('work', 'allocation');

  mkdirSync(dir, { recursive: true });

  const base = join(
    dir,
    `${label}-${new Date().toISOString().replaceAll(':', '-')}`
  );

  writeFileSync(`${base}.heapprofile`, JSON.stringify(window.profile));
  writeFileSync(
    `${base}.sites.json`,
    JSON.stringify(
      {
        frames: window.frames,
        invalid: window.invalid,
        markerFrames: frameMarks(window.profile).ordinals.length,
        settle: window.settle,
        sites: sites.map((site) => ({
          ...site,
          bytesPerFrame: Number(bytesPerFrame(site.bytes, window.frames)),
          class: classOf(site),
          note: noteOf(site),
          verdict: verdictOf(site)
        })),
        totalBytes: totalBytes(window.profile),
        windowMs: window.windowMs
      },
      null,
      2
    )
  );

  return base;
};

/** Runs the two windows. `plant` opens the pages with `?leak=alloc` and checks the positive control instead of the gate. */
export const allocationChecks = async (
  browser: Browser,
  url: string,
  plant = process.argv.includes('--plant')
) => {
  const checks: AllocationCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '960', '540']);

  for (const [label, query] of [
    ['real-clock', 'match'],
    ['manual-clock', 'match&clock=manual']
  ] as const) {
    const full = `${plant ? `${query}&leak=alloc` : query}${botsQuery}${settingsLevel === undefined ? '' : '&debug'}`;
    let windowMs = WINDOW_MS;
    let window = await measure(
      browser,
      url,
      full,
      windowMs,
      label === 'real-clock'
    );
    let sites = portSites(window.profile);

    // Part E: the real-clock window must hold a shot (counted from the HUD, not from allocation sites); lengthen it when
    // it does not, and call it INVALID when it still holds none.
    for (
      let tries = 1;
      label === 'real-clock' &&
      window.invalid.length === 0 &&
      window.shots === 0 &&
      tries < WINDOW_TRIES;
      tries += 1
    ) {
      windowMs += WINDOW_STEP_MS;
      window = await measure(browser, url, full, windowMs, true);
      sites = portSites(window.profile);
    }

    const base = record(label, window, sites);
    const invalid =
      label === 'real-clock' && window.shots === 0
        ? [
            ...window.invalid,
            `no shot in the ${String(window.windowMs / 1000)} s window (the HUD saw no shotFired or explosion event)`
          ]
        : window.invalid;

    if (invalid.length > 0) {
      invalidWindows.push(`${label}: ${invalid.join('; ')}`);
      console.error(invalidLine(label, invalid, base));

      break;
    }

    const rises = Math.max(
      0,
      window.rises - window.frames * MARK_BYTES_ESTIMATE
    );
    const rate = rises / 1e6 / (window.windowMs / 1000);
    const marks = frameMarks(window.profile).ordinals.length;

    // Report-only (owner rule, 2026-11-11): printed, never failing.
    console.error(
      `ALLOCATION [${label}] report-only: ${rate.toFixed(2)} MB/s, ${String(kbPerFrame(rises, window.frames))} KB/frame (heap counter, frame marker subtracted), ${String(window.frames)} frames (${String(marks)} marked) in ${String(window.windowMs / 1000)} s after a settle of ${String(window.settle.ms)} ms, ${String(window.settle.frames)} frames and ${String(window.settle.shots)} shot events; profile ${base}`
    );

    const failing = sites.filter((site) => verdictOf(site).fail);

    for (const site of sites) {
      console.error(`ALLOCATION [${label}] ${siteLine(site, window)}`);
    }

    const shape = {
      frames: window.frames,
      kbPerFrame: kbPerFrame(rises, window.frames),
      markedFrames: marks,
      mbPerSecond: Number(rate.toFixed(2)),
      profile: base,
      samples: window.samples,
      settle: window.settle,
      windowMs: window.windowMs
    };

    if (plant) {
      const planted = sites.find((site) =>
        site.frame.includes('planted-leak.ts')
      );

      add(
        `allocation: the planted 16 B per-frame allocation FAILs as RECURRING on the ${label}`,
        planted !== undefined &&
          classOf(planted) === 'RECURRING' &&
          verdictOf(planted).fail,
        JSON.stringify({
          ...shape,
          planted:
            planted === undefined ? 'not sampled' : siteLine(planted, window)
        })
      );
      continue;
    }

    if (label === 'real-clock') {
      add(
        'allocation: the real-clock window holds a shot (HUD shotFired or explosion events)',
        window.shots > 0,
        JSON.stringify({ shots: window.shots, windowMs: window.windowMs })
      );
    }

    add(
      `allocation: a ${label} match has no unaccepted allocation site with a port-code frame`,
      window.samples > 50 && window.frames > 20 && failing.length === 0,
      JSON.stringify({
        ...shape,
        classes: {
          oneOff: sites.filter((site) => classOf(site) === 'ONE-OFF').length,
          recurring: sites.filter((site) => classOf(site) === 'RECURRING')
            .length,
          single: sites.filter((site) => classOf(site) === 'SINGLE').length
        },
        unaccepted: failing.length,
        unacceptedSites: failing
          .slice(0, 6)
          .map((site) => siteLine(site, window))
      })
    );
  }

  return reportedChecks(checks, invalidWindows.length > 0);
};
