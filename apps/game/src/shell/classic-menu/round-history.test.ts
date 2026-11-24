// spec: docs/specs/ui/classic-menu.md#local-player-profiles
import { expect, test } from 'bun:test';

import type { MatchHud, NetHud } from '../game-bus.ts';

import { confirmedResult, roundHistory } from './round-history.ts';

/** Sim-provided local and remote scoreboard entries, including the original's signed score. */
const clients: MatchHud['clients'] = [
  {
    connected: true,
    id: 0,
    isAdmin: true,
    kills: 1,
    name: 'Guest',
    numPlayers: 1,
    order: 0,
    score: 2,
    team: 1
  },
  {
    connected: true,
    id: 1,
    isAdmin: false,
    kills: 0,
    name: 'Visitante',
    numPlayers: 1,
    order: 1,
    score: -2,
    team: 2
  }
];
const net = {
  client: 1,
  confirmedTick: 9,
  desync: false,
  status: 'playing'
} as const satisfies Partial<NetHud>;
const over = { clients, phase: 'over', tick: 10 } as const;
const firstRound = 'a'.repeat(32);

test('an interrupted or speculative round cannot become a completed scoreboard', () => {
  const confirm = confirmedResult();
  expect(confirm(over, net)).toBeNull();
  expect(
    confirm({ ...over, phase: 'active' }, { ...net, confirmedTick: 10 })
  ).toBeNull();
  expect(
    confirm({ ...over, tick: 11 }, { ...net, confirmedTick: 10 })
  ).toBeNull();
  expect(confirm(over, { ...net, confirmedTick: 20, desync: true })).toBeNull();
  expect(
    confirm(over, { ...net, confirmedTick: 20, status: 'left' })
  ).toBeNull();
  expect(confirm(over, null)).toBeNull();
  expect(confirm(null, net)).toBeNull();
});

test('a correction replaces the predicted score before saving the confirmed rows', () => {
  const confirm = confirmedResult();
  expect(confirm(over, net)).toBeNull();
  const corrected = clients.map((p) => ({ ...p, score: p.score + 2 }));
  expect(
    confirm(
      { ...over, clients: corrected, tick: 12 },
      { ...net, confirmedTick: 10 }
    )
  ).toBeNull();
  const result = confirm(
    { ...over, clients: corrected, tick: 13 },
    { ...net, confirmedTick: 12 }
  );
  expect(result).toEqual({
    localSeat: 1,
    rows: [
      { id: 0, kills: 1, name: 'Guest', score: 4, team: 1 },
      { id: 1, kills: 0, name: 'Visitante', score: 0, team: 2 }
    ]
  });
});

test('completed scoreboards survive reload exactly once and remain independent per profile', () => {
  let stored = '';
  /** Each open reconstructs the profile from its persisted JSON. */
  const open = () =>
    roundHistory(
      () => stored || null,
      (value) => {
        stored = value;
      }
    );
  const result = confirmedResult()(over, { ...net, confirmedTick: 10 });
  if (!result) throw Error('expected confirmed scores');
  open().save({ ...result, round: firstRound });
  const initial = stored;
  open().save({ ...result, localSeat: 0, round: firstRound });
  expect(stored).toBe(initial);
  expect(open().find(firstRound)).toEqual({ ...result, round: firstRound });
  expect(
    roundHistory(
      () => null,
      () => undefined
    ).find(firstRound)
  ).toBeUndefined();
  for (let i = 0; i < 32; i++)
    open().save({ ...result, round: i.toString(16).padStart(32, '0') });
  expect(open().find(firstRound)).toBeUndefined();
  expect(JSON.parse(stored)).toHaveLength(32);
});

test('malformed data and unavailable storage leave results usable in memory', () => {
  const history = roundHistory(
    () => '[{"round":"bad","rows":[]}]',
    () => {
      throw Error('Quota exceeded');
    }
  );
  expect(history.find('bad')).toBeUndefined();
  const result = confirmedResult()(over, { ...net, confirmedTick: 10 });
  if (!result) throw Error('expected confirmed scores');
  history.save({ ...result, round: firstRound });
  expect(history.find(firstRound)).toEqual({ ...result, round: firstRound });
});

test('all ten seats survive scoreboard persistence with the local seat among them', () => {
  let stored = '';
  /** Reopens the history for this profile. */
  const open = () =>
    roundHistory(
      () => stored || null,
      (value) => {
        stored = value;
      }
    );
  const rows = Array.from({ length: 10 }, (_, id) => ({
    id,
    kills: id,
    name: 'Player ' + String(id),
    score: id,
    team: (id % 2) + 1
  }));
  const record = { localSeat: 9, round: firstRound, rows };
  open().save(record);
  expect(open().find(firstRound)).toEqual(record);
  const malformed = {
    ...record,
    round: 'b'.repeat(32),
    rows: [
      ...rows.slice(0, 9),
      { id: 0, kills: 0, name: 'Duplicate', score: 0, team: 1 }
    ]
  };
  open().save(malformed);
  expect(open().find(malformed.round)).toBeUndefined();
});
