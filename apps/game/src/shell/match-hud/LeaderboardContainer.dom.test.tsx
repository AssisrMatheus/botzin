// spec: docs/specs/ui/hud.md#gameleaderboard
// The leaderboard container on a real bus: rows from the client lines, shown while the list is pushed (F2).
import { flush, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { busInMatch, matchAt, renderHud } from './hud-test-support.tsx';
import { LeaderboardContainer } from './LeaderboardContainer.tsx';

describe('LeaderboardContainer', () => {
  test('a row per connected client, ordered, team 1 marked; hidden when the list is toggled off', () => {
    const bus = busInMatch();
    renderHud(() => <LeaderboardContainer bus={bus} />);
    expect(
      screen.getAllByRole('listitem').map((row) => row.textContent)
    ).toEqual(['@Player01']);
    const base = matchAt().clients[0];
    if (base === undefined) throw new Error('no client');
    bus.dispatch({
      match: matchAt({
        clients: [
          { ...base, score: 30 },
          {
            ...base,
            id: 1,
            isAdmin: false,
            name: 'Ana',
            order: 1,
            score: 28,
            team: 1
          }
        ]
      }),
      type: 'match/update'
    });
    flush();
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      '@Player301',
      'Ana281'
    ]);
    expect(rows[1]).toHaveAttribute('data-team', '1');
    bus.dispatch({
      match: matchAt({ playerList: false }),
      type: 'match/update'
    });
    flush();
    expect(screen.queryByRole('list', { name: 'Players' })).toBeNull();
  });
});
