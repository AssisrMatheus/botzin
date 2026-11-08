// T-162: waits for drawn frames instead of a fixed time. A fixed sleep is too short on a loaded software GPU (a frame
// can take half a second) and too long on a fast one; the frame counter is what the sleeps stood for.
import type { Browser } from './browser.ts';

const POLL_MS = 50;
const TIMEOUT_MS = 60_000;

/** Waits until the page has drawn `count` more frames (`match.performance().frameNumber`), or throws after a minute. */
export const waitFrames = async (browser: Browser, count: number) => {
  const start = await browser.evaluate<number>(
    'window.botzin.match.performance().frameNumber'
  );
  const target = (start ?? 0) + count;
  const deadline = Date.now() + TIMEOUT_MS;

  while (Date.now() < deadline) {
    const now = await browser.evaluate<number>(
      'window.botzin.match.performance().frameNumber'
    );

    if ((now ?? 0) >= target) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${String(count)} drawn frames`);
};
