// The redirect of `/` (`index.astro`), run in the browser because the build is static files with no server of ours
// (INV-PLATFORM-004): the visitor goes to their stored choice, else their browser's language, else English, with the
// query and the fragment kept. `replace`, so the back button never returns to `/` and its redirect.

import { SITE_ROOT } from '../pwa/browser.ts';
import { localeRedirectUrl, pageStorage, readStoredLocale } from './_locale.ts';

// spec: docs/specs/game/i18n.md#the-redirect-rule
// The unpinned locale resolves stable even if an installed browser restores an older entry document.
location.replace(
  localeRedirectUrl({
    base:
      location.pathname === SITE_ROOT ? SITE_ROOT : import.meta.env.BASE_URL,
    hash: location.hash,
    languages: navigator.languages,
    publicEntry: location.pathname === SITE_ROOT,
    search: location.search,
    stored: readStoredLocale(pageStorage())
  })
);
