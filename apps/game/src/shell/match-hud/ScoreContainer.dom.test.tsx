// spec: docs/specs/ui/hud.md#score
// The Score container on a real bus: the totals the match feed writes reach the element when they change.
import { flush, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { busInMatch, matchAt, renderHud } from './hud-test-support.tsx';
import { ScoreContainer } from './ScoreContainer.tsx';

/**
 * One team's shown total.
 * @param team the team
 * @returns the text
 */
const total = (team: 1 | 2) =>
  screen
    .getByRole('group', { name: 'Score' })
    .querySelector(`[data-team="${String(team)}"]`)?.textContent;

describe('ScoreContainer', () => {
  test('shows the totals on the bus, then the new ones after a score', () => {
    const bus = busInMatch();
    renderHud(() => <ScoreContainer bus={bus} />);
    expect([total(1), total(2)]).toEqual(['0', '0']);
    bus.dispatch({
      match: matchAt({ teamScores: [12, 34] }),
      type: 'match/update'
    });
    flush();
    expect([total(1), total(2)]).toEqual(['12', '34']);
  });
});
