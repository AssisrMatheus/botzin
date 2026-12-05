import { describe, expect, test } from 'bun:test';

import {
  ACTIVE_MATCH_KEY,
  clearActiveMatch,
  readActiveMatch,
  readRejoin,
  type RecordStorage,
  REJOIN_KEY,
  REJOIN_WINDOW_MS,
  rejoinLink,
  writeActiveMatch,
  writeRejoin
} from './active-match.ts';

/** A storage over a map. */
const memory = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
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

  return { items, storage };
};

const VERSIONS = {
  assets: '2026-11-10-8.0.0',
  client: '2026-11-17-22.6.0',
  sim: '2026-11-17-22.4.9'
};

// spec: docs/specs/release/versions.md#carrying-the-versions
describe('the active-match record', () => {
  test('round-trips in its frozen format under its fixed key', () => {
    const { items, storage } = memory();

    writeActiveMatch(storage, 'room-1', VERSIONS);

    expect(JSON.parse(items.get(ACTIVE_MATCH_KEY) ?? '')).toEqual({
      format: 1,
      room: 'room-1',
      versions: VERSIONS
    });
    expect(readActiveMatch(storage)).toEqual({
      format: 1,
      room: 'room-1',
      versions: VERSIONS
    });
  });

  test('never stores a secret: extra fields of the versions are not written', () => {
    const { items, storage } = memory();

    writeActiveMatch(storage, 'room-1', {
      ...VERSIONS,
      secret: 'x'
    } as typeof VERSIONS);

    expect(items.get(ACTIVE_MATCH_KEY)).not.toContain('secret');
  });

  test('a stored record with any other shape is refused and removed (a secret field included)', () => {
    for (const bad of [
      '{"format":2,"room":"r","versions":{"assets":"a","client":"c","sim":null}}',
      '{"format":1,"room":"r","secret":"s","versions":{"assets":"a","client":"c","sim":null}}',
      '{"format":1,"room":"","versions":{"assets":"a","client":"c","sim":null}}',
      '{"format":1,"room":"r","versions":{"assets":"a","client":"c"}}',
      '{"format":1,"room":"r","versions":{"assets":"a","client":"c","sim":3}}',
      'not json'
    ]) {
      const { items, storage } = memory({ [ACTIVE_MATCH_KEY]: bad });

      expect(readActiveMatch(storage)).toBeUndefined();
      expect(items.has(ACTIVE_MATCH_KEY)).toBe(false);
    }
  });

  test('a sim of null (a scene with no sim) is a valid record', () => {
    const { storage } = memory();

    writeActiveMatch(storage, 'room-1', { ...VERSIONS, sim: null });

    expect(readActiveMatch(storage)?.versions.sim).toBeNull();
  });

  test('clears at the end of the match, with its rejoin entry', () => {
    const { items, storage } = memory();

    writeActiveMatch(storage, 'room-1', VERSIONS);
    writeRejoin(
      storage,
      'room-1',
      'https://botzin.test/?match#r=room-1&s=x',
      1
    );
    clearActiveMatch(storage);

    expect(items.size).toBe(0);
  });

  test("the record's versions are exactly assets, client and sim, each of its kind", () => {
    for (const versions of [
      { ...VERSIONS, secret: 's' },
      { ...VERSIONS, client: 3 },
      { ...VERSIONS, assets: null },
      { assets: 'a', client: 'c' }
    ]) {
      const { items, storage } = memory({
        [ACTIVE_MATCH_KEY]: JSON.stringify({ format: 1, room: 'r', versions })
      });

      expect(readActiveMatch(storage)).toBeUndefined();
      expect(items.has(ACTIVE_MATCH_KEY)).toBe(false);
    }
  });

  test('a record with a non-string room or a null versions object is refused and removed, never thrown', () => {
    for (const record of [
      { format: 1, room: 5, versions: VERSIONS },
      { format: 1, room: 'r', versions: null }
    ]) {
      const { items, storage } = memory({
        [ACTIVE_MATCH_KEY]: JSON.stringify(record)
      });

      expect(readActiveMatch(storage)).toBeUndefined();
      expect(items.has(ACTIVE_MATCH_KEY)).toBe(false);
    }
  });
});

const LINK = 'https://botzin.test/client/1/?match&slot=0#r=room-1&s=secret';

// spec: docs/specs/release/versions.md#carrying-the-versions
describe('the rejoin entry', () => {
  test('round-trips under its own key and leaves the frozen record alone', () => {
    const { items, storage } = memory();

    writeActiveMatch(storage, 'room-1', VERSIONS);
    writeRejoin(storage, 'room-1', LINK, 1234);

    expect(readRejoin(storage)).toEqual({
      format: 1,
      link: LINK,
      room: 'room-1',
      seen: 1234
    });
    expect(readActiveMatch(storage)).toEqual({
      format: 1,
      room: 'room-1',
      versions: VERSIONS
    });
    expect(items.get(ACTIVE_MATCH_KEY)).not.toContain('secret');
  });

  test('offers its link for its own room only while the seat grace lasts', () => {
    const entry = { format: 1, link: LINK, room: 'room-1', seen: 0 } as const;

    expect(rejoinLink(entry, 'room-1', REJOIN_WINDOW_MS - 1)).toEqual({
      link: LINK,
      until: REJOIN_WINDOW_MS
    });
    expect(rejoinLink(entry, 'room-1', REJOIN_WINDOW_MS)).toBeUndefined();
    expect(rejoinLink(entry, 'room-2', 0)).toBeUndefined();
    expect(rejoinLink(undefined, 'room-1', 0)).toBeUndefined();
  });

  test('a link that is not an http(s) URL with a fragment, or any other shape, is refused and removed', () => {
    for (const entry of [
      { format: 1, link: 'javascript:alert(1)#x', room: 'r', seen: 1 },
      { format: 1, link: 'https://botzin.test/?match', room: 'r', seen: 1 },
      { format: 1, link: LINK, room: '', seen: 1 },
      { format: 1, link: LINK, room: 'r', seen: 'now' },
      { format: 2, link: LINK, room: 'r', seen: 1 },
      { extra: 1, format: 1, link: LINK, room: 'r', seen: 1 }
    ]) {
      const { items, storage } = memory({
        [REJOIN_KEY]: JSON.stringify(entry)
      });

      expect(readRejoin(storage)).toBeUndefined();
      expect(items.has(REJOIN_KEY)).toBe(false);
    }
  });
});
