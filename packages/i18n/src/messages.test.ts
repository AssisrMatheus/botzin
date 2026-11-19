import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { I18N_PROJECT } from './project.ts';

type Messages = Readonly<Record<string, string>>;

/** The project's settings: the locales and where each locale's messages file is. */
const settings = JSON.parse(
  readFileSync(join(I18N_PROJECT, 'settings.json'), 'utf8')
) as {
  readonly baseLocale: string;
  readonly locales: readonly string[];
  readonly 'plugin.inlang.messageFormat': { readonly pathPattern: string };
};

/** One locale's messages, without the `$schema` key. */
const messagesOf = (locale: string): Messages => {
  const path = settings['plugin.inlang.messageFormat'].pathPattern.replace(
    '{locale}',
    locale
  );
  const file = JSON.parse(
    readFileSync(join(dirname(I18N_PROJECT), path), 'utf8')
  ) as Messages;

  return Object.fromEntries(
    Object.entries(file).filter(([key]) => key !== '$schema')
  );
};

/** The `{name}` placeholders of a message, sorted. */
const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/gu)].map((match) => match[1]).sort();

// spec: docs/specs/game/i18n.md#messages
describe('messages', () => {
  const base = messagesOf(settings.baseLocale);

  test('the locales are English (base) and Brazilian Portuguese', () => {
    expect(settings.baseLocale).toBe('en');
    expect(settings.locales).toEqual(['en', 'pt-BR']);
  });

  test('every locale has every message of the base locale, with the same placeholders', () => {
    for (const locale of settings.locales) {
      const messages = messagesOf(locale);

      expect(Object.keys(messages).sort()).toEqual(Object.keys(base).sort());

      for (const [key, text] of Object.entries(base)) {
        expect([key, placeholders(messages[key] ?? '')]).toEqual([
          key,
          placeholders(text)
        ]);
      }
    }
  });

  test('a message from the original keeps its wording in both locales (pt-br.lng is a copy of en-us.lng)', () => {
    const portuguese = messagesOf('pt-BR');

    for (const [key, text] of Object.entries(base)) {
      if (!key.startsWith('port_')) {
        expect([key, portuguese[key]]).toEqual([key, text]);
      }
    }
  });
});
