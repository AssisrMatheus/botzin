// The lobby's decisions for the local slice (T-059): two bots on opposite teams in one browser, `Bot01Shape` with
// `SingleCannon` (or the dev `?items=`), the default turn clock. These are choices the lobby makes before a match, not rules; the
// simulation validates them against the content (`packages/sim/src/setup.rs`).
import {
  type Attributes,
  type CpuDifficulty,
  DEFAULT_ATTRIBUTES,
  isAttributes,
  isCpuDifficulty,
  isRoomProfile,
  ROOM_CAPACITY,
  ROOM_TEAM_CAPACITY,
  type RoomProfile
} from '@botzin/transport/classic-room';

import type { Scenario } from './scenario.ts';

import { personIdsOf } from '../cpu-seats.ts';
import { DEFAULT_BOTS_PER_PLAYER } from './bot-count.ts';
import { DEFAULT_DIFFICULTY, missionTypeOf } from './difficulty.ts';
import { DEFAULT_ITEMS } from './items.ts';

/** The longest room nickname, in characters (`MAX_PLAYER_NAME_CHARS`, `packages/sim/src/setup.rs`). */
export const MAX_PLAYER_NAME_CHARS = 32;

/**
 * One client of a classic room's roster: its kit and, from the room, the nickname it plays under. Its attributes never
 * come from the URL: the page fills them from the room's snapshot (`withAttributes` in `pages/_page-params.ts`), and
 * an entry left without them fails `isRoster` (T-506).
 */
// spec: docs/specs/game/player-attributes.md#validation
export type RosterEntry = Omit<RoomProfile, 'attributes'> & {
  readonly attributes?: Attributes;
  /** Set on a CPU seat of the room: the simulation plays it and rolls its loadout (ADR 0061). */
  readonly cpu?: CpuDifficulty;
  readonly name?: string;
};

/**
 * A room nickname the sim accepts as a player name: trimmed, 1 to 32 characters, no control character (the directory's
 * `label(nickname, 32)`; `validate_names` in `packages/sim/src/setup.rs` refuses the rest).
 * @param name the value to check
 * @returns whether it is one
 */
export const isPlayerName = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.trim() === name &&
  Array.from(name).length <= MAX_PLAYER_NAME_CHARS &&
  !/\p{Cc}/u.test(name);

/**
 * A classic room's ordered kits, each named by its nickname or none named (the sim takes a name for every client
 * or for none). A lone classic room owner launches with a single seat; multiplayer rosters require both teams.
 * @param raw the value to check
 * @returns whether it is a roster
 */
// spec: docs/specs/game/scenes/match.md#params
export const isRoster = (raw: unknown): raw is readonly RosterEntry[] => {
  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > ROOM_CAPACITY ||
    !raw.every(isRoomProfile)
  )
    return false;
  if (raw.length > 1) {
    const firstTeam = raw.filter((entry) => entry.team === 1).length;
    const secondTeam = raw.length - firstTeam;
    if (
      firstTeam === 0 ||
      secondTeam === 0 ||
      firstTeam > ROOM_TEAM_CAPACITY ||
      secondTeam > ROOM_TEAM_CAPACITY
    )
      return false;
  }
  if (raw.some((entry) => 'cpu' in entry && !isCpuDifficulty(entry.cpu)))
    return false;
  const names = raw.map((entry: object) =>
    'name' in entry ? entry.name : undefined
  );

  return names.every((name) => name === undefined) || names.every(isPlayerName);
};

/** The agreed classic kits or the party lobby’s ordered bot datablocks. */
export type MatchRoster = readonly RosterEntry[] | readonly string[];

/**
 * Reads a classic roster as a URL carries it: room kits whose attributes, if any were written, are dropped and never
 * trusted. The page fills them from the room snapshot afterwards.
 * @param raw the parsed URL value
 * @returns the kits without attributes, or undefined when they are not a valid roster
 */
// spec: docs/specs/game/player-attributes.md#validation
export const urlRosterKits = (
  raw: unknown
): readonly RosterEntry[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  // Validate every other field with the default allocation standing in for the one the page fills later.
  const kits: readonly unknown[] = raw.map((entry: unknown) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? { ...entry, attributes: DEFAULT_ATTRIBUTES }
      : entry
  );
  if (!isRoster(kits)) return undefined;
  return kits.map((entry) => ({
    botDef: entry.botDef,
    items: entry.items,
    ...(entry.cpu === undefined ? {} : { cpu: entry.cpu }),
    ...(entry.name === undefined ? {} : { name: entry.name }),
    team: entry.team
  }));
};

/** Checks a party lobby roster or the shared bot selection for a local match. */
export const isBotRoster = (raw: unknown): raw is readonly string[] =>
  Array.isArray(raw) &&
  (raw.length === 1 ||
    (raw.length >= 2 && raw.length <= ROOM_CAPACITY && raw.length % 2 === 0)) &&
  raw.every(
    (key: unknown) => typeof key === 'string' && /^[A-Za-z0-9]+$/u.test(key)
  );

/**
 * A client's `attributes` entry for the setup document: none for the default allocation, which the sim also applies
 * when the key is absent. A sim released before T-506 refuses the unknown key, so a dev page loading one
 * (`?sim=<version>`) keeps working for default players, and refuses a non-default allocation it cannot honour.
 * @param attributes the client's validated allocation
 * @returns the entry to spread into the client
 */
// spec: docs/specs/game/player-attributes.md#validation
const attributesEntry = (attributes: Attributes) =>
  attributes.st === DEFAULT_ATTRIBUTES.st &&
  attributes.dx === DEFAULT_ATTRIBUTES.dx &&
  attributes.iq === DEFAULT_ATTRIBUTES.iq &&
  attributes.ht === DEFAULT_ATTRIBUTES.ht
    ? {}
    : { attributes: { ...attributes } };

/**
 * A room player's allocation. A roster the page did not fill from the room snapshot has none, and the match does not
 * start rather than give that player the default.
 * @param entry the room player's roster entry
 * @returns its allocation
 */
// spec: docs/specs/game/player-attributes.md#validation
const roomAttributes = (entry: RosterEntry): Attributes => {
  if (entry.attributes === undefined)
    throw new TypeError('A room player has no attributes');
  return entry.attributes;
};

/** Matches `Setup` in `packages/sim/src/ffi.rs` (camelCase, no unknown keys). */
export type MatchSetup = {
  readonly clients: readonly {
    /** The player's ST, DX, IQ and HT; absent means the default; the simulation rolls a CPU seat's own (`docs/specs/game/player-attributes.md`). */
    readonly attributes?: Attributes;
    readonly botDef: string;
    /** A CPU seat's difficulty: the simulation plays it and overwrites its bot, items and attributes (ADR 0061). */
    readonly cpu?: CpuDifficulty;
    readonly id: number;
    readonly isAdmin: boolean;
    readonly items: readonly string[];
    /** The room nickname this client plays under; absent, the offline `Player` (every client has one or none). */
    readonly name?: string;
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

/**
 * The client ids of a setup's people, in connection order: the seats a keyboard and the input history address. A CPU
 * seat is left out: the simulation plays it and drops inputs from outside (spec: docs/specs/game/cpu-players.md#seat).
 */
export const clientIdsOf = (setup: MatchSetup) => personIdsOf(setup);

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
  turnTimeMs = 15_000,
  windEnabled = true,
  roster?: MatchRoster,
  attributes?: unknown
) => {
  // spec: docs/specs/game/player-attributes.md#validation
  if (attributes !== undefined && !isAttributes(attributes))
    throw new TypeError('Invalid attributes allocation');
  const firstBot =
    roster?.[0] ?? (missionType === 888 ? 'BotG201Shape' : 'Bot01Shape');
  const entries =
    roster !== undefined &&
    (roster.length > 1 ||
      (roster.length === 1 && typeof roster[0] !== 'string'))
      ? roster
      : [firstBot, firstBot];

  return {
    clients: entries.map((entry, id, seats) => ({
      ...(typeof entry === 'string'
        ? {
            // Only the local player (seat 0) carries the menu's allocation; other seats are bots.
            ...attributesEntry(
              id === 0 && attributes !== undefined
                ? attributes
                : DEFAULT_ATTRIBUTES
            ),
            botDef: entry,
            items,
            team: id < seats.length / 2 ? 1 : 2
          }
        : {
            // A room player's allocation comes from the room snapshot, validated by `isRoster`; never a default.
            // A CPU seat has none: the simulation rolls it (spec: docs/specs/game/cpu-players.md#rooms).
            ...(entry.cpu === undefined
              ? attributesEntry(roomAttributes(entry))
              : {}),
            ...(entry.cpu === undefined ? {} : { cpu: entry.cpu }),
            botDef: entry.botDef,
            items: entry.items,
            ...(entry.name === undefined ? {} : { name: entry.name }),
            team: entry.team
          }),
      id,
      isAdmin: id === 0
    })),
    mapId,
    ...(scenario === undefined ? {} : { scenario }),
    seed,
    settings: {
      missionType,
      playersPerClient,
      turnTimeMs,
      windEnabled
    }
  } satisfies MatchSetup;
};
