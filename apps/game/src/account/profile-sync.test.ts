// spec: docs/specs/networking/accounts.md#profile
import { describe, expect, test } from 'bun:test';

import type {
  AccountApi,
  AccountFields,
  AccountResult
} from './account-api.ts';

import {
  ACCOUNT_USER_KEY,
  applyAccountFields,
  bootAccount,
  followProfileWrites,
  readProfileFields,
  type SyncStorage
} from './profile-sync.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const PREFIX = `botzin.player.v1.${ID}.`;
/** The account core's rule for these tests: every field but the device-only ones. */
const synced = (field: string) =>
  field !== 'room' && field !== 'avatar.recovery';

/** An in-memory `Storage`. */
const memory = (
  entries: Record<string, string> = {}
): SyncStorage & {
  readonly map: Map<string, string>;
} => {
  const map = new Map(Object.entries(entries));
  return {
    /** Reads one stored value. */
    getItem: (key) => map.get(key) ?? null,
    /** Returns the key at a position. */
    key: (index) => [...map.keys()][index] ?? null,
    /** Counts the stored values. */
    get length() {
      return map.size;
    },
    map,
    /** Removes one stored value. */
    removeItem: (key) => {
      map.delete(key);
    },
    /** Stores one value. */
    setItem: (key, value) => {
      map.set(key, value);
    }
  };
};

/** A fake account client that records PATCH bodies and serves one profile. */
const fakeApi = (options: {
  readonly patch?: AccountResult<number>['kind'];
  readonly profile?: AccountResult<{ fields: AccountFields; revision: number }>;
}) => {
  const patches: { remove: readonly string[]; set: AccountFields }[] = [];
  const api = {
    /** Records the PATCH body and answers as configured. */
    patchProfile: (set: AccountFields, remove: readonly string[]) => {
      patches.push({ remove, set });
      return Promise.resolve(
        options.patch === 'offline'
          ? ({ kind: 'offline' } as const)
          : options.patch === 'unauthorized'
            ? ({ kind: 'unauthorized' } as const)
            : ({ kind: 'ok', value: patches.length } as const)
      );
    },
    /** Answers the configured profile. */
    profile: () =>
      Promise.resolve(options.profile ?? ({ kind: 'offline' } as const))
  } as unknown as AccountApi;
  return { api, patches };
};

describe('profile fields', () => {
  test('the account owns every field of the profile but the device-only ones, including unknown future fields', () => {
    const storage = memory({
      'botzin.player.v1.other.nickname': 'x',
      [PREFIX + 'avatar']: 'a',
      [PREFIX + 'avatar.recovery']: 'r',
      [PREFIX + 'future.field']: 'f',
      [PREFIX + 'nickname']: 'Ze',
      [PREFIX + 'room']: 'seat'
    });
    expect(readProfileFields(storage, ID, synced)).toEqual({
      avatar: 'a',
      'future.field': 'f',
      nickname: 'Ze'
    });
  });

  test('logging in replaces every local field with the account and removes the ones it lacks', () => {
    const storage = memory({
      [PREFIX + 'graphics']: 'local',
      [PREFIX + 'keyboard']: 'local',
      [PREFIX + 'nickname']: 'Guest-1',
      [PREFIX + 'room']: 'seat'
    });
    applyAccountFields(
      storage,
      ID,
      { avatar: 'account', nickname: 'Member' },
      synced
    );
    expect(Object.fromEntries(storage.map)).toEqual({
      [PREFIX + 'avatar']: 'account',
      [PREFIX + 'nickname']: 'Member',
      [PREFIX + 'room']: 'seat'
    });
  });
});

describe('boot', () => {
  test('a guest stays a guest without asking the service', async () => {
    const { api, patches } = fakeApi({});
    expect(
      await bootAccount({
        api,
        profileId: ID,
        storage: memory(),
        synced,
        timeoutMs: 10
      })
    ).toEqual({ kind: 'guest' });
    expect(patches).toEqual([]);
  });

  test('a member takes the account profile', async () => {
    const storage = memory({
      [ACCOUNT_USER_KEY]: 'ze',
      [PREFIX + 'nickname']: 'Old'
    });
    const { api } = fakeApi({
      profile: {
        kind: 'ok',
        value: { fields: { nickname: 'New' }, revision: 3 }
      }
    });
    expect(
      await bootAccount({ api, profileId: ID, storage, synced, timeoutMs: 10 })
    ).toEqual({ kind: 'member', username: 'ze' });
    expect(storage.getItem(PREFIX + 'nickname')).toBe('New');
  });

  test('an ended session turns the browser back into a guest and keeps the local copy', async () => {
    const storage = memory({
      [ACCOUNT_USER_KEY]: 'ze',
      [PREFIX + 'nickname']: 'Old'
    });
    const { api } = fakeApi({ profile: { kind: 'unauthorized' } });
    expect(
      await bootAccount({ api, profileId: ID, storage, synced, timeoutMs: 10 })
    ).toEqual({ kind: 'guest' });
    expect(storage.getItem(ACCOUNT_USER_KEY)).toBeNull();
    expect(storage.getItem(PREFIX + 'nickname')).toBe('Old');
  });

  test('an unreachable service leaves the local copy', async () => {
    const storage = memory({
      [ACCOUNT_USER_KEY]: 'ze',
      [PREFIX + 'nickname']: 'Old'
    });
    const { api } = fakeApi({});
    expect(
      await bootAccount({ api, profileId: ID, storage, synced, timeoutMs: 10 })
    ).toEqual({ kind: 'member-offline', username: 'ze' });
    expect(storage.getItem(PREFIX + 'nickname')).toBe('Old');
  });
});

describe('following writes', () => {
  test('a member sends changed and removed fields, never device-only ones; changes made offline go first at boot', async () => {
    const storage = memory({ [ACCOUNT_USER_KEY]: 'ze' });
    const offline = fakeApi({ patch: 'offline' });
    const listeners: ((key: string) => void)[] = [];
    const stop = followProfileWrites({
      api: offline.api,
      /** Ignores the sign-out signal. */
      onSignedOut: () => undefined,
      profileId: ID,
      storage,
      /** Collects the write listener. */
      subscribe: (listener) => {
        listeners.push(listener);
        return () => undefined;
      },
      synced
    });
    storage.setItem(PREFIX + 'nickname', 'Renamed');
    for (const listener of listeners) {
      listener(PREFIX + 'nickname');
      listener(PREFIX + 'room');
      listener(PREFIX + 'gone');
    }
    stop();
    const { api, patches } = fakeApi({
      profile: {
        kind: 'ok',
        value: { fields: { nickname: 'Renamed' }, revision: 2 }
      }
    });
    await bootAccount({ api, profileId: ID, storage, synced, timeoutMs: 10 });
    expect(patches).toEqual([
      { remove: ['gone'], set: { nickname: 'Renamed' } }
    ]);
    expect(storage.getItem(PREFIX + 'nickname')).toBe('Renamed');
  });
});
