// The redirect of `/[lang]/` (`[locale]/index.astro`), run in the browser because the build is static files with no
// server of ours (INV-PLATFORM-004): the visitor goes to the game of the locale the page names, with the query and the
// fragment kept. `replace`, so the back button never returns to the redirect page.

import { SITE_ROOT } from '../pwa/browser.ts';
import {
  LOCALE_SEGMENTS,
  localeOfTag,
  localeRedirectUrl,
  pageStorage,
  readStoredLocale
} from './_locale.ts';

// spec: docs/specs/game/i18n.md#the-redirect-rule
// The page's own `<html lang>` names the locale. The public entry (`/en`, `/en/`, at the site root) redirects to the
// public game route, which the edge canonicalises; a dated build's page keeps its own base.
const locale = localeOfTag(document.documentElement.lang);
const publicEntry =
  locale !== undefined &&
  location.pathname.replace(/\/$/u, '') ===
    `${SITE_ROOT.replace(/\/$/u, '')}/${LOCALE_SEGMENTS[locale]}`;

location.replace(
  localeRedirectUrl({
    base: publicEntry ? SITE_ROOT : import.meta.env.BASE_URL,
    hash: location.hash,
    languages: navigator.languages,
    locale,
    publicEntry,
    search: location.search,
    stored: readStoredLocale(pageStorage())
  })
);
