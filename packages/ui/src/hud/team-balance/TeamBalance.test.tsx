// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#teambalance
// INV-UI-001
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { advanceTweens, settleTweens } from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { teamBalanceRecipe } from './team-balance.recipe.ts';
import { TeamBalance } from './TeamBalance.tsx';

/**
 * The fill window's fraction, as the CSS reads it.
 * @param meter the gauge
 * @returns the fraction
 */
const fractionOf = (meter: HTMLElement): number =>
  Number(
    meter
      .querySelector<HTMLElement>('[data-slot="meter-indicator"]')
      ?.style.getPropertyValue('--gui-gauge-fraction')
  );

describe('TeamBalance', () => {
  test("a meter named by the localized label, at team 1's share", async () => {
    const view = renderGame(() => <TeamBalance balance={0.26} />);
    const meter = screen.getByRole('meter', { name: 'team balance' });
    expect(meter).toHaveAttribute('aria-valuenow', '0.26');
    expect(fractionOf(meter)).toBe(0.26);
    const root = view.container.querySelector('[data-game-ui] > div');
    expect(root?.className).toBe(teamBalanceRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    await checkAccessibility(view.container);
  });

  test('a new balance swaps at once by default (the original progress control draws no tween)', () => {
    const [balance, setBalance] = createSignal(0.5);
    renderGame(() => <TeamBalance balance={balance()} />);
    const meter = screen.getByRole('meter', { name: 'team balance' });
    setBalance(0.75);
    flush();
    expect(fractionOf(meter)).toBe(0.75);
  });

  test('INV-UI-001: with a duration the fill tweens between the two shares only', () => {
    const [balance, setBalance] = createSignal(0.5);
    renderGame(() => <TeamBalance balance={balance()} duration={100} />);
    const meter = screen.getByRole('meter', { name: 'team balance' });
    setBalance(0.2);
    flush();
    advanceTweens(50);
    const middle = fractionOf(meter);
    expect(middle).toBeLessThan(0.5);
    expect(middle).toBeGreaterThan(0.2);
    settleTweens();
    expect(fractionOf(meter)).toBe(0.2);
  });

  test('the title override names the meter', () => {
    renderGame(() => <TeamBalance balance={0.5} title="Balance" />);
    expect(screen.getByRole('meter', { name: 'Balance' })).toBeInTheDocument();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('TeamBalance.cases.tsx', import.meta.url)
      )
    ).toEqual(['even', 'uneven']);
  });
});
