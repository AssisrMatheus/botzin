// The page's URL, read once and converted to params (owner rule, 2026-11-18): this is the only module that reads the
// query and the fragment. The engine, the scenes, the render kit and the net code receive what it returns and never
// touch `location`. The file sits beside the Astro page it serves; the leading underscore keeps it out of the routes.
// The app is a static build, where an Astro page's frontmatter cannot see the query, so the page's island entry point calls
// `readPageParams(location)` once when it mounts.
//
// A match URL: `?match&map=&seed=&seed2=&bots=&difficulty=&items=&scenario=&sim=`, the test knobs
// `&script=fire&aim=enemy&idle=&shots=&lag=&clock=manual`, the debug switches `&debug&inspector&labels&leak=&preset=
// &camera=&pose=&fogstart=&terrainlod=off&interiorhazeonly&levers=&sink&feature=`, `&host`, `&relay=` and the
// `#r=<room>&s=<secret>` fragment. Both peers of a URL match open the same query (the host's share URL keeps it), so
// they start from one setup.

import type {
  MatchDebugParams,
  MatchParams,
  MatchRoomParams
} from '../scenes/params.ts';
import type { WatchLink } from './_spectator-link.ts';

import { DEFAULT_SIM } from '../engine/versions/build-versions.ts';
import { parseBotsPerPlayer } from '../scenes/match/sim/bot-count.ts';
import { parseDifficulty } from '../scenes/match/sim/difficulty.ts';
import { parseItems } from '../scenes/match/sim/items.ts';
import { parseMapId } from '../scenes/match/sim/map-param.ts';
import { isRoster, type MatchRoster } from '../scenes/match/sim/match-setup.ts';

/** The match's params as the URL gives them: everything but the page's own client and assets versions. */
export type MatchUrlParams = Omit<MatchParams, 'versions'> & {
  readonly versions: { readonly sim: string };
};

/** Everything the page's URL says, as params. */
// spec: docs/specs/game/shell.md#the-page-url
export type PageParams = {
  /** `?debug`: a debug session (the `window.botzin` handle, the live registry, the levers). */
  readonly debug: boolean;
  /** The room fragment, for the versions boot check and a reload that must keep it. It holds the room's secret. */
  readonly hash: string;
  /** `?inspector`: the three.js Inspector, for the lever panel too. */
  readonly inspector: boolean;
  /** Observer peers can join a privately restored or assigned match. */
  readonly invitation?: null | WatchLink;
  /** `?clock=manual`: the page steps time itself (the demo scene reads it; the match has it in its params). */
  readonly manualClock: boolean;
  /** The match params for `?match`, else null for the landing scene. */
  readonly match: MatchUrlParams | null;
  /** The whole query, for the versions boot check, a reload that must keep it and the lever registry's `?levers=`. */
  readonly search: string;
  /**
   * `?touch=1` forces the touch layer on, `?touch=0` forces it off; absent, the device decides
   * (`shell/touch/touch-only.ts`, docs/specs/ui/touch.md#touch-only-detection).
   */
  readonly touch?: boolean;
};

/**
 * The touch override of a query: `?touch=1` true, `?touch=0` false, anything else undefined.
 * @param query the page's query
 * @returns the override
 */
export const touchOverrideOf = (
  query: URLSearchParams
): boolean | undefined => {
  const value = query.get('touch');
  return value === '1' ? true : value === '0' ? false : undefined;
};

/** What `readPageParams` reads: `location`, or the same two strings in a test. */
export type PageUrl = {
  /** `location.hash`: the room fragment, or empty. */
  readonly hash: string;
  /** `location.search`. */
  readonly search: string;
};

/** The seed a match without `?seed=` and `?seed2=` starts from (the local slice's fixed pair, T-059). */
export const DEFAULT_SEED: readonly [number, number] = [2, 3];

/** Reads party bot keys or ordered classic kits with room nicknames. */
const rosterOf = (text: string): MatchRoster => {
  if (!text.trimStart().startsWith('['))
    return text.split(',').map((key) => key.trim());

  try {
    const parsed: unknown = JSON.parse(text);
    return isRoster(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/** Reads the local player's attributes JSON; text that is not JSON stays text, which `resolve` refuses (never clamped). */
const attributesOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/** A query value that is absent or blank reads as null. */
const present = (raw: null | string): null | string =>
  raw === null || raw.trim() === '' ? null : raw;

/** `?fogstart=<distance>`: the distance, or null when it is absent or not a finite number. */
export const parseFogStart = (raw: null | string): null | number => {
  const value = raw === null || raw === '' ? Number.NaN : Number(raw);

  return Number.isFinite(value) ? value : null;
};

/**
 * The `skyClouds.preview` value of `?levers=` (JSON): the cloud layers the environment must load before the lever
 * registry installs. Anything unreadable is 0.
 */
export const parseSkyCloudPreview = (raw: null | string): number => {
  try {
    const levers: unknown = raw === null ? null : JSON.parse(raw);
    const value =
      typeof levers === 'object' && levers !== null
        ? (levers as Record<string, unknown>)['skyClouds.preview']
        : undefined;

    return typeof value === 'number' && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
};

/**
 * The room the URL asks for: a fragment joins that room, `?host` makes a fresh one, neither plays the local hot-seat
 * match (the match's `resolve` then parses the fragment; an unusable one is an error there, never a local match).
 */
const roomOf = (
  query: URLSearchParams,
  hash: string
): MatchRoomParams | null => {
  const slot = query.get('slot');
  return hash.length > 1 || query.has('host')
    ? {
        fragment: hash,
        ...(slot === null
          ? {}
          : { slot: /^[0-9]$/u.test(slot) ? Number(slot) : Number.NaN }),
        host: query.has('host'),
        // Only an empty `?relay=` leaves the build's choice; blank text is a relay URL the plan then refuses.
        relay: query.get('relay') === '' ? null : query.get('relay')
      }
    : null;
};

/** `?sink` or `?feature=<name>`: the validation scene the page asks for (T-452), else none. */
const devSceneOf = (query: URLSearchParams) => {
  const feature = present(query.get('feature'));

  if (feature !== null)
    return { devScene: { kind: 'feature', name: feature } } as const;

  return query.has('sink') ? ({ devScene: { kind: 'sink' } } as const) : {};
};

/** The match's test knobs and debug switches, each from its own parameter. */
const debugOf = (query: URLSearchParams): MatchDebugParams => ({
  ...devSceneOf(query),
  aim: query.get('aim') === 'enemy',
  camera: query.get('camera'),
  clock: query.get('clock') === 'manual' ? 'manual' : 'real',
  fogStart: parseFogStart(query.get('fogstart')),
  fullTerrain: query.get('terrainlod') === 'off',
  idle: Number(query.get('idle') ?? 0),
  inspector: query.has('inspector'),
  interiorHazeOnly: query.has('interiorhazeonly'),
  labels: query.has('labels'),
  lagMs: Number(query.get('lag') ?? 0),
  leak: query.get('leak'),
  performance: query.has('debug'),
  pose: query.get('pose'),
  preset: query.get('preset'),
  script: query.get('script') === 'fire',
  shots: Number(query.get('shots') ?? 1),
  skyCloudPreview: parseSkyCloudPreview(query.get('levers'))
});

/**
 * Reads the match's params from the query and the fragment. Every lobby choice keeps its own reading rule
 * (`parseBotsPerPlayer`, `parseDifficulty`, `parseItems`, `parseMapId`); a number that is not one stays `NaN` here and
 * is refused by the match's `resolve`, never replaced by a default. The sim is the one `?sim=` names, else the working
 * tree's (`dev`); the engine adds the page's own client and assets versions.
 */
// spec: docs/specs/game/scenes/match.md#params
export const matchParamsFromUrl = ({
  hash,
  search
}: PageUrl): MatchUrlParams => {
  const query = new URLSearchParams(search);
  const difficulty = parseDifficulty(query.get('difficulty'));
  const roster = query.get('roster');

  return {
    // spec: docs/specs/game/engine/shader-warm-up.md#rules
    ...(import.meta.env.MODE !== 'production' && query.has('skipwarmup')
      ? { skipWarmUp: true }
      : {}),
    ...(import.meta.env.MODE !== 'production' && query.has('warmupmetrics')
      ? { warmUpMetrics: true }
      : {}),
    ...(query.get('type') === 'sandbox' ? { type: 'sandbox' as const } : {}),
    debug: debugOf(query),
    map: parseMapId(query.get('map')),
    room: roomOf(query, hash),
    setup: {
      ...(['15', '18', '21'].includes(query.get('turn') ?? '')
        ? { turnTimeMs: Number(query.get('turn')) * 1000 }
        : {}),
      ...(query.has('wind') ? { windEnabled: query.get('wind') !== '0' } : {}),
      botsPerPlayer: parseBotsPerPlayer(query.get('bots')),
      difficulty,
      items: parseItems(query.get('items'), difficulty),
      ...(roster === null ? {} : { roster: rosterOf(roster) }),
      ...(query.has('attributes')
        ? { attributes: attributesOf(query.get('attributes') ?? '') }
        : {}),
      scenario: present(query.get('scenario')),
      seed: [
        Number(query.get('seed') ?? DEFAULT_SEED[0]),
        Number(query.get('seed2') ?? DEFAULT_SEED[1])
      ]
    },
    versions: { sim: present(query.get('sim')) ?? DEFAULT_SIM }
  };
};

/** Reads everything the page's URL says. Called once, before the page's island initializes the game. */
// spec: docs/specs/game/shell.md#the-page-url
export const readPageParams = (url: PageUrl): PageParams => {
  const query = new URLSearchParams(url.search);
  const touch = touchOverrideOf(query);

  return {
    ...(touch === undefined ? {} : { touch }),
    debug: query.has('debug'),
    hash: url.hash,
    inspector: query.has('inspector'),
    manualClock: query.get('clock') === 'manual',
    match: query.has('match') ? matchParamsFromUrl(url) : null,
    search: url.search
  };
};
