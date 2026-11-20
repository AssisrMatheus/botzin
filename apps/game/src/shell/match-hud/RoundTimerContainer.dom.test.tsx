// spec: docs/specs/ui/hud.md#roundtimer
// INV-UI-001
// The RoundTimer container on a real bus: `clock/set` starts a countdown the element runs on the test clock; the
// DOM is read at the start, the middle and the end of it.
import { flush, screen } from '@botzin/ui-testing/render';
import {
  advanceTweens,
  leakedTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';

import { busInMatch, renderHud } from './hud-test-support.tsx';
import { RoundTimerContainer } from './RoundTimerContainer.tsx';

/**
 * The clock's digits, once Solid has applied the tween's writes.
 * @returns the text
 */
const digits = () => {
  flush();

  return screen
    .getByRole('timer', { name: 'Turn time' })
    .querySelector('[data-clock]')?.textContent;
};

describe('RoundTimerContainer', () => {
  test('starts from the live clock at mount and counts down on its own', () => {
    const bus = busInMatch({ clockRemainingMs: 15_000 });
    const view = renderHud(() => <RoundTimerContainer bus={bus} />);
    expect(digits()).toBe('15');
    advanceTweens(1);
    advanceTweens(2000);
    expect(digits()).toBe('13');
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('a clock/set restarts it: start, middle and end of the countdown; null holds 00', () => {
    const bus = busInMatch({ clockRemainingMs: null });
    renderHud(() => <RoundTimerContainer bus={bus} />);
    expect(digits()).toBe('00');
    bus.emit({ remainingMs: 1000, type: 'clock/set' });
    expect(digits()).toBe('01');
    advanceTweens(1);
    advanceTweens(500);
    expect(digits()).toBe('01');
    settleTweens();
    expect(digits()).toBe('00');
    bus.emit({ remainingMs: 20_000, type: 'clock/set' });
    expect(digits()).toBe('20');
    advanceTweens(1);
    advanceTweens(10_000);
    expect(digits()).toBe('10');
    bus.emit({ remainingMs: null, type: 'clock/set' });
    expect(digits()).toBe('00');
    advanceTweens(5000);
    expect(digits()).toBe('00');
  });

  test("the shell's pause holds the clock where the sim keeps it", () => {
    const bus = busInMatch({ clockRemainingMs: 9000 });
    renderHud(() => <RoundTimerContainer bus={bus} />);
    bus.dispatch({ type: 'hud/toggle-paused' });
    expect(digits()).toBe('09');
    advanceTweens(1);
    advanceTweens(4000);
    expect(digits()).toBe('09');
    bus.dispatch({ type: 'hud/toggle-paused' });
    flush();
    advanceTweens(1);
    advanceTweens(2000);
    expect(digits()).toBe('07');
  });
});
