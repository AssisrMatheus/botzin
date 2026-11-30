// The match's `resolve`: untrusted input (the params the page built from its URL, or another scene passes) becomes the checked data the
// scene is created from. It narrows every field, compares the versions with this page's, chooses the room and the
// transport, loads the dev scenario and builds the setup document, and returns an `Error` for anything it cannot
// accept. Nothing here starts a connection, a simulation or a renderer.

import { isAttributes, ROOM_CAPACITY } from '@botzin/transport/classic-room';

import type { ResolveContext } from '../../engine/scenes/scene-definition.ts';
import type {
  DevSceneRequest,
  MatchDebugParams,
  MatchParams,
  MatchRoomParams,
  MatchSetupParams
} from '../params.ts';
import type { RoomChoice } from './net/room.ts';
import type { MatchRoster, MatchSetup } from './sim/match-setup.ts';

import { isVersion } from '../../engine/versions/dated-version.ts';
import {
  VersionMismatchError,
  type Versions
} from '../../engine/versions/versions.ts';
import { chooseRoom } from './net/room.ts';
import { planTransport } from './net/select-transport.ts';
import {
  BENCHMARK_BOTS_PER_PLAYER,
  BENCHMARK_ITEMS,
  BENCHMARK_SEED,
  BENCHMARK_TURN_TIME_MS,
  isBenchmarkScene
} from './sim/benchmark-script.ts';
import { DIFFICULTIES, missionTypeOf } from './sim/difficulty.ts';
import { hotSeatSetup, isBotRoster, isRoster } from './sim/match-setup.ts';
import { loadScenario } from './sim/scenario-load.ts';

/** What the match's `resolve` needs from the engine. */
export type MatchCapabilities = {
  /** Fetches a text file under the transition's signal (the dev scenario); rejects on a failed response. */
  readonly fetchText: (url: string, signal: AbortSignal) => Promise<string>;
  /** The page's query string, read once at mount (used to detect explicit `?benchmarkScene=1`). */
  readonly page?: { readonly search: string };
  /**
   * Decides the transport from the page's configuration, the relay the params name (null: the build's choice) and
   * whether the page joins a room or made it, or returns the error that makes the configuration unusable. Deciding
   * connects nothing.
   */
  readonly planTransport: (request: TransportRequest) => Error | TransportPlan;
  /** Whether this client build can start a sandbox, local or in a sandbox room. */
  readonly sandboxEnabled: boolean;
};

/** The match as `resolve` hands it to `planAssets` and `create`. */
// spec: docs/specs/game/scenes/match.md#resolve
export type MatchData = {
  /** Explicit `?benchmarkScene=1` local benchmark match: deterministic two-team combat and parent sampling bridge. */
  readonly benchmark?: boolean;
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

/** How many people a roster seats: every entry but a CPU seat (spec: docs/specs/game/cpu-players.md#seat). */
const peopleOf = (roster: MatchRoster) => {
  let count = 0;
  for (const entry of roster)
    if (typeof entry === 'string' || entry.cpu === undefined) count += 1;
  return count;
};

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

/** Whether `value` is text or null. */
const isTextOrNull = (value: unknown): value is null | string =>
  value === null || typeof value === 'string';

/** Narrows a validation scene request (T-452): absent, `{ kind: 'sink' }` or `{ kind: 'feature', name }`. */
// spec: docs/specs/game/scenes/validation.md#routing
const readDevScene = (
  value: unknown
): DevSceneRequest | MatchInputError | undefined => {
  if (value === undefined) return undefined;
  if (isRecord(value) && value.kind === 'sink') return { kind: 'sink' };
  if (
    isRecord(value) &&
    value.kind === 'feature' &&
    typeof value.name === 'string' &&
    value.name !== ''
  ) {
    return { kind: 'feature', name: value.name };
  }

  return new MatchInputError(
    'debug.devScene',
    'must be absent, { kind: "sink" } or { kind: "feature", name }'
  );
};

/** Narrows the test knobs and debug switches. */
const readDebug = (value: unknown): MatchDebugParams | MatchInputError => {
  if (!isRecord(value)) {
    return new MatchInputError('debug', 'must be an object');
  }

  const { aim, fullTerrain, inspector, interiorHazeOnly, labels, script } =
    value;
  const { camera, leak, pose, preset } = value;
  const { clock, fogStart, idle, lagMs, shots, skyCloudPreview } = value;
  const { lagJitterMs, lagLoss } = value;

  if (
    typeof aim !== 'boolean' ||
    typeof script !== 'boolean' ||
    typeof fullTerrain !== 'boolean' ||
    typeof inspector !== 'boolean' ||
    typeof interiorHazeOnly !== 'boolean' ||
    typeof labels !== 'boolean' ||
    typeof value.performance !== 'boolean'
  ) {
    return new MatchInputError(
      'debug switches (aim, script, fullTerrain, inspector, interiorHazeOnly, labels, performance)',
      'must be booleans'
    );
  }

  if (
    !isTextOrNull(camera) ||
    !isTextOrNull(leak) ||
    !isTextOrNull(pose) ||
    !isTextOrNull(preset)
  ) {
    return new MatchInputError(
      'debug.camera, debug.leak, debug.pose and debug.preset',
      'must be text or null'
    );
  }

  if (clock !== 'manual' && clock !== 'real') {
    return new MatchInputError('debug.clock', 'must be "manual" or "real"');
  }

  if (
    fogStart !== null &&
    (typeof fogStart !== 'number' || !Number.isFinite(fogStart))
  ) {
    return new MatchInputError('debug.fogStart', 'must be a distance or null');
  }

  if (
    !isIntegerIn(idle, 0, U32_MAX) ||
    !isIntegerIn(shots, 0, U32_MAX) ||
    !isIntegerIn(skyCloudPreview, 0, U32_MAX)
  ) {
    return new MatchInputError(
      'debug.idle, debug.shots and debug.skyCloudPreview',
      'must be whole numbers, 0 or more'
    );
  }

  if (typeof lagMs !== 'number' || !Number.isFinite(lagMs) || lagMs < 0) {
    return new MatchInputError('debug.lagMs', 'must be 0 or more milliseconds');
  }

  if (
    typeof lagJitterMs !== 'number' ||
    !Number.isFinite(lagJitterMs) ||
    lagJitterMs < 0
  ) {
    return new MatchInputError(
      'debug.lagJitterMs',
      'must be 0 or more milliseconds'
    );
  }

  if (
    typeof lagLoss !== 'number' ||
    !Number.isFinite(lagLoss) ||
    lagLoss < 0 ||
    lagLoss > 1
  ) {
    return new MatchInputError('debug.lagLoss', 'must be 0 to 1');
  }

  const devScene = readDevScene(value.devScene);

  if (devScene instanceof MatchInputError) return devScene;

  return {
    ...(devScene === undefined ? {} : { devScene }),
    aim,
    camera,
    clock,
    fogStart,
    fullTerrain,
    idle,
    inspector,
    interiorHazeOnly,
    labels,
    lagJitterMs,
    lagLoss,
    lagMs,
    leak,
    performance: value.performance,
    pose,
    preset,
    script,
    shots,
    skyCloudPreview
  };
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

  if (
    value.slot !== undefined &&
    !isIntegerIn(value.slot, 0, ROOM_CAPACITY - 1)
  )
    return new MatchInputError(
      'room.slot',
      `expected an assigned player slot from 0 to ${String(ROOM_CAPACITY - 1)}`
    );
  return {
    fragment: value.fragment,
    host: value.host,
    relay: value.relay,
    ...(value.slot === undefined ? {} : { slot: value.slot })
  };
};

/** Narrows the lobby's choices. */
const readSetup = (value: unknown): MatchInputError | MatchSetupParams => {
  if (!isRecord(value)) {
    return new MatchInputError('setup', 'must be an object');
  }

  const {
    attributes,
    botsPerPlayer,
    difficulty,
    items,
    roster,
    scenario,
    seed
  } = value;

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

  // spec: docs/specs/game/player-attributes.md#validation
  if (attributes !== undefined && !isAttributes(attributes))
    return new MatchInputError(
      'setup.attributes',
      'must be four whole numbers (st, dx, iq, ht) from 50 to 200 adding up to 400'
    );
  const { turnTimeMs, windEnabled } = value;
  if (roster !== undefined && !isRoster(roster) && !isBotRoster(roster))
    return new MatchInputError(
      'setup.roster',
      'must list 1 to 10 valid classic kits or one to ten bot keys (even for multiple seats)'
    );
  if (
    turnTimeMs !== undefined &&
    (typeof turnTimeMs !== 'number' ||
      ![15000, 18000, 21000].includes(turnTimeMs))
  )
    return new MatchInputError('setup.turnTimeMs', 'must be a lobby turn time');
  if (windEnabled !== undefined && typeof windEnabled !== 'boolean')
    return new MatchInputError('setup.windEnabled', 'must be a boolean');
  return {
    ...(attributes === undefined ? {} : { attributes }),
    ...(roster === undefined ? {} : { roster }),
    ...(turnTimeMs === undefined ? {} : { turnTimeMs }),
    ...(windEnabled === undefined ? {} : { windEnabled }),
    botsPerPlayer,
    difficulty: room,
    items,
    scenario,
    seed: [seed[0], seed[1]]
  };
};

/**
 * Narrows untrusted input into the match's params: every field is checked, and a value that fails is an error naming
 * it. The input is params, whoever built them (the page from its URL, or another scene); nothing here reads a URL.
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

  // A map is a plain mission stem; one the content does not describe is refused when the match loads its content.
  if (typeof input.map !== 'string' || !/^\w+$/u.test(input.map)) {
    return new MatchInputError(
      'map',
      'must be a mission stem of letters, digits and _'
    );
  }

  const debug = readDebug(input.debug);

  if (debug instanceof Error) {
    return debug;
  }

  const room = readRoom(input.room);

  if (room instanceof Error) {
    return room;
  }

  const setup = readSetup(input.setup);

  if (setup instanceof Error) {
    return setup;
  }

  // A room's link seats are its people; CPU seats follow them in the roster and have no peer, so a slot names a person
  // (spec: docs/specs/game/cpu-players.md#seat). No check here needs a person: a roster of CPU seats only is a local match.
  const seats = setup.roster === undefined ? 2 : peopleOf(setup.roster);
  if (room?.slot !== undefined && (seats < 2 || room.slot >= seats)) {
    return new MatchInputError(
      'room.slot',
      'assigned slot must belong to the match roster'
    );
  }
  if (room !== null && seats > 2 && room.slot === undefined) {
    return new MatchInputError(
      'room.slot',
      'team rooms require an assigned slot'
    );
  }
  if (
    room !== null &&
    setup.roster !== undefined &&
    seats < 2 &&
    typeof setup.roster[0] !== 'string'
  ) {
    return new MatchInputError(
      'setup.roster',
      'a networked room requires at least two seats'
    );
  }

  if (input.type !== undefined && input.type !== 'sandbox') {
    return new MatchInputError('type', 'must be absent or sandbox');
  }
  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  if (input.type === 'sandbox' && debug.devScene !== undefined) {
    return new MatchInputError(
      'type',
      'sandbox requires a match without a validation scene'
    );
  }

  return {
    ...(input.soloRoomSandbox === true
      ? { soloRoomSandbox: true as const }
      : {}),
    ...(input.type === 'sandbox' ? { type: 'sandbox' as const } : {}),
    debug,
    map: input.map,
    room,
    setup,
    versions
  };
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

  if (params instanceof Error) return params;

  // spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
  if (
    params.versions.client !== context.versions.client ||
    params.versions.assets !== context.versions.assets
  ) {
    return new VersionMismatchError(params.versions, context.versions);
  }

  // The sim is the working tree's (`dev`) or a released dated version, whose files are checked when they load (T-392).
  if (params.versions.sim === null || !isVersion(params.versions.sim)) {
    return new MatchInputError(
      'versions.sim',
      `must be "dev" or a dated version (year-month-day-hour.min.sec)`
    );
  }

  const room =
    params.room === null
      ? ({ kind: 'local' } as const)
      : chooseRoom({ hash: params.room.fragment, host: params.room.host });

  if (room instanceof Error) {
    return room;
  }

  const soloClassicRoom =
    params.soloRoomSandbox === true &&
    room.kind === 'local' &&
    params.setup.roster !== undefined &&
    peopleOf(params.setup.roster) === 1 &&
    typeof params.setup.roster[0] !== 'string';

  if (
    params.type === 'sandbox' &&
    room.kind === 'local' &&
    !soloClassicRoom &&
    !context.sandboxEnabled
  ) {
    return new MatchInputError(
      'type',
      'a local sandbox requires a development or debug build'
    );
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

  const benchmark =
    room.kind === 'local' &&
    params.type !== 'sandbox' &&
    isBenchmarkScene(context.page?.search);

  return {
    ...(benchmark ? { benchmark: true } : {}),
    params,
    room,
    setup: {
      ...(params.type === 'sandbox' ? { type: 'sandbox' as const } : {}),
      ...(benchmark
        ? hotSeatSetup(
            params.map,
            BENCHMARK_SEED,
            BENCHMARK_BOTS_PER_PLAYER,
            missionTypeOf('novice'),
            scenario,
            BENCHMARK_ITEMS,
            BENCHMARK_TURN_TIME_MS,
            true
          )
        : hotSeatSetup(
            params.map,
            params.setup.seed,
            params.setup.botsPerPlayer,
            missionTypeOf(params.setup.difficulty),
            scenario,
            params.setup.items,
            params.setup.turnTimeMs,
            params.setup.windEnabled,
            params.setup.roster,
            params.setup.attributes
          ))
    },
    transport
  };
};
