// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import {
  roomCardArt,
  roomFixturePlayers,
  roomReadyArt
} from './room-fixtures.ts';
import { RoomTeamRoster } from './RoomTeamRoster.tsx';
test('RoomTeamRoster renders its original room state', async () => {
  const view = renderGame(() => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={roomFixturePlayers}
    />
  ));
  const players = view.container.querySelectorAll('.classic-room-player');
  expect(players).toHaveLength(2);
  expect(players[0]?.querySelector('.classic-room-name')?.textContent).toBe(
    '@ tester'
  );
  expect(players[0]?.querySelector('.classic-room-ready')).toBeNull();
  expect(players[1]?.querySelector('.classic-room-name')?.textContent).toBe(
    'guest'
  );
  expect(players[1]?.querySelector('.classic-room-ready')).not.toBeNull();

  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(
      new URL('RoomTeamRoster.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
