import { describe, expect, test } from 'bun:test';

import { award, type MatchFacts, type SeatFacts } from './award.ts';

// T-528: the TypeScript loader passes a match to the Rust table and reads the same awards the Rust tests pin
// (`the_encoded_award_is_the_table`). `pnpm test` builds the module first (Turbo `test` depends on `build`).
const module = new WebAssembly.Module(
  await Bun.file(
    new URL('../dist/botzin_progression_wasm.wasm', import.meta.url)
  ).bytes()
);

const ELIGIBLE: MatchFacts = {
  clientCount: 2,
  everyHumanFired: true,
  hasCpuSeat: false,
  reachedRoundTwo: true,
  replaysDisagree: false,
  servicesReachable: true,
  verdictReached: true
};

/** A seat of a 1v1 with three bots each. */
const seat = (overrides: Partial<SeatFacts> & { seat: number }): SeatFacts => ({
  alive: 0,
  decayIndex: 0,
  dropped: false,
  hasAccount: true,
  kills: 0,
  level: 1,
  team: overrides.seat + 1,
  won: false,
  ...overrides
});

describe('award', () => {
  // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
  test('reads the table: the winner of a 1v1 in room 2 gets 700 points and credits for two kills, the loser gets zero', () => {
    expect(
      award(module, ELIGIBLE, 2, 3, [
        seat({ alive: 1, kills: 2, seat: 0, won: true }),
        seat({ seat: 1 })
      ])
    ).toEqual([
      { bonus: 700, credits: 700, seat: 0 },
      { bonus: 0, credits: 0, seat: 1 }
    ]);
  });

  // spec: docs/adr/0062-ranked-points-and-progression.md#1-eligibility
  test('awards nothing to an ineligible match and nothing to a guest', () => {
    const seats = [
      seat({ alive: 1, kills: 2, seat: 0, won: true }),
      seat({ hasAccount: false, seat: 1 })
    ];
    expect(
      award(module, { ...ELIGIBLE, hasCpuSeat: true }, 2, 3, seats)
    ).toEqual([]);
    expect(
      award(module, { ...ELIGIBLE, replaysDisagree: true }, 2, 3, seats)
    ).toEqual([]);
    expect(
      award(module, ELIGIBLE, 2, 3, seats).map(({ seat }) => seat)
    ).toEqual([0]);
  });

  test('refuses a value that does not fit its field instead of wrapping it', () => {
    expect(() => award(module, ELIGIBLE, 256, 3, [])).toThrow(RangeError);
    expect(() =>
      award(module, ELIGIBLE, 1, 3, [seat({ kills: -1, seat: 0 })])
    ).toThrow(RangeError);
  });
});
