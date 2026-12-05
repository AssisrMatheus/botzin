import type { Logger } from '@botzin/log/logger';
// The match's net session (T-381): what happens when the opponent joins, sends, leaves or never comes. It owns the
// match's state store (`../state.ts`), runs the effects the reducer returns (the active-match record, the panel's
// status), the rollback pump on its own timer and the link's lifetime. It holds no game rule (INV-STRUCTURE-005): the
// rollback, the prediction and the desync check are inside the module the session wraps.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { decode, encode } from '@botzin/codec/msgpack';
import {
  SEAT_GRACE_MS,
  type SeatPresence
} from '@botzin/transport/classic-room';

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
  REJOIN_HEARTBEAT_MS,
  writeActiveMatch,
  writeRejoin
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
/** Cached probes restore a silent channel whose rollback session stopped sending inputs for the absent seat. */
const LINK_PROBE = encode({ k: 'resume', probe: 'ping' });
const LINK_ANSWER = encode({ k: 'resume', probe: 'pong' });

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
  readonly createSession: (
    clientId: number,
    replacement?: boolean
  ) => Error | NetSession;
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
  /** Reports the seat and final tick once the simulation has accepted its permanent departure. */
  readonly onDeparture?: (departure: SeatDeparture) => void;
  /** The managed round's host offers an expired seat's removal tick to the directory. */
  readonly onDropExpired?: (seat: number, tick: number) => void;
  /** Tells the menu that this device closed its match link and saved its checkpoint. */
  readonly onExitReady?: (departure: OfferedDeparture) => void;
  /** Authenticates this seat's return to the directory with its last pre-loss confirmed tick. */
  readonly onRecoverSeat?: (frontier: number) => void;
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
  readonly ranked?: Partial<
    Pick<
      RankedMatch,
      | 'adopted'
      | 'cut'
      | 'exportProof'
      | 'importProof'
      | 'receiveInput'
      | 'sendInput'
    >
  > &
    Pick<
      RankedMatch,
      'absent' | 'join' | 'receive' | 'rejoin' | 'settled' | 'step' | 'verdict'
    >;
  /**
   * The match page's own link (the page's current URL, fragment included), kept on the device beside the record so a
   * later page can offer it while the seat can still be reclaimed (INV-NET-003 device-local exception). Without it no
   * rejoin entry is written.
   */
  readonly rejoinLink?: () => string;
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
  /** The wall clock in epoch milliseconds the rejoin entry's `seen` uses (a test seam; `Date.now`). */
  readonly wallNow?: () => number;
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
  /** True only after the simulation has confirmed play in this round. */
  readonly running?: () => boolean;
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
  onDropExpired,
  onExitReady,
  onRecoverSeat,
  pageHidden = windowHidden,
  people,
  publish,
  random = Math.random,
  ranked,
  rejoinLink,
  roomId,
  schedule = intervalSchedule,
  seat: roomSeat,
  setTimer,
  storage,
  versions,
  wallNow = Date.now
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
  /** Open hand-over exchanges. Only a page starting its first session waits for them before pumping. */
  const syncWith = new Set<number>();
  /** Membership of the continuing group, captured before each returning connection joins. */
  const continuity = new Map<number, { count: number; seat: number }>();
  let offlinePage = false;
  /** The authenticated seat's frontier before its connection split. */
  let recoveryFrontier: number | undefined;
  let recoveryOffered = false;
  let hasStarted = false;
  let teamSlots = false;
  /** Directory ownership survives rejoins and changing transport ids. */
  let host: number | undefined;
  /** Ranked evidence becomes unavailable once a missing seat's first neutral tick confirms. */
  const filler = new Map<number, number>();
  /** Stable proposals across polls while the directory acknowledges the removal. */
  const expiryTicks = new Map<number, number>();
  /** Seats the directory perceived as away while the transport still held their link. */
  const directoryAway = new Set<number>();
  /** A directory timeout is final even before the removal tick is published. */
  const directoryExpired = new Set<number>();
  /** Last authenticated rollback frame per room slot (index zero is the implicit opponent). */
  /** Each seat's actual input frontier at loss; its contiguous counter subsequently includes neutral ticks. */
  const cutThrough = new Map<number, number>();
  const silent = new Set<number>();
  const lastInputAt = new Float64Array(11).fill(Number.NEGATIVE_INFINITY);
  /** Direct rooms have no directory clock. */
  const deadlines = new Map<number, number>();
  /** The strongest hand-over already adopted during this exchange. */
  let source: undefined | { count: number; seat: number };
  /** Frames of our hand-over not sent yet to each seat (the reliable channel refused them for now). */
  const outboxes = new Map<number, Uint8Array[]>();
  /** A reliable channel can temporarily refuse frames during catch-up. Keep proof traffic ordered per seat. */
  let observedFrontier = 0;
  let frontierMovedAt = 0;
  const rankedOutboxes = new Map<number, Uint8Array[]>();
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
  let lastProbe = 0;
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
  /**
   * This device's explicit exit, acknowledged by the menu.
   */
  let exit: 'none' | 'ready' = 'none';
  /** The departure offered once the exit is ready. */
  let readyExit: OfferedDeparture | undefined;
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
    const confirmed = stats?.confirmedTick ?? 0;
    const isolated =
      ranked !== undefined &&
      lost.size > 0 &&
      (offlinePage ||
        (client !== host && !seatedKeys().some((key) => !lost.has(key))));
    publish({
      ...(ranked === undefined
        ? {}
        : { certifiedTick: isolated ? (recoveryFrontier ?? 0) : confirmed }),
      client,
      confirmedTick: confirmed,
      delay: stats?.delay ?? 0,
      desync: (stats?.desyncTick ?? 0) > 0,
      predicted: stats?.predicted ?? 0,
      rollbacks: stats?.rollbacks ?? 0,
      stalls: stats?.stalls ?? 0,
      status
    });
  };

  /** When the rejoin entry was last written (epoch ms), or -Infinity before the first write. */
  let rejoinSeen = Number.NEGATIVE_INFINITY;

  /** Writes the rejoin entry with the page's current link and the wall time: the seat is alive at `seen`. */
  // spec: docs/specs/release/versions.md#carrying-the-versions
  const rememberRejoin = () => {
    if (rejoinLink === undefined || roomId === null) return;
    rejoinSeen = wallNow();
    writeRejoin(storage, roomId, rejoinLink(), rejoinSeen);
  };

  /** Refreshes the rejoin entry's `seen` every `REJOIN_HEARTBEAT_MS` while the device holds the record. */
  const heartbeatRejoin = () => {
    if (
      rejoinLink !== undefined &&
      wallNow() - rejoinSeen >= REJOIN_HEARTBEAT_MS &&
      selectHoldsRecord(store.getState())
    )
      rememberRejoin();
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
        rememberRejoin();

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
    if (frames.length === 0) return;
    for (const key of seatedKeys()) {
      let queue = rankedOutboxes.get(key);
      if (queue === undefined) {
        queue = [];
        rankedOutboxes.set(key, queue);
      }
      for (const frame of frames) queue.push(frame);
    }
    drain(rankedOutboxes);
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
  function drain(queues: Map<number, Uint8Array[]>) {
    for (const [key, outbox] of queues) {
      while (outbox.length > 0 && link !== undefined) {
        const frame = outbox[0];

        if (frame === undefined || !link.sendReliable(frame, slotOf(key))) {
          break;
        }

        outbox.shift();
      }

      if (outbox.length === 0) queues.delete(key);
    }
  }

  /** Queues our hand-over for one seat on the reliable channel (`want`: we still wait for theirs); false on failure. */
  const sendHandOver = (key: number, want: boolean) => {
    const handOver = session?.exportResume(slotOf(key));

    // A session that cannot hand the match over to that seat (it left) has nothing to exchange with it.
    if (handOver === undefined || handOver instanceof Error) {
      return false;
    }

    log.debug('offering resume', {
      confirmed: session?.stats().confirmedTick,
      continuity: continuity.get(key),
      key,
      lost: [...lost]
    });
    transfers += 1;
    outboxes.set(
      key,
      resumeParts(
        handOver,
        transfers,
        want,
        continuity.get(key)?.count ?? 0,
        [...lost].filter((seat) => seat >= 0 && seat !== key),
        continuity.get(key)?.seat,
        undefined,
        ranked?.exportProof?.()
      )
    );
    drain(outboxes);

    return true;
  };

  /** The match may go on: no seat is lost and every awaited hand-over is merged. */
  const settle = () => {
    if (syncWith.size > 0) return;
    if (session !== undefined) hasStarted = true;

    if (lost.size === 0) {
      recovery.stop();
      offlinePage = false;
    }

    if (!offlinePage && store.getState().net === 'reconnecting') {
      log.debug('reconnected');
      dispatch(RECONNECTED);
    }
  };

  /** Exchanges histories for the newly connected seats. An established driver keeps its live clock. */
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

  /** Atomically replaces a divergent history. Only a continuing seat may carry its own later stamps forward. */
  function adopt(
    bytes: Uint8Array,
    local: number,
    preserve: boolean,
    missing: readonly number[] = [],
    proof?: Uint8Array
  ): Error | undefined {
    const previous = session;
    log.debug('adopting resume', {
      confirmed: session?.stats().confirmedTick,
      local,
      missing,
      preserve
    });
    if (!preserve && ranked !== undefined && !recoveryOffered) {
      const saved =
        restored instanceof Uint8Array
          ? countField(recordOf(restored), 'tick')
          : undefined;
      onRecoverSeat?.(recoveryFrontier ?? saved ?? 0);
      recoveryOffered = true;
    }
    const tail = preserve ? previous?.checkpoint() : undefined;
    if (tail instanceof Error) return tail;
    const replacement = createSession(local, true);
    if (replacement instanceof Error) return replacement;
    ranked?.importProof?.(proof);
    let refused = replacement.mergeResume(bytes);
    if (refused === undefined) ranked?.adopted?.();
    if (refused === undefined && tail !== undefined)
      refused = replacement.mergeResume(tail, true);
    // A recovering device may still be making connections to healthy members of the continuing group.
    // Only the source's absent seats get neutral inputs in its authoritative history.
    for (const key of missing) {
      if (refused !== undefined) break;
      refused = replacement.peerLeft(slotOf(key));
    }
    if (refused !== undefined) {
      replacement.free();
      return refused;
    }
    const installed = attach(replacement, local);
    previous?.free();
    return installed
      ? undefined
      : new Error('replacement snapshot unavailable');
  }

  /** Merges a seat's hand-over while this side waits for it, and lets the match go on once none is awaited. */
  function takeHandOver(key: number, received: ReceivedHandOver) {
    if (session === undefined) {
      return;
    }

    const localSeat = client;
    if (localSeat === null) return;
    const remoteSeat = key === OPPONENT ? 1 - localSeat : key;
    const theirs = received.continuing ?? 0;
    const remoteLeader = received.leader ?? remoteSeat;
    const ours = source ?? continuity.get(key) ?? { count: 0, seat: localSeat };
    const remoteWins =
      theirs > ours.count ||
      (theirs === ours.count &&
        (host === undefined || (host !== remoteLeader && host !== ours.seat)
          ? remoteLeader < ours.seat
          : remoteLeader === host));
    log.debug('received resume', {
      confirmed: session.stats().confirmedTick,
      key,
      ours,
      remoteLeader,
      remoteWins,
      source,
      theirs
    });
    let refused: Error | undefined;

    if (source?.seat === remoteLeader && theirs > 0) {
      // Every continuing peer has its own pending inputs and acknowledgements. Their common confirmed history
      // is already installed; merge each one's tail so all links resume beyond the offline interval.
      refused = session.mergeResume(received.bytes);
    } else if (
      theirs > 0 &&
      remoteWins &&
      (ours.count === 0 || ours.seat !== remoteLeader)
    ) {
      // A disconnected island may already have confirmed conflicting controls. Replaying the elected group's
      // checkpoint into a fresh instance replaces that fork, including this seat's neutral time away.
      refused = adopt(
        received.bytes,
        localSeat,
        false,
        received.absent,
        received.proof
      );
      if (refused === undefined) source = { count: theirs, seat: remoteLeader };
    } else if (ours.count === 0 || received.continuing === undefined) {
      // A prior-version hand-over or simultaneous reload can already contain locally attributed inputs. Never
      // feed those bytes into the live ranked signer; only a genuinely empty launch exchange may use it.
      const history =
        ranked === undefined ? undefined : recordOf(received.bytes);
      const hasInputs =
        (countField(history, 'tick') ?? 0) > 0 ||
        (history !== undefined &&
          'pending' in history &&
          Array.isArray(history.pending) &&
          history.pending.length > 0);
      refused = hasInputs
        ? adopt(
            received.bytes,
            localSeat,
            false,
            received.absent,
            received.proof
          )
        : session.mergeResume(received.bytes);
    }

    if (refused !== undefined) {
      fail(refused);
      observe();

      return;
    }

    if (!refreshed()) {
      return;
    }

    syncWith.delete(key);
    if (!hasStarted) pumped = false;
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
      deadlines.delete(key);
      syncWith.delete(key);
      outboxes.delete(key);
      rankedOutboxes.delete(key);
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
    settle();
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

  /** Installs the driver and its snapshot together when starting or adopting the surviving group's match. */
  function attach(created: NetSession, seat: number) {
    session = created;
    loop.useNet(created);
    client = seat;

    const net = createDriver({
      clientId: seat,
      /** Moves one message to a seat. */
      send: (bytes, to) => {
        link?.send(ranked?.sendInput?.(bytes) ?? bytes, to);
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

      return false;
    }

    loop.setLatest(first);
    return true;
  }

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

    if (session !== undefined) {
      if (!teamSlots && client !== null && departed.has(1 - client)) return;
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

    if (!attach(created, seat)) return;
    peer = joinedPeer;
    lost.clear();
    for (const key of seatedKeys()) lastInputAt[key + 1] = now();
    teamSlots = seatedKeys().some((key) => key !== OPPONENT);
    // A reloading team seat can join a running group while other participants are away.
    if (teamSlots && people !== undefined) {
      const online = seatedKeys();
      for (let id = 0; id < people; id += 1) {
        if (id !== seat && !online.includes(id) && !departed.has(id)) {
          created.peerLeft(id);
          lost.add(id);
        }
      }
    }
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

    beginSync(seatedKeys());
    noteDepartures();
  };

  /**
   * A part of a seat's hand-over. A whole one is merged while this side waits for it, kept until this side can take it
   * (no session yet: the checkpoint is still loading), or, when this side already finished and the seat still waits
   * (`want`), answered with ours: no side waits for a hand-over lost on the way.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const resumed = (part: unknown, slot?: number) => {
    const key = keyOf(slot);
    if (typeof part === 'object' && part !== null && 'probe' in part) {
      if (disposed || departed.has(key) || directoryExpired.has(key)) return;
      if (part.probe === 'ping') link?.sendReliable(LINK_ANSWER, slot);
      if ((part.probe === 'ping' || part.probe === 'pong') && silent.has(key))
        back(slot);
      return;
    }
    let assembler = assemblers.get(key);

    if (assembler === undefined) {
      assembler = createResumeAssembler();
      assemblers.set(key, assembler);
    }

    const received = assembler.add(part);

    if (
      received === undefined ||
      disposed ||
      directoryExpired.has(key) ||
      departed.has(key)
    ) {
      return;
    }

    if (session === undefined) {
      inbound.set(key, received);

      return;
    }

    if (
      received.continuing === undefined &&
      received.absent !== undefined &&
      client !== null
    ) {
      const missing = received.absent;
      if (
        missing.includes(client) ||
        missing.includes(key) ||
        key !== leader(missing)
      )
        return;
      const prefix = received.prefix;
      const matched =
        prefix &&
        missing.every(
          (seat, index) =>
            (cutThrough.get(seat) ?? session?.peerContiguous(seat)) ===
            prefix.boundaries[index]
        ) &&
        session.hashes(prefix.tick)[0]?.hash === prefix.hash;
      let refused: Error | undefined;
      for (const [index, seat] of missing.entries()) {
        if (!lost.has(seat)) {
          if (seatedKeys().includes(seat)) silent.add(seat);
          if (matched) refused ??= session.peerLeft(seat);
        }
        lost.add(seat);
        const cut = prefix?.boundaries[index];
        if (cut !== undefined) cutThrough.set(seat, cut);
      }
      // The same confirmed hash and the same last authored input for every missing seat preserve the entire
      // live driver, including its speculative window, timers, local stamps and per-peer ACKs.
      if (!matched) refused = adopt(received.bytes, client, true, missing);
      if (refused !== undefined) {
        fail(refused);
        observe();
      } else {
        noteDepartures();
        saveCheckpoint();
      }
      return;
    }

    if (silent.has(key) && received.want && !directoryExpired.has(key))
      back(slot);
    if (syncWith.has(key)) {
      takeHandOver(key, received);

      return;
    }

    // A direct room's elected survivor uses the ordinary hand-over to distribute the one agreed expiry tick.
    if (onDropExpired === undefined && client !== null) {
      const sender = key === OPPONENT ? 1 - client : key;
      const live = seatedKeys().filter(
        (other) => other >= 0 && !lost.has(other)
      );
      if (sender === Math.min(client, sender, ...live)) {
        for (const gone of checkpointDepartures(received.bytes)) {
          if (lost.has(gone.seat)) depart(gone, key);
        }
      }
    }

    if (received.want && sendHandOver(key, false)) {
      refreshed();
    }
  };

  /** A seat's frames go straight to the module; a rollback they cause shows in the next draw. */
  const received = (bytes: Uint8Array, slot?: number) => {
    const key = keyOf(slot);
    lastInputAt[key + 1] = now();
    if (
      lost.has(key) &&
      (directoryAway.has(key) || silent.has(key)) &&
      !directoryExpired.has(key)
    ) {
      directoryAway.delete(key);
      back(slot);
    }
    if (
      driver === undefined ||
      lost.has(key) ||
      directoryExpired.has(key) ||
      loop.failure() !== undefined
    ) {
      return;
    }

    const input =
      ranked?.receiveInput && client !== null
        ? ranked.receiveInput(slot ?? 1 - client, bytes)
        : bytes;
    if (input === undefined) return;
    const dropped = driver.receive(input, slot);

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

  /** The current host among reachable seats, or the lowest reachable survivor while its replacement is announced. */
  function leader(missing: readonly number[]): number | undefined {
    if (client === null) return undefined;
    const live = [client, ...seatedKeys()].filter(
      (id) => id >= 0 && !missing.includes(id)
    );
    return host !== undefined && live.includes(host) ? host : Math.min(...live);
  }

  /** Sends one canonical input history to the rest of a continuing mesh on membership changes. */
  function syncSurvivors() {
    if (!teamSlots || session === undefined || lost.size === 0 || offlinePage)
      return;
    const missing = [...lost];
    if (leader(missing) !== client) return;
    const peers = seatedKeys().filter(
      (key) => !lost.has(key) && !syncWith.has(key)
    );
    if (peers.length === 0) return;
    const bytes = session.checkpoint();
    if (bytes instanceof Error) return;
    const tick = session.stats().confirmedTick;
    const row = tick === 0 ? undefined : session.hashes(tick)[0];
    const bounds = missing.map((seat) => cutThrough.get(seat));
    const prefix =
      row && bounds.every((bound): bound is number => bound !== undefined)
        ? { boundaries: bounds, hash: row.hash, tick }
        : undefined;
    transfers += 1;
    for (const key of peers) {
      outboxes.set(
        key,
        resumeParts(
          bytes,
          transfers,
          false,
          undefined,
          missing,
          undefined,
          prefix
        )
      );
    }
    drain(outboxes);
  }

  /** Marks absent evidence only after a live neutral tick actually became final. */
  function checkFiller() {
    if (filler.size === 0 || session === undefined || client === null) return;
    const confirmed = session.stats().confirmedTick;
    for (const [key, tick] of filler) {
      if (confirmed < tick) continue;
      ranked?.absent(key === OPPONENT ? 1 - client : key, tick);
      filler.delete(key);
    }
  }

  /** Tells the rollback session the seats are gone for good: their missing inputs are neutral from now on. */
  const departSeats = (seats: Iterable<number>) => {
    if (session === undefined) {
      return false;
    }

    for (const key of seats) {
      if (departed.has(key)) continue;

      if (ranked !== undefined && client !== null && !filler.has(key)) {
        const seat = key === OPPONENT ? 1 - client : key;
        filler.set(key, session.peerContiguous(seat) + 1);
      }
      const seat = key === OPPONENT ? 1 - (client ?? 0) : key;
      const authored = session.peerContiguous(seat);
      const cut =
        session.stats().tick > 0 || session.peerContiguous(seat) > 0
          ? ranked?.cut?.(seat)
          : undefined;
      const failed =
        cut && (cut.code === 0 || cut.code === 26)
          ? undefined
          : session.peerLeft(slotOf(key));
      cutThrough.set(key, cut?.code === 0 ? cut.boundary : authored);
      if (cut?.code === 0) filler.set(key, cut.boundary + 1);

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

      for (const slot of session === undefined ? [] : (old?.seated() ?? [])) {
        const key = keyOf(slot);
        if (!lost.has(key) && !departSeats([key])) return;
        lost.add(key);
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

  /** Exchanges histories with returned seats while retaining any other absent seats on this link. */
  const back = (slot?: number) => {
    const keys = (slot === undefined ? seatedKeys() : [slot]).filter(
      (key) => !directoryExpired.has(key)
    );
    checkFiller();
    for (const key of keys) {
      lastInputAt[key + 1] = now();
      silent.delete(key);
      cutThrough.delete(key);
      deadlines.delete(key);
      filler.delete(key);
    }

    const others = seatedKeys().filter(
      (key) => !keys.includes(key) && !lost.has(key) && !syncWith.has(key)
    );
    const cohort = offlinePage ? 0 : others.length + 1;
    const seats = [client ?? 0, ...others.filter((id) => id >= 0)];
    const liveHost =
      host !== undefined && seats.includes(host) ? host : Math.min(...seats);
    for (const key of keys)
      continuity.set(key, { count: cohort, seat: liveHost });

    if (slot === undefined) {
      for (const key of keys) lost.delete(key);
    } else {
      lost.delete(slot);
    }

    beginSync(keys.filter((key) => !departed.has(key)));
  };

  /**
   * Releases a lost seat from rollback immediately. Its bots remain in play through the reconnect grace period.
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

    if (!lost.has(key)) {
      recoveryOffered = false;
      recoveryFrontier = session.stats().confirmedTick;
      if (!departSeats([key])) return;
    }
    lost.add(key);
    source = undefined;
    if (onDropExpired === undefined && !deadlines.has(key))
      deadlines.set(key, now() + SEAT_GRACE_MS);
    syncWith.delete(key);
    rankedOutboxes.delete(key);
    syncSurvivors();
    saveCheckpoint();
    // With other peers still joined the link is healthy: the lost one comes back through it.
    recovery.lost(last ? 'relink' : 'wait');
  };

  /** The directory owns the grace clock. A link failure can arrive earlier and already releases rollback. */
  const presence = (owner: number, seats: readonly SeatPresence[]) => {
    const changed = host !== owner;
    host = owner;
    if (session === undefined || client === null || disposed) return;
    for (const { slot, state } of seats) {
      if (slot === client || departed.has(slot)) continue;
      const key = teamSlots ? slot : OPPONENT;
      if (
        state === 'present' &&
        directoryAway.delete(key) &&
        lost.has(key) &&
        seatedKeys().includes(key)
      ) {
        back(slotOf(key));
      }
      if (state === 'absent' || state === 'expired') {
        // The directory heartbeat and rollback are independent paths. A healthy mesh can keep playing while a
        // background tab or directory outage delays polls; only an actual expiry overrides live game traffic.
        if (state === 'expired') directoryExpired.add(key);
        if (
          !lost.has(key) &&
          (state === 'expired' ||
            ((!seatedKeys().includes(key) ||
              session.stats().confirmedTick > 0) &&
              now() - (lastInputAt[key + 1] ?? Number.NEGATIVE_INFINITY) >=
                LINK_ALIVE_MS))
        ) {
          directoryAway.add(key);
          left(slotOf(key), false);
        }
        if (
          state === 'expired' &&
          client === host &&
          onDropExpired !== undefined
        ) {
          const tick = expiryTicks.get(slot) ?? session.stats().tick;
          expiryTicks.set(slot, tick);
          onDropExpired(slot, tick);
        }
      }
    }
    if (changed) syncSurvivors();
  };

  /** The device went offline: release the stale links and look for the continuing group. */
  const offline = () => {
    const state = store.getState();

    // A page still waiting for its first join (a reload, a new tab) relinks too.
    if (session === undefined) {
      if (state.net === 'waiting' || state.net === 'failed')
        recovery.lost('now');

      return;
    }

    if (
      (state.net !== 'playing' && state.net !== 'reconnecting') ||
      state.phase !== 'playing'
    ) {
      return;
    }

    offlinePage = true;
    // A former source belongs to the previous connection. A second loss must replace this device's fork even
    // when the same host answers. Pending transfers from the old link must not finish the new exchange.
    source = undefined;
    continuity.clear();
    syncWith.clear();
    inbound.clear();
    recoveryFrontier = session.stats().confirmedTick;
    recoveryOffered = false;
    for (const slot of link?.seated() ?? []) {
      const key = keyOf(slot);
      if (!lost.has(key) && !departSeats([key])) return;
      lost.add(key);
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
    drain(outboxes);
    drain(rankedOutboxes);
    if (silent.size > 0 && nowMs - lastProbe >= SYNC_RETRY_MS) {
      lastProbe = nowMs;
      for (const key of silent) link?.sendReliable(LINK_PROBE, slotOf(key));
    }
    if (
      deadlines.size > 0 &&
      !offlinePage &&
      session !== undefined &&
      client !== null
    ) {
      const local = client;
      for (const [key, deadline] of deadlines) {
        if (nowMs < deadline) continue;
        const others = seatedKeys().filter(
          (seat) => !lost.has(seat) && seat >= 0
        );
        if (others.some((seat) => seat < local)) continue;
        const slot = key === OPPONENT ? 1 - client : key;
        const tick = session.stats().tick;
        depart({ seat: slot, tick });
        // Other directly connected seats learn the agreed removal through the normal hand-over.
        for (const peer of seatedKeys()) sendHandOver(peer, true);
      }
    }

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

    // Only the initial hand-over gates the clock. A running match advances throughout link recovery.
    if (
      driver === undefined ||
      halted() ||
      exit !== 'none' ||
      (!hasStarted && syncWith.size > 0)
    ) {
      return;
    }

    // A half-open transport can miss the leave notification. Once prediction reaches its limit, reserve only
    // the seat that is blocking confirmation and has been silent for the entire prediction window.
    if (hasStarted && session?.ready() === false && client !== null) {
      const { confirmedTick, tick } = session.stats();
      if (confirmedTick > 0 && tick > confirmedTick) {
        const toleratedSilence = (tick - confirmedTick) * session.tickMs;
        for (const key of seatedKeys()) {
          const remote = key === OPPONENT ? 1 - client : key;
          if (
            !lost.has(key) &&
            !departed.has(key) &&
            !syncWith.has(key) &&
            nowMs - (lastInputAt[key + 1] ?? 0) >= toleratedSilence &&
            session.peerContiguous(remote) <= confirmedTick
          ) {
            silent.add(key);
            left(slotOf(key), false);
          }
        }
      }
    }
    hasStarted = true;
    loop.time.deltaMs = delta;
    loop.advance();
    advancedAtLastPump = true;
    // spec: docs/specs/networking/match-report.md#signature-exchange
    checkFiller();
    sendRanked(ranked?.step() ?? []);

    if (nowMs - (cells[LAST_PUBLISH] ?? 0) >= NET_HUD_MS) {
      cells[LAST_PUBLISH] = nowMs;
      publishStats(store.getState().net);
      if (session && client !== null) {
        const confirmed = session.stats().confirmedTick;
        if (confirmed !== observedFrontier) {
          observedFrontier = confirmed;
          frontierMovedAt = nowMs;
        } else if (nowMs - frontierMovedAt >= 5000) {
          frontierMovedAt = nowMs;
          log.debug('confirmed tick stalled', {
            client,
            confirmed,
            contiguous: seatedKeys().map((key) => [
              key,
              session?.peerContiguous(
                key === OPPONENT ? 1 - (client ?? 0) : key
              )
            ]),
            lost: [...lost],
            open: seatedKeys(),
            source,
            sync: [...syncWith]
          });
        }
      }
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
    heartbeatRejoin();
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
      onResume: resumed,
      /** An assembled transport roster alone has no authority to launch an incomplete mesh. */
      running: () =>
        hasStarted && session !== undefined && session.stats().confirmedTick > 0
    };

    /** Builds a fresh link around the handlers; a fresh link starts fresh transfers. */
    relink = () => {
      assemblers.clear();
      inbound.clear();
      outboxes.clear();
      rankedOutboxes.clear();

      return seedLink(makeLink(handlers));
    };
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

        if (join !== undefined) joined(join);

        if (join === undefined && restored !== null && session === undefined) {
          // A page that reloaded into a running match keeps relinking until the other side is found.
          recovery.lost('relink');
        }
      });
    }
    publishStats(store.getState().net);

    const stored = readPendingExit(storage, roomId);
    if (stored !== undefined) leave(stored);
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

  /** Saves the seat's checkpoint and leaves the link. The remaining players reserve it for the grace period. */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  function leave(stored?: {
    seat?: number;
    tick?: number;
  }): OfferedDeparture | undefined {
    if (disposed || exit === 'ready') return readyExit;
    if (roomId === null) {
      if (selectHoldsRecord(store.getState())) dispatch(ABANDONED);
      dispose();
      return undefined;
    }
    const seat = client ?? roomSeat ?? stored?.seat;
    if (seat === undefined) {
      dispose();
      return undefined;
    }
    exit = 'ready';
    readyExit = { seat, tick: stored?.tick ?? session?.stats().tick ?? 0 };
    if (onDropExpired !== undefined)
      writePendingExit(storage, { room: roomId, ...readyExit });
    clearActiveMatch(storage);
    dispose();
    onExitReady?.(readyExit);
    return readyExit;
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
    /** Whether this device offered a quit. */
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
    presence,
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
