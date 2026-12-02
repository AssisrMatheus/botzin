// spec: docs/specs/game/shell.md#solid
// ADR 0041: the built game pages carry the shell as a server-rendered Solid island, in each page's language. Reads the
// static build (`pnpm --filter @botzin/game build` first, or `test:ssr`, which builds) and fails when `/en/game/` or
// `/br/game/` has no `<astro-island ssr>` holding the shell's markup: a page-script mount (ADR 0034) renders an empty `#game` and
// fails here, though its hydrated DOM would pass every browser check.
//
// Usage: bun run e2e/ssr-island.ts [--dist <dir>]   (default: this app's `dist/`)
// Output: `# ssr-island: built pages`, one `ok`/`FAIL` line per check, then `PASS ssr-island` or `FAIL ssr-island`.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { m } from '../__generated__/paraglide/messages.js';
import { GAME_SEGMENT, LOCALE_ROUTES } from '../src/pages/_locale.ts';

/** One check of one page: its name and whether it held. */
type Check = { readonly name: string; readonly ok: boolean };

/** The app's folder, from this file's (`e2e/`). */
const APP = join(import.meta.dir, '..');

/**
 * The `--dist` argument, or this app's build output.
 * @param argv the command line
 * @returns the build directory
 */
const distDirectory = (argv: readonly string[]): string => {
  const index = argv.indexOf('--dist');
  const value = index === -1 ? undefined : argv[index + 1];

  return value ?? join(APP, 'dist');
};

/**
 * Escapes text as Solid's server renderer writes it into an attribute or a text node.
 * @param text the message
 * @returns the escaped text
 */
const escaped = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');

/**
 * The checks of one built page.
 * @param html the page's HTML
 * @param locale the page's locale tag
 * @returns the checks, in a fixed order
 */
const pageChecks = (
  html: string,
  locale: (typeof LOCALE_ROUTES)[number]['locale']
): Check[] => {
  const islandStart = html.indexOf('<astro-island');
  const islandEnd = html.indexOf('</astro-island>');
  const island =
    islandStart === -1 || islandEnd < islandStart
      ? ''
      : html.slice(islandStart, islandEnd);
  const openTag = island.slice(0, island.indexOf('>') + 1);
  const gameStart = html.indexOf('<div id="game">');
  const canvasLabel = escaped(m.port_aria_game_view({}, { locale }));
  const booting = escaped(m.port_status_booting({}, { locale }));

  return [
    {
      name: `<html lang="${locale}">`,
      ok: html.includes(`<html lang="${locale}"`)
    },
    {
      name: 'one <astro-island>',
      ok: html.split('<astro-island').length === 2
    },
    {
      name: 'the island is server-rendered (ssr)',
      ok: / ssr[ >]/u.test(openTag)
    },
    {
      name: 'the island hydrates on load',
      ok: openTag.includes('client="load"')
    },
    {
      name: 'the island waits for the before-hydration locale script',
      ok: openTag.includes('before-hydration-url=')
    },
    {
      name: 'div#game holds the island',
      ok: gameStart !== -1 && gameStart < islandStart
    },
    {
      name: 'the parked party lobby is absent from the localized landing page',
      ok: !island.includes('lobby-stage')
    },
    {
      name: 'main.stage inside the island',
      ok: /<main\b[^>]*class="stage"/u.test(island)
    },
    {
      name: `canvas labelled "${canvasLabel}"`,
      ok: island.includes(`<canvas aria-label="${canvasLabel}"`)
    },
    {
      name: `status overlay "${booting}"`,
      ok: island.includes(`<p>${booting}</p>`)
    },
    {
      name: 'Classic HUD with the wind unit leaf (KM/H)',
      ok:
        island.includes('data-testid="hud-classic"') &&
        island.includes('>KM/H<')
    },
    {
      name: "match HUD's layer",
      ok:
        island.includes('data-testid="hud-match-layer"') &&
        island.includes('class="match-hud-layer"')
    },
    // A page outside the base locale must not fall back to English: its canvas label differs from `en`'s.
    {
      name: `the page's own language${locale === 'en' ? '' : ' (not the English fallback)'}`,
      ok:
        locale === 'en' ||
        canvasLabel !== escaped(m.port_aria_game_view({}, { locale: 'en' }))
    }
  ];
};

const dist = distDirectory(process.argv.slice(2));
let failed = 0;

console.log('# ssr-island: built pages');
console.log(`dist: ${dist}`);

for (const { locale, segment } of LOCALE_ROUTES) {
  const file = join(dist, segment, GAME_SEGMENT, 'index.html');

  console.log(`\n## /${segment}/${GAME_SEGMENT}/ (${locale})`);

  if (!existsSync(file)) {
    console.log(`FAIL ${file} is missing: build the app first`);
    failed += 1;
    continue;
  }

  for (const check of pageChecks(readFileSync(file, 'utf8'), locale)) {
    console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name}`);
    failed += check.ok ? 0 : 1;
  }
}

console.log(
  failed === 0
    ? '\nPASS ssr-island'
    : `\nFAIL ssr-island: ${String(failed)} checks failed`
);
process.exitCode = failed === 0 ? 0 : 1;
