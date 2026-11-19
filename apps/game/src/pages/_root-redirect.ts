// The redirect of `/` (`index.astro`), run in the browser because the build is static files with no server of ours
// (INV-PLATFORM-004): the visitor goes to their stored choice, else their browser's language, else English, with the
// query and the fragment kept. `replace`, so the back button never returns to `/` and its redirect.

import { localeRedirectUrl, pageStorage, readStoredLocale } from './_locale.ts';

// spec: docs/specs/game/i18n.md#the-redirect-rule
location.replace(
  localeRedirectUrl({
    base: import.meta.env.BASE_URL,
    hash: location.hash,
    languages: navigator.languages,
    search: location.search,
    stored: readStoredLocale(pageStorage())
  })
);
