import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** The prefixes of the messages whose wording comes from the original (`.lng` keys and HUD bitmap text). */
const ORIGINAL_PREFIXES = ['hud_', 'Msg', 'Server_'] as const;

/**
 * Messages from the original that read the same in the English (v1.17) and the PT-BR (v1.16) builds, with the
 * evidence. Every other `hud_*`, `Msg*` and `Server_*` message must differ between `en` and `pt-BR`.
 */
// spec: docs/research/languages.md#the-pt-br-build-t-423
const SAME_IN_BOTH_BUILDS: Readonly<Record<string, string>> = {
  hud_chat:
    'CHAT in both lang/<code>/base/client/ui/menu/hud/bottom.png (en 800x72 md5 daa81845, pt-br 800x70 md5 78f84524)',
  hud_clock_unit:
    's in both lang/<code>/base/client/ui/menu/hud/top.png (en md5 95fa2df1, pt-br md5 dedf42e3)',
  hud_power_scale:
    'the 0-100 scale, digits only, in both bottom.png (en md5 daa81845, pt-br md5 78f84524)',
  MsgGameScoreBonus: 'Bonus in en-us.lng:256 and pt-br.lng:225'
};

/**
 * The Portuguese text baked into the PT-BR build's HUD bars (`lang/pt-br/base/client/ui/menu/hud/`, viewed at 8x,
 * T-423), written exactly as drawn: the bitmap font has no diacritics.
 */
// spec: docs/research/languages.md#text-baked-into-the-pt-br-hud-bars
const PT_BR_HUD_LABELS: Readonly<Record<string, string>> = {
  // bottom.png (800x70, md5 78f84524)
  hud_angle: 'angulo',
  // bottom.png (800x70, md5 78f84524)
  hud_direction: 'direcao',
  // top.png (800x40, md5 dedf42e3)
  hud_red_team: 'time vermelho',
  // top.png (800x40, md5 dedf42e3)
  hud_team_balance: 'equilibrio dos times',
  // top.png (800x40, md5 dedf42e3)
  hud_white_team: 'time branco'
};

/** The PT-BR build's language file (Latin-1), or `undefined` when the Git LFS copy is not checked out. */
const ptBrLng = ((): string | undefined => {
  const path = fileURLToPath(
    new URL('../../../originals/game-pt-br/lang/pt-br.lng', import.meta.url)
  );

  if (!existsSync(path)) {
    return undefined;
  }

  const text = new TextDecoder('latin1').decode(readFileSync(path));

  return text.startsWith('[info]') ? text : undefined;
})();

/** The `[strings]` of a `.lng` file (`Key=Value`, `;` comments), first value of each key. */
const lngStrings = (text: string) => {
  const strings = new Map<string, string>();

  for (const line of text.split(/\r?\n/u)) {
    const equals = line.indexOf('=');

    if (equals > 0 && !line.startsWith(';') && !line.startsWith('[')) {
      const key = line.slice(0, equals);

      if (!strings.has(key)) {
        strings.set(key, line.slice(equals + 1));
      }
    }
  }

  return strings;
};

/** A `.lng` value as the port writes it: Torque colour codes dropped, `%1` as `{name}`, `\\n` as a newline. */
// spec: docs/specs/game/i18n.md#messages
const portOfLngValue = (value: string) =>
  value
    .replaceAll(/\\c\d/gu, '')
    .replaceAll('%1', '{name}')
    .replaceAll('%2', '{target}')
    .replaceAll('\\cr', '{reset}')
    .replaceAll('\\n', '\n');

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
        expect(messages[key]?.trim(), `${locale}: ${key}`).toBeTruthy();
        expect([key, placeholders(messages[key] ?? '')]).toEqual([
          key,
          placeholders(text)
        ]);
      }
    }
  });

  test("a message from the original carries the PT-BR build's Portuguese unless both builds read the same", () => {
    const portuguese = messagesOf('pt-BR');

    for (const [key, text] of Object.entries(base)) {
      if (ORIGINAL_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        const same = portuguese[key] === text;

        expect([key, same]).toEqual([key, key in SAME_IN_BOTH_BUILDS]);
      }
    }
  });

  test("the pt-BR hud_* labels are the PT-BR bars' text, exactly", () => {
    const portuguese = messagesOf('pt-BR');
    const labels = Object.keys(base).filter(
      (key) => key.startsWith('hud_') && !(key in SAME_IN_BOTH_BUILDS)
    );

    expect(labels.sort()).toEqual(Object.keys(PT_BR_HUD_LABELS).sort());
    for (const [key, text] of Object.entries(PT_BR_HUD_LABELS)) {
      expect([key, portuguese[key]]).toEqual([key, text]);
    }
  });

  test.skipIf(ptBrLng === undefined)(
    "every .lng-keyed message of pt-BR is the PT-BR build's pt-br.lng value",
    () => {
      const portuguese = messagesOf('pt-BR');
      const strings = lngStrings(ptBrLng ?? '');

      for (const key of Object.keys(base)) {
        if (/^(?:Msg|Server_|ItemDesc_)/u.test(key)) {
          expect([key, portuguese[key]]).toEqual([
            key,
            portOfLngValue(strings.get(key) ?? '')
          ]);
        }
      }
    }
  );
});
