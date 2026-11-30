import { describe, expect, test } from 'bun:test';

import type { CpuLoadout } from './sim/sim-wasm.ts';

import {
  hasCpuSeats,
  localPersonOf,
  localSeatsOf,
  personIdsOf,
  readCpuLoadouts,
  withCpuLoadouts
} from './cpu-seats.ts';
import { hotSeatSetup } from './sim/match-setup.ts';

/** A roster seat of the MVP kit; `cpu` makes it a CPU seat. */
const seat = (team: number, cpu?: 'advanced' | 'novice' | 'pro') => ({
  attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
  botDef: 'Bot01Shape',
  ...(cpu === undefined ? {} : { cpu }),
  items: ['SingleCannon'],
  team
});

/** Two people, then three CPU seats, as the launch roster lists them (cpu-players.md, "Rooms"). */
const MIXED = hotSeatSetup(
  'world_1',
  [2, 3],
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  [seat(1), seat(2), seat(1, 'pro'), seat(2, 'novice'), seat(2, 'advanced')]
);

/** A rolled loadout for `clientId`. */
const rolled = (clientId: number, botDef: string): CpuLoadout => ({
  attributes: { dx: 90, ht: 110, iq: 95, st: 105 },
  botDef,
  clientId,
  difficulty: 'pro',
  items: ['Mortar', 'SingleCannon']
});

// spec: docs/specs/game/cpu-players.md#seat
describe('CPU seats in the match shell', () => {
  test('the people of two people and three CPUs are clients 0 and 1, the link seats every peer agrees on', () => {
    expect(MIXED.clients.map(({ id }) => id)).toEqual([0, 1, 2, 3, 4]);
    expect(personIdsOf(MIXED)).toEqual([0, 1]);
    expect(hasCpuSeats(MIXED)).toBe(true);
    // Each peer's driver peers are the other people only.
    expect(personIdsOf(MIXED).filter((id) => id !== 0)).toEqual([1]);
    expect(personIdsOf(MIXED).filter((id) => id !== 1)).toEqual([0]);
  });

  test('a local match plays the lone person against CPUs, every person on a hot seat, nobody among CPUs only', () => {
    const lone = hotSeatSetup(
      'world_1',
      [2, 3],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [seat(1), seat(2, 'novice')]
    );
    const cpus = hotSeatSetup(
      'world_1',
      [2, 3],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [seat(1, 'pro'), seat(2, 'novice')]
    );
    const hotSeat = hotSeatSetup('world_1', [2, 3]);

    expect(localPersonOf(lone)).toBe(0);
    expect(personIdsOf(cpus)).toEqual([]);
    expect(localPersonOf(cpus)).toBeNull();
    // A roster of people only behaves as before: one keyboard for both, no local client.
    expect(personIdsOf(hotSeat)).toEqual([0, 1]);
    expect(localPersonOf(hotSeat)).toBeNull();
    expect(localPersonOf(MIXED)).toBeNull();
  });

  // spec: docs/specs/game/cpu-players.md#in-the-match-shell
  test('the bus local seats: the people of a local match with CPUs, none for CPUs only, null otherwise', () => {
    const lone = hotSeatSetup(
      'world_1',
      [2, 3],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [seat(1), seat(2, 'novice')]
    );
    const cpus = hotSeatSetup(
      'world_1',
      [2, 3],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [seat(1, 'pro'), seat(2, 'novice')]
    );

    expect(localSeatsOf(lone, true)).toEqual([0]);
    expect(localSeatsOf(cpus, true)).toEqual([]);
    expect(localSeatsOf(MIXED, true)).toEqual([0, 1]);
    // A network match names its client through `net`; a hot seat plays every client.
    expect(localSeatsOf(MIXED, false)).toBeNull();
    expect(localSeatsOf(hotSeatSetup('world_1', [2, 3]), true)).toBeNull();
  });

  // spec: docs/specs/game/cpu-players.md#loadout
  test('the shell draws the rolled loadout of each CPU seat, never the roster placeholder', () => {
    const drawn = withCpuLoadouts(MIXED, [
      rolled(2, 'Bot05Shape'),
      rolled(3, 'Bot02Shape'),
      rolled(4, 'Bot03Shape')
    ]);

    expect(drawn.clients.map(({ botDef }) => botDef)).toEqual([
      'Bot01Shape',
      'Bot01Shape',
      'Bot05Shape',
      'Bot02Shape',
      'Bot03Shape'
    ]);
    expect(drawn.clients[2]?.items).toEqual(['Mortar', 'SingleCannon']);
    // The people keep their own kit, and nothing changes without loadouts.
    expect(drawn.clients[0]).toBe(MIXED.clients[0]);
    expect(withCpuLoadouts(MIXED, [])).toBe(MIXED);
  });

  test('the loadouts come from a throwaway session that is freed, and none is opened without a CPU seat', () => {
    const calls: string[] = [];
    /** A fake session that records its opening and its release. */
    const open = () => {
      calls.push('open');
      return {
        /** The rolled loadouts. */
        cpuLoadouts: () => [rolled(2, 'Bot05Shape')],
        /** Records the release. */
        free: () => {
          calls.push('free');
        }
      };
    };

    expect(readCpuLoadouts(MIXED, open)).toEqual([rolled(2, 'Bot05Shape')]);
    expect(calls).toEqual(['open', 'free']);
    expect(readCpuLoadouts(hotSeatSetup('world_1', [2, 3]), open)).toEqual([]);
    expect(calls).toEqual(['open', 'free']);
    const failure = new Error('refused');
    expect(readCpuLoadouts(MIXED, () => failure)).toBe(failure);
  });
});
