import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { decode } from '@botzin/codec/msgpack';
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
const HOST_KIT = {
  attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
  botDef: 'Bot01Shape',
  items: ['SingleCannon'],
  team: 1
};
const GUEST_KIT = {
  attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
  botDef: 'Bot01Shape',
  items: ['SingleCannon'],
  team: 2
};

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

// spec: docs/specs/networking/classic-directory.md#live-spectators
test.each([
  ['', true],
  ['?relay=', false]
] as const)(
  'a hosted Classic room with query "%s" records its transport at creation',
  async (search, expected) => {
    const rooms: Rooms = [];
    stubDirectoryFetch(rooms);
    const previous = process.env.PUBLIC_BOTZIN_CLASSIC_RELAY;
    process.env.PUBLIC_BOTZIN_CLASSIC_RELAY = '/classic-relay';
    try {
      const host = createClassicNetwork({
        href: 'https://botzin.test/br/' + search,
        storage: memoryStorage(),
        versions: VERSIONS
      });
      await host.create('Spectators', '', 'Host', SETTINGS, HOST_KIT);
      expect(rooms[0]?.managedRelay === true).toBe(expected);
    } finally {
      if (previous === undefined)
        delete process.env.PUBLIC_BOTZIN_CLASSIC_RELAY;
      else process.env.PUBLIC_BOTZIN_CLASSIC_RELAY = previous;
    }
  }
);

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

// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
test.each([4, 8, 10])(
  '%i people derive one fragment and reload into their distinct original seats',
  async (count) => {
    const rooms: Rooms = [];
    stubDirectoryFetch(rooms);
    const profiles = Array.from({ length: count }, (_, i) => ({
      href: 'https://botzin.test/en/',
      session: 'participant-' + String(i),
      storage: memoryStorage(),
      versions: VERSIONS
    }));
    const players = profiles.map(createClassicNetwork);
    const host = players[0];
    if (!host) throw new Error('Missing host');
    const created = await host.create(
      'Team Arena',
      '',
      'Player 0',
      { ...SETTINGS, bots: 2 },
      HOST_KIT
    );
    for (const [i, player] of players.entries()) {
      if (i)
        await player.join(created.id, '', 'Player ' + String(i), GUEST_KIT);
      if (i === 2) {
        await Promise.all(
          players.slice(0, 3).map((member) => member.ready(true))
        );
        expect(
          await host.start().then(
            () => false,
            () => true
          )
        ).toBe(true);
      }
    }
    await Promise.all(players.map((player) => player.ready(true)));
    const launched = await host.start();
    const first = new URL(launched.matchUrl ?? '');
    expect(JSON.stringify(rooms)).not.toContain(
      new URLSearchParams(first.hash.slice(1)).get('s') ?? ''
    );
    for (const [i, profile] of profiles.entries()) {
      const restored = await createClassicNetwork(profile).poll();
      const url = new URL(restored?.matchUrl ?? '');
      expect(url.hash).toBe(first.hash);
      expect(url.searchParams.get('slot')).toBe(String(i));
      expect(url.searchParams.get('roster')).toBe(
        first.searchParams.get('roster')
      );
      const roster = JSON.parse(
        url.searchParams.get('roster') ?? 'null'
      ) as RoomProfileForTest[];
      expect(roster[i]?.name).toBe('Player ' + String(i));
      expect(roster.filter((player) => player.team === 1)).toHaveLength(
        count / 2
      );
      expect(readPageParams(url).match?.room?.slot).toBe(i);
    }
  }
);

/** Public roster fields passed to the deterministic setup. */
type RoomProfileForTest = { name: string; team: number };

// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
test('an offline exit survives reload and its last inputs reach the remaining seats privately', async () => {
  const rooms: Rooms = [];
  stubDirectoryFetch(rooms);
  const profiles = Array.from({ length: 4 }, () => ({
    href: 'https://botzin.test/en/',
    storage: memoryStorage(),
    versions: VERSIONS
  }));
  const players = profiles.map(createClassicNetwork);
  const [host, , , leaver] = players;
  if (!host || !leaver) throw new Error('Missing seats');
  const room = await host.create('Four', '', 'Admin', SETTINGS);
  for (const [index, player] of players.slice(1).entries())
    await player.join(room.id, '', 'Guest ' + String(index));
  await Promise.all(players.map((player) => player.ready(true)));
  await host.start();
  await leaver.poll();
  const packet = new Uint8Array([71, 51, 23, 99]);
  /** Simulates the directory becoming unreachable immediately before Escape. */
  globalThis.fetch = Object.assign(
    () => Promise.reject(new TypeError('offline')),
    {
      preconnect: originalFetch.preconnect
    }
  );
  expect(
    await leaver.rematch(32, packet).then(
      () => false,
      () => true
    )
  ).toBe(true);
  stubDirectoryFetch(rooms);
  const profile = profiles.at(-1);
  if (!profile) throw new Error('Missing saved profile');
  expect((await createClassicNetwork(profile).poll())?.phase).toBe('room');
  const active = await host.poll();
  expect(active?.phase).toBe('playing');
  expect(active?.departures).toEqual([{ bytes: packet, slot: 3, tick: 32 }]);
  const state = rooms[0]?.players[3];
  expect(state?.departureSeal).toBeTruthy();
  expect(state?.departureSeal).not.toContain(
    btoa('G3' + String.fromCharCode(23, 99))
  );
});

// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
describe('lone classic room owner solo start and return', () => {
  test.each(['normal', 'sandbox'] as const)(
    'launches a local one-seat match in %s mode without a player fragment or slot and reopens on return',
    async (mode) => {
      const rooms: Rooms = [];
      stubDirectoryFetch(rooms);
      const storage = memoryStorage();
      const host = createClassicNetwork({
        href: 'https://botzin.test/en/?relay=/classic-relay&type=sandbox#stale',
        storage,
        versions: VERSIONS
      });
      const guest = createClassicNetwork({
        href: 'https://botzin.test/br/',
        storage: memoryStorage(),
        versions: VERSIONS
      });

      const created = await host.create(
        'Solo Arena',
        '',
        'SoloPilot',
        { ...SETTINGS, bots: 2, turnSeconds: 21, wind: false },
        {
          attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
          botDef: 'Bot01Shape',
          items: ['SingleCannon'],
          team: 2
        },
        mode
      );
      expect(created.mode).toBe(mode);
      expect(created.phase).toBe('room');
      expect(created.matchUrl).toBeNull();

      await host.profile({
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot01Shape',
        items: ['SingleCannon'],
        team: 2
      });
      await host.ready(true);
      const launched = await host.start();
      expect(launched.phase).toBe('playing');
      expect(launched.mode).toBe(mode);
      expect(launched.matchUrl).toBeTruthy();

      const matchUrl = new URL(launched.matchUrl ?? '');
      expect(matchUrl.hash).toBe('');
      expect(matchUrl.searchParams.get('slot')).toBeNull();
      expect(matchUrl.searchParams.get('relay')).toBe('/classic-relay');
      expect(matchUrl.searchParams.get('bots')).toBe('2');
      expect(matchUrl.searchParams.get('turn')).toBe('21');
      expect(matchUrl.searchParams.get('wind')).toBe('0');
      expect(matchUrl.searchParams.get('type')).toBe(
        mode === 'sandbox' ? 'sandbox' : null
      );
      expect(JSON.parse(matchUrl.searchParams.get('roster') ?? 'null')).toEqual(
        [
          {
            botDef: 'Bot01Shape',
            items: ['SingleCannon'],
            name: 'SoloPilot',
            team: 2
          }
        ]
      );

      const parsed = readPageParams(matchUrl);
      expect(parsed.match?.room).toBeNull();
      expect(parsed.match?.type).toBe(
        mode === 'sandbox' ? 'sandbox' : undefined
      );
      // The URL roster carries no attributes; the page fills them from the room snapshot (T-506).
      expect(parsed.match?.setup.roster).toEqual([
        {
          botDef: 'Bot01Shape',
          items: ['SingleCannon'],
          name: 'SoloPilot',
          team: 2
        }
      ]);

      // Reloading while in the active solo round restores the same local solo URL.
      const reloaded = await createClassicNetwork({
        href: 'https://botzin.test/en/',
        storage,
        versions: VERSIONS
      }).poll();
      expect(reloaded?.phase).toBe('playing');
      expect(reloaded?.matchUrl).toBe(launched.matchUrl);

      // Returning reopens the room for a fresh solo round or multiplayer admission.
      const returned = await host.rematch();
      expect(returned.phase).toBe('room');
      expect(returned.matchUrl).toBeNull();
      expect(returned.mode).toBe(mode);
      expect(returned.players).toMatchObject([
        { nickname: 'SoloPilot', ready: false, team: 2 }
      ]);

      await host.ready(true);
      const second = await host.start();
      expect(second.matchUrl).toBeTruthy();
      expect(second.matchUrl).not.toBe(launched.matchUrl);
      expect(new URL(second.matchUrl ?? '').hash).toBe('');

      // Return again, admit a guest, and verify multiplayer fragment/slot handoff is unchanged.
      await host.rematch();
      await guest.join(created.id, '', 'Guest', HOST_KIT, mode);
      await host.ready(true);
      await guest.ready(true);
      const multi = await host.start();
      const multiUrl = new URL(multi.matchUrl ?? '');
      expect(multiUrl.hash).toMatch(/^#r=[0-9a-f]{32}&s=[0-9a-f]{64}$/u);
      expect(multiUrl.searchParams.get('slot')).toBe('0');
    }
  );
});

// spec: docs/specs/game/cpu-players.md#rooms
test('the host seats a CPU that every client sees and the launch roster lists it after the players', async () => {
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
  const created = await host.create('Cpu room', '', 'Host', SETTINGS, HOST_KIT);
  await guest.join(created.id, '', 'Guest', GUEST_KIT);
  // A created or joined seat starts on a balanced random team; the kit's team is set by the profile call.
  await host.profile(HOST_KIT);
  await guest.profile(GUEST_KIT);
  expect(
    await guest.cpu(2, 'pro').catch((error: unknown) => error)
  ).toBeInstanceOf(Error);
  expect((await host.cpu(2, 'novice')).cpus).toEqual([
    { difficulty: 'novice', team: 2 }
  ]);
  const changed = await host.cpuChange(0, 'pro');
  expect((await guest.poll())?.cpus).toEqual(changed.cpus);
  await host.cpu(1, 'advanced');
  await host.cpu(1, 'novice');
  await host.cpuRemove(2);
  await host.cpu(2, 'novice');
  await host.cpu(1, 'advanced');
  await host.ready(true);
  await guest.ready(true);
  const match = await host.start();
  const roster = JSON.parse(
    new URL(match.matchUrl ?? '').searchParams.get('roster') ?? 'null'
  ) as { cpu?: string; name?: string; team: number }[];
  expect(roster.map(({ cpu, name, team }) => ({ cpu, name, team }))).toEqual([
    { cpu: undefined, name: 'Host', team: 1 },
    { cpu: undefined, name: 'Guest', team: 2 },
    { cpu: 'advanced', name: 'CPU 2 (Advanced)', team: 1 },
    { cpu: 'advanced', name: 'CPU 4 (Advanced)', team: 1 },
    { cpu: 'pro', name: 'CPU 1 (Pro)', team: 2 },
    { cpu: 'novice', name: 'CPU 3 (Novice)', team: 2 }
  ]);
});

// spec: docs/specs/game/cpu-players.md#seat
test('a lone host with a CPU launches a local match: no slot, no room fragment, the CPU after the host', async () => {
  stubDirectoryFetch([]);
  const host = createClassicNetwork({
    href: 'https://botzin.test/en/',
    storage: memoryStorage(),
    versions: VERSIONS
  });
  await host.create('Cpu solo', '', 'Host', SETTINGS, HOST_KIT);
  await host.profile(HOST_KIT);
  await host.cpu(2, 'novice');
  await host.ready(true);
  const match = await host.start();
  const url = new URL(match.matchUrl ?? '');
  expect(url.hash).toBe('');
  expect(url.searchParams.get('slot')).toBeNull();
  const parsed = readPageParams(url);
  expect(parsed.match?.room).toBeNull();
  const roster = JSON.parse(url.searchParams.get('roster') ?? 'null') as {
    cpu?: string;
    team: number;
  }[];
  expect(roster.map(({ cpu, team }) => ({ cpu, team }))).toEqual([
    { cpu: undefined, team: 1 },
    { cpu: 'novice', team: 2 }
  ]);
});

// spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
describe('seat ticket for a signed-in player', () => {
  /** Answers the accounts ticket route with `ticketAnswer`; the rest goes to the in-memory directory. */
  const stubWithTicket = (rooms: Rooms, ticketAnswer: () => Response) => {
    stubDirectoryFetch(rooms);
    const directory = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      (input instanceof Request ? input.url : input.toString()).endsWith(
        '/api/account/seat-ticket'
      )
        ? Promise.resolve(ticketAnswer())
        : directory(input, init)) as typeof fetch;
  };

  test('the create request carries the ticket the accounts worker issued', async () => {
    const rooms: Rooms = [];
    stubWithTicket(rooms, () =>
      Response.json({ ticket: 'payload.mac' }, { status: 200 })
    );
    const sent: { ticket?: unknown } = {};
    const forward = globalThis.fetch;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit
    ) => {
      if (init?.body instanceof Uint8Array) {
        const frame = decode(init.body);
        if (!(frame instanceof Error)) Object.assign(sent, frame.value);
      }
      return forward(input, init);
    }) as typeof fetch;
    const host = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: memoryStorage(),
      versions: VERSIONS
    });
    await host.create('Ranked', '', 'Host', SETTINGS, HOST_KIT);
    expect(rooms).toHaveLength(1);
    expect(sent.ticket).toBe('payload.mac');
  });

  test('accounts unreachable or signed out: the player is seated as a guest', async () => {
    for (const answer of [
      () => new Response('{}', { status: 401 }),
      () => {
        throw new TypeError('offline');
      }
    ]) {
      const rooms: Rooms = [];
      stubWithTicket(rooms, answer);
      const host = createClassicNetwork({
        href: 'https://botzin.test/en/',
        storage: memoryStorage(),
        versions: VERSIONS
      });
      await host.create('Guest', '', 'Host', SETTINGS, HOST_KIT);
      expect(rooms[0]?.players[0]).not.toHaveProperty('account');
    }
  });
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('a quit host keeps its encrypted launch and slot while a guest takes ownership', async () => {
  const rooms: Rooms = [];
  stubDirectoryFetch(rooms);
  const profiles = Array.from({ length: 2 }, () => ({
    href: 'https://botzin.test/en/',
    storage: memoryStorage(),
    versions: VERSIONS
  }));
  const [first, second] = profiles;
  if (!first || !second) throw new Error('Missing profiles');
  const host = createClassicNetwork(first);
  const guest = createClassicNetwork(second);
  const room = await host.create('Rejoin', '', 'Host', SETTINGS, HOST_KIT);
  await guest.join(room.id, '', 'Guest', GUEST_KIT);
  await Promise.all([host.ready(true), guest.ready(true)]);
  const launched = await host.start();
  await guest.poll();
  const absent = await host.away();
  expect(absent.away).toBe(true);
  expect((await guest.poll())?.host).toBe(true);
  const restored = createClassicNetwork(first);
  expect((await restored.poll())?.away).toBe(true);
  const reclaimed = await restored.reclaim();
  expect(reclaimed.matchUrl).toBe(launched.matchUrl);
  expect(reclaimed.slot).toBe(0);
  expect(reclaimed.hostSlot).toBe(1);
  expect(reclaimed.away).toBeUndefined();
});
