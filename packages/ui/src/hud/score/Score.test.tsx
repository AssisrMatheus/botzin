// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#score
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { scoreRecipe } from './score.recipe.ts';
import { Score } from './Score.tsx';

describe('Score', () => {
  test('a group named "Score" with each total under its localized team label', async () => {
    const view = renderGame(() => <Score team1={12} team2={34} />);
    const group = screen.getByRole('group', { name: 'Score' });
    expect(group.className).toBe(scoreRecipe({}));
    expectVariantAttributes(group);
    expect(screen.getByText('red team')).toBeInTheDocument();
    expect(screen.getByText('white team')).toBeInTheDocument();
    expect(group.querySelector('[data-team="1"]')).toHaveTextContent('12');
    expect(group.querySelector('[data-team="2"]')).toHaveTextContent('34');
    expect(group.style.width).toBe('calc(161 * var(--game-space-unit))');
    await checkAccessibility(view.container);
  });

  test('a new total swaps the text at once (the original draws no tween)', () => {
    const [team1, setTeam1] = createSignal(0);
    renderGame(() => <Score team1={team1()} team2={0} />);
    const group = screen.getByRole('group', { name: 'Score' });
    setTeam1(7);
    flush();
    expect(group.querySelector('[data-team="1"]')).toHaveTextContent('7');
  });

  test('label overrides win; pt-BR shows its own messages', () => {
    renderGame(() => <Score team1={0} team1Label="Rouge" team2={0} />, {
      locale: 'pt-BR'
    });
    expect(screen.getByText('Rouge')).toBeInTheDocument();
    expect(screen.getByText('white team')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Placar' })).toBeInTheDocument();
  });

  test('preset, theme and a caller class reach the root', () => {
    renderGame(() => (
      <Score
        class="opacity-90"
        preset="modern"
        team1={0}
        team2={0}
        theme="original"
      />
    ));
    const group = screen.getByRole('group', { name: 'Score' });
    expect(group.className).toBe(
      scoreRecipe({ class: 'opacity-90', preset: 'modern', theme: 'original' })
    );
    expectVariantAttributes(group, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Score.cases.tsx', import.meta.url))
    ).toEqual(['start', 'totals']);
  });
});
