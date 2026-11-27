// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/touch.md#art-and-motion
// INV-UI-001: the fades run between two known states, read while running and at their end.
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { touchStickRecipe } from './touch.recipe.ts';
import { TouchStick } from './TouchStick.tsx';

describe('TouchStick', () => {
  test('at rest it is invisible and hidden from assistive technology, with the ring and the knob art', async () => {
    let knob: HTMLElement | undefined;
    const view = renderGame(() => (
      <TouchStick
        knobRef={(element) => {
          knob = element;
        }}
        shown={false}
      />
    ));
    const stick =
      view.container.querySelector<HTMLElement>('[data-touch-stick]');
    expect(stick?.className).toBe(touchStickRecipe({}));
    expect(stick?.className).toContain('opacity-0');
    expect(stick?.style.opacity).toBe('');
    expect(stick?.getAttribute('aria-hidden')).toBe('true');
    expect(knob?.hasAttribute('data-touch-knob')).toBe(true);
    expect(
      stick?.querySelector('[data-touch-icon="stickBase"]')
    ).not.toBeNull();
    expect(knob?.querySelector('[data-touch-icon="stickKnob"]')).not.toBeNull();
    expectVariantAttributes(stick ?? document.body);
    await checkAccessibility(view.container);
  });

  test('a thumb fades it in over 120 ms and out over 100 ms, between 0 and 1', () => {
    const [shown, setShown] = createSignal(false);
    const view = renderGame(() => <TouchStick shown={shown()} />);
    const stick =
      view.container.querySelector<HTMLElement>('[data-touch-stick]');
    setShown(true);
    flush();
    expect(stick?.hasAttribute('data-shown')).toBe(true);
    // Still running 20 ms before its 120 ms end, done 20 ms after; it lands on 1 at the full scale.
    advanceTweens(100);
    expect(runningTweens()).toBeGreaterThan(0);
    advanceTweens(40);
    expect(runningTweens()).toBe(0);
    expect(stick?.style.opacity).toBe('1');
    expect(stick?.style.scale).toBe('1');
    setShown(false);
    flush();
    advanceTweens(80);
    expect(runningTweens()).toBeGreaterThan(0);
    advanceTweens(40);
    expect(runningTweens()).toBe(0);
    expect(stick?.style.opacity).toBe('0');
    settleTweens();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('TouchStick.cases.tsx', import.meta.url)
      )
    ).toEqual(['held', 'rest']);
  });
});
