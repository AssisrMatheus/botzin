// The page's language (ADR 0033): which locales the game is served in, under which URL segment, and where `/` sends a
// visitor. Like `_page-params.ts` it belongs to the page boundary (owner rule, 2026-11-18): only the pages read the
// locale, from their own route (`[locale]/index.astro`, at build time) and from the `<html lang>` they rendered
// (`_page-locale.ts`, in the browser); the root page (`index.astro`) applies the redirect rule below. The rule is pure:
// storage and the browser's languages come in as arguments.

import {
  getLocale,
  type Locale
} from '../../__generated__/paraglide/runtime.js';

/**
 * The URL segment of each locale: `/en/game/` and `/br/game/` (the owner's segment for Brazilian Portuguese). The
 * `satisfies` makes the typecheck fail when the compiled messages gain or lose a locale this table does not list.
 */
// spec: docs/specs/game/i18n.md#routes
export const LOCALE_SEGMENTS = {
  en: 'en',
  'pt-BR': 'br'
} as const satisfies Record<Locale, string>;

/**
 * The segment that follows a locale's segment: the whole game scene (`/en/game/`). `/`, `/en/` and `/br/` only lead to it.
 */
// spec: docs/specs/game/i18n.md#routes
export const GAME_SEGMENT = 'game';

/** The locale of a visitor whose languages match none: English, the messages' base locale. */
// spec: docs/specs/game/i18n.md#the-redirect-rule
export const FALLBACK_LOCALE = 'en' satisfies Locale;

/** The `localStorage` key that holds the visitor's language: the last `/[lang]/` page they opened. */
// spec: docs/specs/game/i18n.md#remembering-the-choice
export const LOCALE_STORAGE_KEY = 'botzin.locale';

/** The locales, in the table's order. */
const LOCALES = Object.keys(LOCALE_SEGMENTS) as readonly Locale[];

/** One page per locale: the locale and its URL segment, in the table's order (the pages' `getStaticPaths` and links). */
// spec: docs/specs/game/i18n.md#routes
export const LOCALE_ROUTES = LOCALES.map((locale) => ({
  locale,
  segment: LOCALE_SEGMENTS[locale]
}));

/** The part of `Storage` the page uses; a test passes a fake, and `undefined` stands for no storage at all. */
export type LocaleStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** A locale tag exactly as the table writes it (`en`, `pt-BR`), or undefined. */
export const localeOfTag = (tag: null | string | undefined) =>
  LOCALES.find((locale) => locale === tag);

/** The locale a URL segment names (`en`, `br`), or undefined for any other segment. */
// spec: docs/specs/game/i18n.md#routes
export const localeOfSegment = (segment: string | undefined) =>
  LOCALES.find((locale) => LOCALE_SEGMENTS[locale] === segment);

/**
 * The best locale for the browser's languages (`navigator.languages`, most preferred first): the first language that
 * names a locale exactly (case-insensitive), or else shares its primary subtag (`pt-PT` and `pt` read as `pt-BR`,
 * `en-GB` as `en`); English when none does. Each language is tried whole before the next one.
 */
// spec: docs/specs/game/i18n.md#the-redirect-rule
export const negotiateLocale = (languages: readonly string[]): Locale => {
  for (const language of languages) {
    const tag = language.trim().toLowerCase();
    const primary = tag.split('-')[0];
    const match =
      LOCALES.find((locale) => locale.toLowerCase() === tag) ??
      LOCALES.find((locale) => locale.toLowerCase().split('-')[0] === primary);

    if (match !== undefined) {
      return match;
    }
  }

  return FALLBACK_LOCALE;
};

/** What the redirect rule reads: the page's base, its query and fragment, the stored choice and the languages. */
export type LocaleRedirectInput = {
  /** `import.meta.env.BASE_URL`: `/` in dev, `<client base>/<version>/` for a release; always ends with `/`. */
  readonly base: string;
  /** `location.hash`, kept byte for byte (it may hold a room and its secret). */
  readonly hash: string;
  /** `navigator.languages`. */
  readonly languages: readonly string[];
  /** The locale the page itself names (`/en/`, `/br/`); `/` leaves it out and follows the choice below. */
  readonly locale?: Locale;
  /** The site entry uses the public language routes, which resolve the live stable channel. */
  readonly publicEntry?: boolean;
  /** `location.search`, kept byte for byte. */
  readonly search: string;
  /** The stored choice (`LOCALE_STORAGE_KEY`), or null. */
  readonly stored: null | string;
};

/**
 * Where `/` (and `/[lang]/`) sends the visitor: the page's own locale when it names one, else the stored choice when it
 * names a locale, else the browser's best language, else English; to that locale's game page under the page's base, with
 * the query and the fragment unchanged (`?match&map=…`, `#r=<room>&s=<secret>`).
 */
// spec: docs/specs/game/i18n.md#the-redirect-rule
export const localeRedirectUrl = ({
  base,
  hash,
  languages,
  locale: named,
  publicEntry,
  search,
  stored
}: LocaleRedirectInput) => {
  const locale = named ?? localeOfTag(stored) ?? negotiateLocale(languages);
  const root = base.endsWith('/') ? base : `${base}/`;

  return `${root}${LOCALE_SEGMENTS[locale]}/${GAME_SEGMENT}${publicEntry ? '' : '/'}${search}${hash}`;
};

/** `localStorage`, or undefined where touching it throws (sandboxed frames, storage blocked by the browser). */
// spec: docs/specs/game/i18n.md#remembering-the-choice
export const pageStorage = (): LocaleStorage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

/** The stored choice, or null when there is none or storage refuses access (private modes, blocked storage). */
// spec: docs/specs/game/i18n.md#remembering-the-choice
export const readStoredLocale = (storage: LocaleStorage | undefined) => {
  try {
    return storage?.getItem(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
};

/** Records `locale` as the visitor's choice; a storage that refuses it leaves the choice unrecorded. */
// spec: docs/specs/game/i18n.md#remembering-the-choice
export const rememberLocale = (
  storage: LocaleStorage | undefined,
  locale: Locale
) => {
  try {
    storage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Storage is optional: without it, `/` falls back to the browser's languages next time.
  }
};

/** The locale's game page, under the client's release base. */
const archivedHomeUrl = () => {
  const base = import.meta.env.BASE_URL.replace(/\/?$/u, '/');

  return `${base}${LOCALE_SEGMENTS[getLocale()]}/${GAME_SEGMENT}/`;
};

/** The public home URL for the current locale, keeping its client pin. */
export const localeHomeUrl = () => {
  const url = new URL(location.href);
  const version = url.searchParams.get('version');
  return version === null
    ? archivedHomeUrl()
    : `${url.pathname}?version=${encodeURIComponent(version)}`;
};

/** The permanent game address of a translation, absolute when the build has a public origin. */
// spec: docs/specs/game/i18n.md#routes
export const publicGameUrl = (locale: Locale, site: undefined | URL) => {
  const path = `/${LOCALE_SEGMENTS[locale]}/${GAME_SEGMENT}`;
  return site ? new URL(path, site).href : path;
};
