import { expect, test } from 'bun:test';

import {
  DEFAULT_ATTRIBUTES,
  isAttributes,
  isRoomProfile
} from './classic-room.ts';

test('INV-NET-008 isAttributes accepts only exact in-range integer allocations summing to 400', () => {
  // spec: docs/specs/game/player-attributes.md#validation
  expect(isAttributes(DEFAULT_ATTRIBUTES)).toBe(true);
  expect(isAttributes({ dx: 50, ht: 100, iq: 50, st: 200 })).toBe(true);
  for (const bad of [
    { dx: 0, ht: 0, iq: 0, st: 400 },
    { dx: 101, ht: 100, iq: 100, st: 100 },
    { dx: 99, ht: 100, iq: 100, st: 100 },
    { dx: 99, ht: 50, iq: 50, st: 201 },
    { dx: 151, ht: 100, iq: 100, st: 49 },
    { dx: 99.5, ht: 100, iq: 100.5, st: 100 },
    { dx: '100', ht: 100, iq: 100, st: 100 },
    { dx: 100n, ht: 100, iq: 100, st: 100 },
    { dx: Number.NaN, ht: 100, iq: 100, st: 100 },
    { dx: Infinity, ht: 100, iq: 100, st: 100 },
    { dx: 100, ht: 100, st: 200 },
    { dx: 100, ht: 100, iq: 100, st: 100, xp: 0 },
    null,
    undefined,
    [100, 100, 100, 100]
  ])
    expect(isAttributes(bad)).toBe(false);
});

test('isRoomProfile requires valid attributes', () => {
  const base = { botDef: 'Bot01Shape', items: [], team: 1 };
  expect(isRoomProfile({ ...base, attributes: DEFAULT_ATTRIBUTES })).toBe(true);
  expect(isRoomProfile(base)).toBe(false);
  expect(
    isRoomProfile({ ...base, attributes: { dx: 0, ht: 0, iq: 0, st: 400 } })
  ).toBe(false);
});
