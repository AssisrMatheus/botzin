// The match's `resolve`: untrusted input (a page URL, or params another scene passes) becomes the checked data the
// scene is created from. It narrows every field, compares the versions with this page's, chooses the room and the
// transport, loads the dev scenario and builds the setup document, and returns an `Error` for anything it cannot
// accept. Nothing here starts a connection, a simulation or a renderer.

import type { ResolveContext } from '../../engine/scenes/scene-definition.ts';
import type {
  MatchDebugParams,
  MatchParams,
  MatchRoomParams,
  MatchSetupParams
} from '../params.ts';
import type { RoomChoice } from './net/room.ts';
import type { MatchSetup } from './sim/match-setup.ts';

import { DEV } from '../../engine/versions/compatibility.ts';
import {
  VersionMismatchError,
  type Versions
} from '../../engine/versions/versions.ts';
import { chooseRoom } from './net/room.ts';
import { planTransport } from './net/select-transport.ts';
import { DIFFICULTIES, missionTypeOf } from './sim/difficulty.ts';
import { hotSeatSetup } from './sim/match-setup.ts';
import { loadScenario } from './sim/scenario-load.ts';
import { matchParamsFromUrl } from './url-params.ts';

/** What the match's `resolve` needs from the engine. */
export type MatchCapabilities = {
  /** Fetches a text file under the transition's signal (the dev scenario); rejects on a failed response. */
  readonly fetchText: (url: string, signal: AbortSignal) => Promise<string>;
  /**
   * Decides the transport from the page's configuration, the relay the params name (null: the build's choice) and
   * whether the page joins a room or made it, or returns the error that makes the configuration unusable. Deciding
   * connects nothing.
   */
  readonly planTransport: (request: TransportRequest) => Error | TransportPlan;
};

/** The match as `resolve` hands it to `planAssets` and `create`. */
// spec: docs/specs/game/scenes/match.md#resolve
export type MatchData = {
  readonly params: MatchParams;
  /** The room the params ask for: local, a fresh room to host, or a room to join. */
  readonly room: RoomChoice;
  /** The setup document every peer starts from; its hash is part of the state hash. */
  readonly setup: MatchSetup;
  /** How to connect, decided from configuration; undefined for a local match. */
  readonly transport: TransportPlan | undefined;
};

/** A transport decided from configuration, not yet connected. */
export type TransportPlan = Exclude<ReturnType<typeof planTransport>, Error>;

/** What a transport plan is decided from, besides the build's configuration. */
export type TransportRequest = {
  /** Whether the page joins an existing room: only a joiner may reload into the host's client. */
  readonly joining: boolean;
  /** The relay URL the params name, or null. */
  readonly relay: null | string;
};

/** Returned when the input is not a match's params: a missing field, a wrong type or a value out of range. */
export class MatchInputError extends Error {
  override name = 'MatchInputError';

  /** Builds the error for the field at `path`. */
  constructor(path: string, problem: string) {
    super(`match input: ${path} ${problem}`);
  }
}

/** Whether `value` is a non-null object that is not an array. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A whole number from `min` to `max`. */
const isIntegerIn = (
  value: unknown,
  min: number,
  max: number
): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= min &&
  value <= max;

const U32_MAX = 0xff_ff_ff_ff;

/** Narrows the versions an input carries. */
const readVersions = (value: unknown): MatchInputError | Versions => {
  if (
    !isRecord(value) ||
    typeof value.assets !== 'string' ||
    typeof value.client !== 'string' ||
    (value.sim !== null && typeof value.sim !== 'string')
  ) {
    return new MatchInputError(
      'versions',
      'must hold the assets and client versions and the sim version or null'
    );
  }

  return { assets: value.assets, client: value.client, sim: value.sim };
};

/** Narrows the test knobs. */
const readDebug = (value: unknown): MatchDebugParams | MatchInputError => {
  if (!isRecord(value)) {
    return new MatchInputError('debug', 'must be an object');
  }

  const { aim, clock, idle, lagMs, script, shots } = value;

  if (typeof aim !== 'boolean' || typeof script !== 'boolean') {
    return new MatchInputError(
      'debug.aim and debug.script',
      'must be booleans'
    );
  }

  if (clock !== 'manual' && clock !== 'real') {
    return new MatchInputError('debug.clock', 'must be "manual" or "real"');
  }

  if (!isIntegerIn(idle, 0, U32_MAX) || !isIntegerIn(shots, 0, U32_MAX)) {
    return new MatchInputError(
      'debug.idle and debug.shots',
      'must be whole numbers, 0 or more'
    );
  }

  if (typeof lagMs !== 'number' || !Number.isFinite(lagMs) || lagMs < 0) {
    return new MatchInputError('debug.lagMs', 'must be 0 or more milliseconds');
  }

  return { aim, clock, idle, lagMs, script, shots };
};

/** Narrows the room request; null is the local match. */
const readRoom = (value: unknown): MatchInputError | MatchRoomParams | null => {
  if (value === null) {
    return null;
  }

  if (
    !isRecord(value) ||
    typeof value.fragment !== 'string' ||
    typeof value.host !== 'boolean' ||
    (value.relay !== null && typeof value.relay !== 'string')
  ) {
    return new MatchInputError(
      'room',
      'must be null or hold a fragment, the host flag and a relay URL or null'
    );
  }

  return { fragment: value.fragment, host: value.host, relay: value.relay };
};

/** Narrows the lobby's choices. */
const readSetup = (value: unknown): MatchInputError | MatchSetupParams => {
  if (!isRecord(value)) {
    return new MatchInputError('setup', 'must be an object');
  }

  const { botsPerPlayer, difficulty, items, scenario, seed } = value;

  // `serverCmdSelectNumBotz` keeps the count to 1 or 2 (`script:base/server/gamelobby.cs:168-183`).
  if (!isIntegerIn(botsPerPlayer, 1, 2)) {
    return new MatchInputError('setup.botsPerPlayer', 'must be 1 or 2');
  }

  const room = DIFFICULTIES.find((candidate) => candidate === difficulty);

  if (room === undefined) {
    return new MatchInputError(
      'setup.difficulty',
      `must be one of ${DIFFICULTIES.join(', ')}`
    );
  }

  if (
    !Array.isArray(items) ||
    items.length === 0 ||
    !items.every(
      (key): key is string =>
        typeof key === 'string' && /^[A-Za-z0-9]+$/u.test(key)
    )
  ) {
    return new MatchInputError(
      'setup.items',
      'must list at least one item key of letters and digits'
    );
  }

  if (scenario !== null && typeof scenario !== 'string') {
    return new MatchInputError('setup.scenario', 'must be text or null');
  }

  if (
    !Array.isArray(seed) ||
    seed.length !== 2 ||
    !isIntegerIn(seed[0], 0, U32_MAX) ||
    !isIntegerIn(seed[1], 0, U32_MAX)
  ) {
    return new MatchInputError(
      'setup.seed',
      'must be two whole numbers from 0 to 4294967295'
    );
  }

  return {
    botsPerPlayer,
    difficulty: room,
    items,
    scenario,
    seed: [seed[0], seed[1]]
  };
};

/**
 * Narrows untrusted input into the match's params. Input that carries a `url` (the page's `search` and `hash`) is read
 * as the URL form first; either way every field is then checked, so a URL value and a passed value meet one rule.
 */
// spec: docs/specs/game/scenes/match.md#resolve
export const readMatchParams = (
  input: unknown
): MatchInputError | MatchParams => {
  if (!isRecord(input)) {
    return new MatchInputError('input', 'must be an object');
  }

  const versions = readVersions(input.versions);

  if (versions instanceof Error) {
    return versions;
  }

  const { url } = input;
  const candidate: unknown =
    isRecord(url) &&
    typeof url.search === 'string' &&
    typeof url.hash === 'string'
      ? matchParamsFromUrl({ hash: url.hash, search: url.search }, versions)
      : input;

  if (!isRecord(candidate)) {
    return new MatchInputError('input', 'must be an object');
  }

  // A map is a plain mission stem; one the content does not describe is refused when the match loads its content.
  if (typeof candidate.map !== 'string' || !/^\w+$/u.test(candidate.map)) {
    return new MatchInputError(
      'map',
      'must be a mission stem of letters, digits and _'
    );
  }

  const debug = readDebug(candidate.debug);

  if (debug instanceof Error) {
    return debug;
  }

  const room = readRoom(candidate.room);

  if (room instanceof Error) {
    return room;
  }

  const setup = readSetup(candidate.setup);

  if (setup instanceof Error) {
    return setup;
  }

  return { debug, map: candidate.map, room, setup, versions };
};

/** The transport plan of this build for the relay the params name: the capability a page gives `resolve`. */
export const planMatchTransport = (request: TransportRequest) =>
  planTransport(request);

/**
 * Resolves a match: narrows the input, checks the versions, chooses the room and the transport, loads the scenario and
 * builds the setup. Returns the error that makes the input unusable; a `VersionMismatchError` is the reload of
 * versions.md, not a failure.
 */
// spec: docs/specs/game/scenes/match.md#resolve
export const resolveMatch = async (
  context: ResolveContext<MatchCapabilities>,
  input: unknown
): Promise<Error | MatchData> => {
  const params = readMatchParams(input);

  if (params instanceof Error) {
    return params;
  }

  // spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
  if (
    params.versions.client !== context.versions.client ||
    params.versions.assets !== context.versions.assets
  ) {
    return new VersionMismatchError(params.versions, context.versions);
  }

  // The match runs the working tree's sim until a released one is fetched and checked (T-392).
  if (params.versions.sim !== DEV) {
    return new MatchInputError(
      'versions.sim',
      `must be "${DEV}": a released sim cannot be loaded yet`
    );
  }

  const room =
    params.room === null
      ? ({ kind: 'local' } as const)
      : chooseRoom({ hash: params.room.fragment, host: params.room.host });

  if (room instanceof Error) {
    return room;
  }

  // Local hot-seat matches need no network configuration; a bad one fails here, before the match allocates anything.
  const transport =
    room.kind === 'local' || params.room === null
      ? undefined
      : context.planTransport({
          joining: room.kind === 'join',
          relay: params.room.relay
        });

  if (transport instanceof Error) {
    return transport;
  }

  const scenario = await loadScenario(params.setup.scenario, (url) =>
    context.fetchText(url, context.signal)
  );

  if (scenario instanceof Error) {
    return scenario;
  }

  return {
    params,
    room,
    setup: hotSeatSetup(
      params.map,
      params.setup.seed,
      params.setup.botsPerPlayer,
      missionTypeOf(params.setup.difficulty),
      scenario,
      params.setup.items
    ),
    transport
  };
};
