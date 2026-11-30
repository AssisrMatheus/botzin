// spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import { directoryRequest, type Rooms } from './directory.ts';

const SECRET = 'identity-test-secret';
const VERSIONS = { assets: 'b', client: 'a', sim: 'c' };
const encoder = new TextEncoder();

/** Encodes bytes as unpadded base64url. */
const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/** HMAC-SHA256 over `data` with raw `key` bytes. */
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

/** Signs a ticket the way `sign_seat_ticket` does (`docs/specs/networking/accounts.md#progression`). */
const mint = async (
  claims: {
    account: string;
    exp?: number;
    level: number;
    patent: number;
    rank: null | number;
  },
  secret = SECRET
) => {
  const payload = base64Url(
    encoder.encode(
      JSON.stringify({
        exp: Math.floor(Date.now() / 1000) + 300,
        v: 1,
        ...claims
      })
    )
  );
  const key = await hmac(
    encoder.encode(secret),
    encoder.encode('botzin-seat-ticket-v1')
  );
  return `${payload}.${base64Url(await hmac(key, encoder.encode(payload)))}`;
};

/** A directory with one shared room list and a call helper that verifies tickets with `SECRET`. */
const setup = () => {
  const rooms: Rooms = [];
  let counter = 0;
  /** Round trips one frame through the HTTP entry point. */
  const call = async (
    fields: Record<string, unknown>,
    secret: null | string = SECRET
  ) => {
    const response = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions: VERSIONS, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, [])),
      secret ?? undefined
    );
    const body = decode(await response.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: response.status, value: body.value };
  };
  /** A fresh browser identity. */
  const who = () => {
    counter += 1;
    const seed = counter.toString(16).padStart(2, '0');
    return {
      nickname: 'Player' + String(counter),
      publicKey: '04' + seed.repeat(64),
      token: seed.repeat(32)
    };
  };
  /** Room settings for `channel`. */
  const settings = (channel: number) => ({
    bots: 1,
    channel,
    map: 'world_1',
    turnSeconds: 21,
    wind: true
  });
  /** Opens a room on `channel` as a fresh browser. */
  const create = (
    channel: number,
    extra: Record<string, unknown> = {},
    id = 'a'.repeat(32)
  ) =>
    call({
      ...who(),
      id,
      multi: true,
      name: 'Room',
      op: 'create',
      settings: settings(channel),
      verifier: '',
      ...extra
    });
  /** Joins room `id` as a fresh browser. */
  const join = (id: string, extra: Record<string, unknown> = {}) =>
    call({ ...who(), id, multi: true, op: 'join', verifier: '', ...extra });
  return { call, create, join, rooms };
};

test('a valid ticket puts account, level, patent and rank on the member and the snapshot', async () => {
  const { create, join, rooms } = setup();
  const host = await create(3, {
    ticket: await mint({ account: 'acc-1', level: 2, patent: 4, rank: 7 })
  });
  expect(host.status).toBe(200);
  expect(rooms[0]?.players[0]).toMatchObject({
    account: 'acc-1',
    level: 2,
    patent: 4,
    rank: 7
  });
  const guest = await join('a'.repeat(32), {});
  expect(guest.status).toBe(200);
  const players = (guest.value as { players: Record<string, unknown>[] })
    .players;
  expect(players[0]).toMatchObject({ patent: 4, rank: 7 });
  expect(players[0]).not.toHaveProperty('account');
  expect(players[1]).not.toHaveProperty('patent');
  expect(players[1]).not.toHaveProperty('rank');
  expect(rooms[0]?.players[1]).not.toHaveProperty('account');
  const ranked = await join('a'.repeat(32), {
    ticket: await mint({ account: 'acc-2', level: 1, patent: 1, rank: null })
  });
  expect(ranked.status).toBe(200);
  expect(rooms[0]?.players[2]).toMatchObject({
    account: 'acc-2',
    level: 1,
    patent: 1
  });
  expect(rooms[0]?.players[2]).not.toHaveProperty('rank');
});

test('forged, expired and other-secret tickets make the player a guest, not an account', async () => {
  const { create, rooms } = setup();
  const good = await mint({ account: 'acc-1', level: 3, patent: 9, rank: 1 });
  const [payload = '', mac = ''] = good.split('.');
  const tickets = [
    await mint(
      { account: 'acc-1', level: 3, patent: 9, rank: 1 },
      'other-secret'
    ),
    await mint({ account: 'acc-1', exp: 1, level: 3, patent: 9, rank: 1 }),
    `${payload}.${mac.slice(0, -2)}AA`,
    'garbage',
    7
  ];
  let index = 0;
  for (const ticket of tickets) {
    // A level 3 forgery would be refused on channel 1; as a guest (level 1) the room is allowed.
    const response = await create(
      1,
      { ticket },
      (index++).toString(16).padStart(32, 'c')
    );
    expect(response.status).toBe(200);
  }
  for (const room of rooms)
    expect(room.players[0]).not.toHaveProperty('account');
  for (const room of rooms) expect(room.players[0]?.level).toBeUndefined();
});

test('a ticket is ignored when the directory has no secret', async () => {
  const { call, rooms } = setup();
  const response = await call(
    {
      id: 'f'.repeat(32),
      multi: true,
      name: 'Room',
      nickname: 'Solo',
      op: 'create',
      publicKey: '04' + 'ab'.repeat(64),
      settings: {
        bots: 1,
        channel: 1,
        map: 'world_1',
        turnSeconds: 21,
        wind: true
      },
      ticket: await mint({ account: 'acc-1', level: 3, patent: 9, rank: 1 }),
      token: 'cd'.repeat(32),
      verifier: ''
    },
    null
  );
  expect(response.status).toBe(200);
  expect(rooms[0]?.players[0]).not.toHaveProperty('account');
});

test('create and join below the ticket level are refused with level_restricted whatever the client claims', async () => {
  const { create, join, rooms } = setup();
  const lie = { account: 'x', accountLevel: 1, level: 1, patent: 9, rank: 1 };
  for (const [level, channel, allowed] of [
    [2, 1, false],
    [2, 2, true],
    [2, 3, true],
    [3, 1, false],
    [3, 2, false],
    [3, 3, true],
    [1, 1, true],
    [3, 888, true]
  ] as const) {
    const ticket = await mint({
      account: 'acc-' + String(level),
      level,
      patent: 2,
      rank: null
    });
    const id = `${String(level)}${String(channel)}`.padEnd(32, 'd');
    const created = await create(channel, { ...lie, ticket }, id);
    expect(created.status).toBe(allowed ? 200 : 400);
    if (!allowed) expect(created.value).toBe('level_restricted');
  }
  // Join: a level 1 host opens channel 1; a level 2 player is refused, a guest is not.
  const roomId = 'e'.repeat(32);
  expect((await create(1, {}, roomId)).status).toBe(200);
  const refused = await join(roomId, {
    ...lie,
    ticket: await mint({ account: 'acc-9', level: 2, patent: 2, rank: null })
  });
  expect(refused.status).toBe(400);
  expect(refused.value).toBe('level_restricted');
  expect((await join(roomId, {})).status).toBe(200);
  expect(rooms.find((room) => room.id === roomId)?.players).toHaveLength(2);
});

// spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate (ADR 0062, T-523 validator:
// the `settings` op moved a room below its members' levels)
test('a channel change below any seated member level is refused, and the room keeps its channel', async () => {
  const { call, rooms } = setup();
  const id = 'f'.repeat(32);
  const host = {
    nickname: 'Veteran',
    publicKey: '04' + 'fe'.repeat(64),
    token: 'fe'.repeat(32)
  };
  /** Room settings for `channel`. */
  const settings = (channel: number) => ({
    bots: 1,
    channel,
    map: 'world_1',
    turnSeconds: 21,
    wind: true
  });
  const created = await call({
    ...host,
    id,
    multi: true,
    name: 'Room',
    op: 'create',
    settings: settings(3),
    ticket: await mint({ account: 'acc-v', level: 3, patent: 7, rank: 1 }),
    verifier: ''
  });
  expect(created.status).toBe(200);
  for (const channel of [1, 2]) {
    const moved = await call({
      id,
      op: 'settings',
      settings: settings(channel),
      token: host.token
    });
    expect(moved.status).toBe(400);
    expect(moved.value).toBe('level_restricted');
  }
  expect(rooms.find((room) => room.id === id)?.settings.channel).toBe(3);
  const allowed = await call({
    id,
    op: 'settings',
    settings: { ...settings(3), turnSeconds: 15 },
    token: host.token
  });
  expect(allowed.status).toBe(200);
});
