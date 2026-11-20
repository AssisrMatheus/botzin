// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { render, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { dividerRecipe } from './divider.recipe.ts';
import { Divider } from './Divider.tsx';

describe('Divider', () => {
  test('decorative by default: hidden from the accessibility tree, horizontal', async () => {
    const view = renderGame(() => <Divider data-testid="divider" />);
    const divider = screen.getByTestId('divider');
    expect(divider).toHaveAttribute('data-slot', 'separator');
    expect(divider).toHaveAttribute('role', 'none');
    expect(divider).toHaveAttribute('data-orientation', 'horizontal');
    expect(screen.queryByRole('separator')).toBeNull();
    expect(divider.className).toBe(dividerRecipe({}));
    expectVariantAttributes(divider);
    await checkAccessibility(view.container);
  });

  test('decorative={false} makes it a separator; vertical writes both orientation attributes', async () => {
    const view = render(() => (
      <Divider decorative={false} orientation="vertical" />
    ));
    const divider = screen.getByRole('separator');
    expect(divider).toHaveAttribute('aria-orientation', 'vertical');
    expect(divider).toHaveAttribute('data-orientation', 'vertical');
    await checkAccessibility(view.container);
  });

  test('each tone, a caller class and the variants reach the recipe', () => {
    for (const tone of ['divider', 'rule'] as const) {
      const view = renderGame(() => <Divider data-testid={tone} tone={tone} />);
      expect(screen.getByTestId(tone).className).toBe(dividerRecipe({ tone }));
      view.unmount();
    }
    renderGame(() => (
      <Divider
        class="my-2"
        data-testid="divider"
        preset="modern"
        theme="original"
        tone="rule"
      />
    ));
    const divider = screen.getByTestId('divider');
    expect(divider.className).toBe(
      dividerRecipe({
        class: 'my-2',
        preset: 'modern',
        theme: 'original',
        tone: 'rule'
      })
    );
    expect(divider).toHaveClass('bg-game-rule');
    expectVariantAttributes(divider, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Divider.cases.tsx', import.meta.url))
    ).toEqual(['decorative', 'separator']);
  });
});
