// spec: docs/specs/game/shell.md#solid
// ADR 0041: the built game pages carry the shell as a server-rendered Solid island, in each page's language. Reads the
// static build (`pnpm --filter @botzin/game build` first, or `test:ssr`, which builds) and fails when `/en/` or `/br/`
// has no `<astro-island ssr>` holding the localized lobby. The `?match` entry is selected in the browser at
// hydration and exercised by the direct-match browser oracle in `e2e/match.ts`.
//
// Usage: bun run e2e/ssr-island.ts [--dist <dir>]   (default: this app's `dist/`)
// Output: `# ssr-island: built pages`, one `ok`/`FAIL` line per check, then `PASS ssr-island` or `FAIL ssr-island`.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { m } from '../__generated__/paraglide/messages.js';
import { LOCALE_ROUTES } from '../src/pages/_locale.ts';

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
  const gameStart = html.search(/<div\b[^>]*\bid="game"(?:\s|>)/u);
  const lobbyLabel = escaped(m.port_lobby_aria_overlay({}, { locale }));
  const settings = escaped(m.port_lobby_settings({}, { locale }));
  const customize = escaped(m.port_lobby_customize({}, { locale }));
  const findMatch = escaped(m.port_lobby_find_match({}, { locale }));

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
      name: 'main.lobby-stage inside the island',
      ok: /<main\b[^>]*class="lobby-stage"/u.test(island)
    },
    {
      name: 'lobby background canvas hidden from assistive technology',
      ok: /<canvas\b[^>]*\baria-hidden="true"/u.test(island)
    },
    {
      name: `lobby overlay labelled "${lobbyLabel}"`,
      ok: island.includes(`aria-label="${lobbyLabel}"`)
    },
    ...[settings, customize, findMatch].map((label) => ({
      name: `server-rendered lobby action "${label}"`,
      ok: island.includes(`>${label}<`)
    })),
    {
      name: 'the landing page leaves match HUD creation to the match entry',
      ok:
        !island.includes('data-testid="hud-classic"') &&
        !island.includes('data-testid="hud-match-layer"')
    },
    // The overlay label can be shared across locales, so use a translated action to distinguish them.
    {
      name: `the page's own language${locale === 'en' ? '' : ' (not the English fallback)'}`,
      ok:
        locale === 'en' ||
        findMatch !== escaped(m.port_lobby_find_match({}, { locale: 'en' }))
    }
  ];
};

const dist = distDirectory(process.argv.slice(2));
let failed = 0;

console.log('# ssr-island: built pages');
console.log(`dist: ${dist}`);

for (const { locale, segment } of LOCALE_ROUTES) {
  const file = join(dist, segment, 'index.html');

  console.log(`\n## /${segment}/ (${locale})`);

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
