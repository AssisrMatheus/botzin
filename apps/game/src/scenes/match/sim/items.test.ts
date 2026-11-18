// T-213: the `?items=` choice of a dev match.
import { expect, test } from 'bun:test';

import { DEFAULT_ITEMS, parseItems } from './items.ts';
import { hotSeatSetup } from './match-setup.ts';

test('absent or unusable items give SingleCannon only', () => {
  expect(parseItems(null)).toEqual(DEFAULT_ITEMS);
  expect(parseItems('')).toEqual(DEFAULT_ITEMS);
  expect(parseItems('../x,,')).toEqual(DEFAULT_ITEMS);
});

test('the listed items keep their order and reach every client of the setup', () => {
  expect(parseItems('AssaultRifle, SingleCannon')).toEqual([
    'AssaultRifle',
    'SingleCannon'
  ]);

  const setup = hotSeatSetup('world_1', [1, 2], 1, 1, undefined, [
    'AssaultRifle',
    'SingleCannon'
  ]);

  expect(setup.clients.map((client) => client.items)).toEqual([
    ['AssaultRifle', 'SingleCannon'],
    ['AssaultRifle', 'SingleCannon']
  ]);
});

test('a setup given no items equips the default, whatever an earlier setup was given', () => {
  expect(
    hotSeatSetup('world_1', [1, 2]).clients.map((client) => client.items)
  ).toEqual([DEFAULT_ITEMS, DEFAULT_ITEMS]);
});
