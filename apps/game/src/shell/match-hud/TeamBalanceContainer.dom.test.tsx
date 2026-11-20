// spec: docs/specs/ui/hud.md#teambalance
// The TeamBalance container on a real bus: team 1's share of the totals, 0.5 with no points.
import { flush, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { busInMatch, matchAt, renderHud } from './hud-test-support.tsx';
import { TeamBalanceContainer } from './TeamBalanceContainer.tsx';

/**
 * The gauge's fill fraction.
 * @returns the fraction
 */
const fraction = () =>
  Number(
    screen
      .getByRole('meter', { name: 'team balance' })
      .querySelector<HTMLElement>('[data-slot="meter-indicator"]')
      ?.style.getPropertyValue('--gui-gauge-fraction')
  );

describe('TeamBalanceContainer', () => {
  test('half with no points; 12 of 46 after the scores change', () => {
    const bus = busInMatch();
    renderHud(() => <TeamBalanceContainer bus={bus} />);
    expect(fraction()).toBe(0.5);
    bus.dispatch({
      match: matchAt({ teamScores: [12, 34] }),
      type: 'match/update'
    });
    flush();
    expect(fraction()).toBeCloseTo(12 / 46, 6);
  });
});
