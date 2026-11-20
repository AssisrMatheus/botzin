// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/components.md#the-example
// spec: docs/specs/ui/components.md#text-and-localization
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { localeTexts, TEST_LOCALES } from '@botzin/ui-testing/messages';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  leakedTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../test-support.tsx';
import { ScaleControlExample } from './ScaleControlExample.tsx';

/**
 * The example's three strings in one locale, from its message file.
 * @param locale the locale
 * @returns the title and the two button labels
 */
const wording = (locale: (typeof TEST_LOCALES)[number]) => {
  const texts = localeTexts(locale);
  return {
    larger: texts.port_debug_hud_larger ?? '',
    smaller: texts.port_debug_hud_smaller ?? '',
    title: texts.port_debug_hud_scale ?? ''
  };
};

describe('ScaleControlExample', () => {
  for (const locale of TEST_LOCALES) {
    test(`shows its title, gauge name and buttons in ${locale}`, async () => {
      const words = wording(locale);
      const view = renderGame(() => <ScaleControlExample />, { locale });
      expect(screen.getByText(words.title).tagName).toBe('P');
      expect(screen.getByRole('meter', { name: words.title })).toHaveAttribute(
        'aria-valuenow',
        '1'
      );
      expect(screen.getByRole('button', { name: words.smaller })).toBeEnabled();
      expect(screen.getByRole('button', { name: words.larger })).toBeEnabled();
      await checkAccessibility(view.container);
    });
  }

  test('the two locales really differ, so the locale test proves the switch', () => {
    expect(wording('pt-BR')).not.toEqual(wording('en'));
  });

  test("the caller's text overrides each message", () => {
    renderGame(
      () => (
        <ScaleControlExample
          largerLabel="Bigger"
          smallerLabel="Tinier"
          title="Size"
        />
      ),
      { locale: 'pt-BR' }
    );
    expect(screen.getByRole('meter', { name: 'Size' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tinier' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bigger' })).toBeInTheDocument();
    expect(screen.queryByText(wording('pt-BR').title)).toBeNull();
  });

  test('without a messages provider each string shows its key, never a baked-in default', () => {
    renderGame(() => <ScaleControlExample />, { noMessages: true });
    expect(
      screen.getByRole('meter', { name: 'port_debug_hud_scale' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'port_debug_hud_smaller' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'port_debug_hud_larger' })
    ).toBeInTheDocument();
  });

  test('the buttons step the value on the grid, report it, and disable at each end', async () => {
    const words = wording('en');
    const changes: number[] = [];
    renderGame(() => (
      <ScaleControlExample
        defaultValue={1.5}
        max={2}
        min={1}
        onValueChange={(value) => changes.push(value)}
        step={0.25}
      />
    ));
    const meter = screen.getByRole('meter', { name: words.title });
    const smaller = screen.getByRole('button', { name: words.smaller });
    const larger = screen.getByRole('button', { name: words.larger });
    const user = setupUser();
    await user.click(larger);
    expect(meter).toHaveAttribute('aria-valuenow', '1.75');
    await user.click(larger);
    expect(meter).toHaveAttribute('aria-valuenow', '2');
    expect(larger).toBeDisabled();
    for (let press = 0; press < 4; press += 1) await user.click(smaller);
    expect(meter).toHaveAttribute('aria-valuenow', '1');
    expect(smaller).toBeDisabled();
    expect(larger).toBeEnabled();
    expect(changes).toEqual([1.75, 2, 1.75, 1.5, 1.25, 1]);
  });

  test('keyboard: Tab reaches the enabled buttons in order, Enter and Space press them', async () => {
    const words = wording('en');
    renderGame(() => <ScaleControlExample defaultValue={1} />);
    const meter = screen.getByRole('meter', { name: words.title });
    const smaller = screen.getByRole('button', { name: words.smaller });
    const larger = screen.getByRole('button', { name: words.larger });
    const user = setupUser();
    await user.tab();
    expect(smaller).toHaveFocus();
    await user.tab();
    expect(larger).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(meter).toHaveAttribute('aria-valuenow', '1.25');
    await user.keyboard(' ');
    expect(meter).toHaveAttribute('aria-valuenow', '1.5');
    await user.tab({ shift: true });
    expect(smaller).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(meter).toHaveAttribute('aria-valuenow', '1.25');
  });

  test('with a duration the gauge tweens to the new value and settles; unmounting mid-tween leaves none', async () => {
    const words = wording('en');
    const view = renderGame(() => (
      <ScaleControlExample defaultValue={1} duration={300} />
    ));
    const meter = screen.getByRole('meter', { name: words.title });
    const fill = meter.querySelector<HTMLElement>(
      '[data-slot="meter-indicator"]'
    );
    if (fill === null) throw new Error('the gauge has no fill');
    const user = setupUser();
    await user.click(screen.getByRole('button', { name: words.larger }));
    expect(runningTweens()).toBeGreaterThan(0);
    advanceTweens(17);
    const between = Number(fill.style.getPropertyValue('--gui-gauge-fraction'));
    expect(between).toBeGreaterThan(1 / 3);
    expect(between).toBeLessThan(0.5);
    settleTweens();
    expect(Number(fill.style.getPropertyValue('--gui-gauge-fraction'))).toBe(
      0.5
    );
    await user.click(screen.getByRole('button', { name: words.larger }));
    advanceTweens(17);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('ScaleControlExample.cases.tsx', import.meta.url)
      )
    ).toEqual(['en', 'pt-BR', 'unprovided']);
  });
});
