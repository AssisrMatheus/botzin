import type { Logger } from '@botzin/log/logger';
// The match's net session (T-381): what happens when the opponent joins, sends, leaves or never comes. It owns the
// match's state store (`../state.ts`), runs the effects the reducer returns (the active-match record, the panel's
// status), the rollback pump on its own timer and the link's lifetime. It holds no game rule (INV-STRUCTURE-005): the
// rollback, the prediction and the desync check are inside the module the session wraps.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { decode } from '@botzin/codec/msgpack';

import type { RecordStorage } from '../../../engine/versions/active-match.ts';
import type { Versions } from '../../../engine/versions/versions.ts';
import type { NetHud } from '../../../shell/game-bus.ts';
import type { createSimLoop } from '../sim/sim-loop.ts';
import type { NetSession, SeatDeparture } from '../sim/sim-wasm.ts';
import type {
  MatchAction,
  MatchEffect,
  MatchNetStatus,
  MatchState
} from '../state.ts';
import type { CheckpointStore } from './checkpoint-store.ts';
import type { createNetDriver } from './net-driver.ts';
import type { createNetLink } from './net-link.ts';
import type { RankedMatch } from './ranked/ranked-match.ts';

import { createStore } from '../../../engine/store.ts';
import {
  clearActiveMatch,
  readActiveMatch,
  writeActiveMatch
} from '../../../engine/versions/active-match.ts';
import { MAX_FRAME_MS } from '../sim/sim-loop.ts';
import {
  initialMatchState,
  matchReducer,
  selectHoldsRecord
} from '../state.ts';
import { byeFrame } from './net-link.ts';
import { readPendingExit, writePendingExit } from './pending-exit.ts';
import { createReconnect, type SetTimer, timeoutTimer } from './reconnect.ts';
import {
  createResumeAssembler,
  type ReceivedHandOver,
  resumeParts
} from './resume-transfer.ts';

// ADR 0006
/**
 * How often a rollback match runs its loop and moves its messages, in milliseconds. The loop is not tied to the draw
 * rate: a slow frame must not delay inputs the other peer is waiting for.
 */
export const PUMP_MS = 8;

/** How often the module's counters reach the network panel and the dev inspector, in milliseconds. */
export const NET_HUD_MS = 250;

/** How often a running match writes its durable checkpoint, in milliseconds (also on every loss and page hide). */
export const CHECKPOINT_MS = 2000;

/**
 * How often a side that waits for the other's hand-over sends its own again, in milliseconds: a hand-over lost with a
 * link that went away, or sent before the other page could read it, is not waited for forever.
 */
export const SYNC_RETRY_MS = 3000;

/**
 * How recently the link must have heard the opponent to count as working, in milliseconds: a working link is never
 * replaced by a reconnect attempt (the other side is coming back through it, or the two are exchanging hand-overs).
 */
export const LINK_ALIVE_MS = 5000;

/** How long the stored checkpoint may take to load before the page goes on without it, in milliseconds. */
export const CHECKPOINT_LOAD_MS = 3000;

/** The rollback driver the session builds for a joined opponent. */
export type MatchNetDriver = ReturnType<typeof createNetDriver>;

/** The link to the opponent. */
export type MatchNetLink = ReturnType<typeof createNetLink>;

/** What {@link createMatchNet} is made from. */
export type MatchNetOptions = {
  /**
   * Where the match keeps its durable checkpoint, so a reload, a new tab or both peers coming back resume it (spec:
   * match.md, "Reconnecting"); none keeps nothing.
   */
  readonly checkpoints?: CheckpointStore;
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
  /**
   * Tells the session when the browser goes offline and back online; returns the unsubscribe (a test seam; the
   * window's `online` and `offline` events).
   */
  readonly network?: NetworkEvents;
  /** The clock, in milliseconds (a test seam; the page's `performance.now`). */
  readonly now?: () => number;
  /**
   * Called once for every seat that left the match on purpose, whatever told this side (the seat itself, a third seat
   * forwarding it, the directory, a hand-over or the checkpoint).
   */
  readonly onDeparture?: (departure: SeatDeparture) => void;
  /**
   * Called once this device's explicit exit is safe to publish (its farewell can no longer name a tick behind inputs
   * its peers hold): at once from `leave` on the fast path, later for a pending exit, and again at `connect` for a
   * departure stored by an earlier page and not acknowledged yet (spec: match.md, "Reconnecting").
   */
  readonly onExitReady?: (departure: OfferedDeparture) => void;
  /**
   * Calls `hidden` when the page is hidden or torn down, so the checkpoint is written then; returns the unsubscribe (a
   * test seam; the window's `pagehide` and the document's `visibilitychange`).
   */
  readonly pageHidden?: (hidden: () => void) => () => void;
  /**
   * How many people the match has: the seats that can depart. A CPU seat never departs and never counts here
   * (spec: docs/specs/game/cpu-players.md#seat). Absent, every client of the match counts.
   */
  readonly people?: number;
  /** Tells the network panel (the bus's `net/update`). */
  readonly publish: (net: NetUpdate) => void;
  /** A number in [0, 1) for the reconnect jitter (a test seam; `Math.random`). */
  readonly random?: () => number;
  /**
   * The ranked side of the match (T-528, `ranked/ranked-match.ts`): the commit-reveal every seat settles before the
   * session is created, the chunk signatures exchanged after each pump, and the report at the confirmed verdict. Absent
   * for a match that awards nothing (CPU seats, a sandbox, one person; ADR 0062).
   */
  readonly ranked?: Pick<
    RankedMatch,
    'join' | 'receive' | 'rejoin' | 'settled' | 'step' | 'verdict'
  >;
  /** The room's public id, or null for a local match: a local match has no link, no pump and no record. */
  readonly roomId: null | string;
  /** Starts the pump's timer and returns its stop (a test seam; `setInterval`). */
  readonly schedule?: (work: () => void, everyMs: number) => () => void;
  /**
   * The room seat this device plays, when the room assigned one: what a leave before the first join names (tick 0).
   * Without it such a leave has nothing to offer.
   */
  readonly seat?: number;
  /** Starts a one-shot timer of the reconnect schedule (a test seam; `setTimeout`). */
  readonly setTimer?: SetTimer;
  /** Where the active-match record is written (`localStorage`). */
  readonly storage: RecordStorage;
  /** The versions the record carries. */
  readonly versions: Versions;
};

/** What the link's events call: the session's handlers. */
export type NetLinkHandlers = {
  /** A seat's departure bytes (`net-link.ts`, a `bye` frame). */
  readonly onDeparture: (bytes: Uint8Array, slot?: number) => void;
  readonly onFailure: () => void;
  /** Seats a peer's announcement says left the match (team links). */
  readonly onGone: (slots: readonly number[]) => void;
  readonly onJoin: (opponent: {
    readonly clientId: number;
    readonly peer: string;
    /** The team seat that came back; absent for the opponent of a two-peer room, or every seat at once. */
    readonly slot?: number;
  }) => void;
  readonly onLeave: (slot?: number, last?: boolean) => void;
  readonly onMessage: (frame: Uint8Array, slot?: number) => void;
  /** A decoded `{ k: 'rank' }` frame: the ranked commit-reveal or chunk signatures (`net-link.ts`, T-528). */
  readonly onRanked: (value: unknown, slot?: number) => void;
  /** A part of the opponent's resume hand-over (`resume-transfer.ts`). */
  readonly onResume: (part: unknown, slot?: number) => void;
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

/** Subscribes to the browser's offline and online events; returns the unsubscribe. */
export type NetworkEvents = (handlers: {
  readonly offline: () => void;
  readonly online: () => void;
}) => () => void;

/** The window's `online` and `offline` events; nothing where there is no window (a worker, a test). */
const windowNetwork: NetworkEvents = ({ offline, online }) => {
  if (typeof globalThis.addEventListener !== 'function') {
    return () => undefined;
  }

  globalThis.addEventListener('offline', offline);
  globalThis.addEventListener('online', online);

  return () => {
    globalThis.removeEventListener('offline', offline);
    globalThis.removeEventListener('online', online);
  };
};

/** The window's `pagehide` and the document's `visibilitychange` to hidden; nothing where there is no window. */
const windowHidden = (hidden: () => void) => {
  if (
    typeof globalThis.addEventListener !== 'function' ||
    typeof globalThis.document === 'undefined'
  ) {
    return () => undefined;
  }

  /** Writes when the document is hidden. */
  const visibility = () => {
    if (globalThis.document.visibilityState === 'hidden') hidden();
  };

  globalThis.addEventListener('pagehide', hidden);
  globalThis.document.addEventListener('visibilitychange', visibility);

  return () => {
    globalThis.removeEventListener('pagehide', hidden);
    globalThis.document.removeEventListener('visibilitychange', visibility);
  };
};

/** The decoded MessagePack object of a module record (a checkpoint, a departure), or undefined. */
const recordOf = (bytes: Uint8Array) => {
  const decoded = decode(bytes);
  const value = 'ok' in decoded ? decoded.value : undefined;

  return typeof value === 'object' && value !== null ? value : undefined;
};

/** A non-negative integer field of a decoded record, or undefined. */
const countField = (value: object | undefined, name: string) => {
  const field =
    value !== undefined && name in value
      ? (value as Record<string, unknown>)[name]
      : undefined;

  return typeof field === 'number' && Number.isInteger(field) && field >= 0
    ? field
    : undefined;
};

/** The client a checkpoint was written by (its `from`), or undefined for bytes that are not a checkpoint. */
const checkpointClient = (bytes: Uint8Array) =>
  countField(recordOf(bytes), 'from');

/** The departures a checkpoint holds (`gone: [[seat, tick] ...]`), spec: match.md, "Reconnecting". */
const checkpointDepartures = (bytes: Uint8Array): SeatDeparture[] => {
  const value = recordOf(bytes);
  const gone =
    value !== undefined && 'gone' in value && Array.isArray(value.gone)
      ? (value.gone as unknown[])
      : [];

  return gone.flatMap((item) => {
    if (!Array.isArray(item)) return [];

    const [seat, tick] = item as unknown[];

    return typeof seat === 'number' && typeof tick === 'number'
      ? [{ seat, tick }]
      : [];
  });
};

/** The seat and tick a module departure names (`{ k: 'bye', from, tick, ... }`), or undefined. */
const departureOf = (bytes: Uint8Array): SeatDeparture | undefined => {
  const value = recordOf(bytes);
  const seat = countField(value, 'from');
  const tick = countField(value, 'tick');

  return seat === undefined || tick === undefined ? undefined : { seat, tick };
};

/** A departure offered by this device or learned by it: the seat, its last tick, and the module's bytes when known. */
export type OfferedDeparture = SeatDeparture & {
  readonly bytes?: Uint8Array;
};

/** The key of the opponent of a two-peer room in the set of lost seats (team seats are 0 and up). */
const OPPONENT = -1;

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
const CONNECTION_LOST: MatchAction = { type: 'match/connectionLost' };
const RECONNECTED: MatchAction = { type: 'match/reconnected' };
const ABANDONED: MatchAction = { type: 'match/abandoned' };
const OVER: MatchAction = { type: 'match/over' };

// spec: docs/specs/game/scenes/match.md#the-net-session
/**
 * Creates the net session of a match. Nothing connects until `connect`; a local match never calls it, so it has no
 * link, no pump and no status to publish.
 */
export const createMatchNet = ({
  checkpoints,
  createDriver,
  createSession,
  debugPerformance,
  fail,
  halted,
  log,
  loop,
  network = windowNetwork,
  now = () => performance.now(),
  onDeparture,
  onExitReady,
  pageHidden = windowHidden,
  people,
  publish,
  random = Math.random,
  ranked,
  roomId,
  schedule = intervalSchedule,
  seat: roomSeat,
  setTimer,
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
  let stopNetwork: (() => void) | undefined;
  let disposed = false;
  /** Builds a fresh link around the handlers (kept from `connect`, for the reconnect). */
  let relink: (() => MatchNetLink) | undefined;
  /** The seats lost and not back yet: team slots, or {@link OPPONENT}. */
  const lost = new Set<number>();
  /**
   * The seats whose resume hand-over the match waits for before it advances (team slots, or {@link OPPONENT}): every
   * seat after this page's first join or a fresh link, one seat when only that one came back.
   */
  const syncWith = new Set<number>();
  /** Frames of our hand-over not sent yet to each seat (the reliable channel refused them for now). */
  const outboxes = new Map<number, Uint8Array[]>();
  /** The hand-over parts arriving from each seat, put back together per sender. */
  const assemblers = new Map<
    number,
    ReturnType<typeof createResumeAssembler>
  >();
  let transfers = 0;
  /** The checkpoint loaded at `connect`: `undefined` while loading, `null` when there is none. */
  let restored: null | Uint8Array | undefined =
    checkpoints === undefined ? null : undefined;
  /** Whole hand-overs of seats not merged yet (they arrived before this side had a session to take them). */
  const inbound = new Map<number, ReceivedHandOver>();
  /** When this side last sent its hand-overs while waiting for some. */
  let lastSyncSend = 0;
  /** Counts the links built, so a link replaced while it was still closing is not built twice. */
  let generation = 0;
  /** A first join that arrived while the checkpoint was still loading. */
  let pendingJoin: Parameters<NetLinkHandlers['onJoin']>[0] | undefined;
  /** A first join waiting for the ranked commit-reveal to settle (T-528), and when its frames were last sent. */
  let rankedJoin: Parameters<NetLinkHandlers['onJoin']>[0] | undefined;
  let lastRankedSend = 0;
  let stopHidden: (() => void) | undefined;
  /**
   * The seats that left the match on purpose, by seat: agreed by the session, or learned before it exists (applied when
   * it is created). The bytes are kept to forward them once.
   */
  const departed = new Map<number, OfferedDeparture>();
  /** Seats whose departure this side has forwarded to the other seats. */
  const forwarded = new Set<number>();
  /** Seats whose departure the shell was told of (`onDeparture`). */
  const announced = new Set<number>();
  /** The first tick of the latest run of `over` snapshots, or undefined while the match is not over. */
  let overFrom: number | undefined;
  /** Whether the device's active-match record named this room when the page started: it may have stamped before. */
  const playedBefore =
    roomId !== null && readActiveMatch(storage)?.room === roomId;
  /**
   * This device's explicit exit: none, pending (asked for, waiting until the farewell is safe), or ready (offered).
   */
  let exit: 'none' | 'pending' | 'ready' = 'none';
  /** The departure offered once the exit is ready. */
  let readyExit: OfferedDeparture | undefined;
  /**
   * Whether every stamp of ours any seat holds is in this session: it merged every seat's hand-over in a full sync (the
   * first join of the session or of a fresh link), or the page can never have stamped. Its farewell then names a tick
   * no seat is past.
   */
  let caughtUp = false;
  /** A full sync with every seat is under way: its end catches the session up. */
  let fullSync = false;
  // The pump's clock as cells, not captured `let`s: a double in a closure variable is a new heap number per write
  // (T-340). `lastPump` is valid only while `pumped` holds.
  const cells = new Float64Array(3);
  const LAST_PUMP = 0;
  const LAST_PUBLISH = 1;
  const LAST_CHECKPOINT = 2;
  let pumped = false;
  let advancedAtLastPump = false;
  let display:
    undefined | { -readonly [K in keyof RenderSnapshot]: RenderSnapshot[K] };

  /** The lost-seat key of a link slot: the team slot, or {@link OPPONENT} for a two-peer link. */
  const keyOf = (slot?: number) => slot ?? OPPONENT;

  /** The link slot of a lost-seat key. */
  const slotOf = (key: number) => (key === OPPONENT ? undefined : key);

  /** The seats this side waits for or talks to on the link: team slots, or the opponent. */
  const seatedKeys = () => (link?.seated() ?? []).map((slot) => keyOf(slot));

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
        // The match is over, stopped or abandoned: nothing is left to resume.
        checkpoints?.clear();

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
   * Reports what the sim loop shows to the state: the failure that stopped the match (a desync, a sim error), and the
   * end of the match once its first `over` tick is confirmed (a predicted end may still roll back, and a reload must
   * then find the record and the checkpoint). The reducer clears the device's active-match record (the effect) when
   * either ends a match it held. The session calls it after each of its own failures and at the end of each pump run,
   * the only places a networked match fails or ends; it builds no action once both are reported.
   */
  // spec: docs/specs/game/scenes/match.md#the-net-session
  const observe = () => {
    const failed = loop.failure();

    if (failed !== undefined && failed !== reported) {
      reported = failed;
      dispatch({ message: failed.message, type: 'match/stopped' });
    }

    const latest = loop.latest();

    if (latest?.hud.phase !== 'over') {
      overFrom = undefined;

      return;
    }

    if (overFrom === undefined || latest.tick < overFrom) {
      overFrom = latest.tick;
    }

    if (latest.confirmedTick >= overFrom) {
      over();
      // spec: docs/specs/networking/match-report.md#the-ranked-match
      // Told after every pump from the confirmed end on; the ranked side keeps the first.
      ranked?.verdict(overFrom, latest);
    }
  };

  /** Sends ranked frames to every seat on the reliable channel. */
  const sendRanked = (frames: readonly Uint8Array[]) => {
    for (const frame of frames) link?.sendReliable(frame);
  };

  /**
   * Opens or advances the ranked commit-reveal for a first join (T-528). Returns true when the session may be created;
   * otherwise the join waits in `rankedJoin` and runs again once the launch settles. A seat that broke the
   * commit-reveal fails the match before tick 0.
   */
  // spec: docs/specs/networking/match-report.md#commit-reveal-at-launch
  const rankedReady = (
    seat: number,
    join: Parameters<NetLinkHandlers['onJoin']>[0]
  ) => {
    if (ranked === undefined || ranked.settled()) return true;

    const opened = ranked.join(seat, () => {
      const waiting = rankedJoin;

      rankedJoin = undefined;
      if (waiting !== undefined && !disposed) joined(waiting);
    });

    if (opened instanceof Error) {
      rankedJoin = undefined;
      fail(opened);
      observe();

      return false;
    }

    lastRankedSend = now();
    sendRanked(opened.frames);

    if (opened.ready) {
      rankedJoin = undefined;

      return true;
    }

    rankedJoin = join;

    return false;
  };

  /** A ranked frame from a seat: the commit-reveal, or chunk signatures; answers go to every seat. */
  const rankedReceived = (value: unknown, slot?: number) => {
    if (ranked === undefined || disposed) return;

    const answer = ranked.receive(value, slot);

    if (answer instanceof Error) {
      rankedJoin = undefined;
      fail(answer);
      observe();

      return;
    }

    sendRanked(answer);
  };

  /** Reads the session's state into the loop again after it changed outside a step; false when it failed. */
  const refreshed = () => {
    const current = driver?.refresh();

    if (current instanceof Error) {
      fail(current);
      observe();

      return false;
    }

    if (current !== undefined) loop.setLatest(current);

    return true;
  };

  /** Sends what the reliable channel takes of our hand-overs now; the rest waits for the next pump run. */
  const flushOutboxes = () => {
    for (const [key, outbox] of outboxes) {
      while (outbox.length > 0 && link !== undefined) {
        const frame = outbox[0];

        if (frame === undefined || !link.sendReliable(frame, slotOf(key))) {
          break;
        }

        outbox.shift();
      }

      if (outbox.length === 0) outboxes.delete(key);
    }
  };

  /** Queues our hand-over for one seat on the reliable channel (`want`: we still wait for theirs); false on failure. */
  const sendHandOver = (key: number, want: boolean) => {
    const handOver = session?.exportResume(slotOf(key));

    // A session that cannot hand the match over to that seat (it left) has nothing to exchange with it.
    if (handOver === undefined || handOver instanceof Error) {
      return false;
    }

    transfers += 1;
    outboxes.set(key, resumeParts(handOver, transfers, want));
    flushOutboxes();

    return true;
  };

  /** The match may go on: no seat is lost and every awaited hand-over is merged. */
  const settle = () => {
    if (lost.size > 0 || syncWith.size > 0) {
      return;
    }

    if (fullSync && session !== undefined) {
      fullSync = false;
      caughtUp = true;
    }

    recovery.stop();

    if (store.getState().net === 'reconnecting') {
      log.debug('reconnected');
      dispatch(RECONNECTED);
    }

    if (exit === 'pending') release();
  };

  /**
   * After a join, each side sends what it knows of the match to the seats that joined and waits for theirs before it
   * advances: a page that reloaded learns the inputs it had lost, the others the ones the reloaded page restored, and
   * all go on from the same state (spec: match.md, "Reconnecting"). A page that starts its session or builds a fresh
   * link waits for every seat; a page that sees one seat come back waits for that seat only.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  function beginSync(keys: readonly number[]) {
    if (session === undefined) {
      return;
    }

    lastSyncSend = now();

    const sent = keys.filter(
      (key) => !departed.has(key) && sendHandOver(key, true)
    );

    // Exporting a hand-over may re-simulate a tick: the loop reads the state again first.
    if (sent.length > 0 && !refreshed()) {
      return;
    }

    for (const key of sent) {
      syncWith.add(key);
    }

    for (const key of sent) {
      // That seat's hand-over may already be here: it can be sent before this page had a session to take it.
      const early = inbound.get(key);

      inbound.delete(key);
      if (early !== undefined) {
        takeHandOver(key, early);
      }
    }

    settle();
  }

  /** Merges a seat's hand-over while this side waits for it, and lets the match go on once none is awaited. */
  function takeHandOver(key: number, received: ReceivedHandOver) {
    if (session === undefined) {
      return;
    }

    const refused = session.mergeResume(received.bytes);

    if (refused !== undefined) {
      fail(refused);
      observe();

      return;
    }

    if (!refreshed()) {
      return;
    }

    syncWith.delete(key);
    pumped = false;
    log.debug('resume hand-over merged', {
      bytes: received.bytes.length,
      seat: key
    });
    // A hand-over may name departures this side did not know (it was away when they happened).
    noteDepartures();

    if (syncWith.size === 0) {
      saveCheckpoint();
    }

    settle();
  }

  /** Writes the durable checkpoint of a running match. */
  const saveCheckpoint = () => {
    const state = store.getState();

    if (
      checkpoints === undefined ||
      session === undefined ||
      syncWith.size > 0 ||
      state.phase !== 'playing' ||
      (state.net !== 'playing' && state.net !== 'reconnecting')
    ) {
      return;
    }

    const bytes = session.checkpoint();

    if (bytes instanceof Uint8Array) {
      checkpoints.save(bytes);
    }
  };

  /**
   * A seat left the match for good: it is no longer lost, waited for or held by the link, the other seats get its
   * departure once from this side (when its bytes are known), and the shell hears of it once.
   */
  const settleDeparture = (departure: OfferedDeparture, from?: number) => {
    const bytes = departure.bytes ?? departed.get(departure.seat)?.bytes;

    departed.set(departure.seat, {
      seat: departure.seat,
      tick: departure.tick,
      ...(bytes === undefined ? {} : { bytes })
    });

    // The seat no longer counts: as a team slot, or as the opponent of a two-peer link (its only other seat).
    for (const key of [departure.seat, OPPONENT]) {
      lost.delete(key);
      syncWith.delete(key);
      outboxes.delete(key);
    }

    link?.depart(departure.seat);

    if (
      bytes !== undefined &&
      link !== undefined &&
      !forwarded.has(departure.seat)
    ) {
      forwarded.add(departure.seat);

      for (const slot of link.seated()) {
        if (slot !== undefined && slot !== from && slot !== departure.seat) {
          link.sendReliable(byeFrame(bytes), slot);
        }
      }
    }

    if (!announced.has(departure.seat)) {
      announced.add(departure.seat);
      log.debug('seat departed', {
        seat: departure.seat,
        tick: departure.tick
      });
      onDeparture?.({ seat: departure.seat, tick: departure.tick });
    }
  };

  /** Hands a departure to the session (none yet: kept for it); false (logged) when the session refuses it. */
  const applyDeparture = (departure: OfferedDeparture) => {
    if (session === undefined) {
      return true;
    }

    const refused =
      departure.bytes === undefined
        ? session.departAt(departure.seat, departure.tick)
        : session.receiveDeparture(departure.bytes);

    if (refused !== undefined) {
      log.warn('departure refused', {
        message: refused.message,
        seat: departure.seat,
        tick: departure.tick
      });

      return false;
    }

    return refreshed();
  };

  /** Records every departure the session agreed (from a hand-over or the checkpoint) that this side did not know. */
  function noteDepartures() {
    for (const departure of session?.departures() ?? []) {
      if (!departed.has(departure.seat)) {
        settleDeparture(departure);
      }
    }

    afterDepartures();
  }

  /** Once every other seat left, the opponent left; otherwise a match that waited may go on. */
  function afterDepartures() {
    const state = store.getState();
    const seats = people ?? loop.latest()?.hud.clients.length ?? 0;

    if (
      session !== undefined &&
      seats > 1 &&
      departed.size >= seats - 1 &&
      (state.net === 'playing' || state.net === 'reconnecting')
    ) {
      dispatch(OPPONENT_LEFT);

      return;
    }

    settle();
  }

  /**
   * A departure learned by this side: from a seat's `bye` (its own, or forwarded by `from`), or from the directory.
   * The same seat with the same tick changes nothing (its bytes, arriving later, still bring the inputs they carry); a
   * departure that names another tick, or that the session refuses, is logged and ignored.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const depart = (departure: OfferedDeparture, from?: number) => {
    if (disposed || departure.seat === client || departure.seat === roomSeat) {
      return;
    }

    const known = departed.get(departure.seat);

    if (known !== undefined && known.tick !== departure.tick) {
      log.warn('departure names another tick', {
        known: known.tick,
        seat: departure.seat,
        tick: departure.tick
      });

      return;
    }

    const news =
      known === undefined ||
      (departure.bytes !== undefined && known.bytes === undefined);

    if (!news || !applyDeparture(departure)) {
      return;
    }

    settleDeparture(departure, from);
    afterDepartures();
  };

  /** A seat's `bye` frame on the link: its departure bytes, sent by the seat itself or forwarded by another. */
  const departureReceived = (bytes: Uint8Array, slot?: number) => {
    const named = departureOf(bytes);

    if (named === undefined) {
      log.warn('malformed departure', { seat: keyOf(slot) });

      return;
    }

    depart({ ...named, bytes }, slot);
  };

  /** A peer's announcement named seats that left: they no longer count as lost (the session learns the tick later). */
  const goneSeats = (slots: readonly number[]) => {
    for (const slot of slots) {
      lost.delete(slot);
      syncWith.delete(slot);
    }

    settle();
  };

  /** The opponent is reachable: start the rollback session as the client the two transport ids decide. */
  const joined = ({
    clientId,
    peer: joinedPeer,
    slot
  }: {
    readonly clientId: number;
    readonly peer: string;
    readonly slot?: number;
  }) => {
    if (disposed) {
      return;
    }

    // A peer that leaves and comes back does not restart the match: the same session goes on (the client this device
    // plays stays the one it started with, whatever the new link's ids would decide).
    if (exit === 'ready') {
      // An exit offered by an earlier page and not acknowledged yet: tell the seats again, play nothing.
      if (readyExit?.bytes !== undefined) {
        link?.sendReliable(byeFrame(readyExit.bytes));
      }

      return;
    }

    if (session !== undefined) {
      peer = joinedPeer;
      back(slot);
      // A seat that comes back may have lost signatures on the old link: ours again, from the start.
      sendRanked(ranked?.rejoin() ?? []);

      return;
    }

    if (restored === undefined) {
      pendingJoin = {
        clientId,
        peer: joinedPeer,
        ...(slot === undefined ? {} : { slot })
      };

      return;
    }

    // A checkpoint of this match on this device: the page reloaded, so it plays the client it played before.
    const checkpoint = restored;
    const seat =
      (checkpoint === null ? undefined : checkpointClient(checkpoint)) ??
      clientId;

    // A ranked match starts from the seed of every seat's commit-reveal: no session before it settled (INV-NET-009).
    if (
      !rankedReady(seat, {
        clientId,
        peer: joinedPeer,
        ...(slot === undefined ? {} : { slot })
      })
    ) {
      return;
    }

    let created = createSession(seat);

    if (!(created instanceof Error) && checkpoint !== null) {
      const refused = created.mergeResume(checkpoint);

      if (refused !== undefined) {
        // A checkpoint this session cannot take (another match in the same room, a damaged record): start fresh.
        log.warn('checkpoint refused', { message: refused.message });
        checkpoints?.clear();
        created.free();
        created = createSession(seat);
      }
    }

    if (created instanceof Error) {
      fail(created);
      observe();

      return;
    }

    session = created;
    loop.useNet(created);
    peer = joinedPeer;
    client = seat;
    // The first join brings every seat: links replaced while the page waited for it left none lost.
    lost.clear();

    const net = createDriver({
      clientId: seat,
      /** Moves one message to a seat. */
      send: (bytes, to) => {
        link?.send(bytes, to);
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
    log.debug('opponent joined', {
      client: seat,
      restored: checkpoint !== null
    });

    // Departures learned before the session existed (the directory, the checkpoint, a seat's `bye`) apply now, before
    // any tick.
    for (const departure of [...departed.values()]) {
      departed.delete(departure.seat);
      depart(departure);
    }

    noteDepartures();

    // A page that can never have stamped holds every stamp of its own already.
    caughtUp = !mayHavePlayed();
    // The first join brings every seat: the hand-overs are exchanged with all of them before the match advances.
    fullSync = true;
    beginSync(seatedKeys());
  };

  /**
   * A part of a seat's hand-over. A whole one is merged while this side waits for it, kept until this side can take it
   * (no session yet: the checkpoint is still loading), or, when this side already finished and the seat still waits
   * (`want`), answered with ours: no side waits for a hand-over lost on the way.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const resumed = (part: unknown, slot?: number) => {
    const key = keyOf(slot);
    let assembler = assemblers.get(key);

    if (assembler === undefined) {
      assembler = createResumeAssembler();
      assemblers.set(key, assembler);
    }

    const received = assembler.add(part);

    if (received === undefined || disposed || departed.has(key)) {
      return;
    }

    if (session === undefined) {
      inbound.set(key, received);

      return;
    }

    if (syncWith.has(key)) {
      takeHandOver(key, received);

      return;
    }

    if (received.want && sendHandOver(key, false)) {
      refreshed();
    }
  };

  /** A seat's frames go straight to the module; a rollback they cause shows in the next draw. */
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

  /** Tells the rollback session the seats are gone for good: their missing inputs are neutral from now on. */
  const departSeats = (seats: Iterable<number>) => {
    if (session === undefined) {
      return false;
    }

    for (const key of seats) {
      if (departed.has(key)) continue;

      const failed = session.peerLeft(slotOf(key));

      if (failed !== undefined) {
        fail(failed);
        observe();

        return false;
      }
    }

    return true;
  };

  const recovery = createReconnect({
    random,
    /** Replaces the link with a fresh one; every seat the old one held counts as lost until the new one joins. */
    rebuild: (force) => {
      if (disposed || relink === undefined) {
        return;
      }

      const old = link;

      // A link that hears the opponent works: the other side is back on it, or the two exchange hand-overs. Going
      // offline or online replaces it anyway: a connection kept open across the spell brings no join to resume on.
      if (!force && old !== undefined && linkAlive(old)) {
        return;
      }

      for (const slot of old?.seated() ?? []) {
        lost.add(keyOf(slot));
      }

      generation += 1;

      const built = generation;

      peer = undefined;
      link = undefined;
      // The old transport is closed before the new one joins the same room (one membership per page); a newer attempt
      // or a dispose meanwhile wins, and a close that fails still lets the new link be built.
      void (old?.dispose() ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => {
          if (!disposed && built === generation && link === undefined) {
            link = relink?.();
            log.debug('reconnect attempt', { attempt: recovery.attempts() });
          }
        });
    },
    ...(setTimer === undefined ? {} : { setTimer })
  });

  /** Whether a link has a seated opponent it heard from recently. */
  const linkAlive = (candidate: MatchNetLink) =>
    candidate.seated().length > 0 &&
    (candidate.sinceLastReceivedMs() ?? Number.POSITIVE_INFINITY) <
      LINK_ALIVE_MS;

  /**
   * A lost seat is back (`slot` undefined: every seat, a fresh link's first join). The hand-overs are exchanged with the
   * seats that came back; the same match resumes once none is lost and none is awaited. The recovery keeps running
   * until then: if this link dies before the exchange, a fresh one follows.
   */
  const back = (slot?: number) => {
    const keys = slot === undefined ? seatedKeys() : [slot];

    if (slot === undefined) {
      lost.clear();
      // A fresh link's first join: a sync with every seat again.
      fullSync = true;
    } else {
      lost.delete(slot);
    }

    beginSync(keys.filter((key) => !departed.has(key)));
  };

  /**
   * A seat's peer left. While the match runs, that is a lost link: the match pauses and reconnects, and the session
   * keeps waiting for the seat's inputs, so the same match resumes when it is back. A seat that left the match on
   * purpose is not lost. Once the match is over or stopped, nothing is resumed: the peer left.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const left = (slot?: number, last = slot === undefined) => {
    if (last) peer = undefined;

    const state = store.getState();
    const key = keyOf(slot);

    if (
      session === undefined ||
      departed.has(key) ||
      (state.net !== 'playing' && state.net !== 'reconnecting')
    ) {
      return;
    }

    if (state.phase !== 'playing') {
      if (departSeats([key]) && last) dispatch(OPPONENT_LEFT);

      return;
    }

    lost.add(key);
    syncWith.delete(key);
    saveCheckpoint();
    dispatch(CONNECTION_LOST);
    // With other peers still joined the link is healthy: the lost one comes back through it.
    recovery.lost(last ? 'relink' : 'wait');
  };

  /** The device went offline: the links are dead whatever they report yet, so the match pauses at once. */
  const offline = () => {
    const state = store.getState();

    // A page still waiting for its first join (a reload, a new tab) relinks too.
    if (session === undefined) {
      if (state.net === 'waiting' || state.net === 'failed')
        recovery.lost('now');

      return;
    }

    if (state.net !== 'playing' || state.phase !== 'playing') {
      return;
    }

    for (const slot of link?.seated() ?? []) {
      lost.add(keyOf(slot));
    }

    saveCheckpoint();
    dispatch(CONNECTION_LOST);
    recovery.lost('now');
  };

  /** The rollback match's loop: real time into the fixed loop, messages out, counters to the panel. */
  const pumpWork = () => {
    const nowMs = now();
    const delta = pumped
      ? Math.min(nowMs - (cells[LAST_PUMP] ?? 0), MAX_FRAME_MS)
      : 0;

    cells[LAST_PUMP] = nowMs;
    pumped = true;
    advancedAtLastPump = false;
    flushOutboxes();

    // A ranked launch still settling: our frames again now and then, in case the first ones reached a seat whose link
    // did not count us yet.
    if (
      rankedJoin !== undefined &&
      session === undefined &&
      nowMs - lastRankedSend >= SYNC_RETRY_MS
    ) {
      rankedReady(rankedJoin.clientId, rankedJoin);
    }

    // Waiting for hand-overs: ours again to those seats, now and then, in case one was lost or came too early.
    if (
      syncWith.size > 0 &&
      session !== undefined &&
      link !== undefined &&
      nowMs - lastSyncSend >= SYNC_RETRY_MS
    ) {
      lastSyncSend = nowMs;

      for (const key of syncWith) {
        sendHandOver(key, true);
      }

      refreshed();
    }

    // A lost link pauses the match: the time passes, nothing is simulated or replayed later.
    if (
      driver === undefined ||
      halted() ||
      exit !== 'none' ||
      syncWith.size > 0 ||
      store.getState().net === 'reconnecting'
    ) {
      return;
    }

    loop.time.deltaMs = delta;
    loop.advance();
    advancedAtLastPump = true;
    // spec: docs/specs/networking/match-report.md#signature-exchange
    sendRanked(ranked?.step() ?? []);

    if (nowMs - (cells[LAST_PUBLISH] ?? 0) >= NET_HUD_MS) {
      cells[LAST_PUBLISH] = nowMs;
      publishStats(store.getState().net);
    }

    if (nowMs - (cells[LAST_CHECKPOINT] ?? 0) >= CHECKPOINT_MS) {
      cells[LAST_CHECKPOINT] = nowMs;
      saveCheckpoint();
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

  /** Tells a freshly built link which seats left the match, so it neither holds nor waits for them. */
  const seedLink = (built: MatchNetLink) => {
    for (const seat of departed.keys()) {
      built.depart(seat);
    }

    return built;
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

    const handlers: NetLinkHandlers = {
      onDeparture: departureReceived,
      /** Publishes an unsuccessful connection attempt while still waiting for an opponent. */
      onFailure: () => {
        dispatch(CONNECTION_FAILED);

        // No match yet and the first connection failed: keep trying fresh links instead of waiting on this one.
        if (session === undefined) recovery.lost('relink');
      },
      onGone: goneSeats,
      onJoin: joined,
      onLeave: left,
      onMessage: received,
      onRanked: rankedReceived,
      onResume: resumed
    };

    /** Builds a fresh link around the handlers; a fresh link starts fresh transfers. */
    relink = () => {
      assemblers.clear();
      inbound.clear();
      outboxes.clear();

      return seedLink(makeLink(handlers));
    };
    const stored = readPendingExit(storage, roomId);

    if (stored?.tick !== undefined) {
      exit = 'ready';
      readyExit = {
        seat: stored.seat ?? roomSeat ?? 0,
        tick: stored.tick,
        ...(stored.bytes === undefined ? {} : { bytes: stored.bytes })
      };
    } else if (stored !== undefined) {
      exit = 'pending';
    }

    link = relink();
    stopPump = schedule(pump, PUMP_MS);
    stopNetwork = network({ offline, online: recovery.online });
    stopHidden = pageHidden(saveCheckpoint);

    if (checkpoints !== undefined) {
      const timer = setTimer ?? timeoutTimer;
      // A store that never answers (a blocked database) must not hold the match: past the limit the page goes on
      // without a checkpoint, and the other side's hand-over restores it.
      let cancelTimeout: (() => void) | undefined;
      const timedOut = new Promise<undefined>((resolve) => {
        cancelTimeout = timer(() => {
          resolve(undefined);
        }, CHECKPOINT_LOAD_MS);
      });

      void Promise.race([
        checkpoints.load().catch(() => undefined),
        timedOut
      ]).then((bytes) => {
        cancelTimeout?.();

        if (restored !== undefined) {
          return;
        }

        restored = bytes ?? null;

        const join = pendingJoin;

        pendingJoin = undefined;
        if (disposed) {
          return;
        }

        // The seats the checkpoint says left are not waited for by the link (the session learns them at the merge).
        for (const departure of restored === null
          ? []
          : checkpointDepartures(restored)) {
          if (!departed.has(departure.seat)) {
            departed.set(departure.seat, departure);
            link?.depart(departure.seat);
          }
        }

        if (join !== undefined) {
          joined(join);
        } else if (exit === 'pending') {
          release();
        }

        // The exit may have been offered just now (the page is disposed then).
        if (exitNow() === 'ready') {
          return;
        }

        if (join === undefined && restored !== null && session === undefined) {
          // A page that reloaded into a running match keeps relinking until the other side is found.
          recovery.lost('relink');
        }
      });
    }
    publishStats(store.getState().net);

    if (exit === 'ready' && readyExit !== undefined) {
      onExitReady?.(readyExit);
    } else if (exit === 'pending') {
      // Without a checkpoint store nothing loads: a seat that never played exits now.
      release();
    }
  };

  /** Stops the pump, closes the link and frees the rollback session; a second call does nothing. */
  const dispose = () => {
    if (disposed) {
      return;
    }

    // A page torn down mid-match keeps its checkpoint for the reload (a match that ended keeps none).
    saveCheckpoint();
    disposed = true;
    recovery.stop();
    stopHidden?.();
    stopHidden = undefined;
    stopNetwork?.();
    stopNetwork = undefined;
    stopPump?.();
    stopPump = undefined;
    void link?.dispose();
    session?.free();
    session = undefined;
    driver = undefined;
    store.dispose();
  };

  /** Whether this page may have stamped inputs of this match before (an earlier page, or this one before a reload). */
  function mayHavePlayed() {
    // A pending exit keeps the checkpoint and the record, so a page that stamped before stays marked by them.
    return playedBefore || restored instanceof Uint8Array;
  }

  /**
   * Whether a farewell now names a tick no seat is past: the session caught up, or the page has no session and can never
   * have stamped (tick 0).
   */
  const exitSafe = () =>
    session === undefined
      ? restored !== undefined && !mayHavePlayed()
      : caughtUp;

  /**
   * The departure this device offers when it leaves on purpose: the running session's (its last stamped tick and the
   * inputs the others may lack), or tick 0 for a seat that never played. Undefined without a seat to name.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const farewell = (): OfferedDeparture | undefined => {
    if (session === undefined) {
      const seat = client ?? roomSeat;

      return seat === undefined ? undefined : { seat, tick: 0 };
    }

    const bytes = session.farewell();

    if (bytes instanceof Error) {
      log.warn('farewell refused', { message: bytes.message });

      return undefined;
    }

    const named = departureOf(bytes);

    return named === undefined ? undefined : { ...named, bytes };
  };

  /**
   * Offers the exit: stores the departure until the server acknowledges it, tells every seat, tells the shell, then
   * forgets the match (neither a reload nor a new tab reopens it) and disposes.
   */
  const offerExit = (offered: OfferedDeparture) => {
    exit = 'ready';
    readyExit = offered;
    if (roomId !== null)
      writePendingExit(storage, { room: roomId, ...offered });
    if (offered.bytes !== undefined) {
      link?.sendReliable(byeFrame(offered.bytes));
    }

    if (selectHoldsRecord(store.getState())) {
      dispatch(ABANDONED);
    } else {
      checkpoints?.clear();
    }

    log.debug('exit ready', { seat: offered.seat, tick: offered.tick });
    onExitReady?.(offered);
    dispose();
  };

  /** A pending exit whose farewell became safe is offered now. */
  function release() {
    if (exit !== 'pending' || disposed || !exitSafe()) {
      return;
    }

    const offered = farewell();

    if (offered !== undefined) {
      offerExit(offered);
    }
  }

  /**
   * This device leaves the match on purpose (the leave command). When its farewell is safe (the session caught up with
   * every seat, or the seat never played) the exit is offered at once: every seat is told its departure (they remove it
   * at the same tick and play on), the shell gets it (`onExitReady`, and the return value) to publish to the directory,
   * and the page forgets the match and disposes. Otherwise (a page that reloaded and has not merged every seat's
   * hand-over yet) the exit is pending: the intent is stored, the match stops advancing, the page keeps reconnecting
   * and trading hand-overs, and offers the exit the moment it caught up. Returns the departure when offered at once,
   * undefined while pending. A local match just ends.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const leave = (): OfferedDeparture | undefined => {
    if (disposed) {
      return exit === 'ready' ? readyExit : undefined;
    }

    if (roomId === null) {
      if (selectHoldsRecord(store.getState())) dispatch(ABANDONED);
      dispose();

      return undefined;
    }

    if (exit === 'ready') {
      return readyExit;
    }

    exit = 'pending';

    const seat = client ?? roomSeat;

    writePendingExit(storage, {
      room: roomId,
      ...(seat === undefined ? {} : { seat })
    });
    release();

    if (exitNow() === 'pending') {
      log.debug('exit pending', { caughtUp, restored: restored !== null });
      saveCheckpoint();

      return undefined;
    }

    return readyExit;
  };

  /** The exit state now (read through a call: `release` may have changed it). */
  function exitNow() {
    return exit;
  }

  return {
    connect,
    /** A departure learned outside the link (the directory's polls): `{ seat, tick, bytes? }`. Idempotent. */
    depart: (departure: OfferedDeparture) => {
      depart(departure);
    },
    /** The seats that left the match on purpose, ascending by seat. */
    departures: (): readonly SeatDeparture[] =>
      [...departed.values()]
        .map(({ seat, tick }) => ({ seat, tick }))
        .sort((a, b) => a.seat - b.seat),
    dispatch,
    dispose,
    /** This device's explicit exit: none, pending (waiting to catch up) or ready (offered). */
    exitState: () => exit,
    /** Whether an opponent has joined and not left. */
    hasOpponent: () => peer !== undefined,
    /** Whether the match waits for a seat's resume hand-over. */
    isSyncing: () => syncWith.size > 0,
    leave,
    /** The link, once connected. */
    link: () => link,
    /** The client this device plays in the rollback match, or null before the opponent joined. */
    localClient: () => client,
    /** The seats lost and not back yet (team slots; -1 for the opponent of a two-peer room). */
    lostSeats: (): readonly number[] => [...lost],
    /** Draw at the current wall time without changing the snapshot sampled by the next input tick. */
    presentation: (snapshot: RenderSnapshot) => {
      if (!pumped || !advancedAtLastPump || !session || halted())
        return snapshot;
      display ??= { ...snapshot };
      Object.assign(display, snapshot);
      display.alpha = Math.min(
        1,
        snapshot.alpha +
          Math.max(0, now() - (cells[LAST_PUMP] ?? 0)) / session.tickMs
      );
      return display;
    },
    /** How many fresh links the running recovery built (0 when none runs). */
    reconnectAttempts: () => (recovery.isActive() ? recovery.attempts() : 0),
    /** The rollback session, once the opponent has joined. */
    session: () => session,
    /** The match's state. */
    state: () => store.getState()
  };
};
