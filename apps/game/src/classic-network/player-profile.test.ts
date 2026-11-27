// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
import { expect, test } from 'bun:test';

import {
  activePlayerProfileId,
  guestNickname,
  hasRoundSeat,
  leasePlayerProfile,
  normalizedGuestNickname,
  playerIdentityValue,
  setGuestNickname
} from './player-profile.ts';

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

/** Each new claimant takes the same lock and displaces the previous owner. */
function claims() {
  let held: (() => void) | undefined;
  return (_key: string, moved: () => void) => {
    held?.();
    held = moved;
    return Promise.resolve(() => {
      if (held === moved) held = undefined;
    });
  };
}

test('the new tab takes over the same profile and only its lease stays active', async () => {
  const localStorage = store();
  const primary = { localStorage, name: '', sessionStorage: store() };
  const other = { localStorage, name: '', sessionStorage: store() };
  const claim = claims();
  let stopped = false;
  const first = await leasePlayerProfile(primary, claim, () => {
    stopped = true;
  });
  expect(setGuestNickname(primary, '  João  ')).toBe(true);
  const second = await leasePlayerProfile(other, claim);
  expect(stopped).toBe(true);
  expect(second.id).toBe(first.id);
  expect(activePlayerProfileId(primary)).toBeUndefined();
  first.release();
  expect(activePlayerProfileId(other)).toBe(first.id);
  expect(guestNickname(other, 'Guest')).toBe('João');
  second.release();
  expect(activePlayerProfileId(other)).toBeUndefined();
});

test('two independent browser profiles acquire distinct durable profiles without colliding', async () => {
  const playerOne = {
    localStorage: store(),
    name: '',
    sessionStorage: store()
  };
  const playerTwo = {
    localStorage: store(),
    name: '',
    sessionStorage: store()
  };
  const leaseOne = await leasePlayerProfile(playerOne, claims());
  const leaseTwo = await leasePlayerProfile(playerTwo, claims());

  expect(leaseOne.id).not.toBe(leaseTwo.id);
  expect(setGuestNickname(playerOne, 'Alpha')).toBe(true);
  expect(setGuestNickname(playerTwo, 'Bravo')).toBe(true);
  expect(guestNickname(playerOne, 'Guest')).toBe('Alpha');
  expect(guestNickname(playerTwo, 'Guest')).toBe('Bravo');

  leaseOne.release();
  leaseTwo.release();
});

test('unavailable storage preserves a leased profile and denied lock access prevents boot', async () => {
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
  const denied = await leasePlayerProfile(tab, () =>
    Promise.reject(new Error('SecurityError'))
  ).catch((error: unknown) => error);
  expect(denied).toBeInstanceOf(Error);
  const claim = claims();
  const first = await leasePlayerProfile(tab, claim);
  first.release();
  const reloaded = await leasePlayerProfile(tab, claim);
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
  const second = await leasePlayerProfile({ ...tab, name: '' }, claims());
  expect(second.id).not.toBe(first.id);
});

test('nickname validation trims while respecting both simulation and directory bounds', () => {
  expect(normalizedGuestNickname('  Jogador  ')).toBe('Jogador');
  expect(normalizedGuestNickname('a'.repeat(32))).toHaveLength(32);
  for (const value of [' ', 'a'.repeat(33), 'abc\ndef', '😀'.repeat(17)]) {
    expect(normalizedGuestNickname(value)).toBeUndefined();
  }
});

// spec: docs/specs/networking/classic-directory.md#live-spectators
test('a shared link resumes only its original seat, without transferring the lease to a spectator', async () => {
  const localStorage = store();
  const player = { localStorage, name: '', sessionStorage: store() };
  const otherTab = { localStorage, name: '', sessionStorage: store() };
  const lease = await leasePlayerProfile(player, claims());
  const room = 'botzin.player.v1.' + lease.id + '.room';
  localStorage.setItem(
    room,
    JSON.stringify({ launch: 'first', token: 'seat' })
  );
  expect(
    await hasRoundSeat({ ...otherTab, localStorage: store() }, 'first')
  ).toBe(false);
  expect(otherTab.name).toBe('');
  expect(await hasRoundSeat(otherTab, 'first')).toBe(true);
  expect(await hasRoundSeat(otherTab, 'second')).toBe(false);
  expect(activePlayerProfileId(otherTab)).toBeUndefined();
  expect(activePlayerProfileId(player)).toBe(lease.id);
  localStorage.setItem(
    room,
    JSON.stringify({ id: 'lobby', launch: null, token: 'seat' })
  );
  expect(
    await hasRoundSeat(otherTab, 'second', () => Promise.resolve('second'))
  ).toBe(true);
  expect(
    await hasRoundSeat(otherTab, 'elsewhere', () => Promise.resolve('second'))
  ).toBe(false);
  localStorage.setItem(room, '');
  expect(await hasRoundSeat(otherTab, 'first')).toBe(false);
  lease.release();
});
