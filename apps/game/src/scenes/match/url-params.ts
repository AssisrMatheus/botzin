// The match's params as a page URL carries them: `?match&map=&seed=&seed2=&bots=&difficulty=&items=&scenario=` plus
// the test knobs, `?host`, `?relay=` and the `#r=<room>&s=<secret>` fragment. One function reads them all, so the URL
// form of the match has one definition; `resolve` then checks the result like any other input. Both peers of a URL
// match open the same query (the host's share URL keeps it, `net/room.ts::shareUrl`), so they start from one setup.

import type { Versions } from '../../engine/versions/versions.ts';
import type { MatchParams, MatchRoomParams } from '../params.ts';

import { parseBotsPerPlayer } from './sim/bot-count.ts';
import { parseDifficulty } from './sim/difficulty.ts';
import { parseItems } from './sim/items.ts';
import { parseMapId } from './sim/map-param.ts';

/** The part of a page URL the match reads. */
export type MatchUrl = {
  /** `location.hash`: the room fragment, or empty. */
  readonly hash: string;
  /** `location.search`. */
  readonly search: string;
};

/** The seed a match without `?seed=` and `?seed2=` starts from (the local slice's fixed pair, T-059). */
export const DEFAULT_SEED: readonly [number, number] = [2, 3];

/** A query value that is absent or blank reads as null. */
const present = (raw: null | string): null | string =>
  raw === null || raw.trim() === '' ? null : raw;

/**
 * The room the URL asks for: a fragment joins that room, `?host` makes a fresh one, neither plays the local hot-seat
 * match (`net/room.ts::chooseRoom` then parses the fragment; an unusable one is an error there, never a local match).
 */
const roomOf = (
  query: URLSearchParams,
  hash: string
): MatchRoomParams | null =>
  hash.length > 1 || query.has('host')
    ? {
        fragment: hash,
        host: query.has('host'),
        // Only an empty `?relay=` leaves the build's choice; blank text is a relay URL the plan then refuses.
        relay: query.get('relay') === '' ? null : query.get('relay')
      }
    : null;

/**
 * Reads the match's params from a page URL. Every lobby choice keeps its own reading rule (`parseBotsPerPlayer`,
 * `parseDifficulty`, `parseItems`, `parseMapId`); a number that is not one stays `NaN` here and is refused by
 * `resolve`, never replaced by a default.
 */
// spec: docs/specs/game/scenes/match.md#params
export const matchParamsFromUrl = (
  { hash, search }: MatchUrl,
  versions: Versions
): MatchParams => {
  const query = new URLSearchParams(search);

  return {
    debug: {
      aim: query.get('aim') === 'enemy',
      clock: query.get('clock') === 'manual' ? 'manual' : 'real',
      idle: Number(query.get('idle') ?? 0),
      lagMs: Number(query.get('lag') ?? 0),
      script: query.get('script') === 'fire',
      shots: Number(query.get('shots') ?? 1)
    },
    map: parseMapId(query.get('map')),
    room: roomOf(query, hash),
    setup: {
      botsPerPlayer: parseBotsPerPlayer(query.get('bots')),
      difficulty: parseDifficulty(query.get('difficulty')),
      items: parseItems(query.get('items')),
      scenario: present(query.get('scenario')),
      seed: [
        Number(query.get('seed') ?? DEFAULT_SEED[0]),
        Number(query.get('seed2') ?? DEFAULT_SEED[1])
      ]
    },
    versions
  };
};
