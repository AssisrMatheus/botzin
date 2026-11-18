// T-213: the `?items=` choice of a dev match.
import { expect, test } from 'bun:test';

import { hotSeatSetup } from '../scenes/match/sim/match-setup.ts';
import {
  chooseItems,
  chosenItems,
  DEFAULT_ITEMS,
  parseItems
} from './items.ts';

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

  chooseItems(['AssaultRifle', 'SingleCannon']);

  try {
    const setup = hotSeatSetup('world_1', [1, 2]);

    expect(setup.clients.map((client) => client.items)).toEqual([
      ['AssaultRifle', 'SingleCannon'],
      ['AssaultRifle', 'SingleCannon']
    ]);
  } finally {
    chooseItems(DEFAULT_ITEMS);
  }

  expect(chosenItems()).toEqual(DEFAULT_ITEMS);
});
