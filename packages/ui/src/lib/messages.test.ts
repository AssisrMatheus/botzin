import { I18N_PROJECT } from '@botzin/i18n/project';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  resolveText,
  UI_MESSAGE_PLACEHOLDERS,
  type UiMessageKey,
  type UiMessages
} from './messages.ts';

/** The inlang project's settings. */
const settings = JSON.parse(
  readFileSync(join(I18N_PROJECT, 'settings.json'), 'utf8')
) as {
  readonly locales: readonly string[];
  readonly 'plugin.inlang.messageFormat': { readonly pathPattern: string };
};

/**
 * One locale's messages.
 * @param locale the locale
 * @returns key to text
 */
const messagesOf = (locale: string): Readonly<Record<string, string>> =>
  JSON.parse(
    readFileSync(
      join(
        dirname(I18N_PROJECT),
        settings['plugin.inlang.messageFormat'].pathPattern.replace(
          '{locale}',
          locale
        )
      ),
      'utf8'
    )
  ) as Readonly<Record<string, string>>;

/**
 * The `{name}` placeholders of a message, sorted.
 * @param text the message
 * @returns the placeholder names
 */
const placeholders = (text: string): readonly string[] =>
  [...text.matchAll(/\{(\w+)\}/gu)].map((match) => match[1] ?? '').sort();

/**
 * A stand-in compiled message that always says the same text.
 * @param text the text
 * @returns the message function
 */
const say = (text: string) => () => text;

/** Stand-in messages, as a story or a test provides them: each key says itself, except the three the test reads. */
const stub: UiMessages = {
  ...(Object.fromEntries(
    Object.keys(UI_MESSAGE_PLACEHOLDERS).map((key) => [key, say(key)])
  ) as unknown as UiMessages),
  port_debug_hud_larger: say('Larger HUD'),
  port_debug_hud_scale: say('HUD scale'),
  port_debug_hud_smaller: say('Smaller HUD')
};

// spec: docs/specs/ui/components.md#text-and-localization
describe('messages', () => {
  test('every key the package shows exists in every locale, with the declared placeholders', () => {
    expect(settings.locales).toEqual(['en', 'pt-BR']);
    for (const locale of settings.locales) {
      const messages = messagesOf(locale);
      for (const [key, names] of Object.entries(UI_MESSAGE_PLACEHOLDERS)) {
        const text = messages[key];
        expect(text, `${locale} ${key}`).toBeString();
        expect(placeholders(text ?? '')).toEqual([...names].map(String).sort());
      }
    }
  });

  test('an override wins over the message', () => {
    expect(resolveText(stub, 'port_debug_hud_scale', {}, 'Escala')).toBe(
      'Escala'
    );
  });

  test('the message renders in the provided locale', () => {
    const portuguese: UiMessages = {
      ...stub,
      port_debug_hud_scale: say('Escala do HUD')
    };
    expect(resolveText(stub, 'port_debug_hud_scale', {})).toBe('HUD scale');
    expect(resolveText(portuguese, 'port_debug_hud_scale', {})).toBe(
      'Escala do HUD'
    );
  });

  test('without a provider the key shows, never an English default', () => {
    const key: UiMessageKey = 'port_debug_hud_larger';
    expect(resolveText(null, key, {})).toBe(key);
  });
});
