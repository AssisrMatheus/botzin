// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#powerbar
// INV-UI-001
import type { MotionValue } from '@botzin/ui/motion';

import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  leakedTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { powerBarRecipe } from './power-bar.recipe.ts';
import { PowerBar } from './PowerBar.tsx';

/**
 * The meter and its fill's fraction.
 * @returns the meter and a reader of the fraction
 */
const meterOf = () => {
  const meter = screen.getByRole('meter', { name: 'Power' });
  const fill = meter.querySelector<HTMLElement>(
    '[data-slot="meter-indicator"]'
  );
  if (fill === null) throw new Error('no fill');
  return {
    /**
     * The fill's fraction now.
     * @returns the fraction
     */
    fraction: (): number =>
      Number(fill.style.getPropertyValue('--gui-gauge-fraction')),
    meter
  };
};

describe('PowerBar', () => {
  test('a meter named "Power", the scale 0 to 100 as live text, at rest at its value', async () => {
    const view = renderGame(() => <PowerBar power={0.5} />);
    const { fraction, meter } = meterOf();
    expect(fraction()).toBe(0.5);
    expect(runningTweens()).toBe(0);
    for (const figure of ['0', '10', '50', '100'])
      expect(screen.getByText(figure)).toBeInTheDocument();
    const root = view.container.querySelector('[data-game-ui] > div');
    expect(root?.className).toBe(powerBarRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    expect(meter).toHaveAttribute('aria-valuenow', '0.5');
    await checkAccessibility(view.container);
  });

  test('INV-UI-001: a charge moves linearly from its start to its end, never past them, then rests', () => {
    const [power, setPower] = createSignal<MotionValue>(0);
    const view = renderGame(() => <PowerBar power={power()} />);
    const { fraction } = meterOf();
    setPower({ duration: 3000, from: 0, to: 1 });
    flush();
    expect(fraction()).toBe(0);
    advanceTweens(1);
    // Linear is the original's timing: the fill is at a quarter, a half and three quarters at those times. A symmetric
    // ease (in-out-*) passes the midpoint too, but sits below 0.15 and above 0.85 at the quarters, so these bounds fail it.
    advanceTweens(750);
    const quarter = fraction();
    expect(quarter).toBeGreaterThan(0.2);
    expect(quarter).toBeLessThan(0.3);
    advanceTweens(750);
    const middle = fraction();
    expect(middle).toBeGreaterThan(0.45);
    expect(middle).toBeLessThan(0.55);
    advanceTweens(750);
    const threeQuarters = fraction();
    expect(threeQuarters).toBeGreaterThan(0.7);
    expect(threeQuarters).toBeLessThan(0.8);
    expect(threeQuarters).toBeLessThanOrEqual(1);
    settleTweens();
    expect(fraction()).toBe(1);
    // The shot: the sim empties the charge (`image.rs`, entering any state but Power).
    setPower(0);
    flush();
    expect(fraction()).toBe(0);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('a charge cut short rests where the sim says, at once', () => {
    const [power, setPower] = createSignal<MotionValue>({
      duration: 3000,
      from: 0,
      to: 1
    });
    renderGame(() => <PowerBar power={power()} />);
    const { fraction } = meterOf();
    advanceTweens(1);
    advanceTweens(900);
    setPower(0.31);
    flush();
    expect(fraction()).toBe(0.31);
    advanceTweens(500);
    expect(fraction()).toBe(0.31);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('PowerBar.cases.tsx', import.meta.url))
    ).toEqual(['charging', 'empty', 'half']);
  });
});
