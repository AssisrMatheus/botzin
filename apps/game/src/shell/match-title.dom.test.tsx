// spec: docs/specs/game/i18n.md#routes
import { expect, test } from 'bun:test';

import { m } from '../../__generated__/paraglide/messages.js';
import { createGameBus } from './game-bus.ts';
import { matchAt } from './match-hud/hud-test-support.tsx';
import { bindMatchTitle } from './match-title.ts';

test('the tab follows the live roster and team scores, then restores its initial title', () => {
  const bus = createGameBus();
  const initial = document.title;
  const stop = bindMatchTitle(bus);
  const player = matchAt().clients[0];
  if (!player) throw new Error('Missing fixture player');
  const clients = [
    { ...player, id: 1, name: 'Ana', team: 1 },
    { ...player, id: 2, name: 'Bo', team: 2 },
    { ...player, connected: false, id: 3, name: 'Cy', team: 2 }
  ];
  try {
    bus.dispatch({
      match: matchAt({ clients, teamScores: [2, 1] }),
      type: 'match/update'
    });
    expect(document.title).toBe(
      `Ana 2–1 Bo · ${m.menu_buddy_playing()} · Botzin`
    );
    bus.dispatch({
      match: matchAt({ clients, phase: 'over', teamScores: [3, 1] }),
      type: 'match/update'
    });
    expect(document.title).toBe(`Ana 3–1 Bo · ${m.menu_results()} · Botzin`);
  } finally {
    stop();
  }
  expect(document.title).toBe(initial);
});
