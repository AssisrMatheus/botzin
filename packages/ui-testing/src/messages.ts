// spec: docs/specs/ui/testing.md#the-game-wrapper
// Real messages for tests, in each locale of `@botzin/i18n`, without compiling Paraglide: each key of the locale's
// message file becomes a function that fills its `{name}` placeholders, the shape of Paraglide's `m.<key>` that
// `@botzin/ui/messages` takes. A test that renders with them shows the locale's own wording (the owner's pt-BR text
// the day it lands), not a stand-in.
import { I18N_PROJECT } from '@botzin/i18n/project';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The locales the game ships (T-403: English and Brazilian Portuguese). */
export const TEST_LOCALES = ['en', 'pt-BR'] as const;

/** One locale of the game. */
export type TestLocale = (typeof TEST_LOCALES)[number];

/** One message as a function of its inputs, as Paraglide compiles it. */
export type TestMessage = (
  inputs?: Readonly<Record<string, unknown>>
) => string;

/** The inlang project's settings, for the message file path. */
const settings = JSON.parse(
  readFileSync(join(I18N_PROJECT, 'settings.json'), 'utf8')
) as {
  readonly 'plugin.inlang.messageFormat': { readonly pathPattern: string };
};

/**
 * One locale's message texts, as written in its file.
 * @param locale the locale
 * @returns key to text, without the `$schema` entry
 */
export const localeTexts = (
  locale: TestLocale
): Readonly<Record<string, string>> => {
  const file = join(
    dirname(I18N_PROJECT),
    settings['plugin.inlang.messageFormat'].pathPattern.replace(
      '{locale}',
      locale
    )
  );
  const entries = Object.entries(
    JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
  ).filter(([key]) => key !== '$schema');
  return Object.fromEntries(entries);
};

/**
 * One locale's messages as functions, the stand-in for the app's compiled `m`.
 * @param locale the locale
 * @returns key to message function; a placeholder without an input stays as written
 */
export const localeMessages = (
  locale: TestLocale
): Readonly<Record<string, TestMessage>> =>
  Object.fromEntries(
    Object.entries(localeTexts(locale)).map(([key, text]) => [
      key,
      (inputs: Readonly<Record<string, unknown>> = {}) =>
        text.replace(/\{(\w+)\}/gu, (whole, name: string) =>
          name in inputs ? String(inputs[name]) : whole
        )
    ])
  );
