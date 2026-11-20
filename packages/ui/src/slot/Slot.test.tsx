// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { slotRecipe } from './slot.recipe.ts';
import { Slot } from './Slot.tsx';

describe('Slot', () => {
  test('an idle tray field by default: no data-mounted, holding its children', async () => {
    const view = renderGame(() => <Slot data-testid="slot">icon</Slot>);
    const slot = screen.getByTestId('slot');
    expect(slot.className).toBe(slotRecipe({}));
    expect(slot).not.toHaveAttribute('data-mounted');
    expect(slot).toHaveTextContent('icon');
    expectVariantAttributes(slot);
    await checkAccessibility(view.container);
  });

  test('mounted is the data-mounted attribute the CSS reads, and follows the prop', () => {
    const [mounted, setMounted] = createSignal(true);
    renderGame(() => <Slot data-testid="slot" mounted={mounted()} />);
    const slot = screen.getByTestId('slot');
    expect(slot).toHaveAttribute('data-mounted', '');
    expect(slot.className).toBe(slotRecipe({}));
    setMounted(false);
    flush();
    expect(slot).not.toHaveAttribute('data-mounted');
  });

  test('a caller class and the variants pass through', () => {
    renderGame(() => (
      <Slot
        class="size-12"
        data-testid="slot"
        preset="modern"
        theme="original"
      />
    ));
    const slot = screen.getByTestId('slot');
    expect(slot.className).toBe(
      slotRecipe({ class: 'size-12', preset: 'modern', theme: 'original' })
    );
    expectVariantAttributes(slot, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Slot.cases.tsx', import.meta.url))
    ).toEqual(['idle', 'mounted']);
  });
});
