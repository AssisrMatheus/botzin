// The match's net session (T-381): what happens when the opponent joins, sends, leaves or never comes. It owns the
// match's state store (`../state.ts`), runs the effects the reducer returns (the active-match record, the panel's
// status), the rollback pump on its own timer and the link's lifetime. It holds no game rule (INV-STRUCTURE-005): the
// rollback, the prediction and the desync check are inside the module the session wraps.
import type { Logger } from '@botzin/log/logger';

import { decode } from '@botzin/codec/msgpack';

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
import type { CheckpointStore } from './checkpoint-store.ts';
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
   * Calls `hidden` when the page is hidden or torn down, so the checkpoint is written then; returns the unsubscribe (a
   * test seam; the window's `pagehide` and the document's `visibilitychange`).
   */
  readonly pageHidden?: (hidden: () => void) => () => void;
  /** Tells the network panel (the bus's `net/update`). */
  readonly publish: (net: NetUpdate) => void;
  /** A number in [0, 1) for the reconnect jitter (a test seam; `Math.random`). */
  readonly random?: () => number;
  /** The room's public id, or null for a local match: a local match has no link, no pump and no record. */
  readonly roomId: null | string;
  /** Starts the pump's timer and returns its stop (a test seam; `setInterval`). */
  readonly schedule?: (work: () => void, everyMs: number) => () => void;
  /** Starts a one-shot timer of the reconnect schedule (a test seam; `setTimeout`). */
  readonly setTimer?: SetTimer;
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
    /** The team seat that came back; absent for the opponent of a two-peer room, or every seat at once. */
    readonly slot?: number;
  }) => void;
  readonly onLeave: (slot?: number, last?: boolean) => void;
  readonly onMessage: (frame: Uint8Array, slot?: number) => void;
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

/** The client a checkpoint was written by (its `from`), or undefined for bytes that are not a checkpoint. */
const checkpointClient = (bytes: Uint8Array) => {
  const decoded = decode(bytes);
  const value = 'ok' in decoded ? decoded.value : undefined;

  return typeof value === 'object' &&
    value !== null &&
    'from' in value &&
    typeof value.from === 'number'
    ? value.from
    : undefined;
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
  pageHidden = windowHidden,
  publish,
  random = Math.random,
  roomId,
  schedule = intervalSchedule,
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
  /** Whether the match waits for the opponent's resume hand-over before it advances (after every join). */
  let syncing = false;
  /** Frames of our hand-over not sent yet (the reliable channel refused them for now). */
  const outbox: Uint8Array[] = [];
  const assembler = createResumeAssembler();
  let transfers = 0;
  /** The checkpoint loaded at `connect`: `undefined` while loading, `null` when there is none. */
  let restored: null | Uint8Array | undefined =
    checkpoints === undefined ? null : undefined;
  /** The latest whole hand-over of the opponent not merged yet (it arrived before this side could take it). */
  let inbound: ReceivedHandOver | undefined;
  /** When this side last sent its hand-over while waiting for the other's. */
  let lastSyncSend = 0;
  /** Counts the links built, so a link replaced while it was still closing is not built twice. */
  let generation = 0;
  /** A first join that arrived while the checkpoint was still loading. */
  let pendingJoin: Parameters<NetLinkHandlers['onJoin']>[0] | undefined;
  let stopHidden: (() => void) | undefined;
  // The pump's clock as cells, not captured `let`s: a double in a closure variable is a new heap number per write
  // (T-340). `lastPump` is valid only while `pumped` holds.
  const cells = new Float64Array(3);
  const LAST_PUMP = 0;
  const LAST_PUBLISH = 1;
  const LAST_CHECKPOINT = 2;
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
    if (session !== undefined) {
      peer = joinedPeer;
      back(slot);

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
    log.debug('opponent joined', {
      client: seat,
      restored: checkpoint !== null
    });

    // A page that relinked while it waited for this first join stops once the hand-overs are exchanged.
    if (!beginSync()) {
      recovery.stop();
    }
  };

  /** Sends what the reliable channel takes of our hand-over now; the rest waits for the next pump run. */
  const flushOutbox = () => {
    while (outbox.length > 0 && link !== undefined) {
      const frame = outbox[0];

      if (frame === undefined || !link.sendReliable(frame)) {
        return;
      }

      outbox.shift();
    }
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

  /**
   * After a join, each side sends what it knows of the match and waits for the other's before it advances: a page
   * that reloaded learns the inputs it had lost, the other side the ones the reloaded page restored, and both go on
   * from the same state (spec: match.md, "Reconnecting"). A match the module cannot hand over (a team or sandbox
   * match) does not wait. Returns whether it waits.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  function beginSync() {
    const handOver = session?.exportResume();

    if (handOver === undefined || handOver instanceof Error) {
      syncing = false;

      return false;
    }

    if (!refreshed()) {
      return false;
    }

    syncing = true;
    sendHandOver(handOver, true);

    // The other side's hand-over may already be here: it can be sent before this page had a session to take it.
    const early = inbound;

    inbound = undefined;
    if (early !== undefined) {
      takeHandOver(early);
    }

    return true;
  }

  /** Queues one hand-over of ours on the reliable channel (`want`: we still wait for theirs). */
  function sendHandOver(handOver: Uint8Array, want: boolean) {
    transfers += 1;
    lastSyncSend = now();
    outbox.length = 0;
    outbox.push(...resumeParts(handOver, transfers, want));
    flushOutbox();
  }

  /** Merges the opponent's hand-over while this side waits for it, and lets the match go on. */
  function takeHandOver(received: ReceivedHandOver) {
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

    syncing = false;
    pumped = false;
    log.debug('resume hand-over merged', { bytes: received.bytes.length });
    saveCheckpoint();

    if (lost.size === 0) {
      recovery.stop();

      if (store.getState().net === 'reconnecting') {
        dispatch(RECONNECTED);
      }
    }
  }

  /** Writes the durable checkpoint of a running match. */
  const saveCheckpoint = () => {
    const state = store.getState();

    if (
      checkpoints === undefined ||
      session === undefined ||
      syncing ||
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
   * A part of the opponent's hand-over. A whole one is merged while this side waits for it, kept until this side can
   * take it (no session yet: the checkpoint is still loading), or, when this side already finished and the other still
   * waits (`want`), answered with ours: neither side waits for a hand-over lost on the way.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const resumed = (part: unknown) => {
    const received = assembler.add(part);

    if (received === undefined || disposed) {
      return;
    }

    if (session === undefined) {
      inbound = received;

      return;
    }

    if (syncing) {
      takeHandOver(received);

      return;
    }

    if (received.want) {
      const handOver = session.exportResume();

      if (handOver instanceof Uint8Array && refreshed()) {
        sendHandOver(handOver, false);
      }
    }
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

  /** Tells the rollback session the seats are gone for good: their missing inputs are neutral from now on. */
  const departSeats = (seats: Iterable<number>) => {
    if (session === undefined) {
      return false;
    }

    for (const seat of seats) {
      const failed = session.peerLeft(seat === OPPONENT ? undefined : seat);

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

      for (const seat of old?.seated() ?? []) {
        lost.add(seat ?? OPPONENT);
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

  /** A lost seat is back (`slot` undefined: every seat). Once none is missing, the same match resumes. */
  const back = (slot?: number) => {
    if (slot === undefined) {
      lost.clear();
    } else {
      lost.delete(slot);
    }

    if (lost.size === 0 && store.getState().net === 'reconnecting') {
      log.debug('reconnected');

      // The two sides exchange their hand-overs first; the match goes on once the other's is merged. The recovery
      // keeps running until then: if this link dies before the exchange, a fresh one follows.
      if (!beginSync()) {
        recovery.stop();
        dispatch(RECONNECTED);
      }
    }
  };

  /**
   * A seat's peer left. While the match runs, that is a lost link: the match pauses and reconnects, and the session
   * keeps waiting for the seat's inputs, so the same match resumes when it is back. Once the match is over or stopped,
   * nothing is resumed: the peer left.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const left = (slot?: number, last = slot === undefined) => {
    if (last) peer = undefined;

    const state = store.getState();

    if (
      session === undefined ||
      (state.net !== 'playing' && state.net !== 'reconnecting')
    ) {
      return;
    }

    if (state.phase !== 'playing') {
      if (departSeats([slot ?? OPPONENT]) && last) dispatch(OPPONENT_LEFT);

      return;
    }

    lost.add(slot ?? OPPONENT);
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

    for (const seat of link?.seated() ?? []) {
      lost.add(seat ?? OPPONENT);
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
    flushOutbox();

    // Waiting for the other's hand-over: ours again, now and then, in case it was lost or came too early.
    if (
      syncing &&
      session !== undefined &&
      link !== undefined &&
      nowMs - lastSyncSend >= SYNC_RETRY_MS
    ) {
      const handOver = session.exportResume();

      if (handOver instanceof Uint8Array) {
        sendHandOver(handOver, true);
      }
    }

    // A lost link pauses the match: the time passes, nothing is simulated or replayed later.
    if (
      driver === undefined ||
      halted() ||
      syncing ||
      store.getState().net === 'reconnecting'
    ) {
      return;
    }

    loop.time.deltaMs = delta;
    loop.advance();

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
      /** Publishes an unsuccessful connection attempt while still waiting for an opponent. */
      onFailure: () => {
        dispatch(CONNECTION_FAILED);

        // No match yet and the first connection failed: keep trying fresh links instead of waiting on this one.
        if (session === undefined) recovery.lost('relink');
      },
      onJoin: joined,
      onLeave: left,
      onMessage: received,
      onResume: resumed
    };

    /** Builds a fresh link around the handlers; a fresh link starts a fresh transfer. */
    relink = () => {
      assembler.reset();
      inbound = undefined;
      outbox.length = 0;

      return makeLink(handlers);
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

        if (join !== undefined) {
          joined(join);
        } else if (restored !== null && session === undefined) {
          // A page that reloaded into a running match keeps relinking until the other side is found.
          recovery.lost('relink');
        }
      });
    }
    publishStats(store.getState().net);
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

  /**
   * This device leaves the match on purpose (the leave command): it forgets the match, so neither a reload nor a new
   * tab reopens it, then disposes. A plain `dispose` (a page torn down) keeps the record for the reload.
   */
  // spec: docs/specs/game/scenes/match.md#reconnecting
  const leave = () => {
    if (selectHoldsRecord(store.getState())) {
      dispatch(ABANDONED);
    } else {
      checkpoints?.clear();
    }

    dispose();
  };

  return {
    connect,
    dispatch,
    dispose,
    /** Whether an opponent has joined and not left. */
    hasOpponent: () => peer !== undefined,
    /** Whether the match waits for the opponent's resume hand-over. */
    isSyncing: () => syncing,
    leave,
    /** The link, once connected. */
    link: () => link,
    /** The client this device plays in the rollback match, or null before the opponent joined. */
    localClient: () => client,
    /** The seats lost and not back yet (team slots; -1 for the opponent of a two-peer room). */
    lostSeats: (): readonly number[] => [...lost],
    /** How many fresh links the running recovery built (0 when none runs). */
    reconnectAttempts: () => (recovery.isActive() ? recovery.attempts() : 0),
    /** The rollback session, once the opponent has joined. */
    session: () => session,
    /** The match's state. */
    state: () => store.getState()
  };
};
