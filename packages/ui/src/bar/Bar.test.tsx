// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { barRecipe } from './bar.recipe.ts';
import { Bar } from './Bar.tsx';

describe('Bar', () => {
  test('a top bar section by default, holding its children', async () => {
    const view = renderGame(() => <Bar data-testid="bar">score</Bar>);
    const bar = screen.getByTestId('bar');
    expect(bar.className).toBe(barRecipe({}));
    expect(bar.className).toBe(barRecipe({ level: 'top' }));
    expect(bar).toHaveTextContent('score');
    expectVariantAttributes(bar);
    await checkAccessibility(view.container);
  });

  test('the bottom level paints the darker bar; a caller class and the variants pass through', () => {
    renderGame(() => (
      <Bar
        class="w-80"
        data-testid="bar"
        level="bottom"
        preset="classic"
        theme="original"
      />
    ));
    const bar = screen.getByTestId('bar');
    expect(bar.className).toBe(
      barRecipe({
        class: 'w-80',
        level: 'bottom',
        preset: 'classic',
        theme: 'original'
      })
    );
    expect(bar.className).not.toBe(barRecipe({ class: 'w-80', level: 'top' }));
    expectVariantAttributes(bar, 'classic', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Bar.cases.tsx', import.meta.url))
    ).toEqual(['bottom', 'top']);
  });
});
