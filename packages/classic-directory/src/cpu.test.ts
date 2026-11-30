// spec: docs/specs/game/cpu-players.md#rooms
import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import { directoryRequest, type Rooms } from './directory.ts';

const versions = { assets: 'b', client: 'a', sim: 'c' };
const id = 'a'.repeat(32);
const settings = {
  bots: 1,
  channel: 1,
  map: 'world_1',
  turnSeconds: 15,
  wind: true
};
const host = { id, token: 'b'.repeat(64) };

/** A directory with a shared in-memory shard, called through the HTTP entry point. */
const harness = () => {
  const rooms: Rooms = [];
  /** Round trips one frame. */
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
  return { call, rooms };
};

/** A player's public key, unique per index. */
const keyOf = (index: number) => '04' + String(index).repeat(128);
/** The bearer of the `index`th guest. */
const guestOf = (index: number) => ({
  id,
  token: String(index).repeat(64)
});

/** Creates a multi room hosted on `team` and returns its harness. */
const open = async (team: 1 | 2) => {
  const world = harness();
  await world.call({
    ...host,
    multi: true,
    name: 'Cpu room',
    nickname: 'Host',
    op: 'create',
    publicKey: keyOf(0),
    settings,
    verifier: ''
  });
  const profile = {
    attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
    botDef: 'Bot01Shape',
    items: ['SingleCannon'],
    team
  };
  await world.call({ ...host, op: 'profile', profile });
  return { ...world, profile };
};

/** Joins guest `index` and puts it on `team`. */
const seat = async (
  world: Awaited<ReturnType<typeof open>>,
  index: number,
  team: 1 | 2
) => {
  const guest = guestOf(index);
  const joined = await world.call({
    ...guest,
    multi: true,
    nickname: `Guest${String(index)}`,
    op: 'join',
    publicKey: keyOf(index),
    verifier: ''
  });
  expect(joined.status).toBe(200);
  await world.call({
    ...guest,
    op: 'profile',
    profile: { ...world.profile, team }
  });
  return guest;
};

test('the host adds, changes and removes CPUs by index, any number per team, and everyone sees them', async () => {
  const world = await open(1);
  const guest = await seat(world, 1, 2);
  const added = await world.call({
    ...host,
    difficulty: 'pro',
    op: 'cpu',
    team: 2
  });
  expect(added).toMatchObject({
    status: 200,
    value: { cpus: [{ difficulty: 'pro', team: 2 }] }
  });
  expect(
    ((await world.call({ ...guest, op: 'poll' })).value as { cpus: unknown })
      .cpus
  ).toEqual([{ difficulty: 'pro', team: 2 }]);
  // A second CPU on the same team keeps insertion order.
  await world.call({ ...host, difficulty: 'novice', op: 'cpu', team: 2 });
  await world.call({ ...host, difficulty: 'advanced', op: 'cpu', team: 1 });
  expect(world.rooms[0]?.cpus).toEqual([
    { difficulty: 'pro', team: 2 },
    { difficulty: 'novice', team: 2 },
    { difficulty: 'advanced', team: 1 }
  ]);
  expect(
    (await world.call({ ...host, difficulty: 'advanced', index: 1, op: 'cpu' }))
      .value
  ).toMatchObject({
    cpus: [
      { difficulty: 'pro', team: 2 },
      { difficulty: 'advanced', team: 2 },
      { difficulty: 'advanced', team: 1 }
    ]
  });
  expect(
    (await world.call({ ...host, difficulty: null, index: 0, op: 'cpu' })).value
  ).toMatchObject({
    cpus: [
      { difficulty: 'advanced', team: 2 },
      { difficulty: 'advanced', team: 1 }
    ]
  });
  expect(
    await world.call({ ...host, difficulty: null, index: 2, op: 'cpu' })
  ).toEqual({ status: 400, value: 'No such CPU' });
  expect(
    await world.call({ ...host, difficulty: 'pro', index: 5, op: 'cpu' })
  ).toEqual({ status: 400, value: 'No such CPU' });
  await world.call({ ...host, difficulty: null, index: 1, op: 'cpu' });
  await world.call({ ...host, difficulty: null, index: 0, op: 'cpu' });
  expect(world.rooms[0]?.cpus).toBeUndefined();
});

test('only the host changes CPUs, and only with valid fields before the launch', async () => {
  const world = await open(1);
  const guest = await seat(world, 1, 2);
  expect(
    await world.call({ ...guest, difficulty: 'pro', op: 'cpu', team: 2 })
  ).toEqual({ status: 400, value: 'Only the room host can change the CPUs' });
  for (const bad of [
    { difficulty: 'expert', team: 1 },
    { difficulty: 'pro', team: 3 },
    { difficulty: 'pro', team: 'red' },
    { difficulty: null, team: 1 },
    { difficulty: 'pro', index: 1.5 },
    { difficulty: 'expert', index: 0 }
  ])
    expect(
      (await world.call({ ...host, op: 'cpu', ...bad })).status,
      JSON.stringify(bad)
    ).toBe(400);
  expect(world.rooms[0]?.cpus).toBeUndefined();
});

test('CPUs count toward team and room capacity', async () => {
  const world = await open(1);
  for (const index of [1, 2]) await seat(world, index, 1);
  // Three players on team 1: two CPUs fit, a third is refused as the team is full.
  expect(
    (await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 1 }))
      .status
  ).toBe(200);
  expect(
    (await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 1 }))
      .status
  ).toBe(200);
  expect(
    await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 1 })
  ).toEqual({ status: 400, value: 'Team is full' });
  // A player cannot join a team the CPUs fill: the room counts them.
  for (const index of [3, 4])
    expect(
      (
        await world.call({
          ...guestOf(index),
          multi: true,
          nickname: `Guest${String(index)}`,
          op: 'join',
          publicKey: keyOf(index),
          verifier: ''
        })
      ).status
    ).toBe(200);
  for (const index of [3, 4]) {
    const mover = guestOf(index);
    expect(
      (
        await world.call({
          ...mover,
          op: 'profile',
          profile: { ...world.profile, team: 1 }
        })
      ).value
    ).toBe('Team is full');
  }
  // Fill team 2 with CPUs: the room is at ten seats and refuses the next player.
  await world.call({ ...host, difficulty: 'novice', op: 'cpu', team: 2 });
  expect((await world.call({ channel: 1, op: 'list' })).value).toMatchObject([
    { capacity: 10, count: 8 }
  ]);
  for (let i = 0; i < 2; i++)
    await world.call({ ...host, difficulty: 'novice', op: 'cpu', team: 2 });
  expect(world.rooms[0]?.cpus?.length).toBe(5);
  expect((await world.call({ channel: 1, op: 'list' })).value).toMatchObject([
    { capacity: 10, count: 10 }
  ]);
  expect(
    (
      await world.call({
        ...guestOf(9),
        multi: true,
        nickname: 'Late',
        op: 'join',
        publicKey: keyOf(9),
        verifier: ''
      })
    ).value
  ).toBe('Admission refused');
});

test('start counts CPUs for the equal-teams rule and needs no envelope for them', async () => {
  const world = await open(1);
  await world.call({ ...host, op: 'ready', ready: true, settings });
  // One player against nobody is refused only while the room has another seat; alone it still starts.
  await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 1 });
  await world.call({ ...host, op: 'ready', ready: true, settings });
  expect(await world.call({ ...host, op: 'start' })).toEqual({
    status: 400,
    value: 'Choose opposing teams'
  });
  await world.call({ ...host, difficulty: null, index: 0, op: 'cpu' });
  await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 2 });
  const ready = await world.call({
    ...host,
    op: 'ready',
    ready: true,
    settings
  });
  expect(ready.status).toBe(200);
  const nextLaunch = (ready.value as { nextLaunch: string }).nextLaunch;
  const started = await world.call({
    ...host,
    keyEnvelopes: [{ envelope: 'd'.repeat(120), publicKey: keyOf(0) }],
    launch: nextLaunch,
    op: 'start'
  });
  expect(started).toMatchObject({
    status: 200,
    value: { cpus: [{ difficulty: 'pro', team: 2 }], launch: nextLaunch }
  });
  // No CPU changes once the round runs.
  expect(
    (await world.call({ ...host, difficulty: 'novice', op: 'cpu', team: 1 }))
      .status
  ).toBe(400);
});

test('several CPUs per team count for the equal-teams rule', async () => {
  const world = await open(1);
  await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 2 });
  await world.call({ ...host, difficulty: 'pro', op: 'cpu', team: 2 });
  await world.call({ ...host, op: 'ready', ready: true, settings });
  // One player against two CPUs.
  expect(await world.call({ ...host, op: 'start' })).toEqual({
    status: 400,
    value: 'Choose opposing teams'
  });
  await world.call({ ...host, difficulty: 'novice', op: 'cpu', team: 1 });
  const ready = await world.call({
    ...host,
    op: 'ready',
    ready: true,
    settings
  });
  const nextLaunch = (ready.value as { nextLaunch: string }).nextLaunch;
  expect(
    (
      await world.call({
        ...host,
        keyEnvelopes: [{ envelope: 'd'.repeat(120), publicKey: keyOf(0) }],
        launch: nextLaunch,
        op: 'start'
      })
    ).status
  ).toBe(200);
});

test('CPUs stay when a player leaves or the round reopens', async () => {
  const world = await open(1);
  const guest = await seat(world, 1, 2);
  await world.call({ ...host, difficulty: 'advanced', op: 'cpu', team: 2 });
  await world.call({ ...guest, op: 'leave' });
  expect(world.rooms[0]?.cpus).toEqual([{ difficulty: 'advanced', team: 2 }]);
  expect(
    ((await world.call({ ...host, op: 'poll' })).value as { cpus: unknown })
      .cpus
  ).toEqual([{ difficulty: 'advanced', team: 2 }]);
});
