// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#gameleaderboard
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { gameLeaderboardRecipe } from './game-leaderboard.recipe.ts';
import { GameLeaderboard, type LeaderboardRow } from './GameLeaderboard.tsx';

const ROWS: readonly LeaderboardRow[] = [
  { botz: 1, id: 1, name: '@Player', points: 30, team: 2 },
  { botz: 2, id: 2, name: 'Ana', points: 28, team: 1 }
];

describe('GameLeaderboard', () => {
  test('a list named "Players": one row per player, three columns, team on each row, under the localized header', async () => {
    const view = renderGame(() => <GameLeaderboard rows={ROWS} />);
    const list = screen.getByRole('list', { name: 'Players' });
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      '@Player301',
      'Ana282'
    ]);
    expect(rows.map((row) => row.getAttribute('data-team'))).toEqual([
      '2',
      '1'
    ]);
    expect(rows[0]?.children).toHaveLength(3);
    expect(view.container).toHaveTextContent('Name');
    const root = list.parentElement;
    expect(root?.className).toBe(gameLeaderboardRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    await checkAccessibility(view.container);
  });

  test('a new score reorders nothing by itself: the rows follow the list given', () => {
    const [rows, setRows] = createSignal<readonly LeaderboardRow[]>(ROWS);
    renderGame(() => <GameLeaderboard rows={rows()} />);
    setRows([
      { botz: 2, id: 2, name: 'Ana', points: 28, team: 1 },
      { botz: 1, id: 1, name: '@Player', points: 40, team: 2 }
    ]);
    flush();
    expect(
      screen.getAllByRole('listitem').map((row) => row.textContent)
    ).toEqual(['Ana282', '@Player401']);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('GameLeaderboard.cases.tsx', import.meta.url)
      )
    ).toEqual(['alone', 'teams']);
  });
});
