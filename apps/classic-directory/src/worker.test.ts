import { signSeatTicket } from '@botzin/classic-directory/test-tickets';
// spec: docs/specs/networking/classic-directory.md
import { decode, encode } from '@botzin/codec/msgpack';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test
} from 'bun:test';

import type { FinishEnv } from './services.ts';

import worker, { ClassicDirectory } from './worker.ts';

/** The fixed start of the fixture clock. */
const T0 = new Date('2026-11-24T12:00:00Z').getTime();
const VERSIONS = {
  assets: '2026-11-24-9.0.0',
  client: '2026-11-24-9.0.0',
  sim: '2026-11-24-9.0.0'
};
const SETTINGS = {
  bots: 1,
  channel: 1,
  map: 'world_1',
  turnSeconds: 15,
  wind: true
};

/** An in-memory Durable Object storage with transactional commit and structured-clone values. */
const createStore = () => {
  const data = new Map<string, unknown>();
  const reads: string[] = [];
  let alarmTime: null | number = null;
  /** The transaction surface `ClassicDirectory` uses, over a private working copy. */
  const transaction = async <T>(
    work: (tx: {
      delete(key: string): Promise<boolean>;
      get<V>(key: string): Promise<undefined | V>;
      getAlarm(): Promise<null | number>;
      list<V>(options: {
        limit?: number;
        prefix: string;
      }): Promise<Map<string, V>>;
      put(key: string, value: unknown): Promise<void>;
      setAlarm(time: number): Promise<void>;
    }) => Promise<T>
  ): Promise<T> => {
    const copy = new Map(
      [...data].map(([key, value]) => [key, structuredClone(value)])
    );
    let scheduled = alarmTime;
    const result = await work({
      /** Removes a key from the working copy. */
      delete: (key) => Promise.resolve(copy.delete(key)),
      /** Reads a clone of one value. */
      get: <V>(key: string) => {
        reads.push(key);
        return Promise.resolve(structuredClone(copy.get(key)) as undefined | V);
      },
      /** Reads the pending delivery time. */
      getAlarm: () => Promise.resolve(scheduled),
      /** Reads clones of every value under a prefix, in key order. */
      list: <V>({ limit, prefix }: { limit?: number; prefix: string }) => {
        reads.push(prefix + '*');
        return Promise.resolve(
          new Map(
            [...copy]
              .filter(([key]) => key.startsWith(prefix))
              .toSorted(([a], [b]) => a.localeCompare(b))
              .slice(0, limit)
              .map(([key, value]) => [key, structuredClone(value) as V])
          )
        );
      },
      /** Writes a clone of one value. */
      put: (key, value) => {
        copy.set(key, structuredClone(value));
        return Promise.resolve();
      },
      /** Stages the next alarm in this transaction. */
      setAlarm: (time) => {
        scheduled = time;
        return Promise.resolve();
      }
    });
    alarmTime = scheduled;
    data.clear();
    for (const [key, value] of copy) data.set(key, value);
    return result;
  };
  return {
    /** Reads the committed alarm time. */
    get alarmTime() {
      return alarmTime;
    },
    data,
    /** Delivers the scheduled alarm as the platform would. */
    fire() {
      expect(alarmTime).not.toBeNull();
      expect(alarmTime).toBeLessThanOrEqual(Date.now());
      alarmTime = null;
    },
    reads,
    transaction
  };
};

/** A fresh shard with a typed call helper. */
const createShard = (store = createStore(), env: FinishEnv = {}) => {
  let initialized: Promise<unknown>;
  const directory = new ClassicDirectory(
    {
      /** Holds requests until startup migration finishes. */
      blockConcurrencyWhile: (work) => {
        const started = work();
        initialized = started;
        return started;
      },
      storage: { transaction: store.transaction }
    },
    env
  );
  /** Posts one MessagePack directory frame and decodes the reply. */
  const call = async (fields: Record<string, unknown>) => {
    await initialized;
    const response = await directory.fetch(
      new Request('https://botzin.test/classic-directory', {
        body: encode({ versions: VERSIONS, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      })
    );
    const body = decode(new Uint8Array(await response.arrayBuffer()));
    if (body instanceof Error) throw body;
    return { status: response.status, value: body.value };
  };
  /** The stored keys, sorted, for one prefix. */
  const keys = (prefix: string) =>
    [...store.data.keys()].filter((key) => key.startsWith(prefix)).toSorted();
  return {
    /** Runs the alarm handler without a directory request. */
    async alarm() {
      await initialized;
      store.fire();
      await directory.alarm();
    },
    call,
    directory,
    keys,
    store
  };
};

/** A browser identity: bearer, public key and session hash, each distinct per seed. */
const player = (seed: string, nickname: string) => ({
  nickname,
  publicKey: '04' + seed.repeat(128),
  session: seed.repeat(48),
  token: seed.repeat(64)
});
/** A room id, distinct per seed. */
const roomId = (seed: string) => seed.repeat(32);

/** Creates a room hosted by `who`. */
const create = (
  shard: ReturnType<typeof createShard>,
  who: ReturnType<typeof player>,
  id: string,
  name: string
) =>
  shard.call({
    ...who,
    id,
    name,
    op: 'create',
    settings: SETTINGS,
    verifier: ''
  });
/** Lists the channel's discoverable rooms by id. */
const listed = async (shard: ReturnType<typeof createShard>) => {
  const { value } = await shard.call({ channel: 1, op: 'list' });
  return (value as { id: string }[]).map((room) => room.id);
};

// spec: docs/specs/networking/classic-directory.md#global-lobby-chat
test('a new player reads the last twenty global messages after the shard restarts', async () => {
  const writer = createShard();
  const lines = Array.from({ length: 21 }, (_, index) => ({
    nickname: 'Ana',
    text: String(index)
  }));
  for (const line of lines) {
    expect((await writer.call({ ...line, op: 'globalSay' })).status).toBe(200);
  }

  const restarted = createShard(writer.store);
  const history = await restarted.call({ op: 'globalMessages' });
  expect(history.status).toBe(200);
  expect(history.value).toMatchObject(lines.slice(1));
});

test('a lobby chat poll reads only its own channel', async () => {
  const shard = createShard();
  await shard.call({ op: 'globalMessages' });
  shard.store.reads.length = 0;
  expect((await shard.call({ channel: 2, op: 'channelMessages' })).status).toBe(
    200
  );
  expect(shard.store.reads).toEqual(['chat/1']);
});

describe('room heartbeat expiry', () => {
  beforeEach(() => setSystemTime(new Date(T0)));
  afterEach(() => setSystemTime());

  test('a guest heartbeat keeps the absent host’s room alive until the last heartbeat expires', async () => {
    const shard = createShard();
    const host = player('a', 'Owner');
    const guest = player('b', 'Guest');
    const id = roomId('1');
    await create(shard, host, id, 'Room');
    await shard.call({ ...guest, id, op: 'join', verifier: '' });
    setSystemTime(new Date(T0 + 89_000));
    expect((await shard.call({ ...guest, id, op: 'poll' })).status).toBe(200);
    setSystemTime(new Date(T0 + 90_000));
    await shard.alarm();
    expect(await listed(shard)).toEqual([id]);
    expect(shard.store.alarmTime).toBe(T0 + 179_000);
    setSystemTime(new Date(T0 + 179_000));
    await shard.alarm();
    expect(shard.keys('')).toEqual([]);
    expect(shard.store.alarmTime).toBeNull();
    expect(await shard.call({ ...host, id, op: 'poll' })).toEqual({
      status: 400,
      value: 'Room expired'
    });
    expect((await create(shard, guest, roomId('2'), 'New room')).status).toBe(
      200
    );
  });

  test('a late solo poll cannot revive a round even if alarm delivery is delayed', async () => {
    const shard = createShard();
    const host = player('a', 'Owner');
    const id = roomId('1');
    await shard.call({
      ...host,
      id,
      multi: true,
      name: 'Solo',
      op: 'create',
      settings: SETTINGS,
      verifier: ''
    });
    const ready = await shard.call({
      ...host,
      id,
      op: 'ready',
      ready: true,
      settings: SETTINGS
    });
    const launch = (ready.value as { nextLaunch: string }).nextLaunch;
    expect(
      (
        await shard.call({
          ...host,
          id,
          keyEnvelopes: [
            { envelope: 'a'.repeat(120), publicKey: host.publicKey }
          ],
          launch,
          op: 'start'
        })
      ).status
    ).toBe(200);
    setSystemTime(new Date(T0 + 90_000));
    expect(await shard.call({ ...host, id, op: 'poll' })).toEqual({
      status: 400,
      value: 'Room expired'
    });
    await shard.alarm();
    expect(shard.keys('')).toEqual([]);
  });

  test('startup removes old reserved rooms, seats and departure records', async () => {
    const store = createStore();
    const host = player('a', 'Owner');
    const id = roomId('1');
    store.data.set('reserved/' + id, {
      id,
      players: [{ ...host, departureTick: 5, seen: T0 - 90_000 }]
    });
    store.data.set('seat/' + host.session, id);
    store.data.set('departure/' + id + '/0', 'sealed');
    const shard = createShard(store);
    expect(await listed(shard)).toEqual([]);
    expect(shard.keys('')).toEqual([]);
  });

  // Regression: a room is found only under the caller's release (`versions`), but the one-seat rule counted rooms of
  // every release. After an upgrade, a profile with a cold seat from the old release got `Room expired` on resume
  // (the client then drops its stored membership, `classic-network/client.ts`), could not leave, and was refused
  // `Leave current room first` on every create and join: locked out for good.
  test('a seat reserved under an older release is released when its profile seats itself under a new one', async () => {
    const shard = createShard();
    const owner = player('a', 'Owner');
    const guest = player('b', 'Guest');
    const next = {
      assets: '2026-11-25-9.0.0',
      client: '2026-11-25-9.0.0',
      sim: '2026-11-25-9.0.0'
    };

    await create(shard, owner, roomId('1'), 'Old release room');
    await shard.call({ ...guest, id: roomId('1'), op: 'join', verifier: '' });
    // The new client cannot reach the old room…
    expect(
      await shard.call({
        id: roomId('1'),
        op: 'poll',
        session: owner.session,
        token: owner.token,
        versions: next
      })
    ).toEqual({ status: 400, value: 'Room expired' });
    // …so seating under the new release releases the old seats instead of refusing.
    const fresh = await shard.call({
      ...owner,
      id: roomId('2'),
      name: 'New release room',
      op: 'create',
      settings: SETTINGS,
      verifier: '',
      versions: next
    });
    expect(fresh.status).toBe(200);
    expect(shard.keys('reserved/')).toEqual([]);
    expect(shard.keys('seat/')).toEqual([]);
    expect(shard.keys('room/')).toEqual(['room/' + roomId('2')]);
    // The old room's guest was seated in a room that no longer exists, so it may seat itself too.
    expect(
      (
        await shard.call({
          ...guest,
          id: roomId('2'),
          op: 'join',
          verifier: '',
          versions: next
        })
      ).status
    ).toBe(200);
  });

  test('a live profile cannot occupy a second room', async () => {
    const shard = createShard();
    const owner = player('a', 'Owner');
    await create(shard, owner, roomId('1'), 'Owner room');
    expect(await create(shard, owner, roomId('2'), 'Second room')).toEqual({
      status: 400,
      value: 'Leave current room first'
    });
    expect(await listed(shard)).toEqual([roomId('1')]);
  });
});

test('sealed early departures stay in independent storage values until all seats return', async () => {
  const shard = createShard();
  const id = roomId('1');
  const players = ['a', 'b', 'c', 'd'].map((seed) =>
    player(seed, 'Player ' + seed)
  );
  const host = players[0];
  if (!host) throw new Error('Missing host fixture');
  expect(
    (
      await shard.call({
        ...host,
        id,
        multi: true,
        name: 'Multiplayer',
        op: 'create',
        settings: SETTINGS,
        verifier: ''
      })
    ).status
  ).toBe(200);
  for (const who of players.slice(1)) {
    expect(
      (await shard.call({ ...who, id, multi: true, op: 'join', verifier: '' }))
        .status
    ).toBe(200);
  }
  for (const who of players) {
    expect(
      (
        await shard.call({
          ...who,
          id,
          op: 'ready',
          ready: true,
          settings: SETTINGS
        })
      ).status
    ).toBe(200);
  }
  const launch = (
    (await shard.call({ ...host, id, op: 'poll' })).value as {
      nextLaunch: string;
    }
  ).nextLaunch;
  const keyEnvelopes = players.map((who) => ({
    envelope: 'a'.repeat(120),
    publicKey: who.publicKey
  }));
  expect(
    (await shard.call({ ...host, id, keyEnvelopes, launch, op: 'start' }))
      .status
  ).toBe(200);
  const sealed = 'A'.repeat(32 * 1024);
  expect(
    (await shard.call({ ...host, id, launch, op: 'rematch', sealed, tick: 10 }))
      .status
  ).toBe(200);
  expect(shard.keys('departure/')).toEqual(['departure/' + id + '/0']);
  expect(shard.store.data.get('departure/' + id + '/0')).toBe(sealed);
  const unrelated = player('e', 'Other host');
  const otherId = roomId('4');
  shard.store.reads.length = 0;
  expect((await create(shard, unrelated, otherId, 'Other room')).status).toBe(
    200
  );
  expect(
    (await shard.call({ ...unrelated, id: otherId, op: 'poll' })).status
  ).toBe(200);
  expect((await shard.call({ channel: 1, op: 'list' })).status).toBe(200);
  expect((await shard.call({ channel: 1, op: 'channelMessages' })).status).toBe(
    200
  );
  expect(
    shard.store.reads.filter((key) => key.startsWith('departure/'))
  ).toEqual([]);
  expect(shard.store.data.get('departure/' + id + '/0')).toBe(sealed);

  expect(await shard.call({ ...players[1], id, op: 'poll' })).toMatchObject({
    status: 200,
    value: { departures: [{ sealed, slot: 0, tick: 10 }], launch }
  });
  expect((await shard.call({ ...host, id, op: 'leave' })).status).toBe(200);
  expect((await create(shard, host, roomId('3'), 'Another room')).status).toBe(
    200
  );
  for (const who of players.slice(1)) {
    expect(
      (await shard.call({ ...who, id, launch, op: 'rematch' })).status
    ).toBe(200);
  }
  expect(shard.keys('departure/')).toEqual([]);
  expect(await shard.call({ ...players[1], id, op: 'poll' })).toMatchObject({
    status: 200,
    value: { host: true, launch: null, slot: 0 }
  });
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('a quit seat, the moved host and a drop tick survive storage and a restarted shard', async () => {
  setSystemTime(new Date(T0));
  const shard = createShard();
  const id = roomId('1');
  const players = ['a', 'b'].map((seed) => player(seed, 'Player ' + seed));
  const [host, guest] = players;
  if (!host || !guest) throw new Error('Missing fixtures');
  await shard.call({
    ...host,
    id,
    multi: true,
    name: 'Grace',
    op: 'create',
    settings: SETTINGS,
    verifier: ''
  });
  await shard.call({ ...guest, id, multi: true, op: 'join', verifier: '' });
  // Opposing teams whatever the admission chose.
  const team = (
    (await shard.call({ ...host, id, op: 'poll' })).value as {
      players: { team: number }[];
    }
  ).players[0]?.team;
  await shard.call({
    ...guest,
    id,
    op: 'profile',
    profile: {
      attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
      botDef: 'Bot01Shape',
      items: ['SingleCannon'],
      team: team === 1 ? 2 : 1
    }
  });
  for (const who of players)
    await shard.call({
      ...who,
      id,
      op: 'ready',
      ready: true,
      settings: SETTINGS
    });
  const launch = (
    (await shard.call({ ...host, id, op: 'poll' })).value as {
      nextLaunch: string;
    }
  ).nextLaunch;
  const keyEnvelopes = players.map((who) => ({
    envelope: 'a'.repeat(120),
    publicKey: who.publicKey
  }));
  expect(
    (await shard.call({ ...host, id, keyEnvelopes, launch, op: 'start' }))
      .status
  ).toBe(200);
  expect(
    (await shard.call({ ...guest, id, launch, op: 'away' })).value
  ).toMatchObject({ away: true, host: false, hostSlot: 0 });
  expect((await shard.call({ ...host, id, launch, op: 'away' })).status).toBe(
    200
  );
  setSystemTime(new Date(T0 + 1_000));
  expect(
    (await shard.call({ ...host, id, launch, op: 'reclaim' })).value
  ).toMatchObject({ host: true, hostSlot: 0, launch });
  // A shard restarted on the same storage keeps the quit, its deadline and the host.
  const restarted = createShard(shard.store);
  setSystemTime(new Date(T0 + 140_000));
  const seen = await restarted.call({ ...host, id, op: 'poll' });
  expect((seen.value as { seats: unknown[] }).seats).toEqual([
    { slot: 0, state: 'present' },
    { graceMs: 10_000, slot: 1, state: 'absent' }
  ]);
  setSystemTime(new Date(T0 + 150_000));
  expect(
    (
      await restarted.call({
        ...host,
        id,
        launch,
        op: 'drop',
        slot: 1,
        tick: 7
      })
    ).value
  ).toMatchObject({ departures: [{ slot: 1, tick: 7 }] });
  expect(
    await createShard(shard.store).call({
      ...host,
      id,
      launch,
      op: 'drop',
      slot: 1,
      tick: 8
    })
  ).toEqual({ status: 400, value: 'Seat already dropped' });
  setSystemTime();
});

// spec: docs/specs/networking/accounts.md#routes
describe('account routes', () => {
  const namespace = {
    /** Every Durable Object answers the same placeholder. */
    get: () => ({
      /** Answers a placeholder instead of the directory. */
      fetch: () => Promise.resolve(new Response('directory'))
    }),
    /** Uses the name itself as the object id. */
    idFromName: (name: string) => name
  };
  test('forward to the account worker when it is bound', async () => {
    const seen: string[] = [];
    const response = await worker.fetch(
      new Request('https://botzin.test/api/account/health'),
      {
        ACCOUNTS: {
          /** Records the forwarded path and answers like the account worker. */
          fetch: (request) => {
            seen.push(new URL(request.url).pathname);
            return Promise.resolve(Response.json({ ok: true }));
          }
        },
        DIRECTORY: namespace,
        RELAY: namespace,
        SIGNALING: namespace
      }
    );
    expect(await response.json()).toEqual({ ok: true });
    expect(seen).toEqual(['/api/account/health']);
  });
  test('answer 404 without the account worker, so the page plays as a guest', async () => {
    const response = await worker.fetch(
      new Request('https://botzin.test/api/account/session'),
      { DIRECTORY: namespace, RELAY: namespace, SIGNALING: namespace }
    );
    expect(response.status).toBe(404);
  });
});

// spec: docs/specs/networking/classic-directory.md#global-lobby-chat
describe('clearing global chat', () => {
  /** A Durable Object namespace whose every id reaches one test shard. */
  const namespace = (shard: ReturnType<typeof createShard>) => ({
    /** Every id reaches the one test shard. */
    get: () => ({
      /** Forwards to the shard's directory object. */
      fetch: (request: Request) => shard.directory.fetch(request)
    }),
    /** Uses the name itself as the object id. */
    idFromName: (name: string) => name
  });
  /** Sends DELETE /classic-directory/global-chat with an optional bearer token. */
  const clear = (
    shard: ReturnType<typeof createShard>,
    token: string | undefined,
    given?: string
  ) =>
    worker.fetch(
      new Request('https://botzin.test/classic-directory/global-chat', {
        headers: given ? { authorization: 'Bearer ' + given } : {},
        method: 'DELETE'
      }),
      {
        DIRECTORY: namespace(shard),
        DIRECTORY_ADMIN_TOKEN: token,
        RELAY: namespace(shard),
        SIGNALING: namespace(shard)
      }
    );

  test('only the admin token clears the history, and later messages are kept', async () => {
    const shard = createShard();
    await shard.call({ nickname: 'Ana', op: 'globalSay', text: 'old' });
    expect((await clear(shard, undefined, 'x')).status).toBe(404);
    expect((await clear(shard, 'secret', 'wrong')).status).toBe(404);
    expect((await clear(shard, 'secret')).status).toBe(404);
    expect((await shard.call({ op: 'globalMessages' })).value).toHaveLength(1);
    expect((await clear(shard, 'secret', 'secret')).status).toBe(204);
    expect((await shard.call({ op: 'globalMessages' })).value).toEqual([]);
    await shard.call({ nickname: 'Ana', op: 'globalSay', text: 'new' });
    expect(
      (await createShard(shard.store).call({ op: 'globalMessages' })).value
    ).toMatchObject([{ nickname: 'Ana', text: 'new' }]);
  });
});

// spec: docs/specs/networking/classic-directory.md#live-releases
describe('live releases', () => {
  beforeEach(() => setSystemTime(new Date(T0)));
  afterEach(() => setSystemTime());

  /** A request of the live-releases route through the entry worker. */
  const ask = (shard: ReturnType<typeof createShard>, method = 'GET') =>
    worker.fetch(
      new Request('https://botzin.test/classic-directory/live-releases', {
        method
      }),
      {
        DIRECTORY: {
          /** Every id reaches the one test shard. */
          get: () => ({
            /** Forwards to the shard's directory object. */
            fetch: (request: Request) => shard.directory.fetch(request)
          }),
          /** Uses the name itself as the object id. */
          idFromName: (name: string) => name
        },
        RELAY: {} as never,
        SIGNALING: {} as never
      }
    );
  const older = {
    assets: '2026-11-01-1.0.0',
    client: '2026-11-01-1.0.0',
    sim: '2026-11-01-1.0.0'
  };

  test('lists the distinct versions of existing rooms and drops expired ones', async () => {
    const shard = createShard();
    await create(shard, player('a', 'One'), roomId('1'), 'Room one');
    await create(shard, player('c', 'Three'), roomId('3'), 'Room three');
    await shard.call({
      ...player('b', 'Two'),
      id: roomId('2'),
      name: 'Room two',
      op: 'create',
      settings: SETTINGS,
      verifier: '',
      versions: older
    });
    const answer = await ask(shard);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(await answer.json()).toEqual({
      clients: [older.client, VERSIONS.client],
      releases: [older, VERSIONS]
    });
    setSystemTime(new Date(T0 + 90_000));
    expect(await (await ask(shard)).json()).toEqual({
      clients: [],
      releases: []
    });
  });

  test('only GET answers', async () => {
    expect((await ask(createShard(), 'POST')).status).toBe(404);
  });
});

// spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
describe('account identity from a seat ticket', () => {
  const SECRET = 'worker-test-secret';
  const encoder = new TextEncoder();
  /** Unpadded base64url. */
  const b64 = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
  /** HMAC-SHA256. */
  const hmac = async (
    key: Uint8Array<ArrayBuffer>,
    data: Uint8Array<ArrayBuffer>
  ) =>
    new Uint8Array(
      await crypto.subtle.sign(
        'HMAC',
        await crypto.subtle.importKey(
          'raw',
          key,
          { hash: 'SHA-256', name: 'HMAC' },
          false,
          ['sign']
        ),
        data
      )
    );
  /** A ticket signed as the accounts worker signs it. */
  const ticket = async (level: number) => {
    const payload = b64(
      encoder.encode(
        JSON.stringify({
          account: 'acc-1',
          exp: Math.floor(Date.now() / 1000) + 300,
          level,
          patent: 3,
          rank: 5,
          v: 1
        })
      )
    );
    const key = await hmac(
      encoder.encode(SECRET),
      encoder.encode('botzin-seat-ticket-v1')
    );
    return payload + '.' + b64(await hmac(key, encoder.encode(payload)));
  };
  const host = player('a', 'Ana');

  test('the shard verifies the ticket with its secret and stores the identity', async () => {
    const shard = createShard(createStore(), {
      ACCOUNTS_SERVICE_SECRET: SECRET
    });
    const created = await shard.call({
      ...host,
      id: roomId('1'),
      name: 'Ranked room',
      op: 'create',
      settings: { ...SETTINGS, channel: 2 },
      ticket: await ticket(2),
      verifier: ''
    });
    expect(created.status).toBe(200);
    expect(created.value).toMatchObject({ players: [{ patent: 3, rank: 5 }] });
    const stored = shard.store.data.get('room/' + roomId('1')) as {
      players: object[];
    };
    expect(stored.players[0]).toMatchObject({ account: 'acc-1', level: 2 });
    // The same account may not open channel 1: refused by the directory itself.
    const refused = await shard.call({
      ...player('b', 'Bia'),
      id: roomId('2'),
      name: 'Too low',
      op: 'create',
      settings: SETTINGS,
      ticket: await ticket(2),
      verifier: ''
    });
    expect(refused.value).toBe('level_restricted');
  });

  test('without the secret (accounts not configured) the same request seats a guest', async () => {
    const shard = createShard();
    const created = await shard.call({
      ...host,
      id: roomId('3'),
      name: 'Guest room',
      op: 'create',
      settings: SETTINGS,
      ticket: await ticket(3),
      verifier: ''
    });
    expect(created.status).toBe(200);
    const stored = shard.store.data.get('room/' + roomId('3')) as {
      players: object[];
    };
    expect(stored.players[0]).not.toHaveProperty('account');
  });
});

// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
describe('match report (T-528)', () => {
  const SECRET = 'worker-test-secret';
  const MATCH = '5a'.repeat(32);
  const RANKED = { ...SETTINGS, channel: 2 };

  /** Fake account and validator workers that record what reaches them. */
  const bindings = (accountsUp = true) => {
    const accounts: { body: unknown; route: string; secret: null | string }[] =
      [];
    const validator: { body: unknown; route: string; secret: null | string }[] =
      [];
    const env: FinishEnv = {
      ACCOUNTS: {
        /** Answers award-pending, or 503 when down. */
        async fetch(request) {
          const route = new URL(request.url).pathname;
          const body: unknown = await request.json();
          accounts.push({
            body,
            route,
            secret: request.headers.get('X-Botzin-Service-Secret')
          });
          if (!accountsUp) return new Response(null, { status: 503 });
          return Response.json({ awards: [] });
        }
      },
      ACCOUNTS_SERVICE_SECRET: SECRET,
      VALIDATOR: {
        /** Records each validator route. */
        async fetch(request) {
          const body = decode(new Uint8Array(await request.arrayBuffer()));
          validator.push({
            body: body instanceof Error ? body : body.value,
            route: new URL(request.url).pathname,
            secret: request.headers.get('X-Botzin-Service-Secret')
          });
          return new Response(null, { status: 204 });
        }
      }
    };
    return { accounts, env, validator };
  };

  /** Each seat's per-match key and seed commitment (hex), registered at launch and carried by the replay header. */
  const KEYS = ['11'.repeat(32), '22'.repeat(32)] as const;
  const COMMITS = ['33'.repeat(32), '44'.repeat(32)] as const;
  /** The bytes of a hex string. */
  const bytesOf = (hex: string) =>
    Uint8Array.from(hex.match(/../gu) ?? [], (pair) =>
      Number.parseInt(pair, 16)
    ).buffer;

  /** A replay carrying the header fields the directory checks. */
  const replay = () =>
    encode({
      header: {
        start: {
          clients: [0, 1],
          seats: [
            {
              account: 'acc-red',
              commit: bytesOf(COMMITS[0]),
              key: bytesOf(KEYS[0]),
              level: 1
            },
            {
              account: 'acc-white',
              commit: bytesOf(COMMITS[1]),
              key: bytesOf(KEYS[1]),
              level: 2
            }
          ]
        }
      },
      signatures: {
        matchId: Uint8Array.from({ length: 32 }, () => 0x5a).buffer,
        scheme: 'ed25519'
      }
    });

  /** Seats red and white with their tickets, launches the round, and registers both seats' keys (`rankKey`). */
  const launched = async (shard: ReturnType<typeof createShard>) => {
    const red = player('1', 'Red');
    const white = player('2', 'White');
    const id = roomId('7');
    await shard.call({
      ...red,
      id,
      name: 'Ranked',
      op: 'create',
      settings: RANKED,
      ticket: await signSeatTicket(SECRET, 'acc-red', 1),
      verifier: ''
    });
    await shard.call({
      ...white,
      id,
      op: 'join',
      ticket: await signSeatTicket(SECRET, 'acc-white', 2),
      verifier: ''
    });
    for (const who of [red, white])
      await shard.call({
        id,
        op: 'ready',
        ready: true,
        settings: RANKED,
        token: who.token
      });
    const started = await shard.call({ id, op: 'start', token: red.token });
    const { launch } = started.value as { launch: string };
    for (const [seat, who] of [red, white].entries())
      expect(
        (
          await shard.call({
            commit: COMMITS[seat],
            id,
            key: KEYS[seat],
            launch,
            matchId: MATCH,
            op: 'rankKey',
            token: who.token
          })
        ).value
      ).toEqual({ registered: true });
    return { id, red, white };
  };

  /** The report of `token`'s seat: white won. */
  const finish = (id: string, token: string) => ({
    claim: {
      botsPerClient: 1,
      seats: [
        { alive: 0, dropped: false, kills: 0, seat: 0, won: false },
        { alive: 1, dropped: false, kills: 1, seat: 1, won: true }
      ]
    },
    endedAtMs: 0,
    matchId: MATCH,
    op: 'finish',
    replay: replay(),
    room: id,
    token
  });

  test('an eligible report deletes the stored room, writes pending awards and starts the validator', async () => {
    const services = bindings();
    const shard = createShard(createStore(), services.env);
    const { id, red, white } = await launched(shard);
    expect(shard.keys('room/')).toEqual(['room/' + id]);

    const answer = await shard.call(finish(id, white.token));
    expect(answer.value).toEqual({
      ok: true,
      pending: [
        { bonus: 0, credits: 0, seat: 0 },
        { bonus: 500, credits: 500, seat: 1 }
      ]
    });
    expect(shard.keys('room/')).toEqual([]);
    // The round is kept by its room and launch, never by the match id a client names.
    const keys = shard.keys('finished/');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^finished/${id}-[0-9a-f]{32}$`, 'u'));
    expect(
      services.accounts.map(({ route, secret }) => [route, secret])
    ).toEqual([['/internal/progression/award-pending', SECRET]]);
    expect(
      services.validator.map(({ route, secret }) => [route, secret])
    ).toEqual([['/start', SECRET]]);
    expect(services.validator[0]?.body).toMatchObject({
      channel: 2,
      expectedReports: 2,
      keys: [...KEYS],
      matchId: MATCH,
      seat: 1
    });

    // The other seat's report goes to the same validator; the answer repeats the pending awards.
    expect((await shard.call(finish(id, red.token))).value).toMatchObject({
      ok: true,
      pending: [{ seat: 0 }, { seat: 1 }]
    });
    expect(services.validator.map(({ route }) => route)).toEqual([
      '/start',
      '/report'
    ]);

    // The finished match is forgotten after its window.
    setSystemTime(new Date(Date.now() + 121_000));
    await shard.alarm();
    expect(shard.keys('finished/')).toEqual([]);
    setSystemTime();
  });

  test('accounts down: the room is still deleted and nothing is awarded', async () => {
    const services = bindings(false);
    const shard = createShard(createStore(), services.env);
    const { id, white } = await launched(shard);
    expect((await shard.call(finish(id, white.token))).value).toEqual({
      ok: true,
      pending: []
    });
    expect(shard.keys('room/')).toEqual([]);
    expect(services.validator.map(({ route }) => route)).toEqual([
      '/start',
      '/void'
    ]);
  });

  test('without the bindings a report awards nothing but still deletes the room', async () => {
    const shard = createShard(createStore(), {
      ACCOUNTS_SERVICE_SECRET: SECRET
    });
    const { id, white } = await launched(shard);
    expect((await shard.call(finish(id, white.token))).value).toEqual({
      ok: true,
      pending: []
    });
    expect(shard.keys('room/')).toEqual([]);
  });
});
