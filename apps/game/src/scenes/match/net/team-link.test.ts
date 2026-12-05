import type { Transport } from '@botzin/transport/transport';

import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import { createTeamLink, STALE_SEAT_MS } from './team-link.ts';

/** A transport that only records what the team link sends. */
const recorder = () => {
  const sent: { frame: unknown; peer: string }[] = [];
  const transport = {
    /** Records one frame. */
    send: (peer: string, _channel: string, frame: Uint8Array) => {
      const decoded = decode(frame);

      sent.push({ frame: 'ok' in decoded ? decoded.value : undefined, peer });

      return { ok: undefined };
    }
  } as unknown as Transport;

  return { sent, transport };
};

/** A seat announcement. */
const hello = (slot: number, gone: readonly number[] = []) =>
  encode({ gone, k: 'seat', slot });

// spec: docs/specs/game/scenes/match.md#reconnecting
test('a ten-seat room is ready once the nine other seats are held; each seat is held by one peer', () => {
  const { transport } = recorder();
  const ready: string[] = [];
  const team = createTeamLink(transport, { count: 10, slot: 0 }, (peer) => {
    ready.push(peer);
  });

  for (let slot = 1; slot < 9; slot += 1) {
    team.consume('p' + String(slot), hello(slot));
  }

  expect(ready).toEqual([]);

  // A second peer claiming a held seat does not take it, nor does it count.
  team.consume('intruder', hello(4));

  expect(team.players.get(4)).toBe('p4');
  expect(ready).toEqual([]);

  team.consume('p9', hello(9));

  expect(ready).toHaveLength(1);
  expect(team.players.size).toBe(9);
});

test('a newer page of a seat takes it over once the old connection is silent, or as soon as it leaves', () => {
  const { transport } = recorder();
  const clock = { now: 0 };
  const returned: string[] = [];
  const replaced: string[] = [];
  const team = createTeamLink(
    transport,
    { count: 3, slot: 0 },
    () => undefined,
    (peer, slot) => {
      returned.push(peer + '@' + String(slot));
    },
    {
      /** The test clock. */
      now: () => clock.now,
      /** Records the replaced connection. */
      replaced: (peer) => {
        replaced.push(peer);
      }
    }
  );

  team.consume('a', hello(1));
  team.consume('b', hello(2));
  team.consume('a-new-tab', hello(1));
  clock.now = STALE_SEAT_MS - 1;
  team.heard('a');
  team.sweep();

  expect(team.players.get(1)).toBe('a');

  clock.now += STALE_SEAT_MS;
  team.sweep();

  expect(team.players.get(1)).toBe('a-new-tab');
  expect(replaced).toEqual(['a']);
  expect(returned).toEqual(['a-new-tab@1']);

  // A waiting claimant takes the seat the moment its holder leaves.
  team.consume('b-reload', hello(2));
  team.remove('b');

  expect(team.players.get(2)).toBe('b-reload');
});

test('a seat that left is not waited for, never held again, and announced to every peer', () => {
  const { sent, transport } = recorder();
  const ready: string[] = [];
  const gone: number[][] = [];
  const team = createTeamLink(
    transport,
    { count: 4, slot: 0 },
    (peer) => {
      ready.push(peer);
    },
    undefined,
    {
      /** Records the departed seats a peer named. */
      gone: (slots) => {
        gone.push([...slots]);
      }
    }
  );

  team.consume('a', hello(1));
  // Seat 3 left before the match started (a leave at tick 0): the room starts without it.
  team.depart(3);
  team.consume('b', hello(2));

  expect(ready).toEqual(['a']);

  team.consume('c', hello(3));

  expect(team.players.has(3)).toBe(false);

  team.announce('b');

  expect(sent.at(-1)?.frame).toEqual({
    gone: [3],
    k: 'seat',
    slot: 0
  });

  // A peer naming a departure this link did not know: the seat is dropped and the session is told.
  const holder = team.players.get(2);

  team.consume('a', hello(1, [2]));

  expect(holder).toBe('b');
  expect(gone).toEqual([[2]]);
  expect(team.players.has(2)).toBe(false);
  expect(team.departed()).toEqual([3, 2]);
});

// spec: docs/specs/game/scenes/match.md#reconnecting
test('a replacement page joins a running team even when another seat is still missing', () => {
  const { transport } = recorder();
  const ready: string[] = [];
  const team = createTeamLink(transport, { count: 4, slot: 2 }, (peer) => {
    ready.push(peer);
  });
  team.consume(
    'survivor',
    encode({ gone: [], k: 'seat', running: true, slot: 1 })
  );
  expect(ready).toEqual(['survivor']);
});
