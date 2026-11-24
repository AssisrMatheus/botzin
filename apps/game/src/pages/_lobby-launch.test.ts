import { createRoomCredentials } from '@botzin/transport/room-url';
import { expect, test } from 'bun:test';

import type { LobbyLaunch } from '../lobby-network/client.ts';
import type { MenuCatalog } from '../shell/lobby/catalog.ts';

import { missionTypeOf } from '../scenes/match/sim/difficulty.ts';
import { hotSeatSetup } from '../scenes/match/sim/match-setup.ts';
import { lobbyMatchUrl, practiceUrl } from './_lobby-launch.ts';
import { matchParamsFromUrl } from './_page-params.ts';

const href = 'https://example.test/br/?host&debug';
const catalog = {
  bots: [
    { definition: 'BotG201Shape', generation: 2, id: 'first', label: 'First' },
    { definition: 'BotG202Shape', generation: 2, id: 'second', label: 'Second' }
  ] as const,
  maps: [{ id: 'world_1', name: 'World 1' }]
} satisfies MenuCatalog;

/** Builds the agreed slots with a shuffled wire roster. */
const assignment = (): LobbyLaunch => ({
  ...createRoomCredentials(),
  map: 'world_1',
  relayUrl: 'wss://example.test',
  roster: [3, 1, 2, 0].map((slot) => ({
    bot: slot % 2 === 0 ? 'first' : 'second',
    id: String(slot),
    nickname: String(slot),
    slot,
    team: slot < 2 ? 0 : 1
  })),
  slot: 3,
  teamSize: 2
});

// spec: docs/specs/networking/lobby.md#room-key-agreement
test('the assigned slot owns the matching bot and team after URL round-trip', () => {
  const launch = assignment();
  const url = new URL(lobbyMatchUrl(href, catalog, launch, 'dev'));
  const match = matchParamsFromUrl(url);
  const { botsPerPlayer, difficulty, items, roster, seed } = match.setup;
  const setup = hotSeatSetup(
    match.map,
    seed,
    botsPerPlayer,
    missionTypeOf(difficulty),
    undefined,
    items,
    match.setup.turnTimeMs,
    match.setup.windEnabled,
    roster
  );

  expect(url.pathname).toBe('/br/');
  expect(url.searchParams.has('debug')).toBe(false);
  expect(url.search.includes(launch.secret)).toBe(false);
  expect(url.hash.length > 1).toBe(true);
  expect(match.room?.slot).toBe(3);
  expect(match.room?.relay).toBe(launch.relayUrl);
  expect(
    setup.clients.map(({ botDef, id, team }) => [id, team, botDef])
  ).toEqual([
    [0, 1, 'BotG201Shape'],
    [1, 1, 'BotG202Shape'],
    [2, 2, 'BotG201Shape'],
    [3, 2, 'BotG202Shape']
  ]);
});

test('launch refuses duplicate seats and inconsistent teams', () => {
  const launch = assignment();
  const duplicate = launch.roster.map((member) => ({ ...member, slot: 0 }));
  const wrongTeam = launch.roster.map((member) => ({
    ...member,
    team: 0 as const
  }));

  expect(() =>
    lobbyMatchUrl(href, catalog, { ...launch, roster: duplicate }, 'dev')
  ).toThrow('Invalid match roster');
  expect(() =>
    lobbyMatchUrl(href, catalog, { ...launch, roster: wrongTeam }, 'dev')
  ).toThrow('Invalid match roster');
});

test('practice clears the previous room and keeps the chosen bot generation', () => {
  const launch = assignment();
  const matchUrl = lobbyMatchUrl(href, catalog, launch, 'dev');
  const url = new URL(practiceUrl(matchUrl, 'world_1', catalog.bots[1], 'dev'));
  const match = matchParamsFromUrl(url);

  expect(url.hash === '').toBe(true);
  expect(match.room).toBeNull();
  expect(match.setup.difficulty).toBe('g2');
  expect(match.setup.roster).toEqual(['BotG202Shape']);
});
