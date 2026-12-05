import { describe, expect, test } from 'bun:test';

import {
  getLocale,
  setLocale
} from '../../../__generated__/paraglide/runtime.js';
import {
  ACTIVE_MATCH_KEY,
  type RecordStorage,
  REJOIN_KEY,
  REJOIN_WINDOW_MS,
  type RejoinEntry
} from './active-match.ts';
import {
  bootLink,
  bootNotice,
  bootVersions,
  clientUrl,
  decideBoot,
  type PageDecision
} from './boot.ts';

const ROOM = 'a'.repeat(32);
const SECRET = 'b'.repeat(32);
const RECORD = {
  format: 1 as const,
  room: ROOM,
  versions: {
    assets: '2026-11-10-8.0.0',
    client: '2026-11-17-22.5.0',
    sim: '2026-11-17-22.4.9'
  }
};

/** The wall time every test boots at (epoch ms). */
const NOW = 1_800_000_000_000;
const LINK = `https://botzin.test/client/2026-11-17-22.5.0/?match&slot=1#r=${ROOM}&s=${SECRET}`;
/** A rejoin entry for the record's room, last seen `age` ms before `NOW`. */
const entry = (age: number, room = ROOM): RejoinEntry => ({
  format: 1,
  link: LINK,
  room,
  seen: NOW - age
});
/** An entry whose seat can still be reclaimed. */
const FRESH = entry(1000);
/** An entry whose seat grace ran out. */
const STALE = entry(REJOIN_WINDOW_MS);

/** The decision for a page on client `page` with `record`, the `published` clients, the URL parts and an entry (null: none). */
const decide = (
  page: string,
  record: typeof RECORD | undefined,
  published: string[] | undefined,
  hash = '',
  search = '?scene=match',
  rejoin: null | RejoinEntry = FRESH
) =>
  decideBoot({
    clientBase: '/client/',
    hash,
    now: NOW,
    page: { client: page },
    published,
    record,
    rejoin: rejoin ?? undefined,
    search
  });

// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
describe('the boot decision', () => {
  test('no record: load as usual', () => {
    expect(decide('2026-11-17-22.6.0', undefined, undefined)).toEqual({
      kind: 'continue'
    });
  });

  test("a record naming another published client reloads into that client's URL with the query and fragment", () => {
    const hash = `#r=${ROOM}&s=${SECRET}`;

    expect(
      decide(
        '2026-11-17-22.6.0',
        RECORD,
        ['2026-11-17-22.5.0', '2026-11-17-22.6.0'],
        hash
      )
    ).toEqual({
      kind: 'reload',
      url: `/client/2026-11-17-22.5.0/?scene=match${hash}`
    });
  });

  test('a record naming a client no longer published clears, with the reason', () => {
    const decision = decide('2026-11-17-22.6.0', RECORD, ['2026-11-17-22.6.0']);

    expect(decision.kind).toBe('cleared');
    expect(decision.kind === 'cleared' ? decision.reason : '').toContain(
      'no longer published'
    );
  });

  test('a published list that could not be read keeps the record and says so, never "no longer published"', () => {
    const decision = decide('2026-11-17-22.6.0', RECORD, undefined);

    expect(decision.kind).toBe('unavailable');
    expect(decision.kind === 'unavailable' ? decision.reason : '').toContain(
      'could not be read'
    );
  });

  test("the page's own client rejoins only when the fragment carries that room's secret", () => {
    expect(
      decide('2026-11-17-22.5.0', RECORD, undefined, `#r=${ROOM}&s=${SECRET}`)
    ).toEqual({
      kind: 'rejoin',
      room: ROOM
    });
    expect(decide('2026-11-17-22.5.0', RECORD, undefined, '')).toEqual({
      kind: 'invite',
      link: LINK,
      room: ROOM,
      until: FRESH.seen + REJOIN_WINDOW_MS
    });
    expect(
      decide(
        '2026-11-17-22.5.0',
        RECORD,
        undefined,
        `#r=${'c'.repeat(32)}&s=${SECRET}`
      )
    ).toEqual({
      kind: 'invite',
      link: LINK,
      room: ROOM,
      until: FRESH.seen + REJOIN_WINDOW_MS
    });
    expect(
      decide('2026-11-17-22.5.0', RECORD, undefined, `#r=${ROOM}`)
    ).toEqual({
      kind: 'invite',
      link: LINK,
      room: ROOM,
      until: FRESH.seen + REJOIN_WINDOW_MS
    });
  });

  test('a seat whose grace ran out, or a record without a kept link, has no room left to offer', () => {
    for (const rejoin of [STALE, null, entry(1000, 'c'.repeat(32))]) {
      expect(
        decide('2026-11-17-22.5.0', RECORD, undefined, '', '', rejoin)
      ).toEqual({ kind: 'expired' });
    }
    // The grace ends exactly REJOIN_WINDOW_MS after the page last ran.
    expect(
      decide(
        '2026-11-17-22.5.0',
        RECORD,
        undefined,
        '',
        '',
        entry(REJOIN_WINDOW_MS - 1)
      ).kind
    ).toBe('invite');
  });

  test('an expired seat neither reloads into its client nor asks for the published list', () => {
    expect(
      decide('2026-11-17-22.6.0', RECORD, undefined, '', '', STALE)
    ).toEqual({ kind: 'expired' });
    // Without an entry (written by an older client) the record still reloads as before.
    expect(
      decide('2026-11-17-22.6.0', RECORD, ['2026-11-17-22.5.0'], '', '', null)
        .kind
    ).toBe('reload');
  });

  test('a page that opens the room itself rejoins it even after the grace', () => {
    expect(
      decide(
        '2026-11-17-22.5.0',
        RECORD,
        undefined,
        `#r=${ROOM}&s=${SECRET}`,
        '',
        STALE
      )
    ).toEqual({ kind: 'rejoin', room: ROOM });
  });

  test('the client URL joins the base without a doubled slash and escapes the version', () => {
    expect(clientUrl('/client//', '2026-11-17-22.5.0', '?a=1', '#x')).toBe(
      '/client/2026-11-17-22.5.0/?a=1#x'
    );
    expect(clientUrl('https://cdn.example/c', '1.0.0+b/x', '', '')).toBe(
      'https://cdn.example/c/1.0.0%2Bb%2Fx/'
    );
  });
});

/** A storage holding `record` and `rejoin` (as text), and the reloads the boot check asks for. */
const page = (
  record: string | undefined,
  releases: unknown,
  rejoin: null | RejoinEntry = FRESH
) => {
  const items = new Map<string, string>();
  if (record !== undefined) items.set(ACTIVE_MATCH_KEY, record);
  if (rejoin !== null) items.set(REJOIN_KEY, JSON.stringify(rejoin));
  const reloads: string[] = [];
  const storage: RecordStorage = {
    /** Reads an item. */
    getItem: (key) => items.get(key) ?? null,
    /** Removes an item. */
    removeItem: (key) => {
      items.delete(key);
    },
    /** Stores an item. */
    setItem: (key, value) => {
      items.set(key, value);
    }
  };
  let fetched = 0;

  return {
    /** How many times the published list was read. */
    fetched: () => fetched,
    io: {
      clientBase: '/client',
      /** Reads the published-client list. */
      fetchReleases: () => {
        fetched += 1;

        return releases instanceof Error
          ? Promise.reject(releases)
          : Promise.resolve(releases);
      },
      hash: '#h',
      /** The fixed wall time. */
      now: () => NOW,
      /** Records the reload instead of navigating. */
      reload: (url: string) => {
        reloads.push(url);
      },
      search: '?q',
      storage
    },
    items,
    reloads
  };
};

// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
describe('the boot check at the edge', () => {
  test('reloads into the required client, keeps the record, and never returns to the page it replaces', async () => {
    const run = page(JSON.stringify(RECORD), {
      clients: ['2026-11-17-22.5.0', '2026-11-17-22.6.0'],
      format: 1
    });
    const outcome = await Promise.race([
      bootVersions({ client: '2026-11-17-22.6.0' }, run.io).then(
        (decision) => decision.kind
      ),
      Bun.sleep(50).then(() => 'still pending')
    ]);

    expect(outcome).toBe('still pending');
    expect(run.reloads).toEqual(['/client/2026-11-17-22.5.0/?q#h']);
    expect(run.items.has(ACTIVE_MATCH_KEY)).toBe(true);
  });

  test('clears the record when the required client is not published', async () => {
    const run = page(JSON.stringify(RECORD), {
      clients: ['2026-11-17-22.6.0'],
      format: 1
    });

    expect(
      (await bootVersions({ client: '2026-11-17-22.6.0' }, run.io)).kind
    ).toBe('cleared');
    expect(run.items.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.reloads).toEqual([]);
  });

  test('keeps the record when the published list is unreadable or invalid, and reloads nowhere', async () => {
    for (const releases of [{ clients: 'x' }, new Error('offline')]) {
      const run = page(JSON.stringify(RECORD), releases);

      expect(
        (await bootVersions({ client: '2026-11-17-22.6.0' }, run.io)).kind
      ).toBe('unavailable');
      expect(run.items.has(ACTIVE_MATCH_KEY)).toBe(true);
      expect(run.reloads).toEqual([]);
    }
  });

  test('an expired seat clears the record and its entry without reading the published list', async () => {
    for (const client of ['2026-11-17-22.5.0', '2026-11-17-22.6.0']) {
      const run = page(JSON.stringify(RECORD), new Error('offline'), STALE);

      expect((await bootVersions({ client }, run.io)).kind).toBe('expired');
      expect(run.items.size).toBe(0);
      expect(run.fetched()).toBe(0);
      expect(run.reloads).toEqual([]);
    }
  });

  test('reads the published list only when the record names another client', async () => {
    const same = page(JSON.stringify(RECORD), { clients: [], format: 1 });

    await bootVersions({ client: '2026-11-17-22.5.0' }, same.io);
    expect(same.fetched()).toBe(0);

    const none = page(undefined, { clients: [], format: 1 });

    expect(
      (await bootVersions({ client: '2026-11-17-22.5.0' }, none.io)).kind
    ).toBe('continue');
    expect(none.fetched()).toBe(0);
  });
});

// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
describe('the notice the page shows', () => {
  test('a cleared record and an unreadable list show their reason; the invite request names the room', () => {
    const notices = (
      [
        { kind: 'cleared', reason: 'gone' },
        { kind: 'unavailable', reason: 'unread' },
        { kind: 'invite', link: LINK, room: ROOM, until: NOW },
        { kind: 'continue' },
        { kind: 'rejoin', room: ROOM },
        { kind: 'expired' }
      ] satisfies PageDecision[]
    ).map((decision) => bootNotice(decision));

    expect(notices).toEqual([
      'gone',
      'unread',
      `You are in a match in room ${ROOM}: open your invite link to rejoin it.`,
      undefined,
      undefined,
      undefined
    ]);
  });

  test('only the invite links, and its whole text names the room', () => {
    expect(
      bootLink({ kind: 'invite', link: LINK, room: ROOM, until: NOW })
    ).toEqual({
      href: LINK,
      text: `Return to your match in room ${ROOM}.`,
      until: NOW
    });
    expect(bootLink({ kind: 'expired' })).toBeUndefined();
    expect(bootLink({ kind: 'cleared', reason: 'gone' })).toBeUndefined();
  });

  test('the notices of the boot check itself: cleared, unreadable list, invite; none with no record or on rejoin', async () => {
    const cases: [
      string | undefined,
      unknown,
      string,
      string,
      string | undefined
    ][] = [
      [
        JSON.stringify(RECORD),
        { clients: ['2026-11-17-22.6.0'], format: 1 },
        '2026-11-17-22.6.0',
        '',
        'no longer published'
      ],
      [
        JSON.stringify(RECORD),
        new Error('offline'),
        '2026-11-17-22.6.0',
        '',
        'could not be read'
      ],
      [
        JSON.stringify(RECORD),
        undefined,
        '2026-11-17-22.5.0',
        '',
        'open your invite link'
      ],
      [
        JSON.stringify(RECORD),
        undefined,
        '2026-11-17-22.5.0',
        `#r=${ROOM}&s=${SECRET}`,
        undefined
      ],
      ['stale', undefined, '2026-11-17-22.5.0', '', undefined],
      [undefined, undefined, '2026-11-17-22.5.0', '', undefined]
    ];

    for (const [record, releases, client, hash, want] of cases) {
      const run =
        record === 'stale'
          ? page(JSON.stringify(RECORD), releases, STALE)
          : page(record, releases);
      const notice = bootNotice(
        await bootVersions({ client }, { ...run.io, hash })
      );

      if (want === undefined) {
        expect(notice).toBeUndefined();
      } else {
        expect(notice).toContain(want);
      }
    }
  });
});

// spec: docs/specs/game/i18n.md#messages
test('the retired-version notice uses Brazilian Portuguese on the Portuguese page', async () => {
  const previous = getLocale();
  try {
    await setLocale('pt-BR', { reload: false });
    const decision = decide('2026-11-17-22.6.0', RECORD, []);
    expect(decision.kind === 'cleared' && bootNotice(decision)).toBe(
      `A partida na sala ${ROOM} requer a versão ${RECORD.versions.client} do jogo, que não está mais disponível.`
    );
  } finally {
    await setLocale(previous, { reload: false });
  }
});
