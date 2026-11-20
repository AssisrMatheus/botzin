import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  leakedTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#roundtimer
// INV-UI-001
import { AtlasesContext } from '@botzin/ui/atlases';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { FONT } from '../../text/GlyphText.cases.tsx';
import { TEST_ATLASES } from '../test-atlases.ts';
import {
  clockText,
  ROUND_TIMER_DIGIT_FONT,
  roundTimerRecipe
} from './round-timer.recipe.ts';
import { type RoundClock, RoundTimer } from './RoundTimer.tsx';

/**
 * The clock's digits once Solid has applied the writes the tween made (Solid 2 stages them until a flush).
 * @returns the text
 */
const digits = (): null | string => {
  flush();
  return (
    screen
      .getByRole('timer', { name: 'Turn time' })
      .querySelector('[data-clock]')?.textContent ?? null
  );
};

describe('RoundTimer', () => {
  test('a timer named "Turn time" showing whole seconds, two digits, and the localized unit', async () => {
    const view = renderGame(() => (
      <AtlasesContext value={TEST_ATLASES}>
        <RoundTimer clock={{ remainingMs: 0, running: false }} />
      </AtlasesContext>
    ));
    const timer = screen.getByRole('timer', { name: 'Turn time' });
    expect(timer.className).toBe(roundTimerRecipe({}));
    expectVariantAttributes(timer);
    expect(digits()).toBe('00');
    expect(timer).toHaveTextContent('s');
    expect(timer.querySelector('svg path')).not.toBeNull();
    expect(timer.querySelector('[data-missing]')).toBeNull();
    expect(runningTweens()).toBe(0);
    await checkAccessibility(view.container);
  });

  test('the text rounds up and pads: 14.2 s left shows 15, 0.5 s shows 01', () => {
    expect(clockText(14_200)).toBe('15');
    expect(clockText(500)).toBe('01');
    expect(clockText(0)).toBe('00');
    expect(clockText(-3)).toBe('00');
  });

  test('INV-UI-001: a running clock counts down on its own, linearly, between the time it was set to and 0', () => {
    renderGame(() => (
      <RoundTimer clock={{ remainingMs: 15_000, running: true }} />
    ));
    expect(digits()).toBe('15');
    advanceTweens(1);
    advanceTweens(1000);
    expect(digits()).toBe('14');
    advanceTweens(6500);
    expect(digits()).toBe('08');
    settleTweens();
    expect(digits()).toBe('00');
    expect(runningTweens()).toBe(0);
  });

  test('a new setting restarts it; a held clock does not move', () => {
    const [clock, setClock] = createSignal<RoundClock>({
      remainingMs: 15_000,
      running: true
    });
    const view = renderGame(() => <RoundTimer clock={clock()} />);
    advanceTweens(1);
    advanceTweens(5000);
    expect(digits()).toBe('10');
    setClock({ remainingMs: 1000, running: false });
    flush();
    expect(digits()).toBe('01');
    advanceTweens(3000);
    advanceTweens(17);
    expect(digits()).toBe('01');
    // anime.js drops a cancelled tween on its next tick: nothing runs once it has ticked.
    expect(runningTweens()).toBe(0);
    setClock({ remainingMs: 30_000, running: true });
    flush();
    advanceTweens(1);
    expect(digits()).toBe('30');
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  // T-422: in development the digits are the original's `Ozone_38` glyphs; the clock's text and the unit stay text.
  test('with a digit font the seconds draw as glyphs and stay readable; the unit stays text', () => {
    expect(ROUND_TIMER_DIGIT_FONT).toBe('Ozone_38');
    renderGame(() => (
      <RoundTimer
        clock={{ remainingMs: 10_000, running: false }}
        digitFont={FONT}
      />
    ));
    const clock = screen.getByRole('timer');
    const seconds = clock.querySelector('[data-clock]');
    expect(seconds).toHaveAttribute('data-glyphs', '');
    expect(seconds).toHaveTextContent('10');
    expect(seconds?.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
    expect(clock.querySelectorAll('[data-glyphs]')).toHaveLength(1);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('RoundTimer.cases.tsx', import.meta.url)
      )
    ).toEqual(['idle', 'running']);
  });
});
