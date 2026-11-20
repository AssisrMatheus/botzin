// The page's language in the browser (ADR 0033, ADR 0041). Astro runs this module as the page's `before-hydration`
// script (`astro.config.mjs` `pageLocale`), awaited before the shell's island hydrates, so every message the shell
// renders in the browser is already in the page's language, as the server rendered it. It reads the locale from the `<html lang>` the static page rendered from its own route, never from the
// URL, and records it as the visitor's choice so `/` sends them back to it.

import { setLocale } from '../../__generated__/paraglide/runtime.js';
import { localeOfTag, pageStorage, rememberLocale } from './_locale.ts';

// spec: docs/specs/game/i18n.md#the-page-locale-in-the-browser
const locale = localeOfTag(document.documentElement.lang);

if (locale !== undefined) {
  void setLocale(locale, { reload: false });
  rememberLocale(pageStorage(), locale);
}
