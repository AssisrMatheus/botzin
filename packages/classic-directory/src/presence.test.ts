import { decode, encode } from '@botzin/codec/msgpack';
import {
  SEAT_ABSENT_AFTER_MS,
  SEAT_GRACE_MS
} from '@botzin/transport/classic-room';
import { afterEach, expect, setSystemTime, test } from 'bun:test';

import { directoryRequest, type Rooms } from './directory.ts';
import { roundOf } from './finish.ts';

const T0 = Date.UTC(2026, 11, 4, 12);
const versions = { assets: 'b', client: 'a', sim: 'c' };
const settings = {
  bots: 1,
  channel: 1,
  map: 'world_1',
  turnSeconds: 15,
  wind: true
};
const ROOM = '7'.repeat(32);
const OTHER_ROOM = '6'.repeat(32);
/** The bearer token of a seat. */
const token = (seat: number) => seat.toString(16).padStart(2, '0').repeat(32);
/** The ECDH public key of a seat. */
const publicKey = (seat: number) =>
  '04' + seat.toString(16).padStart(2, '0').repeat(64);

/** Expects the directory to refuse a request with `message` (HTTP 400, the MessagePack string). */
const expectRefused = async (
  reply: Promise<{ status: number; value: unknown }>,
  message: string
) => {
  expect(await reply).toEqual({ status: 400, value: message });
};

afterEach(() => {
  setSystemTime();
});

/** One shard of four seats (two per team) with a launched round, and a caller that answers as one seat. */
const launchedRoom = async (size = 4) => {
  setSystemTime(T0);
  const rooms: Rooms = [];
  /** Sends one room request as `seat` and decodes the reply. */
  const call = async (seat: number, fields: Record<string, unknown>) => {
    const result = await directoryRequest(
      new Request('https://test.invalid/classic-directory', {
        body: encode({
          id: ROOM,
          multi: true,
          nickname: 'Guest' + String(seat),
          publicKey: publicKey(seat),
          token: token(seat),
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
    return {
      status: result.status,
      value: body.value as Record<string, unknown>
    };
  };
  expect(
    (await call(0, { name: 'Grace room', op: 'create', settings })).status
  ).toBe(200);
  for (let seat = 1; seat < size; seat++)
    expect((await call(seat, { op: 'join' })).status).toBe(200);
  // Two seats per team, whatever the admission balancing chose.
  for (const [seat, member] of (rooms[0]?.players ?? []).entries())
    member.team = seat % 2 === 0 ? 1 : 2;
  for (let seat = 0; seat < size; seat++)
    expect(
      (await call(seat, { op: 'ready', ready: true, settings })).status
    ).toBe(200);
  const launch = rooms[0]?.nextLaunch ?? '';
  const keyEnvelopes = (rooms[0]?.players ?? []).map((member, seat) => ({
    envelope: seat.toString(16).padStart(2, '0').repeat(60),
    publicKey: member.publicKey
  }));
  expect((await call(0, { keyEnvelopes, launch, op: 'start' })).status).toBe(
    200
  );
  /** Moves the directory clock to `T0 + ms`. */
  const at = (ms: number) => {
    setSystemTime(T0 + ms);
  };
  /** Heartbeats the given seats at `T0 + ms`. */
  const pollAt = async (ms: number, seats: number[]) => {
    at(ms);
    for (const seat of seats)
      expect((await call(seat, { op: 'poll' })).status).toBe(200);
  };
  return { at, call, launch, pollAt, rooms };
};

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('an explicit quit keeps the slot for the grace and moves the host at once; reclaim keeps the slot, not the host', async () => {
  const { at, call, launch, pollAt } = await launchedRoom();
  at(1_000);
  const quit = await call(0, { launch, op: 'away' });
  expect(quit).toMatchObject({
    status: 200,
    value: { away: true, host: false, hostSlot: 1, launch, slot: 0 }
  });
  expect(quit.value.seats).toEqual([
    { graceMs: SEAT_GRACE_MS, slot: 0, state: 'absent' },
    { slot: 1, state: 'present' },
    { slot: 2, state: 'present' },
    { slot: 3, state: 'present' }
  ]);
  // The surviving seat sees itself host on its next poll; nothing else changed.
  expect((await call(1, { op: 'poll' })).value).toMatchObject({
    host: true,
    hostSlot: 1,
    launch,
    slot: 1
  });
  // The quitter's menu keeps polling: that never reclaims the seat or stops its grace clock.
  await pollAt(60_000, [0, 1, 2, 3]);
  expect((await call(2, { op: 'poll' })).value.seats).toContainEqual({
    graceMs: SEAT_GRACE_MS - 59_000,
    slot: 0,
    state: 'absent'
  });
  const back = await call(0, { launch, op: 'reclaim' });
  expect(back).toMatchObject({
    status: 200,
    value: { host: false, hostSlot: 1, launch, slot: 0 }
  });
  expect(back.value).not.toHaveProperty('away');
  expect(back.value.seats).toContainEqual({ slot: 0, state: 'present' });
  // A stale launch is refused.
  expect((await call(0, { launch: '0'.repeat(32), op: 'away' })).status).toBe(
    400
  );
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('a lost heartbeat shows the seat absent after six seconds, moves the host, and a later poll reclaims the slot', async () => {
  const { call, launch, pollAt } = await launchedRoom();
  await pollAt(SEAT_ABSENT_AFTER_MS - 1, [1, 2, 3]);
  expect((await call(1, { op: 'poll' })).value).toMatchObject({
    host: false,
    hostSlot: 0
  });
  await pollAt(SEAT_ABSENT_AFTER_MS, [2, 3]);
  const seen = await call(1, { op: 'poll' });
  expect(seen.value).toMatchObject({ host: true, hostSlot: 1, launch });
  expect(seen.value.seats).toContainEqual({
    graceMs: SEAT_GRACE_MS - SEAT_ABSENT_AFTER_MS,
    slot: 0,
    state: 'absent'
  });
  // Still within grace (the others keep polling): any request from the lost seat brings it back in its slot.
  await pollAt(100_000, [1, 2, 3]);
  const back = await call(0, { op: 'poll' });
  expect(back.value).toMatchObject({
    host: false,
    hostSlot: 1,
    launch,
    slot: 0
  });
  expect(back.value.seats).toContainEqual({ slot: 0, state: 'present' });
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('after the grace the seat expires in place, frees its player, and the host records one final drop tick', async () => {
  const { at, call, launch, pollAt, rooms } = await launchedRoom();
  at(0);
  expect((await call(2, { launch, op: 'away' })).status).toBe(200);
  await pollAt(SEAT_GRACE_MS - 1, [0, 1, 3]);
  expect((await call(0, { op: 'poll' })).value.seats).toContainEqual({
    graceMs: 1,
    slot: 2,
    state: 'absent'
  });
  // Not expired yet: the host cannot drop it.
  await expectRefused(
    call(0, { launch, op: 'drop', slot: 2, tick: 900 }),
    'Seat still in grace'
  );
  at(SEAT_GRACE_MS);
  await expectRefused(call(2, { launch, op: 'reclaim' }), 'Membership expired');
  const polled = await call(0, { op: 'poll' });
  expect(polled.value).toMatchObject({ launch, slot: 0 });
  expect(polled.value.seats).toEqual([
    { slot: 0, state: 'present' },
    { slot: 1, state: 'present' },
    { slot: 2, state: 'expired' },
    { slot: 3, state: 'present' }
  ]);
  // Indices stay stable: the expired seat is still in the roster.
  expect((polled.value.players as unknown[]).length).toBe(4);
  // Only the host drops, and the tick is final across retries and host changes.
  await expectRefused(
    call(1, { launch, op: 'drop', slot: 2, tick: 900 }),
    'Only the match host can drop a seat'
  );
  expect(
    (await call(0, { launch, op: 'drop', slot: 2, tick: 900 })).value
  ).toMatchObject({ departures: [{ slot: 2, tick: 900 }] });
  expect(
    (await call(0, { launch, op: 'drop', slot: 2, tick: 900 })).status
  ).toBe(200);
  await expectRefused(
    call(0, { launch, op: 'drop', slot: 2, tick: 901 }),
    'Seat already dropped'
  );
  expect((await call(0, { launch, op: 'away' })).value).toMatchObject({
    hostSlot: 1
  });
  await expectRefused(
    call(1, { launch, op: 'drop', slot: 2, tick: 950 }),
    'Seat already dropped'
  );
  expect(rooms[0]?.players[2]?.departureTick).toBe(900);
  // The expired seat's player is free to seat elsewhere.
  expect(
    (
      await call(2, {
        id: OTHER_ROOM,
        name: 'Elsewhere',
        op: 'create',
        settings
      })
    ).status
  ).toBe(200);
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('leaving after a quit ends the seat access but keeps it absent until its grace deadline', async () => {
  const { at, call, launch, pollAt } = await launchedRoom();
  at(0);
  expect((await call(3, { launch, op: 'away' })).status).toBe(200);
  at(10_000);
  expect((await call(3, { op: 'leave' })).status).toBe(200);
  await expectRefused(call(3, { op: 'poll' }), 'Membership expired');
  await pollAt(20_000, [0, 1, 2]);
  expect((await call(0, { op: 'poll' })).value.seats).toContainEqual({
    graceMs: SEAT_GRACE_MS - 20_000,
    slot: 3,
    state: 'absent'
  });
  await pollAt(SEAT_GRACE_MS, [0, 1, 2]);
  expect((await call(0, { op: 'poll' })).value.seats).toContainEqual({
    slot: 3,
    state: 'expired'
  });
  // A seat still playing cannot leave without quitting first.
  await expectRefused(
    call(1, { op: 'leave' }),
    'Return from the current round first'
  );
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('the room reopens without expired seats and with the moved host at slot 0; a host returning at the verdict keeps the role', async () => {
  const { at, call, launch, pollAt } = await launchedRoom();
  // A normal return at the round's end does not move the host role.
  at(1_000);
  expect((await call(0, { launch, op: 'rematch' })).value).toMatchObject({
    host: true,
    hostSlot: 0,
    roundActive: true
  });
  // A final departure (a return with its tick) moves it.
  expect(
    (await call(1, { launch, op: 'rematch', tick: 40 })).value
  ).toMatchObject({ host: false, hostSlot: 0 });
  at(2_000);
  expect((await call(0, { op: 'leave' })).status).toBe(200);
  expect((await call(2, { op: 'poll' })).value).toMatchObject({
    host: true,
    hostSlot: 2
  });
  expect((await call(3, { launch, op: 'away' })).status).toBe(200);
  await pollAt(80_000, [1, 2]);
  await pollAt(SEAT_GRACE_MS + 3_000, [1, 2]);
  expect((await call(2, { launch, op: 'rematch' })).value).toMatchObject({
    host: true,
    hostSlot: 0,
    launch: null,
    slot: 0
  });
  const guest = await call(1, { op: 'poll' });
  expect(guest.value).toMatchObject({ host: false, launch: null, slot: 1 });
  expect((guest.value.players as unknown[]).length).toBe(2);
  expect(guest.value).not.toHaveProperty('seats');
});

// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
test('the round lives while any seat is in its grace and ends when every seat expired', async () => {
  const { at, call, launch, rooms } = await launchedRoom();
  at(0);
  for (let seat = 0; seat < 4; seat++)
    expect((await call(seat, { launch, op: 'away' })).status).toBe(200);
  // Each quit moved the host to the next present seat; with none left it stays on the last one.
  expect((await call(1, { op: 'poll' })).value).toMatchObject({ hostSlot: 3 });
  at(SEAT_GRACE_MS - 1);
  expect((await call(1, { launch, op: 'reclaim' })).value).toMatchObject({
    hostSlot: 1,
    launch
  });
  at(SEAT_GRACE_MS - 1 + SEAT_GRACE_MS);
  await expectRefused(call(1, { op: 'poll' }), 'Room expired');
  expect(rooms).toEqual([]);
});

// spec: docs/specs/networking/classic-directory.md#ranked-absence-evidence
test('only the admitted seat or its elapsed lease corroborates proposed cuts, even across storage recovery', async () => {
  const { at, call, launch, rooms } = await launchedRoom(2);
  for (let seat = 0; seat < 2; seat++)
    expect(
      (
        await call(seat, {
          commit: token(10 + seat),
          key: token(20 + seat),
          launch,
          matchId: token(99),
          op: 'rankKey'
        })
      ).status
    ).toBe(200);
  const room = rooms[0];
  if (!room) throw new Error('missing room');
  at(1000);
  await call(1, { frontier: 30, launch, op: 'poll' });
  const loss = { epoch: 1, from: 32, launch, op: 'rankLoss', slot: 1 };
  expect(await call(0, loss)).toEqual({
    status: 200,
    value: { registered: true }
  });
  expect((await call(0, { ...loss, from: 33 })).status).toBe(400);
  expect((await call(1, loss)).status).toBe(400);
  expect(roundOf(room).absences).toBeUndefined();
  await call(1, { frontier: 31, launch, op: 'away' });
  expect(roundOf(room).absences).toEqual([
    { client: 1, from: 32, key: null, maxTo: 95, to: null }
  ]);
  at(2000);
  await call(1, { frontier: 8000, launch, op: 'poll' });
  await call(1, { frontier: 31, launch, op: 'reclaim' });
  const resume = { epoch: 1, key: token(23), launch, op: 'rankResume', to: 60 };
  expect((await call(1, { ...resume, key: token(20) })).status).toBe(400);
  expect((await call(1, resume)).status).toBe(200);
  expect((await call(1, resume)).status).toBe(200);
  expect((await call(1, { ...resume, to: 61 })).status).toBe(400);
  expect((await call(0, { launch, op: 'poll' })).value.rankEpochs).toEqual([
    { epoch: 1, key: token(23), slot: 1 }
  ]);
  const first = roundOf(room).absences;
  expect(first).toEqual([
    { client: 1, from: 32, key: token(23), maxTo: 127, to: 60 }
  ]);
  at(3000);
  await call(1, { frontier: 90, launch, op: 'poll' });
  at(9000);
  const restored = structuredClone(room);
  rooms[0] = restored;
  await call(1, { frontier: 90, launch, op: 'poll' });
  expect((await call(0, { ...loss, epoch: 2, from: 60 })).status).toBe(400);
  // Return and cut may arrive in either order.
  expect(
    (await call(1, { epoch: 2, launch, op: 'rankResume', to: 270 })).status
  ).toBe(200);
  expect((await call(0, { ...loss, epoch: 2, from: 93 })).status).toBe(200);
  const windows = roundOf(restored).absences;
  expect(windows).toHaveLength(2);
  expect(windows?.[0]).toEqual(first?.[0]);
  expect(windows?.[1]).toEqual({
    client: 1,
    from: 93,
    key: null,
    maxTo: 342,
    to: 270
  });
});

// spec: docs/specs/networking/classic-directory.md#ranked-absence-evidence
test('a ranked expiry never attests a removal earlier than the progress witnessed before the deadline', async () => {
  const { at, call, launch, rooms } = await launchedRoom(2);
  for (let seat = 0; seat < 2; seat++)
    await call(seat, {
      commit: token(10 + seat),
      key: token(20 + seat),
      launch,
      matchId: token(99),
      op: 'rankKey'
    });
  const room = rooms[0];
  if (!room) throw new Error('missing room');
  at(1000);
  await call(1, { frontier: 30, launch, op: 'away' });
  await call(0, { epoch: 1, from: 31, launch, op: 'rankLoss', slot: 1 });
  at(100_000);
  await call(0, { frontier: 3_000, launch, op: 'poll' });
  at(150_000);
  await call(0, { frontier: 4_500, launch, op: 'poll' });
  at(151_000);
  const before = structuredClone(room);
  await call(0, { launch, op: 'drop', slot: 1, tick: 4_490 });
  expect(roundOf(room).absences?.[0]).not.toHaveProperty('drop');
  rooms[0] = before;
  await call(0, { launch, op: 'drop', slot: 1, tick: 4_650 });
  expect(roundOf(before).absences?.[0]).toEqual({
    client: 1,
    drop: 4_650,
    from: 31,
    key: null,
    maxTo: 4_650,
    to: null
  });
});
