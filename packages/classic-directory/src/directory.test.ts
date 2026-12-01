import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import {
  type Channels,
  directoryRequest,
  liveReleases,
  type Rooms
} from './directory.ts';

test('public discovery hides credentials and scopes rooms to compatible releases', async () => {
  const rooms: Rooms = [];
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  /** Round trips a frame through the HTTP entry point. */
  const call = async (fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };
  const id = 'a'.repeat(32);
  const publicKey = await crypto.subtle
    .generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    .then((keys) => crypto.subtle.exportKey('raw', keys.publicKey))
    .then((bytes) => Buffer.from(bytes).toString('hex'));
  const settings = {
    bots: 1,
    channel: 3,
    map: 'world_1',
    turnSeconds: 21,
    wind: true
  };
  const host = { id, token: 'b'.repeat(64) };
  expect(
    (
      await call({
        ...host,
        name: 'Guest room',
        nickname: 'Host',
        op: 'create',
        publicKey,
        settings,
        verifier: ''
      })
    ).status
  ).toBe(200);
  expect((await call({ channel: 3, op: 'list' })).value).toEqual([
    {
      channel: 3,
      count: 1,
      id,
      locked: false,
      mode: 'normal',
      name: 'Guest room',
      settings
    }
  ]);
  expect(
    (
      await call({
        channel: 3,
        op: 'list',
        versions: { ...versions, sim: 'other' }
      })
    ).value
  ).toEqual([]);
  expect((await call({ ...host, op: 'start' })).status).toBe(400);
  expect(
    (await call({ ...host, op: 'settings', settings, token: 'c'.repeat(64) }))
      .status
  ).toBe(400);
  const guest = { id, token: 'c'.repeat(64) };
  const join = {
    ...guest,
    nickname: 'Guest',
    op: 'join',
    publicKey: '04' + '1'.repeat(128),
    verifier: ''
  };
  expect((await call(join)).status).toBe(200);
  expect(
    (
      await call({
        ...guest,
        nickname: 'Fake',
        op: 'rename',
        token: 'd'.repeat(64)
      })
    ).status
  ).toBe(400);
  for (const invalid of ['', '  ', 'A'.repeat(33), 'embedded\nbreak']) {
    expect(
      (await call({ ...guest, nickname: invalid, op: 'rename' })).status
    ).toBe(400);
  }
  expect(
    (
      await call({
        ...guest,
        nickname: '🚀'.repeat(32),
        op: 'rename',
        target: host.token
      })
    ).value
  ).toMatchObject({
    players: [{ nickname: 'Host' }, { nickname: '🚀'.repeat(32) }]
  });
  expect((await call({ ...guest, op: 'kick' })).status).toBe(400);
  expect(
    (await call({ ...host, op: 'ready', ready: true, settings })).status
  ).toBe(200);
  expect((await call({ ...host, op: 'kick' })).value).toMatchObject({
    players: [{ nickname: 'Host', ready: false }]
  });
  expect((await call({ ...guest, op: 'poll' })).value).toBe(
    'Membership expired'
  );
  expect((await call(join)).status).toBe(200);
  expect((await call({ ...host, op: 'leave' })).status).toBe(200);
  expect((await call({ channel: 3, op: 'list' })).value).toEqual([]);
});

test('sandbox mode validates create/join/ready/settings and stays immutable through start and rematch', async () => {
  const rooms: Rooms = [];
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  /** Round trips a frame through the HTTP entry point. */
  const call = async (fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };
  const settings = {
    bots: 1,
    channel: 1,
    map: 'world_1',
    turnSeconds: 15,
    wind: true
  };
  const hostKey = '04' + '2'.repeat(128);
  const guestKey = '04' + '3'.repeat(128);
  const host = { id: 'd'.repeat(32), token: 'e'.repeat(64) };
  const guest = { id: host.id, token: 'f'.repeat(64) };

  // Invalid mode values are rejected on create.
  for (const badMode of ['ranked', '', true, 1, null]) {
    expect(
      (
        await call({
          ...host,
          mode: badMode,
          name: 'Bad room',
          nickname: 'Host',
          op: 'create',
          publicKey: hostKey,
          settings,
          verifier: ''
        })
      ).status
    ).toBe(400);
  }
  expect(rooms).toHaveLength(0);

  // Creating a sandbox room persists and lists mode: 'sandbox'.
  const created = await call({
    ...host,
    mode: 'sandbox',
    name: 'Sandbox Lab',
    nickname: 'Host',
    op: 'create',
    publicKey: hostKey,
    settings,
    verifier: ''
  });
  expect(created.status).toBe(200);
  expect(created.value).toMatchObject({ mode: 'sandbox', name: 'Sandbox Lab' });
  expect((await call({ channel: 1, op: 'list' })).value).toEqual([
    {
      channel: 1,
      count: 1,
      id: host.id,
      locked: false,
      mode: 'sandbox',
      name: 'Sandbox Lab',
      settings
    }
  ]);

  // Joining rejects invalid mode values and mismatched expected modes.
  expect(
    (
      await call({
        ...guest,
        mode: 'invalid',
        nickname: 'Guest',
        op: 'join',
        publicKey: guestKey,
        verifier: ''
      })
    ).status
  ).toBe(400);
  const mismatchedJoin = await call({
    ...guest,
    mode: 'normal',
    nickname: 'Guest',
    op: 'join',
    publicKey: guestKey,
    verifier: ''
  });
  expect(mismatchedJoin.status).toBe(400);
  expect(mismatchedJoin.value).toBe('Admission refused');

  // Matching mode admission succeeds and exposes mode: 'sandbox'.
  const joined = await call({
    ...guest,
    mode: 'sandbox',
    nickname: 'Guest',
    op: 'join',
    publicKey: guestKey,
    verifier: ''
  });
  expect(joined.status).toBe(200);
  expect(joined.value).toMatchObject({ host: false, mode: 'sandbox' });

  // Settings updates cannot mutate mode (either top-level or inside settings).
  expect(
    (
      await call({
        ...host,
        mode: 'normal',
        op: 'settings',
        settings
      })
    ).status
  ).toBe(400);
  expect(
    (
      await call({
        ...host,
        op: 'settings',
        settings: { ...settings, mode: 'normal' }
      })
    ).status
  ).toBe(400);
  const updatedSettings = {
    ...settings,
    bots: 2,
    map: 'iceland',
    turnSeconds: 21,
    wind: false
  };
  const afterSettings = await call({
    ...host,
    op: 'settings',
    settings: updatedSettings
  });
  expect(afterSettings.status).toBe(200);
  expect(afterSettings.value).toMatchObject({
    mode: 'sandbox',
    settings: updatedSettings
  });

  // Ready rejects a mismatched mode, accepts matching mode.
  expect(
    (
      await call({
        ...host,
        mode: 'normal',
        op: 'ready',
        ready: true,
        settings: updatedSettings
      })
    ).status
  ).toBe(400);
  expect(
    (
      await call({
        ...host,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings: updatedSettings
      })
    ).status
  ).toBe(200);
  expect(
    (
      await call({
        ...guest,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings: updatedSettings
      })
    ).status
  ).toBe(200);

  // Start -> rematch -> second start preserves mode: 'sandbox'.
  const started = await call({ ...host, op: 'start' });
  expect(started.status).toBe(200);
  const firstLaunch = (started.value as { launch: string; mode: string })
    .launch;
  expect(started.value).toMatchObject({ mode: 'sandbox' });
  expect(firstLaunch).toBeTruthy();

  const hostRematch = await call({
    ...host,
    launch: firstLaunch,
    op: 'rematch'
  });
  const guestRematch = await call({
    ...guest,
    launch: firstLaunch,
    op: 'rematch'
  });
  expect(hostRematch.value).toMatchObject({ launch: null, mode: 'sandbox' });
  expect(guestRematch.value).toMatchObject({ launch: null, mode: 'sandbox' });

  expect(
    (
      await call({
        ...host,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings: updatedSettings
      })
    ).status
  ).toBe(200);
  expect(
    (
      await call({
        ...guest,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings: updatedSettings
      })
    ).status
  ).toBe(200);
  const secondStart = await call({ ...host, op: 'start' });
  expect(secondStart.status).toBe(200);
  expect(secondStart.value).toMatchObject({ mode: 'sandbox' });
  expect((secondStart.value as { launch: string }).launch).not.toBe(
    firstLaunch
  );
});

test('pre-existing stored normal rooms without a mode field default to normal', async () => {
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  const settings = {
    bots: 1,
    channel: 2,
    map: 'world_1',
    turnSeconds: 18,
    wind: true
  };
  const now = Date.now();
  const rooms: Rooms = [
    {
      id: '9'.repeat(32),
      launch: null,
      messages: [],
      name: 'Legacy Room',
      players: [
        {
          botDef: 'Bot01Shape',
          items: ['SingleCannon'],
          nickname: 'OldHost',
          publicKey: '04' + '4'.repeat(128),
          ready: false,
          returned: false,
          seen: now,
          team: 1,
          token: '7'.repeat(64)
        }
      ],
      settings,
      verifier: '',
      versions: JSON.stringify(['a', 'b', 'c'])
    }
  ];
  /** Round trips a frame through the HTTP entry point. */
  const call = async (fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };

  expect((await call({ channel: 2, op: 'list' })).value).toEqual([
    {
      channel: 2,
      count: 1,
      id: '9'.repeat(32),
      locked: false,
      mode: 'normal',
      name: 'Legacy Room',
      settings
    }
  ]);
  const joined = await call({
    id: '9'.repeat(32),
    nickname: 'Guest',
    op: 'join',
    publicKey: '04' + '5'.repeat(128),
    token: '8'.repeat(64),
    verifier: ''
  });
  expect(joined.status).toBe(200);
  expect(joined.value).toMatchObject({ mode: 'normal' });
});

test('single game per session rejects creating or joining a second room while seated, then allows re-entry after leaving', async () => {
  const rooms: Rooms = [];
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  /** Round trips a frame through the HTTP entry point. */
  const call = async (fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };
  const settings = {
    bots: 1,
    channel: 1,
    map: 'world_1',
    turnSeconds: 15,
    wind: true
  };
  const sessionA = 'a'.repeat(64);
  const sessionB = 'b'.repeat(64);

  const firstRoom = await call({
    id: '1'.repeat(32),
    name: 'Public Arena',
    nickname: 'PlayerOne',
    op: 'create',
    publicKey: '04' + '1'.repeat(128),
    session: sessionA,
    settings,
    token: '1'.repeat(64),
    verifier: ''
  });
  expect(firstRoom.status).toBe(200);

  // Same session cannot create a second room.
  const duplicateCreate = await call({
    id: '2'.repeat(32),
    name: 'Duplicate Room',
    nickname: 'PlayerOne',
    op: 'create',
    publicKey: '04' + '2'.repeat(128),
    session: sessionA,
    settings,
    token: '2'.repeat(64),
    verifier: ''
  });
  expect(duplicateCreate.status).toBe(400);
  expect(duplicateCreate.value).toBe('Leave current room first');

  // Same session cannot join its own room as a second seat.
  const duplicateJoin = await call({
    id: '1'.repeat(32),
    nickname: 'PlayerOneClone',
    op: 'join',
    publicKey: '04' + '3'.repeat(128),
    session: sessionA,
    token: '3'.repeat(64),
    verifier: ''
  });
  expect(duplicateJoin.status).toBe(400);
  expect(duplicateJoin.value).toBe('Leave current room first');

  // An independent player with a different session browses and joins the public room.
  expect((await call({ channel: 1, op: 'list' })).value).toHaveLength(1);
  const independentJoin = await call({
    id: '1'.repeat(32),
    nickname: 'PlayerTwo',
    op: 'join',
    publicKey: '04' + '4'.repeat(128),
    session: sessionB,
    token: '4'.repeat(64),
    verifier: ''
  });
  expect(independentJoin.status).toBe(200);

  // After leaving, the session can create a new room again.
  expect(
    (await call({ id: '1'.repeat(32), op: 'leave', token: '4'.repeat(64) }))
      .status
  ).toBe(200);
  expect(
    (
      await call({
        id: '3'.repeat(32),
        name: 'Second Arena',
        nickname: 'PlayerTwo',
        op: 'create',
        publicKey: '04' + '5'.repeat(128),
        session: sessionB,
        settings,
        token: '5'.repeat(64),
        verifier: ''
      })
    ).status
  ).toBe(200);
});

test('global history crosses lobby channels while channel and room chat stay scoped', async () => {
  const channels: Channels = [];
  /** Sends a real directory request to the same shared chat storage. */
  const call = async (op: string, channel: number, text?: string) => {
    const response = await directoryRequest(
      new Request('https://example.test/classic-directory', {
        body: encode({
          channel,
          nickname: 'Ana',
          op,
          text,
          versions: { assets: 'a', client: 'c', sim: 's' }
        }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change([], channels))
    );
    expect(response.status).toBe(200);
    return decode(await response.arrayBuffer());
  };
  await call('globalSay', 1, 'Everyone');
  await call('channelSay', 1, 'Channel one');
  expect(await call('globalMessages', 2)).toMatchObject({
    value: [{ text: 'Everyone' }]
  });
  expect(await call('channelMessages', 1)).toMatchObject({
    value: [{ text: 'Channel one' }]
  });
  expect(await call('channelMessages', 2)).toMatchObject({ value: [] });
});

test('global lobby chat purges lines left by the e2e harness while preserving real messages', async () => {
  const channels: Channels = [
    [],
    [],
    [],
    [],
    [
      {
        id: '1',
        nickname: 'Guest-7cf3b5',
        text: '**Global Classic bc86dd3e** [Botzin](https://server.assisr.com/)'
      },
      {
        id: '2',
        nickname: 'Guest-abcdef',
        text: 'Global Solo 6da3333f'
      },
      {
        id: '3',
        nickname: 'Adow',
        text: 'test'
      },
      {
        id: '4',
        nickname: 'Adow',
        text: '**Global Classic bc86dd3e** [Botzin](https://server.assisr.com/)'
      },
      {
        id: '5',
        nickname: 'Guest-123456',
        text: 'test'
      }
    ]
  ];
  const response = await directoryRequest(
    new Request('https://example.test/classic-directory', {
      body: encode({
        channel: 1,
        nickname: 'Adow',
        op: 'globalMessages',
        versions: { assets: 'a', client: 'c', sim: 's' }
      }),
      headers: { 'content-type': 'application/msgpack' },
      method: 'POST'
    }),
    (change) => Promise.resolve(change([], channels))
  );
  expect(response.status).toBe(200);
  const result = decode(await response.arrayBuffer()) as {
    value: { id: string; nickname: string; text: string }[];
  };
  expect(result.value).toEqual([
    { id: '3', nickname: 'Adow', text: 'test' },
    {
      id: '4',
      nickname: 'Adow',
      text: '**Global Classic bc86dd3e** [Botzin](https://server.assisr.com/)'
    },
    { id: '5', nickname: 'Guest-123456', text: 'test' }
  ]);
  expect(channels[4]).toEqual(result.value);
});

test('ten seats balance admissions and require equal ready teams before a host launch', async () => {
  const rooms: Rooms = [];
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  const id = '8'.repeat(32);
  const settings = {
    bots: 1,
    channel: 1,
    map: 'world_1',
    turnSeconds: 15,
    wind: true
  };
  /** Sends one admission or room command as the specified seat. */
  const call = async (seat: number, fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({
          id,
          multi: true,
          nickname: 'Guest' + String(seat),
          publicKey: '04' + seat.toString(16).padStart(2, '0').repeat(64),
          token: seat.toString(16).padStart(2, '0').repeat(32),
          verifier: '',
          versions,
          ...fields
        }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };
  expect(
    (await call(0, { name: 'Full room', op: 'create', settings })).status
  ).toBe(200);
  for (let seat = 1; seat < 10; seat++) {
    expect(await call(seat, { op: 'join' })).toMatchObject({
      status: 200,
      value: { slot: seat }
    });
    const roster = rooms[0]?.players ?? [];
    expect(
      Math.abs(
        roster.filter((p) => p.team === 1).length -
          roster.filter((p) => p.team === 2).length
      )
    ).toBeLessThanOrEqual(1);
  }
  expect((await call(10, { op: 'join' })).status).toBe(400);
  expect(
    (
      await call(0, {
        op: 'profile',
        profile: {
          attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
          botDef: 'Bot01Shape',
          items: [],
          team: rooms[0]?.players[0]?.team === 1 ? 2 : 1
        }
      })
    ).status
  ).toBe(400);
  for (let seat = 0; seat < 10; seat++) {
    expect(
      (await call(seat, { op: 'ready', ready: true, settings })).status
    ).toBe(200);
  }
  const launch = rooms[0]?.nextLaunch;
  if (!launch) throw new Error('Missing launch challenge');
  const keyEnvelopes = rooms[0]?.players.map((p, seat) => ({
    envelope: seat.toString(16).padStart(2, '0').repeat(60),
    publicKey: p.publicKey
  }));
  expect((await call(1, { keyEnvelopes, launch, op: 'start' })).status).toBe(
    400
  );
  expect(
    (await call(0, { keyEnvelopes: [], launch, op: 'start' })).status
  ).toBe(400);
  expect(
    (await call(0, { keyEnvelopes, launch: '0'.repeat(32), op: 'start' }))
      .status
  ).toBe(400);
  expect(await call(0, { keyEnvelopes, launch, op: 'start' })).toMatchObject({
    status: 200,
    value: { keyEnvelope: keyEnvelopes?.[0]?.envelope, launch, slot: 0 }
  });
  for (let seat = 1; seat < 10; seat++) {
    expect(await call(seat, { op: 'poll' })).toMatchObject({
      status: 200,
      value: { keyEnvelope: keyEnvelopes?.[seat]?.envelope, launch, slot: seat }
    });
  }
  expect((await call(10, { op: 'join' })).status).toBe(400);
  expect(
    (
      await call(0, {
        id: '9'.repeat(32),
        name: 'Other build',
        op: 'create',
        settings,
        versions: { ...versions, sim: 'new' }
      })
    ).status
  ).toBe(400);
  expect(await call(5, { launch, op: 'rematch', tick: 120 })).toMatchObject({
    status: 200,
    value: { launch: null }
  });
  expect(await call(0, { op: 'poll' })).toMatchObject({
    status: 200,
    value: { departures: [{ slot: 5, tick: 120 }], launch }
  });
  expect((await call(5, { op: 'leave' })).status).toBe(200);
  expect(await call(9, { op: 'poll' })).toMatchObject({
    status: 200,
    value: { launch, slot: 9 }
  });
  for (let seat = 0; seat < 10; seat++) {
    if (seat !== 5)
      expect((await call(seat, { launch, op: 'rematch' })).status).toBe(200);
  }
  expect((await call(0, { op: 'poll' })).value).not.toHaveProperty(
    'keyEnvelope'
  );
  expect(
    (
      await call(0, {
        op: 'kick',
        publicKey: keyEnvelopes?.[7]?.publicKey,
        slot: 4
      })
    ).status
  ).toBe(400);
  expect(
    (
      await call(0, {
        op: 'kick',
        publicKey: keyEnvelopes?.[4]?.publicKey,
        slot: 4
      })
    ).status
  ).toBe(200);
  expect((await call(4, { op: 'poll' })).status).toBe(400);
  expect(await call(9, { op: 'poll' })).toMatchObject({
    status: 200,
    value: { slot: 7 }
  });
});

// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
test('a lone ready room owner can start on either team and reopen the room while multiplayer equal-team rules hold', async () => {
  const rooms: Rooms = [];
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  const settings = {
    bots: 1,
    channel: 1,
    map: 'world_1',
    turnSeconds: 15,
    wind: true
  };
  /** Sends one directory request against the shared in-memory shard. */
  const call = async (fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };
  const hostKey = '04' + 'a'.repeat(128);
  const guestKey = '04' + 'b'.repeat(128);
  const host = { id: '5'.repeat(32), multi: true, token: '1'.repeat(64) };
  const guest = { id: host.id, multi: true, token: '2'.repeat(64) };

  const created = await call({
    ...host,
    mode: 'sandbox',
    name: 'Solo Room',
    nickname: 'Host',
    op: 'create',
    publicKey: hostKey,
    settings,
    verifier: ''
  });
  expect(created.status).toBe(200);
  const firstChallenge = (created.value as { nextLaunch: string }).nextLaunch;
  expect(firstChallenge).toMatch(/^[0-9a-f]{32}$/u);

  // Switch host explicitly to team 2 (White) to prove solo start works on either team.
  expect(
    (
      await call({
        ...host,
        op: 'profile',
        profile: {
          attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
          botDef: 'Bot01Shape',
          items: ['SingleCannon'],
          team: 2
        }
      })
    ).status
  ).toBe(200);

  // Lone owner cannot start while unready.
  const envelope = 'c'.repeat(120);
  expect(
    await call({
      ...host,
      keyEnvelopes: [{ envelope, publicKey: hostKey }],
      launch: firstChallenge,
      op: 'start'
    })
  ).toEqual({ status: 400, value: 'All players must be ready' });

  // Once ready, lone owner launches with one sealed envelope; room leaves listings and refuses joins.
  expect(
    (
      await call({
        ...host,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings
      })
    ).status
  ).toBe(200);
  const started = await call({
    ...host,
    keyEnvelopes: [{ envelope, publicKey: hostKey }],
    launch: firstChallenge,
    op: 'start'
  });
  expect(started).toMatchObject({
    status: 200,
    value: {
      host: true,
      keyEnvelope: envelope,
      launch: firstChallenge,
      mode: 'sandbox',
      players: [{ nickname: 'Host', ready: true, team: 2 }],
      slot: 0
    }
  });
  expect((await call({ channel: 1, op: 'list' })).value).toEqual([]);
  expect(
    await call({
      ...guest,
      mode: 'sandbox',
      nickname: 'Guest',
      op: 'join',
      publicKey: guestKey,
      verifier: ''
    })
  ).toEqual({ status: 400, value: 'Admission refused' });

  // Returning reopens the room with a fresh challenge, cleared ready vote, preserved team and mode.
  const reopened = await call({
    ...host,
    launch: firstChallenge,
    op: 'rematch'
  });
  expect(reopened).toMatchObject({
    status: 200,
    value: {
      launch: null,
      mode: 'sandbox',
      players: [{ nickname: 'Host', ready: false, team: 2 }]
    }
  });
  const secondChallenge = (reopened.value as { nextLaunch: string }).nextLaunch;
  expect(secondChallenge).toMatch(/^[0-9a-f]{32}$/u);
  expect(secondChallenge).not.toBe(firstChallenge);

  // Once a second player joins, opposing-team and all-ready rules apply unchanged.
  expect(
    (
      await call({
        ...guest,
        mode: 'sandbox',
        nickname: 'Guest',
        op: 'join',
        publicKey: guestKey,
        verifier: ''
      })
    ).status
  ).toBe(200);
  // Put guest on the same team as host (team 2) and ready both: start must fail with Choose opposing teams.
  expect(
    (
      await call({
        ...guest,
        op: 'profile',
        profile: {
          attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
          botDef: 'Bot01Shape',
          items: ['SingleCannon'],
          team: 2
        }
      })
    ).status
  ).toBe(200);
  expect(
    (
      await call({
        ...host,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings
      })
    ).status
  ).toBe(200);
  expect(
    (
      await call({
        ...guest,
        mode: 'sandbox',
        op: 'ready',
        ready: true,
        settings
      })
    ).status
  ).toBe(200);
  expect(
    await call({
      ...host,
      keyEnvelopes: [
        { envelope, publicKey: hostKey },
        { envelope: 'd'.repeat(120), publicKey: guestKey }
      ],
      launch: secondChallenge,
      op: 'start'
    })
  ).toEqual({ status: 400, value: 'Choose opposing teams' });

  // Legacy non-multi rooms keep their two-seat start requirement even when the host is ready.
  const legacyHost = { id: '6'.repeat(32), token: '3'.repeat(64) };
  expect(
    (
      await call({
        ...legacyHost,
        name: 'Legacy Solo',
        nickname: 'OldHost',
        op: 'create',
        publicKey: '04' + 'e'.repeat(128),
        settings,
        verifier: ''
      })
    ).status
  ).toBe(200);
  expect(
    (await call({ ...legacyHost, op: 'ready', ready: true, settings })).status
  ).toBe(200);
  expect(await call({ ...legacyHost, op: 'start' })).toEqual({
    status: 400,
    value: 'All players must be ready'
  });
});

test('INV-NET-008 the room service refuses any attribute allocation outside 50..=200 or not adding up to 400', async () => {
  // spec: docs/specs/game/player-attributes.md#validation
  const rooms: Rooms = [];
  const versions = { assets: 'b', client: 'a', sim: 'c' };
  /** Round trips a frame through the HTTP entry point. */
  const call = async (fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({ versions, ...fields }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, []))
    );
    const body = decode(await result.arrayBuffer());
    if (body instanceof Error) throw body;
    return { status: result.status, value: body.value };
  };
  const id = 'd'.repeat(32);
  const publicKey = '04' + '1'.repeat(128);
  const settings = {
    bots: 1,
    channel: 3,
    map: 'world_1',
    turnSeconds: 21,
    wind: true
  };
  const host = { id, token: 'b'.repeat(64) };
  const guest = { id, token: 'c'.repeat(64) };
  const good = { dx: 100, ht: 100, iq: 100, st: 100 };
  /** Builds a profile around one attributes value. */
  const profileOf = (attributes: unknown) => ({
    attributes,
    botDef: 'Bot01Shape',
    items: ['SingleCannon'],
    team: 1
  });
  const { botDef, items, team } = profileOf(good);
  const withoutAttributes = { botDef, items, team };
  const cheats: [string, unknown][] = [
    ['all in one stat', { dx: 0, ht: 0, iq: 0, st: 400 }],
    ['sum 401', { dx: 101, ht: 100, iq: 100, st: 100 }],
    ['sum 399', { dx: 99, ht: 100, iq: 100, st: 100 }],
    ['value 201', { dx: 99, ht: 50, iq: 50, st: 201 }],
    ['value 49', { dx: 151, ht: 100, iq: 100, st: 49 }],
    ['float', { dx: 99.5, ht: 100, iq: 100.5, st: 100 }],
    ['string', { dx: '100', ht: 100, iq: 100, st: 100 }],
    ['negative', { dx: -100, ht: 200, iq: 150, st: 150 }],
    ['NaN', { dx: Number.NaN, ht: 100, iq: 100, st: 100 }],
    ['Infinity', { dx: Infinity, ht: 100, iq: 100, st: 100 }],
    ['missing key', { dx: 100, ht: 100, st: 200 }],
    ['extra key', { ...good, xp: 0 }],
    ['null', null],
    ['array', [100, 100, 100, 100]],
    ['empty object', {}]
  ];
  expect(
    (
      await call({
        ...host,
        name: 'Attr room',
        nickname: 'Host',
        op: 'create',
        profile: profileOf(good),
        publicKey,
        settings,
        verifier: ''
      })
    ).status
  ).toBe(200);
  const join = {
    ...guest,
    nickname: 'Guest',
    op: 'join',
    publicKey: '04' + '2'.repeat(128),
    verifier: ''
  };
  const refusals: [string, Record<string, unknown>][] = [
    ...cheats.map(([name, value]): [string, Record<string, unknown>] => [
      name,
      profileOf(value)
    ]),
    ['attributes missing', withoutAttributes]
  ];
  for (const [name, profile] of refusals) {
    // Create and join with the cheating profile.
    expect(
      (
        await call({
          ...join,
          id: 'e'.repeat(32),
          name: 'x',
          op: 'create',
          profile,
          settings
        })
      ).status,
      `create: ${name}`
    ).toBe(400);
    expect((await call({ ...join, profile })).status, `join: ${name}`).toBe(
      400
    );
  }
  expect(rooms.length).toBe(1);
  expect(rooms[0]?.players.length).toBe(1);
  expect((await call({ ...join, profile: profileOf(good) })).status).toBe(200);
  for (const [name, profile] of refusals) {
    expect(
      (await call({ ...guest, op: 'profile', profile })).status,
      `profile: ${name}`
    ).toBe(400);
  }
  // A refused update leaves the stored allocation untouched.
  expect(rooms[0]?.players[1]?.attributes).toEqual(good);
  const spread = { dx: 50, ht: 100, iq: 50, st: 200 };
  expect(
    (await call({ ...guest, op: 'profile', profile: profileOf(spread) })).status
  ).toBe(200);
  const seen = (await call({ ...host, op: 'poll' })).value as {
    players: { attributes: unknown }[];
  };
  expect(seen.players.map((p) => p.attributes)).toEqual([good, spread]);
  // A stored member from before attributes existed still yields a valid snapshot.
  delete rooms[0]?.players[0]?.attributes;
  const legacy = (await call({ ...host, op: 'poll' })).value as {
    players: { attributes: unknown }[];
  };
  expect(legacy.players[0]?.attributes).toEqual(good);
});

// spec: docs/specs/networking/classic-directory.md#live-releases
test('live releases list each live room version once and skip dead or malformed rooms', () => {
  /** A room whose only attached player was last seen at `seen`. */
  const room = (versions: string, seen: number) =>
    ({ players: [{ seen }], versions }) as unknown as Rooms[number];
  const a = JSON.stringify(['c2', 'a1', 's1']);
  const b = JSON.stringify(['c1', 'a1', 's1']);
  const rooms: Rooms = [
    room(a, 1_000_000),
    room(a, 1_000_000),
    room(b, 1_000_000),
    room(JSON.stringify(['c0', 'a0', 's0']), 0),
    room('not json', 1_000_000),
    room(JSON.stringify(['c9']), 1_000_000)
  ];
  expect(liveReleases(rooms, 1_000_001)).toEqual({
    clients: ['c1', 'c2'],
    releases: [
      { assets: 'a1', client: 'c1', sim: 's1' },
      { assets: 'a1', client: 'c2', sim: 's1' }
    ]
  });
});
