// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
import type { ChatLine } from '@botzin/transport/classic-room';

import { decode, encode } from '@botzin/codec/msgpack';
import { award } from '@botzin/progression-wasm/award';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test
} from 'bun:test';

import type { Guest } from './contacts.ts';

import {
  directoryRequest,
  RANK_KEY_WINDOW_MS,
  type Rooms
} from './directory.ts';
import {
  type FinishedMatch,
  type FinishServices,
  type ValidatorStart
} from './finish.ts';
import { verifySeatTicket } from './seat-ticket.ts';
import { signSeatTicket } from './test-tickets.ts';

// T-528 oracle (server half): an eligible report writes pending awards from the claim, deletes the room and starts one
// validator; other seats' reports reach the same validator; a quit sends nothing; accounts or the validator down still
// delete the room and award nothing; a counted match the directory cannot rank (team matches included) deletes its room
// and awards nothing; a round with a CPU seat keeps its room.

const SECRET = 'test-service-secret';
const VERSIONS = { assets: 'a', client: 'a', sim: 'a' };
const MATCH = 'ab'.repeat(32);
const PROGRESSION = new WebAssembly.Module(
  await Bun.file(
    new URL(
      '../../progression-wasm/dist/botzin_progression_wasm.wasm',
      import.meta.url
    )
  ).bytes()
);

/** The bytes of a match id written as hex. */
const idBytes = (hex: string) =>
  Uint8Array.from(hex.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16))
    .buffer;

/** Each seat's per-match public key and seed commitment, as the seats register them at launch (hex). */
const KEYS = ['11'.repeat(32), '22'.repeat(32)];
const COMMITS = ['33'.repeat(32), '44'.repeat(32)];

/** A replay with just the header fields the directory reads (the validator checks everything else). */
const replay = (
  seats: { account: null | string; level: number }[],
  matchId: null | string = MATCH,
  keys: readonly string[] = KEYS
) =>
  encode({
    chunks: [],
    format: 'botzin-replay',
    header: {
      start: {
        clients: seats.map((_, index) => index),
        seats: seats.map((seat, index) => ({
          ...seat,
          commit: idBytes(COMMITS[index] ?? COMMITS[0] ?? ''),
          key: idBytes(keys[index] ?? keys[0] ?? '')
        }))
      }
    },
    inputs: [],
    signatures:
      matchId === null
        ? null
        : { matchId: idBytes(matchId), scheme: 'ed25519' },
    version: 3
  });

/** Every service call, in order, and switches that make each service fail. */
const services = () => {
  const calls: string[] = [];
  const starts: ValidatorStart[] = [];
  const pending: unknown[] = [];
  const down = { accounts: false, pending: false, validator: false };
  const fake: FinishServices = {
    /** The real award table. */
    award: (facts, room, bots, seats) =>
      award(PROGRESSION, facts, room, bots, seats),
    /** Records the pending awards, or fails when accounts are down. */
    awardPending: (matchId, endedAt, awards) => {
      calls.push('award-pending');
      if (down.accounts || down.pending)
        return Promise.reject(new Error('down'));
      pending.push({ awards, endedAt, matchId });
      return Promise.resolve();
    },
    /** Records a later seat's report. */
    reportValidator: () => {
      calls.push('validator report');
      return Promise.resolve();
    },
    /** Records the start, or fails when the validator is down. */
    startValidator: (start) => {
      calls.push('validator start');
      if (down.validator) return Promise.reject(new Error('down'));
      starts.push(start);
      return Promise.resolve();
    },
    /** Records the void. */
    voidValidator: () => {
      calls.push('validator void');
      return Promise.resolve();
    }
  };
  return { calls, down, fake, pending, starts };
};

let rooms: Rooms;
let finished: FinishedMatch[];
let world: ReturnType<typeof services>;

/** Posts one frame through the HTTP entry point with the fake services. */
const call = async (fields: Record<string, unknown>) => {
  const channels: ChatLine[][] = [];
  const guests: Guest[] = [];
  const response = await directoryRequest(
    new Request('https://test.invalid/classic-directory', {
      body: encode({ versions: VERSIONS, ...fields }),
      headers: { 'content-type': 'application/msgpack' },
      method: 'POST'
    }),
    (change) => Promise.resolve(change(rooms, channels, guests, finished)),
    SECRET,
    world.fake
  );
  const body = decode(await response.arrayBuffer());
  if (body instanceof Error) throw body;
  return { status: response.status, value: body.value };
};

const ROOM = 'c'.repeat(32);
const RED = 'd'.repeat(64);
const WHITE = 'e'.repeat(64);

/** Registers the per-match key, commitment and match id of the seat holding `token` (`rankKey`). */
const registerKey = (token: string, seat: number, matchId = MATCH) =>
  call({
    commit: COMMITS[seat],
    id: ROOM,
    key: KEYS[seat],
    launch: rooms.find((room) => room.id === ROOM)?.launch,
    matchId,
    op: 'rankKey',
    token
  });

/**
 * A launched two-player room on `channel`: red (acc-red, level 1) hosts, white joins with `whiteAccount`; the seats in
 * `register` register their keys for the round (both by default).
 */
const launch = async ({
  channel = 2,
  multi = false,
  register = [RED, WHITE],
  whiteAccount = 'acc-white'
}: {
  channel?: number;
  multi?: boolean;
  register?: readonly string[];
  whiteAccount?: null | string;
} = {}) => {
  /** A fixed 130-hex public key. */
  const publicKey = (seed: string) => seed.repeat(130);
  const settings = {
    bots: 1,
    channel,
    map: 'world_1',
    turnSeconds: 15,
    wind: true
  };
  expect(
    (
      await call({
        id: ROOM,
        multi,
        name: 'Ranked',
        nickname: 'Red',
        op: 'create',
        publicKey: publicKey('1'),
        settings,
        ticket: await signSeatTicket(SECRET, 'acc-red', 1),
        token: RED,
        verifier: ''
      })
    ).status
  ).toBe(200);
  expect(
    (
      await call({
        id: ROOM,
        multi,
        nickname: 'White',
        op: 'join',
        publicKey: publicKey('2'),
        ...(whiteAccount === null
          ? {}
          : { ticket: await signSeatTicket(SECRET, whiteAccount, 2) }),
        token: WHITE,
        verifier: ''
      })
    ).status
  ).toBe(200);
  for (const token of [RED, WHITE])
    await call({ id: ROOM, op: 'ready', ready: true, settings, token });
  // The room puts each player on a random team; the test reads them back.
  const started = await call({
    id: ROOM,
    op: 'start',
    token: RED,
    ...(multi
      ? {
          keyEnvelopes: rooms[0]?.players.map((member) => ({
            envelope: 'b'.repeat(120),
            publicKey: member.publicKey
          })),
          launch: rooms[0]?.nextLaunch
        }
      : {})
  });
  expect(started.status).toBe(200);
  for (const token of register)
    expect((await registerKey(token, token === RED ? 0 : 1)).status).toBe(200);
  return rooms
    .find((room) => room.id === ROOM)
    ?.players.map(({ team }) => team);
};

/** The report of the seat holding `token`: white won with its one bot alive and one kill. */
const report = (
  token: string,
  bytes: Uint8Array = replay([
    { account: 'acc-red', level: 1 },
    { account: 'acc-white', level: 2 }
  ])
) => ({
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
  replay: bytes,
  room: ROOM,
  token
});

beforeEach(() => {
  rooms = [];
  finished = [];
  world = services();
});

afterEach(() => {
  setSystemTime();
});

describe('finish', () => {
  // spec: docs/specs/networking/classic-directory.md#ranked-absence-evidence
  test('a public finish freezes only the registered seat’s independently witnessed absences', async () => {
    const now = Date.now();
    setSystemTime(now);
    await launch({ multi: true });
    const launchId = rooms[0]?.launch;
    const member = { id: ROOM, launch: launchId, token: RED };
    setSystemTime(now + 1_000);
    expect((await call({ ...member, frontier: 31, op: 'away' })).status).toBe(
      200
    );
    expect(
      (
        await call({
          ...member,
          epoch: 1,
          from: 32,
          op: 'rankLoss',
          slot: 0,
          token: WHITE
        })
      ).status
    ).toBe(200);
    setSystemTime(now + 3_000);
    expect(
      (await call({ ...member, frontier: 31, op: 'reclaim' })).status
    ).toBe(200);
    expect(
      (await call({ ...member, epoch: 1, op: 'rankResume', to: 90 })).status
    ).toBe(200);
    const forged = [
      { client: 1, from: 1, key: null, maxTo: 100_000, to: null }
    ];
    expect((await call({ ...report(WHITE), absences: forged })).status).toBe(
      200
    );
    const trusted = [{ client: 0, from: 32, key: null, maxTo: 158, to: 90 }];
    expect(world.starts[0]).toMatchObject({
      absences: trusted,
      keys: KEYS,
      matchId: MATCH
    });
    finished = structuredClone(finished);
    await call({ ...report(RED), absences: forged });
    expect(finished[0]?.round.absences).toEqual(trusted);
    expect(world.starts).toHaveLength(1);
  });

  // spec: docs/specs/networking/classic-directory.md#ranked-absence-evidence
  test('a disconnect just before the verdict gets one bounded retry for its lease', async () => {
    const now = Date.now();
    setSystemTime(now);
    await launch({ multi: true });
    const launchId = rooms[0]?.launch;
    const payload = report(WHITE);
    const parsed = decode(payload.replay);
    if (parsed instanceof Error) throw parsed;
    const body = parsed.value as { header: Record<string, unknown> };
    const recovery = [[[0, 1, 31, null, null]], []];
    const final = {
      ...payload,
      replay: encode({
        ...body,
        header: { ...body.header, end: { tick: 65 } },
        recovery,
        version: 5
      })
    };
    setSystemTime(now + 1500);
    expect(
      (
        await call({
          epoch: 1,
          from: 32,
          id: ROOM,
          launch: launchId,
          op: 'rankLoss',
          slot: 0,
          token: WHITE
        })
      ).status
    ).toBe(200);
    expect(await call(final)).toEqual({
      status: 425,
      value: { retryAfterMs: 6000 }
    });
    setSystemTime(now + 4500);
    expect(await call(final)).toEqual({
      status: 425,
      value: { retryAfterMs: 3000 }
    });
    expect(world.starts).toHaveLength(0);
    await call({ id: ROOM, launch: launchId, op: 'rematch', token: WHITE });
    await call({ id: ROOM, op: 'leave', token: WHITE });
    setSystemTime(now + 7500);
    expect((await call(final)).status).toBe(200);
    expect(world.starts[0]?.absences).toEqual([
      { client: 0, from: 32, key: null, maxTo: 299, to: null }
    ]);
  });

  test('the test tickets verify', async () => {
    expect(
      await verifySeatTicket(
        SECRET,
        await signSeatTicket(SECRET, 'acc-red', 1),
        Math.floor(Date.now() / 1000)
      )
    ).toMatchObject({ account: 'acc-red', level: 1 });
  });

  test('an eligible report writes pending awards from the claim, deletes the room and starts one validator', async () => {
    const teams = await launch();
    const answer = await call({
      ...report(WHITE),
      absences: [{ first: 1, last: 100_000, latestFirst: 5, seat: 0 }]
    });
    expect(world.starts[0]?.absences).toBeUndefined();

    const expected = [
      { bonus: 0, credits: 0, seat: 0 },
      { bonus: 500, credits: 500, seat: 1 }
    ];
    expect(answer).toEqual({
      status: 200,
      value: { ok: true, pending: expected }
    });
    expect(world.calls).toEqual(['validator start', 'award-pending']);
    expect(world.pending).toEqual([
      {
        awards: [
          { accountId: 'acc-red', bonus: 0, credits: 0 },
          { accountId: 'acc-white', bonus: 500, credits: 500 }
        ],
        endedAt: expect.any(Number) as number,
        matchId: MATCH
      }
    ]);
    expect(world.starts).toHaveLength(1);
    expect(world.starts[0]).toMatchObject({
      bots: 1,
      channel: 2,
      expectedReports: 2,
      keys: KEYS,
      matchId: MATCH,
      seat: 1,
      seats: [
        { account: 'acc-red', level: 1, seat: 0, team: teams?.[0] },
        { account: 'acc-white', level: 2, seat: 1, team: teams?.[1] }
      ]
    });
    // The room is gone: the players are back on the room list, which no longer shows it.
    expect(rooms).toEqual([]);
    expect((await call({ channel: 2, op: 'list' })).value).toEqual([]);
    expect((await call({ id: ROOM, op: 'poll', token: RED })).value).toBe(
      'Room expired'
    );

    // The other seat's report reaches the same validator for the void rule; no second validator, no second award.
    expect((await call(report(RED))).value).toEqual({
      ok: true,
      pending: expected
    });
    expect(world.calls.slice(2)).toEqual(['validator report']);
    // A seat reporting again changes nothing.
    expect((await call(report(RED))).value).toEqual({
      ok: true,
      pending: expected
    });
    expect(world.calls).toHaveLength(3);
    // A token of no seat of the match is refused.
    expect((await call(report('f'.repeat(64)))).status).toBe(400);
  });

  test('a match one seat fabricated with keys of its own never ranks the round; the real match still does', async () => {
    await launch();
    const seats = [
      { account: 'acc-red', level: 1 },
      { account: 'acc-white', level: 2 }
    ];
    // White signs a whole match alone (both keys its own) with the right accounts, levels and the registered match id,
    // and reports it first: no seat ever registered those keys, so nothing ranks.
    const forged = replay(seats, MATCH, ['55'.repeat(32), '66'.repeat(32)]);
    expect((await call(report(WHITE, forged))).value).toEqual({
      ok: true,
      pending: []
    });
    expect(world.calls).toEqual([]);
    expect(rooms).toEqual([]);
    // Red's report of the real match then ranks the round, its validator bound to the registered keys.
    expect((await call(report(RED))).value).toMatchObject({
      ok: true,
      pending: [{ seat: 0 }, { seat: 1 }]
    });
    expect(world.calls).toEqual(['validator start', 'award-pending']);
    expect(world.starts[0]).toMatchObject({
      keys: KEYS,
      matchId: MATCH,
      seat: 0
    });
  });

  test('a replay with the real seats and another match id reported first never names the round match', async () => {
    const OTHER = 'cd'.repeat(32);
    await launch();
    const seats = [
      { account: 'acc-red', level: 1 },
      { account: 'acc-white', level: 2 }
    ];
    // Red (losing) reports first a replay with the registered keys and accounts but a garbled match id.
    expect(
      (await call({ ...report(RED, replay(seats, OTHER)), matchId: OTHER }))
        .value
    ).toEqual({ ok: true, pending: [] });
    expect(world.calls).toEqual([]);
    // White's honest report names the registered match and ranks the round.
    expect((await call(report(WHITE))).value).toMatchObject({
      ok: true,
      pending: [{ seat: 0 }, { seat: 1 }]
    });
    expect(world.starts[0]).toMatchObject({ matchId: MATCH, seat: 1 });
  });

  test('a round a seat did not register for, or whose seats registered different match ids, is unranked', async () => {
    for (const [name, setup] of [
      ['white never registered', { register: [RED] }],
      ['no seat registered', { register: [] }]
    ] as const) {
      rooms = [];
      finished = [];
      world = services();
      await launch(setup);
      expect({ name, value: (await call(report(RED))).value }).toEqual({
        name,
        value: { ok: true, pending: [] }
      });
      expect({ calls: world.calls, name }).toEqual({ calls: [], name });
      expect({ name, value: (await call(report(WHITE))).value }).toEqual({
        name,
        value: { ok: true, pending: [] }
      });
      expect({ calls: world.calls, name }).toEqual({ calls: [], name });
    }
    rooms = [];
    finished = [];
    world = services();
    await launch({ register: [RED] });
    expect((await registerKey(WHITE, 1, 'cd'.repeat(32))).status).toBe(200);
    expect((await call(report(WHITE))).value).toEqual({
      ok: true,
      pending: []
    });
    expect(world.calls).toEqual([]);
  });

  test('a seat registers its key once, for the current round, within the window after the first registration', async () => {
    const start = Date.now();
    setSystemTime(start);
    await launch({ register: [RED] });
    // The same registration again is accepted; another key, commitment or match id is refused.
    expect((await registerKey(RED, 0)).value).toEqual({ registered: true });
    expect((await registerKey(RED, 1)).value).toBe(
      'Ranked key already registered'
    );
    expect((await registerKey(RED, 0, 'cd'.repeat(32))).value).toBe(
      'Ranked key already registered'
    );
    // Another round's launch is refused.
    expect(
      (
        await call({
          commit: COMMITS[1],
          id: ROOM,
          key: KEYS[1],
          launch: 'f'.repeat(32),
          matchId: MATCH,
          op: 'rankKey',
          token: WHITE
        })
      ).status
    ).toBe(400);
    // Past the window after red's registration, white can no longer register: the round stays unranked.
    setSystemTime(start + RANK_KEY_WINDOW_MS + 1);
    expect((await registerKey(WHITE, 1)).value).toBe(
      'Ranked registration closed'
    );
    expect(rooms[0]?.players[1]?.rankKey).toBeUndefined();
    expect((await call(report(RED))).value).toEqual({ ok: true, pending: [] });
    expect(world.calls).toEqual([]);
  });

  test('a seat that returned from the round cannot register, and a new round starts with no keys', async () => {
    await launch({ register: [RED] });
    const launchId = rooms[0]?.launch;
    await call({ id: ROOM, launch: launchId, op: 'rematch', token: WHITE });
    expect((await registerKey(WHITE, 1)).status).toBe(400);
    await call({ id: ROOM, launch: launchId, op: 'rematch', token: RED });
    // Both returned: the room reopened and forgot the round's keys.
    expect(rooms[0]?.launch).toBeNull();
    expect(rooms[0]?.players.map(({ rankKey }) => rankKey)).toEqual([
      undefined,
      undefined
    ]);
  });

  test('a quit sends nothing: leaving or returning from a launched round calls no service', async () => {
    await launch();
    const launchId = rooms[0]?.launch;
    await call({ id: ROOM, launch: launchId, op: 'rematch', token: WHITE });
    await call({ id: ROOM, op: 'leave', token: WHITE });
    // The last seat's return reopens the room without the departed seat; its host's leave then deletes it.
    await call({ id: ROOM, launch: launchId, op: 'rematch', token: RED });
    expect(rooms[0]).toMatchObject({ launch: null, players: [{ token: RED }] });
    await call({ id: ROOM, op: 'leave', token: RED });
    expect(rooms).toEqual([]);
    expect(world.calls).toEqual([]);
    expect(finished).toEqual([]);
  });

  test('a seat that leaves mid-round keeps the round for the other seat: its report drops the leaver and then deletes the room', async () => {
    for (const [leaver, stayer, expected] of [
      [
        WHITE,
        RED,
        [
          { bonus: 300, credits: 300, seat: 0 },
          { bonus: 0, credits: 0, seat: 1 }
        ]
      ],
      [
        RED,
        WHITE,
        [
          { bonus: 0, credits: 0, seat: 0 },
          { bonus: 300, credits: 300, seat: 1 }
        ]
      ]
    ] as const) {
      rooms = [];
      finished = [];
      world = services();
      await launch();
      const launchId = rooms[0]?.launch;
      // The leaver's client returns to the room with its departure tick (`match/left-round`), then leaves it.
      expect(
        (
          await call({
            id: ROOM,
            launch: launchId,
            op: 'rematch',
            tick: 900,
            token: leaver
          })
        ).value
      ).toMatchObject({ launch: null, roundActive: true });
      // One return does not reopen a round that counts: the other seat is still playing it.
      expect(rooms[0]?.launch).toBe(launchId);
      expect((await call({ id: ROOM, op: 'leave', token: leaver })).value).toBe(
        null
      );
      expect(rooms).toHaveLength(1);
      expect(rooms[0]?.launch).toBe(launchId);
      // The seat still playing reaches the verdict and reports it.
      const seatOf = leaver === RED ? 0 : 1;
      const answer = await call({
        ...report(stayer),
        claim: {
          botsPerClient: 1,
          seats: [0, 1].map((seat) => ({
            alive: seat === seatOf ? 0 : 1,
            dropped: seat === seatOf,
            kills: 0,
            seat,
            won: seat !== seatOf
          }))
        }
      });
      expect({ leaver, value: answer.value }).toEqual({
        leaver,
        value: { ok: true, pending: expected }
      });
      expect(world.calls).toEqual(['validator start', 'award-pending']);
      expect(rooms).toEqual([]);
    }
  });

  test("a seat's own unrankable report never keeps the other seat's report from ranking the round", async () => {
    await launch();
    // Red reports first with a replay the directory cannot rank (unsigned): the room goes, nothing is awarded yet.
    const unsigned = replay(
      [
        { account: 'acc-red', level: 1 },
        { account: 'acc-white', level: 2 }
      ],
      null
    );
    expect((await call(report(RED, unsigned))).value).toEqual({
      ok: true,
      pending: []
    });
    expect(rooms).toEqual([]);
    expect(world.calls).toEqual([]);
    // White's rankable report of the same round then starts the awards.
    expect((await call(report(WHITE))).value).toEqual({
      ok: true,
      pending: [
        { bonus: 0, credits: 0, seat: 0 },
        { bonus: 500, credits: 500, seat: 1 }
      ]
    });
    expect(world.calls).toEqual(['validator start', 'award-pending']);
    expect(world.starts[0]).toMatchObject({ matchId: MATCH, seat: 1 });
  });

  test('a later report carrying a replay of another match never reaches the validator', async () => {
    const OTHER = 'cd'.repeat(32);
    const seats = [
      { account: 'acc-red', level: 1 },
      { account: 'acc-white', level: 2 }
    ];
    for (const [name, matchId] of [
      // The report names the match, the replay is of another one.
      ['replay of another match', MATCH],
      // Report and replay both name another match.
      ['report of another match', OTHER]
    ] as const) {
      rooms = [];
      finished = [];
      world = services();
      await launch();
      await call(report(WHITE));
      expect(world.calls).toEqual(['validator start', 'award-pending']);
      const answer = await call({
        ...report(RED, replay(seats, OTHER)),
        matchId
      });
      expect({ name, value: answer.value }).toMatchObject({
        name,
        value: { ok: true, pending: [{ seat: 0 }, { seat: 1 }] }
      });
      expect({ calls: world.calls.slice(2), name }).toEqual({
        calls: [],
        name
      });
    }
  });

  test('accounts down: the room is still deleted, no awards and the validator is voided', async () => {
    await launch();
    world.down.accounts = true;
    expect((await call(report(RED))).value).toEqual({ ok: true, pending: [] });
    expect(rooms).toEqual([]);
    expect(world.calls).toEqual([
      'validator start',
      'award-pending',
      'validator void'
    ]);
    expect(world.starts).toHaveLength(1);
  });

  test('validator down: the room is deleted and no award is written', async () => {
    await launch();
    world.down.validator = true;
    expect((await call(report(RED))).value).toEqual({ ok: true, pending: [] });
    expect(rooms).toEqual([]);
    expect(world.calls).toEqual(['validator start']);
  });

  test('award-pending failing voids the started validator, so it rolls back', async () => {
    await launch();
    world.down.pending = true;
    expect((await call(report(RED))).value).toEqual({ ok: true, pending: [] });
    expect(world.calls).toEqual([
      'validator start',
      'award-pending',
      'validator void'
    ]);
  });

  test('a counted match the directory cannot rank deletes its room and awards nothing', async () => {
    for (const [name, setup, bytes] of [
      [
        'unsigned replay',
        {},
        replay(
          [
            { account: 'acc-red', level: 1 },
            { account: 'acc-white', level: 2 }
          ],
          null
        )
      ],
      [
        'other match',
        {},
        replay(
          [
            { account: 'acc-red', level: 1 },
            { account: 'acc-white', level: 2 }
          ],
          'cd'.repeat(32)
        )
      ],
      [
        'account not the seat ticket',
        {},
        replay([
          { account: 'acc-red', level: 1 },
          { account: 'acc-other', level: 2 }
        ])
      ],
      [
        'level not the seat ticket',
        {},
        replay([
          { account: 'acc-red', level: 1 },
          { account: 'acc-white', level: 1 }
        ])
      ],
      [
        'channel 888',
        { channel: 888 },
        replay([
          { account: 'acc-red', level: 1 },
          { account: 'acc-white', level: 2 }
        ])
      ],
      [
        'guest-only',
        { whiteAccount: null },
        replay([
          { account: null, level: 1 },
          { account: null, level: 1 }
        ])
      ],
      ['not a replay', {}, new Uint8Array([1, 2, 3])]
    ] as const) {
      rooms = [];
      finished = [];
      world = services();
      await launch(setup);
      if (name === 'guest-only') {
        // A guest-only room: drop red's account too.
        const red = rooms[0]?.players[0];
        if (red) {
          delete red.account;
          delete red.level;
        }
      }
      const answer = await call(report(RED, bytes));
      expect({ name, value: answer.value }).toEqual({
        name,
        value: { ok: true, pending: [] }
      });
      expect({ name, rooms: rooms.length }).toEqual({ name, rooms: 0 });
      expect({ calls: world.calls, name }).toEqual({ calls: [], name });
      // The other seat's report is answered the same way and reaches no validator.
      expect((await call(report(WHITE, bytes))).value).toEqual({
        ok: true,
        pending: []
      });
      expect({ calls: world.calls, name }).toEqual({ calls: [], name });
    }
  });

  test('a team match of people awards nothing (the validator re-simulates 1v1 only) and deletes its room', async () => {
    await launch();
    const room = rooms[0];
    const third = room?.players[1];
    if (!room || !third) throw new Error('no room');
    room.players.push({
      ...third,
      publicKey: '3'.repeat(130),
      token: 'a'.repeat(64)
    });
    const seats = [
      { account: 'acc-red', level: 1 },
      { account: 'acc-white', level: 2 },
      { account: 'acc-white', level: 2 }
    ];
    const answer = await call({
      ...report(RED, replay(seats)),
      claim: {
        botsPerClient: 1,
        seats: [0, 1, 2].map((seat) => ({
          alive: 1,
          dropped: false,
          kills: 0,
          seat,
          won: seat > 0
        }))
      }
    });
    expect(answer.value).toEqual({ ok: true, pending: [] });
    expect(rooms).toEqual([]);
    expect(world.calls).toEqual([]);
  });

  test('a rematch after the report finds the room gone', async () => {
    await launch();
    const launchId = rooms[0]?.launch;
    await call(report(WHITE));
    // `Room expired` is the answer every room operation gives for a deleted room: the client returns to the room list.
    expect(
      await call({ id: ROOM, launch: launchId, op: 'rematch', token: RED })
    ).toEqual({ status: 400, value: 'Room expired' });
  });

  test('a CPU room awards nothing and keeps its room', async () => {
    await launch();
    const room = rooms[0];
    if (room) room.cpus = [{ difficulty: 'novice', team: 1 }];
    expect((await call(report(RED))).value).toEqual({ ok: true, pending: [] });
    expect(rooms).toHaveLength(1);
    expect(world.calls).toEqual([]);
  });

  test('only a report may carry a large frame', async () => {
    await launch();
    expect(
      (await call({ channel: 2, op: 'list', padding: 'x'.repeat(60_000) }))
        .status
    ).toBe(413);
    expect(
      (
        await call(
          report(
            WHITE,
            replay([
              { account: 'acc-red', level: 1 },
              { account: 'acc-white', level: 2 }
            ])
          )
        )
      ).status
    ).toBe(200);
  });
});
