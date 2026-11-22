// The lobby's decisions for the local slice (T-059): two bots on opposite teams in one browser, `Bot01Shape` with
// `SingleCannon` (or the dev `?items=`), the default turn clock. These are choices the lobby makes before a match, not rules; the
// simulation validates them against the content (`packages/sim/src/setup.rs`).
import type { Scenario } from './scenario.ts';

import { DEFAULT_BOTS_PER_PLAYER } from './bot-count.ts';
import { DEFAULT_DIFFICULTY, missionTypeOf } from './difficulty.ts';
import { DEFAULT_ITEMS } from './items.ts';

/** Matches `Setup` in `packages/sim/src/ffi.rs` (camelCase, no unknown keys). */
export type MatchSetup = {
  readonly clients: readonly {
    readonly botDef: string;
    readonly id: number;
    readonly isAdmin: boolean;
    readonly items: readonly string[];
    readonly team: number;
  }[];
  readonly mapId: string;
  /** A dev scenario (T-164): overrides of the starting state; absent in a match without one. */
  readonly scenario?: Scenario;
  readonly seed: readonly [number, number];
  readonly settings: {
    /** `$Server::MissionType`: 1 NOVICE, 2 ADVANCED, 3 PRO (T-156). */
    readonly missionType: number;
    readonly playersPerClient: number;
    readonly turnTimeMs: number;
    readonly windEnabled: boolean;
  };
  /** Only a sandbox startup grants the local session its simulation commands. */
  readonly type?: 'sandbox';
};

/** The client ids of a setup, in connection order. */
export const clientIdsOf = (setup: MatchSetup) =>
  setup.clients.map((client) => client.id);

/**
 * The hot-seat setup on `mapId` with the match `seed` (agreed before tick 0; any `u32` pair). `playersPerClient` is the
 * lobby's bots-per-player choice, 1 or 2 (`serverCmdSelectNumBotz`, `gamelobby.cs:168-183`); `Tab` cycles between a
 * client's bots (`tabPlayers`, `default.bind.cs:54`). `missionType` is the room, 1 to 3 (`?difficulty=`, T-156): it is in the
 * setup, so every peer of a URL match starts from the same value and the state hash covers it. Every choice is an
 * argument (the match's params carry them, T-378); the defaults are the lobby's own (`DEFAULT_*`).
 */
export const hotSeatSetup = (
  mapId: string,
  seed: readonly [number, number],
  playersPerClient = DEFAULT_BOTS_PER_PLAYER,
  missionType = missionTypeOf(DEFAULT_DIFFICULTY),
  scenario?: Scenario,
  items: readonly string[] = DEFAULT_ITEMS,
  roster: readonly string[] = []
) => {
  const firstBot =
    roster[0] ?? (missionType === 888 ? 'BotG201Shape' : 'Bot01Shape');

  return {
    clients: [
      {
        botDef: firstBot,
        id: 0,
        isAdmin: true,
        items,
        team: 1
      },
      {
        botDef: roster[1] ?? firstBot,
        id: 1,
        isAdmin: false,
        items,
        team: 2
      }
    ],
    mapId,
    ...(scenario === undefined ? {} : { scenario }),
    seed,
    settings: {
      missionType,
      playersPerClient,
      turnTimeMs: 15_000,
      windEnabled: true
    }
  } satisfies MatchSetup;
};
