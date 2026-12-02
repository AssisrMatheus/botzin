// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import {
  roomCardArt,
  roomFixtureAddCpu,
  roomFixtureCpu,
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
  ).toEqual(['addCpu', 'cpuRow', 'initial']);
});

// spec: docs/specs/game/cpu-players.md#room-screen
test('RoomTeamRoster shows the Add CPU card only when given, below the players', () => {
  const without = renderGame(() => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={roomFixturePlayers}
    />
  ));
  expect(without.container.querySelector('.classic-room-add-cpu')).toBeNull();
  const withCard = renderGame(() => (
    <RoomTeamRoster
      addCpu={roomFixtureAddCpu}
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={roomFixturePlayers}
    />
  ));
  const roster = withCard.container.querySelector('.classic-room-roster');
  expect(roster?.lastElementChild?.textContent).toBe('Add CPU');
  expect(
    withCard.container.querySelectorAll('.classic-room-player')
  ).toHaveLength(2);
});

// spec: docs/specs/game/cpu-players.md#room-screen
test('a CPU row is a ready player with a remove control for the host only', () => {
  let removed = 0;
  const host = renderGame(() => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={[
        {
          ...roomFixtureCpu,
          remove: {
            label: 'Remove CPU',
            /** Counts the activation. */
            onRemove: () => {
              removed++;
            }
          }
        }
      ]}
    />
  ));
  const row = host.container.querySelector('.classic-room-player');
  expect(row?.getAttribute('data-ready')).toBe('true');
  expect(row?.querySelector('.classic-room-ready')).not.toBeNull();
  expect(row?.querySelector('.classic-room-name')?.textContent).toBe(
    'CPU (Pro)'
  );
  expect(row?.querySelector('.classic-room-stat')).toBeNull();
  host.container.querySelector<HTMLButtonElement>('[data-remove-cpu]')?.click();
  expect(removed).toBe(1);
  const guest = renderGame(() => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={[{ ...roomFixtureCpu, remove: undefined }]}
    />
  ));
  expect(guest.container.querySelector('[data-remove-cpu]')).toBeNull();
});

test('a bare card shows the name and the badge only (the Rank screen hover card)', () => {
  const view = renderGame(() => (
    <RoomTeamRoster
      cardArtSrc={roomCardArt}
      readyArtSrc={roomReadyArt}
      players={[
        {
          ...roomFixtureCpu,
          bare: true,
          cpu: false,
          host: true,
          nickname: 'tester',
          ranking: '7',
          remove: undefined
        }
      ]}
    />
  ));
  const row = view.container.querySelector('.classic-room-player');
  expect(row?.querySelector('.classic-room-name')?.textContent).toBe(
    '@ tester'
  );
  expect(row?.querySelector('.classic-room-rank')).not.toBeNull();
  expect(row?.querySelector('.classic-room-ready')).toBeNull();
  expect(row?.querySelector('.classic-room-ranking')).toBeNull();
  expect(row?.querySelector('.classic-room-stat')).toBeNull();
});
