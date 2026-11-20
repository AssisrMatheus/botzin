// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { troughRecipe } from './trough.recipe.ts';
import { Trough } from './Trough.tsx';

describe('Trough', () => {
  test('the recessed strip, holding its children', async () => {
    const view = renderGame(() => <Trough data-testid="trough">chat</Trough>);
    const trough = screen.getByTestId('trough');
    expect(trough.className).toBe(troughRecipe({}));
    expect(trough).toHaveTextContent('chat');
    expectVariantAttributes(trough);
    await checkAccessibility(view.container);
  });

  test('a caller class, the variants and other attributes pass through', () => {
    renderGame(() => (
      <Trough
        aria-label="Chat"
        class="w-100"
        preset="modern"
        role="group"
        theme="original"
      />
    ));
    const trough = screen.getByRole('group', { name: 'Chat' });
    expect(trough.className).toBe(
      troughRecipe({ class: 'w-100', preset: 'modern', theme: 'original' })
    );
    expectVariantAttributes(trough, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Trough.cases.tsx', import.meta.url))
    ).toEqual(['default', 'variants']);
  });
});
