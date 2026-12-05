// T-528 (client half): the `finish` request is exactly the match report contract (`docs/specs/networking/match-report.md`,
// ADR 0062), its answer fills the pending awards, and the seat identity comes from the account's seat ticket.
import { decode, encode } from '@botzin/codec/msgpack';
import { afterEach, describe, expect, test } from 'bun:test';

import type { RankedReport } from '../shell/game-bus.ts';

import { createClassicNetwork } from './client.ts';
import {
  finishFields,
  rankKeyFields,
  readPending,
  seatIdentity
} from './match-report.ts';

const VERSIONS = { assets: 'dev', client: 'dev', sim: 'dev' };

const REPORT: RankedReport = {
  claim: {
    botsPerClient: 3,
    seats: [
      { alive: 2, dropped: false, kills: 3, seat: 0, won: true },
      { alive: 0, dropped: true, kills: 1, seat: 1, won: false }
    ]
  },
  endedAtMs: 1_764_500_000_000.7,
  matchId: 'ab'.repeat(32),
  replay: new Uint8Array([1, 2, 3])
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** A tab storage holding a seat's directory membership of room `room-1`. */
const seatedStorage = () => {
  const entries = new Map<string, string>([
    [
      'botzin.classic.membership.v1',
      JSON.stringify({
        id: 'room-1',
        launch: 'f'.repeat(32),
        privateKey: { kty: 'EC' },
        publicKey: 'pk',
        token: 'bearer-1'
      })
    ]
  ]);

  return {
    /** Reads a key. */
    getItem: (key: string) => entries.get(key) ?? null,
    /** Removes a key. */
    removeItem: (key: string) => {
      entries.delete(key);
    },
    /** Writes a key. */
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    }
  };
};

/** Answers every POST with `answer` (MessagePack) and keeps the decoded request bodies. */
const stubDirectory = (answer: unknown, status = 200) => {
  const bodies: unknown[] = [];

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body;

    if (body instanceof Uint8Array) {
      const decoded = decode(body);

      bodies.push('ok' in decoded ? decoded.value : decoded);
    }

    return Promise.resolve(
      new Response(encode(answer), {
        headers: { 'content-type': 'application/msgpack' },
        status
      })
    );
  }) as typeof fetch;

  return bodies;
};

// spec: docs/specs/networking/match-report.md#the-finish-request
describe('the finish request', () => {
  test('carries exactly the contract fields, with the room, the bearer token and the replay bytes', () => {
    const fields = finishFields({ id: 'room-1', token: 'bearer-1' }, REPORT);

    expect(fields).toEqual({
      claim: {
        botsPerClient: 3,
        seats: [
          { alive: 2, dropped: false, kills: 3, seat: 0, won: true },
          { alive: 0, dropped: true, kills: 1, seat: 1, won: false }
        ]
      },
      endedAtMs: 1_764_500_000_000,
      matchId: 'ab'.repeat(32),
      replay: new Uint8Array([1, 2, 3]),
      room: 'room-1',
      token: 'bearer-1'
    });
    expect(
      finishFields(
        { id: 'room-1', token: 'bearer-1' },
        { ...REPORT, matchId: 'not a match id' }
      )
    ).toBeUndefined();
  });

  test('is posted once as the `finish` op of the directory transport, and its answer gives the pending awards', async () => {
    const bodies = stubDirectory({
      ok: true,
      pending: [{ bonus: 21, credits: 52, seat: 0 }]
    });
    const network = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: seatedStorage(),
      versions: VERSIONS
    });

    expect(await network.finish(REPORT)).toEqual([
      { bonus: 21, credits: 52, seat: 0 }
    ]);
    expect(bodies).toEqual([
      {
        ...finishFields({ id: 'room-1', token: 'bearer-1' }, REPORT),
        op: 'finish',
        versions: VERSIONS
      }
    ]);
  });

  test('a verdict inside the heartbeat window retries the same replay and bearer once', async () => {
    const sent: Uint8Array[] = [];
    globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.body instanceof Uint8Array) sent.push(init.body);
      return Promise.resolve(
        sent.length === 1
          ? new Response(encode({ retryAfterMs: 1 }), { status: 425 })
          : new Response(encode({ ok: true, pending: [] }))
      );
    }) as typeof fetch;
    const client = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: seatedStorage(),
      versions: VERSIONS
    });
    expect(await client.finish(REPORT)).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual(sent[1]);
  });

  test('offline, an error answer or a page without a seat gives no points', async () => {
    stubDirectory({ error: 'not eligible' }, 400);
    const seated = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: seatedStorage(),
      versions: VERSIONS
    });

    expect(await seated.finish(REPORT)).toBeUndefined();

    globalThis.fetch = (() =>
      Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect(await seated.finish(REPORT)).toBeUndefined();

    const bodies = stubDirectory({ ok: true, pending: [] });
    const unseated = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: {
        /** Reads a key. */
        getItem: () => null,
        /** Removes a key. */
        removeItem: () => undefined,
        /** Writes a key. */
        setItem: () => undefined
      },
      versions: VERSIONS
    });

    expect(await unseated.finish(REPORT)).toBeUndefined();
    expect(bodies).toEqual([]);
  });
});

// spec: docs/specs/networking/classic-directory.md#ranked-key-registration
describe('the rankKey request', () => {
  const REGISTRATION = {
    commit: '33'.repeat(32),
    key: '11'.repeat(32),
    matchId: 'ab'.repeat(32)
  };

  test('names the seat, its launched round, and its key, commitment and match id; nothing outside a round', () => {
    const member = { id: 'room-1', launch: 'f'.repeat(32), token: 'bearer-1' };

    expect(rankKeyFields(member, REGISTRATION)).toEqual({
      ...REGISTRATION,
      id: 'room-1',
      launch: 'f'.repeat(32),
      token: 'bearer-1'
    });
    expect(
      rankKeyFields({ ...member, launch: null }, REGISTRATION)
    ).toBeUndefined();
    expect(
      rankKeyFields(member, { ...REGISTRATION, key: 'not hex' })
    ).toBeUndefined();
  });

  test('is posted as the `rankKey` op and resolves to whether the directory holds it; an error resolves false', async () => {
    const bodies = stubDirectory({ registered: true });
    const network = createClassicNetwork({
      href: 'https://botzin.test/en/',
      storage: seatedStorage(),
      versions: VERSIONS
    });

    expect(await network.rankKey(REGISTRATION)).toBe(true);
    expect(bodies).toEqual([
      {
        ...REGISTRATION,
        id: 'room-1',
        launch: 'f'.repeat(32),
        op: 'rankKey',
        token: 'bearer-1',
        versions: VERSIONS
      }
    ]);
    stubDirectory('Ranked registration closed', 400);
    expect(await network.rankKey(REGISTRATION)).toBe(false);
  });
});

describe('readPending', () => {
  test('reads the pending awards, an empty list for a match that awards nothing, and nothing else', () => {
    expect(
      readPending({ ok: true, pending: [{ bonus: -12, credits: 0, seat: 1 }] })
    ).toEqual([{ bonus: -12, credits: 0, seat: 1 }]);
    expect(readPending({ ok: true, pending: [] })).toEqual([]);
    expect(readPending({ error: 'room gone' })).toBeUndefined();
    expect(
      readPending({ ok: true, pending: [{ bonus: 1.5, credits: 0, seat: 1 }] })
    ).toBeUndefined();
  });
});

describe('seatIdentity', () => {
  /** A ticket of `payload` with any MAC: the client only names it, the directory checks it. */
  const ticket = (payload: unknown) =>
    `${btoa(JSON.stringify(payload)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}.mac`;

  test('names the account and committed level of the seat ticket', async () => {
    expect(
      await seatIdentity(() =>
        Promise.resolve(
          ticket({ account: 'acc-7', level: 2, patent: 4, rank: 9, v: 1 })
        )
      )
    ).toEqual({ account: 'acc-7', level: 2 });
  });

  test('a guest, an unreachable service or a malformed ticket plays as a guest at level 1', async () => {
    const guest = { account: null, level: 1 as const };

    expect(await seatIdentity(() => Promise.resolve(undefined))).toEqual(guest);
    expect(
      await seatIdentity(() => Promise.reject(new Error('offline')))
    ).toEqual(guest);
    expect(
      await seatIdentity(() =>
        Promise.resolve(ticket({ account: 'a', level: 7 }))
      )
    ).toEqual(guest);
    expect(await seatIdentity(() => Promise.resolve('%%%'))).toEqual(guest);
  });
});
