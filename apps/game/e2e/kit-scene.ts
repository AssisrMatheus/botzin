// T-368 oracle, kit part: a scene built from the render kit alone, with the Classic preset, reads back the same frame as
// the match for the same camera and content (render-kit.md, "Same preset, same pixels"). The `?debug` seam
// `match.kitFrames(seconds)` draws the latest snapshot at a fixed water clock with only the map world shown (sky,
// water, terrain, statics, interiors, lights; bots, items, effects, scene objects, foliage and precipitation hidden),
// builds the kit scene (`src/debug/kit-frame.ts`) at the same camera, and compares the two read-backs in the page.
//
//   1. the comparison ran: both frames read back, the same size, and the match frame is not blank
//   2. at least 95% of the pixels agree within the cell rule's bound of 13 per channel (`architecture/validation.md`)
import type { Browser } from './browser.ts';

/** One check's verdict. */
export type KitCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

/** What `match.kitFrames` returns. */
type KitFrames =
  | {
      equal: number;
      height: number;
      hidden: number;
      largest: number;
      pixels: number;
      varied: number;
      width: number;
      within: number;
    }
  | { error: string };

/** The page's boot, and its first frame, in milliseconds. */
const BOOT_TIMEOUT_MS = 240_000;
/** Between two polls of a page expression, in milliseconds. */
const POLL_MS = 250;
/** The water clock both frames are drawn at, in seconds (as `readback.ts`). */
const WATER_SECONDS = 17;
/** The agreement a look comparison passes at (owner, 2026-11-07; `architecture/validation.md`). */
const AGREEMENT = 0.95;
/** The largest channel difference a pixel may have and still agree (the cell rule's bound). */
const BOUND = 13;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";

/** Polls a page expression until it is truthy. */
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

/** Runs the kit scene checks on world_1 at the match's opening camera. */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export const kitChecks = async (
  browser: Browser,
  url: string
): Promise<KitCheck[]> => {
  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run(['open', `${url}?match&debug&clock=manual`]);
  await waitFor(browser, READY, 'the match to be ready');
  await waitFor(
    browser,
    'window.botzin.match.performance().frameNumber > 1',
    'a first frame'
  );
  await browser.evaluate<number>(
    `(() => { window.__kit = null; window.botzin.match.kitFrames(${String(WATER_SECONDS)}, ${String(BOUND)}).then((r) => { window.__kit = r; }, (e) => { window.__kit = { error: String(e) }; }); return 1; })()`
  );
  await waitFor(browser, 'window.__kit !== null', 'the kit frames');

  const result = await browser.evaluate<KitFrames>('window.__kit');

  if (result === undefined || 'error' in result) {
    return [
      {
        detail: result?.error ?? 'kitFrames returned nothing',
        name: 'kit: a scene built from the kit reads back a frame',
        ok: false
      }
    ];
  }

  const agreement = result.within / result.pixels;

  return [
    {
      detail: `${String(result.width)}x${String(result.height)}, ${String(result.varied)} match pixels unlike the first, ${String(result.hidden)} scene children hidden`,
      name: 'kit: a scene built from the kit reads back a frame the size of the match, which is not blank',
      ok: result.pixels > 0 && result.varied > result.pixels / 10
    },
    {
      detail: `${(agreement * 100).toFixed(3)}% within ${String(BOUND)}, ${String(result.equal)} of ${String(result.pixels)} equal, largest difference ${String(result.largest)}`,
      name: 'kit: the kit scene with the Classic preset draws the match frame (95% within the cell bound)',
      ok: agreement >= AGREEMENT
    }
  ];
};
