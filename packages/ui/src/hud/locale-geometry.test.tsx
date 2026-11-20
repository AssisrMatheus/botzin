// spec: docs/specs/ui/hud.md#geometry
// ADR 0044, T-425: each language's bars place the baked labels, two icons and the bottom bar's height differently, and
// the elements follow the provided locale; English stays where the English bars put it.
import { flush, screen } from '@botzin/ui-testing/render';
import { AtlasesContext } from '@botzin/ui/atlases';
import { type JSX } from '@solidjs/web';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { LocaleContext } from '../lib/locale.ts';
import { renderGame } from '../test-support.tsx';
import { AimDirection } from './aim-direction/AimDirection.tsx';
import { componentGeometry, units } from './geometry.ts';
import { Inventory } from './inventory/Inventory.tsx';
import { Score } from './score/Score.tsx';
import { TeamBalance } from './team-balance/TeamBalance.tsx';
import { TEST_ATLASES } from './test-atlases.ts';

/**
 * Renders one element under a locale, as the game and Storybook provide it.
 * @param locale the page locale
 * @param ui the element
 * @returns the rendered view
 */
const inLocale = (locale: 'en' | 'pt-BR', ui: () => JSX.Element) =>
  renderGame(
    () => (
      <LocaleContext value={() => locale}>
        <AtlasesContext value={TEST_ATLASES}>{ui()}</AtlasesContext>
      </LocaleContext>
    ),
    { locale }
  );

/**
 * The inline left and top of the element holding a text.
 * @param text the text
 * @returns its left and top lengths
 */
const placeOf = (text: string) => {
  const { style } = screen.getByText(text);
  return [style.left, style.top];
};

describe('HUD geometry by locale (ADR 0044)', () => {
  // docs/research/hud-bars-both-languages.md "Labels baked in the bars": ink boxes on each build's top.png.
  test('Score and TeamBalance labels sit where each build bakes them', () => {
    inLocale('pt-BR', () => <Score team1={0} team2={0} />);
    expect(placeOf('time vermelho')).toEqual([units(7), units(3)]);
    expect(placeOf('time branco')).toEqual([units(101), units(3)]);
    inLocale('en', () => <Score team1={0} team2={0} />);
    expect(placeOf('red team')).toEqual([units(17), units(3)]);
    inLocale('pt-BR', () => <TeamBalance balance={0.5} />);
    expect(placeOf('equilibrio dos times')).toEqual([
      units(195 - 161),
      units(3)
    ]);
  });

  // PT-BR bottom.png: `angulo` and `direcao` at 20, the icons at 9, the bar 70 rows tall (PT-BR playGui.gui:171).
  test('AimDirection follows the PT-BR bottom bar: labels, icons and a 52-unit section', () => {
    inLocale('pt-BR', () => <AimDirection angle={0} direction={180} />);
    expect(placeOf('angulo')).toEqual([units(20), units(13)]);
    expect(placeOf('direcao')).toEqual([units(20), units(35)]);
    const pt = componentGeometry('AimDirection', 'pt-BR');
    expect(pt.icon('angle').left).toBe(units(9));
    expect(pt.part('bar').height).toBe(units(52));
    const en = componentGeometry('AimDirection');
    expect(en.icon('angle').left).toBe(units(5));
    expect(en.part('bar').height).toBe(units(53));
    expect(en.box).toEqual(pt.box);
  });

  test('the Inventory bar is 52 units tall on the PT-BR bar, and its tray well is placed in both', () => {
    inLocale('pt-BR', () => <Inventory items={[]} />);
    expect(componentGeometry('Inventory', 'pt-BR').part('bar').height).toBe(
      units(52)
    );
    expect(componentGeometry('Inventory').part('well')).toEqual(
      componentGeometry('Inventory', 'pt-BR').part('well')
    );
  });

  test('a locale switch moves the labels in place (Storybook toolbar)', () => {
    const [locale, setLocale] = createSignal('en');
    renderGame(() => (
      <LocaleContext value={locale}>
        <Score team1={0} team1Label="T1" team2={0} />
      </LocaleContext>
    ));
    expect(placeOf('T1')[0]).toBe(units(17));
    setLocale('pt-BR');
    flush();
    expect(placeOf('T1')[0]).toBe(units(7));
  });
});
