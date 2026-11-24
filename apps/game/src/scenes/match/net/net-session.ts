// The match's net session (T-381): what happens when the opponent joins, sends, leaves or never comes. It owns the
// match's state store (`../state.ts`), runs the effects the reducer returns (the active-match record, the panel's
// status), the rollback pump on its own timer and the link's lifetime. It holds no game rule (INV-STRUCTURE-005): the
// rollback, the prediction and the desync check are inside the module the session wraps.
import type { Logger } from '@botzin/log/logger';

import type { RecordStorage } from '../../../engine/versions/active-match.ts';
import type { Versions } from '../../../engine/versions/versions.ts';
import type { NetHud } from '../../../shell/game-bus.ts';
import type { createSimLoop } from '../sim/sim-loop.ts';
import type { NetSession } from '../sim/sim-wasm.ts';
import type {
  MatchAction,
  MatchEffect,
  MatchNetStatus,
  MatchState
} from '../state.ts';
import type { createNetDriver } from './net-driver.ts';
import type { createNetLink } from './net-link.ts';

import { createStore } from '../../../engine/store.ts';
import {
  clearActiveMatch,
  writeActiveMatch
} from '../../../engine/versions/active-match.ts';
import { MAX_FRAME_MS } from '../sim/sim-loop.ts';
import {
  initialMatchState,
  matchReducer,
  selectHoldsRecord
} from '../state.ts';

// ADR 0006
/**
 * How often a rollback match runs its loop and moves its messages, in milliseconds. The loop is not tied to the draw
 * rate: a slow frame must not delay inputs the other peer is waiting for.
 */
export const PUMP_MS = 8;

/** How often the module's counters reach the network panel and the dev inspector, in milliseconds. */
export const NET_HUD_MS = 250;

/** The rollback driver the session builds for a joined opponent. */
export type MatchNetDriver = ReturnType<typeof createNetDriver>;

/** The link to the opponent. */
export type MatchNetLink = ReturnType<typeof createNetLink>;

/** What {@link createMatchNet} is made from. */
export type MatchNetOptions = {
  /** Builds the rollback driver of the joined opponent over the session; `send` moves a message to the link. */
  readonly createDriver: (arguments_: {
    readonly clientId: number;
    readonly send: (bytes: Uint8Array, slot?: number) => void;
    readonly session: NetSession;
  }) => MatchNetDriver;
  /** Creates the rollback session as `clientId`, or the error that refused it. */
  readonly createSession: (clientId: number) => Error | NetSession;
  /** Whether the debug build measures the pump (`performance` marks). */
  readonly debugPerformance: boolean;
  /** Stops the match with the failure (the sim loop's `fail`). */
  readonly fail: (error: Error) => void;
  /** Whether the pump must not advance: a manual clock, or a paused match. */
  readonly halted: () => boolean;
  readonly log: Pick<Logger, 'debug' | 'warn'>;
  readonly loop: NetLoop;
  /** The clock, in milliseconds (a test seam; the page's `performance.now`). */
  readonly now?: () => number;
  /** Tells the network panel (the bus's `net/update`). */
  readonly publish: (net: NetUpdate) => void;
  /** The room's public id, or null for a local match: a local match has no link, no pump and no record. */
  readonly roomId: null | string;
  /** Starts the pump's timer and returns its stop (a test seam; `setInterval`). */
  readonly schedule?: (work: () => void, everyMs: number) => () => void;
  /** Where the active-match record is written (`localStorage`). */
  readonly storage: RecordStorage;
  /** The versions the record carries. */
  readonly versions: Versions;
};

/** What the link's events call: the session's handlers. */
export type NetLinkHandlers = {
  readonly onFailure: () => void;
  readonly onJoin: (opponent: {
    readonly clientId: number;
    readonly peer: string;
  }) => void;
  readonly onLeave: (slot?: number, last?: boolean) => void;
  readonly onMessage: (frame: Uint8Array, slot?: number) => void;
};

/** The sim loop's part the session uses. */
export type NetLoop = Pick<
  ReturnType<typeof createSimLoop>,
  | 'advance'
  | 'failure'
  | 'latest'
  | 'setLatest'
  | 'time'
  | 'useDriver'
  | 'useNet'
>;

/** What the panel is told: the same record as the bus's `net/update`. */
export type NetUpdate = NetHud;

/** The default timer: `setInterval`. */
const intervalSchedule = (work: () => void, everyMs: number) => {
  const timer = setInterval(work, everyMs);

  return () => {
    clearInterval(timer);
  };
};

/** The two joins are the same action every time. */
const OPPONENT_JOINED: MatchAction = { type: 'match/opponentJoined' };
const OPPONENT_LEFT: MatchAction = { type: 'match/opponentLeft' };
const CONNECTION_FAILED: MatchAction = { type: 'match/connectionFailed' };
const OVER: MatchAction = { type: 'match/over' };

// spec: docs/specs/game/scenes/match.md#the-net-session
/**
 * Creates the net session of a match. Nothing connects until `connect`; a local match never calls it, so it has no
 * link, no pump and no status to publish.
 */
export const createMatchNet = ({
  createDriver,
  createSession,
  debugPerformance,
  fail,
  halted,
  log,
  loop,
  now = () => performance.now(),
  publish,
  roomId,
  schedule = intervalSchedule,
  storage,
  versions
}: MatchNetOptions) => {
  const effects: MatchEffect[] = [];
  const store = createStore<MatchState, MatchAction, MatchEffect>(
    initialMatchState(roomId, versions),
    matchReducer,
    effects
  );
  let session: NetSession | undefined;
  let driver: MatchNetDriver | undefined;
  let link: MatchNetLink | undefined;
  let client: null | number = null;
  let peer: string | undefined;
  let stopPump: (() => void) | undefined;
  let disposed = false;
  // The pump's clock as cells, not captured `let`s: a double in a closure variable is a new heap number per write
  // (T-340). `lastPump` is valid only while `pumped` holds.
  const cells = new Float64Array(2);
  const LAST_PUMP = 0;
  const LAST_PUBLISH = 1;
  let pumped = false;

  /** Publishes the rollback session's status and counters to the network panel. */
  const publishStats = (status: MatchNetStatus) => {
    if (status === 'local') {
      return;
    }

    const stats = session?.stats();

    publish({
      client,
      confirmedTick: stats?.confirmedTick ?? 0,
      delay: stats?.delay ?? 0,
      desync: (stats?.desyncTick ?? 0) > 0,
      predicted: stats?.predicted ?? 0,
      rollbacks: stats?.rollbacks ?? 0,
      stalls: stats?.stalls ?? 0,
      status
    });
  };

  /** Runs one effect the reducer returned. */
  // spec: docs/specs/game/engine/state.md#effects
  const run = (effect: MatchEffect) => {
    switch (effect.type) {
      case 'clearActiveMatch': {
        clearActiveMatch(storage);

        return;
      }
      case 'publishNet': {
        publishStats(effect.status);

        return;
      }
      case 'writeActiveMatch': {
        writeActiveMatch(storage, effect.roomId, effect.versions);

        return;
      }
      default: {
        const unhandled: never = effect;

        throw new Error('unhandled match effect ' + JSON.stringify(unhandled));
      }
    }
  };

  /** Folds the action through the reducer, then runs each effect it returned once, in order. */
  const dispatch = (action: MatchAction) => {
    store.dispatch(action);

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator
    for (let index = 0; index < effects.length; index += 1) {
      const effect = effects[index];

      if (effect !== undefined) {
        run(effect);
      }
    }

    effects.length = 0;
  };

  /** The failure last reported to the state: a loop failure stays set, and the same one is dispatched once. */
  let reported: Error | undefined;

  /** The match is over: the device has no active match to reopen. */
  const over = () => {
    if (selectHoldsRecord(store.getState())) {
      dispatch(OVER);
    }
  };

  /**
   * Reports what the sim loop shows to the state: the failure that stopped the match (a desync, a sim error) and the
   * drawn snapshot's phase when the match is over. The reducer clears the device's active-match record (the effect)
   * when either ends a match it held. The session calls it after each of its own failures and at the end of each pump
   * run, the only places a networked match fails or ends; it builds no action once both are reported.
   */
  // spec: docs/specs/game/scenes/match.md#the-net-session
  const observe = () => {
    const failed = loop.failure();

    if (failed !== undefined && failed !== reported) {
      reported = failed;
      dispatch({ message: failed.message, type: 'match/stopped' });
    }

    if (loop.latest()?.hud.phase === 'over') {
      over();
    }
  };

  /** The opponent is reachable: start the rollback session as the client the two transport ids decide. */
  const joined = ({
    clientId,
    peer: joinedPeer
  }: {
    readonly clientId: number;
    readonly peer: string;
  }) => {
    // A peer that leaves and comes back does not restart the match.
    if (session !== undefined || disposed) {
      return;
    }

    const created = createSession(clientId);

    if (created instanceof Error) {
      fail(created);
      observe();

      return;
    }

    session = created;
    loop.useNet(created);
    peer = joinedPeer;
    client = clientId;

    const net = createDriver({
      clientId,
      /** Moves one message to the opponent. */
      send: (bytes, slot) => {
        link?.send(bytes, slot);
      },
      session: created
    });

    driver = net;

    // The fed time as a cell, as the local driver keeps it (`net.stats()` builds an object).
    const netFed: [number] = [0];

    loop.useDriver({
      /** Feeds the frame's milliseconds to the rollback driver, which takes them as a number. */
      advanceBlock: (block) => {
        netFed[0] += Math.max(0, block.deltaMs);

        return net.advance(block.deltaMs);
      },
      fedMs: netFed,
      latest: net.latest,
      stats: net.stats
    });

    const first = net.latest();

    if (first instanceof Error) {
      fail(first);
      observe();

      return;
    }

    loop.setLatest(first);
    pumped = false;
    dispatch(OPPONENT_JOINED);
    log.debug('opponent joined', { client: clientId });
  };

  /** The opponent's frames go straight to the module; a rollback they cause shows in the next draw. */
  const received = (bytes: Uint8Array, slot?: number) => {
    if (driver === undefined || loop.failure() !== undefined) {
      return;
    }

    const dropped = driver.receive(bytes, slot);

    if (dropped !== undefined) {
      log.warn('peer message dropped', { message: dropped.message });
    }

    const current = driver.latest();

    if (current instanceof Error) {
      fail(current);
      observe();

      return;
    }

    loop.setLatest(current);
  };

  /** The opponent left: its missing inputs are neutral from now on. */
  const left = (slot?: number, last = slot === undefined) => {
    if (last) peer = undefined;

    if (session === undefined || store.getState().net !== 'playing') {
      return;
    }

    const failed = session.peerLeft(slot);

    if (failed !== undefined) {
      fail(failed);
      observe();

      return;
    }

    if (last) dispatch(OPPONENT_LEFT);
  };

  /** The rollback match's loop: real time into the fixed loop, messages out, counters to the panel. */
  const pumpWork = () => {
    const nowMs = now();
    const delta = pumped
      ? Math.min(nowMs - (cells[LAST_PUMP] ?? 0), MAX_FRAME_MS)
      : 0;

    cells[LAST_PUMP] = nowMs;
    pumped = true;

    if (driver === undefined || halted()) {
      return;
    }

    loop.time.deltaMs = delta;
    loop.advance();

    if (nowMs - (cells[LAST_PUBLISH] ?? 0) >= NET_HUD_MS) {
      cells[LAST_PUBLISH] = nowMs;
      publishStats(store.getState().net);
    }

    observe();
  };

  /** Measures the separate rollback pump only for debug sessions. */
  const pump = () => {
    if (debugPerformance) performance.mark('botzin:sim:pump:start');
    pumpWork();
    if (debugPerformance) {
      performance.mark('botzin:sim:pump:end');
      performance.measure(
        'botzin:sim',
        'botzin:sim:pump:start',
        'botzin:sim:pump:end'
      );
      performance.clearMarks('botzin:sim:pump:start');
      performance.clearMarks('botzin:sim:pump:end');
    }
  };

  /**
   * Opens the link and starts the pump, once. `makeLink` builds the link around the session's handlers (the page's
   * transport and the feeds that read the reliable channel stay with the caller). A local match, a second call and a
   * disposed session do nothing.
   */
  const connect = (
    makeLink: (handlers: NetLinkHandlers) => MatchNetLink
  ): void => {
    if (roomId === null || link !== undefined || disposed) {
      return;
    }

    link = makeLink({
      /** Publishes an unsuccessful connection attempt while still waiting for an opponent. */
      onFailure: () => {
        dispatch(CONNECTION_FAILED);
      },
      onJoin: joined,
      onLeave: left,
      onMessage: received
    });
    stopPump = schedule(pump, PUMP_MS);
    publishStats(store.getState().net);
  };

  /** Stops the pump, closes the link and frees the rollback session; a second call does nothing. */
  const dispose = () => {
    if (disposed) {
      return;
    }

    disposed = true;
    stopPump?.();
    stopPump = undefined;
    void link?.dispose();
    session?.free();
    session = undefined;
    driver = undefined;
    store.dispose();
  };

  return {
    connect,
    dispatch,
    dispose,
    /** Whether an opponent has joined and not left. */
    hasOpponent: () => peer !== undefined,
    /** The link, once connected. */
    link: () => link,
    /** The client this device plays in the rollback match, or null before the opponent joined. */
    localClient: () => client,
    /** The rollback session, once the opponent has joined. */
    session: () => session,
    /** The match's state. */
    state: () => store.getState()
  };
};
