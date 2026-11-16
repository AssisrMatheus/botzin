// T-214 oracle item 2 (after T-158): the steady state of a dev match allocates nothing per frame or per tick in the
// port's own code. Dev server only (`?match` is dev only, INV-ORIGINALS-002).
//
// THE GATE is per site (owner rule, 2026-11-11: "It's ok for allocation to grow as the app grows, it just cannot
// allocate per frame"): a V8 sampling heap profile (CDP `HeapProfiler.startSampling`, samplingInterval 512 B, freed
// objects included) is taken over a 10 s window after a 6 s settle, once on the real clock (ticks and frames) and once
// on the manual clock (frames only). Every allocation site whose stack holds a port-code frame (`allocation-profile.ts`)
// must be in `allocation-sites.ts` (`ACCEPTED_SITES`, mirrored in the T-214 task file) with a cited reason; any other
// fails, and the check names it. Raw profiles are written to `BOTZIN_ALLOCATION_DIR` (default `work/allocation`).
//
// REPORT-ONLY, never failing (owner rule above): the page's heap counter (`performance.memory.usedJSHeapSize`),
// sampled every 100 ms, summed as MB per second (real clock) and KB per drawn frame (manual clock). They replace
// T-158's `RATE_BOUND_MB_PER_S` (2.2) and `FRAME_BOUND_KB` (128) as gates; a fixed ceiling on growth is not the rule.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser } from './browser.ts';

import {
  acceptedFor,
  portSites,
  type SamplingProfile,
  type Site,
  totalBytes,
  unacceptedSites
} from './allocation-profile.ts';

/** One check's verdict. */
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
/** Seconds the match runs before the window opens: the loads, the warm-up and the first turn's start are over. */
const SETTLE_MS = 6000;
/** The measured window. */
const WINDOW_MS = 10_000;
/** The sampling heap profiler's interval (T-214 oracle item 1). */
const SAMPLING_INTERVAL_BYTES = 512;

/** Starts the sampler on the page; `window.__alloc` holds the heap rises and the drawn frames. */
const START = `(() => {
  const memory = performance.memory;
  if (memory === undefined) return false;
  const state = { frames: 0, last: memory.usedJSHeapSize, rises: 0, samples: 0 };
  window.__alloc = state;
  const count = () => { state.frames += 1; requestAnimationFrame(count); };
  requestAnimationFrame(count);
  window.__allocTimer = setInterval(() => {
    const now = performance.memory.usedJSHeapSize;
    if (now > state.last) state.rises += now - state.last;
    state.last = now;
    state.samples += 1;
  }, 100);
  return true;
})()`;

/** Stops the sampler and returns its totals. */
const STOP = `(() => { clearInterval(window.__allocTimer); return window.__alloc; })()`;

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

  return { close, send };
};

/** What one window returned. */
type Window = {
  readonly frames: number;
  readonly profile: SamplingProfile;
  readonly rises: number;
  readonly samples: number;
};

/** Opens `query`, lets it settle, and samples the heap profile and the heap rises over the window. */
const measure = async (browser: Browser, url: string, query: string) => {
  await browser.run(['open', `${url}?${query}`]);
  await waitFor(browser, READY, 'the match');
  await Bun.sleep(SETTLE_MS);

  const cdp = await connectCdp(browser);

  try {
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.startSampling', {
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
      samplingInterval: SAMPLING_INTERVAL_BYTES
    });

    if (!(await browser.evaluate<boolean>(START))) {
      throw new Error('performance.memory is unavailable');
    }

    await Bun.sleep(WINDOW_MS);

    const totals = await browser.evaluate<{
      frames: number;
      rises: number;
      samples: number;
    }>(STOP);
    const { profile } = await cdp.send<{ profile: SamplingProfile }>(
      'HeapProfiler.stopSampling'
    );

    if (totals === undefined) {
      throw new Error('the heap sampler returned nothing');
    }

    return { ...totals, profile } satisfies Window;
  } finally {
    cdp.close();
  }
};

/** Bytes per drawn frame as KB, one decimal. */
const kbPerFrame = (bytes: number, frames: number) =>
  Number((bytes / 1e3 / Math.max(1, frames)).toFixed(1));

/** A site's printed line: frame, leaf, KB per frame and who allocated. */
const siteLine = (site: Site, frames: number) =>
  `${site.module} | ${site.frame} => ${site.callee} (leaf ${site.leaf}) | ${String(kbPerFrame(site.bytes, frames))} KB/frame | ${site.origin}`;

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
        sites: sites.map((site) => ({
          ...site,
          kbPerFrame: kbPerFrame(site.bytes, window.frames)
        })),
        totalBytes: totalBytes(window.profile),
        windowMs: WINDOW_MS
      },
      null,
      2
    )
  );

  return base;
};

/** Runs the two windows. */
export const allocationChecks = async (browser: Browser, url: string) => {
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
    const window = await measure(browser, url, query);
    const sites = portSites(window.profile);
    const failing = unacceptedSites(sites);
    const base = record(label, window, sites);
    const rate = window.rises / 1e6 / (WINDOW_MS / 1000);

    // Report-only (owner rule, 2026-11-11): printed, never failing.
    console.error(
      `ALLOCATION [${label}] report-only: ${rate.toFixed(2)} MB/s, ${String(kbPerFrame(window.rises, window.frames))} KB/frame (heap counter), ${String(window.frames)} frames in ${String(WINDOW_MS / 1000)} s; profile ${base}`
    );

    for (const site of failing) {
      console.error(
        `ALLOCATION [${label}] UNACCEPTED ${siteLine(site, window.frames)}`
      );
    }

    for (const site of sites) {
      const entry = acceptedFor(site);

      if (entry !== undefined) {
        console.error(
          `ALLOCATION [${label}] accepted ${siteLine(site, window.frames)}: ${entry.reason}`
        );
      }
    }

    add(
      `allocation: a ${label} match has no unaccepted allocation site with a port-code frame`,
      window.samples > 50 && window.frames > 20 && failing.length === 0,
      JSON.stringify({
        frames: window.frames,
        kbPerFrame: kbPerFrame(window.rises, window.frames),
        mbPerSecond: Number(rate.toFixed(2)),
        profile: base,
        samples: window.samples,
        unaccepted: failing.length,
        unacceptedSites: failing
          .slice(0, 6)
          .map((site) => siteLine(site, window.frames))
      })
    );
  }

  return checks;
};
