// Black-box checks of the directory shard's cold storage through ordinary directory calls: a room whose host stops
// polling leaves the hot `room/` set for `reserved/<id>` with a `seat/<session>` index, is hidden from discovery, still
// blocks its players from seating elsewhere, comes back hot for the same bearer, and is gone after an explicit leave.
// The store is an in-memory Durable Object stand-in: values are structured clones, and a transaction commits only when
// its work resolves. The clock is Bun's system time, moved between calls.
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

import { ClassicDirectory } from './worker.ts';

/** The fixed start of the fixture clock. */
const T0 = new Date('2026-11-24T12:00:00Z').getTime();
/** Longer than the directory's 90 s host-presence window. */
const DORMANT_MS = 5 * 60_000;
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
  /** The transaction surface `ClassicDirectory` uses, over a private working copy. */
  const transaction = async <T>(
    work: (tx: {
      delete(key: string): Promise<boolean>;
      get<V>(key: string): Promise<undefined | V>;
      list<V>(options: { prefix: string }): Promise<Map<string, V>>;
      put(key: string, value: unknown): Promise<void>;
    }) => Promise<T>
  ): Promise<T> => {
    const copy = new Map(
      [...data].map(([key, value]) => [key, structuredClone(value)])
    );
    const result = await work({
      /** Removes a key from the working copy. */
      delete: (key) => Promise.resolve(copy.delete(key)),
      /** Reads a clone of one value. */
      get: <V>(key: string) => {
        reads.push(key);
        return Promise.resolve(structuredClone(copy.get(key)) as undefined | V);
      },
      /** Reads clones of every value under a prefix, in key order. */
      list: <V>({ prefix }: { prefix: string }) =>
        Promise.resolve(
          new Map(
            [...copy]
              .filter(([key]) => key.startsWith(prefix))
              .toSorted(([a], [b]) => a.localeCompare(b))
              .map(([key, value]) => [key, structuredClone(value) as V])
          )
        ),
      /** Writes a clone of one value. */
      put: (key, value) => {
        copy.set(key, structuredClone(value));
        return Promise.resolve();
      }
    });
    data.clear();
    for (const [key, value] of copy) data.set(key, value);
    return result;
  };
  return { data, reads, transaction };
};

/** A fresh shard with a typed call helper. */
const createShard = (store = createStore()) => {
  const directory = new ClassicDirectory({
    storage: { transaction: store.transaction }
  });
  /** Posts one MessagePack directory frame and decodes the reply. */
  const call = async (fields: Record<string, unknown>) => {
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
  return { call, keys, store };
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

describe('the directory shard keeps dormant rooms cold and reserved', () => {
  beforeEach(() => setSystemTime(new Date(T0)));
  afterEach(() => setSystemTime());

  test('a host that stops polling is hidden, moved to cold storage and keeps its seat reserved', async () => {
    const shard = createShard();
    const owner = player('a', 'Owner');
    const guest = player('b', 'Guest');
    const other = player('c', 'Other');

    expect((await create(shard, owner, roomId('1'), 'Owner room')).status).toBe(
      200
    );
    expect(
      (
        await shard.call({
          ...guest,
          id: roomId('1'),
          op: 'join',
          verifier: ''
        })
      ).status
    ).toBe(200);
    expect(await listed(shard)).toEqual([roomId('1')]);
    expect(shard.keys('room/')).toEqual(['room/' + roomId('1')]);

    // The owner goes quiet; another browser's ordinary call is what moves the room to cold storage.
    setSystemTime(new Date(T0 + DORMANT_MS));
    expect((await create(shard, other, roomId('2'), 'Other room')).status).toBe(
      200
    );
    expect(shard.keys('room/')).toEqual(['room/' + roomId('2')]);
    expect(shard.keys('reserved/')).toEqual(['reserved/' + roomId('1')]);
    expect(shard.keys('seat/')).toEqual([
      'seat/' + owner.session,
      'seat/' + guest.session
    ]);
    expect(shard.store.data.get('seat/' + owner.session)).toBe(roomId('1'));
    expect(await listed(shard)).toEqual([roomId('2')]);

    // Neither seated session may create or join another room while the reservation holds.
    expect(await create(shard, owner, roomId('3'), 'Second room')).toEqual({
      status: 400,
      value: 'Leave current room first'
    });
    expect(
      await shard.call({ ...owner, id: roomId('2'), op: 'join', verifier: '' })
    ).toEqual({
      status: 400,
      value: 'Leave current room first'
    });
    expect(
      await shard.call({ ...guest, id: roomId('2'), op: 'join', verifier: '' })
    ).toEqual({
      status: 400,
      value: 'Leave current room first'
    });
    expect(shard.keys('room/')).toEqual(['room/' + roomId('2')]);
    expect(shard.keys('reserved/')).toEqual(['reserved/' + roomId('1')]);
  });

  test('the same bearer resumes the room hot, and an explicit leave releases every key', async () => {
    const shard = createShard();
    const owner = player('a', 'Owner');
    const other = player('c', 'Other');

    await create(shard, owner, roomId('1'), 'Owner room');
    setSystemTime(new Date(T0 + DORMANT_MS));
    await shard.call({ channel: 1, op: 'list' });
    expect(shard.keys('reserved/')).toEqual(['reserved/' + roomId('1')]);

    // Resume: a poll with the room id and the same bearer finds the cold room and makes it hot again.
    const resumed = await shard.call({
      id: roomId('1'),
      op: 'poll',
      session: owner.session,
      token: owner.token
    });
    expect(resumed.status).toBe(200);
    expect((resumed.value as { host: boolean; id: string }).id).toBe(
      roomId('1')
    );
    expect((resumed.value as { host: boolean }).host).toBe(true);
    expect(shard.keys('room/')).toEqual(['room/' + roomId('1')]);
    expect(shard.keys('reserved/')).toEqual([]);
    expect(shard.keys('seat/')).toEqual([]);
    expect(await listed(shard)).toEqual([roomId('1')]);

    // A different bearer cannot act on it.
    expect(
      await shard.call({ id: roomId('1'), op: 'poll', token: other.token })
    ).toEqual({
      status: 400,
      value: 'Membership expired'
    });

    // Release: the host leaves, the room and its seats are gone, and the owner may host again.
    expect(
      await shard.call({
        id: roomId('1'),
        op: 'leave',
        session: owner.session,
        token: owner.token
      })
    ).toEqual({
      status: 200,
      value: null
    });
    expect(
      [...shard.store.data.keys()].filter((key) => !key.startsWith('chat/'))
    ).toEqual([]);
    expect((await create(shard, owner, roomId('3'), 'Fresh room')).status).toBe(
      200
    );
  });

  test('an explicit leave from a room that is still cold releases its reservation', async () => {
    const shard = createShard();
    const owner = player('a', 'Owner');
    const guest = player('b', 'Guest');

    await create(shard, owner, roomId('1'), 'Owner room');
    await shard.call({ ...guest, id: roomId('1'), op: 'join', verifier: '' });
    setSystemTime(new Date(T0 + DORMANT_MS));
    await shard.call({ channel: 1, op: 'list' });
    expect(shard.keys('seat/')).toEqual([
      'seat/' + owner.session,
      'seat/' + guest.session
    ]);

    // The guest leaves while the host is away: the room stays cold for the host, the guest's seat is freed.
    expect(
      (
        await shard.call({
          id: roomId('1'),
          op: 'leave',
          session: guest.session,
          token: guest.token
        })
      ).status
    ).toBe(200);
    expect(shard.keys('reserved/')).toEqual(['reserved/' + roomId('1')]);
    expect(shard.keys('seat/')).toEqual(['seat/' + owner.session]);
    expect((await create(shard, guest, roomId('2'), 'Guest room')).status).toBe(
      200
    );

    // The host leaves from cold storage without resuming first: nothing of the room remains.
    expect(
      (
        await shard.call({
          id: roomId('1'),
          op: 'leave',
          session: owner.session,
          token: owner.token
        })
      ).status
    ).toBe(200);
    expect(shard.keys('reserved/')).toEqual([]);
    expect(shard.keys('seat/')).toEqual([]);
    expect(shard.keys('room/')).toEqual(['room/' + roomId('2')]);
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
    setSystemTime(new Date(T0 + DORMANT_MS));
    await shard.call({ channel: 1, op: 'list' });
    expect(shard.keys('reserved/')).toEqual(['reserved/' + roomId('1')]);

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

  test('a cold seat under the same release still refuses a second room, and the refusal writes nothing', async () => {
    const shard = createShard();
    const owner = player('a', 'Owner');

    await create(shard, owner, roomId('1'), 'Owner room');
    setSystemTime(new Date(T0 + DORMANT_MS));
    expect(await create(shard, owner, roomId('2'), 'Second room')).toEqual({
      status: 400,
      value: 'Leave current room first'
    });
    // The refused transaction is rolled back, so even the move to cold storage it computed is not committed.
    expect(shard.keys('room/')).toEqual(['room/' + roomId('1')]);
    expect(shard.keys('reserved/')).toEqual([]);
    await shard.call({ channel: 1, op: 'list' });
    expect(await create(shard, owner, roomId('2'), 'Second room')).toEqual({
      status: 400,
      value: 'Leave current room first'
    });
    expect(shard.keys('reserved/')).toEqual(['reserved/' + roomId('1')]);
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
