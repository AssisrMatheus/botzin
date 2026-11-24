import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { afterEach, describe, expect, test } from 'bun:test';

import content from '../../../../packages/game-schema/fixtures/content.mvp.json';
import { readPageParams } from '../pages/_page-params.ts';
import { createClassicNetwork } from './client.ts';

const VERSIONS = { assets: 'dev', client: 'dev', sim: 'dev' };
const SETTINGS = {
  bots: 1,
  channel: 1,
  map: 'world_1',
  turnSeconds: 15,
  wind: true
};
const HOST_KIT = { botDef: 'Bot01Shape', items: ['SingleCannon'], team: 1 };
const GUEST_KIT = { botDef: 'Bot01Shape', items: ['SingleCannon'], team: 2 };

/** Creates an isolated in-memory Storage implementation for one browser tab. */
const memoryStorage = () => {
  const entries = new Map<string, string>();
  return {
    /** Reads a stored membership entry. */
    getItem: (key: string) => entries.get(key) ?? null,
    /** Clears a stored membership entry. */
    removeItem: (key: string) => {
      entries.delete(key);
    },
    /** Persists a membership entry. */
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    }
  };
};

const originalFetch = globalThis.fetch;

/** Routes directory POSTs to an in-memory shard and capability reads to the MVP fixture. */
const stubDirectoryFetch = (rooms: Rooms) => {
  const channels: Channels = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.endsWith('/content.json')) {
      return Promise.resolve(
        new Response(JSON.stringify(content), {
          headers: { 'content-type': 'application/json' },
          status: 200
        })
      );
    }
    return directoryRequest(new Request(url, init), (change) =>
      Promise.resolve(change(rooms, channels))
    );
  }) as typeof fetch;
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
describe('classic network sandbox room lifecycle and match URL construction', () => {
  test('sandbox rooms pass type=sandbox on both peers across start and rematch', async () => {
    const rooms: Rooms = [];
    stubDirectoryFetch(rooms);

    const host = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: memoryStorage(),
      versions: VERSIONS
    });
    const guest = createClassicNetwork({
      href: 'https://botzin.test/br/',
      storage: memoryStorage(),
      versions: VERSIONS
    });

    const created = await host.create(
      'Sandbox Arena',
      '',
      'Host',
      SETTINGS,
      HOST_KIT,
      'sandbox'
    );
    expect(created.mode).toBe('sandbox');

    const listed = await guest.list(1);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: created.id,
      mode: 'sandbox',
      name: 'Sandbox Arena'
    });

    const mismatched = await guest
      .join(created.id, '', 'Guest', GUEST_KIT, 'normal')
      .then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : '')
      );
    expect(mismatched).toBe('Admission refused');

    const joined = await guest.join(
      created.id,
      '',
      'Guest',
      GUEST_KIT,
      'sandbox'
    );
    expect(joined.mode).toBe('sandbox');

    await host.ready(true);
    await guest.ready(true);
    const hostLaunch = await host.start();
    const guestLaunch = await guest.poll();

    expect(hostLaunch.mode).toBe('sandbox');
    expect(guestLaunch?.mode).toBe('sandbox');
    expect(hostLaunch.matchUrl).toBeTruthy();
    expect(guestLaunch?.matchUrl).toBeTruthy();

    const hostUrl = new URL(hostLaunch.matchUrl ?? '');
    const guestUrl = new URL(guestLaunch?.matchUrl ?? '');
    expect(hostUrl.searchParams.get('type')).toBe('sandbox');
    expect(guestUrl.searchParams.get('type')).toBe('sandbox');
    expect(hostUrl.searchParams.get('slot')).toBe('0');
    expect(guestUrl.searchParams.get('slot')).toBe('1');
    expect(hostUrl.hash).toBe(guestUrl.hash);
    expect(readPageParams(hostUrl).match?.type).toBe('sandbox');
    expect(readPageParams(guestUrl).match?.type).toBe('sandbox');

    // Return to lobby and start a second round: mode stays sandbox with a fresh round secret.
    const hostReturned = await host.rematch();
    const guestReturned = await guest.rematch();
    expect(hostReturned.mode).toBe('sandbox');
    expect(guestReturned.mode).toBe('sandbox');
    expect(hostReturned.phase).toBe('room');
    expect(guestReturned.phase).toBe('room');

    await host.ready(true);
    await guest.ready(true);
    const secondHost = await host.start();
    const secondGuest = await guest.poll();
    const secondHostUrl = new URL(secondHost.matchUrl ?? '');
    const secondGuestUrl = new URL(secondGuest?.matchUrl ?? '');

    expect(secondHostUrl.hash).not.toBe(hostUrl.hash);
    expect(secondHostUrl.hash).toBe(secondGuestUrl.hash);
    expect(secondHostUrl.searchParams.get('type')).toBe('sandbox');
    expect(secondGuestUrl.searchParams.get('type')).toBe('sandbox');
  });

  test('normal rooms omit type=sandbox even if the landing URL carried it', async () => {
    const rooms: Rooms = [];
    stubDirectoryFetch(rooms);

    const host = createClassicNetwork({
      href: 'https://botzin.test/en/?type=sandbox',
      storage: memoryStorage(),
      versions: VERSIONS
    });
    const guest = createClassicNetwork({
      href: 'https://botzin.test/br/?type=sandbox',
      storage: memoryStorage(),
      versions: VERSIONS
    });

    const created = await host.create(
      'Normal Match',
      '',
      'Host',
      SETTINGS,
      HOST_KIT
    );
    expect(created.mode).toBe('normal');
    await guest.join(created.id, '', 'Guest', GUEST_KIT);
    await host.ready(true);
    await guest.ready(true);
    const hostLaunch = await host.start();
    const guestLaunch = await guest.poll();

    const hostUrl = new URL(hostLaunch.matchUrl ?? '');
    const guestUrl = new URL(guestLaunch?.matchUrl ?? '');
    expect(hostUrl.searchParams.get('type')).toBeNull();
    expect(guestUrl.searchParams.get('type')).toBeNull();
    expect(readPageParams(hostUrl).match?.type).toBeUndefined();
    expect(readPageParams(guestUrl).match?.type).toBeUndefined();
  });
});

test('a rename updates only the authenticated seat, invalidates votes, and freezes at launch', async () => {
  stubDirectoryFetch([]);
  /** Creates a browser adapter with an independent admission identity. */
  const newTab = () =>
    createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: memoryStorage(),
      versions: VERSIONS
    });
  const host = newTab();
  const guest = newTab();
  const created = await host.create(
    'Nickname test',
    '',
    'Host',
    SETTINGS,
    HOST_KIT
  );
  await guest.join(created.id, '', 'Guest', GUEST_KIT);
  await host.ready(true);
  await guest.ready(true);
  const renamed = await guest.rename('  Piloto  ');
  expect(
    renamed.players.map(({ nickname, ready }) => [nickname, ready])
  ).toEqual([
    ['Host', false],
    ['Piloto', false]
  ]);
  expect((await host.poll())?.players).toEqual(renamed.players);
  expect((await guest.say('Oi!')).messages.at(-1)?.nickname).toBe('Piloto');
  await host.ready(true);
  await guest.ready(true);
  expect(
    (await guest.rename('Piloto')).players.every(({ ready }) => ready)
  ).toBe(true);
  const match = await host.start();
  expect(new URL(match.matchUrl ?? '').searchParams.get('roster')).toContain(
    'Piloto'
  );
  expect(
    await guest.rename('Again').catch((error: unknown) => error)
  ).toBeInstanceOf(Error);
  expect((await host.poll())?.players[1]?.nickname).toBe('Piloto');
});
