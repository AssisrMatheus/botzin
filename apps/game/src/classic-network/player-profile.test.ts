// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
import { expect, test } from 'bun:test';

import {
  guestNickname,
  leasePlayerProfile,
  normalizedGuestNickname,
  playerIdentityValue,
  setGuestNickname
} from './player-profile.ts';
import { membershipKey } from './tab.ts';

/** Two fake tab stores share only the durable data unless the test explicitly duplicates the session. */
const store = (values = new Map<string, string>()) => ({
  /** Reads a present key. */
  getItem: (key: string) => values.get(key) ?? null,
  /** Writes a single key synchronously like browser storage. */
  setItem: (key: string, value: string) => {
    values.set(key, value);
  },
  values
});

/** Deterministic stand-in for an origin-wide, exclusive ifAvailable Web Lock. */
function claims() {
  const held = new Set<string>();
  return (key: string) => {
    if (held.has(key)) return Promise.resolve(undefined);
    held.add(key);
    return Promise.resolve(() => {
      held.delete(key);
    });
  };
}

test('reload, reopen, concurrent tabs and copied room sessions select the right durable players', async () => {
  const localStorage = store();
  const primary = { localStorage, name: '', sessionStorage: store() };
  const claim = claims();
  const first = await leasePlayerProfile(primary, claim);
  expect(setGuestNickname(primary, '  João  ')).toBe(true);
  expect(guestNickname(primary, 'Guest')).toBe('João');
  expect(setGuestNickname(primary, 'João\u0007')).toBe(false);
  expect(guestNickname(primary, 'Guest')).toBe('João');
  const roomKey = membershipKey(primary);
  primary.sessionStorage.setItem(roomKey, 'private-seat');
  const duplicate = {
    localStorage,
    name: primary.name,
    sessionStorage: store(new Map(primary.sessionStorage.values))
  };
  const second = await leasePlayerProfile(duplicate, claim);
  expect(first.id).not.toBe(second.id);
  expect(guestNickname(duplicate, 'Guest')).not.toBe('João');
  expect(setGuestNickname(duplicate, 'Maria')).toBe(true);
  expect(duplicate.sessionStorage.getItem(membershipKey(duplicate))).toBeNull();

  first.release();
  second.release();
  const reloaded = await leasePlayerProfile(duplicate, claim);
  // The second tab keeps its identity when the first slot becomes free during reload.
  expect(reloaded.id).toBe(second.id);
  expect(guestNickname(duplicate, 'Guest')).toBe('Maria');
  const returning = { localStorage, name: '', sessionStorage: store() };
  const reopened = await leasePlayerProfile(returning, claim);
  expect(guestNickname(returning, 'Visitante')).toBe('João');
  expect(reopened.id).toBe(first.id);
  reopened.release();
  reloaded.release();
});

test('unavailable storage and failed lock access leave the tab with an isolated profile', async () => {
  const unavailable = {
    /** Simulates a restricted storage policy. */
    getItem: () => {
      throw new Error('Storage disabled');
    },
    /** Simulates a restricted storage policy. */
    setItem: () => {
      throw new Error('Storage disabled');
    }
  };
  const tab = {
    localStorage: unavailable,
    name: '',
    sessionStorage: unavailable
  };
  const first = await leasePlayerProfile(tab, () =>
    Promise.reject(new Error('SecurityError'))
  );
  const reloaded = await leasePlayerProfile(tab);
  expect(reloaded.id).toBe(first.id);
  let created = 0;
  /** The same document can reopen its contacts panel while storage is disabled. */
  const credential = () =>
    playerIdentityValue(
      tab,
      'buddy',
      'session-buddy',
      () => String(++created),
      Boolean
    );
  expect(credential()).toBe(credential());
  expect(created).toBe(1);
  expect((await leasePlayerProfile({ ...tab, name: '' })).id).not.toBe(
    first.id
  );
});

test('nickname validation trims while respecting both simulation and directory bounds', () => {
  expect(normalizedGuestNickname('  Jogador  ')).toBe('Jogador');
  expect(normalizedGuestNickname('a'.repeat(32))).toHaveLength(32);
  for (const value of [' ', 'a'.repeat(33), 'abc\ndef', '😀'.repeat(17)]) {
    expect(normalizedGuestNickname(value)).toBeUndefined();
  }
});
