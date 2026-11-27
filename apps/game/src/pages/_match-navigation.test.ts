// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
import { expect, test } from 'bun:test';

import { roundSigner, roundVerifier } from '../classic-network/round-proof.ts';
import { matchAddress, readMatchEntry } from './_match-navigation.ts';
import { prepareAdmission, watchLink } from './_spectator-link.ts';

test('a spectator link omits the private match setup and restores it for the original player', async () => {
  const setup = new URL(
    'https://game.test/br?version=v&match=round&map=world_1&bots=2&turn=21&wind=0&roster=Bot01Shape&preset=modern#r=round&s=secret'
  );
  const page = {} as Window;
  await prepareAdmission(page, 'round');
  const address = matchAddress(setup, page);
  expect(address.search).toBe('?version=v&match=round');
  expect(address.hash).toMatch(/^#watch=[0-9a-f]{64}$/u);
  expect(matchAddress(setup, page).hash).toBe(address.hash);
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
  setup.searchParams.set('relay', '/classic-relay');
  const managed = matchAddress(setup, page);
  expect(managed.search).toBe(address.search);
  expect(watchLink(managed)?.relay).toBe('/classic-relay');
  expect(watchLink(managed)?.key).toBe(watchLink(address)?.key);
});

// spec: docs/specs/networking/classic-directory.md#live-spectators
test('watch links require the round and the complete watch-only capability', () => {
  const key = 'af'.repeat(32);
  expect(watchLink({ hash: '#watch=' + key, search: '?match=a' })).toEqual({
    key,
    round: 'a'
  });
  for (const hash of [
    '#watch=a',
    '#r=a&s=' + key,
    '#watch=' + key.toUpperCase()
  ])
    expect(watchLink({ hash, search: '?match=a' })).toBeNull();
  expect(watchLink({ hash: '#watch=' + key, search: '' })).toBeNull();
});

// spec: docs/specs/networking/classic-directory.md#live-spectators
test('admitted peers derive the same public invitation and can prove their player role', async () => {
  const secret = 'a1'.repeat(32);
  const first = await prepareAdmission({} as Window, 'a', secret);
  const second = await prepareAdmission({} as Window, 'a', secret);
  expect(first.key).toBe(second.key);
  expect(first.key).not.toBe(secret);
  const data = new TextEncoder().encode('peer challenge');
  const signature = await crypto.subtle.sign(
    'Ed25519',
    await roundSigner(secret),
    data
  );
  expect(
    await crypto.subtle.verify(
      'Ed25519',
      await roundVerifier(first.key),
      signature,
      data
    )
  ).toBe(true);
  expect(
    await crypto.subtle.verify(
      'Ed25519',
      await roundVerifier(first.key),
      await crypto.subtle.sign('Ed25519', await roundSigner(first.key), data),
      data
    )
  ).toBe(false);
});
