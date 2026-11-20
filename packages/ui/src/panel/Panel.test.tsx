// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { panelRecipe } from './panel.recipe.ts';
import { Panel } from './Panel.tsx';

describe('Panel', () => {
  test('a steel surface holding its children, inheriting the root variants', async () => {
    const view = renderGame(() => <Panel data-testid="panel">inside</Panel>);
    const panel = screen.getByTestId('panel');
    expect(panel.tagName).toBe('DIV');
    expect(panel.className).toBe(panelRecipe({}));
    expect(panel).toHaveClass('bg-game-metal');
    expect(panel).toHaveTextContent('inside');
    expectVariantAttributes(panel);
    await checkAccessibility(view.container);
  });

  test('each tone reaches the recipe', () => {
    for (const tone of ['backdrop', 'scrim', 'steel'] as const) {
      const view = renderGame(() => <Panel data-testid={tone} tone={tone} />);
      expect(screen.getByTestId(tone).className).toBe(panelRecipe({ tone }));
      view.unmount();
    }
    renderGame(() => <Panel data-testid="scrim" tone="scrim" />);
    expect(screen.getByTestId('scrim')).toHaveClass('bg-game-bg-scrim');
    expect(screen.getByTestId('scrim')).not.toHaveClass('bg-game-metal');
  });

  test('preset, theme, a caller class and other attributes pass through', () => {
    renderGame(() => (
      <Panel
        aria-label="Scores"
        class="p-4"
        preset="modern"
        role="group"
        theme="original"
      />
    ));
    const panel = screen.getByRole('group', { name: 'Scores' });
    expect(panel.className).toBe(
      panelRecipe({ class: 'p-4', preset: 'modern', theme: 'original' })
    );
    expectVariantAttributes(panel, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Panel.cases.tsx', import.meta.url))
    ).toEqual(['scrim', 'steel']);
  });
});
