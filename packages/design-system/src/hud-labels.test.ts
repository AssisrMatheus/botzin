// spec: docs/specs/ui/design-system.md#components
// T-425, ADR 0044: the measured table of the labels the original bakes into its HUD bars, in both builds
// (docs/research/hud-bars-both-languages.md "Labels baked in the bars", work/t-425/labels.md), against what the map
// and the tokens give the port: the ink box (x, y, width, height in frame units), the font and its size, the ink
// colour and the halo, per language. Letter and word spacing are the font's own in every label (1 and 5 units of
// 04B_03 at 8 px), so every role's tracking is 0. The one known difference: the bars' `t` is 1 unit narrower than the
// 04B_03 file's, so a label with a `t` ends up to 1 unit wider in the port (orchestrator, T-425 Q2).
import { describe, expect, test } from 'bun:test';

import type { Rect } from './atlases.ts';

import {
  type ComponentSpec,
  GAME_COMPONENTS,
  type GameComponentName
} from './components.ts';
import { allTokens, resolve } from './tokens/read.ts';

/** One measured label: where and how each build draws it. */
type Measured = {
  readonly color: string;
  readonly component: GameComponentName;
  readonly family: string;
  readonly halo: string;
  readonly name: string;
  readonly rect: { readonly en: Rect; readonly 'pt-BR': Rect };
  readonly size: string;
  readonly text: { readonly en: string; readonly 'pt-BR': string };
};

/** The table: top.png and bottom.png of `originals/game/lang/en-us/` and `originals/game-pt-br/lang/pt-br/`. */
const TABLE: readonly Measured[] = [
  {
    color: '#ff0000',
    component: 'Score',
    family: '04b03',
    halo: '--game-text-shadow-emboss',
    name: 'team-1',
    rect: { en: [17, 3, 36, 5], 'pt-BR': [7, 3, 56, 5] },
    size: '8px',
    text: { en: 'red team', 'pt-BR': 'time vermelho' }
  },
  {
    color: '#ffffff',
    component: 'Score',
    family: '04b03',
    halo: '--game-text-shadow-halo-dark',
    name: 'team-2',
    rect: { en: [103, 3, 43, 5], 'pt-BR': [101, 3, 47, 5] },
    size: '8px',
    text: { en: 'white team', 'pt-BR': 'time branco' }
  },
  {
    color: '#000000',
    component: 'TeamBalance',
    family: '04b03',
    halo: '--game-text-shadow-emboss',
    name: 'title',
    rect: { en: [213, 3, 53, 5], 'pt-BR': [195, 3, 80, 7] },
    size: '8px',
    text: { en: 'team balance', 'pt-BR': 'equilibrio dos times' }
  },
  {
    color: '#071929',
    component: 'RoundTimer',
    family: 'Ozone',
    halo: '--game-text-shadow-none',
    name: 'unit',
    rect: { en: [772, 19, 9, 12], 'pt-BR': [772, 19, 9, 12] },
    size: '18px',
    text: { en: 's', 'pt-BR': 's' }
  },
  {
    color: '#292a2f',
    component: 'ChatInput',
    family: 'Ozone',
    halo: '--game-text-shadow-none',
    name: 'title',
    rect: { en: [68, 533, 27, 8], 'pt-BR': [68, 533, 27, 8] },
    size: '12px',
    text: { en: 'CHAT', 'pt-BR': 'CHAT' }
  },
  {
    color: '#000000',
    component: 'AimDirection',
    family: '04b03',
    halo: '--game-text-shadow-emboss',
    name: 'angle',
    rect: { en: [20, 560, 21, 7], 'pt-BR': [20, 560, 26, 7] },
    size: '8px',
    text: { en: 'angle', 'pt-BR': 'angulo' }
  },
  {
    color: '#000000',
    component: 'AimDirection',
    family: '04b03',
    halo: '--game-text-shadow-emboss',
    name: 'direction',
    rect: { en: [15, 582, 34, 5], 'pt-BR': [20, 582, 29, 5] },
    size: '8px',
    text: { en: 'direction', 'pt-BR': 'direcao' }
  }
];

const tokens = allTokens();

/**
 * A token's literal value.
 * @param name the token
 * @returns its resolved value
 */
const literal = (name: string): string => {
  const result = resolve(name, tokens);
  return result.ok ? result.value : `unresolved `;
};

/**
 * A synthetic or semantic chain down to the last token before the primitive, to compare halos by name.
 * @param name the token
 * @returns the semantic text-shadow token it names
 */
const halo = (name: string): string => {
  let current = name;
  for (;;) {
    const value = tokens.get(current)?.value ?? '';
    const match = /^var\((--game-[a-z0-9-]+)\)$/.exec(value);
    if (current.startsWith('--game-text-shadow-') || match === null)
      return current;
    current = match[1] ?? current;
  }
};

describe('the measured label table (T-425)', () => {
  for (const row of TABLE) {
    const spec: ComponentSpec = GAME_COMPONENTS[row.component];
    const label = spec.labels.find(({ name }) => name === row.name);
    for (const locale of ['en', 'pt-BR'] as const) {
      test(`${row.component} ${row.name} (${locale}): ink box, text, font, size, colour, halo`, () => {
        expect(label).toBeDefined();
        if (label === undefined) return;
        const local =
          locale === 'en'
            ? undefined
            : spec.locales?.[locale]?.labels?.[row.name];
        expect(local?.rect ?? label.rect).toEqual(row.rect[locale]);
        expect(local?.text ?? label.text).toBe(row.text[locale]);
        expect(literal(`--game-typo-${label.role}-family`)).toContain(
          `'${row.family}'`
        );
        expect(literal(`--game-typo-${label.role}-size`)).toBe(row.size);
        expect(literal(`--game-typo-${label.role}-tracking`)).toBe('0px');
        expect(literal(label.color).toLowerCase()).toBe(row.color);
        expect(halo(label.shadow)).toBe(row.halo);
      });
    }
  }

  // bottom.png row 24 to 28: the same figures at the same ink boxes in both builds, 04B_03 8, white, no halo.
  test('the power scale is the same in both builds', () => {
    const power: ComponentSpec = GAME_COMPONENTS.PowerBar;
    const scale = power.labels;
    expect(scale.length).toBe(11);
    for (const figure of scale) {
      expect(figure.rect[1]).toBe(553);
      expect(power.locales?.['pt-BR']?.labels?.[figure.name]).toBeUndefined();
      expect(literal(figure.color).toLowerCase()).toBe('#ffffff');
    }
  });
});
