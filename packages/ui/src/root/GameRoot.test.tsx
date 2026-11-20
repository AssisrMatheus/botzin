// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/components.md#gameroot
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { render, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { GameRoot } from './GameRoot.tsx';
import { rootRecipe } from './root.recipe.ts';

describe('GameRoot', () => {
  test('always writes the token root: data-game-ui, the classic preset and the original theme', async () => {
    const view = render(() => <GameRoot data-testid="root">child</GameRoot>);
    const root = screen.getByTestId('root');
    expect(root).toHaveAttribute('data-game-ui', '');
    expect(root).toHaveAttribute('data-game-preset', 'classic');
    expect(root).toHaveAttribute('data-game-theme', 'original');
    expect(root.className).toBe(rootRecipe({}));
    expect(root).toHaveClass('game-grid');
    expect(root).toHaveTextContent('child');
    await checkAccessibility(view.container);
  });

  test('the caller picks the preset and theme, adds classes and passes any attribute through', () => {
    render(() => (
      <GameRoot
        aria-label="HUD"
        class="absolute"
        id="hud"
        preset="modern"
        role="region"
        theme="original"
      />
    ));
    const root = screen.getByRole('region', { name: 'HUD' });
    expect(root).toHaveAttribute('id', 'hud');
    expect(root).toHaveAttribute('data-game-preset', 'modern');
    expect(root).toHaveAttribute('data-game-theme', 'original');
    expect(root.className).toBe(
      rootRecipe({ class: 'absolute', preset: 'modern', theme: 'original' })
    );
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('GameRoot.cases.tsx', import.meta.url))
    ).toEqual(['default', 'modern']);
  });
});
