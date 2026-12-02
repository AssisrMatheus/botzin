import { describe, expect, test } from 'bun:test';

import { baseLocale, locales } from '../../__generated__/paraglide/runtime.js';
import {
  FALLBACK_LOCALE,
  LOCALE_SEGMENTS,
  LOCALE_STORAGE_KEY,
  localeOfSegment,
  localeRedirectUrl,
  type LocaleStorage,
  negotiateLocale,
  readStoredLocale,
  rememberLocale
} from './_locale.ts';

/** A storage that keeps what it is given. */
const memoryStorage = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const storage: LocaleStorage = {
    /** The stored value, or null. */
    getItem: (key) => items.get(key) ?? null,
    /** Keeps the value. */
    setItem: (key, value) => {
      items.set(key, value);
    }
  };

  return { items, storage };
};

/** A storage that refuses every access, as a browser with storage blocked does. */
const refusingStorage: LocaleStorage = {
  /** Refuses the read. */
  getItem: () => {
    throw new Error('SecurityError');
  },
  /** Refuses the write. */
  setItem: () => {
    throw new Error('SecurityError');
  }
};

/** The redirect of `/` for a visitor, from the root of a dev build with no query. */
const redirect = (
  input: Partial<Parameters<typeof localeRedirectUrl>[0]> = {}
) =>
  localeRedirectUrl({
    base: '/',
    hash: '',
    languages: [],
    search: '',
    stored: null,
    ...input
  });

// spec: docs/specs/game/i18n.md#routes
describe('locale routes', () => {
  test('English is /en/ and Brazilian Portuguese is /br/', () => {
    expect(LOCALE_SEGMENTS).toEqual({ en: 'en', 'pt-BR': 'br' });
    expect(localeOfSegment('en')).toBe('en');
    expect(localeOfSegment('br')).toBe('pt-BR');
  });

  test('the table lists exactly the compiled locales, and the fallback is the base locale', () => {
    expect(Object.keys(LOCALE_SEGMENTS)).toEqual([...locales]);
    expect(FALLBACK_LOCALE).toBe(baseLocale);
  });

  test('no other segment names a locale: not the tag, not another case', () => {
    for (const segment of ['pt-BR', 'pt', 'BR', 'EN', '', undefined]) {
      expect(localeOfSegment(segment)).toBeUndefined();
    }
  });
});

// spec: docs/specs/game/i18n.md#the-redirect-rule
describe('the redirect rule', () => {
  test('a visitor with no choice and no matching language goes to English', () => {
    expect(redirect()).toBe('/en/game/');
    expect(redirect({ languages: ['de-DE', 'fr'] })).toBe('/en/game/');
  });

  test('the browser languages pick the locale: exact tag, then the primary subtag', () => {
    expect(redirect({ languages: ['pt-BR', 'en-US'] })).toBe('/br/game/');
    expect(redirect({ languages: ['pt-br'] })).toBe('/br/game/');
    expect(redirect({ languages: ['pt'] })).toBe('/br/game/');
    expect(redirect({ languages: ['pt-PT'] })).toBe('/br/game/');
    expect(redirect({ languages: ['en-GB', 'pt-BR'] })).toBe('/en/game/');
  });

  test('the most preferred matching language wins, whole languages first', () => {
    expect(redirect({ languages: ['de', 'pt-BR', 'en'] })).toBe('/br/game/');
    expect(negotiateLocale(['es', 'en-US', 'pt'])).toBe('en');
  });

  test('a stored choice wins over the browser languages', () => {
    expect(redirect({ languages: ['pt-BR'], stored: 'en' })).toBe('/en/game/');
    expect(redirect({ languages: ['en-US'], stored: 'pt-BR' })).toBe(
      '/br/game/'
    );
  });

  test('the page names its own locale: the stored choice and the languages do not override it', () => {
    expect(
      redirect({ languages: ['en-US'], locale: 'pt-BR', stored: 'en' })
    ).toBe('/br/game/');
  });

  test('a stored value that names no locale is ignored', () => {
    for (const stored of ['br', 'pt', 'EN', 'de', '']) {
      expect(redirect({ languages: ['pt-BR'], stored })).toBe('/br/game/');
    }
  });

  test('the query and the fragment survive byte for byte', () => {
    const search =
      '?match&map=iceland&bots=2&relay=wss%3A%2F%2Frelay.example%2F';
    const hash = '#r=room-1&s=s3cr%2Bt';

    expect(redirect({ hash, languages: ['pt-BR'], search })).toBe(
      `/br/game/${search}${hash}`
    );
    expect(redirect({ hash: '#r=a', search: '' })).toBe('/en/game/#r=a');
  });

  test('a release build redirects under its own base', () => {
    expect(redirect({ base: '/client/2026.11.19-1/', search: '?match' })).toBe(
      '/client/2026.11.19-1/en/game/?match'
    );
    expect(redirect({ base: '/client/2026.11.19-1' })).toBe(
      '/client/2026.11.19-1/en/game/'
    );
  });
});

// spec: docs/specs/game/i18n.md#remembering-the-choice
describe('remembering the choice', () => {
  test('a page records its locale, and the next redirect follows it', () => {
    const { items, storage } = memoryStorage();

    rememberLocale(storage, 'pt-BR');

    expect(items.get(LOCALE_STORAGE_KEY)).toBe('pt-BR');
    expect(
      redirect({ languages: ['en-US'], stored: readStoredLocale(storage) })
    ).toBe('/br/game/');
  });

  test('typing the other language by hand replaces the choice', () => {
    const { storage } = memoryStorage({ [LOCALE_STORAGE_KEY]: 'pt-BR' });

    rememberLocale(storage, 'en');

    expect(readStoredLocale(storage)).toBe('en');
  });

  test('no storage, or a storage that refuses access, reads as no choice and never throws', () => {
    expect(readStoredLocale(undefined)).toBeNull();
    expect(readStoredLocale(refusingStorage)).toBeNull();
    expect(() => {
      rememberLocale(refusingStorage, 'en');
      rememberLocale(undefined, 'en');
    }).not.toThrow();
  });
});

test('public entry delegates latest selection to the locale and preserves explicit pins and room links', () => {
  expect(redirect({ publicEntry: true })).toBe('/en/game');
  expect(
    redirect({
      hash: '#r=a',
      languages: ['pt'],
      publicEntry: true,
      search: '?match'
    })
  ).toBe('/br/game?match#r=a');
  expect(
    redirect({ publicEntry: true, search: '?version=2026-11-27-15.51.13' })
  ).toBe('/en/game?version=2026-11-27-15.51.13');
});
