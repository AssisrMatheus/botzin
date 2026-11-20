// spec: docs/specs/ui/hud.md#aimdirection
// The aim container on a real bus: degrees with one decimal from the bot's pitch and yaw, blank while not controlled.
import { flush, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { AimDirectionContainer } from './AimDirectionContainer.tsx';
import { busInMatch, matchAt, renderHud } from './hud-test-support.tsx';

/**
 * One axis's text.
 * @param axis the axis
 * @returns the text
 */
const axis = (axis: 'angle' | 'direction') =>
  screen
    .getByRole('group', { name: 'Aim' })
    .querySelector(`[data-axis="${axis}"]`)?.textContent;

describe('AimDirectionContainer', () => {
  test('angle 0.0 and direction 0.0 at yaw pi; the original frames read 53.9 at stored yaw 2.2; blank in flight', () => {
    const bus = busInMatch();
    renderHud(() => <AimDirectionContainer bus={bus} />);
    expect([axis('angle'), axis('direction')]).toEqual(['0.0', '0.0']);
    bus.dispatch({
      match: matchAt({ pitch: (12.5 * Math.PI) / 180, yaw: 2.2 }),
      type: 'match/update'
    });
    flush();
    expect([axis('angle'), axis('direction')]).toEqual(['12.5', '53.9']);
    bus.dispatch({ match: matchAt({ phase: 'flying' }), type: 'match/update' });
    flush();
    expect([axis('angle'), axis('direction')]).toEqual(['', '']);
  });
});
