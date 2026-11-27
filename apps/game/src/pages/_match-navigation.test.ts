// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
import { expect, test } from 'bun:test';

import { matchAddress, readMatchEntry } from './_match-navigation.ts';

test('a public match link carries only its pin and round; copying it does not confer the private setup', () => {
  const setup = new URL(
    'https://game.test/br?version=v&match=round&map=world_1&bots=2&turn=21&wind=0&roster=Bot01Shape&preset=modern#r=round&s=secret'
  );
  const address = matchAddress(setup);
  expect(address.href).toBe('https://game.test/br?version=v&match=round');
  expect(readMatchEntry(address, null).match).toBeNull();
  const restored = readMatchEntry(address, {
    matchId: 'round',
    setupHash: setup.hash,
    setupSearch: setup.search
  });
  expect(restored.match?.setup.turnTimeMs).toBe(21000);
  expect(restored.match?.setup.windEnabled).toBe(false);
  expect(restored.match?.room?.fragment).toBe(setup.hash);
  expect(restored.search).toBe(address.search);
});
