// spec: docs/specs/ui/storybook.md#original-glyphs
// ADR 0043
// The glyph check (T-427): the `Score`, `RoundTimer` and `GlyphText` stories draw the original's glyphs by default, in
// the built Storybook (served here on loopback) or in a running one (`--url`, `storybook dev` or a LAN address), read
// from the app's `public/assets/` through the assets base. agent-browser on the real GPU, muted (`browser.ts`).
//
// Prints one line per story, then a `PASS` or `FAIL` summary line; exits 0 on PASS, 1 on FAIL, 2 on a usage or I/O
// error, 124 on timeout.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createSnapshotBrowser } from './browser.ts';
import {
  GLYPH_EXPRESSION,
  GLYPH_STORIES,
  GLYPH_USAGE,
  glyphVerdict,
  ICON_EXPRESSION,
  ICON_STORIES,
  parseGlyphArgs
} from './glyphs.ts';
import { FRAME_SELECTOR, storyUrl } from './plan.ts';
import { serveStatic } from './serve.ts';

/** The built Storybook. */
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/** True once the story rendered (its frame is in the page) or Storybook shows its error display. */
const READY = `(document.body.classList.contains('sb-show-main') && document.querySelector('${FRAME_SELECTOR}') !== null) || document.body.classList.contains('sb-show-errordisplay')`;

/**
 * Entry point: checks every glyph story, always stopping the browser and the server.
 * @returns the exit code
 */
const main = async (): Promise<number> => {
  const command = parseGlyphArgs(process.argv.slice(2));
  if ('error' in command) {
    console.error(`${command.error}\n\n${GLYPH_USAGE}`);
    return 2;
  }
  if (command.url === undefined && !existsSync(`${DIST}index.json`)) {
    console.error(
      'no built Storybook: run `pnpm --filter @botzin/storybook build` first'
    );
    return 2;
  }
  const server = command.url === undefined ? serveStatic(DIST) : undefined;
  const origin = command.url ?? server?.origin ?? '';
  const browser = createSnapshotBrowser(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Stops the browser and the server. */
  const cleanup = async (): Promise<void> => {
    clearTimeout(timer);
    await browser.close();
    server?.stop();
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void cleanup().then(() => process.exit(130));
    });
  }
  const timedOut = new Promise<number>((done) => {
    timer = setTimeout(() => {
      console.log(
        `FAIL storybook glyphs: TIMED OUT after ${String(command.timeout)} s`
      );
      done(124);
    }, command.timeout * 1000);
  });
  /** Opens each story and judges it. */
  const check = async (): Promise<number> => {
    console.log(`STORYBOOK ${origin}`);
    const failed: string[] = [];
    const runs = [
      ...GLYPH_STORIES.map((id) => [id, GLYPH_EXPRESSION, 'glyphs'] as const),
      ...ICON_STORIES.map((id) => [id, ICON_EXPRESSION, 'icons'] as const)
    ];
    for (const [id, expression, what] of runs) {
      await browser.open(storyUrl(origin, id), READY);
      const verdict = glyphVerdict(
        id,
        (await browser.failed())
          ? 'the story threw'
          : await browser.evaluate(expression),
        what
      );
      console.log(verdict.line);
      if (!verdict.pass) failed.push(`${id} (${what})`);
    }
    console.log(
      failed.length === 0
        ? `PASS storybook glyphs: ${String(runs.length)}/${String(runs.length)} checks, the original's glyphs and icons by default (${origin})`
        : `FAIL storybook glyphs: ${String(failed.length)}/${String(runs.length)} checks draw no original glyphs or icons (${origin}): ${failed.join(' ')}`
    );
    return failed.length === 0 ? 0 : 1;
  };
  try {
    return await Promise.race([check(), timedOut]);
  } catch (error) {
    console.log(`FAIL storybook glyphs: ${String(error)}`);
    return 2;
  } finally {
    await cleanup();
  }
};

process.exit(await main());
