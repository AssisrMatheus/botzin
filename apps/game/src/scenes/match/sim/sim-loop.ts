// The match's sim loop (T-380): one simulation session, the driver that turns frame time into ticks, the latest
// snapshot, the failure that stops it, and the rays over the running session. It holds no game rule
// (INV-STRUCTURE-005): phase, clock, damage and turn order come out of the session. Net, the `onTick` fan-out and
// everything drawn stay with the match's body, which hands this loop what it needs.
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { RayCast, Vec3 } from '../camera-rig.ts';
import type { CaptureFrame } from '../demo/recording.ts';
import type {
  NetSession,
  SimDocuments,
  SimModule,
  SimSession
} from './sim-wasm.ts';
import type {
  createTickDriver as createDriver,
  InputSource,
  TickReport
} from './tick-driver.ts';

import { createTimeBlock } from './fixed-loop.ts';
import { createTickDriver } from './tick-driver.ts';

// spec: docs/specs/game/scenes/match.md#the-sim-loop
/**
 * The most wall-clock time one frame feeds the loop, in milliseconds: a longer gap is a stall, not play time. The
 * frame, the rollback pump and the seam's `advance` already clamp to it; the loop clamps again so no caller can feed more.
 */
export const MAX_FRAME_MS = 250;

/** How many recent frame alphas the debug seam keeps. */
export const ALPHA_TRAIL = 64;

/** What the loop needs of a driver: the local match's, or the body's wrapper around the rollback one. */
export type SimDriver = Pick<
  ReturnType<typeof createDriver>,
  'advanceBlock' | 'fedMs' | 'latest' | 'stats'
>;

/** What {@link createSimLoop} is made from. */
export type SimLoopOptions = {
  /** Captures a live tick frame when a recording is running. */
  readonly capture?: CaptureFrame | undefined;
  /** Builds the driver; the tests stand in a recording one. */
  readonly createDriver?: typeof createDriver;
  /** Builds a recorded frame source in place of the live tick driver. */
  readonly createPlayback?: ((session: SimSession) => SimDriver) | undefined;
  /** The documents every start of the match is made from. */
  readonly files: Omit<SimDocuments, 'setup'>;
  /**
   * Builds the input source of one start. `trajectory` reads the running session's aid path, so the source never
   * holds a session of its own.
   */
  readonly inputs: (
    trajectory: (buffer: Float32Array) => number
  ) => InputSource;
  readonly keys: ContentKeys;
  /** Whether this device runs the whole match; a networked match has no reset. */
  readonly local: boolean;
  /** Called with a failure that stops the match, once per failure: the body shows it and clears its record. */
  readonly onFail: (error: Error) => void;
  /**
   * Called with a freshly created session before its driver; an error fails the start and frees the session (the
   * replicated shapes are drawn here).
   */
  readonly onSession?: (session: SimSession) => Error | undefined;
  /** Called after every simulated tick, in order. */
  readonly onTick: (report: TickReport) => void;
  /** The setup document of the match; the same on every start, so a restart begins from tick 0 as the first did. */
  readonly setup: unknown;
  readonly sim: Pick<SimModule, 'createSession'>;
};

/** The terrain-only ray the footprints cast. */
export type TerrainCast = {
  /** One component of the hit surface's normal (`axis` 0, 1, 2); 0 for no session. */
  readonly normal: (from: Vec3, to: Vec3, axis: number) => number;
  /** The fraction of the segment at the terrain, `-1` for a miss or no session. */
  readonly t: (from: Vec3, to: Vec3) => number;
};

/** What the rays need of a session: the local one, or the rollback one. */
type Caster = Pick<
  SimSession,
  'castRayInto' | 'castTerrainRay' | 'castTerrainRayNormal'
>;

// spec: docs/specs/game/scenes/match.md#the-sim-loop
/** Creates the loop. Nothing runs until `start`. */
export const createSimLoop = ({
  capture,
  createDriver = createTickDriver,
  createPlayback,
  files,
  inputs,
  keys,
  local,
  onFail,
  onSession,
  onTick,
  setup,
  sim
}: SimLoopOptions) => {
  let session: SimSession | undefined;
  /** The rollback session, once the opponent has joined (the body owns and frees it). */
  let net: NetSession | undefined;
  let driver: SimDriver | undefined;
  let latest: RenderSnapshot | undefined;
  let failure: Error | undefined;

  /** The time block of the driver: the frame's milliseconds in, the tick fraction out (`fixed-loop.ts`). */
  const time = createTimeBlock();
  /** The latest frame alphas as a ring, so a frame pushes no array growth (T-330). */
  const alphas = new Float64Array(ALPHA_TRAIL);
  let alphaCount = 0;

  /** The session the rays read: the local one, else the rollback one. */
  const active = (): Caster | undefined => session ?? net;

  /** Frees the session and drops the driver; a second call does nothing. */
  const stop = () => {
    session?.free();
    session = undefined;
    driver = undefined;
  };

  /** Creates the session, its driver and the first snapshot; returns the failure, leaving no session running. */
  const start = (): Error | undefined => {
    const created = sim.createSession({
      ...files,
      setup: JSON.stringify(setup)
    });

    if (created instanceof Error) {
      return created;
    }

    session = created;

    const refused = onSession?.(created);

    if (refused !== undefined) {
      stop();

      return refused;
    }

    driver =
      createPlayback?.(created) ??
      createDriver({
        capture,
        inputs: inputs((buffer) => session?.trajectory(buffer) ?? 0),
        keys,
        onTick,
        session: created
      });

    const first = driver.latest();

    if (first instanceof Error) {
      stop();

      return first;
    }

    latest = first;

    return undefined;
  };

  /**
   * Frees the old session, runs `between` (the body drops what it drew of it), then starts a new one from tick 0
   * over the same documents and setup. A failed start stops the match without reporting it, as a reset always did.
   */
  const restart = (between?: () => void) => {
    stop();
    between?.();

    const restarted = start();

    if (restarted !== undefined) {
      failure = restarted;
    }

    return restarted;
  };

  /**
   * The HUD's reset: restarts a local match from tick 0. A match over the network has no restart (the other peer would
   * not follow), so it does nothing.
   */
  const reset = (between?: () => void) =>
    local ? restart(between) : undefined;

  /** Stops the match with the failure: nothing advances, and the body hears of it. */
  const fail = (error: Error) => {
    failure = error;
    onFail(error);
  };

  /** Feeds `time.deltaMs` (at most {@link MAX_FRAME_MS}) to the driver and keeps the snapshot it returns. */
  const advance = () => {
    if (driver === undefined || failure !== undefined) {
      return;
    }

    // `Math.min(x, MAX)` as a comparison, the same result for a finite `x`: the builtin boxes its arguments in Maglev code (T-400).
    if (createPlayback === undefined && time.deltaMs > MAX_FRAME_MS) {
      time.deltaMs = MAX_FRAME_MS;
    }

    const result = driver.advanceBlock(time);

    if (result instanceof Error) {
      fail(result);

      return;
    }

    latest = result;
  };

  /** Hands the loop the rollback session, which the rays read from now on (there is no local session beside it). */
  const useNet = (rollback: NetSession) => {
    stop();
    net = rollback;
  };

  /** Hands the loop the driver the body wraps around the rollback session. */
  const useDriver = (rollbackDriver: SimDriver) => {
    driver = rollbackDriver;
  };

  /** Releases the session and forgets the rollback one, which the body frees. */
  const dispose = () => {
    stop();
    net = undefined;
  };

  /** Writes the drawn snapshot's tick fraction into the ring. */
  const recordAlpha = () => {
    if (latest === undefined) {
      return;
    }

    alphas[alphaCount % ALPHA_TRAIL] = latest.alpha;
    alphaCount += 1;
  };

  /** The recent frame alphas, oldest first (the debug seam only). */
  const recentAlphas = () => {
    const kept = Math.min(alphaCount, ALPHA_TRAIL);

    return Array.from(
      { length: kept },
      (_unused, index) => alphas[(alphaCount - kept + index) % ALPHA_TRAIL] ?? 0
    );
  };

  /** The pull-in ray over the running session's terrain and statics (`botzin_sim_cast_ray`). */
  const rayCast: RayCast = {
    /** The fraction at the first surface and its unit normal, written into `out` (`-1` and zeros for a miss). */
    into: (from, to, out) => {
      const caster = active();

      if (caster === undefined) {
        out[0] = -1;
        out[1] = 0;
        out[2] = 0;
        out[3] = 0;

        return;
      }

      caster.castRayInto(from, to, out);
    }
  };

  /** The result cells of {@link rayT}: `t`, then the normal. */
  const rayOut = new Float64Array(4);

  /** The fraction of `from -> to` at the first terrain or static surface, `-1` for none (events and tests only). */
  const rayT = (from: Vec3, to: Vec3) => {
    rayCast.into(from, to, rayOut);

    return rayOut[0] ?? -1;
  };

  /** The footprint's ray over the running session's terrain alone (`botzin_sim_cast_terrain_ray`, T-185). */
  const terrainCast: TerrainCast = {
    /** One component of the hit surface's normal (`axis` 0, 1, 2); 0 for no session. */
    normal: (from, to, axis) =>
      active()?.castTerrainRayNormal(
        from[0],
        from[1],
        from[2],
        to[0],
        to[1],
        to[2],
        axis
      ) ?? 0,
    /** The fraction of the segment at the terrain, `-1` for a miss or no session. */
    t: (from, to) =>
      active()?.castTerrainRay(
        from[0],
        from[1],
        from[2],
        to[0],
        to[1],
        to[2]
      ) ?? -1
  };

  return {
    advance,
    dispose,
    /** The driver now running, local or rollback. */
    driver: () => driver,
    fail,
    /** The failure that stopped the match, if any. */
    failure: () => failure,
    /** The fed time cell of the driver now running (a cell: no double is boxed per frame, T-340). */
    fedMs: () => driver?.fedMs,
    /** The latest snapshot, if one was made. */
    latest: () => latest,
    rayCast,
    rayT,
    recentAlphas,
    recordAlpha,
    reset,
    restart,
    /** The local session, if one runs. */
    session: () => session,
    /** Keeps a snapshot the rollback driver made. */
    setLatest: (snapshot: RenderSnapshot) => {
      latest = snapshot;
    },
    start,
    stop,
    terrainCast,
    time,
    useDriver,
    useNet
  };
};
