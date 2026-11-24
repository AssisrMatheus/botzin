import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import { type Channels, directoryRequest, type Rooms } from './directory.ts';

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
