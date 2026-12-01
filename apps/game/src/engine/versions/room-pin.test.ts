import { describe, expect, test } from 'bun:test';

import { decideRoomPin, resolveRoomPin } from './room-pin.ts';

const PINNED = '2026-11-17-22.5.0';
const CURRENT = '2026-12-01-23.0.0';

describe('decideRoomPin', () => {
  test('follows a published pin', () => {
    expect(
      decideRoomPin({
        current: CURRENT,
        live: true,
        pinned: PINNED,
        published: [CURRENT, PINNED]
      })
    ).toEqual({ kind: 'follow' });
  });

  test('forgets a pin that is no longer published', () => {
    const decision = decideRoomPin({
      current: CURRENT,
      live: true,
      pinned: PINNED,
      published: [CURRENT]
    });

    expect(decision.kind).toBe('forget');
    expect(decision).toHaveProperty('reason', expect.stringContaining(PINNED));
  });

  test('keeps the admission and does not follow when the list is unreadable', () => {
    expect(
      decideRoomPin({
        current: CURRENT,
        live: true,
        pinned: PINNED,
        published: undefined
      }).kind
    ).toBe('unavailable');
  });

  test('a room without a match in progress never leaves the landing client', () => {
    expect(
      decideRoomPin({
        current: CURRENT,
        live: false,
        pinned: PINNED,
        published: [CURRENT, PINNED]
      })
    ).toEqual({ kind: 'stay' });
    expect(
      decideRoomPin({
        current: CURRENT,
        live: false,
        pinned: PINNED,
        published: []
      })
    ).toEqual({ kind: 'stay' });
  });

  test('stays when the pin is the current client', () => {
    expect(
      decideRoomPin({
        current: PINNED,
        live: true,
        pinned: PINNED,
        published: []
      })
    ).toEqual({ kind: 'stay' });
  });
});

describe('resolveRoomPin', () => {
  test('does not fetch when the pin equals the current client', async () => {
    let fetches = 0;
    const decision = await resolveRoomPin(
      { current: PINNED, pinned: PINNED },
      () => {
        fetches++;
        return Promise.resolve(true);
      },
      () => {
        fetches++;
        return Promise.resolve([PINNED]);
      }
    );

    expect(decision).toEqual({ kind: 'stay' });
    expect(fetches).toBe(0);
  });

  test('fetches and follows, forgets or reports unavailable', async () => {
    /** Resolves the pin against a published list. */
    const run = (list: readonly string[] | undefined) =>
      resolveRoomPin(
        { current: CURRENT, pinned: PINNED },
        () => Promise.resolve(true),
        () => Promise.resolve(list)
      );

    expect((await run([PINNED])).kind).toBe('follow');
    expect((await run([])).kind).toBe('forget');
    expect((await run(undefined)).kind).toBe('unavailable');
  });

  test('a room in the lobby stays on the landing client without reading the list', async () => {
    let fetches = 0;
    const decision = await resolveRoomPin(
      { current: CURRENT, pinned: PINNED },
      () => Promise.resolve(false),
      () => {
        fetches++;
        return Promise.resolve([PINNED]);
      }
    );

    expect(decision).toEqual({ kind: 'stay' });
    expect(fetches).toBe(0);
  });
});
