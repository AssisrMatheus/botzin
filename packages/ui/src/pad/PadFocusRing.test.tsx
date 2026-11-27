// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/gamepad.md#focus-ring-and-press-feedback
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { padFocusRingRecipe } from './pad.recipe.ts';
import { PadFocusRing } from './PadFocusRing.tsx';

/** Finds the ring in a view. */
const ring = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-pad-ring]');

describe('PadFocusRing', () => {
  test('one fixed element out of the accessibility tree, scaled with the frame', () => {
    const view = renderGame(() => <PadFocusRing zoom={1.25} />);
    const element = ring(view.container);
    expect(element?.getAttribute('aria-hidden')).toBe('true');
    expect(element?.className).toBe(padFocusRingRecipe());
    expect(element?.style.getPropertyValue('--pad-ring-zoom')).toBe('1.25');
    expect(element?.hasAttribute('data-hidden')).toBe(false);
    expect(element?.hasAttribute('data-pressed')).toBe(false);
    expectVariantAttributes(element ?? document.body);
  });

  test('hidden and pressed are attributes the recipe styles', () => {
    const view = renderGame(() => <PadFocusRing pressed shown={false} />);
    const element = ring(view.container);
    expect(element?.hasAttribute('data-hidden')).toBe(true);
    expect(element?.hasAttribute('data-pressed')).toBe(true);
    for (const name of [
      'fixed',
      'pointer-events-none',
      'data-hidden:hidden',
      'data-pressed:scale-(--game-pad-press-scale)',
      'border-(--game-pad-focus-ink)',
      'duration-(--game-pad-duration-press)'
    ])
      expect(padFocusRingRecipe().split(' ')).toContain(name);
  });

  test('square, no glow and no blur: the band and the inner edge are the only marks', () => {
    const classes = padFocusRingRecipe();
    expect(classes).not.toMatch(/rounded|blur|drop-shadow|glow/u);
    expect(classes).toContain('var(--game-pad-focus-edge)');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('PadFocusRing.cases.tsx', import.meta.url)
      )
    ).toEqual(['focused', 'hidden', 'pressed']);
  });
});
