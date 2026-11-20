// spec: docs/specs/ui/hud.md#powerbar
// INV-UI-001
// The power bar container on a real bus: a charge start tweens the meter on the test clock to the clamp at the sim's
// rate; the DOM is read at the start, the middle and the end; a charge end rests it at once.
import { flush, screen } from '@botzin/ui-testing/render';
import {
  advanceTweens,
  leakedTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';

import { busInMatch, renderHud } from './hud-test-support.tsx';
import { PowerBarContainer } from './PowerBarContainer.tsx';

/**
 * The meter's fill fraction.
 * @returns the fraction
 */
const fraction = () =>
  Number(
    screen
      .getByRole('meter', { name: 'Power' })
      .querySelector<HTMLElement>('[data-slot="meter-indicator"]')
      ?.style.getPropertyValue('--gui-gauge-fraction')
  );

describe('PowerBarContainer', () => {
  test('rests at the live power; a charge rises linearly between its start and the clamp; the shot empties it', () => {
    const bus = busInMatch({ power: 0 });
    const view = renderHud(() => <PowerBarContainer bus={bus} />);
    expect(fraction()).toBe(0);
    // SingleCannon: 0.3333 per second, the first tick at 0.0107 (`image.rs`): 2968 ms to the clamp.
    bus.emit({
      durationMs: 2968,
      from: 0.0107,
      to: 1,
      type: 'power/charge-start'
    });
    flush();
    expect(fraction()).toBeCloseTo(0.0107, 6);
    advanceTweens(1);
    advanceTweens(1484);
    expect(fraction()).toBeGreaterThan(0.45);
    expect(fraction()).toBeLessThan(0.56);
    settleTweens();
    expect(fraction()).toBe(1);
    bus.emit({ power: 1, type: 'power/charge-end' });
    bus.emit({ power: 0, type: 'power/charge-end' });
    flush();
    expect(fraction()).toBe(0);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('a release mid-charge rests where the sim says', () => {
    const bus = busInMatch();
    renderHud(() => <PowerBarContainer bus={bus} />);
    bus.emit({ durationMs: 3000, from: 0, to: 1, type: 'power/charge-start' });
    flush();
    advanceTweens(1);
    advanceTweens(1000);
    bus.emit({ power: 0.34, type: 'power/charge-end' });
    flush();
    expect(fraction()).toBe(0.34);
  });
});
