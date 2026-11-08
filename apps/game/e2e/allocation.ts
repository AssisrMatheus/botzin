// T-158 oracle item 3, browser part: a match's steady state allocates no more than a set bound. Dev server only
// (`?match` is dev only, INV-ORIGINALS-002). The page's own heap counter (`performance.memory.usedJSHeapSize`) is sampled
// every 100 ms; the allocation is the sum of its rises (a drop is a collection, which does not undo what was allocated).
//
//   1. a real-clock match, 10 s after the first seconds: the heap rises by at most RATE_BOUND_MB_PER_S. Before T-158 the
//      same run rose by 4.7 to 5.0 MB/s here (the HUD rebuilt its React tree every tick; the nameplate redrew a canvas),
//      and 1.4 to 1.7 MB/s after.
//   2. a manual-clock match (no tick runs, only drawn frames), 10 s: the heap rises by at most FRAME_BOUND_KB per drawn
//      frame (measured 89 to 103 KB, mostly three.js's own per-object work). It isolates the per-frame work (placing, effects, nameplates, the renderer's own bookkeeping) from the
//      per-tick work, so the bound holds whatever the machine's frame rate.
//
// The test browser renders on SwiftShader at about 10 frames a second, so the first run is dominated by the per-tick
// work and the second is the only reading of the per-frame work; the real-GPU re-measure is the orchestrator's.
import type { Browser } from './browser.ts';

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
/**
 * The most heap a real-clock match may allocate, in MB per second (measured 1.4 to 1.7 after T-158, 4.7 before; T-158
 * attempt 3, orchestrator-approved 2026-11-08: tightened from 3 to 2.2 after its cuts, dev reading 1.70).
 */
export const RATE_BOUND_MB_PER_S = 2.2;
/**
 * The most heap a drawn frame may allocate with no tick running, in KB. Measured 89 to 103 KB here, about 85% of it three.js's
 * own per-object bookkeeping (`pipeline.render`: uniform and binding updates, cache keys); the bound stops any new per-frame
 * allocation of ours, and cutting the renderer's share needs fewer or batched objects (T-158 notes).
 */
export const FRAME_BOUND_KB = 128;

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

/** Opens `query`, lets it settle, and measures the heap rises over the window. */
const measure = async (browser: Browser, url: string, query: string) => {
  await browser.run(['open', `${url}?${query}`]);
  await waitFor(browser, READY, 'the match');
  await Bun.sleep(SETTLE_MS);

  if (!(await browser.evaluate<boolean>(START))) {
    throw new Error('performance.memory is unavailable');
  }

  await Bun.sleep(WINDOW_MS);

  const totals = await browser.evaluate<{
    frames: number;
    rises: number;
    samples: number;
  }>(STOP);

  if (totals === undefined) {
    throw new Error('the heap sampler returned nothing');
  }

  return totals;
};

/** Runs the two windows. */
export const allocationChecks = async (browser: Browser, url: string) => {
  const checks: AllocationCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '960', '540']);

  const real = await measure(browser, url, 'match');
  const rate = real.rises / 1e6 / (WINDOW_MS / 1000);

  add(
    `allocation: a real-clock match allocates at most ${String(RATE_BOUND_MB_PER_S)} MB/s in steady state`,
    real.samples > 50 && rate <= RATE_BOUND_MB_PER_S,
    JSON.stringify({
      frames: real.frames,
      mbPerSecond: Number(rate.toFixed(2)),
      samples: real.samples
    })
  );

  const manual = await measure(browser, url, 'match&clock=manual');
  const perFrameKb = manual.rises / 1e3 / Math.max(1, manual.frames);

  add(
    `allocation: a drawn frame with no tick allocates at most ${String(FRAME_BOUND_KB)} KB`,
    manual.samples > 50 && manual.frames > 20 && perFrameKb <= FRAME_BOUND_KB,
    JSON.stringify({
      frames: manual.frames,
      kbPerFrame: Number(perFrameKb.toFixed(1)),
      samples: manual.samples
    })
  );

  return checks;
};
