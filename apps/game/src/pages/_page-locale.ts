// The page's language in the browser (ADR 0033). Astro imports this module before any island hydrates (the
// `before-hydration` script `astro.config.mjs` injects), so every message an island renders is already in the page's
// language. It reads the locale from the `<html lang>` the static page rendered from its own route, never from the
// URL, and records it as the visitor's choice so `/` sends them back to it.

import { setLocale } from '../../__generated__/paraglide/runtime.js';
import { localeOfTag, pageStorage, rememberLocale } from './_locale.ts';

// spec: docs/specs/game/i18n.md#the-page-locale-in-the-browser
const locale = localeOfTag(document.documentElement.lang);

if (locale !== undefined) {
  void setLocale(locale, { reload: false });
  rememberLocale(pageStorage(), locale);
}
